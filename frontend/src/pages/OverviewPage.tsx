import type {DataGridColumn} from "@heroui-pro/react";

import {ArrowDownToSquare, ArrowRightArrowLeft, Calendar, ChevronLeft, ChevronRight, FileArrowUp, FileText, Xmark} from "@gravity-ui/icons";
import {Button, Card, Chip, ListBox, Pagination, Select} from "@heroui/react";
import {ActionBar, DataGrid, Segment} from "@heroui-pro/react";
import {buttonVariants} from "@heroui/styles";
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {useLocation, useNavigate, useSearchParams} from "react-router-dom";

import type {DayRow, OverviewQuery, OverviewShift, PeriodManager, VisitListQuery} from "../api/types";
import {api, refs, withBase} from "../api/client";
import {DailyBars} from "../components/day/DailyBars";
import {DatePickerButton} from "../components/day/DatePickerButton";
import {DayHero} from "../components/day/DayHero";
import {ReasonsWheel} from "../components/day/ReasonsWheel";
import {VisitsTable} from "../components/day/VisitsTable";
import {type ResultPart} from "../components/day/DayResult";
import {KpiTiles} from "../components/day/KpiTiles";
import {ManagerStrip} from "../components/day/ManagerStrip";
import {SignalLists} from "../components/day/SignalLists";
import {MobileShiftList, MobileShiftSort, ShiftStatusChip, shiftOutcomeCounts} from "../components/overview/MobileShiftList";
import {DropHint, UploadRecordings, useFileDropOpen} from "../components/UploadRecordings";
import {VisitsSheet} from "../components/VisitsSheet";
import {EmptyBlock, ErrorState, LoadingState, ManagerLink, MiniSplit, PageContainer, PageHeader} from "../components/ui";
import {WORDS, fmtDate, plural} from "../lib/format";
import {useDrilldown} from "../lib/drilldown";
import {resolveKpis} from "../lib/kpis";
import {
  EMPTY_TITLE,
  MANAGERS_TITLE,
  PERIOD_KINDS,
  type PeriodKind,
  RESULT_TITLE,
  inPeriod,
  isIsoDate,
  periodLabel,
  periodRange,
  periodShort,
  shiftPeriod,
  todayLocal,
} from "../lib/period";
import {useApi} from "../lib/useApi";

const PAGE = 20;

const SORT_KEYS: Record<string, OverviewQuery["sort"]> = {date: "date", visits: "visits", conversion_pct: "conversion", lost_seller: "lost_seller"};

type VisitsSheetState = {q: VisitListQuery; title: string; hint?: string; link?: {to: string; label: string}};

/** Даты с выездами: `days` сервера (CONTRACT 15.1), у старого сервера — даты из списка выездов. */
function useDays(managerId: number | undefined, place: string | undefined) {
  const res = useApi(() => api.overview({manager_id: managerId, q: place, limit: 500}), [managerId ?? "all", place ?? ""]);
  const days = useMemo(() => {
    if (!res.data) return null;
    if (res.data.days) return res.data.days;
    return [...new Set(res.data.shifts.map((s) => s.date))].sort();
  }, [res.data]);
  return {days, allDaily: res.data?.daily ?? null, error: res.error};
}

export function OverviewPage() {
  const navigate = useNavigate();
  const openDetail = useDrilldown();
  const location = useLocation();
  const {hash} = location;
  const [params, setParams] = useSearchParams();
  const [upload, setUpload] = useState<{files?: File[]} | null>(null);
  // Для сравнения важен порядок выбора выездов.
  const [picked, setPicked] = useState<number[]>([]);
  const shiftsSection = useRef<HTMLElement>(null);
  const dragging = useFileDropOpen(useCallback((files: File[]) => setUpload({files}), []));

  // Период и отбор живут в адресе: ?p=day|week|month&d=ГГГГ-ММ-ДД&manager=…
  const kindParam = params.get("p");
  const kind: PeriodKind = kindParam === "week" || kindParam === "month" ? kindParam : "day";
  const manager = params.get("manager") ?? "all";
  const managerId = manager !== "all" ? Number(manager) : undefined;
  const place = params.get("snt") || undefined;
  const allShifts = useApi(() => api.overview({limit: 500}), []);
  const allPlaces = useMemo(() => [...new Set((allShifts.data?.shifts ?? []).map((x) => x.location))].sort((a, b) => a.localeCompare(b, "ru")), [allShifts.data]);
  const sortCol = params.get("sort") ?? "date";
  const order = (params.get("order") as "asc" | "desc") ?? "desc";
  const page = Math.max(1, Number(params.get("page") ?? 1));
  const today = todayLocal();

  const {days, allDaily, error: daysError} = useDays(managerId, place);
  const dParam = params.get("d");
  const lastDayOf = (list: string[] | null | undefined) => (list?.length ? list[list.length - 1] : null);
  const lastDay = lastDayOf(days);
  // По умолчанию — сегодня, если в этот день были выезды, иначе последний день с выездами.
  const date = isIsoDate(dParam) ? dParam : days ? (days.includes(today) || !lastDay ? today : lastDay) : null;
  const range = date ? periodRange(kind, date) : null;

  const set = (patch: Record<string, string | null>, resetPage = true) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v === null || v === "" ? next.delete(k) : next.set(k, v));
    if (resetPage) next.delete("page");
    setParams(next, {replace: true});
  };
  const goTo = (k: PeriodKind, d: string) => {
    setPicked([]);
    set({p: k === "day" ? "day" : k, d});
  };

  const query: OverviewQuery | null = range
    ? {manager_id: managerId, q: place, from: range.from, to: range.to, sort: SORT_KEYS[sortCol] ?? "date", order, limit: PAGE, offset: (page - 1) * PAGE}
    : null;
  const key = JSON.stringify(query);
  const {data, error, loading, reload} = useApi(() => (query ? api.overview(query) : new Promise<never>(() => {})), [key]);
  const hasShiftsSection = Boolean(data);
  useEffect(() => {
    if (hasShiftsSection && hash === "#dashboard-shifts") shiftsSection.current?.scrollIntoView();
  }, [hasShiftsSection, hash]);
  const managers = useApi(() => api.managers());
  const reg = useApi(() => api.regulation());
  const signals = useApi(
    () => (range ? api.signals({from: range.from, to: range.to, manager_id: managerId, q: place}) : new Promise<never>(() => {})),
    [range?.from, range?.to, managerId ?? "all", place ?? ""],
  );
  // При возврате к записи дашборда в истории восстанавливается тот же список визитов.
  const sheet = (location.state as {visitsSheet?: VisitsSheetState | null} | null)?.visitsSheet ?? null;
  const setSheet = (visitsSheet: VisitsSheetState | null) => {
    navigate({pathname: location.pathname, search: location.search, hash}, {replace: true, state: {visitsSheet}});
  };

  const columns = useMemo<DataGridColumn<OverviewShift>[]>(
    () => [
      {
        id: "date",
        header: "Дата",
        allowsSorting: true,
        minWidth: 116,
        cell: (s) => <span className="whitespace-nowrap text-sm tabular-nums">{fmtDate(s.date)}</span>,
      },
      {
        id: "location",
        header: "СНТ и район",
        isRowHeader: true,
        minWidth: 200,
        cell: (s) => (
          <div className="flex min-w-0 flex-col items-start gap-1">
            <span className="text-foreground text-sm font-medium">{s.location}</span>
            <span className="text-muted text-xs">{s.district || "район не указан"}</span>
            <ShiftStatusChip recordings={s.recordings} status={s.status} visits={s.visits} />
          </div>
        ),
      },
      {
        id: "managers",
        header: "Менеджеры",
        minWidth: 160,
        cell: (s) => (
          <span className="flex flex-col items-start gap-1 text-sm">
            {refs(s.managers).map((m, i) => (
              <ManagerLink key={`${m.id}-${i}`} id={m.id} name={m.name} />
            ))}
          </span>
        ),
      },
      {id: "visits", header: "Визитов", allowsSorting: true, align: "end", minWidth: 88, cell: (s) => <Num show={s.visits > 0} v={s.visits} />},
      {
        id: "lost_seller",
        header: "Исход",
        allowsSorting: true,
        minWidth: 150,
        cell: (s) => (s.visits ? <MiniSplit counts={shiftOutcomeCounts(s)} /> : <span className="text-muted">—</span>),
      },
      {
        id: "conversion_pct",
        header: "Конверсия",
        allowsSorting: true,
        align: "end",
        minWidth: 104,
        cell: (s) =>
          s.visits ? (
            <span className={`font-medium tabular-nums ${s.conversion_pct ? "text-foreground" : "text-muted"}`}>
              {s.conversion_pct}
              <span className="text-muted text-xs">%</span>
            </span>
          ) : (
            <span className="text-muted">—</span>
          ),
      },
      {
        id: "top_reason",
        header: "Частая причина отказа",
        minWidth: 170,
        cell: (s) =>
          s.error ? <span className="text-danger line-clamp-2 text-xs">{s.error}</span> : s.top_reason ? <span className="text-sm">{s.top_reason}</span> : <span className="text-muted">—</span>,
      },
    ],
    [],
  );

  const total = data?.total_shifts ?? data?.shifts.length ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const sortShifts = (column: string, direction: "asc" | "desc") => set({sort: column, order: direction});
  const toggleShift = (id: number) => {
    setPicked((current) => (current.includes(id) ? current.filter((pickedId) => pickedId !== id) : [...current, id].slice(-2)));
  };
  const t = data?.totals;
  const unknown = t ? (t.lost_unknown ?? Math.max(0, t.visits - t.applications - t.lost_seller - t.lost_external)) : 0;
  // Ушли подумать / не подошли условия — с сервера (15.1); у старого сервера — сложением по выездам периода.
  const sumShifts = (k: "thinking" | "not_fit") => (data && data.shifts.every((s) => s[k] != null) ? data.shifts.reduce((a, s) => a + (s[k] ?? 0), 0) : null);
  const thinking = t?.thinking ?? sumShifts("thinking");
  const notFit = t?.not_fit ?? sumShifts("not_fit");

  const board =
    data && t
      ? resolveKpis(
          data,
          {
            visits: t.visits,
            applications: t.applications,
            seller: t.lost_seller,
            external: t.lost_external,
            unknown,
            checklistPct: t.checklist_pct ?? null,
            redErrors: signals.data ? signals.data.errors.filter((e) => e.severity === "red").reduce((a, e) => a + e.count, 0) : null,
            questions: signals.data ? signals.data.questions.reduce((a, q) => a + q.count, 0) : null,
            unanswered: signals.data ? signals.data.questions.reduce((a, q) => a + q.unanswered, 0) : null,
          },
          {defs: reg.data?.regulation.kpis, rules: reg.data?.regulation.conclusion_rules},
        )
      : null;
  const scope: VisitListQuery = {from: range?.from, to: range?.to, shift_manager_id: managerId, q: place};
  const openPart = (part: ResultPart) => {
    const map: Record<ResultPart, {q: VisitListQuery; title: string; hint?: string}> = {
      visits: {q: {}, title: "Все визиты"},
      applications: {q: {outcome: "application"}, title: "Визиты с заявкой"},
      thinking: {q: {outcome: "thinking"}, title: "Ушли подумать"},
      not_fit: {q: {outcome: "not_fit"}, title: "Не подошли условия"},
      seller: {q: {cause: "seller"}, title: WORDS.lossTitle, hint: "ответ был в прайсе, но не прозвучал"},
      external: {q: {cause: "external"}, title: "Отказы из-за внешних условий", hint: "нет покрытия, конкурент дешевле"},
      unknown: {q: {cause: "unknown"}, title: "Причина отказа не определена"},
      refusal: {q: {outcome: "refusal"}, title: "Отказы"},
    };
    const m = map[part];
    setSheet({q: {...scope, ...m.q}, title: `${m.title} · ${date ? periodShort(kind, date) : ""}`, hint: m.hint});
  };
  const openManager = (m: PeriodManager) =>
    setSheet({
      q: {from: range?.from, to: range?.to, manager_id: m.id},
      title: `${m.name} · ${date ? periodShort(kind, date) : ""}`,
      link: {to: `/managers/${m.id}`, label: "Карточка менеджера"},
    });

  const exportFilters = new URLSearchParams();
  if (range) {
    exportFilters.set("from", range.from);
    exportFilters.set("to", range.to);
  }
  if (managerId != null) exportFilters.set("manager_id", String(managerId));
  if (place) exportFilters.set("q", place);

  const places = data ? [...new Set(data.shifts.map((s) => s.location))] : [];
  const subtitle = t
    ? [
        `${t.shifts} ${plural(t.shifts, ["выезд", "выезда", "выездов"])}`,
        places.length ? (places.length > 3 ? `${places.slice(0, 3).join(", ")} и ещё ${places.length - 3}` : places.join(", ")) : null,
        t.audio_sec ? `${hoursText(t.audio_sec)} разговоров` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : null;
  const empty = !!data && !!t && !t.visits && !data.shifts.length;
  const lastWithShifts = lastDayOf(data?.days) ?? lastDay;
  const daily: DayRow[] | null = data
    ? (data.daily ??
      Object.values(
        data.shifts.reduce<Record<string, DayRow>>((acc, s) => {
          const r = (acc[s.date] ??= {date: s.date, shifts: 0, visits: 0, applications: 0, thinking: 0, not_fit: 0});
          r.shifts += 1;
          r.visits += s.visits;
          r.applications += s.applications;
          r.thinking += s.thinking ?? 0;
          r.not_fit += s.not_fit ?? 0;
          return acc;
        }, {}),
      ))
    : null;
  const allSignalsHref = range ? `/signals?period=custom&from=${range.from}&to=${range.to}` : "/signals";
  const showToday = date ? !inPeriod(kind, date, today) : false;

  return (
    <PageContainer wide>
      <PageHeader
        actions={
          <>
            <a className={buttonVariants({size: "lg", variant: "tertiary"})} download href={withBase(`/api/export/shifts.csv${exportFilters.size ? `?${exportFilters}` : ""}`)}>
              <ArrowDownToSquare className="size-4" />
              Скачать статистику
            </a>
            <Button
              isDisabled={!range}
              size="lg"
              variant="secondary"
              onPress={() => {
                if (!range) return;
                const q = new URLSearchParams({from: range.from, to: range.to, p: kind, d: date ?? range.from});
                if (managerId != null) q.set("manager", String(managerId));
                if (place) q.set("snt", place);
                navigate(`/report?${q}`);
              }}
            >
              <FileText className="size-4" />
              {kind === "day" ? "Итоги дня" : kind === "week" ? "Итоги недели" : "Итоги месяца"}
            </Button>
            <Button size="lg" onPress={() => setUpload({})}>
              <FileArrowUp className="size-4" />
              Загрузить записи смены
            </Button>
          </>
        }
        title="Дашборд"
      />

      {/* Строка периода */}
      <div className="flex flex-wrap items-center gap-3">
        <Segment aria-label="Период" selectedKey={kind} onSelectionChange={(k) => date && goTo(String(k) as PeriodKind, date)}>
          {PERIOD_KINDS.map((p) => (
            <Segment.Item key={p.id} id={p.id}>
              {p.label}
            </Segment.Item>
          ))}
        </Segment>
        <div className="flex items-center gap-1">
          <Button isIconOnly aria-label="Предыдущий период" isDisabled={!date} variant="ghost" onPress={() => date && goTo(kind, shiftPeriod(kind, date, -1))}>
            <ChevronLeft className="size-4" />
          </Button>
          <DatePickerButton date={date} days={days} label={date ? periodLabel(kind, date) : "…"} onPick={(d) => goTo(kind, d)} />
          <Button isIconOnly aria-label="Следующий период" isDisabled={!date} variant="ghost" onPress={() => date && goTo(kind, shiftPeriod(kind, date, 1))}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
        {showToday ? (
          <Button variant="ghost" onPress={() => goTo(kind, today)}>
            Сегодня
          </Button>
        ) : null}
        <Select aria-label="СНТ" className="ml-auto w-56" selectedKey={place ?? "all"} onSelectionChange={(k) => set({snt: String(k) === "all" ? null : String(k), d: null})}>
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              <ListBox.Item id="all" textValue="Все СНТ">
                Все СНТ
                <ListBox.ItemIndicator />
              </ListBox.Item>
              {allPlaces.map((x) => (
                <ListBox.Item key={x} id={x} textValue={x}>
                  {x}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
        <Select aria-label="Менеджер" className="w-56" selectedKey={manager} onSelectionChange={(k) => set({manager: String(k) === "all" ? null : String(k)})}>
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              <ListBox.Item id="all" textValue="Все менеджеры">
                Все менеджеры
                <ListBox.ItemIndicator />
              </ListBox.Item>
              {(managers.data ?? []).map((m) => (
                <ListBox.Item key={m.id} id={String(m.id)} textValue={m.name}>
                  {m.name}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
      </div>

      {(error || daysError) && !data ? (
        <ErrorState message={error ?? daysError ?? ""} onRetry={reload} />
      ) : !data || !date || !range ? (
        <LoadingState />
      ) : empty ? (
        <Card className="rounded-3xl">
          <Card.Content className="py-8">
            <EmptyBlock
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  {lastWithShifts && lastWithShifts !== date ? (
                    <Button onPress={() => goTo("day", lastWithShifts)}>
                      К последнему дню с выездами
                      <ChevronRight className="size-4" />
                    </Button>
                  ) : null}
                  <Button variant="tertiary" onPress={() => setUpload({})}>
                    <FileArrowUp className="size-4" />
                    Загрузить записи смены
                  </Button>
                </div>
              }
              description={lastWithShifts ? `Последний день с выездами — ${fmtDate(lastWithShifts)}.` : "Загрузите записи разговоров за смену — разбор покажет итог дня."}
              icon={<Calendar />}
              title={EMPTY_TITLE[kind]}
            />
          </Card.Content>
        </Card>
      ) : (
        <>
          {t ? (
            <DayHero
              conclusion={board?.conclusion}
              conversionPct={t.conversion_pct}
              n={{
                visits: t.visits,
                applications: t.applications,
                thinking,
                thinkingContact: t.thinking_contact ?? null,
                notFit,
                seller: t.lost_seller,
                external: t.lost_external,
                unknown,
              }}
              norm={board?.kpis.find((k) => k.code === "conversion")?.norm}
              subtitle={subtitle}
              title={`${RESULT_TITLE[kind]} · ${periodShort(kind, date)}`}
              activeDate={[...(allDaily ?? daily ?? [])].reverse().find((d) => d.date >= range.from && d.date <= range.to)?.date ?? null}
              trend={(allDaily ?? daily ?? []).slice(-14)}
              onDay={(d) => goTo("day", d)}
              onOpen={openPart}
            />
          ) : null}

          {board ? <KpiTiles codes={["checklist", "red_errors_per_visit", "unanswered_share"]} kpis={board.kpis} /> : null}

          {data.managers?.length ? <ManagerStrip rows={data.managers} title={MANAGERS_TITLE[kind]} onOpen={openManager} /> : null}

          {t ? (
            <ReasonsWheel
              rows={data.reasons ?? []}
              total={t.visits - t.applications}
              onOpen={(code, title) =>
                setSheet({q: {...scope, outcome: "refusal", reason: code}, title: `${title} · ${date ? periodShort(kind, date) : ""}`})
              }
            />
          ) : null}

          <SignalLists data={signals.data} />

          {kind !== "day" && daily ? <DailyBars from={range.from} rows={daily} to={range.to} onDay={(d) => goTo("day", d)} /> : null}

          <VisitsTable from={range.from} managerId={managerId} place={place} to={range.to} />
        </>
      )}

      <VisitsSheet hint={sheet?.hint} link={sheet?.link} query={sheet?.q ?? null} title={sheet?.title ?? ""} onClose={() => setSheet(null)} />
      <UploadRecordings initialFiles={upload?.files} isOpen={!!upload} onClose={() => setUpload(null)} />
      <DropHint show={dragging && !upload} />
    </PageContainer>
  );
}

function Num({v, show}: {v: number; show: boolean}) {
  return show ? <span className={`tabular-nums ${v ? "" : "text-muted"}`}>{v}</span> : <span className="text-muted">—</span>;
}

/** Постраничный вывод на Pagination из HeroUI. */
export function Pages({page, pages, total, onPage}: {page: number; pages: number; total: number; onPage: (p: number) => void}) {
  const nums: (number | "…")[] = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - page) <= 1) nums.push(p);
    else if (nums[nums.length - 1] !== "…") nums.push("…");
  }
  const first = (page - 1) * PAGE + 1;
  return (
    <Pagination className="flex-row flex-wrap justify-between gap-2">
      <Pagination.Summary className="self-center">
        <span className="text-muted text-sm tabular-nums">
          {first}–{Math.min(total, page * PAGE)} из {total}
        </span>
      </Pagination.Summary>
      <Pagination.Content className="self-center">
        <Pagination.Item>
          <Pagination.Previous className="max-lg:min-h-11" isDisabled={page <= 1} onPress={() => onPage(page - 1)}>
            <Pagination.PreviousIcon />
            Назад
          </Pagination.Previous>
        </Pagination.Item>
        {nums.map((n, i) =>
          n === "…" ? (
            <Pagination.Item key={`e${i}`} className="max-lg:hidden">
              <Pagination.Ellipsis />
            </Pagination.Item>
          ) : (
            <Pagination.Item key={n} className="max-lg:hidden">
              <Pagination.Link isActive={n === page} onPress={() => onPage(n)}>
                {n}
              </Pagination.Link>
            </Pagination.Item>
          ),
        )}
        <Pagination.Item>
          <Pagination.Next className="max-lg:min-h-11" isDisabled={page >= pages} onPress={() => onPage(page + 1)}>
            Дальше
            <Pagination.NextIcon />
          </Pagination.Next>
        </Pagination.Item>
      </Pagination.Content>
    </Pagination>
  );
}

function hoursText(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h ? `${h} ч ${m} мин` : `${m} мин`;
}
