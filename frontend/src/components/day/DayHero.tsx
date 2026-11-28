import {ChevronRight} from "@gravity-ui/icons";
import type {ReactNode} from "react";

import {TONE_BG, plural} from "../../lib/format";
import type {Conclusion} from "../../lib/kpis";
import {ConversionCard} from "../overview/ConversionCard";
import {FunnelChart} from "../ui/funnel-chart";
import type {ResultNumbers, ResultPart} from "./DayResult";
import "../overview/analytics.css";

export interface TrendPoint {
  date: string;
  visits: number;
  applications: number;
}

const CONCLUSION_DOT: Record<string, string> = {bad: "bg-danger", good: "bg-success", warn: "bg-warning"};

/**
 * Главный блок дашборда за выбранный период: светящаяся карточка конверсии с динамикой по дням
 * и воронка «визиты → ушли без заявки → по вине продавца». Все числа — готовые числа сервера,
 * каждое открывает свои визиты.
 */
export function DayHero({title, subtitle, n, conversionPct, norm, trend, activeDate, conclusion, onOpen, onDay}: {
  title: ReactNode;
  subtitle?: ReactNode;
  n: ResultNumbers;
  conversionPct: number;
  norm?: string | null;
  trend: TrendPoint[];
  /** День, который отмечает точка: выбранный день или последний день выбранного периода с выездами. */
  activeDate?: string | null;
  conclusion?: Conclusion | null;
  onOpen: (part: ResultPart) => void;
  onDay: (date: string) => void;
}) {
  const lost = n.visits - n.applications;
  const rows = trend.map((d) => ({
    id: 0,
    date: d.date,
    location: `${d.visits} ${plural(d.visits, ["визит", "визита", "визитов"])}, ${d.applications} ${plural(d.applications, ["заявка", "заявки", "заявок"])}`,
    conversion_pct: d.visits ? Math.round((100 * d.applications) / d.visits) : 0,
  }));

  const stages = [
    {label: "Визиты", value: n.visits, color: "var(--funnel-visits)", part: "visits" as const},
    {label: "Отказы", value: lost, color: "var(--funnel-refusals)", part: "refusal" as const},
    {label: "По вине продавца", value: n.seller, color: "var(--funnel-seller)", part: "seller" as const},
  ];
  const funnelData = stages.map(({label, value, color}, i) => ({
    label,
    value,
    gradient: [
      {offset: "0%", color},
      {offset: "100%", color: stages[i + 1]?.color ?? "var(--funnel-seller-end)"},
    ],
  }));

  const chips: {part: ResultPart; label: string; value: number | null; dot: string; note?: string}[] = [
    {part: "applications", label: "Заявки", value: n.applications, dot: TONE_BG.application},
    {
      part: "thinking",
      label: "Ушли подумать",
      value: n.thinking,
      dot: "bg-warning",
      note: n.thinkingContact != null && n.thinking ? `контакт ${n.thinkingContact}` : undefined,
    },
    {part: "not_fit", label: "Не подошли условия", value: n.notFit, dot: "bg-foreground/40"},
    {part: "external", label: "Внешние причины", value: n.external, dot: TONE_BG.external},
  ];
  if (n.unknown > 0) chips.push({part: "unknown", label: "Причина не определена", value: n.unknown, dot: TONE_BG.unknown});

  return (
    <section aria-label="Итог периода" className="overview-analytics">
      <div className="analytics-layout">
        <ConversionCard
          activeIndex={activeDate ? rows.findIndex((r) => r.date === activeDate) : undefined}
          norm={norm}
          rows={rows}
          totals={{applications: n.applications, visits: n.visits, conversion_pct: conversionPct} as never}
          onOpen={(i) => rows[i] && onDay(rows[i].date)}
        />
        <div className="analytics-card analytics-neutral funnel-card">
          <div className="funnel-heading">
            <div className="flex min-w-0 flex-col gap-1">
              <h2>{title}</h2>
              {subtitle ? <p className="text-muted text-sm">{subtitle}</p> : null}
            </div>
          </div>
          <div className="funnel-plot">
            <FunnelChart
              className="overview-funnel"
              data={funnelData}
              layers={3}
              onStagePress={(i) => {
                onOpen(stages[i].part);
              }}
            />
            <p className="text-muted text-xs">Доля от всех визитов</p>
          </div>
          <div className="funnel-outcomes">
            {chips.map((c) => (
              <button key={c.part} className="funnel-outcome" disabled={!c.value} type="button" onClick={() => onOpen(c.part)}>
                <span aria-hidden className={`legend-dot ${c.dot}`} />
                <span>{c.label}</span>
                <strong>{c.value ?? "—"}</strong>
                {c.note ? <span className="text-muted text-xs">· {c.note}</span> : null}
                <ChevronRight aria-hidden className="text-muted size-3.5 shrink-0" />
              </button>
            ))}
          </div>
          {conclusion ? (
            <p className="analysis-conclusion">
              <span aria-hidden className={`legend-dot ${CONCLUSION_DOT[conclusion.tone] ?? "bg-tone-external"}`} />
              {conclusion.title}
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
