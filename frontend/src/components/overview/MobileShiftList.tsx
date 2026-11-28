import {BarsDescendingAlignLeft, ChevronRight} from "@gravity-ui/icons";
import {Checkbox, Chip, ListBox, Select} from "@heroui/react";
import {DrilldownLink} from "../../lib/drilldown";

import {refs} from "../../api/client";
import type {OverviewShift} from "../../api/types";
import {TONE_BG, WORDS, fmtDate} from "../../lib/format";
import {ManagerLink, SplitBar, type SplitCounts} from "../ui";

const sortOptions = [
  {key: "date:desc", column: "date", order: "desc", label: "Сначала новые"},
  {key: "date:asc", column: "date", order: "asc", label: "Сначала старые"},
  {key: "visits:desc", column: "visits", order: "desc", label: "Больше визитов"},
  {key: "visits:asc", column: "visits", order: "asc", label: "Меньше визитов"},
  {key: "conversion_pct:desc", column: "conversion_pct", order: "desc", label: "Выше конверсия"},
  {key: "conversion_pct:asc", column: "conversion_pct", order: "asc", label: "Ниже конверсия"},
  {key: "lost_seller:desc", column: "lost_seller", order: "desc", label: "Больше потерь продавца"},
  {key: "lost_seller:asc", column: "lost_seller", order: "asc", label: "Меньше потерь продавца"},
] as const;

export function MobileShiftSort({column, order, onSort}: {
  column: string;
  order: "asc" | "desc";
  onSort: (column: string, order: "asc" | "desc") => void;
}) {
  const selected = sortOptions.find((option) => option.column === column && option.order === order) ?? sortOptions[0];
  return (
    <Select
      aria-label="Сортировка выездов"
      className="w-[8.25rem] max-w-full min-[375px]:w-40 lg:hidden"
      selectedKey={selected.key}
      onSelectionChange={(key) => {
        const option = sortOptions.find((item) => item.key === key);
        if (option) onSort(option.column, option.order);
      }}
    >
      <Select.Trigger className="min-h-11 items-center gap-1.5 ps-2.5 pe-7">
        <BarsDescendingAlignLeft aria-hidden className="text-muted hidden size-4 shrink-0 min-[375px]:block" />
        <Select.Value className="min-w-0 truncate text-[13px] leading-4" />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover className="min-w-52">
        <ListBox>
          {sortOptions.map((option) => (
            <ListBox.Item key={option.key} id={option.key} textValue={option.label}>
              {option.label}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}

export function ShiftStatusChip({status, visits, recordings}: Pick<OverviewShift, "status" | "visits" | "recordings">) {
  if (status === "error") return <Chip className="whitespace-nowrap" color="danger" size="sm" variant="soft">ошибка обработки</Chip>;
  if (status !== "done" && status !== "empty" && (recordings ?? 1) > 0) return <Chip className="whitespace-nowrap" color="accent" size="sm" variant="soft">идёт разбор</Chip>;
  if (recordings === 0 || status === "empty") return <Chip size="sm" variant="soft">нет записей</Chip>;
  if (!visits) return <Chip size="sm" variant="soft">визитов не найдено</Chip>;
  return null;
}

type ShiftOutcome = Pick<OverviewShift, "visits" | "applications" | "lost_seller" | "lost_external">;

export function shiftOutcomeCounts(shift: ShiftOutcome): SplitCounts {
  return {
    applications: shift.applications,
    seller: shift.lost_seller,
    external: shift.lost_external,
    unknown: Math.max(0, shift.visits - shift.applications - shift.lost_seller - shift.lost_external),
  };
}

export function ShiftNumbers({shift, className = "mt-2.5"}: {shift: ShiftOutcome & Pick<OverviewShift, "conversion_pct">; className?: string}) {
  const counts = shiftOutcomeCounts(shift);
  const metrics = [
    {label: "Визиты", value: shift.visits},
    {label: "Заявки", value: counts.applications},
    {label: "Конверсия", value: `${shift.conversion_pct}%`},
  ];
  const losses = [
    {label: WORDS.bySeller, count: counts.seller, tone: TONE_BG.seller},
    {label: "по внешним причинам", count: counts.external, tone: TONE_BG.external},
    {label: "без указанной причины", count: counts.unknown, tone: TONE_BG.unknown},
  ].filter((loss) => loss.count > 0);

  return (
    <div className={`flex flex-col gap-2.5 ${className}`}>
      <dl className="grid grid-cols-3 gap-2">
        {metrics.map(({label, value}) => (
          <div key={label} className="flex min-w-0 flex-col gap-1">
            <dt className="text-muted text-xs leading-4">{label}</dt>
            <dd className="text-foreground text-[23px] font-semibold leading-none tracking-tight tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <SplitBar counts={counts} height={6} />
      {losses.length ? (
        <ul aria-label="Отказы" className="text-muted flex flex-wrap gap-x-3 gap-y-1 text-xs leading-4" role="list">
          {losses.map(({label, count, tone}) => (
            <li key={label} className="flex items-baseline gap-1.5">
              <span aria-hidden className={`${tone} size-1.5 shrink-0 self-center rounded-full`} />
              <span><strong className="text-foreground font-semibold tabular-nums">{count}</strong> {label}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ShiftCard({shift, selected, onToggle}: {shift: OverviewShift; selected: boolean; onToggle: () => void}) {
  const managers = refs(shift.managers);
  const detail = shift.error || shift.top_reason;
  const date = fmtDate(shift.date);
  return (
    <li className={`bg-surface min-w-0 rounded-2xl p-4 ${selected ? "ring-accent/65 ring-1 ring-inset" : ""}`}>
      <DrilldownLink
        aria-label={shift.location}
        className="text-foreground flex min-h-11 min-w-0 items-center justify-between gap-2 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        to={`/shifts/${shift.id}`}
      >
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="text-[17px] font-semibold leading-snug tracking-tight text-pretty [overflow-wrap:anywhere]">{shift.location}</h3>
          <div className="text-muted flex flex-wrap items-center gap-x-1.5 text-xs leading-4">
            <time className="tabular-nums" dateTime={shift.date}>{date}</time>
            {shift.district && (
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span aria-hidden>· </span>{shift.district}
              </span>
            )}
          </div>
        </div>
        <ChevronRight aria-hidden className="text-muted size-4 shrink-0" />
      </DrilldownLink>
      <div className="mt-0.5 flex min-w-0 items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap gap-x-3 text-xs">
          {managers.map((manager, i) => (
            <ManagerLink
              avatar={false}
              className="min-h-11 min-w-0 max-w-full rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&>span]:min-w-0 [&>span]:whitespace-normal [&>span]:[overflow-wrap:anywhere]"
              id={manager.id}
              key={`${manager.id ?? manager.name}-${i}`}
              name={manager.name}
            />
          ))}
        </div>
        <Checkbox
          aria-label={`Выбрать для сравнения ${shift.location} за ${date}`}
          className="-mr-1 min-h-11 shrink-0 justify-center px-1"
          isSelected={selected}
          variant="secondary"
          onChange={onToggle}
        >
          <Checkbox.Content className="gap-2">
            <Checkbox.Control>
              <Checkbox.Indicator />
            </Checkbox.Control>
            <span className={`text-xs ${selected ? "text-foreground" : "text-muted"}`}>Сравнить</span>
          </Checkbox.Content>
        </Checkbox>
      </div>
      {!(shift.status === "error" && shift.error) && (
        <div className="mt-2 flex empty:hidden">
          <ShiftStatusChip recordings={shift.recordings} status={shift.status} visits={shift.visits} />
        </div>
      )}
      {shift.visits > 0 && <ShiftNumbers shift={shift} />}
      {detail && (
        <div className="bg-default/60 mt-3 rounded-xl px-3 py-2">
          <p className={`text-xs font-medium leading-4 ${shift.error ? "text-danger" : "text-muted"}`}>
            {shift.error ? "Ошибка обработки" : "Частая причина отказа"}
          </p>
          <p className="text-foreground mt-0.5 text-[13px] leading-[1.4] text-pretty [overflow-wrap:anywhere]">{detail}</p>
        </div>
      )}
    </li>
  );
}

export function MobileShiftList({shifts, selected, onToggle}: {
  shifts: OverviewShift[];
  selected: number[];
  onToggle: (id: number) => void;
}) {
  return (
    <div className="@container">
      <ul aria-label="Выезды" className="grid grid-cols-1 gap-3 @min-[38rem]:grid-cols-2" role="list">
        {shifts.map((shift) => (
          <ShiftCard key={shift.id} shift={shift} selected={selected.includes(shift.id)} onToggle={() => onToggle(shift.id)} />
        ))}
      </ul>
    </div>
  );
}
