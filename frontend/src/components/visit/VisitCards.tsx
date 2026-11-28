import type {ReactNode} from "react";

import {BarsDescendingAlignLeft} from "@gravity-ui/icons";
import {Chip, ListBox, Select} from "@heroui/react";
import {useMemo, useState} from "react";

import type {ManagerDetail, ManagerRow} from "../../api/types";
import {fmtDate, fmtDuration} from "../../lib/format";
import {RowCard, RowCards, RowDetail, RowMetrics} from "../ResponsiveRows";
import {CauseChip, ManagerLink, OutcomeChip, TimeLink} from "../ui";

type Visit = ManagerDetail["visits"][number];

const sorts = [
  {id: "source", label: "По умолчанию", field: null, descending: false},
  {id: "no-asc", label: "Визиты по порядку", field: "no", descending: false},
  {id: "no-desc", label: "Последние по записи", field: "no", descending: true},
  {id: "score-desc", label: "Выше балл чек-листа", field: "score_pct", descending: true},
  {id: "score-asc", label: "Ниже балл чек-листа", field: "score_pct", descending: false},
  {id: "errors-desc", label: "Больше грубых ошибок", field: "red_errors", descending: true},
  {id: "errors-asc", label: "Меньше грубых ошибок", field: "red_errors", descending: false},
] as const;

export function VisitCards({label, visits, empty, inShift = false, locationOf, managers}: {
  label: string;
  visits: Visit[];
  empty: ReactNode;
  inShift?: boolean;
  locationOf?: (visit: Visit) => string;
  managers?: ManagerRow[];
}) {
  const [sort, setSort] = useState<(typeof sorts)[number]>(sorts[0]);
  const ordered = useMemo(() => {
    const {field, descending} = sort;
    if (!field) return visits;
    return [...visits].sort((a, b) => {
      const first = a[field], second = b[field];
      if (first == null || second == null) return Number(first == null) - Number(second == null);
      return descending ? second - first : first - second;
    });
  }, [sort, visits]);
  if (!ordered.length) return <div className="bg-surface rounded-2xl p-4">{empty}</div>;

  return (
    <div className="flex flex-col gap-3">
      {ordered.length > 1 && (
        <div className="flex justify-end">
          <Select
            aria-label="Сортировка визитов"
            className="w-56 max-w-full"
            selectedKey={sort.id}
            onSelectionChange={(key) => {
              const selected = sorts.find((option) => option.id === key);
              if (selected) setSort(selected);
            }}
          >
            <Select.Trigger className="min-h-11 items-center gap-1.5 ps-2.5 pe-7">
              <BarsDescendingAlignLeft aria-hidden className="text-muted size-4 shrink-0" />
              <Select.Value className="min-w-0 truncate text-[13px] leading-4" />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {sorts.filter((option) => inShift || option.field !== "no").map((option) => (
                  <ListBox.Item id={option.id} key={option.id} textValue={option.label}>
                    {option.label}
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
        </div>
      )}
      <RowCards label={label}>
        {ordered.map((visit) => {
          const client = visit.client_name || visit.client_short;
          const meta = inShift ? client : [locationOf?.(visit), visit.date && fmtDate(visit.date)].filter(Boolean).join(" · ");
          const showManager = managers != null && managers.length > 1 && visit.manager;
          return (
            <RowCard key={visit.id} meta={meta || undefined} title={`Визит ${visit.no}`} to={`/visits/${visit.id}`}>
              <div className="flex flex-wrap items-center gap-1.5">
                <OutcomeChip outcome={visit.outcome} />
                {visit.insufficient_data && <Chip size="sm" variant="soft">недостаточно данных</Chip>}
              </div>
              {visit.headline && <p className="text-foreground text-sm leading-snug text-pretty [overflow-wrap:anywhere]">{visit.headline}</p>}
              {(visit.reason_title || visit.cause) && (
                <RowDetail label="Причина отказа">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {visit.reason_title && <span className="min-w-0">{visit.reason_title}</span>}
                    {visit.cause && <CauseChip cause={visit.cause} />}
                  </div>
                </RowDetail>
              )}
              <RowMetrics items={[
                {label: "Чек-лист", value: visit.score_pct == null ? "—" : `${visit.score_pct}%`},
                {label: "Грубых ошибок", value: visit.red_errors, className: visit.red_errors > 0 ? "text-danger" : undefined},
              ]} />
              {inShift && (
                <div className="-my-2 flex flex-wrap items-center gap-x-2 text-xs">
                  {visit.start_sec != null && <TimeLink className="min-h-11" sec={visit.start_sec} visitId={visit.id} />}
                  {visit.duration_sec != null && <span className="text-muted">{fmtDuration(visit.duration_sec)}</span>}
                  <span className="text-muted ml-auto py-2.5">{visit.contact_left ? "Контакт оставлен" : "Без контакта"}</span>
                </div>
              )}
              {showManager && (
                <ManagerLink
                  avatar={false}
                  className="-my-2 min-h-11 self-start text-xs [&>span]:min-w-0 [&>span]:whitespace-normal [&>span]:[overflow-wrap:anywhere]"
                  id={visit.manager_id ?? managers.find((manager) => manager.name === visit.manager)?.id}
                  name={visit.manager}
                />
              )}
            </RowCard>
          );
        })}
      </RowCards>
    </div>
  );
}
