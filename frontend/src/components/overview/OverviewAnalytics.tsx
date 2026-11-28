import {ChevronDown, ChevronRight} from "@gravity-ui/icons";
import {Button} from "@heroui/react";
import {useMemo, useState} from "react";

import type {Overview, VisitListQuery} from "../../api/types";
import {TONE_BG, WORDS, plural} from "../../lib/format";
import {type Conclusion, type Kpi, kpiValueText, statusLabel} from "../../lib/kpis";
import {InfoTip, type SplitCounts} from "../ui";
import {FunnelChart} from "../ui/funnel-chart";
import {REFUSAL_WHEEL_LIMIT, RefusalWheel} from "../RefusalWheel";
import {ConversionCard} from "./ConversionCard";
import "./analytics.css";

type OpenVisits = (query: VisitListQuery, title: string) => void;
type Reasons = NonNullable<Overview["reasons"]>;

const REFUSAL_DETAILS = "dashboard-refusal-reasons";
const otherOutcomes = [
  {key: "applications", label: "Заявки", fill: TONE_BG.application},
  {key: "external", label: "Отказы по внешним причинам", fill: TONE_BG.external},
  {key: "unknown", label: "Причина не определена", fill: TONE_BG.unknown},
] as const;

function RefusalReasons({rows, total, onVisits}: {rows: Reasons; total: number; onVisits: OpenVisits}) {
  const [active, setActive] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const reasons = useMemo(() => rows.map(({reason_code, title, count}) => ({code: reason_code, title, count})), [rows]);
  const selected = rows.find((r) => r.reason_code === (hovered ?? active));
  const onOpen = (r: Reasons[number]) => onVisits({outcome:"refusal",reason:r.reason_code}, r.title);
  const known = rows.reduce((sum,r) => sum + r.count, 0);
  return (
    <>
      <div className="analytics-card analytics-neutral reason-card">
        <h2>Причины отказов</h2>
        {rows.length > 1 ? <>
          <RefusalWheel activeCode={active} className="overview-wheel" reasons={reasons} onSelect={setActive} onHover={setHovered} />
          <p className="wheel-detail">{selected ? `${selected.title} · ${selected.count}` : `${total} ${plural(total,["отказ","отказа","отказов"])}`}</p>
        </> : rows.length === 1 ? (
          <div className="my-auto py-4">
            <strong className="analytics-number">{rows[0].count}</strong>
            <p className="mt-2">{rows[0].title}</p>
          </div>
        ) : <p className="art-empty">{total ? "Причины пока не определены" : "Все визиты завершились заявкой"}</p>}
        {rows.length > REFUSAL_WHEEL_LIMIT && <small>На диаграмме {REFUSAL_WHEEL_LIMIT} самых частых причин</small>}
      </div>
      <div className="analytics-card analytics-neutral reason-list-card">
        <h2>По частоте</h2>
        <div className="reason-list">
          {rows.map((r) => <button type="button" key={r.reason_code} className="analysis-list-row" data-active={selected?.reason_code === r.reason_code || undefined}
            onClick={() => onOpen(r)}>
            <span>{r.title}</span>
            <b>{r.count}</b><ChevronRight aria-hidden className="size-3.5 text-muted"/>
          </button>)}
          {known < total && <div className="analysis-list-row"><i className="legend-dot bg-tone-unknown"/><span>Причина не указана</span><b>{total-known}</b></div>}
          {!total && <p className="text-muted text-sm">В выбранных выездах отказов нет.</p>}
        </div>
      </div>
    </>
  );
}

function ConsultationMetrics({kpis}: {kpis: Kpi[]}) {
  const rest = kpis.filter((k) => !["seller_loss_share","external_loss_share","conversion"].includes(k.code));
  if (!rest.length) return null;
  return (
    <dl className="consultation-metrics" aria-label="Показатели консультаций">
      {rest.map((k) => {
        const value = kpiValueText(k);
        return <div key={k.code}>
          <dt><span>{k.title}</span>{k.formula && <InfoTip label={`Как считаем: ${k.title}`} text={k.formula}/>}</dt>
          <dd><strong>{value}{value !== "—" && k.unit === "%" && <em>%</em>}</strong>
            {k.status && <i className={`legend-dot ${{good:"bg-success",warn:"bg-warning",bad:"bg-danger"}[k.status]}`} aria-label={statusLabel(k) ?? undefined} role="img"/>}
          </dd>
          {k.norm && <dd className="metric-norm">{k.norm}</dd>}
        </div>;
      })}
    </dl>
  );
}

interface AnalysisProps {
  data: Overview;
  counts: SplitCounts;
  kpis: Kpi[];
  conclusion: Conclusion;
  reasons: Reasons;
  reasonsOpen: boolean;
  audioLabel?: string;
  onToggleReasons: () => void;
  onPart: (key: keyof SplitCounts) => void;
  onVisits: OpenVisits;
  onShift: (id: number) => void;
}

export function OverviewAnalytics({
  data, counts, kpis, conclusion, reasons, reasonsOpen, audioLabel, onToggleReasons, onPart, onVisits, onShift,
}: AnalysisProps) {
  const {totals:t} = data;
  const lost = t.visits - t.applications;
  const conversion = kpis.find((k) => k.code === "conversion");
  const trend = data.trend ?? data.shifts.filter((s) => s.visits > 0).sort((a,b) => a.date.localeCompare(b.date) || a.id-b.id).slice(-12);
  const stages = [
    {label:"Визиты",value:t.visits,color:"var(--funnel-visits)",open:() => onVisits({},"Все визиты")},
    {label:"Отказы",value:lost,color:"var(--funnel-refusals)",open:() => onVisits({outcome:"refusal"},"Визиты с отказом")},
    {label:WORDS.lossTitle,value:counts.seller,color:"var(--funnel-seller)",open:() => onPart("seller")},
  ];
  const funnelData = stages.map(({label, value, color}, index) => ({label, value, gradient: [
    {offset: "0%", color},
    {offset: "100%", color: stages[index + 1]?.color ?? "var(--funnel-seller-end)"},
  ]}));
  const toggleReasons = () => {
    onToggleReasons();
    if (!reasonsOpen) {
      requestAnimationFrame(() => document.getElementById(REFUSAL_DETAILS)?.scrollIntoView({block: "start"}));
    }
  };

  return (
    <section className="overview-analytics" aria-label="Аналитика выездов">
      <p className="analytics-scope">{t.shifts} {plural(t.shifts, ["выезд", "выезда", "выездов"])}{audioLabel && ` · ${audioLabel} записей`}</p>
      <div className="analytics-layout">
        <ConversionCard rows={trend} totals={t} norm={conversion?.norm} onOpen={onShift} />
        <div className="analytics-card analytics-neutral funnel-card">
          <div className="funnel-heading">
            <h2>Воронка отказов</h2>
            {(lost > 0 || reasonsOpen) && (
              <Button aria-controls={REFUSAL_DETAILS} aria-expanded={reasonsOpen} size="sm" variant="tertiary" onPress={toggleReasons}>
                Причины отказов
                <ChevronDown aria-hidden className={`size-4 ${reasonsOpen ? "rotate-180" : ""}`} />
              </Button>
            )}
          </div>
          <div className="funnel-plot">
            <FunnelChart className="overview-funnel" data={funnelData} layers={3} onStagePress={(i) => stages[i].open()} />
            <p className="text-muted text-xs">Доля от всех визитов</p>
          </div>
          <div className="funnel-outcomes">
            {otherOutcomes.filter(({key}) => key !== "unknown" || counts.unknown > 0).map(({key, label, fill}) => (
              <button key={key} className="funnel-outcome" disabled={!counts[key]} type="button" onClick={() => onPart(key)}>
                <span aria-hidden className={`legend-dot ${fill}`} />
                <span>{label}</span>
                <strong>{counts[key]}</strong>
                <ChevronRight aria-hidden className="text-muted size-3.5 shrink-0" />
              </button>
            ))}
          </div>
          <p className="analysis-conclusion">
            <span aria-hidden className={`legend-dot ${{bad: "bg-danger", good: "bg-success", warn: "bg-warning"}[conclusion.tone] ?? "bg-tone-external"}`} />
            {conclusion.title}
          </p>
        </div>
      </div>
      <ConsultationMetrics kpis={kpis} />
      <div hidden={!reasonsOpen} id={REFUSAL_DETAILS}>
        {reasonsOpen && (
          <div className="reasons-layout">
            <RefusalReasons rows={reasons} total={lost} onVisits={onVisits} />
          </div>
        )}
      </div>
    </section>
  );
}
