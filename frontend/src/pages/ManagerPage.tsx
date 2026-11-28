import type {DataGridColumn} from "@heroui-pro/react";

import {ChevronRight, TrashBin} from "@gravity-ui/icons";
import {Avatar, Button, Card, Chip, toast} from "@heroui/react";
import {DataGrid, RadarChart} from "@heroui-pro/react";
import {useEffect, useMemo, useState} from "react";
import {useNavigate, useParams, useSearchParams} from "react-router-dom";
import {ChevronLeft, ChevronRight as ChevronRightIcon} from "@gravity-ui/icons";
import {Segment} from "@heroui-pro/react";
import {DatePickerButton} from "../components/day/DatePickerButton";
import {KpiTiles} from "../components/day/KpiTiles";
import {isIsoDate, periodLabel, periodRange, shiftPeriod, todayLocal, type PeriodKind} from "../lib/period";

import type {ManagerDetail, ManagerShift, QuoteRef, ShiftPractice} from "../api/types";
import {api} from "../api/client";
import {ShiftNumbers} from "../components/overview/MobileShiftList";
import {ResponsiveRows, RowCard, RowCards, RowMetrics} from "../components/ResponsiveRows";
import {CauseChip, EmptyBlock, EmptyLine, KpiBoard, useOverallKpis, ErrorState, LoadingState, OutcomeChip, PageContainer, PageHeader, Panel, Quote} from "../components/ui";
import {VisitCards} from "../components/visit/VisitCards";
import {WORDS, fmtDate, plural} from "../lib/format";
import {useDrilldown} from "../lib/drilldown";
import {resolveKpis} from "../lib/kpis";
import {useApi} from "../lib/useApi";

import {initials} from "./ManagersPage";

type VisitRow = ManagerDetail["visits"][number];

/** В карточке менеджера сервер отдаёт приёмы плоским списком находок; в выезде — группами. Приводим к группам. */
type FlatPractice = {title: string; worked?: boolean; visit_id: number; finding_id?: number; quote: string; start_sec: number | null; segment_idx?: number};
function groupPractices(list: (ShiftPractice | FlatPractice)[]): ShiftPractice[] {
  const map = new Map<string, ShiftPractice>();
  for (const p of list ?? []) {
    if ("examples" in p && Array.isArray(p.examples)) {
      map.set(p.title, p);
      continue;
    }
    const f = p as FlatPractice;
    const g = map.get(f.title) ?? {title: f.title, worked: 0, of: 0, examples: [] as QuoteRef[]};
    g.of += 1;
    if (f.worked) g.worked += 1;
    g.examples.push({visit_id: f.visit_id, finding_id: f.finding_id, quote: f.quote, start_sec: f.start_sec, segment_idx: f.segment_idx});
    map.set(f.title, g);
  }
  return [...map.values()].sort((a, b) => b.worked - a.worked);
}

export function ManagerPage() {
  const {id} = useParams();
  const navigate = useNavigate();
  const openDetail = useDrilldown();
  const managerId = Number(id);
  const [params, setParams] = useSearchParams();
  const pk = params.get("p");
  const kind: PeriodKind | "all" = pk === "day" || pk === "week" || pk === "month" ? pk : "all";
  const dParam = params.get("d");
  const pdate = isIsoDate(dParam) ? dParam : todayLocal();
  const prange = kind === "all" ? null : periodRange(kind, pdate);
  const goPeriod = (k: PeriodKind | "all", d: string) => setParams(k === "all" ? {} : {p: k, d}, {replace: true});
  const {data, error, loading, reload} = useApi(() => api.manager(managerId, prange ?? undefined), [managerId, prange?.from ?? "", prange?.to ?? ""]);

  const [deleting, setDeleting] = useState(false);
  const overall = useOverallKpis();

  const shiftColumns = useMemo<DataGridColumn<ManagerShift>[]>(
    () => [
      {id: "date", header: "Дата", minWidth: 130, cell: (s) => <span className="whitespace-nowrap text-sm tabular-nums">{fmtDate(s.date)}</span>},
      {
        id: "loc",
        header: "СНТ",
        isRowHeader: true,
        minWidth: 220,
        cell: (s) => (
          <div className="flex flex-col">
            <span className="text-sm font-medium">{s.location}</span>
            <span className="text-muted text-xs">{s.district || "район не указан"}</span>
          </div>
        ),
      },
      {id: "visits", header: "Визитов", align: "end", minWidth: 110, cell: (s) => <span className="tabular-nums">{s.visits}</span>},
      {id: "apps", header: "Заявок", align: "end", minWidth: 80, cell: (s) => <span className="tabular-nums">{s.applications}</span>},
      {id: "conv", header: "Конверсия", align: "end", minWidth: 100, cell: (s) => (s.visits ? <span className="font-medium tabular-nums">{s.conversion_pct}{"\u00a0"}%</span> : <span className="text-muted">—</span>)},
      {id: "lost", header: `Отказы: ${WORDS.nom} / условия`, align: "end", minWidth: 190, cell: (s) => (s.visits ? <span className="tabular-nums"><span className={s.lost_seller ? "text-danger" : ""}>{s.lost_seller}</span> / {s.lost_external}</span> : <span className="text-muted">—</span>)},
      {id: "score", header: "Соответствие чек-листу", align: "end", minWidth: 190, cell: (s) => <span className="tabular-nums">{s.avg_score_pct != null ? `${s.avg_score_pct}\u00a0%` : "—"}</span>},
      {id: "go", header: <span className="sr-only">Открыть</span>, minWidth: 40, width: 40, cell: () => <ChevronRight className="text-muted size-4" />},
    ],
    [],
  );

  const shiftNames = useMemo(() => new Map((data?.shifts ?? []).map((sh) => [sh.id, sh.location])), [data]);

  const columns = useMemo<DataGridColumn<VisitRow>[]>(
    () => [
      {
        id: "where",
        header: "Выезд и визит",
        isRowHeader: true,
        minWidth: 260,
        cell: (v) => (
          <div className="flex flex-col">
            <span className="whitespace-nowrap text-sm font-medium">
              Визит {v.no} · {v.location ?? shiftNames.get(v.shift_id ?? -1) ?? "СНТ не указано"}
            </span>
            <span className="text-muted whitespace-nowrap text-xs">{fmtDate(v.date)}</span>
          </div>
        ),
      },
      {
        id: "outcome",
        header: "Чем закончился",
        minWidth: 320,
        cell: (v) => (
          <div className="flex flex-col items-start gap-1 py-0.5">
            <OutcomeChip outcome={v.outcome} />
            <span className="text-sm">{v.headline}</span>
          </div>
        ),
      },
      {id: "cause", header: "Чья причина отказа", minWidth: 150, cell: (v) => (v.cause ? <CauseChip cause={v.cause} short /> : <span className="text-muted text-sm">—</span>)},
      {id: "score", accessorKey: "score_pct", header: "Чек-лист", allowsSorting: true, align: "end", minWidth: 96, cell: (v) => <span className="tabular-nums">{v.score_pct != null ? `${v.score_pct}\u00a0%` : "—"}</span>},
      {id: "red", accessorKey: "red_errors", header: "Грубых ошибок", allowsSorting: true, align: "end", minWidth: 120, cell: (v) => <span className={`tabular-nums ${v.red_errors ? "text-danger" : "text-muted"}`}>{v.red_errors}</span>},
    ],
    [shiftNames],
  );

  const back = {href: "/managers", label: "К менеджерам"};
  if (error || !data) {
    return (
      <PageContainer wide>
        <PageHeader back={back} title="Менеджер" />
        {loading && !data ? <LoadingState rows={4} /> : <ErrorState message={error ?? "Менеджер не найден"} onRetry={reload} />}
      </PageContainer>
    );
  }

  const t = data.totals;
  const shifts = data.shifts ?? [];
  const emptyShifts = <EmptyBlock description="Выберите его на странице записи или при создании выезда." title="Выездов пока нет" />;
  const emptyVisits = <EmptyBlock title="Визитов нет" />;
  const practices = groupPractices(data.practices as (ShiftPractice | FlatPractice)[]);
  const board = resolveKpis(
    data,
    {
      visits: t.visits,
      applications: t.applications,
      seller: t.lost_seller,
      external: t.lost_external,
      unknown: Math.max(0, t.visits - t.applications - t.lost_seller - t.lost_external),
      checklistPct: t.avg_score_pct,
      redErrors: data.visits.reduce((acc, v) => acc + v.red_errors, 0),
    },
    {avg: overall},
  );

  return (
    <PageContainer wide>
      <PageHeader
        back={back}
        actions={
          t.visits === 0 ? (
            <Button
              isPending={deleting}
              variant="danger-soft"
              onPress={async () => {
                setDeleting(true);
                try {
                  await api.deleteManager(managerId);
                  toast.success("Менеджер удалён");
                  navigate("/managers");
                } catch (e) {
                  if (!(e instanceof Error && e.message === "Действие отменено")) toast.danger("Не удалось удалить", {description: e instanceof Error ? e.message : undefined});
                } finally {
                  setDeleting(false);
                }
              }}
            >
              <TrashBin className="size-4" />
              Удалить менеджера
            </Button>
          ) : undefined
        }
        title={
          <span className="flex items-center gap-3">
            <Avatar aria-hidden className="size-9">
              <Avatar.Fallback>{initials(data.manager.name)}</Avatar.Fallback>
            </Avatar>
            {data.manager.name}
          </span>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <Segment aria-label="Период" selectedKey={kind} onSelectionChange={(k) => goPeriod(String(k) as PeriodKind | "all", pdate)}>
          <Segment.Item id="all">Всё время</Segment.Item>
          <Segment.Item id="month">Месяц</Segment.Item>
          <Segment.Item id="week">Неделя</Segment.Item>
          <Segment.Item id="day">День</Segment.Item>
        </Segment>
        {kind !== "all" ? (
          <div className="flex items-center gap-1">
            <Button isIconOnly aria-label="Предыдущий период" variant="ghost" onPress={() => goPeriod(kind, shiftPeriod(kind, pdate, -1))}>
              <ChevronLeft className="size-4" />
            </Button>
            <DatePickerButton date={pdate} label={periodLabel(kind, pdate)} onPick={(d) => goPeriod(kind, d)} />
            <Button isIconOnly aria-label="Следующий период" variant="ghost" onPress={() => goPeriod(kind, shiftPeriod(kind, pdate, 1))}>
              <ChevronRightIcon className="size-4" />
            </Button>
          </div>
        ) : null}
        <span className="text-muted text-sm tabular-nums">
          {t.visits} визитов · {t.applications} заявок · по вине продавца {t.lost_seller} из {t.visits - t.applications} отказов
        </span>
      </div>

      <KpiTiles vsAvg kpis={board.kpis} />

      <section className="flex flex-col gap-3">
        <h2 className="text-foreground text-base font-medium">Выезды · {shifts.length}</h2>
        <ResponsiveRows desktop={
          <DataGrid
            aria-label="Выезды менеджера"
            columns={shiftColumns}
            contentClassName="min-w-[940px]"
            data={shifts}
            getRowId={(s) => s.id}
            renderEmptyState={() => emptyShifts}
            onRowAction={(key) => openDetail(`/shifts/${key}`)}
          />
        }>
          {shifts.length ? (
            <RowCards label="Выезды менеджера">
              {shifts.map((shift) => (
                <RowCard key={shift.id} meta={
                  <>
                    <time dateTime={shift.date}>{fmtDate(shift.date)}</time>
                    {shift.district && ` · ${shift.district}`}
                  </>
                } title={shift.location} to={`/shifts/${shift.id}`}>
                  {shift.visits > 0 ? <ShiftNumbers className="" shift={shift} /> : <p className="text-muted text-sm">Визитов нет</p>}
                  <RowMetrics items={[
                    {label: "Соответствие чек-листу", value: shift.avg_score_pct == null ? "—" : `${shift.avg_score_pct}%`},
                  ]} />
                </RowCard>
              ))}
            </RowCards>
          ) : <div className="bg-surface rounded-2xl p-4">{emptyShifts}</div>}
        </ResponsiveRows>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Средний балл по пунктам чек-листа">
          <ul className="flex flex-col gap-3.5">
            {data.checklist_avg.map((c) => {
              const tone = c.avg_score == null ? "default" : c.avg_score >= 4 ? "success" : c.avg_score >= 3 ? "warning" : "danger";
              return (
                <li key={c.code} className="flex flex-col gap-1.5">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="text-foreground">{c.title}</span>
                    <span className={`shrink-0 font-medium tabular-nums ${tone === "default" ? "text-muted" : `text-${tone}`}`}>
                      {c.avg_score == null ? "н/п" : c.avg_score.toLocaleString("ru-RU")}
                      <span className="text-muted text-xs font-normal"> из 5</span>
                    </span>
                  </div>
                  <span className="bg-default h-1.5 w-full overflow-hidden rounded-full">
                    <span className={`grow-x block h-full rounded-full ${tone === "default" ? "bg-tone-unknown" : `bg-${tone}`}`} style={{width: `${((c.avg_score ?? 0) / 5) * 100}%`}} />
                  </span>
                </li>
              );
            })}
          </ul>
        </Panel>
        <ChecklistRadar managerId={managerId} mine={data.checklist_avg} />
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="text-foreground text-base font-medium">Частые ошибки</h2>
        {data.top_errors.length ? (
          <div className="grid gap-4 md:grid-cols-2 [&>*:only-child]:col-span-full">
            {data.top_errors.slice(0, 6).map((e) => (
              <Card key={e.code} className="rounded-2xl">
                <Card.Content className="flex flex-col gap-2.5 p-5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-foreground text-sm font-medium">{e.title}</span>
                    <Chip color="danger" size="sm" variant="soft">
                      {e.count} {plural(e.count, ["раз", "раза", "раз"])}
                    </Chip>
                  </div>
                  {e.examples?.[0] ? (
                    <Quote
                      meta={`Визит ${e.examples[0].visit_no ?? ""}`}
                      quote={e.examples[0].quote}
                      sec={e.examples[0].start_sec}
                      segIdx={e.examples[0].segment_idx}
                      visitId={e.examples[0].visit_id}
                    />
                  ) : null}
                </Card.Content>
              </Card>
            ))}
          </div>
        ) : (
          <EmptyLine tone="success">Ошибок не найдено.</EmptyLine>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-foreground text-base font-medium">Удачные приёмы · {practices.length}</h2>
        {practices.length ? (
          <div className="grid gap-4 md:grid-cols-2 [&>*:only-child]:col-span-full">
            {practices.map((p) => (
              <Card key={p.title} className="rounded-2xl">
                <Card.Content className="flex flex-col gap-2.5 p-5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-foreground text-sm font-medium">{p.title}</span>
                    <Chip color="success" size="sm" variant="soft">
                      сработал {p.worked} из {p.of}
                    </Chip>
                  </div>
                  {p.examples[0] ? (
                    <Quote quote={p.examples[0].quote} sec={p.examples[0].start_sec} segIdx={p.examples[0].segment_idx} visitId={p.examples[0].visit_id} />
                  ) : null}
                </Card.Content>
              </Card>
            ))}
          </div>
        ) : (
          <EmptyLine>Удачных приёмов пока не найдено.</EmptyLine>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-foreground text-base font-medium">Визиты · {data.visits.length}</h2>
        <ResponsiveRows desktop={
          <DataGrid
            aria-label="Визиты менеджера"
            columns={columns}
            contentClassName="min-w-[900px]"
            data={data.visits}
            getRowId={(v) => v.id}
            renderEmptyState={() => emptyVisits}
            verticalAlign="top"
            onRowAction={(key) => openDetail(`/visits/${key}`)}
          />
        }>
          <VisitCards
            empty={emptyVisits}
            label="Визиты менеджера"
            locationOf={(visit) => visit.location ?? shiftNames.get(visit.shift_id ?? -1) ?? "СНТ не указано"}
            visits={data.visits}
          />
        </ResponsiveRows>
      </section>
    </PageContainer>
  );
}

const SHORT: Record<string, string> = {
  needs: "Задачи семьи",
  tariff: "Тариф",
  equipment: "Оборудование",
  close: "Закрытие",
  current: "Что сейчас",
  decision: "Кто решает",
  objections: "Возражения",
  questions: "Ответы",
};

/** Радар по восьми пунктам: менеджер против среднего по команде (считается на клиенте из карточек остальных). */
function ChecklistRadar({managerId, mine}: {managerId: number; mine: ManagerDetail["checklist_avg"]}) {
  const [team, setTeam] = useState<Map<string, number> | null>(null);
  useEffect(() => {
    let alive = true;
    api
      .managers()
      .then((list) => Promise.all(list.filter((m) => m.visits > 0).map((m) => api.manager(m.id).catch(() => null))))
      .then((details) => {
        if (!alive) return;
        const sums = new Map<string, {sum: number; n: number}>();
        details.forEach((d) =>
          d?.checklist_avg.forEach((c) => {
            if (c.avg_score == null) return;
            const v = sums.get(c.code) ?? {sum: 0, n: 0};
            sums.set(c.code, {sum: v.sum + c.avg_score, n: v.n + 1});
          }),
        );
        setTeam(details.filter(Boolean).length > 1 ? new Map([...sums].map(([k, v]) => [k, +(v.sum / v.n).toFixed(1)])) : null);
      })
      .catch(() => alive && setTeam(null));
    return () => {
      alive = false;
    };
  }, [managerId]);
  const data = mine.map((c) => ({item: SHORT[c.code] ?? c.title, mine: c.avg_score ?? 0, team: team?.get(c.code) ?? 0}));
  return (
    <Card className="rounded-2xl">
      <Card.Header className="flex-row items-start justify-between gap-3">
        <Card.Title className="text-base font-medium">Сильные и слабые стороны</Card.Title>
        <div className="flex shrink-0 flex-col items-end gap-1 text-xs">
          <span className="text-muted flex items-center gap-1.5">
            <span className="bg-accent size-2 rounded-full" />
            Менеджер
          </span>
          {team ? (
            <span className="text-muted flex items-center gap-1.5">
              <span className="bg-tone-external size-2 rounded-full" />
              Среднее по команде
            </span>
          ) : null}
        </div>
      </Card.Header>
      <Card.Content>
        <RadarChart data={data} height={320}>
          <RadarChart.Grid />
          <RadarChart.AngleAxis dataKey="item" />
          <RadarChart.RadiusAxis angle={90} axisLine={false} domain={[0, 5]} tick={false} tickCount={6} />
          {team ? <RadarChart.Radar animationDuration={420} dataKey="team" fill="var(--tone-external)" fillOpacity={0.08} name="Среднее по команде" stroke="var(--tone-external)" strokeDasharray="4 3" /> : null}
          <RadarChart.Radar animationDuration={420} dataKey="mine" fill="var(--accent)" fillOpacity={0.18} name="Менеджер" stroke="var(--accent)" strokeWidth={2} />
          <RadarChart.Tooltip content={<RadarChart.TooltipContent />} />
        </RadarChart>
      </Card.Content>
    </Card>
  );
}
