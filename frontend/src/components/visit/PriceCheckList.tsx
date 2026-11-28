import {ArrowUpRightFromSquare, CircleCheckFill, CircleXmarkFill, TriangleExclamationFill} from "@gravity-ui/icons";
import {Chip, Link} from "@heroui/react";

import type {PriceCheck} from "../../api/types";
import {fmtRub, plural} from "../../lib/format";
import {TimeLink} from "../ui";

const STATUS: Record<PriceCheck["status"], {title: string; color: "success" | "danger" | "warning"}> = {
  match: {title: "совпадает", color: "success"},
  mismatch: {title: "не совпадает", color: "danger"},
  not_in_catalog: {title: "нет в прайсе", color: "warning"},
};

/** Сверка с прайсом: заголовок-вывод и строки, расхождения — на мягкой красной подложке. */
export function PriceCheckList({rows}: {rows: PriceCheck[]}) {
  if (!rows.length) {
    return (
      <section className="flex flex-col gap-3">
        <h2 className="text-foreground text-base font-medium">Сверка с прайсом</h2>
        <p className="bg-default/50 text-muted rounded-xl px-4 py-3 text-sm">Менеджер не называл сумм — сверять нечего.</p>
      </section>
    );
  }
  const total = rows.length;
  const bad = rows.filter((r) => r.status === "mismatch").length;
  const unknown = rows.filter((r) => r.status === "not_in_catalog").length;
  const ok = total - bad - unknown;
  const sums = plural(total, ["суммы", "сумм", "сумм"]);

  const headline = bad
    ? {icon: <CircleXmarkFill className="text-danger size-5" />, text: `${bad} из ${total} ${plural(total, ["суммы", "сумм", "сумм"])} ${bad === 1 ? "расходится" : "расходятся"} с прайсом`, tone: "text-danger"}
    : unknown
      ? {icon: <TriangleExclamationFill className="text-warning size-5" />, text: `${ok} из ${total} ${sums} совпали, ${unknown} нет в прайсе`, tone: "text-foreground"}
      : {icon: <CircleCheckFill className="text-success size-5" />, text: `${total === 1 ? "Названная сумма совпала" : `${ok} ${plural(ok, ["сумма", "суммы", "сумм"])} из ${total} совпали`} с прайсом`, tone: "text-foreground"};

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 className={`flex items-center gap-2 text-base font-medium ${headline.tone}`}>
          {headline.icon}
          {headline.text}
        </h2>
        <p className="text-muted pl-7 text-xs">Суммы, которые назвал менеджер, сверены с прайсом на сайте SkyNet.</p>
      </div>

      <div className="bg-surface flex flex-col gap-1 rounded-2xl p-2 @xl:gap-0">
        <div className="text-muted hidden gap-3 px-3 pb-2 pt-1 text-xs @xl:grid @xl:grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_6.5rem_3rem]">
          <span>Что назвал менеджер</span>
          <span className="text-right">Сказал</span>
          <span className="text-right">По прайсу</span>
          <span>Итог</span>
          <span>Где</span>
        </div>
        {rows.map((r, i) => {
          const s = STATUS[r.status];
          const warn = r.status === "mismatch";
          return (
            <div
              key={`${r.segment_idx}-${i}`}
              className={`grid grid-cols-2 items-start gap-3 rounded-xl px-3 py-2.5 @xl:grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_6.5rem_3rem] ${warn ? "bg-danger/8" : "@max-xl:bg-default/35"}`}
            >
              <div className="col-span-2 flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere] @xl:col-span-1">
                <span className="text-foreground text-sm font-medium">{r.item}</span>
                {r.note && !(r.status === "match" && /^совпадает/i.test(r.note)) ? <span className="text-muted text-xs leading-snug">{r.note}</span> : null}
                {r.source_url ? (
                  <Link className="text-accent self-start text-xs no-underline hover:underline" href={r.source_url} rel="noreferrer" target="_blank">
                    прайс на skynet.ru{r.viewed_at ? `, просмотрено ${r.viewed_at.split("-").reverse().join(".")}` : ""}
                    <ArrowUpRightFromSquare className="ml-1 size-3" />
                  </Link>
                ) : null}
              </div>
              <div className="flex flex-col gap-0.5 @xl:text-right">
                <span className="text-muted text-xs @xl:hidden">Сказал</span>
                <span className={`text-sm tabular-nums [overflow-wrap:anywhere] ${warn ? "text-danger" : "text-foreground"}`}>
                  {fmtRub(r.said)}
                </span>
              </div>
              <div className="text-muted flex flex-col gap-0.5 @xl:text-right">
                <span className="text-xs @xl:hidden">По прайсу</span>
                <span className="text-sm tabular-nums [overflow-wrap:anywhere]">{fmtRub(r.catalog_value)}</span>
              </div>
              <span>
                <Chip color={s.color} size="sm" variant="soft">
                  {s.title}
                </Chip>
              </span>
              <span className="justify-self-end @xl:justify-self-start">
                <TimeLink segIdx={r.segment_idx} sec={r.start_sec} />
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
