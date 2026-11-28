import {forwardRef, useImperativeHandle, useRef, useState} from "react";

import {Tooltip} from "@heroui/react";

import type {Finding, Segment} from "../api/types";
import {ROLE} from "../lib/format";

import {TimeLink} from "./ui";
import {FINDING_KIND_TITLE, TONE_BG, findingTone, type Tone} from "./visit/parts";

export interface TranscriptHandle {
  focus: (segIdx: number) => void;
}

/** Ближайший предок со своей прокруткой (правая панель на широком экране). */
function scrollParent(el: HTMLElement): HTMLElement | null {
  let p = el.parentElement;
  while (p) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight + 1) return p;
    p = p.parentElement;
  }
  return null;
}

/**
 * Расшифровка визита. Реплика, к которой перешли, прокручивается в центр и коротко подсвечивается.
 * Если расшифровка лежит в панели со своей прокруткой — крутится только панель, страница стоит.
 * Реплики с находками помечены точками: красная — ошибка, зелёная — удачный приём, синяя — вопрос.
 */
export const Transcript = forwardRef<TranscriptHandle, {segments: Segment[]; findings: Finding[]; playingIdx: number | null}>(
  function Transcript({segments, findings, playingIdx}, ref) {
    const rows = useRef(new Map<number, HTMLLIElement>());
    const [active, setActive] = useState<{idx: number; n: number} | null>(null);

    useImperativeHandle(ref, () => ({
      focus: (segIdx: number) => {
        const el = rows.current.get(segIdx);
        if (!el) return;
        const box = scrollParent(el);
        if (box) {
          const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
          box.scrollTo({top: top - box.clientHeight / 2 + el.offsetHeight / 2, behavior: "smooth"});
        } else {
          el.scrollIntoView({behavior: "smooth", block: "center"});
        }
        setActive((a) => ({idx: segIdx, n: (a?.n ?? 0) + 1}));
      },
    }));

    const marks = new Map<number, {f: Finding; tone: Tone}[]>();
    for (const f of findings) {
      const tone = findingTone(f);
      if (!tone) continue;
      marks.set(f.segment_idx, [...(marks.get(f.segment_idx) ?? []), {f, tone}]);
    }

    return (
      <ol className="flex flex-col gap-0.5">
        {segments.map((s) => {
          const isActive = active?.idx === s.idx;
          const isPlaying = playingIdx === s.idx;
          const fs = marks.get(s.idx) ?? [];
          const isManager = s.role === "manager";
          return (
            <li
              key={isActive ? `${s.idx}-${active?.n}` : s.idx}
              ref={(el) => {
                if (el) rows.current.set(s.idx, el);
                else rows.current.delete(s.idx);
              }}
              className={`flex flex-col gap-1 rounded-xl px-3 py-2.5 transition-colors ${
                isActive ? "seg-active" : isPlaying ? "bg-accent/8" : "hover:bg-default/40"
              }`}
              data-seg={s.idx}
            >
              <div className="flex items-center gap-2">
                <span className={`size-1.5 shrink-0 rounded-full ${isManager ? "bg-accent" : "bg-foreground/35"}`} />
                <span className={`text-xs font-medium ${isManager ? "text-accent" : "text-muted"}`}>{ROLE[s.role]}</span>
                <TimeLink className="-ml-0.5" segIdx={s.idx} sec={s.start_sec} />
                {fs.length ? (
                  <span className="ml-auto flex items-center gap-1">
                    {fs.map(({f, tone}) => (
                      <Tooltip key={f.id} delay={150}>
                        <Tooltip.Trigger aria-label={`${FINDING_KIND_TITLE[f.kind]}: ${f.title}`} className="flex size-4 items-center justify-center rounded-full">
                          <span className={`${TONE_BG[tone]} size-2 rounded-full`} />
                        </Tooltip.Trigger>
                        <Tooltip.Content className="max-w-72">
                          {FINDING_KIND_TITLE[f.kind]}: {f.title}
                        </Tooltip.Content>
                      </Tooltip>
                    ))}
                  </span>
                ) : null}
              </div>
              <p className={`pl-3.5 text-sm leading-relaxed ${s.low_confidence ? "text-muted italic" : "text-foreground"}`}>{s.text}</p>
              {s.low_confidence ? <span className="text-warning pl-3.5 text-xs">неразборчиво — вывод по реплике не делается</span> : null}
            </li>
          );
        })}
      </ol>
    );
  },
);
