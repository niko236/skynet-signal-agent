import {Chip} from "@heroui/react";

import {plural} from "../../lib/format";
import {type Kpi, kpiMain, statusLabel} from "../../lib/kpis";
import {BigNumber, InfoTip} from "../ui";

/** Четыре постоянных плитки дашборда и выезда (DASHBOARD-V5, 1.3). */
export const TILE_CODES = ["conversion", "checklist", "red_errors_per_visit", "unanswered_share"] as const;

const TITLE_FIX: Record<string, string> = {checklist: "Соответствие чек-листу"};

/** Строка базы под числом: из чего оно получилось. Берёт готовые value / of сервера. */
export function kpiBase(k: Kpi): string | null {
  const v = k.value;
  const of = k.of;
  if (v == null || of == null) return null;
  switch (k.code) {
    case "conversion":
      return `${v} ${plural(v, ["заявка", "заявки", "заявок"])} из ${of} ${plural(of, ["визита", "визитов", "визитов"])}`;
    case "checklist":
      return of ? `в среднем по ${of} ${plural(of, ["визиту", "визитам", "визитам"])}` : "нет оценённых визитов";
    case "red_errors_per_visit":
      return `${v} ${plural(v, ["ошибка", "ошибки", "ошибок"])} в ${of} ${plural(of, ["визите", "визитах", "визитах"])}`;
    case "unanswered_share":
      return `${v} из ${of} ${plural(of, ["вопроса", "вопросов", "вопросов"])}`;
    default:
      return `${v} из ${of}`;
  }
}

const STATUS_COLOR = {good: "success", warn: "warning", bad: "danger"} as const;

export function KpiTiles({kpis, vsAvg, codes = TILE_CODES}: {kpis: Kpi[]; vsAvg?: boolean; codes?: readonly string[]}) {
  const tiles = codes.map((code) => kpis.find((k) => k.code === code)).filter((k): k is Kpi => !!k);
  if (!tiles.length) return null;
  return (
    <section aria-label="Показатели" className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${tiles.length === 3 ? "xl:grid-cols-3" : "xl:grid-cols-4"}`}>
      {tiles.map((k) => {
        const title = TITLE_FIX[k.code] ?? k.title;
        const main = kpiMain(k);
        const base = kpiBase(k);
        const label = statusLabel(k);
        const avg = vsAvg ? avgText(k) : null;
        return (
          <div key={k.code} className="bg-surface flex min-w-0 flex-col gap-3 rounded-3xl p-5">
            <span className="text-muted flex items-center gap-1.5 text-sm font-medium">
              <span className="truncate">{title}</span>
              {k.formula ? <InfoTip label={`Как считаем: ${title}`} text={k.formula} /> : null}
            </span>
            <BigNumber size={44} suffix={k.unit === "%" && main != null ? "%" : undefined} value={main} />
            <span className="text-muted min-h-5 text-sm tabular-nums">{base ?? (main == null ? "нет данных" : "")}</span>
            <span className="flex flex-col items-start gap-1.5 text-xs">
              {k.status && label ? (
                <Chip color={STATUS_COLOR[k.status]} size="sm" variant="soft">
                  {label}
                </Chip>
              ) : null}
              <span className="text-muted">{k.status ? (k.norm ?? "") : "норма не задана"}</span>
            </span>
            {avg ? <span className="text-muted text-xs">{avg}</span> : null}
          </div>
        );
      })}
    </section>
  );
}

/** «на 5 п.п. лучше среднего» — одной серой строкой (страница выезда). */
function avgText(k: Kpi): string | null {
  const a = k.vs_avg;
  if (!a) return null;
  const d = Math.round(Math.abs(a.diff) * 10) / 10;
  if (!d) return "как в среднем по выездам";
  const n = `${d.toLocaleString("ru-RU", {maximumFractionDigits: 1})}${a.unit === "п.п." ? " п.п." : ""}`;
  const dir = a.better == null ? (a.diff > 0 ? "больше" : "меньше") : a.better ? "лучше" : "хуже";
  return `на ${n} ${dir} среднего по выездам`;
}
