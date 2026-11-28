import type {DataGridColumn} from "@heroui-pro/react";
import type {ReactNode} from "react";

import {ArrowDownToSquare, ArrowRightArrowLeft, ArrowRotateLeft, ChevronRight, Copy, FileText, LayoutCellsLarge, ListUl, Microphone, Plus, TrashBin} from "@gravity-ui/icons";
import {Alert, Button, Card, Checkbox, Chip, Label, Tabs, TextArea, TextField, toast} from "@heroui/react";
import {ActionBar, DataGrid, Segment} from "@heroui-pro/react";
import {buttonVariants} from "@heroui/styles";
import {Fragment, useCallback, useEffect, useMemo, useState} from "react";
import {useLocation, useNavigate, useParams, useSearchParams} from "react-router-dom";

import type {ManagerRow, Memo, QuoteRef, ShiftDetail, ShiftRecording, ShiftVisit} from "../api/types";
import {api, refs, withBase} from "../api/client";
import {REVIEW} from "../components/FindingCard";
import {ResponsiveRows} from "../components/ResponsiveRows";
import {DayResult, type ResultPart} from "../components/day/DayResult";
import {KpiTiles} from "../components/day/KpiTiles";
import {ManagerStrip} from "../components/day/ManagerStrip";
import {VisitsSheet} from "../components/VisitsSheet";
import {VisitCards} from "../components/visit/VisitCards";
import {
  CauseChip,
  EmptyBlock,
  ErrorState,
  EmptyLine,
  LoadingState,
  useOverallKpis,
  ManagerLink,
  ScoreRing,
  ManagerLinks,
  OutcomeChip,
  PageContainer,
  PageHeader,
  Panel,
  Quote,
  TimeLink,
  TrainingChip,
} from "../components/ui";
import {DrilldownLink, useDrilldown} from "../lib/drilldown";
import {RECORDING_STEPS, WORDS, fmtDate, fmtDateTime, fmtDuration, fmtTime, plural, stepIndex} from "../lib/format";
import {useApi} from "../lib/useApi";
import {resolveKpis} from "../lib/kpis";
import {dayMonth} from "../lib/period";
import type {VisitListQuery} from "../api/types";
import {DropHint, UploadRecordings, useFileDropOpen} from "../components/UploadRecordings";

type Picked = Map<number, string>; // id находки → подпись для памятки

const HEADER_ACTION = "max-sm:min-h-11 lg:max-xl:px-2.5";

export function ShiftPage() {
  const {id} = useParams();
  const shiftId = Number(id);
  const navigate = useNavigate();
  const {state} = useLocation();
  const openDetail = useDrilldown();
  const [params, setParams] = useSearchParams();
  const {data, error, loading, reload, setData} = useApi(() => api.shift(shiftId), [shiftId]);
  const [picked, setPicked] = useState<Picked>(new Map());
  const [deleting, setDeleting] = useState(false);
  const [creatingMemo, setCreatingMemo] = useState(false);
  const [upload, setUpload] = useState<{files?: File[]} | null>(null);
  const [sheet, setSheet] = useState<{q: VisitListQuery; title: string; hint?: string; link?: {to: string; label: string}} | null>(null);
  const overallKpis = useOverallKpis();
  const dragging = useFileDropOpen(useCallback((files: File[]) => setUpload({files}), []));
  const tab = params.get("tab") ?? "reasons";
  const view = params.get("view") === "table" ? "table" : "tiles";
  const outcome = params.get("outcome");
  const part = outcome && Object.hasOwn(PART_LABEL, outcome) ? outcome as keyof typeof PART_LABEL : null;

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v === null) next.delete(k);
    else next.set(k, v);
    setParams(next, {replace: true, state});
  };

  const toggle = (ids: number[], label: string, on: boolean) =>
    setPicked((prev) => {
      const next = new Map(prev);
      ids.forEach((i) => (on ? next.set(i, label) : next.delete(i)));
      return next;
    });

  // Пока запись разбирается — обновляем выезд сам.
  const processing = (data?.recordings ?? []).some((r) => r.status !== "done" && r.status !== "error");
  useEffect(() => {
    if (!processing) return;
    const t = window.setInterval(reload, 4000);
    return () => window.clearInterval(t);
  }, [processing, reload]);

  /** Создать памятку из находок (один платный вызов модели) и открыть её. */
  const buildMemo = async (ids: Picked, auto: boolean) => {
    if (!ids.size) {
      toast.warning(auto ? "Не нашлось частых ошибок и удачных приёмов для памятки" : "Сначала отметьте находки");
      return;
    }
    setCreatingMemo(true);
    try {
      const m = await api.createMemo(shiftId, [...ids.keys()]);
      setData((d) => ({...d, memos: [m, ...d.memos.filter((x) => x.id !== m.id)]}));
      setPicked(new Map());
      setParam("tab", "memo");
      toast.success("Памятка готова", {description: auto ? "Собрана по самым частым потерям и удачным приёмам" : undefined});
    } catch (e) {
      toast.danger("Не удалось создать памятку", {description: e instanceof Error ? e.message : undefined});
    } finally {
      setCreatingMemo(false);
    }
  };

  const back = {href: "/#dashboard-shifts", label: "К выездам"};
  if (error || !data) {
    return (
      <PageContainer wide>
        <PageHeader compact back={back} title="Выезд" />
        {loading && !data ? <LoadingState rows={5} /> : <ErrorState message={error ?? "Выезд не найден"} onRetry={reload} />}
      </PageContainer>
    );
  }

  const s = data.shift;
  const t = data.totals;
  const pickedCount = new Set(picked.values()).size;
  const split = {
    applications: t.applications,
    seller: t.lost_seller,
    external: t.lost_external,
    unknown: Math.max(0, t.visits - t.applications - t.lost_seller - t.lost_external),
  };
  const board = resolveKpis(
    data,
    {
      visits: t.visits,
      ...split,
      checklistPct: t.avg_score_pct,
      redErrors: data.visits.reduce((acc, v) => acc + v.red_errors, 0),
      questions: data.questions.reduce((acc, q) => acc + q.count, 0),
      unanswered: data.questions.reduce((acc, q) => acc + q.answered_partial + q.answered_none, 0),
    },
    {avg: overallKpis},
  );
  const recs = data.recordings ?? [];
  const hasVisits = data.visits.length > 0;
  const hasProblem = recs.some((r) => r.status === "error");
  const managerList = s.managers?.length ? refs(s.managers) : data.managers.map((m) => ({id: m.id, name: m.name}));
  const visibleVisits = part ? filterVisits(data.visits, part) : data.visits;
  const emptyVisits = <EmptyBlock title="Визитов нет" description="Запись ещё обрабатывается или визиты не выделены." />;
  const addRecording = () => setUpload({});

  const counts: Record<string, number> = {
    visits: data.visits.length,
    reasons: data.reasons.length,
    broken: data.broken_moments.length,
    questions: data.questions.length,
    practices: data.practices.length,
  };

  return (
    <PageContainer wide>
      <PageHeader
        compact
        back={back}
        actions={
          <>
            {!hasVisits ? (
              <Button
                isPending={deleting}
                variant="danger-soft"
                onPress={async () => {
                  setDeleting(true);
                  try {
                    await api.deleteShift(shiftId);
                    toast.success("Выезд удалён");
                    navigate("/");
                  } catch (e) {
                    if (!(e instanceof Error && e.message === "Действие отменено")) toast.danger("Не удалось удалить выезд", {description: e instanceof Error ? e.message : undefined});
                  } finally {
                    setDeleting(false);
                  }
                }}
              >
                <TrashBin className="size-4" />
                Удалить выезд
              </Button>
            ) : null}
            {hasVisits ? (
              <a className={buttonVariants({size: "md", variant: "tertiary", className: HEADER_ACTION})} download href={withBase(`/api/export/visits.csv?shift_id=${shiftId}`)}>
                <ArrowDownToSquare aria-hidden className="size-4" />
                Выгрузить в Excel
              </a>
            ) : null}
            {hasVisits ? (
              <Button className={HEADER_ACTION} onPress={addRecording}>
                <Plus aria-hidden className="size-4" />
                Добавить запись
              </Button>
            ) : null}
          </>
        }
        badges={s.is_training ? <TrainingChip /> : null}
        description={
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {s.district ? <span>{s.district}</span> : null}
            <ManagerLinks list={managerList} />
          </div>
        }
        title={`${s.location} · ${dayMonth(s.date)}`}
      />

      {!hasVisits ? (
        <EmptyShift recs={recs} onAdd={addRecording} onChanged={reload} />
      ) : (
        <>
          <DayResult
            action={
              <Button className="max-sm:min-h-11" isPending={creatingMemo} size="sm" variant="tertiary" onPress={() => buildMemo(autoPick(data), true)}>
                <FileText aria-hidden className="size-4 shrink-0" />
                Собрать памятку
              </Button>
            }
            conclusion={board.conclusion}
            n={{
              visits: t.visits,
              applications: t.applications,
              thinking: t.thinking,
              thinkingContact: t.thinking_contact ?? null,
              notFit: t.not_fit,
              seller: t.lost_seller,
              external: t.lost_external,
              unknown: split.unknown,
            }}
            subtitle={[`${recs.length} ${plural(recs.length, ["запись", "записи", "записей"])}`, recDuration(recs)].filter(Boolean).join(" · ")}
            title="Итог выезда"
            onOpen={(p: ResultPart) => {
              const map: Record<ResultPart, {q: VisitListQuery; title: string}> = {
                visits: {q: {}, title: "Все визиты"},
                applications: {q: {outcome: "application"}, title: "Визиты с заявкой"},
                thinking: {q: {outcome: "thinking"}, title: "Ушли подумать"},
                not_fit: {q: {outcome: "not_fit"}, title: "Не подошли условия"},
                seller: {q: {cause: "seller"}, title: WORDS.lossTitle},
                external: {q: {cause: "external"}, title: "Отказы из-за внешних условий"},
                unknown: {q: {cause: "unknown"}, title: "Причина отказа не определена"},
                refusal: {q: {outcome: "refusal"}, title: "Ушли без заявки"},
              };
              setSheet({q: {shift_id: shiftId, ...map[p].q}, title: `${map[p].title} · ${s.location}`});
            }}
          />

          <KpiTiles vsAvg kpis={board.kpis} />

          {data.manager_stats?.length ? (
            <ManagerStrip
              rows={data.manager_stats}
              showPlaces={false}
              title="Кто работал"
              onOpen={(m) => setSheet({q: {shift_id: shiftId, manager_id: m.id}, title: `${m.name} · ${s.location}`, link: {to: `/managers/${m.id}`, label: "Карточка менеджера"}})}
            />
          ) : null}

          {hasProblem || processing ? <RecordingsBlock recs={recs} onAdd={addRecording} onChanged={reload} /> : null}

          <span id="shift-tabs" className="-mb-8 block scroll-mt-4" />
          <Tabs selectedKey={tab} onSelectionChange={(k) => setParam("tab", String(k) === "reasons" ? null : String(k))}>
            <Tabs.ListContainer className="overflow-x-auto">
              <Tabs.List aria-label="Разделы выезда">
                {[
                  ["reasons", "Причины отказов"],
                  ["broken", "Где сломался разговор"],
                  ["practices", "Удачные приёмы"],
                  ["questions", "Вопросы жителей"],
                  ["visits", "Визиты"],
                  ["memo", "Памятка"],
                ].map(([key, title]) => (
                  <Tabs.Tab key={key} id={key}>
                    <span className="whitespace-nowrap">
                      {title}
                      {key === "memo" ? (pickedCount ? ` · выбрано ${picked.size}` : "") : ` · ${counts[key]}`}
                    </span>
                    <Tabs.Indicator />
                  </Tabs.Tab>
                ))}
              </Tabs.List>
            </Tabs.ListContainer>

            <Tabs.Panel className="@container/rows flex flex-col gap-3 pt-4" id="visits">
              <div className="hidden justify-end @min-[60rem]/rows:flex">
                <Segment aria-label="Вид списка" selectedKey={view} size="sm" onSelectionChange={(k) => setParam("view", k === "table" ? "table" : null)}>
                  <Segment.Item id="tiles">
                    <LayoutCellsLarge className="size-3.5" />
                    Плитка
                  </Segment.Item>
                  <Segment.Item id="table">
                    <ListUl className="size-3.5" />
                    Таблица
                  </Segment.Item>
                </Segment>
              </div>
              {part ? (
                <div className="bg-default/60 flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-sm">
                  <span>
                    Показаны визиты: <span className="font-medium">{PART_LABEL[part]}</span> · {visibleVisits.length} из {data.visits.length}
                  </span>
                  <Button size="sm" variant="ghost" onPress={() => setParam("outcome", null)}>
                    Показать все визиты
                  </Button>
                </div>
              ) : null}
              <ResponsiveRows desktop={view === "tiles"
                ? <VisitTiles visits={visibleVisits} />
                : <VisitsGrid managers={data.managers} showManager={data.managers.length > 1} visits={visibleVisits} />}>
                <VisitCards empty={emptyVisits} inShift label="Визиты выезда" managers={data.managers} visits={visibleVisits} />
              </ResponsiveRows>
            </Tabs.Panel>
            <Tabs.Panel className="pt-4" id="reasons">
              <Reasons data={data} picked={picked} toggle={toggle} />
            </Tabs.Panel>
            <Tabs.Panel className="pt-4" id="broken">
              <Broken data={data} picked={picked} toggle={toggle} />
            </Tabs.Panel>
            <Tabs.Panel className="pt-4" id="questions">
              <Questions data={data} picked={picked} toggle={toggle} />
            </Tabs.Panel>
            <Tabs.Panel className="pt-4" id="practices">
              <Practices data={data} picked={picked} toggle={toggle} />
            </Tabs.Panel>
            <Tabs.Panel className="pt-4" id="memo">
              <MemoTab
                creating={creatingMemo}
                memos={data.memos}
                picked={picked}
                onAuto={() => buildMemo(autoPick(data), true)}
                onClear={() => setPicked(new Map())}
                onCreate={() => buildMemo(picked, false)}
                onMemo={(m) => setData((d) => ({...d, memos: [m, ...d.memos.filter((x) => x.id !== m.id)]}))}
                onOpenTab={(k) => setParam("tab", k)}
              />
            </Tabs.Panel>
          </Tabs>

          {!hasProblem && !processing && recs.length ? <RecordingsBlock recs={recs} onAdd={addRecording} onChanged={reload} /> : null}
        </>
      )}
      <ActionBar aria-label="Выбранные находки" isOpen={picked.size > 0 && tab !== "memo"}>
        <ActionBar.Prefix>
          <span className="text-sm">Выбрано {picked.size}</span>
        </ActionBar.Prefix>
        <ActionBar.Suffix>
          <Button size="sm" variant="ghost" onPress={() => setPicked(new Map())}>
            Снять выбор
          </Button>
          <Button isPending={creatingMemo} size="sm" onPress={() => buildMemo(picked, false)}>
            <FileText className="size-4" />
            Создать памятку
          </Button>
        </ActionBar.Suffix>
      </ActionBar>
      <UploadRecordings
        initialFiles={upload?.files}
        isOpen={!!upload}
        shiftId={shiftId}
        onClose={() => {
          setUpload(null);
          reload();
        }}
      />
      <DropHint show={dragging && !upload} />
      <VisitsSheet hint={sheet?.hint} link={sheet?.link} query={sheet?.q ?? null} title={sheet?.title ?? ""} onClose={() => setSheet(null)} />
    </PageContainer>
  );
}

function recDuration(recs: ShiftRecording[]): string | null {
  const sec = recs.reduce((a, r) => a + (r.duration_sec ?? 0), 0);
  if (!sec) return null;
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h ? `${h} ч ${m} мин записей` : `${m} мин записей`;
}

/* ───────────── От числа к визитам ───────────── */

const PART_LABEL = {applications: "с заявкой", seller: `потеряны ${WORDS.bySeller}`, external: "потеряны по внешним причинам", unknown: "причина не определена"} as const;

function filterVisits(visits: ShiftVisit[], part: keyof typeof PART_LABEL): ShiftVisit[] {
  return visits.filter((v) => {
    if (part === "applications") return v.outcome === "application";
    if (part === "seller") return v.cause === "seller" || v.cause === "mixed";
    if (part === "external") return v.cause === "external";
    return v.outcome !== "application" && (!v.cause || v.cause === "unknown");
  });
}

/* ───────────── Пустой или упавший выезд объясняет себя ───────────── */

function EmptyShift({recs, onAdd, onChanged}: {recs: ShiftRecording[]; onAdd: () => void; onChanged: () => void}) {
  if (!recs.length) {
    return (
      <Card className="rounded-2xl">
        <Card.Content>
          <EmptyBlock
            action={
              <Button onPress={onAdd}>
                <Microphone className="size-4" />
                Добавить запись
              </Button>
            }
            description="Запишите разговоры в автобусе или загрузите готовый файл — визиты, причины отказов и ошибки появятся после разбора."
            icon={<Microphone />}
            title="В этом выезде ещё нет записей"
          />
        </Card.Content>
      </Card>
    );
  }
  const failed = recs.some((r) => r.status === "error");
  const running = recs.some((r) => r.status !== "done" && r.status !== "error");
  return (
    <div className="flex flex-col gap-3">
      <p className="text-foreground text-sm">
        {failed
          ? "Визитов пока нет: разбор записи остановился с ошибкой. Ниже — что случилось и что можно сделать."
          : running
            ? "Визитов пока нет: запись ещё разбирается. Они появятся здесь, когда разбор дойдёт до конца — страница обновится сама."
            : "Разбор закончен, но визитов в записи не нашлось: возможно, в ней нет разговоров с посетителями."}
      </p>
      <RecordingsBlock recs={recs} onAdd={onAdd} onChanged={onChanged} />
    </div>
  );
}

function RecordingsBlock({recs, onAdd, onChanged}: {recs: ShiftRecording[]; onAdd: () => void; onChanged: () => void}) {
  const [busy, setBusy] = useState<number | null>(null);
  const again = async (id: number) => {
    setBusy(id);
    try {
      await api.reprocess(id);
      toast.success("Запись отправлена на разбор заново");
      onChanged();
    } catch (e) {
      toast.danger("Не получилось", {description: e instanceof Error ? e.message : undefined});
    } finally {
      setBusy(null);
    }
  };
  return (
    <Panel
      actions={
        <Button size="sm" variant="secondary" onPress={onAdd}>
          <Plus className="size-4" />
          Добавить запись
        </Button>
      }
      title={`Записи выезда · ${recs.length}`}
    >
      <ul className="flex flex-col gap-4">
        {recs.map((r) => {
          const failed = r.status === "error";
          const current = r.status === "done" ? RECORDING_STEPS.length : stepIndex(r.status);
          return (
            <li key={r.id} className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  <span className="text-foreground">{r.kind === "audio" ? "Запись звука" : "Расшифровка"}</span>
                  <span className="text-muted">
                    {" "}
                    · {fmtDateTime(r.created_at)}
                    {r.duration_sec ? ` · ${fmtDuration(r.duration_sec)}` : ""} ·{" "}
                  </span>
                  {r.manager ? <ManagerLink id={r.manager.id} name={r.manager.name} /> : <span className="text-muted">менеджер не указан</span>}
                </span>
                {failed ? (
                  <Chip color="danger" size="sm" variant="soft">ошибка обработки</Chip>
                ) : r.status === "done" ? (
                  <Chip color="success" size="sm" variant="soft">
                    готово · {r.visits} {plural(r.visits, ["визит", "визита", "визитов"])}
                  </Chip>
                ) : (
                  <Chip color="accent" size="sm" variant="soft">
                    идёт разбор · этап «{RECORDING_STEPS[current]?.title}»
                    {r.progress ? `, ${r.progress}` : ""}
                  </Chip>
                )}
              </div>
              {failed ? (
                <Alert status="danger">
                  <Alert.Indicator />
                  <Alert.Content>
                    <Alert.Title>Разбор остановился</Alert.Title>
                    <Alert.Description>{r.error ?? "Причина не сообщена сервером"}</Alert.Description>
                  </Alert.Content>
                  <Button isPending={busy === r.id} size="sm" variant="secondary" onPress={() => again(r.id)}>
                    <ArrowRotateLeft className="size-4" />
                    Разобрать заново
                  </Button>
                </Alert>
              ) : r.status !== "done" ? (
                <div aria-hidden className="bg-default h-1.5 w-full overflow-hidden rounded-full">
                  <div className="bg-accent h-full transition-[width]" style={{width: `${((current + 0.5) / RECORDING_STEPS.length) * 100}%`}} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function shortTitle(title: string): string {
  const t = title.replace(/^в\s+\d+\s+визит\S*\s+из\s+\d+[,:]?\s*/i, "");
  return t ? t[0].toUpperCase() + t.slice(1) : title;
}

/* ───────────── Визиты плиткой ───────────── */

function VisitTiles({visits}: {visits: ShiftVisit[]}) {
  const openDetail = useDrilldown();
  return (
    <div className="grid auto-rows-fr gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {visits.map((v) => (
        <Card
          key={v.id}
          aria-label={`Открыть визит ${v.no}`}
          className="lift hover:bg-default/40 h-full cursor-pointer rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
          role="link"
          tabIndex={0}
          onClick={() => openDetail(`/visits/${v.id}`)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            openDetail(`/visits/${v.id}`);
          }}
        >
          <Card.Content className="flex h-full flex-col gap-3">
            <div className="flex items-start justify-between gap-2">
              <span className="flex min-w-0 flex-col">
                <span className="text-foreground text-sm font-medium">
                  Визит {v.no} · <span className="text-muted tabular-nums">{fmtTime(v.start_sec)}</span>
                </span>
                <span className="text-muted truncate text-xs">{v.client_name ?? v.client_short ?? "посетитель не представился"}</span>
              </span>
              <OutcomeChip outcome={v.outcome} />
            </div>
            <p className="text-foreground line-clamp-2 text-sm">{v.headline}</p>
            {v.reason_title ? (
              <div className="flex min-w-0 items-center gap-1.5 text-xs">
                <span className="text-foreground truncate">{v.reason_title}</span>
                <CauseChip cause={v.cause} short />
              </div>
            ) : null}
            <div className="border-separator mt-auto flex items-center gap-5 border-t pt-3">
              <ScoreRing pct={v.score_pct} size={36} />
              <span className="flex items-baseline gap-1.5">
                <span className={`text-lg font-medium tabular-nums ${v.red_errors ? "text-danger" : "text-muted"}`}>{v.red_errors}</span>
                <span className="text-muted text-xs">{plural(v.red_errors, ["грубая ошибка", "грубые ошибки", "грубых ошибок"])}</span>
              </span>
            </div>
          </Card.Content>
        </Card>
      ))}
    </div>
  );
}

/* ───────────── Визиты ───────────── */

function VisitsGrid({visits, showManager, managers}: {visits: ShiftVisit[]; showManager: boolean; managers: ManagerRow[]}) {
  const openDetail = useDrilldown();
  const columns = useMemo<DataGridColumn<ShiftVisit>[]>(
    () => [
      {id: "no", accessorKey: "no", header: "№", allowsSorting: true, minWidth: 56, width: 56, cell: (v) => <span className="tabular-nums">{v.no}</span>},
      {
        id: "start",
        header: "Начало",
        minWidth: 96,
        cell: (v) => (
          <div className="flex flex-col items-start">
            <TimeLink sec={v.start_sec} visitId={v.id} />
            <span className="text-muted whitespace-nowrap px-1 text-xs">{fmtDuration(v.duration_sec)}</span>
          </div>
        ),
      },
      {
        id: "headline",
        header: "Чем закончился",
        isRowHeader: true,
        minWidth: 270,
        cell: (v) => (
          <div className="flex flex-col items-start gap-1 py-0.5">
            <div className="flex flex-wrap gap-1">
              <OutcomeChip outcome={v.outcome} />
              {v.insufficient_data ? (
                <Chip size="sm" variant="soft">
                  недостаточно данных
                </Chip>
              ) : null}
            </div>
            <span className="text-foreground text-sm">{v.headline}</span>
          </div>
        ),
      },
      {
        id: "reason",
        header: "Причина отказа",
        minWidth: 180,
        cell: (v) =>
          v.reason_title ? (
            <div className="flex flex-col items-start gap-1">
              <span className="text-sm">{v.reason_title}</span>
              <CauseChip cause={v.cause} short />
            </div>
          ) : (
            <span className="text-muted text-sm">—</span>
          ),
      },
      {id: "score", accessorKey: "score_pct", header: "Чек-лист", allowsSorting: true, align: "end", minWidth: 110, cell: (v) => <span className="tabular-nums">{v.score_pct != null ? `${v.score_pct}\u00a0%` : "—"}</span>},
      {
        id: "red",
        accessorKey: "red_errors",
        header: "Грубых ошибок",
        allowsSorting: true,
        align: "end",
        minWidth: 110,
        cell: (v) => <span className={`tabular-nums ${v.red_errors ? "text-danger font-medium" : "text-muted"}`}>{v.red_errors}</span>,
      },
      {id: "contact", header: "Контакт", minWidth: 90, cell: (v) => <span className="text-sm">{v.contact_left ? "оставил" : "нет"}</span>},
      ...(showManager
        ? [{id: "manager", header: "Менеджер", minWidth: 150, cell: (v: ShiftVisit) => <ManagerLink className="text-sm" id={v.manager_id ?? managers.find((m) => m.name === v.manager)?.id} name={v.manager} />}]
        : []),
      {id: "go", header: <span className="sr-only">Открыть</span>, minWidth: 40, width: 40, cell: () => <ChevronRight className="text-muted size-4" />},
    ],
    [showManager, managers],
  );
  return (
    <DataGrid
      aria-label="Визиты выезда"
      columns={columns}
      contentClassName="min-w-[940px]"
      data={visits}
      getRowId={(v) => v.id}
      renderEmptyState={() => <EmptyBlock title="Визитов нет" description="Запись ещё обрабатывается или визиты не выделены." />}
      verticalAlign="top"
      onRowAction={(key) => openDetail(`/visits/${key}`)}
    />
  );
}

/* ───────────── Общие кусочки вкладок ───────────── */

type TabProps = {data: ShiftDetail; picked: Picked; toggle: (ids: number[], label: string, on: boolean) => void};

function Pick({ids, label, picked, toggle}: {ids: number[]; label: string; picked: Picked; toggle: TabProps["toggle"]}) {
  const valid = ids.filter((x) => x != null);
  const on = valid.length > 0 && valid.every((i) => picked.has(i));
  return (
    <Checkbox
      aria-label="Добавить в памятку"
      isDisabled={!valid.length}
      isSelected={on}
      variant="secondary"
      onChange={(v) => toggle(valid, label, v)}
    >
      <Checkbox.Content>
        <Checkbox.Control>
          <Checkbox.Indicator />
        </Checkbox.Control>
        <span className="text-foreground shrink-0 whitespace-nowrap text-sm">В памятку</span>
      </Checkbox.Content>
    </Checkbox>
  );
}

function ItemCard({title, aside, children, pick}: {title: ReactNode; aside?: ReactNode; children?: ReactNode; pick?: ReactNode}) {
  return (
    <Card className="rounded-2xl">
      <Card.Content className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1.5">{typeof title === "string" ? <h3 className="text-foreground text-sm font-medium">{title}</h3> : title}{aside}</div>
          {pick}
        </div>
        {children}
      </Card.Content>
    </Card>
  );
}

function Examples({items}: {items: QuoteRef[]}) {
  if (!items.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      {items.map((e, i) => (
        <Quote
          key={`${e.finding_id ?? i}-${i}`}
          meta={[e.visit_no != null ? `Визит ${e.visit_no}` : null, e.manager].filter(Boolean).join(" · ")}
          quote={e.quote}
          sec={e.start_sec}
          segIdx={e.segment_idx}
          visitId={e.visit_id}
        />
      ))}
    </div>
  );
}

const ids = (xs: QuoteRef[]) => xs.map((x) => x.finding_id).filter((x): x is number => x != null);

/* ───────────── Причины отказов ───────────── */

function Reasons({data, picked, toggle}: TabProps) {
  if (!data.reasons.length) return <EmptyLine>Отказов нет — все визиты этого выезда закончились заявкой.</EmptyLine>;
  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 lg:grid-cols-2 [&>*:only-child]:col-span-full">
        {data.reasons.map((r) => (
          <ItemCard
            key={r.reason_code}
            aside={
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-muted text-xs">
                  {r.count} {plural(r.count, ["визит", "визита", "визитов"])}:
                </span>
                <Chip color={r.seller ? "danger" : "default"} size="sm" variant="soft">
                  {WORDS.nom} {r.seller}
                </Chip>
                <Chip size="sm" variant="soft">
                  внешние {r.external}
                </Chip>
                {r.count - r.seller - r.external > 0 ? (
                  <Chip size="sm" variant="tertiary">
                    неясно {r.count - r.seller - r.external}
                  </Chip>
                ) : null}
              </div>
            }
            pick={<Pick ids={ids(r.examples)} label={`Причина отказа: ${r.title}`} picked={picked} toggle={toggle} />}
            title={r.title}
          >
            <SplitBar external={r.external} seller={r.seller} total={r.count} />
            <Examples items={r.examples} />
          </ItemCard>
        ))}
      </div>

      {false && data.competitors.length ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-foreground text-base font-medium">Упоминания конкурентов</h2>
          <div className="grid gap-4 lg:grid-cols-2 [&>*:only-child]:col-span-full">
            {data.competitors.map((c, i) => (
              <ItemCard key={i} aside={<span className="text-muted text-xs">упоминаний: {c.mentions} · цены: {c.prices.join(", ") || "не названы"}</span>} title={c.name}>
                <Examples items={c.examples} />
              </ItemCard>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

/** Полоса «продавец / внешние» — своя, т. к. в наборе нет составного индикатора на две доли. */
function SplitBar({seller, external, total}: {seller: number; external: number; total: number}) {
  if (!total) return null;
  return (
    <div aria-hidden className="bg-default flex h-1.5 w-full overflow-hidden rounded-full">
      <div className="bg-danger h-full" style={{width: `${(seller / total) * 100}%`}} />
      <div className="bg-muted/50 h-full" style={{width: `${(external / total) * 100}%`}} />
    </div>
  );
}

/* ───────────── Где сломался разговор ───────────── */

function Broken({data, picked, toggle}: TabProps) {
  if (!data.broken_moments.length) return <EmptyLine>Разговоры не ломались: грубых ошибок, которые могли стоить продажи, не найдено.</EmptyLine>;
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-4 lg:grid-cols-2 [&>*:only-child]:col-span-full">
        {data.broken_moments.map((b) => (
          <ItemCard
            key={b.finding_id}
            aside={
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-muted text-xs">
                  <DrilldownLink className="hover:text-accent underline underline-offset-2" to={`/visits/${b.visit_id}`}>
                    Визит {b.visit_no}
                  </DrilldownLink>{" "}
                  · <ManagerLink id={data.managers.find((m) => m.name === b.manager)?.id} name={b.manager} />
                </span>
                <Chip color={REVIEW[b.review].color} size="sm" variant="soft">
                  {REVIEW[b.review].title}
                </Chip>
              </div>
            }
            pick={<Pick ids={[b.finding_id]} label={b.title} picked={picked} toggle={toggle} />}
            title={b.title}
          >
            <Quote quote={b.quote} sec={b.start_sec} segIdx={b.segment_idx} visitId={b.visit_id} />
            {b.fix ? (
              <div className="flex flex-col gap-0.5">
                <span className="text-muted text-xs">Как надо было</span>
                <p className="text-foreground text-sm">{b.fix}</p>
              </div>
            ) : null}
          </ItemCard>
        ))}
      </div>
    </div>
  );
}

/* ───────────── Вопросы жителей ───────────── */

function Questions({data, picked, toggle}: TabProps) {
  if (!data.questions.length) return <EmptyLine>Вопросов жителей не записано.</EmptyLine>;
  return (
    <div className="grid gap-4 lg:grid-cols-2 [&>*:only-child]:col-span-full">
      {data.questions.map((q) => (
        <ItemCard
          key={q.topic}
          aside={
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-muted text-xs">
                спросили {q.count} {plural(q.count, ["раз", "раза", "раз"])}, ответ:
              </span>
              <Chip color="success" size="sm" variant="soft">
                полный {q.answered_full}
              </Chip>
              <Chip color="warning" size="sm" variant="soft">
                частичный {q.answered_partial}
              </Chip>
              <Chip color={q.answered_none ? "danger" : "default"} size="sm" variant="soft">
                нет {q.answered_none}
              </Chip>
            </div>
          }
          pick={<Pick ids={ids(q.examples)} label={`Вопрос жителей: ${q.topic}`} picked={picked} toggle={toggle} />}
          title={q.topic}
        >
          <Examples items={q.examples} />
        </ItemCard>
      ))}
    </div>
  );
}

/* ───────────── Удачные приёмы ───────────── */

function Practices({data, picked, toggle}: TabProps) {
  if (!data.practices.length) return <EmptyLine>Удачных приёмов не найдено: приём считается удачным, если после него возражение снято и визит закончился заявкой или контактом.</EmptyLine>;
  return (
    <div className="grid gap-4 lg:grid-cols-2 [&>*:only-child]:col-span-full">
      {data.practices.map((p) => (
        <ItemCard
          key={p.title}
          aside={
            <span className="text-muted text-xs">
              сработал в {p.worked} из {p.of} {plural(p.of, ["случая", "случаев", "случаев"])}
            </span>
          }
          pick={<Pick ids={ids(p.examples)} label={`Удачный приём: ${p.title}`} picked={picked} toggle={toggle} />}
          title={p.title}
        >
          <Examples items={p.examples} />
        </ItemCard>
      ))}
    </div>
  );
}

/* ───────────── Памятка ───────────── */

/** Правило «главные потери»: до трёх самых частых закономерностей с тоном «продавец» (по одной находке-примеру)
 *  плюс до двух удачных приёмов. Возвращает id находок и подписи для списка. */
function autoPick(data: ShiftDetail): Picked {
  const m: Picked = new Map();
  [...data.patterns]
    .filter((p) => p.tone === "seller")
    .sort((a, b) => (b.count ?? b.visit_ids.length) - (a.count ?? a.visit_ids.length))
    .slice(0, 3)
    .forEach((p) => {
      const id = p.examples?.find((e) => (e as {finding_id?: number}).finding_id != null) as {finding_id?: number} | undefined;
      const fid = id?.finding_id ?? p.finding_ids?.[0];
      if (fid != null) m.set(fid, shortTitle(p.title));
    });
  [...data.practices]
    .sort((a, b) => b.worked - a.worked)
    .slice(0, 2)
    .forEach((p) => {
      const fid = p.examples.find((e) => e.finding_id != null)?.finding_id;
      if (fid != null) m.set(fid, `Удачный приём: ${p.title}`);
    });
  return m;
}

/** Текст памятки → заголовок, пункты «что случилось → как лучше», прочие абзацы. */
function parseMemo(text: string): {title: string; items: {what: string; better: string | null}[]; paras: string[]} {
  const blocks = text.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  const title = blocks.shift() ?? "Памятка";
  const items: {what: string; better: string | null}[] = [];
  const paras: string[] = [];
  for (const b of blocks) {
    if (/^что случилось\s*→\s*как лучше$/i.test(b)) continue;
    const lines = b.split("\n").map((l) => l.trim()).filter(Boolean);
    let pushed = false;
    for (const l of lines) {
      const m = l.match(/^(?:\d+[.)]|[—–•-])\s+(.*)$/);
      if (m) {
        const [what, ...rest] = m[1].split(/\s+→\s+/);
        items.push({what: what.trim(), better: rest.length ? rest.join(" → ").trim() : null});
        pushed = true;
      }
    }
    if (!pushed) paras.push(b);
  }
  return {title, items, paras};
}

/** Цитаты «…» в тексте памятки — выделяем. */
function withQuotes(t: string): ReactNode {
  const parts = t.split(/(«[^»]+»)/g);
  return parts.map((x, i) => (x.startsWith("«") ? <q key={i} className="bg-default/70 text-foreground rounded px-1 not-italic [quotes:none]">{x}</q> : <Fragment key={i}>{x}</Fragment>));
}

function MemoTab({
  memos,
  picked,
  onClear,
  onCreate,
  onAuto,
  creating,
  onMemo,
  onOpenTab,
}: {
  memos: Memo[];
  picked: Picked;
  onClear: () => void;
  onCreate: () => void;
  onAuto: () => void;
  creating: boolean;
  onMemo: (m: Memo) => void;
  onOpenTab: (k: string) => void;
}) {
  const [currentId, setCurrentId] = useState<number | null>(memos[0]?.id ?? null);
  const current = memos.find((m) => m.id === currentId) ?? memos[0] ?? null;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(current?.text ?? "");
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [canSend, setCanSend] = useState(false);

  useEffect(() => {
    setText(current?.text ?? "");
    setEditing(false);
  }, [current?.id, current?.text]);

  useEffect(() => {
    if (memos[0] && memos[0].id !== currentId) setCurrentId(memos[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memos[0]?.id]);

  // «Отправить команде» — только если настроен Telegram или вебхук.
  useEffect(() => {
    api
      .settings()
      .then((st) => setCanSend(!!(st.integrations?.telegram?.configured || st.integrations?.webhook?.configured)))
      .catch(() => setCanSend(false));
  }, []);

  const labels = [...new Set(picked.values())];
  const memo = current ? parseMemo(current.text) : null;

  const save = async () => {
    if (!current) return;
    setSaving(true);
    try {
      const m = await api.updateMemo(current.id, text);
      onMemo(m);
      setEditing(false);
      toast.success("Правки сохранены");
    } catch (e) {
      toast.danger("Не удалось сохранить", {description: e instanceof Error ? e.message : undefined});
    } finally {
      setSaving(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(current?.text ?? "");
      toast.success("Текст памятки скопирован");
    } catch {
      toast.warning("Браузер не дал скопировать — выделите текст и скопируйте вручную");
    }
  };

  const send = async () => {
    if (!current) return;
    setSending(true);
    try {
      const r = await api.sendMemo(current.id);
      toast.success(r.channels?.length ? `Отправлено: ${r.channels.join(", ")}` : "Памятка отправлена команде");
    } catch (e) {
      if (!(e instanceof Error && e.message === "Действие отменено")) toast.danger("Не удалось отправить", {description: e instanceof Error ? e.message : undefined});
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted text-sm">
          {labels.length ? `Отмечено находок: ${picked.size}` : "Отметьте находки на других вкладках или соберите памятку по правилу."}
        </p>
        <div className="flex flex-wrap gap-2">
          {labels.length ? (
            <>
              <Button variant="ghost" onPress={onClear}>
                Снять отметки
              </Button>
              <Button isPending={creating} variant="secondary" onPress={onCreate}>
                <FileText className="size-4" />
                Создать памятку из отмеченного
              </Button>
            </>
          ) : (
            <Button variant="tertiary" onPress={() => onOpenTab("broken")}>
              Выбрать вручную
            </Button>
          )}
          <Button isPending={creating && !labels.length} onPress={onAuto}>
            <FileText className="size-4" />
            Собрать памятку по главным потерям
          </Button>
        </div>
      </div>

      {current && memo ? (
        <Card className="rounded-2xl" id="memo-print">
          <Card.Content className="flex flex-col gap-5 p-7">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <span className="text-muted text-xs">Памятка команде · {fmtDateTime(current.created_at)}</span>
                <h3 className="text-foreground text-xl font-medium leading-snug">{memo.title}</h3>
              </div>
              <div className="flex flex-wrap gap-2 print:hidden">
                {editing ? (
                  <>
                    <Button variant="ghost" onPress={() => (setText(current.text), setEditing(false))}>
                      Отмена
                    </Button>
                    <Button isDisabled={text === current.text} isPending={saving} onPress={save}>
                      Сохранить
                    </Button>
                  </>
                ) : (
                  <>
                    <Button variant="tertiary" onPress={() => setEditing(true)}>
                      Править
                    </Button>
                    <Button variant="tertiary" onPress={copy}>
                      <Copy className="size-4" />
                      Скопировать
                    </Button>
                    <Button variant="tertiary" onPress={() => window.print()}>
                      Напечатать
                    </Button>
                    {canSend ? (
                      <Button isPending={sending} variant="secondary" onPress={send}>
                        Отправить команде
                      </Button>
                    ) : null}
                  </>
                )}
              </div>
            </div>

            {editing ? (
              <TextField fullWidth aria-label="Текст памятки" value={text} onChange={setText}>
                <Label className="sr-only">Текст памятки</Label>
                <TextArea fullWidth className="min-h-96 resize-y text-sm leading-relaxed" />
              </TextField>
            ) : (
              <>
                {memo.items.length ? (
                  <ol className="flex flex-col gap-3">
                    <li className="text-muted hidden grid-cols-[2rem_1fr_1fr] gap-4 text-xs md:grid">
                      <span />
                      <span>Что случилось</span>
                      <span>Как лучше</span>
                    </li>
                    {memo.items.map((it, i) => (
                      <li key={i} className="bg-default/40 grid gap-3 rounded-xl p-4 md:grid-cols-[2rem_1fr_1fr] md:gap-4">
                        <span className="text-muted text-sm font-medium tabular-nums">{i + 1}</span>
                        <span className="text-foreground text-sm leading-relaxed">{withQuotes(it.what)}</span>
                        <span className="text-foreground text-sm leading-relaxed">
                          {it.better ? (
                            <>
                              <span className="text-success mr-1 font-medium md:hidden">→</span>
                              {withQuotes(it.better)}
                            </>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : null}
                {memo.paras.map((p, i) => (
                  <p key={i} className="text-foreground whitespace-pre-line text-sm leading-relaxed">
                    {withQuotes(p)}
                  </p>
                ))}
              </>
            )}

            {memos.length > 1 && !editing ? (
              <div className="flex flex-wrap items-center gap-1.5 print:hidden">
                <span className="text-muted text-xs">Прошлые памятки:</span>
                {memos.map((m) => (
                  <Button key={m.id} size="sm" variant={current.id === m.id ? "secondary" : "ghost"} onPress={() => setCurrentId(m.id)}>
                    {fmtDateTime(m.created_at)}
                  </Button>
                ))}
              </div>
            ) : null}
          </Card.Content>
        </Card>
      ) : (
        <Card className="rounded-2xl">
          <Card.Content>
            <EmptyBlock description="Нажмите «Собрать памятку по главным потерям» — система отметит самые частые ошибки и удачные приёмы и напишет короткую памятку для команды." icon={<FileText />} title="Памятки ещё нет" />
          </Card.Content>
        </Card>
      )}
    </div>
  );
}
