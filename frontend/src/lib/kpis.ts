import {WORDS} from "./format";

/**
 * Показатели, нормы и вывод — CONTRACT, раздел 13.
 * Сервер отдаёт `kpis[]` и `conclusion`; пока не отдаёт — считаем здесь по тем же формулам и нормам (13.1)
 * и той же таблице выводов (13.3). Переключение на поля сервера — в `resolveKpis`, одна точка.
 */

export type KpiStatus = "good" | "warn" | "bad" | null;

export interface Kpi {
  code: string;
  title: string;
  value: number | null;
  of?: number | null;
  pct?: number | null;
  unit: "%" | "" | string;
  status: KpiStatus;
  norm?: string | null;
  formula?: string | null;
  better?: "lower" | "higher" | null;
  /** diff со знаком; better = null у справочных и при нулевой разнице. */
  vs_avg?: {diff: number; unit: string; better: boolean | null} | null;
}

export interface Conclusion {
  code: string;
  title: string;
  tone: "good" | "warn" | "bad" | "neutral" | string;
}

/** Справочник 13.1 (норма v0). Если в регламенте есть `kpis`, берём их. */
export interface KpiDef {
  code: string;
  title: string;
  unit: string;
  formula: string;
  better: "lower" | "higher" | null;
  good?: number | null;
  warn?: number | null;
}

export const KPI_DEFS: KpiDef[] = [
  {code: "seller_loss_share", title: WORDS.lossTitle, unit: "%", formula: `Отказы с причиной «${WORDS.nom}» и «смешанная», делённые на все отказы.`, better: "lower", good: 25, warn: 50},
  {code: "conversion", title: "Конверсия в заявку", unit: "%", formula: "Заявки, делённые на визиты.", better: "higher", good: 25, warn: 10},
  {code: "checklist", title: "Соответствие чек-листу", unit: "%", formula: "Средний балл по применимым пунктам чек-листа, в процентах от максимума.", better: "higher", good: 80, warn: 60},
  {code: "red_errors_per_visit", title: "Грубых ошибок на визит", unit: "", formula: "Грубые ошибки, делённые на визиты.", better: "lower", good: 0.5, warn: 1.5},
  {code: "unanswered_share", title: "Вопросы без полного ответа", unit: "%", formula: "Вопросы жителей без полного ответа, делённые на все вопросы.", better: "lower", good: 15, warn: 35},
  {code: "external_loss_share", title: "Отказы из-за внешних условий", unit: "%", formula: `Отказы с внешней причиной, делённые на все отказы. Справочный: на него ${WORDS.nom} не влияет.`, better: null, good: null, warn: null},
];

export const CONCLUSIONS: Record<string, Conclusion> = {
  no_visits: {code: "no_visits", title: "Данных пока нет", tone: "neutral"},
  no_refusals: {code: "no_refusals", title: "Потерь нет: все визиты закончились заявкой", tone: "good"},
  unknown_major: {code: "unknown_major", title: "По большинству отказов данных мало", tone: "neutral"},
  seller_major: {code: "seller_major", title: `Главная потеря — ${WORDS.sellerWork}`, tone: "bad"},
  external_major: {code: "external_major", title: "Главная потеря — внешние условия", tone: "neutral"},
};

/** Сырые числа, из которых считаются показатели. Чего нет — null (контейнер покажет «—»). */
export interface KpiInput {
  visits: number;
  applications: number;
  seller: number;
  external: number;
  unknown: number;
  checklistPct?: number | null;
  redErrors?: number | null;
  questions?: number | null;
  unanswered?: number | null;
}

const fmtNum = (v: number, unit: string) => (unit === "%" ? `${v}` : v.toLocaleString("ru-RU", {maximumFractionDigits: 1}));

function normText(d: KpiDef): string | null {
  if (d.good == null || d.warn == null || !d.better) return null;
  const u = d.unit === "%" ? " %" : "";
  return d.better === "lower" ? `норма — не больше ${fmtNum(d.good, d.unit)}${u}` : `норма — не меньше ${fmtNum(d.good, d.unit)}${u}`;
}

function statusOf(d: KpiDef, v: number | null): KpiStatus {
  if (v == null || d.good == null || d.warn == null || !d.better) return null;
  if (d.better === "lower") return v <= d.good ? "good" : v <= d.warn ? "warn" : "bad";
  return v >= d.good ? "good" : v >= d.warn ? "warn" : "bad";
}

const share = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null);

/** Значение показателя по сырым числам (формулы 13.1). */
function valueOf(code: string, x: KpiInput): {value: number | null; of?: number | null; pct?: number | null} {
  const lost = Math.max(0, x.visits - x.applications);
  switch (code) {
    case "seller_loss_share":
      return {value: x.seller, of: lost, pct: share(x.seller, lost)};
    case "external_loss_share":
      return {value: x.external, of: lost, pct: share(x.external, lost)};
    case "conversion":
      return {value: share(x.applications, x.visits)};
    case "winnable_conversion":
      return {value: share(x.applications, x.visits - x.external)};
    case "checklist":
      return {value: x.checklistPct ?? null};
    case "red_errors_per_visit":
      return {value: x.redErrors != null && x.visits ? Math.round((x.redErrors / x.visits) * 10) / 10 : null};
    case "unanswered_share":
      return {value: x.questions ? share(x.unanswered ?? 0, x.questions) : null, of: x.questions ?? null};
    default:
      return {value: null};
  }
}

/** Главное число для статуса: у долей — процент, у остальных — значение. */
export const kpiMain = (k: Kpi): number | null => {
  const v = k.pct !== undefined && k.pct !== null ? k.pct : k.pct === null && k.of !== undefined ? null : k.value;
  if (v == null) return null;
  return k.unit === "%" ? Math.round(v) : Math.round(v * 10) / 10;
};

export function computeKpis(x: KpiInput, defs: KpiDef[] = KPI_DEFS, avg?: Kpi[] | null): Kpi[] {
  return defs.map((d) => {
    const v = valueOf(d.code, x);
    const k: Kpi = {code: d.code, title: d.title, unit: d.unit, formula: d.formula, better: d.better, norm: normText(d), ...v, status: null};
    k.status = statusOf(d, kpiMain(k));
    const a = avg?.find((z) => z.code === d.code);
    const mine = kpiMain(k);
    const theirs = a ? kpiMain(a) : null;
    if (mine != null && theirs != null && d.better) {
      const diff = Math.round((mine - theirs) * 10) / 10;
      k.vs_avg = {diff: Math.abs(diff), unit: d.unit === "%" ? "п.п." : "", better: d.better === "lower" ? diff < 0 : diff > 0};
      if (!diff) k.vs_avg = {diff: 0, unit: k.vs_avg.unit, better: true};
    }
    return k;
  });
}

/** Таблица выводов 13.3: срабатывает первое подходящее правило. */
export function computeConclusion(x: KpiInput, texts: Record<string, Conclusion> = CONCLUSIONS): Conclusion {
  const lost = Math.max(0, x.visits - x.applications);
  const pick = (code: string) => texts[code] ?? CONCLUSIONS[code];
  if (!x.visits) return pick("no_visits");
  if (!lost) return pick("no_refusals");
  if (x.unknown >= lost / 2) return pick("unknown_major");
  if (x.seller > 0 && x.seller >= x.external) return pick("seller_major");
  return pick("external_major");
}

/**
 * Одна точка переключения: есть `kpis`/`conclusion` от сервера — берём их, нет — считаем сами.
 * `defs` и `texts` — из регламента, если он уже их содержит.
 */
export function resolveKpis(
  server: {kpis?: Kpi[] | null; conclusion?: Conclusion | null} | null | undefined,
  x: KpiInput,
  opts: {defs?: KpiDef[] | null; rules?: {code: string; title: string; tone: string}[] | null; avg?: Kpi[] | null} = {},
): {kpis: Kpi[]; conclusion: Conclusion; source: "server" | "client"} {
  if (server?.kpis?.length && server.conclusion) return {kpis: server.kpis, conclusion: server.conclusion, source: "server"};
  const texts = opts.rules?.length ? Object.fromEntries(opts.rules.map((r) => [r.code, {code: r.code, title: r.title, tone: r.tone}])) : CONCLUSIONS;
  return {kpis: computeKpis(x, opts.defs?.length ? opts.defs : KPI_DEFS, opts.avg), conclusion: computeConclusion(x, texts), source: "client"};
}

export function kpiValueText(k: Kpi): string {
  const v = kpiMain(k);
  if (v == null) return "—";
  return k.unit === "%" ? String(v) : v.toLocaleString("ru-RU", {maximumFractionDigits: 1});
}

export function statusLabel(k: Kpi): string | null {
  if (!k.status) return null;
  if (k.status === "good") return "в норме";
  if (k.status === "warn") return "на границе";
  const better = k.better ?? KPI_DEFS.find((d) => d.code === k.code)?.better;
  return better === "lower" ? "выше нормы" : "ниже нормы";
}
