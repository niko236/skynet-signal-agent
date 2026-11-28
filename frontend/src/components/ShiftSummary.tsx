import {ChevronRight, FileText} from "@gravity-ui/icons";
import {Button} from "@heroui/react";

import type {ShiftTotals} from "../api/types";
import {TONE_BG, plural} from "../lib/format";
import {type Conclusion, type Kpi, kpiValueText, statusLabel} from "../lib/kpis";
import {causeRuleText, InfoTip, SplitBar, type SplitCounts, useRules} from "./ui";

const OUTCOMES = [
  {key: "applications", title: "Заявки", dot: TONE_BG.application},
  {key: "seller", title: "Отказы по вине продавца", dot: TONE_BG.seller},
  {key: "external", title: "Отказы по внешним причинам", dot: TONE_BG.external},
  {key: "unknown", title: "Отказы с неустановленной причиной", dot: TONE_BG.unknown},
] as const;

const STATUS_DOT = {good: "bg-success", warn: "bg-warning", bad: "bg-danger"};
const PRIMARY_METRICS = ["conversion", "seller_loss_share", "external_loss_share"];

export function ShiftSummary({totals, counts, kpis, conclusion, creatingMemo, onCreateMemo, onVisits}: {
  totals: ShiftTotals;
  counts: SplitCounts;
  kpis: Kpi[];
  conclusion: Conclusion;
  creatingMemo: boolean;
  onCreateMemo: () => void;
  onVisits: (part: keyof SplitCounts | null) => void;
}) {
  const rules = useRules();
  const conversion = kpis.find((kpi) => kpi.code === "conversion");
  const conversionValue = conversion ? kpiValueText(conversion) : totals.visits ? String(totals.conversion_pct) : "—";
  const shareMetrics = {
    applications: undefined,
    seller: kpis.find((kpi) => kpi.code === "seller_loss_share"),
    external: kpis.find((kpi) => kpi.code === "external_loss_share"),
    unknown: undefined,
  };
  const metrics = kpis.filter((kpi) => !PRIMARY_METRICS.includes(kpi.code));
  const conclusionDot = conclusion.tone === "bad" ? STATUS_DOT.bad :
    conclusion.tone === "good" ? STATUS_DOT.good :
    conclusion.tone === "warn" ? STATUS_DOT.warn : "bg-tone-external";

  return (
    <section aria-label="Сводка выезда" className="@container grid min-w-0 gap-3">
      <div className="grid gap-3 @min-[45rem]:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
        <section className="bg-surface flex min-w-0 flex-col gap-3 rounded-[28px] p-4 sm:p-5">
          <div className="flex items-center gap-1.5">
            <h2 className="text-foreground text-base font-semibold tracking-tight">Конверсия в заявку</h2>
            {conversion?.formula ? <InfoTip label="Как считаем конверсию в заявку" text={conversion.formula} /> : null}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <p className="text-foreground text-[44px] font-semibold leading-none tracking-tight tabular-nums">
              {conversionValue}{conversionValue !== "—" ? <span className="text-[0.6em]">%</span> : null}
            </p>
            <p className="text-muted text-sm tabular-nums">
              {totals.applications} {plural(totals.applications, ["заявка", "заявки", "заявок"])} из{" "}
              {totals.visits} {plural(totals.visits, ["визита", "визитов", "визитов"])}
            </p>
          </div>
          {conversion ? <MetricContext metric={conversion} /> : null}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-foreground flex items-start gap-2 text-[13px] font-medium leading-snug">
              <span aria-hidden className={`${conclusionDot} mt-1.5 size-2 shrink-0 rounded-full`} />
              {conclusion.title}
            </p>
            <Button className="max-sm:min-h-11" isPending={creatingMemo} size="sm" variant="tertiary" onPress={onCreateMemo}>
              <FileText aria-hidden className="size-4 shrink-0" />
              Собрать памятку
            </Button>
          </div>
        </section>

        <section className="bg-surface flex min-w-0 flex-col gap-3 rounded-[28px] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-foreground text-base font-semibold tracking-tight">Исход визитов</h2>
            <Button className="max-sm:min-h-11" size="sm" variant="tertiary" onPress={() => onVisits(null)}>
              Все визиты · {totals.visits}
              <ChevronRight aria-hidden className="size-3.5" />
            </Button>
          </div>
          <SplitBar counts={counts} height={9} />
          <ul className="grid gap-1">
            {OUTCOMES.filter(({key}) => key !== "unknown" || counts.unknown > 0).map(({key, title, dot}) => {
              const metric = shareMetrics[key];
              const count = counts[key];
              const share = metric?.pct != null ? `${Math.round(metric.pct)}% отказов` : null;
              const details = key === "seller" || key === "external"
                ? [metric?.formula, metric ? statusLabel(metric) : null, metric?.norm, comparison(metric), causeRuleText(rules, key)].filter(Boolean).join(" · ")
                : null;
              return (
                <li className="grid min-w-0 grid-cols-[minmax(0,1fr)_0.875rem] items-center gap-1" key={key}>
                  <button
                    aria-label={`${title}: ${count}${share ? ` · ${share}` : ""}`}
                    className="text-foreground focus-visible:outline-accent enabled:hover:bg-default/70 flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-xl px-2 py-1.5 text-left text-[13px] enabled:cursor-pointer focus-visible:outline-2 max-sm:min-h-11"
                    disabled={count === 0}
                    type="button"
                    onClick={() => onVisits(key)}
                  >
                    <span aria-hidden className={`${dot} size-2 shrink-0 rounded-full`} />
                    <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span>{title}</span>
                      {share ? <span className="text-muted text-xs tabular-nums">{share}</span> : null}
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">{count}</span>
                    <ChevronRight aria-hidden className={`text-muted size-3.5 shrink-0 ${count ? "" : "invisible"}`} />
                  </button>
                  {details ? <InfoTip label={`Как считаем: ${title}`} text={details} /> : null}
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      {metrics.length ? (
        <dl aria-label="Показатели консультаций" className="grid grid-cols-2 gap-3 @min-[45rem]:grid-cols-4">
          {metrics.map((metric) => {
            const value = kpiValueText(metric);
            return (
              <div className="bg-surface grid min-w-0 grid-rows-subgrid row-span-3 gap-1 rounded-2xl p-3 sm:p-4" key={metric.code}>
                <dt className="text-muted flex items-start gap-1.5 text-[13px] leading-snug">
                  <span>{metric.title}</span>
                  {metric.formula ? <InfoTip label={`Как считаем: ${metric.title}`} text={metric.formula} /> : null}
                </dt>
                <dd className="text-foreground text-[28px] font-semibold leading-tight tracking-tight tabular-nums">
                  {value}{value !== "—" && metric.unit === "%" ? <span className="text-[0.6em]">%</span> : null}
                </dd>
                <dd><MetricContext metric={metric} /></dd>
              </div>
            );
          })}
        </dl>
      ) : null}
    </section>
  );
}

function MetricContext({metric}: {metric: Kpi}) {
  const label = statusLabel(metric);
  const vsAverage = comparison(metric);
  return (
    <div className="text-muted flex flex-col gap-0.5 text-xs leading-snug">
      {metric.status && label ? (
        <span className="text-foreground flex items-center gap-1.5">
          <span aria-hidden className={`${STATUS_DOT[metric.status]} size-1.5 shrink-0 rounded-full`} />
          {label}
        </span>
      ) : null}
      {metric.norm ? <span>{metric.norm}</span> : null}
      {vsAverage ? <span>{vsAverage}</span> : null}
    </div>
  );
}

function comparison(metric?: Kpi): string | null {
  const average = metric?.vs_avg;
  if (!average) return null;
  const diff = Math.round(Math.abs(average.diff) * 10) / 10;
  if (!diff) return "Как в среднем";
  const amount = diff.toLocaleString("ru-RU", {maximumFractionDigits: 1}) + (average.unit === "п.п." ? "\u00a0п.п." : "");
  const direction = average.better == null ? (average.diff > 0 ? "больше" : "меньше") : (average.better ? "лучше" : "хуже");
  return `На ${amount} ${direction} среднего`;
}
