import {Check, Xmark} from "@gravity-ui/icons";
import {Accordion} from "@heroui/react";

import type {ChecklistItem} from "../../api/types";
import {TimeLink} from "../ui";

import {TONE_BG, TONE_TEXT, scoreTone} from "./parts";

/** Шкала из пяти делений: закрашено по баллу, цвет по порогу; «н/п» — пунктиром. */
export function FiveScale({score}: {score: number | null}) {
  const tone = scoreTone(score);
  return (
    <span aria-label={score == null ? "не применимо" : `${score} из 5`} className="flex shrink-0 items-center gap-[3px]" role="img">
      {Array.from({length: 5}).map((_, i) =>
        score == null ? (
          <span key={i} className="border-muted/40 h-2 w-3.5 rounded-[3px] border border-dashed" />
        ) : (
          <span
            key={i}
            className={`sv-fade h-2 w-3.5 rounded-[3px] ${i < score ? TONE_BG[tone] : "bg-default"}`}
            style={{animationDelay: `${i * 50}ms`}}
          />
        ),
      )}
    </span>
  );
}

export function ChecklistScale({items}: {items: ChecklistItem[]}) {
  const groups = [
    {title: "Из задачи SkyNet", list: items.filter((i) => i.mandatory)},
    {title: "Добавлены нами", list: items.filter((i) => !i.mandatory)},
  ].filter((g) => g.list.length);
  const open = items.filter((i) => i.mandatory && i.score != null && i.score <= 3).map((i) => i.code);

  return (
    <div className="flex flex-col gap-4">
      {groups.map((g) => (
        <div key={g.title} className="flex flex-col gap-2">
          <h3 className="text-muted px-1 text-xs">
            {g.title} · {g.list.length}
          </h3>
          <Accordion allowsMultipleExpanded className="overflow-hidden rounded-2xl" defaultExpandedKeys={open} variant="surface">
            {g.list.map((it) => (
              <Accordion.Item key={it.code} id={it.code}>
                <Accordion.Heading>
                  <Accordion.Trigger className="group data-[focus-visible=true]:outline-offset-[-2px] hover:bg-transparent data-[hovered=true]:bg-transparent">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <FiveScale score={it.score} />
                      <span className={`w-9 shrink-0 text-xs tabular-nums ${TONE_TEXT[scoreTone(it.score)]}`}>
                        {it.score == null ? "н/п" : `${it.score} / 5`}
                      </span>
                      <span className="text-foreground min-w-0 flex-1 text-left text-sm font-medium leading-snug">{it.title}</span>
                    </div>
                    <Accordion.Indicator className="group-hover:text-foreground" />
                  </Accordion.Trigger>
                </Accordion.Heading>
                <Accordion.Panel>
                  <Accordion.Body>
                    <div className="flex flex-col gap-3 pb-1 @lg:pl-[7.6rem]">
                      {it.comment ? <p className="text-foreground text-sm leading-relaxed">{it.comment}</p> : null}
                      {it.elements.length ? (
                        <ul className="flex flex-col gap-1.5">
                          {it.elements.map((e, i) => (
                            <li key={i} className="flex items-start gap-2 text-sm">
                              {it.score == null ? (
                                <span className="bg-default mt-0.5 size-4 shrink-0 rounded-full" />
                              ) : e.done ? (
                                <Check className="text-success mt-0.5 size-4 shrink-0" />
                              ) : (
                                <Xmark className="text-danger mt-0.5 size-4 shrink-0" />
                              )}
                              <span className={e.done ? "text-foreground" : "text-muted"}>{e.text}</span>
                              {e.segment_idx != null ? (
                                <TimeLink segIdx={e.segment_idx} sec={it.evidence.find((x) => x.segment_idx === e.segment_idx)?.start_sec ?? null} />
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {it.score == null ? <p className="text-muted text-xs">Пункт не применим: в общий балл не входит.</p> : null}
                    </div>
                  </Accordion.Body>
                </Accordion.Panel>
              </Accordion.Item>
            ))}
          </Accordion>
        </div>
      ))}
    </div>
  );
}
