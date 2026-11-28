import type {ReactNode} from "react";

import {ArrowRight, ChevronDown} from "@gravity-ui/icons";
import {useState} from "react";

import type {SignalExample, Signals} from "../../api/types";
import {DrilldownLink} from "../../lib/drilldown";
import {fmtDate, fmtTime, plural} from "../../lib/format";

import "../signals/signals.css";

const SEVERITY_DOT: Record<string, string> = {red: "bg-danger", yellow: "bg-warning", gray: "bg-tone-unknown"};
const LIMIT = 5;

/** Два постоянных списка: вопросы жителей и ошибки менеджеров. Причины отказов — колесом выше. */
export function SignalLists({data}: {data: Signals | null}) {
  const [open, setOpen] = useState<string | null>(null);
  const [showAll, setShowAll] = useState({q: false, e: false});
  const toggle = (id: string) => setOpen((cur) => (cur === id ? null : id));
  const visits = data?.visits ?? 0;
  const questions = [...(data?.questions ?? [])].sort((a, b) => (b.visits ?? b.count) - (a.visits ?? a.count) || b.unanswered - a.unanswered);
  const errors = [...(data?.errors ?? [])].sort((a, b) => (b.visits ?? b.count) - (a.visits ?? a.count));

  return (
    <section aria-label="Вопросы жителей и ошибки менеджеров" className="grid min-w-0 gap-4 lg:grid-cols-2">
      <ListCard count={questions.length} loading={!data} title="Вопросы жителей" all={showAll.q} onAll={() => setShowAll((x) => ({...x, q: !x.q}))}>
        {questions.slice(0, showAll.q ? undefined : LIMIT).map((q) => (
          <Row
            key={q.code ?? q.title}
            example={q.example}
            examples={q.examples}
            head={q.title}
            id={`q-${q.code ?? q.title}`}
            meta={
              <>
                <span>{q.visits != null ? `в ${q.visits} ${plural(q.visits, ["визите", "визитах", "визитах"])} из ${visits}` : `${q.count} ${plural(q.count, ["раз", "раза", "раз"])}`}</span>
                <span>
                  без полного ответа <b className="text-foreground font-semibold">{q.unanswered}</b>
                </span>
              </>
            }
            open={open}
            onToggle={toggle}
          />
        ))}
      </ListCard>

      <ListCard count={errors.length} loading={!data} title="Ошибки менеджеров" all={showAll.e} onAll={() => setShowAll((x) => ({...x, e: !x.e}))}>
        {errors.slice(0, showAll.e ? undefined : LIMIT).map((e) => (
          <Row
            key={e.code}
            dot={SEVERITY_DOT[e.severity ?? "gray"] ?? SEVERITY_DOT.gray}
            example={e.example ?? null}
            examples={(e as {examples?: SignalExample[]}).examples}
            head={e.title}
            id={`e-${e.code}`}
            meta={<span>{e.visits != null ? `в ${e.visits} ${plural(e.visits, ["визите", "визитах", "визитах"])} из ${visits}` : `${e.count} ${plural(e.count, ["раз", "раза", "раз"])}`}</span>}
            open={open}
            onToggle={toggle}
          />
        ))}
      </ListCard>
    </section>
  );
}

function ListCard({title, count, all, onAll, loading, children}: {title: string; count: number; all: boolean; onAll: () => void; loading: boolean; children: ReactNode}) {
  return (
    <div className="bg-surface flex min-w-0 flex-col gap-2 rounded-3xl p-5">
      <div className="flex items-center justify-between gap-3 pb-1">
        <h2 className="text-foreground text-lg font-medium tracking-tight">{title}</h2>
        {count > LIMIT ? (
          <button className="link-quiet text-accent flex shrink-0 cursor-pointer items-center gap-1 text-sm" type="button" onClick={onAll}>
            {all ? "Свернуть" : `Все · ${count}`}
            <ChevronDown aria-hidden className={`size-3.5 transition-transform ${all ? "rotate-180" : ""}`} />
          </button>
        ) : null}
      </div>
      {loading ? <p className="text-muted py-2 text-sm">Загружаем…</p> : count ? <div className="flex flex-col">{children}</div> : <p className="text-muted py-2 text-sm">За этот период нет</p>}
    </div>
  );
}

function Row({id, head, meta, dot, example, examples, open, onToggle}: {
  id: string;
  head: string;
  meta: ReactNode;
  dot?: string;
  example: SignalExample | null;
  examples?: SignalExample[];
  open: string | null;
  onToggle: (id: string) => void;
}) {
  const isOpen = open === id;
  return (
    <div className="border-separator flex flex-col border-t first:border-t-0">
      <button
        aria-expanded={isOpen}
        className="hover:bg-default/50 -mx-2 flex cursor-pointer items-start gap-2 rounded-xl px-2 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
        type="button"
        onClick={() => onToggle(id)}
      >
        {dot ? <span aria-hidden className={`${dot} mt-[7px] size-2 shrink-0 rounded-full`} /> : null}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-foreground text-sm font-medium leading-snug">{head}</span>
          <span className="text-muted flex flex-wrap gap-x-3 gap-y-0.5 text-xs tabular-nums">{meta}</span>
        </span>
        <ChevronDown aria-hidden className={`text-muted mt-0.5 size-4 shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`} />
      </button>
      {isOpen ? (
        <div className="pb-3">
          {examples?.length ? (
            <div className="flex max-h-[420px] flex-col gap-2 overflow-y-auto pr-1">
              {examples.map((ex, i) => (
                <Example key={`${ex.visit_id}-${i}`} example={ex} />
              ))}
            </div>
          ) : example ? (
            <Example example={example} />
          ) : (
            <p className="text-muted px-1 text-xs">Реплики для этой строки нет.</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** Реплика со ссылкой на визит — та же разметка, что на «Сигналах». */
function Example({example}: {example: SignalExample}) {
  const time = new URLSearchParams();
  if (example.start_sec != null) time.set("t", String(example.start_sec));
  if (example.segment_idx != null) time.set("seg", String(example.segment_idx));
  const meta = [example.location, example.date && fmtDate(example.date), example.visit_no != null && `Визит № ${example.visit_no}`].filter(Boolean);
  return (
    <DrilldownLink className="signal-evidence" to={`/visits/${example.visit_id}${time.size ? `?${time}` : ""}`}>
      {example.quote ? (
        <div className="signal-evidence-quote">
          {example.start_sec != null ? <span className="signal-timecode">{fmtTime(example.start_sec)}</span> : null}
          <blockquote>«{example.quote}»</blockquote>
        </div>
      ) : null}
      {meta.length ? <p className="signal-evidence-meta">{meta.join(" · ")}</p> : null}
      <span className="signal-evidence-action">
        Открыть визит <ArrowRight aria-hidden className="size-3.5" />
      </span>
    </DrilldownLink>
  );
}
