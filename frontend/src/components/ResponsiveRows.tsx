import type {ReactNode} from "react";

import {ChevronRight} from "@gravity-ui/icons";
import {DrilldownLink} from "../lib/drilldown";

export function ResponsiveRows({desktop, children}: {desktop: ReactNode; children: ReactNode}) {
  return (
    <div className="@container/rows min-w-0">
      <div className="min-w-0 @min-[60rem]/rows:hidden">{children}</div>
      <div className="hidden min-w-0 @min-[60rem]/rows:block">{desktop}</div>
    </div>
  );
}

export function RowCards({label, children}: {label: string; children: ReactNode}) {
  return (
    <ul aria-label={label} className="grid min-w-0 gap-3 @min-[38rem]/rows:grid-cols-2" role="list">
      {children}
    </ul>
  );
}

export function RowCard({title, meta, to, children}: {title: ReactNode; meta?: ReactNode; to?: string; children?: ReactNode}) {
  const heading = (
    <div className="flex min-w-0 flex-col gap-1 [overflow-wrap:anywhere]">
      <h3 className="text-foreground text-[17px] font-semibold leading-snug tracking-tight text-pretty">{title}</h3>
      {meta != null && <div className="text-muted text-xs leading-4">{meta}</div>}
    </div>
  );
  return (
    <li className="bg-surface flex min-w-0 flex-col gap-3 rounded-2xl p-4">
      {to ? (
        <DrilldownLink className="flex min-h-11 items-center justify-between gap-2 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" to={to}>
          {heading}
          <ChevronRight aria-hidden className="text-muted size-4 shrink-0" />
        </DrilldownLink>
      ) : heading}
      {children}
    </li>
  );
}

export function RowMetrics({items}: {items: {label: string; value: ReactNode; className?: string}[]}) {
  return (
    <dl className={`grid gap-x-3 gap-y-2.5 ${items.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
      {items.map(({label, value, className}) => (
        <div key={label} className="flex min-w-0 flex-col gap-1">
          <dt className="text-muted text-xs leading-4 [overflow-wrap:anywhere]">{label}</dt>
          <dd className={`text-[20px] font-semibold leading-tight tracking-tight tabular-nums ${className ?? "text-foreground"}`}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RowDetail({label, children}: {label: string; children: ReactNode}) {
  return (
    <div className="bg-default/60 flex min-w-0 flex-col gap-0.5 rounded-xl px-3 py-2">
      <p className="text-muted text-xs font-medium leading-4">{label}</p>
      <div className="text-foreground text-sm leading-snug text-pretty [overflow-wrap:anywhere]">{children}</div>
    </div>
  );
}
