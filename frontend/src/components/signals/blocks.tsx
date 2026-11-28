import type {ReactNode} from "react";

import {ArrowRight, ChevronDown, ChevronRight} from "@gravity-ui/icons";
import {Button, Card, Chip} from "@heroui/react";

import type {SignalExample, Signals} from "../../api/types";
import {DrilldownLink} from "../../lib/drilldown";
import {fmtDate, fmtTime, plural} from "../../lib/format";
import {PEAK_GREEN_ACCENT, PeakChartBackground} from "../ui/peak-chart";

import "./signals.css";

type Reason = Signals["reasons"][number];
type Question = Signals["questions"][number];
type Competitor = Signals["competitors"][number];
type District = Signals["districts"][number];

export const REASONS_SECTION = "signal-reasons";
export const QUESTIONS_SECTION = "signal-questions";

export type SignalDisclosures = {
  expanded: string[];
  onToggle: (id: string) => void;
};

function reasonId(reason: Reason) {
  return `signal-reason-${encodeURIComponent(reason.code)}`;
}

function questionId(question: Question) {
  return `signal-question-${encodeURIComponent(question.code ?? question.title)}`;
}

function Block({id, title, children, aside}: {id?: string; title: string; children: ReactNode; aside?: ReactNode}) {
  return (
    <Card className="signal-section min-w-0 p-0" id={id}>
      <div className="signal-section-title">
        <h2 tabIndex={id ? -1 : undefined}>{title}</h2>
        {aside}
      </div>
      <div className="signal-rows">{children}</div>
    </Card>
  );
}

function ExpandRow({id, disclosures, head, children}: {id: string; disclosures: SignalDisclosures; head: ReactNode; children: ReactNode}) {
  const open = disclosures.expanded.includes(id);
  return (
    <div className="signal-row" data-open={open || undefined} id={id}>
      <button aria-controls={`${id}-detail`} aria-expanded={open} className="signal-row-trigger" type="button" onClick={() => disclosures.onToggle(id)}>
        <span className="min-w-0 flex-1">{head}</span>
        <ChevronDown aria-hidden className="signal-row-chevron" />
      </button>
      <div className="signal-row-detail" hidden={!open} id={`${id}-detail`}>
        {open ? children : null}
      </div>
    </div>
  );
}

function Example({example}: {example: SignalExample | null}) {
  if (!example) return null;

  const time = new URLSearchParams();
  if (example.start_sec != null) time.set("t", String(example.start_sec));
  if (example.segment_idx != null) time.set("seg", String(example.segment_idx));
  const metadata = [
    example.location,
    example.date && fmtDate(example.date),
    example.visit_no != null && `Визит № ${example.visit_no}`,
  ].filter(Boolean);

  return (
    <DrilldownLink className="signal-evidence" to={`/visits/${example.visit_id}${time.size ? `?${time}` : ""}`}>
      {example.quote ? (
        <div className="signal-evidence-quote">
          {example.start_sec != null ? <span className="signal-timecode">{fmtTime(example.start_sec)}</span> : null}
          <blockquote>«{example.quote}»</blockquote>
        </div>
      ) : null}
      {metadata.length ? <p className="signal-evidence-meta">{metadata.join(" · ")}</p> : null}
      <span className="signal-evidence-action">Открыть визит <ArrowRight aria-hidden className="size-3.5" /></span>
    </DrilldownLink>
  );
}

export function SignalsHero({data, onOpen, onJump}: {data: Signals; onOpen: (id: string) => void; onJump: (id: string) => void}) {
  const question = [...data.questions].sort((a, b) => b.unanswered - a.unanswered || b.count - a.count)[0];
  const priorityQuestion = question?.unanswered ? question : null;
  const reason = data.reasons[0];
  const asked = data.questions.reduce((sum, item) => sum + item.count, 0);
  const unanswered = data.questions.reduce((sum, item) => sum + item.unanswered, 0);
  const sellerLosses = data.reasons.reduce((sum, item) => sum + item.seller + item.mixed, 0);

  const priority = priorityQuestion ? {
    title: priorityQuestion.title,
    count: priorityQuestion.unanswered,
    total: priorityQuestion.count,
    metric: "без полного ответа",
    action: "Разобрать вопрос",
    id: questionId(priorityQuestion),
  } : reason ? {
    title: reason.title,
    count: reason.count,
    total: data.refusals,
    metric: plural(data.refusals, ["отказа", "отказов", "отказов"]),
    action: "Разобрать причину",
    id: reasonId(reason),
  } : null;

  return (
    <div className="signals-overview">
      <section aria-labelledby="signal-priority-title" className="signal-priority">
        <PeakChartBackground accent={PEAK_GREEN_ACCENT} className="signal-priority-background" />
        <p className="signal-priority-label">Приоритет для команды</p>
        <h2 id="signal-priority-title">{priority?.title ?? "Нет повторяющихся проблем для разбора"}</h2>
        {priority && (
          <div className="signal-priority-footer">
            <div className="signal-priority-result">
              <p className="signal-priority-metric">
                <strong>{priority.count}</strong>
                <span>из {priority.total} {priority.metric}</span>
              </p>
              {priority.total > 0 && (
                <div aria-hidden className="signal-bar signal-priority-bar">
                  <span
                    className={priorityQuestion ? "signal-priority-unanswered" : undefined}
                    style={{width: `${Math.min(100, 100 * priority.count / priority.total)}%`}}
                  />
                </div>
              )}
            </div>
            <Button className="signal-priority-action" size="sm" variant="tertiary" onPress={() => onOpen(priority.id)}>
              {priority.action} <ArrowRight aria-hidden className="size-4 shrink-0" />
            </Button>
          </div>
        )}
      </section>
      <div className="signal-totals">
        <HeroStat
          title="Отказы"
          value={data.refusals}
          danger={data.refusals > 0}
          denominator={`из ${data.visits} ${plural(data.visits, ["визита", "визитов", "визитов"])}`}
          note={sellerLosses ? `${sellerLosses} по вине продавца` : undefined}
          action="Причины отказов"
          onOpen={() => onJump(REASONS_SECTION)}
        />
        <HeroStat
          title="Вопросы без полного ответа"
          value={unanswered}
          denominator={asked ? `из ${asked} ${plural(asked, ["вопроса", "вопросов", "вопросов"])}` : undefined}
          action="Вопросы жителей"
          onOpen={() => onJump(QUESTIONS_SECTION)}
        />
      </div>
    </div>
  );
}

function HeroStat({title, value, denominator, note, action, onOpen, danger = false}: {
  title: string; value: number; denominator?: string; note?: string; action: string; onOpen: () => void; danger?: boolean;
}) {
  return (
    <div className="signal-total-card">
      <p className="signal-total-title">{title}</p>
      <p className="signal-total-value">
        <strong className={danger ? "text-danger-soft-foreground" : undefined}>{value}</strong>
        {denominator ? <span>{denominator}</span> : null}
      </p>
      {note ? <p className="signal-total-note">{note}</p> : null}
      <button className="signal-total-action" type="button" onClick={onOpen}>{action} <ChevronRight aria-hidden className="size-4" /></button>
    </div>
  );
}

export function ReasonsBlock({reasons, refusals, disclosures}: {reasons: Reason[]; refusals: number; disclosures: SignalDisclosures}) {
  return (
    <Block
      id={REASONS_SECTION}
      aside={<span className="signal-section-count">{refusals} {plural(refusals, ["отказ", "отказа", "отказов"])}</span>}
      title="Почему отказываются"
    >
      {reasons.map((reason) => {
        const seller = reason.seller + reason.mixed;
        const unknown = Math.max(0, reason.count - seller - reason.external);
        const cause = [
          seller ? `${seller} по вине продавца` : null,
          reason.external ? `${reason.external} по внешним причинам` : null,
          unknown ? `${unknown} без классификации` : null,
        ].filter(Boolean).join(" · ");
        return (
          <ExpandRow
            key={reason.code}
            id={reasonId(reason)}
            disclosures={disclosures}
            head={
              <span className="signal-row-summary">
                <span className="signal-row-heading">
                  <span>{reason.title}</span>
                  <span className="signal-row-count"><strong>{reason.count}</strong> <span>{reason.share_pct}%</span></span>
                </span>
                <span aria-hidden className="signal-bar">
                  <span className="signal-bar-reason" style={{width: `${Math.min(100, (reason.count / Math.max(1, refusals)) * 100)}%`}} />
                </span>
                {cause ? <span className="signal-row-caption">{cause}</span> : null}
              </span>
            }
          >
            <Example example={reason.example} />
            {reason.shifts.length ? (
              <div className="flex flex-col gap-1.5">
                <p className="signal-row-caption px-1">Выезды с этой причиной</p>
                {reason.shifts.map((shift) => (
                  <DrilldownLink className="signal-shift-link" key={shift.id} to={`/shifts/${shift.id}`}>
                    <span className="min-w-0">
                      <strong>{shift.location}</strong>
                      <small>{[shift.date && fmtDate(shift.date), `${shift.count} ${plural(shift.count, ["отказ", "отказа", "отказов"])}`].filter(Boolean).join(" · ")}</small>
                    </span>
                    <span className="signal-evidence-action">Открыть выезд <ChevronRight aria-hidden className="size-3.5" /></span>
                  </DrilldownLink>
                ))}
              </div>
            ) : null}
          </ExpandRow>
        );
      })}
      {!reasons.length ? (
        <p className="signal-empty">{refusals ? "В разборах пока нет определённых причин." : "Отказов за выбранный период нет."}</p>
      ) : null}
    </Block>
  );
}

export function QuestionsBlock({questions, disclosures, all, onToggleAll}: {
  questions: Question[];
  disclosures: SignalDisclosures;
  all: boolean;
  onToggleAll: () => void;
}) {
  const sorted = [...questions].sort((a, b) => b.unanswered - a.unanswered || b.count - a.count);
  const shown = all ? sorted : sorted.slice(0, 8);
  return (
    <Block id={QUESTIONS_SECTION} title="Что спрашивают жители">
      {shown.map((question) => (
        <ExpandRow
          key={questionId(question)}
          id={questionId(question)}
          disclosures={disclosures}
          head={
            <span className="signal-row-summary">
              <span className="signal-row-heading">
                <span>{question.title}</span>
                <span className="signal-row-count">
                  <strong>{question.count}</strong> {plural(question.count, ["раз", "раза", "раз"])}
                </span>
              </span>
              <span aria-hidden className="signal-bar">
                <span className="bg-success/75" style={{width: `${(question.answered / Math.max(1, question.count)) * 100}%`}} />
                <span className="bg-warning/80" style={{width: `${(question.unanswered / Math.max(1, question.count)) * 100}%`}} />
              </span>
              <span className={`signal-row-caption ${question.unanswered ? "signal-unanswered" : ""}`}>
                {question.unanswered ? `${question.unanswered} без полного ответа` : "Всегда давали полный ответ"}
              </span>
            </span>
          }
        >
          {question.example ? <Example example={question.example} /> : <p className="signal-empty">Цитаты для этой темы пока нет.</p>}
          <p className="signal-row-caption px-1">Полный ответ прозвучал {question.answered} {plural(question.answered, ["раз", "раза", "раз"])} из {question.count}.</p>
        </ExpandRow>
      ))}
      {!questions.length ? <p className="signal-empty">В выбранных разговорах вопросов не было.</p> : null}
      {sorted.length > 8 ? (
        <button className="signal-total-action self-start" type="button" onClick={onToggleAll}>
          {all ? "Свернуть список" : `Показать все темы (${sorted.length})`}
          <ChevronDown aria-hidden className={`size-4 ${all ? "rotate-180" : ""}`} />
        </button>
      ) : null}
    </Block>
  );
}

export function CompetitorsBlock({competitors, disclosures}: {competitors: Competitor[]; disclosures: SignalDisclosures}) {
  return (
    <Block title="С кем сравнивают">
      {competitors.map((competitor) => {
        const prices = competitor.prices?.length ? Array.from(new Set(competitor.prices)) : competitor.price_text ? [competitor.price_text] : [];
        return (
          <ExpandRow
            key={competitor.name}
            id={`signal-competitor-${encodeURIComponent(competitor.name)}`}
            disclosures={disclosures}
            head={
              <span className="signal-row-summary">
                <span className="signal-row-heading">
                  <span>{competitor.name}</span>
                  <span className="signal-row-count"><strong>{competitor.count}</strong> {plural(competitor.count, ["упоминание", "упоминания", "упоминаний"])}</span>
                </span>
                {prices.length ? (
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="signal-row-caption">Со слов жителей</span>
                    {prices.map((price) => <Chip key={price} size="sm" variant="soft">{price}</Chip>)}
                  </span>
                ) : null}
                {competitor.locations.length ? <span className="signal-row-caption">{competitor.locations.join(" · ")}</span> : null}
              </span>
            }
          >
            {competitor.example ? <Example example={competitor.example} /> : <p className="signal-empty">Цитаты пока нет.</p>}
          </ExpandRow>
        );
      })}
      {!competitors.length ? <p className="signal-empty">Конкурентов в разговорах не называли.</p> : null}
    </Block>
  );
}

export function DistrictsBlock({districts}: {districts: District[]}) {
  return (
    <Block title="Районы">
      {districts.map((district) => {
        const unknown = Math.max(0, district.visits - district.applications - district.lost_seller - district.lost_external);
        return (
          <div className="signal-district" key={district.district}>
            <div className="signal-row-heading">
              <span>{district.district}</span>
              <span className="signal-row-count"><strong>{district.conversion_pct}%</strong> конверсия</span>
            </div>
            <div aria-hidden className="signal-bar signal-district-bar">
              {district.applications ? <span className="bg-success" style={{flexGrow: district.applications}} /> : null}
              {district.lost_seller ? <span className="bg-danger" style={{flexGrow: district.lost_seller}} /> : null}
              {district.lost_external ? <span className="bg-tone-external" style={{flexGrow: district.lost_external}} /> : null}
              {unknown ? <span className="bg-tone-unknown" style={{flexGrow: unknown}} /> : null}
            </div>
            <p className="signal-row-caption">
              {district.visits} {plural(district.visits, ["визит", "визита", "визитов"])} ·{" "}
              {district.applications} {plural(district.applications, ["заявка", "заявки", "заявок"])} ·{" "}
              {district.lost_seller} по вине продавца · {district.lost_external} по внешним причинам
              {unknown ? ` · ${unknown} без установленной причины` : ""}
            </p>
            {district.top_reason ? <p className="signal-row-caption">Чаще всего отказывали: {district.top_reason}</p> : null}
          </div>
        );
      })}
    </Block>
  );
}
