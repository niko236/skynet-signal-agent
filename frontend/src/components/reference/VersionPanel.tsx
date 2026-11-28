import type {DropEvent, FileDropItem} from "@react-types/shared";
import type {ReactNode} from "react";

import {ArrowDownToLine, FileArrowUp} from "@gravity-ui/icons";
import {Button, Card, Chip, Spinner, toast} from "@heroui/react";
import {DropZone, Sheet} from "@heroui-pro/react";
import {buttonVariants} from "@heroui/styles";
import {useState} from "react";

import type {DiffItem, ReferenceImport, ReferenceKind, ReferenceVersion} from "../../api/types";
import {activateReferenceVersion, deleteReferenceVersion, importReference, referenceVersions, withBase} from "../../api/client";
import {fmtDateTime} from "../../lib/format";
import {useApi} from "../../lib/useApi";

import "../visit/visit.css";

const ACCEPT = ".docx,.xlsx,.pdf,.txt,.md,.csv,.json";
const CATALOG_ACCEPT = ".docx,.xlsx,.pdf,.txt,.md,.markdown,.csv";
const STATUS: Record<ReferenceVersion["status"], {title: string; color: "success" | "default" | "warning"}> = {
  active: {title: "действует", color: "success"},
  archived: {title: "архив", color: "default"},
  draft: {title: "черновик", color: "warning"},
};

const KIND_TITLE: Record<ReferenceKind, {one: string; acc: string}> = {
  regulation: {one: "Регламент", acc: "регламент"},
  catalog: {one: "Прайс", acc: "прайс"},
};

/**
 * Шапка справочника: действующая версия, зона «Загрузить новый …» и история версий.
 * Загрузка: файл → «Разбираем документ…» → разница с действующей версией → «Применить» или «Отменить».
 */
export function VersionPanel({
  kind,
  current,
  onApplied,
  checklist,
}: {
  kind: ReferenceKind;
  current: {label: string; value: ReactNode}[];
  onApplied: () => void;
  /** Действующий чек-лист: для регламента экран подтверждения показывает новые пункты с пометками. */
  checklist?: ChecklistDef[];
}) {
  const versions = useApi(() => referenceVersions(kind).catch(() => null));
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<ReferenceImport | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const t = KIND_TITLE[kind];
  const isCatalog = kind === "catalog";
  const active = versions.data?.find((v) => v.status === "active");

  const upload = async (file: File) => {
    setFileName(file.name);
    setBusy(true);
    setDraft(null);
    try {
      setDraft(await importReference(kind, file));
    } catch (e) {
      if (!(e instanceof Error && e.message === "Действие отменено")) toast.danger("Не удалось разобрать файл", {description: e instanceof Error ? e.message : undefined});
      setFileName(null);
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    setDraft(null);
    setFileName(null);
  };

  const cancel = async () => {
    if (draft) {
      try {
        await deleteReferenceVersion(kind, draft.version_id);
      } catch (e) {
        if (!(e instanceof Error && e.message === "Действие отменено")) toast.danger("Черновик не удалён", {description: e instanceof Error ? e.message : undefined});
        return;
      }
    }
    toast.success("Черновик удалён, действует прежняя версия");
    close();
    versions.reload();
  };

  const apply = async () => {
    if (!draft) return;
    setApplying(true);
    try {
      await activateReferenceVersion(kind, draft.version_id);
      toast.success(`${t.one} обновлён`, {description: "Новые разборы пойдут по этой версии, прежние не пересчитываются."});
      close();
      versions.reload();
      onApplied();
    } catch (e) {
      if (!(e instanceof Error && e.message === "Действие отменено")) toast.danger("Не удалось применить", {description: e instanceof Error ? e.message : undefined});
    } finally {
      setApplying(false);
    }
  };

  return (
    <>
      <Card className="rounded-2xl p-0">
        <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <div className={isCatalog ? "@container/price-summary flex min-w-0 flex-col gap-4 p-5 sm:p-6" : "flex flex-col gap-4 p-6"}>
            <div className="flex items-center gap-2">
              <span className="text-foreground text-sm font-medium">{isCatalog ? "Действующий прайс" : "Действует сейчас"}</span>
              {!isCatalog && <Chip color="success" size="sm" variant="soft">действует</Chip>}
            </div>
            <dl className={isCatalog
              ? "bg-default/40 grid gap-x-5 gap-y-3 rounded-xl p-3.5 text-sm @min-[22rem]/price-summary:grid-cols-2"
              : "grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm"}>
              {current.map((c) => (
                <div key={c.label} className={isCatalog ? "flex min-w-0 flex-col gap-1" : "contents"}>
                  <dt className={isCatalog ? "text-muted text-xs" : "text-muted"}>{c.label}</dt>
                  <dd className="text-foreground min-w-0 [overflow-wrap:anywhere]">{c.value}</dd>
                </div>
              ))}
              {active ? (
                <div className={isCatalog ? "flex min-w-0 flex-col gap-1" : "contents"}>
                  <dt className={isCatalog ? "text-muted text-xs" : "text-muted"}>{isCatalog ? "Файл загружен" : "Загружена"}</dt>
                  <dd className="text-foreground min-w-0 [overflow-wrap:anywhere]">
                    {fmtDateTime(active.created_at)}
                    {active.filename ? <span className="text-muted"> · {active.filename}</span> : null}
                  </dd>
                </div>
              ) : null}
            </dl>
            <a
              className={buttonVariants({className: "mt-auto self-start", size: "sm", variant: isCatalog ? "secondary" : "ghost"})}
              download
              href={withBase(`/api/${kind}/file`)}
            >
              <ArrowDownToLine aria-hidden className="size-4" />
              {isCatalog ? "Скачать действующий прайс" : "Скачать действующий"}
            </a>
          </div>

          <div className={isCatalog ? "flex min-w-0 flex-col px-4 pb-4 lg:p-4" : "border-separator flex flex-col p-4 max-lg:border-t lg:border-l"}>
            {busy ? (
              <div className="bg-default/40 flex min-h-44 flex-1 flex-col items-center justify-center gap-3 rounded-2xl px-4 py-6 text-center" role="status">
                <Spinner size="md" />
                <span className="text-foreground text-sm font-medium">Разбираем документ…</span>
                <span className="text-muted text-xs">{fileName}</span>
              </div>
            ) : (
              <DropZone className="flex-1">
                <DropZone.Area
                  className="min-h-44 h-full rounded-2xl"
                  onDrop={async (e: DropEvent) => {
                    const item = e.items.find((i: DropEvent["items"][number]): i is FileDropItem => i.kind === "file");
                    if (item) void upload(await item.getFile());
                  }}
                >
                  <DropZone.Icon>
                    <FileArrowUp />
                  </DropZone.Icon>
                  <DropZone.Label>Загрузить новый {t.acc}</DropZone.Label>
                  <DropZone.Description>
                    {isCatalog ? "DOCX, XLSX, PDF, TXT, Markdown или CSV" : "Перетащите файл или выберите: Word, PDF, Excel, текст"}
                  </DropZone.Description>
                  <DropZone.Trigger>Выбрать файл</DropZone.Trigger>
                </DropZone.Area>
                <DropZone.Input accept={isCatalog ? CATALOG_ACCEPT : ACCEPT} onSelect={(files) => files[0] && void upload(files[0])} />
              </DropZone>
            )}
          </div>
        </div>
      </Card>

      <Sheet isOpen={!!draft} placement="right" onOpenChange={(o) => !o && close()}>
        <Sheet.Backdrop>
          <Sheet.Content className="w-full max-w-2xl">
            <Sheet.Dialog aria-label="Разница с действующей версией">
              {draft ? (
                <>
                  <Sheet.Header className="flex flex-col items-start gap-1">
                    <Sheet.Heading className="text-lg font-medium">Новый {t.acc}</Sheet.Heading>
                    <span className="text-muted text-sm">
                      {draft.source.filename} · {draft.source.chars.toLocaleString("ru-RU")} знаков текста · черновик, ещё не действует
                    </span>
                  </Sheet.Header>
                  <Sheet.Body className="flex flex-col gap-5">
                    {draft.warnings.length ? (
                      <div className="bg-warning/10 flex flex-col gap-1.5 rounded-xl px-4 py-3">
                        <span className="text-foreground text-sm font-medium">Проверьте перед применением · {draft.warnings.length}</span>
                        <ul className="text-foreground flex list-disc flex-col gap-1 pl-5 text-sm">
                          {draft.warnings.map((w) => (
                            <li key={w}>{w}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {kind === "regulation" && checklist ? <ChecklistPreview current={checklist} next={(draft.data.checklist as ChecklistDef[] | undefined) ?? []} /> : <DiffSummary d={draft} />}
                    {kind === "regulation" && checklist ? (
                      <OtherChanges d={draft} />
                    ) : (
                      <>
                        <DiffGroup items={draft.diff.added} tone="success" title="Добавлено" />
                        <DiffGroup items={draft.diff.changed} tone="warning" title="Изменено" />
                        <DiffGroup items={draft.diff.removed} tone="danger" title="Убрано" />
                      </>
                    )}
                  </Sheet.Body>
                  <Sheet.Footer className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-muted text-xs">Новые разборы пойдут по этой версии, прежние не пересчитываются.</span>
                    <div className="flex gap-2">
                      <Button variant="tertiary" onPress={cancel}>
                        Отменить
                      </Button>
                      <Button isPending={applying} onPress={apply}>
                        Применить
                      </Button>
                    </div>
                  </Sheet.Footer>
                </>
              ) : null}
            </Sheet.Dialog>
          </Sheet.Content>
        </Sheet.Backdrop>
      </Sheet>
    </>
  );
}

function DiffSummary({d}: {d: ReferenceImport}) {
  const unchanged = typeof d.diff.unchanged === "number" ? d.diff.unchanged : Array.isArray(d.diff.unchanged) ? d.diff.unchanged.length : null;
  const cells = [
    {n: d.diff.added.length, label: "добавлено", tone: "text-success"},
    {n: d.diff.changed.length, label: "изменено", tone: "text-warning"},
    {n: d.diff.removed.length, label: "убрано", tone: "text-danger"},
    ...(unchanged != null ? [{n: unchanged, label: "без изменений", tone: "text-foreground"}] : []),
  ];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {cells.map((c) => (
        <div key={c.label} className="bg-default/40 flex flex-col gap-0.5 rounded-xl px-4 py-3">
          <span className={`text-2xl font-medium leading-none tabular-nums ${c.n ? c.tone : "text-muted"}`}>{c.n}</span>
          <span className="text-muted text-xs">{c.label}</span>
        </div>
      ))}
    </div>
  );
}

const SECTION: Record<string, string> = {
  checklist: "Чек-лист",
  kpis: "Показатели",
  conclusion_rules: "Выводы",
  refusal_reasons: "Причины отказов",
  cause_rule: "Чья причина",
  cause_table: "Чья причина",
  errors: "Ошибки продавца",
  question_topics: "Темы вопросов",
  tariffs: "Тарифы",
  connection: "Подключение",
  equipment: "Оборудование",
  facts: "Расчётные суммы",
};

function show(v: unknown): string {
  if (v == null || v === "") return "—";
  if (typeof v === "number") return v.toLocaleString("ru-RU");
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map(show).join("; ");
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.title === "string") return o.title;
    if (typeof o.name === "string") return o.name;
    return Object.entries(o)
      .slice(0, 4)
      .map(([k, x]) => `${k}: ${show(x)}`)
      .join(", ");
  }
  return String(v);
}

function DiffGroup({title, items, tone}: {title: string; items: DiffItem[]; tone: "success" | "warning" | "danger"}) {
  if (!items.length) return null;
  const dot = tone === "success" ? "bg-success" : tone === "warning" ? "bg-warning" : "bg-danger";
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-foreground flex items-center gap-2 text-sm font-medium">
        <span className={`${dot} size-2 rounded-full`} />
        {title} · {items.length}
      </h3>
      <ul className="flex flex-col">
        {items.map((it, i) => {
          if (typeof it === "string") {
            return (
              <li key={i} className="border-separator border-b py-2 text-sm last:border-0">
                {it}
              </li>
            );
          }
          const section = it.section ? SECTION[it.section] ?? it.section : null;
          const name = it.title ?? it.code ?? it.key ?? null;
          const hasBA = "before" in it || "after" in it;
          return (
            <li key={i} className="border-separator flex flex-col gap-1 border-b py-2 last:border-0">
              <span className="text-sm">
                {section ? <span className="text-muted">{section} · </span> : null}
                <span className="text-foreground">{name ?? show(it.after ?? it.before)}</span>
                {it.field ? <span className="text-muted"> · {it.field}</span> : null}
              </span>
              {hasBA && tone === "warning" ? (
                <span className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2 text-xs">
                  <span className="bg-danger/8 text-foreground rounded-lg px-2 py-1 line-through decoration-danger/50">{show(it.before)}</span>
                  <span className="text-muted pt-1">→</span>
                  <span className="bg-success/10 text-foreground rounded-lg px-2 py-1">{show(it.after)}</span>
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export type ChecklistDef = {code: string; title: string; mandatory: boolean; elements: string[]};

const MARK = {
  new: {title: "новый", color: "success" as const},
  changed: {title: "изменён", color: "warning" as const},
  removed: {title: "убран", color: "danger" as const},
};

/** Экран подтверждения регламента: новые пункты чек-листа списком, отличия от действующего помечены. */
function ChecklistPreview({current, next}: {current: ChecklistDef[]; next: ChecklistDef[]}) {
  const byCode = new Map(current.map((c) => [c.code, c]));
  const nextCodes = new Set(next.map((c) => c.code));
  const rows = [
    ...next.map((c) => {
      const old = byCode.get(c.code);
      const mark: keyof typeof MARK | null = !old ? "new" : old.title !== c.title || old.mandatory !== c.mandatory || old.elements.join("|") !== c.elements.join("|") ? "changed" : null;
      return {c, old, mark};
    }),
    ...current.filter((c) => !nextCodes.has(c.code)).map((c) => ({c, old: c, mark: "removed" as const})),
  ];
  const count = (m: keyof typeof MARK) => rows.filter((r) => r.mark === m).length;
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h3 className="text-foreground text-sm font-medium">Чек-лист · {next.length} пунктов</h3>
        <span className="text-xs tabular-nums">
          <span className={count("new") ? "text-success" : "text-muted"}>новых {count("new")}</span>
          <span className="text-muted"> · </span>
          <span className={count("changed") ? "text-warning" : "text-muted"}>изменено {count("changed")}</span>
          <span className="text-muted"> · </span>
          <span className={count("removed") ? "text-danger" : "text-muted"}>убрано {count("removed")}</span>
        </span>
      </div>
      {rows.some((r) => r.mark) ? (
        <ul className="bg-default/40 flex flex-col gap-1.5 rounded-xl px-4 py-3">
          {rows
            .filter((r) => r.mark)
            .map(({c, mark}) => (
              <li key={`top-${c.code}-${mark}`} className="flex items-center gap-2 text-sm">
                <Chip className="w-20 justify-center" color={MARK[mark!].color} size="sm" variant="soft">
                  {MARK[mark!].title}
                </Chip>
                <span className={mark === "removed" ? "text-muted line-through" : "text-foreground"}>{c.title}</span>
              </li>
            ))}
        </ul>
      ) : (
        <p className="bg-success/8 text-foreground rounded-xl px-4 py-3 text-sm">Пункты чек-листа совпадают с действующими.</p>
      )}
      <ol className="flex flex-col gap-2">
        {rows.map(({c, old, mark}, i) => {
          const oldEls = new Set(old?.elements ?? []);
          return (
            <li key={`${c.code}-${mark ?? ""}`} className={`rounded-xl px-4 py-3 ${mark === "removed" ? "bg-danger/6" : mark ? "bg-default/50" : "bg-default/25"}`}>
              <div className="flex items-start justify-between gap-3">
                <span className={`text-sm font-medium ${mark === "removed" ? "text-muted line-through" : "text-foreground"}`}>
                  <span className="text-muted mr-2 tabular-nums">{mark === "removed" ? "—" : i + 1}</span>
                  {c.title}
                  {c.mandatory ? <span className="text-muted font-normal"> · обязательный</span> : null}
                </span>
                {mark ? (
                  <Chip className="shrink-0" color={MARK[mark].color} size="sm" variant="soft">
                    {MARK[mark].title}
                  </Chip>
                ) : null}
              </div>
              {mark === "changed" && old && old.title !== c.title ? <p className="text-muted mt-1 text-xs">было: «{old.title}»</p> : null}
              {mark !== "removed" ? (
                <ul className="mt-1.5 flex flex-col gap-0.5 pl-6 text-sm">
                  {c.elements.map((e) => (
                    <li key={e} className={mark === "changed" && !oldEls.has(e) ? "text-success" : "text-muted"}>
                      {mark === "changed" && !oldEls.has(e) ? "+ " : "· "}
                      {e}
                    </li>
                  ))}
                  {mark === "changed"
                    ? (old?.elements ?? [])
                        .filter((e) => !c.elements.includes(e))
                        .map((e) => (
                          <li key={`x-${e}`} className="text-danger line-through decoration-danger/50">
                            − {e}
                          </li>
                        ))
                    : null}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Изменения вне чек-листа — одной строкой на раздел. */
function OtherChanges({d}: {d: ReferenceImport}) {
  const sec = (it: DiffItem) => (typeof it === "string" ? null : it.section ?? null);
  const all = [
    ...d.diff.added.map((x) => ({x, k: "добавлено"})),
    ...d.diff.changed.map((x) => ({x, k: "изменено"})),
    ...d.diff.removed.map((x) => ({x, k: "убрано"})),
  ].filter(({x}) => sec(x) !== "checklist");
  if (!all.length) return <p className="text-muted text-xs">Причины, ошибки, темы вопросов, показатели и выводы остаются прежними.</p>;
  const groups = new Map<string, Record<string, number>>();
  for (const {x, k} of all) {
    const name = SECTION[sec(x) ?? ""] ?? sec(x) ?? "Другое";
    const g = groups.get(name) ?? {};
    g[k] = (g[k] ?? 0) + 1;
    groups.set(name, g);
  }
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-foreground text-sm font-medium">Другие разделы</h3>
      <ul className="flex flex-col gap-1 text-sm">
        {[...groups].map(([name, g]) => (
          <li key={name} className="flex flex-wrap gap-x-2">
            <span className="text-foreground">{name}:</span>
            <span className="text-muted">
              {Object.entries(g)
                .map(([k, n]) => `${k} ${n}`)
                .join(", ")}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** История версий — мелко и свёрнуто, внизу страницы. */
export function VersionHistory({kind}: {kind: ReferenceKind}) {
  const versions = useApi(() => referenceVersions(kind).catch(() => null));
  const list = (versions.data ?? []).filter((v) => v.status !== "draft");
  const prev = list.find((v) => v.status === "archived");
  return (
    <details className="group text-sm">
      <summary className="text-muted hover:text-foreground cursor-pointer list-none text-xs">
        История версий{list.length ? ` · ${list.length}` : ""}
        {prev ? ` · предыдущая от ${fmtDateTime(prev.created_at)}` : list.length ? "" : " · загрузок ещё не было"}
        <span className="ml-1 inline-block transition-transform group-open:rotate-90">›</span>
      </summary>
      {list.length ? (
        <ul className="mt-2 flex max-w-xl flex-col">
          {list.map((v) => (
            <li key={v.id} className="border-separator grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b py-1.5 last:border-0">
              <span className="min-w-0 truncate">
                <span className="text-foreground tabular-nums">{fmtDateTime(v.created_at)}</span>
                <span className="text-muted"> · {v.filename ?? "без файла"}</span>
              </span>
              <Chip color={STATUS[v.status].color} size="sm" variant="soft">
                {STATUS[v.status].title}
              </Chip>
            </li>
          ))}
        </ul>
      ) : null}
    </details>
  );
}
