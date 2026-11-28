import type {DataGridColumn} from "@heroui-pro/react";
import type {ReactNode} from "react";

import {Card, Label, ListBox, Select} from "@heroui/react";
import {DataGrid} from "@heroui-pro/react";
import {useEffect, useMemo, useState} from "react";
import {useLocation, useSearchParams} from "react-router-dom";

import type {OverviewShift, ShiftDetail} from "../api/types";
import {api, refs} from "../api/client";
import {ResponsiveRows, RowCard, RowCards} from "../components/ResponsiveRows";
import {EmptyBlock, ErrorState, LoadingState, ManagerLinks, PageContainer, PageHeader, SplitBar, TrainingChip} from "../components/ui";
import {DrilldownLink} from "../lib/drilldown";
import {TONE_BG, WORDS, fmtDate, plural} from "../lib/format";
import {KPI_DEFS, type Kpi, kpiMain, kpiValueText, resolveKpis, statusLabel} from "../lib/kpis";

type Side = {d: ShiftDetail; name: string};

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

/**
 * Вывод одной фразой, посчитанный правилами: чем объясняется разница в конверсии — продавцом или условиями.
 * Сравниваем, на сколько у отстающего выезда больше потерь по внешним причинам и по вине продавца
 * (в долях визитов); что больше — тем и объясняется.
 */
function verdict(a: Side, b: Side): {text: ReactNode; tone: "seller" | "external" | "mixed" | "same"} {
  const ta = a.d.totals;
  const tb = b.d.totals;
  const [hi, lo] = ta.conversion_pct >= tb.conversion_pct ? [a, b] : [b, a];
  const h = hi.d.totals;
  const l = lo.d.totals;
  const gap = h.conversion_pct - l.conversion_pct;
  const extH = pct(h.lost_external, h.visits);
  const extL = pct(l.lost_external, l.visits);
  const selH = pct(h.lost_seller, h.visits);
  const selL = pct(l.lost_seller, l.visits);
  const N = "\u00a0";
  const H = hi.d.shift.location;
  const L = lo.d.shift.location;
  if (gap < 5) {
    return {
      tone: "same",
      text: `Конверсия почти одинаковая: ${h.conversion_pct}${N}% и ${l.conversion_pct}${N}%. ${H}: ${WORDS.bySeller} потеряно ${selH}${N}% визитов, по внешним причинам — ${extH}${N}%. ${L}: ${selL}${N}% и ${extL}${N}%.`,
    };
  }
  if (extL > extH && extL - extH >= selL - selH) {
    return {
      tone: "external",
      text: (
        <>
          Разница в конверсии ({h.conversion_pct}{N}% против {l.conversion_pct}{N}%) объясняется <b className="font-medium">условиями</b>. {L}: по внешним причинам потеряно {l.lost_external} из {l.visits} визитов ({extL}{N}%). {H}: {h.lost_external} из {h.visits} ({extH}{N}%).
        </>
      ),
    };
  }
  if (selL > selH) {
    return {
      tone: "seller",
      text: (
        <>
          Разница в конверсии ({h.conversion_pct}{N}% против {l.conversion_pct}{N}%) — в <b className="font-medium">{WORDS.sellerWork.replace("работа", "работе")}</b>. {L}: {WORDS.bySeller} потеряно {l.lost_seller} из {l.visits} визитов ({selL}{N}%). {H}: {h.lost_seller} из {h.visits} ({selH}{N}%).
        </>
      ),
    };
  }
  return {
    tone: "mixed",
    text: `Разница в конверсии (${h.conversion_pct}${N}% против ${l.conversion_pct}${N}%) складывается и из условий, и из ${WORDS.sellerWork.replace("работа", "работы")}. ${H}: по внешним причинам потеряно ${extH}${N}% визитов, ${WORDS.bySeller} — ${selH}${N}%. ${L}: ${extL}${N}% и ${selL}${N}%.`,
  };
}

const TONE_TEXT = {seller: WORDS.bySeller, external: "внешние условия", mixed: "и то и другое", same: "разницы почти нет"};

export function ComparePage() {
  const {state} = useLocation();
  const [params, setParams] = useSearchParams();
  const a = Number(params.get("a")) || null;
  const b = Number(params.get("b")) || null;
  const [list, setList] = useState<OverviewShift[]>([]);
  const [sides, setSides] = useState<{a?: ShiftDetail; b?: ShiftDetail}>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.overview({sort: "date", order: "desc", limit: 100}).then((o) => setList(o.shifts)).catch(() => setList([]));
  }, []);

  useEffect(() => {
    let alive = true;
    setError(null);
    setSides({});
    Promise.all([a ? api.shift(a) : Promise.resolve(undefined), b ? api.shift(b) : Promise.resolve(undefined)])
      .then(([da, db]) => alive && setSides({a: da, b: db}))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : "Не удалось загрузить выезды"));
    return () => {
      alive = false;
    };
  }, [a, b]);

  const set = (key: "a" | "b", v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(key, v);
    else next.delete(key);
    setParams(next, {replace: true, state});
  };

  const picker = (key: "a" | "b", label: string, value: number | null) => (
    <Select className="w-full sm:w-80" placeholder="Выберите выезд" selectedKey={value ? String(value) : null} onSelectionChange={(k) => set(key, k == null ? null : String(k))}>
      <Label>{label}</Label>
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {list
            .filter((s) => s.visits > 0)
            .map((s) => (
              <ListBox.Item key={s.id} id={String(s.id)} textValue={`${fmtDate(s.date)} · ${s.location}`}>
                {fmtDate(s.date)} · {s.location}
                <ListBox.ItemIndicator />
              </ListBox.Item>
            ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );

  const ready = sides.a && sides.b;
  const A: Side | null = sides.a ? {d: sides.a, name: sides.a.shift.location.replace(/^СНТ\s*/, "").replace(/[«»]/g, "")} : null;
  const B: Side | null = sides.b ? {d: sides.b, name: sides.b.shift.location.replace(/^СНТ\s*/, "").replace(/[«»]/g, "")} : null;
  const v = A && B ? verdict(A, B) : null;

  return (
    <PageContainer wide>
      <PageHeader
        back={{href: "/#dashboard-shifts", label: "К выездам"}}
        badges={sides.a?.shift.is_training || sides.b?.shift.is_training ? <TrainingChip /> : null}
        title="Сравнение выездов"
      />
      <div className="flex flex-wrap items-end gap-4">
        {picker("a", "Первый выезд", a)}
        {picker("b", "Второй выезд", b)}
      </div>

      {error ? (
        <ErrorState message={error} />
      ) : !a || !b ? (
        <EmptyBlock description="Выберите два выезда выше или отметьте их галочками в таблице выездов." title="Выберите два выезда" />
      ) : !ready ? (
        <LoadingState rows={3} />
      ) : A && B && v ? (
        <>
          <section aria-label="Вывод" className="bg-foreground text-background loss-dark flex flex-col gap-3 rounded-3xl p-7">
            <span className="text-background/60 text-[13px] font-medium">Чем объясняется разница · {TONE_TEXT[v.tone]}</span>
            <p className="text-background max-w-5xl text-2xl font-medium leading-snug tracking-tight">{v.text}</p>
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <SideCard s={A} />
            <SideCard s={B} />
          </div>

          <CompareTable a={A} b={B} />

          <div className="grid gap-4 lg:grid-cols-2">
            <Reasons s={A} />
            <Reasons s={B} />
          </div>
        </>
      ) : null}
    </PageContainer>
  );
}

function SideCard({s}: {s: Side}) {
  const t = s.d.totals;
  const counts = {applications: t.applications, seller: t.lost_seller, external: t.lost_external, unknown: Math.max(0, t.visits - t.applications - t.lost_seller - t.lost_external)};
  const managers = s.d.shift.managers?.length ? refs(s.d.shift.managers) : s.d.managers.map((m) => ({id: m.id, name: m.name}));
  return (
    <Card className="rounded-2xl">
      <Card.Content className="flex flex-col gap-4 p-6">
        <div className="flex flex-col gap-0.5">
          <DrilldownLink className="link-quiet text-foreground text-lg font-medium" to={`/shifts/${s.d.shift.id}`}>
            {s.d.shift.location}
          </DrilldownLink>
          <span className="text-muted text-sm">
            {fmtDate(s.d.shift.date)} · {s.d.shift.district || "район не указан"} · <ManagerLinks list={managers} />
          </span>
        </div>
        <div className="flex items-end gap-8">
          <div className="flex flex-col">
            <span className="text-foreground text-[44px] font-semibold leading-none tracking-tight tabular-nums">
              {t.conversion_pct}
              <span className="text-muted text-[0.6em] font-medium">%</span>
            </span>
            <span className="text-muted mt-1 text-xs">конверсия</span>
          </div>
          <div className="flex flex-col">
            <span className="text-foreground text-[44px] font-semibold leading-none tracking-tight tabular-nums">
              <span className={t.lost_seller ? "text-danger" : undefined}>{t.lost_seller}</span>
              <span className="text-muted text-[0.6em] font-medium"> из {Math.max(0, t.visits - t.applications)}</span>
            </span>
            <span className="text-muted mt-1 text-xs">отказов {WORDS.bySeller}</span>
          </div>
        </div>
        <SplitBar counts={counts} />
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {[
            ["applications", "заявки", TONE_BG.application],
            ["seller", WORDS.bySeller, TONE_BG.seller],
            ["external", "внешние", TONE_BG.external],
          ].map(([k, label, bg]) => (
            <span key={k} className="flex items-center gap-2">
              <span className={`${bg} size-2.5 rounded-full`} />
              <span className="font-medium tabular-nums">{counts[k as keyof typeof counts]}</span>
              <span className="text-muted">{label}</span>
            </span>
          ))}
        </div>
      </Card.Content>
    </Card>
  );
}

type Row = {id: string; label: string; a: ReactNode; b: ReactNode; better?: "a" | "b" | null; hint?: string};

function kpisOf(s: Side): Kpi[] {
  const t = s.d.totals;
  return resolveKpis(s.d, {
    visits: t.visits,
    applications: t.applications,
    seller: t.lost_seller,
    external: t.lost_external,
    unknown: Math.max(0, t.visits - t.applications - t.lost_seller - t.lost_external),
    checklistPct: t.avg_score_pct,
    redErrors: s.d.visits.reduce((acc, v) => acc + v.red_errors, 0),
    questions: s.d.questions.reduce((acc, q) => acc + q.count, 0),
    unanswered: s.d.questions.reduce((acc, q) => acc + q.answered_partial + q.answered_none, 0),
  }).kpis;
}

function CompareTable({a, b}: {a: Side; b: Side}) {
  const ta = a.d.totals;
  const tb = b.d.totals;
  const topError = (s: Side) => s.d.managers.map((m) => m.top_error).find(Boolean) ?? "—";
  const cmp = (x: number | null, y: number | null, higherBetter = true): "a" | "b" | null => {
    if (x == null || y == null || x === y) return null;
    return (x > y) === higherBetter ? "a" : "b";
  };
  // Показатели — те же контейнеры, что в главном блоке (CONTRACT 13): с сервера или по тем же формулам.
  const ka = kpisOf(a);
  const kb = kpisOf(b);
  const dot = (k?: Kpi) => (k?.status ? <span aria-label={statusLabel(k) ?? undefined} className={`${{good: "bg-success", warn: "bg-warning", bad: "bg-danger"}[k.status]} inline-block size-2 rounded-full`} role="img" /> : null);
  const val = (k?: Kpi) => {
    if (!k) return "—";
    const v = kpiValueText(k);
    const of = k.of != null && (k.code === "seller_loss_share" || k.code === "external_loss_share") ? `(${k.value} из ${k.of})` : "";
    return (
      <span className="inline-flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          {dot(k)}
          <span>{v}{k.unit === "%" && v !== "—" ? "\u202f%" : ""}</span>
        </span>
        {of && <span className="text-muted text-xs">{of}</span>}
      </span>
    );
  };
  const rows: Row[] = [
    {id: "visits", label: "Визитов за день", a: ta.visits, b: tb.visits},
    ...ka.map((k) => {
      const o = kb.find((x) => x.code === k.code);
      const better = KPI_DEFS.find((d) => d.code === k.code)?.better;
      const x = kpiMain(k);
      const y = o ? kpiMain(o) : null;
      return {id: k.code, label: k.title, hint: k.norm ?? undefined, a: val(k), b: val(o), better: better ? cmp(x, y, better === "higher") : null};
    }),
    {id: "err", label: "Частая ошибка", a: topError(a), b: topError(b)},
  ];
  const cell = (side: "a" | "b") => (r: Row) => (
    <span className={`text-sm tabular-nums ${r.better === side ? "text-success font-medium" : "text-foreground"}`}>{r[side]}</span>
  );
  const columns: DataGridColumn<Row>[] = [
    {
      id: "label",
      header: "Показатель",
      isRowHeader: true,
      minWidth: 240,
      cell: (r) => (
        <span className="flex flex-col">
          <span className="text-sm font-medium">{r.label}</span>
          {r.hint ? <span className="text-muted text-xs">{r.hint}</span> : null}
        </span>
      ),
    },
    {id: "a", header: `${a.d.shift.location} · ${fmtDate(a.d.shift.date)}`, minWidth: 260, cell: cell("a")},
    {id: "b", header: `${b.d.shift.location} · ${fmtDate(b.d.shift.date)}`, minWidth: 260, cell: cell("b")},
  ];
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-foreground text-base font-medium">По показателям</h2>
        <p className="text-muted text-xs">Цвет точки показывает статус по норме. Зелёное число — лучший результат из двух.</p>
      </div>
      <ResponsiveRows desktop={
        <DataGrid aria-label="Сравнение показателей" columns={columns} contentClassName="min-w-[760px]" data={rows} getRowId={(r) => r.id} verticalAlign="top" />
      }>
        <RowCards label="Сравнение показателей">
          {rows.map((row) => (
            <RowCard key={row.id} meta={row.hint} title={row.label}>
              <dl className="grid grid-cols-2 gap-2.5 text-sm">
                {([["a", a.d.shift], ["b", b.d.shift]] as const).map(([side, shift]) => (
                  <div key={side} className="bg-default/60 flex min-w-0 flex-col gap-2 rounded-xl p-2.5 [overflow-wrap:anywhere]">
                    <dt className="text-muted flex flex-col gap-0.5 text-xs leading-snug">
                      <span className="text-foreground font-medium">{shift.location}</span>
                      <time dateTime={shift.date}>{fmtDate(shift.date)}</time>
                    </dt>
                    <dd className={`mt-auto font-medium tabular-nums ${row.id === "err" ? "text-sm leading-snug" : "text-lg leading-tight"} ${row.better === side ? "text-[color:color-mix(in_oklab,var(--success)_55%,var(--foreground))]" : "text-foreground"}`}>
                      {row[side]}
                      {row.better === side && <span className="sr-only"> — лучше по этому показателю</span>}
                    </dd>
                  </div>
                ))}
              </dl>
            </RowCard>
          ))}
        </RowCards>
      </ResponsiveRows>
    </section>
  );
}

function Reasons({s}: {s: Side}) {
  const total = s.d.reasons.reduce((acc, r) => acc + r.count, 0);
  return (
    <Card className="rounded-2xl">
      <Card.Header className="flex-row flex-wrap items-baseline justify-between gap-2">
        <Card.Title className="text-base font-medium">Причины отказов · {s.d.shift.location}</Card.Title>
        <span className="text-muted text-xs tabular-nums">{total} {plural(total, ["отказ", "отказа", "отказов"])}</span>
      </Card.Header>
      <Card.Content className="flex flex-col gap-3">
        {s.d.reasons.length ? (
          s.d.reasons.slice(0, 5).map((r) => (
            <div key={r.reason_code} className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="text-foreground">{r.title}</span>
                <span className="text-muted shrink-0 text-xs tabular-nums">
                  <span className={r.seller ? "text-danger" : ""}>{WORDS.nom} {r.seller}</span> · условия {r.external}
                </span>
              </div>
              <SplitBar counts={{applications: 0, seller: r.seller, external: r.external, unknown: Math.max(0, r.count - r.seller - r.external)}} height={6} />
            </div>
          ))
        ) : (
          <p className="text-muted text-sm">Отказов нет.</p>
        )}
      </Card.Content>
    </Card>
  );
}
