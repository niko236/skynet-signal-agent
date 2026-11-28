import type {ReactNode} from "react";

import {ChevronRight} from "@gravity-ui/icons";

import {plural} from "../../lib/format";
import type {Conclusion} from "../../lib/kpis";
import {BigNumber, InfoTip, causeRuleText, useRules} from "../ui";

export type ResultPart = "visits" | "applications" | "thinking" | "not_fit" | "seller" | "external" | "unknown" | "refusal";

export interface ResultNumbers {
  visits: number;
  applications: number;
  thinking: number | null;
  thinkingContact: number | null;
  notFit: number | null;
  seller: number;
  external: number;
  unknown: number;
}

const CONCLUSION_DOT: Record<string, string> = {bad: "bg-danger", good: "bg-success", warn: "bg-warning"};

/**
 * «Итог дня»: один акцентный блок. Четыре крупных числа (визиты, заявки, ушли подумать, не подошли условия)
 * и полоса «чья причина отказа». Каждое число открывает свои визиты.
 */
export function DayResult({title, subtitle, n, conclusion, onOpen, action}: {
  title: ReactNode;
  subtitle?: ReactNode;
  n: ResultNumbers;
  conclusion?: Conclusion | null;
  onOpen: (part: ResultPart) => void;
  action?: ReactNode;
}) {
  const rules = useRules();
  const lost = n.seller + n.external + n.unknown;
  const big = [
    {key: "visits" as const, label: "Визитов", dot: "bg-foreground/70", value: n.visits, foot: null},
    {key: "applications" as const, label: "Заявок", dot: "bg-success", value: n.applications, foot: n.visits ? `из ${n.visits} ${plural(n.visits, ["визита", "визитов", "визитов"])}` : null},
    {
      key: "thinking" as const,
      label: "Ушли подумать",
      dot: "bg-warning",
      value: n.thinking,
      foot: n.thinkingContact != null && n.thinking ? `из них ${n.thinkingContact} ${plural(n.thinkingContact, ["оставил", "оставили", "оставили"])} контакт` : null,
    },
    {key: "not_fit" as const, label: "Не подошли условия", dot: "bg-tone-external", value: n.notFit, foot: null},
  ];
  const causes = [
    {key: "seller" as const, label: "по вине продавца", dot: "bg-danger", value: n.seller},
    {key: "external" as const, label: "внешние условия", dot: "bg-tone-external", value: n.external},
    {key: "unknown" as const, label: "не определено", dot: "bg-tone-unknown", value: n.unknown},
  ];

  return (
    <section aria-label="Итог" className="day-result bg-surface flex flex-col gap-7 rounded-3xl p-6 sm:p-7">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-foreground text-xl font-medium tracking-tight">{title}</h2>
          {subtitle ? <p className="text-muted text-sm leading-snug">{subtitle}</p> : null}
        </div>
        {action}
      </header>

      <div className="grid grid-cols-2 gap-x-6 gap-y-6 md:grid-cols-4">
        {big.map((b) => (
          <button
            key={b.key}
            className="group flex min-w-0 cursor-pointer flex-col items-start gap-2 rounded-2xl text-left outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-default"
            disabled={!b.value}
            type="button"
            onClick={() => onOpen(b.key)}
          >
            <span className="text-muted flex items-center gap-2 text-sm font-medium">
              <span aria-hidden className={`${b.dot} size-2 shrink-0 rounded-full`} />
              {b.label}
              {b.value ? <ChevronRight aria-hidden className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100" /> : null}
            </span>
            <BigNumber size={64} value={b.value} />
            <span className="text-muted min-h-5 text-sm tabular-nums">{b.foot}</span>
          </button>
        ))}
      </div>

      <div className="border-separator flex flex-col gap-3 border-t pt-5">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2">
            <span className="text-foreground text-sm font-medium">Чья причина отказа</span>
            {causes.map((c) => (
              <span key={c.key} className="flex items-center gap-1">
                <button
                  className="flex cursor-pointer items-center gap-2 rounded-md text-sm outline-none hover:underline focus-visible:underline disabled:cursor-default disabled:no-underline"
                  disabled={!c.value}
                  type="button"
                  onClick={() => onOpen(c.key)}
                >
                  <span aria-hidden className={`${c.dot} size-2.5 rounded-full`} />
                  <span className="text-muted">{c.label}</span>
                  <span className="text-foreground text-base font-semibold tabular-nums">{c.value}</span>
                </button>
                <InfoTip text={causeRuleText(rules, c.key)} />
              </span>
            ))}
          </div>
          {conclusion ? (
            <p className="text-foreground flex items-center gap-2 text-sm font-medium">
              <span aria-hidden className={`${CONCLUSION_DOT[conclusion.tone] ?? "bg-tone-external"} size-2 shrink-0 rounded-full`} />
              {conclusion.title}
            </p>
          ) : null}
        </div>
        {lost ? (
          <div aria-hidden className="flex h-2 w-full gap-[2px] overflow-hidden rounded-full">
            {causes.map((c) => (c.value ? <span key={c.key} className={`${c.dot} h-full`} style={{flexGrow: c.value, flexBasis: 0}} /> : null))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
