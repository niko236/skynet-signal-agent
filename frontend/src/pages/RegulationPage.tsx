import {AnchorsTabs} from "../components/AnchorsTabs";
import {Chip} from "@heroui/react";

import type {Cause, Regulation} from "../api/types";
import {api} from "../api/client";
import {RefSection, RefTable} from "../components/reference/table";
import {VersionHistory, VersionPanel} from "../components/reference/VersionPanel";
import {ChecklistScoreHelp, ErrorState, LoadingState, PageContainer, PageHeader} from "../components/ui";
import {CAUSE} from "../lib/format";
import {useApi} from "../lib/useApi";

/** Поля регламента сверх старого типа: приходят из GET /api/regulation (CONTRACT 12–14). */
type RegX = Omit<Regulation, "kpis" | "conclusion_rules"> & {
  score_formula?: string | {text?: string; item?: string; visit?: string} | null;
  question_topics?: {code: string; title: string; hint?: string}[];
  kpis?: {code: string; title: string; unit: string; formula: string; better?: "lower" | "higher" | null; good?: number | null; warn?: number | null}[];
  conclusion_rules?: {code: string; title: string; tone: string; when?: string}[];
  cause_table?: {reason: string; answerable: boolean; seller_errors: string[]; why?: string}[] | null;
  cause_rule_text?: string | null;
  cause_method?: string | null;
};

const TONE_DOT: Record<string, string> = {good: "bg-success", warn: "bg-warning", bad: "bg-danger", neutral: "bg-muted/50"};
const SEV: Record<string, {title: string; color: "danger" | "warning" | "default"}> = {
  red: {title: "грубая", color: "danger"},
  yellow: {title: "нарушение", color: "warning"},
  gray: {title: "без вывода", color: "default"},
};

function norm(k: NonNullable<RegX["kpis"]>[number], v: number | null | undefined) {
  if (k.better != null && v == null) return <span className="text-muted text-xs">не задана</span>;
  if (v == null || k.better == null) return <span className="text-muted">—</span>;
  const sign = k.better === "lower" ? "≤" : "≥";
  const unit = k.unit === "%" ? " %" : ` ${k.unit}`;
  return (
    <span className="tabular-nums">
      {sign} {String(v).replace(".", ",")}
      <span className="text-muted">{unit}</span>
    </span>
  );
}

/** «Регламент»: по чему оценивается разговор. Версии и загрузка нового регламента файлом. */
export function RegulationPage() {
  const {data, error, loading, reload} = useApi(() => api.regulation());
  if (error || !data) {
    return (
      <PageContainer wide>
        <PageHeader title="Якоря" />
      <AnchorsTabs current="regulation" />
        {loading && !data ? <LoadingState rows={4} /> : <ErrorState message={error ?? "Нет данных"} onRetry={reload} />}
      </PageContainer>
    );
  }

  const r = data.regulation as unknown as RegX;
  const formula = typeof r.score_formula === "string" ? r.score_formula : r.score_formula?.text ?? null;
  const reasonTitle = new Map(r.refusal_reasons.map((x) => [x.code, x.title]));
  const errTitle = new Map(r.errors.map((x) => [x.code, x.title]));
  const mandatory = r.checklist.filter((c) => c.mandatory).length;

  return (
    <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-8 px-5 pb-14 pt-5">
      <PageHeader title="Якоря" />
      <AnchorsTabs current="regulation" />

      <VersionPanel
        current={[
          {label: "Версия", value: <span className="tabular-nums">{r.version}</span>},
          {label: "Чек-лист", value: `${r.checklist.length} пунктов, обязательных ${mandatory}`},
          {label: "Справочники", value: `причин ${r.refusal_reasons.length} · ошибок ${r.errors.length} · тем вопросов ${r.question_topics?.length ?? 0} · показателей ${r.kpis?.length ?? 0}`},
        ]}
        kind="regulation"
        checklist={r.checklist}
        onApplied={reload}
      />

      <RefSection
        actions={
          <ChecklistScoreHelp
            text={formula ?? "Балл пункта пропорционален доле выполненных элементов по шкале от 0 до 5 и округляется до целого. Процент за визит рассчитывается от максимума по применимым пунктам."}
          />
        }
        count={r.checklist.length}
        title="Чек-лист"
      >
        <RefTable
          columns={[
            {label: "№", width: 56},
            {label: "Пункт", width: "27%"},
            {label: "Вид", width: 160},
            {label: "Элементы — сделано или нет"},
          ]}
          label="Пункты чек-листа"
          mobile={{title: 1, prefix: 0, badge: 2, description: 3}}
          rows={r.checklist.map((c, i) => ({
            key: c.code,
            cells: [
              <span className="text-muted tabular-nums">{i + 1}</span>,
              <span className="text-foreground font-medium">{c.title}</span>,
              c.mandatory ? (
                <Chip color="accent" size="sm" variant="soft">
                  обязательный
                </Chip>
              ) : (
                <span className="text-muted text-xs">дополнительный</span>
              ),
              <ul className="text-foreground flex flex-col gap-1">
                {c.elements.map((e) => (
                  <li key={e} className="flex gap-2">
                    <span className="text-muted">·</span>
                    {e}
                  </li>
                ))}
              </ul>,
            ],
          }))}
        />
      </RefSection>

      {r.kpis?.length ? (
        <RefSection count={r.kpis.length} hint="Норма необязательна: без неё показатель выводится числом, без статуса." title="Показатели и нормы">
          <RefTable
            columns={[
              {label: "Показатель", width: "30%"},
              {label: "Формула"},
              {label: "Норма", width: 116},
              {label: "Допустимо", width: 128},
            ]}
            label="Показатели и нормы"
            mobile={{pair: [2, 3]}}
            rows={r.kpis.map((k) => ({
              key: k.code,
              cells: [
                <span className="text-foreground font-medium">{k.title}</span>,
                <span className="text-muted">{k.formula}</span>,
                norm(k, k.good),
                k.better == null ? <span className="text-muted text-xs">справочный</span> : norm(k, k.warn),
              ],
            }))}
          />
        </RefSection>
      ) : null}

      {r.conclusion_rules?.length ? (
        <RefSection count={r.conclusion_rules.length} hint="Проверяются сверху вниз, срабатывает первое подходящее правило." title="Таблица выводов">
          <RefTable
            columns={[{label: "№", width: 56}, {label: "Условие", width: "47%"}, {label: "Вывод на экране"}]}
            label="Таблица выводов"
            mobile={{title: 2, prefix: 0}}
            rows={r.conclusion_rules.map((c, i) => ({
              key: c.code,
              cells: [
                <span className="text-muted tabular-nums">{i + 1}</span>,
                <span className="text-foreground">{c.when ?? c.code}</span>,
                <span className="flex items-center gap-2">
                  <span className={`${TONE_DOT[c.tone] ?? "bg-muted/50"} size-2 shrink-0 rounded-full`} />
                  <span className="text-foreground">{c.title}</span>
                </span>,
              ],
            }))}
          />
        </RefSection>
      ) : null}

      <RefSection title="Чья причина отказа">
        <RefTable
          columns={[{label: "Чья", width: 192}, {label: "Когда ставится"}]}
          label="Чья причина отказа"
          mobile={{description: 1}}
          rows={(Object.keys(r.cause_rule) as Cause[]).map((k) => ({
            key: k,
            cells: [
              <Chip color={CAUSE[k].color} size="sm" variant="soft">
                {CAUSE[k].title}
              </Chip>,
              <span className="text-foreground">{r.cause_rule[k].replace(/^[^:]+:\s*/, "")}</span>,
            ],
          }))}
        />
      </RefSection>

      <RefSection
        count={r.refusal_reasons.length}
        hint={r.cause_table?.length ? r.cause_rule_text ?? "Чью причину определяет код по этой таблице, не модель." : undefined}
        title={r.cause_table?.length ? "Причины отказов и чья причина" : "Причины отказов"}
      >
        {r.cause_table?.length ? (
          <RefTable
            columns={[
              {label: "Причина", width: "24%"},
              {label: "Ответ в прайсе", width: 160},
              {label: "Продавец, если в визите есть ошибка", width: "27%"},
              {label: "Почему"},
            ]}
            label="Причины отказов"
            rows={r.cause_table.map((c) => ({
              key: c.reason,
              cells: [
                <span className="text-foreground font-medium">{reasonTitle.get(c.reason) ?? c.reason}</span>,
                c.answerable ? (
                  <Chip color="danger" size="sm" variant="soft">
                    есть → продавец
                  </Chip>
                ) : (
                  <Chip size="sm" variant="soft">
                    нет → условия
                  </Chip>
                ),
                c.seller_errors.length ? <span className="text-foreground">{c.seller_errors.map((e) => errTitle.get(e) ?? e).join("; ")}</span> : null,
                c.why ? <span className="text-muted">{c.why}</span> : null,
              ],
            }))}
          />
        ) : (
          <RefTable
            columns={[{label: "№", width: 56}, {label: "Причина"}, {label: "Код", width: 208}]}
            label="Причины отказов"
            mobile={{title: 1, prefix: 0}}
            rows={r.refusal_reasons.map((x, i) => ({
              key: x.code,
              cells: [<span className="text-muted tabular-nums">{i + 1}</span>, <span className="text-foreground">{x.title}</span>, <code className="text-muted text-xs">{x.code}</code>],
            }))}
          />
        )}
      </RefSection>

      <RefSection count={r.errors.length} hint="Грубая — после неё клиент ушёл или получил неверные сведения." title="Ошибки продавца">
        <RefTable
          columns={[{label: "Ошибка"}, {label: "Тяжесть", width: 144}, {label: "Код", width: 224}]}
          label="Ошибки продавца"
          mobile={{badge: 1}}
          rows={[...r.errors]
            .sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "red" ? -1 : 1))
            .map((e) => ({
              key: e.code,
              cells: [
                <span className="text-foreground">{e.code === "other" ? "Другая ошибка (нет в списке)" : e.title}</span>,
                <Chip color={SEV[e.severity]?.color ?? "default"} size="sm" variant="soft">
                  {SEV[e.severity]?.title ?? e.severity}
                </Chip>,
                <code className="text-muted text-xs">{e.code}</code>,
              ],
            }))}
        />
      </RefSection>

      {r.question_topics?.length ? (
        <RefSection count={r.question_topics.length} title="Темы вопросов жителей">
          <RefTable
            columns={[{label: "Тема", width: "38%"}, {label: "Слова-подсказки"}]}
            label="Темы вопросов жителей"
            rows={r.question_topics.map((q) => ({
              key: q.code,
              cells: [<span className="text-foreground">{q.title}</span>, <span className="text-muted">{q.hint ?? "—"}</span>],
            }))}
          />
        </RefSection>
      ) : null}
      <VersionHistory key={JSON.stringify(r.checklist).length + r.version} kind="regulation" />
    </div>
  );
}
