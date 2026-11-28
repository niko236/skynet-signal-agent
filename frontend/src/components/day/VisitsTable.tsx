import type {DataGridColumn, DataGridSortDescriptor} from "@heroui-pro/react";

import {Chip, ListBox, Select} from "@heroui/react";
import {DataGrid} from "@heroui-pro/react";
import {useMemo, useState} from "react";

import type {Outcome, VisitListItem} from "../../api/types";
import {api} from "../../api/client";
import {DrilldownLink, useDrilldown} from "../../lib/drilldown";
import {fmtDate, fmtTime, OUTCOME} from "../../lib/format";
import {useApi} from "../../lib/useApi";
import {CauseChip, EmptyBlock, OutcomeChip} from "../ui";

const PAGE = 20;
const ALL = "all";

/**
 * Разговоры за период: каждая строка — один визит (DASHBOARD, низ). Сортировка по дате и времени, по СНТ;
 * отбор по СНТ и итогу. Числа — как их отдал сервер, интерфейс ничего не пересчитывает.
 */
export function VisitsTable({from, to, managerId, place: placeFilter}: {from: string; to: string; managerId?: number; place?: string}) {
  const open = useDrilldown();
  const res = useApi(() => api.visits({from, to, manager_id: managerId, q: placeFilter, limit: 200}), [from, to, managerId ?? "all", placeFilter ?? ""]);
  const [place, setPlace] = useState<string>(ALL);
  const [outcome, setOutcome] = useState<string>(ALL);
  const [sort, setSort] = useState<DataGridSortDescriptor>({column: "date", direction: "descending"});
  const [page, setPage] = useState(1);

  const all = res.data?.visits ?? [];
  const places = useMemo(() => [...new Set(all.map((v) => v.location))].sort(), [all]);
  const rows = useMemo(() => {
    const list = all.filter((v) => (place === ALL || v.location === place) && (outcome === ALL || v.outcome === outcome));
    const dir = sort.direction === "ascending" ? 1 : -1;
    const byTime = (a: VisitListItem, b: VisitListItem) => a.date.localeCompare(b.date) || a.shift_id - b.shift_id || (a.start_sec ?? a.no) - (b.start_sec ?? b.no);
    const cmp: Record<string, (a: VisitListItem, b: VisitListItem) => number> = {
      date: byTime,
      location: (a, b) => a.location.localeCompare(b.location, "ru") || byTime(a, b),
      score: (a, b) => (a.score_pct ?? -1) - (b.score_pct ?? -1),
      errors: (a, b) => a.red_errors - b.red_errors,
    };
    return [...list].sort((a, b) => dir * (cmp[String(sort.column)] ?? byTime)(a, b));
  }, [all, place, outcome, sort]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const shown = rows.slice((Math.min(page, pages) - 1) * PAGE, Math.min(page, pages) * PAGE);

  const columns = useMemo<DataGridColumn<VisitListItem>[]>(
    () => [
      {
        id: "date",
        header: "Дата · время",
        allowsSorting: true,
        minWidth: 130,
        cell: (v) => (
          <span className="flex flex-col text-sm tabular-nums">
            <span className="whitespace-nowrap">{fmtDate(v.date)}</span>
            <span className="text-muted text-xs">визит {v.no}{v.start_sec != null ? ` · ${fmtTime(v.start_sec)} записи` : ""}</span>
          </span>
        ),
      },
      {
        id: "location",
        header: "СНТ",
        allowsSorting: true,
        isRowHeader: true,
        minWidth: 150,
        cell: (v) => (
          <DrilldownLink className="text-accent text-sm font-medium hover:underline" to={`/shifts/${v.shift_id}`} onClick={(e) => e.stopPropagation()}>
            {v.location}
          </DrilldownLink>
        ),
      },
      {id: "manager", header: "Менеджер", minWidth: 130, cell: (v) => <span className="text-sm">{v.manager?.name ?? "—"}</span>},
      {
        id: "client",
        header: "Посетитель",
        minWidth: 150,
        cell: (v) => <span className="text-muted line-clamp-2 text-sm">{v.client_short ?? "—"}</span>,
      },
      {
        id: "outcome",
        header: "Итог",
        minWidth: 140,
        cell: (v) => (
          <span className="flex flex-col items-start gap-1">
            <OutcomeChip outcome={v.outcome} />
            {v.outcome === "thinking" && v.contact_left ? <span className="text-muted text-xs">оставил контакт</span> : null}
          </span>
        ),
      },
      {
        id: "reason",
        header: "Причина отказа",
        minWidth: 200,
        cell: (v) =>
          v.outcome === "application" ? (
            <span className="text-muted">—</span>
          ) : (
            <span className="flex flex-col items-start gap-1">
              <span className="text-sm">{v.reason_title ?? "не определена"}</span>
              <CauseChip short cause={v.cause} />
            </span>
          ),
      },
      {
        id: "errors",
        header: "Грубых ошибок",
        allowsSorting: true,
        align: "end",
        minWidth: 110,
        cell: (v) => <span className={`font-medium tabular-nums ${v.red_errors ? "text-danger" : "text-muted"}`}>{v.red_errors}</span>,
      },
      {
        id: "score",
        header: "Чек-лист",
        allowsSorting: true,
        align: "end",
        minWidth: 90,
        cell: (v) =>
          v.score_pct == null ? (
            <span className="text-muted">—</span>
          ) : (
            <span className="font-medium tabular-nums">
              {v.score_pct}
              <span className="text-muted text-xs">%</span>
            </span>
          ),
      },
    ],
    [],
  );

  return (
    <section aria-labelledby="dashboard-visits-heading" className="flex flex-col gap-3" id="dashboard-visits">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-foreground text-lg font-medium tracking-tight" id="dashboard-visits-heading">
            Разговоры
          </h2>
          <Chip size="sm" variant="soft">
            {rows.length}
          </Chip>
        </div>
        <div className="flex flex-wrap gap-2">
          <Select aria-label="СНТ" className="w-52" selectedKey={place} onSelectionChange={(k) => (setPlace(String(k)), setPage(1))}>
            <Select.Trigger>
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                <ListBox.Item id={ALL} textValue="Все СНТ">
                  Все СНТ
                </ListBox.Item>
                {places.map((p) => (
                  <ListBox.Item key={p} id={p} textValue={p}>
                    {p}
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
          <Select aria-label="Итог" className="w-48" selectedKey={outcome} onSelectionChange={(k) => (setOutcome(String(k)), setPage(1))}>
            <Select.Trigger>
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                <ListBox.Item id={ALL} textValue="Все итоги">
                  Все итоги
                </ListBox.Item>
                {(Object.keys(OUTCOME) as Outcome[]).map((o) => (
                  <ListBox.Item key={o} id={o} textValue={OUTCOME[o].title}>
                    {OUTCOME[o].title}
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
        </div>
      </div>
      <div aria-busy={res.loading} className={`transition-opacity ${res.loading ? "opacity-60" : ""}`}>
        {shown.length ? (
          <DataGrid
            aria-label="Разговоры за период"
            columns={columns}
            contentClassName="min-w-[1080px]"
            data={shown}
            getRowId={(v) => v.id}
            sortDescriptor={sort}
            onRowAction={(id) => open(`/visits/${id}`)}
            onSortChange={(d) => (setSort(d), setPage(1))}
          />
        ) : (
          <div className="bg-surface rounded-2xl p-4">
            <EmptyBlock title={res.loading ? "Загружаем разговоры…" : "Разговоров нет"} />
          </div>
        )}
      </div>
      {pages > 1 ? (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="text-muted tabular-nums">
            {(Math.min(page, pages) - 1) * PAGE + 1}–{Math.min(Math.min(page, pages) * PAGE, rows.length)} из {rows.length}
          </span>
          <span className="flex gap-1">
            {Array.from({length: pages}, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                className={`min-w-8 rounded-lg px-2 py-1 tabular-nums ${n === page ? "bg-default text-foreground font-medium" : "text-muted hover:bg-default"}`}
                type="button"
                onClick={() => setPage(n)}
              >
                {n}
              </button>
            ))}
          </span>
        </div>
      ) : null}
    </section>
  );
}
