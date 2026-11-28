import type {Key} from "react";

import {CircleCheckFill} from "@gravity-ui/icons";
import {Segment} from "@heroui-pro/react";
import {useMemo, useState} from "react";

import type {Finding} from "../../api/types";
import {FindingCard} from "../FindingCard";

const VIEWS: {id: string; title: string; kinds: Finding["kind"][]}[] = [
  {id: "all", title: "Все", kinds: ["error", "question", "objection", "practice", "competitor"]},
  {id: "error", title: "Ошибки", kinds: ["error"]},
  {id: "question", title: "Вопросы", kinds: ["question"]},
  {id: "objection", title: "Возражения", kinds: ["objection"]},
  {id: "practice", title: "Приёмы", kinds: ["practice"]},
  {id: "competitor", title: "Конкуренты", kinds: ["competitor"]},
];

const ORDER: Finding["kind"][] = ["error", "question", "objection", "practice", "competitor"];

function sortFindings(list: Finding[]) {
  const sev = (f: Finding) => (f.severity === "red" ? 0 : f.severity === "yellow" ? 1 : 2);
  return [...list].sort(
    (a, b) =>
      Number(a.review === "rejected") - Number(b.review === "rejected") ||
      ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) ||
      sev(a) - sev(b) ||
      (a.start_sec ?? 0) - (b.start_sec ?? 0),
  );
}

/** «Что нашёл разбор»: все находки одним разделом с переключателем видов. */
export function FindingsSection({findings, insufficient, onChange}: {findings: Finding[]; insufficient: boolean; onChange: (f: Finding) => void}) {
  const [view, setView] = useState<Key>("all");
  const views = useMemo(
    () => VIEWS.map((v) => ({...v, items: sortFindings(findings.filter((f) => v.kinds.includes(f.kind)))})).filter((v) => v.items.length),
    [findings],
  );
  const current = views.find((v) => v.id === view) ?? views[0];
  const errors = findings.filter((f) => f.kind === "error");
  // Карточки не-ошибок идут по две в ряд; последняя без пары растягивается на всю ширину.
  const rest = current?.items.filter((f) => f.kind !== "error") ?? [];
  const lastAlone = rest.length % 2 === 1 ? rest[rest.length - 1]?.id : null;

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-foreground text-base font-medium">Что нашёл разбор</h2>
        {views.length > 1 ? (
          <div className="sv-scroll min-w-0 max-w-full overflow-x-auto">
            <Segment aria-label="Вид находок" selectedKey={current?.id} size="sm" onSelectionChange={setView}>
              {views.map((v) => (
                <Segment.Item key={v.id} id={v.id}>
                  {v.title} <span className="text-muted ml-1 tabular-nums">{v.items.length}</span>
                </Segment.Item>
              ))}
            </Segment>
          </div>
        ) : null}
      </div>

      {!errors.length ? (
        <div className={`${insufficient ? "bg-default/50" : "bg-success/8"} flex items-center gap-2.5 rounded-xl px-4 py-3 text-sm`}>
          <CircleCheckFill className={`${insufficient ? "text-muted" : "text-success"} size-4 shrink-0`} />
          <span className="text-foreground">
            {insufficient ? "Разговор слишком короткий — нарушений регламента разбор не искал" : "Нарушений регламента не найдено"}
          </span>
        </div>
      ) : null}

      {current ? (
        <div key={String(current.id)} className="grid gap-3 @2xl:grid-cols-2">
          {current.items.map((f, i) => (
            <div
              key={f.id}
              className={`sv-fade flex ${f.kind === "error" || f.id === lastAlone ? "@2xl:col-span-2" : ""}`}
              style={{animationDelay: `${Math.min(i, 8) * 30}ms`}}
            >
              <div className="flex-1 [&>article]:h-full">
                <FindingCard compact={f.kind !== "error"} finding={f} onChange={onChange} />
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
