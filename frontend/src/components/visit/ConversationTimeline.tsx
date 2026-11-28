import {Tooltip} from "@heroui/react";
import {HoverCard} from "@heroui-pro/react";
import {useMemo} from "react";
import {Button} from "react-aria-components";

import type {Finding, Segment, Stage} from "../../api/types";
import {fmtTime} from "../../lib/format";

import {FINDING_KIND_TITLE, TONE_BG, TONE_TEXT, ToneDot, findingTone, type Tone} from "./parts";

interface Props {
  startSec: number | null;
  endSec: number | null;
  segments: Segment[];
  stages: Stage[];
  findings: Finding[];
  /** Текущее место звука (если звук есть) — тонкая вертикальная черта. */
  currentSec?: number | null;
  onJump: (sec: number | null, segIdx: number | null) => void;
  /** Заголовок в одной строке с короткой легендой. */
  title?: string;
}

const LANES: {role: Segment["role"][]; title: string; bar: string}[] = [
  {role: ["manager"], title: "Менеджер", bar: "bg-accent"},
  {role: ["visitor", "unknown"], title: "Посетитель", bar: "bg-foreground/35"},
];

const STAGE_FILL = ["bg-accent/14", "bg-accent/8"];

/**
 * Лента разговора: этапы сверху, под ними две дорожки речи, поверх — находки.
 * Своё: в пакете нет временной шкалы с дорожками. Время — секунды от начала записи смены.
 */
export function ConversationTimeline({startSec, endSec, segments, stages, findings, currentSec, onJump, title}: Props) {
  const timed = segments.filter((s) => s.start_sec != null);
  const t0 = startSec ?? timed[0]?.start_sec ?? 0;
  const t1 = Math.max(endSec ?? timed.at(-1)?.end_sec ?? t0 + 1, t0 + 1);
  const span = t1 - t0;
  const pos = (sec: number) => `${Math.max(0, Math.min(100, ((sec - t0) / span) * 100))}%`;
  const width = (a: number, b: number) => `${Math.max(0.35, ((Math.min(b, t1) - Math.max(a, t0)) / span) * 100)}%`;

  // Этапы по времени; этапы с одинаковым началом склеиваем в один отрезок.
  const stageBlocks = useMemo(() => {
    const sorted = stages.filter((s) => s.start_sec != null).sort((a, b) => (a.start_sec ?? 0) - (b.start_sec ?? 0));
    const merged: {title: string; start: number; idx: number}[] = [];
    for (const s of sorted) {
      const last = merged.at(-1);
      if (last && Math.abs(last.start - (s.start_sec ?? 0)) < 0.5) last.title = `${last.title} · ${s.title}`;
      else merged.push({title: s.title, start: s.start_sec ?? 0, idx: s.start_idx});
    }
    return merged.map((m, i) => ({...m, end: merged[i + 1]?.start ?? t1}));
  }, [stages, t1]);

  // Находки в одну секунду не должны прятаться друг под другом: соседние сдвигаем на 10 px.
  const marks = useMemo(() => {
    const list = findings
      .map((f) => ({f, tone: findingTone(f), shift: 0}))
      .filter((x): x is {f: Finding; tone: Tone; shift: number} => x.tone != null && x.f.start_sec != null)
      .sort((a, b) => (a.f.start_sec ?? 0) - (b.f.start_sec ?? 0));
    for (let i = 1; i < list.length; i++) {
      const gap = (((list[i].f.start_sec ?? 0) - (list[i - 1].f.start_sec ?? 0)) / span) * 100;
      if (gap < 1.6) list[i].shift = list[i - 1].shift + 1;
    }
    return list;
  }, [findings, span]);

  const ticks = useMemo(() => {
    const step = span > 600 ? 120 : span > 240 ? 60 : span > 90 ? 30 : span > 30 ? 10 : 5;
    const out: number[] = [];
    for (let s = Math.ceil(t0 / step) * step; s < t1 - step * 0.4; s += step) if (s - t0 > span * 0.11 && t1 - s > span * 0.11) out.push(s);
    return out;
  }, [t0, t1, span]);

  if (!timed.length) return null;

  const counts = {
    danger: marks.filter((m) => m.tone === "danger" || m.tone === "warning").length,
    success: marks.filter((m) => m.tone === "success").length,
    accent: marks.filter((m) => m.tone === "accent").length,
  };

  const lanes = LANES.map((lane) => ({lane, segs: timed.filter((s) => lane.role.includes(s.role))}));

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex gap-3">
        {/* Подписи строк — те же высоты, что у дорожек справа */}
        <div className="flex w-[5.5rem] shrink-0 flex-col gap-1.5 text-xs">
          <span className="text-muted flex h-6 items-center">Этапы</span>
          {lanes.map(({lane}) => (
            <span key={lane.title} className="text-foreground flex h-4 items-center">
              {lane.title}
            </span>
          ))}
          <span className="text-muted flex h-5 items-center">Находки</span>
          {title ? (
            <Tooltip delay={100}>
              <Tooltip.Trigger className="text-muted hover:text-foreground flex h-4 cursor-help items-center text-[11px] underline decoration-dotted underline-offset-2">
                обозначения
              </Tooltip.Trigger>
              <Tooltip.Content className="max-w-xs p-3">
                <Legend counts={counts} />
                <p className="text-muted mt-2 text-xs leading-snug break-normal">
                  Модель отмечает начало этапов по репликам. Время на шкале отсчитывается от начала записи выезда.
                </p>
              </Tooltip.Content>
            </Tooltip>
          ) : null}
        </div>

        <div className="relative flex min-w-0 flex-1 flex-col gap-1.5">
          {/* Этапы */}
          <div className="relative h-6">
            {stageBlocks.map((s, i) => (
              <Tooltip key={`${s.start}-${i}`} delay={200}>
                <Button
                  aria-label={`${s.title}, с ${fmtTime(s.start)}`}
                  className={`${STAGE_FILL[i % 2]} sv-grow hover:bg-accent/22 absolute top-0 flex h-6 cursor-pointer items-center overflow-hidden rounded-md px-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/40`}
                  style={{left: pos(s.start), width: `calc(${width(s.start, s.end)} - 2px)`, animationDelay: `${i * 40}ms`}}
                  onPress={() => onJump(s.start, s.idx)}
                >
                  <span className="text-foreground/80 truncate text-[11px] leading-none">{s.title}</span>
                </Button>
                <Tooltip.Content>
                  {s.title} · {fmtTime(s.start)}
                </Tooltip.Content>
              </Tooltip>
            ))}
          </div>

          {/* Дорожки речи */}
          {lanes.map(({lane, segs}) => (
            <div key={lane.title} className="bg-default/50 relative h-4 overflow-hidden rounded-[5px]">
              {segs.map((s) => (
                <button
                  key={s.idx}
                  aria-label={`${lane.title}, ${fmtTime(s.start_sec)}`}
                  className={`${lane.bar} sv-grow absolute top-[3px] bottom-[3px] cursor-pointer rounded-[2px] outline-none transition-opacity hover:opacity-70 focus-visible:ring-2 focus-visible:ring-accent/40 ${s.low_confidence ? "opacity-40" : ""}`}
                  style={{left: pos(s.start_sec ?? t0), width: width(s.start_sec ?? t0, s.end_sec ?? (s.start_sec ?? t0) + 2)}}
                  title={`${fmtTime(s.start_sec)} · ${s.text.slice(0, 140)}${s.text.length > 140 ? "…" : ""}`}
                  type="button"
                  onClick={() => onJump(s.start_sec, s.idx)}
                />
              ))}
            </div>
          ))}

          {/* Находки */}
          <div className="relative h-5">
            <div className="bg-separator absolute inset-x-0 top-1/2 h-px" />
            {marks.map(({f, tone, shift}) => (
              <HoverCard key={f.id} closeDelay={80} openDelay={120}>
                <HoverCard.Trigger className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2" style={{left: `calc(${pos(f.start_sec ?? t0)} + ${shift * 10}px)`}}>
                  <button
                    aria-label={`${FINDING_KIND_TITLE[f.kind]}: ${f.title}`}
                    className="group flex size-5 cursor-pointer items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                    type="button"
                    onClick={() => onJump(f.start_sec, f.segment_idx)}
                  >
                    <span className={`${TONE_BG[tone]} ring-surface size-3 rounded-full ring-2 transition-transform group-hover:scale-125`} />
                  </button>
                </HoverCard.Trigger>
                <HoverCard.Content className="w-80 p-0" placement="top">
                  <div className="flex flex-col gap-2 p-3">
                    <div className="flex items-center gap-2 text-xs">
                      <ToneDot tone={tone} />
                      <span className={TONE_TEXT[tone]}>{f.kind === "error" && f.severity === "red" ? "Ошибка, могла стоить продажи" : FINDING_KIND_TITLE[f.kind]}</span>
                      <span className="text-muted ml-auto font-mono tabular-nums">{fmtTime(f.start_sec)}</span>
                    </div>
                    <p className="text-foreground text-sm font-medium leading-snug">{f.title}</p>
                    {f.quote ? <p className="text-muted line-clamp-3 text-sm leading-snug">«{f.quote}»</p> : null}
                    <span className="text-accent text-xs">Нажмите на точку — откроется реплика</span>
                  </div>
                </HoverCard.Content>
              </HoverCard>
            ))}
          </div>

          {/* Шкала времени */}
          <div className="text-muted relative h-4 font-mono text-[11px] tabular-nums">
            <span className="absolute left-0">{fmtTime(t0)}</span>
            {ticks.map((t) => (
              <span key={t} className="absolute -translate-x-1/2" style={{left: pos(t)}}>
                {fmtTime(t)}
              </span>
            ))}
            <span className="absolute right-0">{fmtTime(t1)}</span>
          </div>

          {/* Текущее место звука — через все дорожки */}
          {currentSec != null && currentSec >= t0 && currentSec <= t1 ? (
            <div aria-hidden className="bg-foreground pointer-events-none absolute top-0 bottom-5 w-px" style={{left: pos(currentSec)}} />
          ) : null}
        </div>
      </div>

      {!title ? (
        <div className="pl-[6.25rem]">
          <Legend counts={counts} />
        </div>
      ) : null}
    </div>
  );
}

function Legend({counts}: {counts: {danger: number; success: number; accent: number}}) {
  return (
    <span className="text-muted flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
      <span className="flex items-center gap-1">
        <span className="bg-accent h-1.5 w-2.5 rounded-[2px]" />
        менеджер
      </span>
      <span className="flex items-center gap-1">
        <span className="bg-foreground/35 h-1.5 w-2.5 rounded-[2px]" />
        посетитель
      </span>
      <span className="flex items-center gap-1">
        <ToneDot className="size-1.5" tone="danger" />
        ошибки {counts.danger}
      </span>
      <span className="flex items-center gap-1">
        <ToneDot className="size-1.5" tone="success" />
        приёмы {counts.success}
      </span>
      <span className="flex items-center gap-1">
        <ToneDot className="size-1.5" tone="accent" />
        вопросы {counts.accent}
      </span>
    </span>
  );
}
