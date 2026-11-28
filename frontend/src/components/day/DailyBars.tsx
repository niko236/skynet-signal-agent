import {BarChart, ChartTooltip} from "@heroui-pro/react";
import {useMemo} from "react";

import type {DayRow} from "../../api/types";
import {TONE_FILL, plural} from "../../lib/format";
import {dayMonth, isoOf, parseIso} from "../../lib/period";

const SERIES = [
  {key: "applications", label: "Заявки", fill: TONE_FILL.application},
  {key: "thinking", label: "Ушли подумать", fill: TONE_FILL.thinking},
  {key: "not_fit", label: "Не подошли условия", fill: TONE_FILL.external},
] as const;

/** Столбцы по дням недели или месяца из `daily`; дни без выездов — пустые. Нажатие открывает день. */
export function DailyBars({rows, from, to, onDay}: {rows: DayRow[]; from: string; to: string; onDay: (iso: string) => void}) {
  const data = useMemo(() => {
    const byDate = new Map(rows.map((r) => [r.date, r]));
    const out: {date: string; label: string; applications: number; thinking: number; not_fit: number; visits: number; shifts: number}[] = [];
    for (let d = parseIso(from); isoOf(d) <= to; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12)) {
      const iso = isoOf(d);
      const r = byDate.get(iso);
      out.push({
        date: iso,
        label: String(d.getDate()),
        applications: r?.applications ?? 0,
        thinking: r?.thinking ?? 0,
        not_fit: r?.not_fit ?? 0,
        visits: r?.visits ?? 0,
        shifts: r?.shifts ?? 0,
      });
    }
    return out;
  }, [rows, from, to]);

  return (
    <div className="bg-surface flex min-w-0 flex-col gap-3 rounded-3xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-foreground text-base font-medium">Визиты по дням</h3>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {SERIES.map((s) => (
            <span key={s.key} className="text-muted flex items-center gap-1.5">
              <span className="size-2 rounded-full" style={{background: s.fill}} />
              {s.label}
            </span>
          ))}
        </div>
      </div>
      <BarChart data={data} height={200}>
        <BarChart.Grid vertical={false} />
        <BarChart.XAxis dataKey="label" interval={0} tickMargin={8} />
        <BarChart.YAxis allowDecimals={false} width={28} />
        {SERIES.map((s, i) => (
          <BarChart.Bar
            key={s.key}
            isAnimationActive={false}
            className="cursor-pointer"
            dataKey={s.key}
            fill={s.fill}
            barSize={28}
            name={s.label}
            radius={i === SERIES.length - 1 ? [5, 5, 0, 0] : [0, 0, 0, 0]}
            stackId="a"
            onClick={(d: {payload?: {date?: string; visits?: number}}) => d?.payload?.date && d.payload.visits && onDay(d.payload.date)}
          />
        ))}
        <BarChart.Tooltip content={<DayTooltip />} cursor={{fill: "color-mix(in oklab, var(--foreground) 5%, transparent)"}} />
      </BarChart>
    </div>
  );
}

function DayTooltip(props: {active?: boolean; payload?: {payload: Record<string, number | string>}[]}) {
  const row = props.active ? props.payload?.[0]?.payload : null;
  if (!row) return null;
  const visits = Number(row.visits ?? 0);
  return (
    <ChartTooltip>
      <ChartTooltip.Header>
        {dayMonth(String(row.date))} · {visits ? `${visits} ${plural(visits, ["визит", "визита", "визитов"])}` : "выездов нет"}
      </ChartTooltip.Header>
      {SERIES.map((s) =>
        Number(row[s.key]) ? (
          <ChartTooltip.Item key={s.key}>
            <ChartTooltip.Indicator color={s.fill} />
            <ChartTooltip.Label>{s.label}</ChartTooltip.Label>
            <ChartTooltip.Value>{row[s.key]}</ChartTooltip.Value>
          </ChartTooltip.Item>
        ) : null,
      )}
    </ChartTooltip>
  );
}
