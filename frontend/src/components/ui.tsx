import type {ReactNode} from "react";

import {ArrowLeft, ArrowRotateLeft, CircleInfo, TriangleExclamation} from "@gravity-ui/icons";
import {Button, Card, Chip, Popover, Skeleton, Tooltip} from "@heroui/react";
import {AppLayout, EmptyState, useSidebar} from "@heroui-pro/react";
import NumberFlow from "@number-flow/react";
import {Fragment, useEffect, useState} from "react";
import {Link as RouterLink} from "react-router-dom";

import type {Cause, Outcome} from "../api/types";
import type {RegulationResponse} from "../api/types";
import {api} from "../api/client";
import {type Conclusion, type Kpi, type KpiInput, computeKpis, kpiMain, kpiValueText, resolveKpis, statusLabel} from "../lib/kpis";
import {CAUSE, OUTCOME, TONE_BG, WORDS, fmtTime, initials, plural, scoreTone} from "../lib/format";
import {usePlayer} from "../lib/player";
import {DrilldownLink, useBackLink, useDrilldown} from "../lib/drilldown";

/* ───────────── Заголовки ───────────── */

export function PageHeader({
  title,
  description,
  actions,
  badges,
  back,
  compact = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  badges?: ReactNode;
  back?: {href: string; label: string};
  compact?: boolean;
}) {
  const {isMobileOpen} = useSidebar();
  const backLink = useBackLink(back);
  return (
    <header className={compact ? "flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between" : "flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"}>
      <div className={compact ? "flex min-w-0 items-start gap-2 lg:flex-1" : "flex min-w-0 items-start gap-2"}>
        <AppLayout.MenuToggle
          aria-controls={isMobileOpen ? "mobile-sidebar-nav" : undefined}
          aria-expanded={isMobileOpen}
          aria-label="Открыть меню"
          className="signal-page-menu"
        />
        {backLink ? (
          <RouterLink
            aria-label={backLink.label}
            className="text-muted hover:bg-default hover:text-foreground focus-visible:outline-accent grid size-9 shrink-0 place-items-center rounded-full"
            title={backLink.label}
            to={backLink.href}
            onClick={backLink.onClick}
          >
            <ArrowLeft aria-hidden className="size-4" />
          </RouterLink>
        ) : null}
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className={`text-foreground min-w-0 font-semibold leading-tight tracking-tight [overflow-wrap:anywhere] ${compact ? "text-[1.375rem] sm:text-2xl" : "text-[1.75rem] sm:text-[2rem]"}`}>{title}</h1>
            {badges}
          </div>
          {description ? <div className="text-muted text-sm">{description}</div> : null}
        </div>
      </div>
      {actions ? <div className={`flex max-w-full flex-wrap items-center gap-2 ${compact ? "lg:max-w-[62%] lg:justify-end xl:max-w-[55%]" : ""}`}>{actions}</div> : null}
    </header>
  );
}

export function SectionTitle({children, hint, actions}: {children: ReactNode; hint?: ReactNode; actions?: ReactNode}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-foreground text-base font-medium">{children}</h2>
        {hint ? <p className="text-muted text-xs">{hint}</p> : null}
      </div>
      {actions}
    </div>
  );
}

/** Карточка-раздел в стиле шаблона: Card с заголовком medium. */
export function Panel({
  title,
  hint,
  actions,
  children,
  className = "",
  contentClassName = "",
}: {
  title?: ReactNode;
  hint?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}) {
  return (
    <Card className={`rounded-2xl ${className}`}>
      {title ? (
        <Card.Header className="flex-row items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <Card.Title className="text-base font-medium">{title}</Card.Title>
            {hint ? <Card.Description className="text-xs">{hint}</Card.Description> : null}
          </div>
          {actions}
        </Card.Header>
      ) : null}
      <Card.Content className={`flex flex-col gap-3 ${contentClassName}`}>{children}</Card.Content>
    </Card>
  );
}

/* ───────────── Плашки ───────────── */

export function TrainingChip() {
  return (
    <Tooltip>
      <Tooltip.Trigger>
        <Chip size="sm" variant="soft">
          учебные данные
        </Chip>
      </Tooltip.Trigger>
      <Tooltip.Content>Разговоры и названия придуманы для демонстрации, цены — с сайта SkyNet</Tooltip.Content>
    </Tooltip>
  );
}

export function OutcomeChip({outcome}: {outcome: Outcome}) {
  const o = OUTCOME[outcome];
  return (
    <Chip color={o.color} size="sm" variant="soft">
      {o.title}
    </Chip>
  );
}

export function CauseChip({cause, short = false}: {cause: Cause | null | undefined; short?: boolean}) {
  if (!cause) return <span className="text-muted text-xs">—</span>;
  const c = CAUSE[cause];
  return (
    <Chip color={c.color} size="sm" variant="soft">
      {short ? c.short : c.title}
    </Chip>
  );
}

/* ───────────── Переход к моменту записи ───────────── */

function useJump(visitId: number | undefined) {
  const player = usePlayer();
  const openDetail = useDrilldown();
  return (sec: number | null, segIdx?: number | null) => {
    if (player && (visitId === undefined || visitId === player.visitId)) {
      player.seek(sec, segIdx);
      return;
    }
    if (visitId === undefined) return;
    const q = new URLSearchParams();
    if (sec != null) q.set("t", String(sec));
    if (segIdx != null) q.set("seg", String(segIdx));
    openDetail(`/visits/${visitId}${q.toString() ? `?${q}` : ""}`);
  };
}

/** Таймкод-кнопка: перематывает плеер и подсвечивает реплику. */
export function TimeLink({
  sec,
  segIdx,
  visitId,
  className = "",
}: {
  sec: number | null | undefined;
  segIdx?: number | null;
  visitId?: number;
  className?: string;
}) {
  const jump = useJump(visitId);
  if (sec == null && segIdx == null) return null;
  return (
    <button
      className={`text-accent hover:bg-accent/10 focus-visible:ring-accent/40 shrink-0 cursor-pointer rounded-md px-1 font-mono text-xs tabular-nums outline-none focus-visible:ring-2 ${className}`}
      title="Перейти к этому месту записи"
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        jump(sec ?? null, segIdx);
      }}
    >
      {sec != null ? fmtTime(sec) : `реплика ${segIdx}`}
    </button>
  );
}

/** Цитата из разговора: клик — к этому месту записи. */
export function Quote({
  quote,
  sec,
  segIdx,
  visitId,
  meta,
}: {
  quote: string;
  sec: number | null | undefined;
  segIdx?: number | null;
  visitId?: number;
  meta?: ReactNode;
}) {
  const jump = useJump(visitId);
  return (
    <button
      className="bg-default/60 hover:bg-default group flex w-full cursor-pointer items-start gap-2 rounded-xl px-3 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/40"
      title="Послушать и найти в расшифровке"
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        jump(sec ?? null, segIdx);
      }}
    >
      <span className="text-accent mt-px shrink-0 font-mono text-xs tabular-nums">
        {sec != null ? fmtTime(sec) : "текст"}
      </span>
      <span className="text-foreground flex min-w-0 flex-col gap-0.5 text-sm">
        <span>«{quote}»</span>
        {meta ? <span className="text-muted text-xs">{meta}</span> : null}
      </span>
    </button>
  );
}

/* ───────────── Состояния загрузки ───────────── */

export function LoadingState({rows = 3}: {rows?: number}) {
  return (
    <div aria-busy className="flex flex-col gap-4" role="status">
      <span className="sr-only">Загружаем…</span>
      <Skeleton className="h-7 w-64 rounded-lg" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {Array.from({length: 5}).map((_, i) => (
          <Skeleton key={i} className="h-24 rounded-2xl" />
        ))}
      </div>
      {Array.from({length: rows}).map((_, i) => (
        <Skeleton key={i} className="h-14 rounded-xl" />
      ))}
    </div>
  );
}

export function ErrorState({message, onRetry}: {message: string; onRetry?: () => void}) {
  return (
    <EmptyState className="py-16">
      <EmptyState.Header>
        <EmptyState.Media variant="icon">
          <TriangleExclamation />
        </EmptyState.Media>
        <EmptyState.Title>Не получилось загрузить данные</EmptyState.Title>
        <EmptyState.Description>{message}</EmptyState.Description>
      </EmptyState.Header>
      {onRetry ? (
        <EmptyState.Content>
          <Button size="sm" variant="secondary" onPress={onRetry}>
            <ArrowRotateLeft className="size-4" />
            Загрузить ещё раз
          </Button>
        </EmptyState.Content>
      ) : null}
    </EmptyState>
  );
}

export function EmptyBlock({title, description, icon, action}: {title: string; description?: ReactNode; icon?: ReactNode; action?: ReactNode}) {
  return (
    <EmptyState className="py-10" size="sm">
      <EmptyState.Header>
        <EmptyState.Media variant="icon">{icon ?? <CircleInfo />}</EmptyState.Media>
        <EmptyState.Title>{title}</EmptyState.Title>
        {description ? <EmptyState.Description>{description}</EmptyState.Description> : null}
      </EmptyState.Header>
      {action ? <EmptyState.Content>{action}</EmptyState.Content> : null}
    </EmptyState>
  );
}

/** Маленькая подпись-число: значение и что оно значит. */
export function Stat({value, label, tone}: {value: ReactNode; label: ReactNode; tone?: "danger" | "success" | "muted"}) {
  const color = tone === "danger" ? "text-danger" : tone === "success" ? "text-success" : "text-foreground";
  return (
    <div className="flex flex-col">
      <span className={`text-base font-medium tabular-nums ${color}`}>{value}</span>
      <span className="text-muted text-xs">{label}</span>
    </div>
  );
}

export function PageContainer({children, wide = false}: {children: ReactNode; wide?: boolean}) {
  return (
    <div className={`mx-auto flex w-full flex-col gap-8 px-5 pb-12 pt-5 ${wide ? "max-w-[1360px]" : "max-w-6xl"}`}>
      {children}
    </div>
  );
}

/* ───────────── Менеджеры — всегда ссылки на карточку ───────────── */

/** Кружок с инициалами 20 px — тон по имени, чтобы один человек всегда был одного цвета. */
export function Initials({name, size = 20}: {name: string; size?: number}) {
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full font-medium"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.42),
        background: `oklch(0.93 0.035 ${hue})`,
        color: `oklch(0.42 0.08 ${hue})`,
      }}
    >
      {initials(name)}
    </span>
  );
}

export function ManagerLink({id, name, className = "", avatar = true}: {id: number | null | undefined; name: string; className?: string; avatar?: boolean}) {
  const inner = (
    <>
      {avatar ? <Initials name={name} /> : null}
      <span>{name}</span>
    </>
  );
  const cls = `inline-flex items-center gap-1.5 whitespace-nowrap align-middle font-medium ${className}`;
  if (id == null) return <span className={cls}>{inner}</span>;
  return (
    <DrilldownLink className={`link-quiet text-foreground hover:text-accent ${cls}`} to={`/managers/${id}`} onClick={(e) => e.stopPropagation()}>
      {inner}
    </DrilldownLink>
  );
}

export function ManagerLinks({list, empty = "менеджер не указан"}: {list: {id: number | null; name: string}[]; empty?: string}) {
  if (!list.length) return <span className="text-muted">{empty}</span>;
  return (
    <>
      {list.map((m, i) => (
        <Fragment key={`${m.id ?? m.name}-${i}`}>
          {i ? <span className="text-muted">, </span> : null}
          <ManagerLink id={m.id} name={m.name} />
        </Fragment>
      ))}
    </>
  );
}

/* ───────────── Исходы визитов полосой из трёх долей ───────────── */

/** Своя: в наборе нет составного индикатора на три доли с подписями. Цвета — токены темы. */
export function OutcomeSplit({applications, thinking, notFit}: {applications: number; thinking: number; notFit: number}) {
  const total = applications + thinking + notFit;
  if (!total) return null;
  const parts = [
    {label: "Оформили заявку", value: applications, bar: "bg-success", dot: "bg-success"},
    {label: "Ушли подумать", value: thinking, bar: "bg-warning", dot: "bg-warning"},
    {label: "Не подошли условия", value: notFit, bar: "bg-muted/40", dot: "bg-muted/40"},
  ];
  return (
    <div className="flex flex-col gap-2">
      <div aria-hidden className="bg-default flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full">
        {parts.map((p) => (p.value ? <div key={p.label} className={`${p.bar} h-full`} style={{width: `${(p.value / total) * 100}%`}} /> : null))}
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        {parts.map((p) => (
          <span key={p.label} className="flex items-center gap-2">
            <span className={`${p.dot} size-2.5 rounded-full`} />
            <span className="text-foreground font-medium tabular-nums">{p.value}</span>
            <span className="text-muted">{p.label.toLowerCase()}</span>
            <span className="text-muted tabular-nums">· {Math.round((p.value / total) * 100)}{"\u00a0"}%</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Класс для значений показателей: крупно, начертание medium (не bold). */
export const KPI_VALUE = "text-[40px] leading-none font-medium tracking-tight tabular-nums";

/* ───────────── Крупное число с досчётом ───────────── */

/** Число досчитывается от нуля при появлении (≈500 мс). Знак % или\u00a0₽ — мельче и приглушённый. */
export function BigNumber({value, suffix, className = "", tone, size = 40, inverse = false}: {value: number | null | undefined; suffix?: string; className?: string; tone?: "danger" | "success"; size?: number; inverse?: boolean}) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(value ?? 0));
    return () => cancelAnimationFrame(t);
  }, [value]);
  const weight = size >= 44 ? "font-semibold" : "font-medium";
  const color = tone === "danger" ? (inverse ? "text-[color-mix(in_oklab,var(--danger)_70%,white)]" : "text-danger") : tone === "success" ? (inverse ? "text-[color-mix(in_oklab,var(--success)_80%,white)]" : "text-success") : inverse ? "text-background" : "text-foreground";
  if (value == null) return <span className={`${inverse ? "text-background/50" : "text-muted"} leading-none ${weight} ${className}`} style={{fontSize: size}}>—</span>;
  return (
    <span className={`inline-flex items-baseline leading-none tracking-tight tabular-nums ${weight} ${color} ${className}`} style={{fontSize: size}}>
      <NumberFlow locales="ru-RU" transformTiming={{duration: 500, easing: "ease-out"}} value={shown} />
      {suffix ? <span className={`ml-0.5 text-[0.6em] font-medium ${inverse ? "text-background/55" : "text-muted"}`}>{suffix}</span> : null}
    </span>
  );
}

/** Малое число с подписью — для рядов «визитов · заявок · чек-лист». */
export function SmallStat({value, label, suffix, tone}: {value: ReactNode; label: ReactNode; suffix?: string; tone?: "danger" | "success" | "warning"}) {
  const color = tone === "danger" ? "text-danger" : tone === "success" ? "text-success" : tone === "warning" ? "text-warning" : "text-foreground";
  return (
    <div className="flex flex-col gap-0.5">
      <span className={`text-lg font-medium leading-tight tabular-nums ${color}`}>
        {value}
        {suffix ? <span className="text-muted ml-0.5 text-xs">{suffix}</span> : null}
      </span>
      <span className="text-muted text-xs">{label}</span>
    </div>
  );
}

/* ───────────── Куда делись визиты ───────────── */

export interface SplitCounts {
  applications: number;
  seller: number;
  external: number;
  unknown: number;
}

const SPLIT_PARTS = [
  {key: "applications", label: "заявки", bar: TONE_BG.application},
  {key: "seller", label: WORDS.bySeller, bar: TONE_BG.seller},
  {key: "external", label: "внешние причины", bar: TONE_BG.external},
  {key: "unknown", label: "не определено", bar: TONE_BG.unknown},
] as const;

/** Толстая полоса из четырёх долей с зазором 2 px; вырастает при появлении. */
export function SplitBar({counts, height = 12, className = ""}: {counts: SplitCounts; height?: number; className?: string}) {
  const total = counts.applications + counts.seller + counts.external + counts.unknown;
  if (!total) return <div className={`bg-default w-full rounded-full ${className}`} style={{height}} />;
  return (
    <div aria-hidden className={`grow-x flex w-full gap-[2px] overflow-hidden rounded-full ${className}`} style={{height}}>
      {SPLIT_PARTS.map((p) => (counts[p.key] ? <div key={p.key} className={`${p.bar} h-full first:rounded-l-full last:rounded-r-full`} style={{flexGrow: counts[p.key], flexBasis: 0}} /> : null))}
    </div>
  );
}

/** Мини-полоса исхода для таблиц (100–120 px) с подсказкой и подписью рядом. */
export function MiniSplit({counts, width = 112}: {counts: SplitCounts; width?: number}) {
  const total = counts.applications + counts.seller + counts.external + counts.unknown;
  const parts = [
    counts.applications ? `${counts.applications} ${plural(counts.applications, ["заявка", "заявки", "заявок"])}` : null,
    counts.seller ? `${counts.seller} ${WORDS.nom}` : null,
    counts.external ? `${counts.external} ${plural(counts.external, ["внешняя", "внешние", "внешних"])}` : null,
    counts.unknown ? `${counts.unknown} не определено` : null,
  ].filter(Boolean);
  if (!total) return <span className="text-muted">—</span>;
  return (
    <Tooltip delay={200}>
      <Tooltip.Trigger>
        <span className="flex flex-col gap-1">
          <span style={{width}}>
            <SplitBar counts={counts} height={8} />
          </span>
          <span className="text-muted whitespace-nowrap text-xs tabular-nums">
            {counts.seller ? <span className="text-danger">{counts.seller} {WORDS.nom}</span> : `0 ${WORDS.nom}`} · {counts.external} внешн.
          </span>
        </span>
      </Tooltip.Trigger>
      <Tooltip.Content>{parts.join(" · ")}</Tooltip.Content>
    </Tooltip>
  );
}

/** Кольцо балла чек-листа (CSS conic-gradient): от 80 зелёное, 50–79 янтарное, ниже красное. */
export function ScoreRing({pct, size = 44, label = "чек-лист"}: {pct: number | null | undefined; size?: number; label?: string}) {
  const tone = scoreTone(pct);
  const color = tone === "default" ? "var(--tone-unknown)" : `var(--${tone})`;
  const deg = pct == null ? 0 : Math.max(0, Math.min(100, pct)) * 3.6;
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-label={pct == null ? "балл не определён" : `${label}: ${pct}\u00a0%`}
        className="relative inline-flex shrink-0 items-center justify-center rounded-full"
        role="img"
        style={{width: size, height: size, background: `conic-gradient(${color} ${deg}deg, color-mix(in oklab, var(--foreground) 8%, transparent) ${deg}deg)`}}
      >
        <span className="bg-surface absolute rounded-full" style={{inset: 4}} />
        <span className="text-foreground relative text-[13px] font-medium tabular-nums">{pct == null ? "—" : pct}</span>
      </span>
    </span>
  );
}

/** Раздел без находок — одна строка, а не большой пустой блок. */
export function EmptyLine({children, tone = "muted"}: {children: ReactNode; tone?: "muted" | "success"}) {
  return (
    <p className={`bg-default/50 flex items-center gap-2 rounded-xl px-4 py-3 text-sm ${tone === "success" ? "text-success" : "text-muted"}`}>
      <CircleInfo className="size-4 shrink-0" />
      {children}
    </p>
  );
}

/* ───────────── Как считаем: правила из регламента ───────────── */

let rulesPromise: Promise<RegulationResponse> | null = null;

/** Регламент загружается один раз на приложение — для подсказок «как считаем». */
export function useRules(): RegulationResponse | null {
  const [data, setData] = useState<RegulationResponse | null>(null);
  useEffect(() => {
    let alive = true;
    rulesPromise ??= api.regulation();
    rulesPromise.then((d) => alive && setData(d)).catch(() => {
      rulesPromise = null;
    });
    return () => {
      alive = false;
    };
  }, []);
  return data;
}

export const REVIEW_NOTE = "Решение по каждому визиту принимает разбор с цитатой; руководитель может его снять.";
/** Значок (i) с подсказкой «как считаем». */
export function InfoTip({text, inverse = false, label = "Как считаем"}: {text: ReactNode; inverse?: boolean; label?: string}) {
  return (
    <Tooltip delay={150}>
      <Tooltip.Trigger>
        <span
          aria-label={label}
          className={`inline-flex cursor-help items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${inverse ? "text-background/50 hover:text-background/80" : "text-muted hover:text-foreground"}`}
          role="button"
          tabIndex={0}
          onClick={(e) => e.stopPropagation()}
        >
          <CircleInfo className="size-3.5" />
        </span>
      </Tooltip.Trigger>
      <Tooltip.Content className="max-w-xs text-xs leading-relaxed">{text}</Tooltip.Content>
    </Tooltip>
  );
}

export function ChecklistScoreHelp({text}: {text: string}) {
  return (
    <Popover>
      <Button isIconOnly aria-label="Как считается балл чек-листа" size="sm" variant="ghost" className="text-muted">
        <CircleInfo aria-hidden className="size-4" />
      </Button>
      <Popover.Content className="max-w-xs" placement="bottom start">
        <Popover.Dialog>
          <Popover.Heading>Расчёт балла чек-листа</Popover.Heading>
          <p className="text-muted text-sm leading-relaxed">{text}</p>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

/** Текст подсказки для доли: продавец / внешние — из cause_rule регламента. */
export function causeRuleText(rules: RegulationResponse | null, key: "seller" | "external" | "unknown"): string {
  const base = rules?.regulation.cause_rule?.[key];
  if (!base) return REVIEW_NOTE;
  return key === "unknown" ? base : `${base} ${REVIEW_NOTE}`;
}

/* ───────────── Постоянные контейнеры показателей (CONTRACT 13) ───────────── */

const STATUS_TEXT_INV: Record<string, string> = {
  good: "text-[color-mix(in_oklab,var(--success)_80%,white)]",
  warn: "text-[color-mix(in_oklab,var(--warning)_85%,white)]",
  bad: "text-[color-mix(in_oklab,var(--danger)_70%,white)]",
};
const STATUS_BG: Record<string, string> = {good: "bg-success", warn: "bg-warning", bad: "bg-danger"};

function KpiTip({k, extra}: {k: Kpi; extra?: string}) {
  const text = [k.formula, k.norm ? `${k.norm[0].toUpperCase()}${k.norm.slice(1)}.` : null, extra].filter(Boolean).join(" ");
  return text ? <InfoTip inverse label={`Как считаем: ${k.title}`} text={text} /> : null;
}

function StatusChip({k}: {k: Kpi}) {
  const label = statusLabel(k);
  if (!label || !k.status) return null;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-medium ${STATUS_TEXT_INV[k.status]}`}>
      <span className={`${STATUS_BG[k.status]} size-1.5 rounded-full`} />
      {label}
    </span>
  );
}

function VsAvg({k}: {k: Kpi}) {
  if (!k.vs_avg) return null;
  const {diff, unit, better} = k.vs_avg;
  const d = Math.round(Math.abs(diff) * 10) / 10;
  if (!d) return <span className="text-background/55 text-xs">как в среднем</span>;
  const n = `${d.toLocaleString("ru-RU", {maximumFractionDigits: 1})}${unit === "п.п." ? "\u00a0п.п." : ""}`;
  if (better == null) return <span className="text-background/55 text-xs">на {n} {diff > 0 ? "больше" : "меньше"} среднего</span>;
  return <span className={`text-xs ${better ? STATUS_TEXT_INV.good : STATUS_TEXT_INV.bad}`}>на {n} {better ? "лучше" : "хуже"} среднего</span>;
}

/**
 * Главный блок: всегда один и тот же каркас. Строка вывода из таблицы правил, главный контейнер
 * «Отказы по вине продавца» (S из M · доля · статус по норме), полоса из четырёх долей, остальные показатели.
 */
export function KpiBoard({
  kpis,
  conclusion,
  counts,
  onPart,
  extra,
  action,
}: {
  kpis: Kpi[];
  conclusion: Conclusion;
  counts: SplitCounts;
  onPart?: (part: keyof SplitCounts) => void;
  extra?: ReactNode;
  /** Кнопка действия в главном блоке (например, «Собрать памятку по главным потерям»). */
  action?: ReactNode;
}) {
  const rules = useRules();
  const main = kpis.find((k) => k.code === "seller_loss_share");
  const rest = kpis.filter((k) => k.code !== "seller_loss_share");
  const toneDot = conclusion.tone === "bad" ? "bg-danger" : conclusion.tone === "good" ? "bg-success" : conclusion.tone === "warn" ? "bg-warning" : "bg-tone-external";
  return (
    <section aria-label="Куда делись визиты" className="loss-dark bg-foreground text-background rounded-3xl">
      <div className="flex flex-col gap-7 p-7">
        <div className="grid gap-8 min-[1200px]:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] min-[1200px]:items-end">
          <div className="flex flex-col gap-3">
            <span className="text-background/75 flex items-center gap-2 text-[13px] font-medium">
              <span className={`${toneDot} size-2 rounded-full`} />
              {conclusion.title}
            </span>
            {main ? (
              <div className="flex flex-col gap-2">
                <span className="text-background/65 flex items-center gap-1.5 text-[13px] font-medium">
                  {main.title}
                  <KpiTip extra={causeRuleText(rules, "seller")} k={main} />
                </span>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
                  <BigNumber inverse size={64} tone={main.status === "bad" ? "danger" : main.status === "good" ? "success" : undefined} value={main.value} />
                  <span className="text-background/60 text-[28px] font-medium tabular-nums">из {main.of ?? 0}</span>
                  {main.pct != null ? (
                    <span className="text-background text-[28px] font-semibold tabular-nums">
                      {main.pct}
                      <span className="text-background/55 text-[0.6em] font-medium">{"\u00a0"}%</span>
                    </span>
                  ) : null}
                  <StatusChip k={main} />
                </div>
                {main.norm ? <span className="text-background/55 text-xs">{main.norm}</span> : null}
              </div>
            ) : null}
          </div>

          <div className="flex flex-col gap-3">
            {onPart ? (
              <div className="flex w-full gap-[2px]" style={{height: 14}}>
                {SPLIT_PARTS.map((p) =>
                  counts[p.key] ? (
                    <button
                      key={p.key}
                      aria-label={`Показать визиты: ${p.label}`}
                      className={`grow-x ${p.bar} h-full cursor-pointer outline-none transition-opacity first:rounded-l-full last:rounded-r-full hover:opacity-80 focus-visible:opacity-80`}
                      style={{flexGrow: counts[p.key], flexBasis: 0}}
                      type="button"
                      onClick={() => onPart(p.key)}
                    />
                  ) : null,
                )}
              </div>
            ) : (
              <SplitBar counts={counts} height={14} />
            )}
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              {SPLIT_PARTS.map((p) => {
                if (p.key === "unknown" && !counts.unknown) return null;
                const body = (
                  <>
                    <span className={`${p.bar} size-2.5 rounded-full`} />
                    <span className="text-background font-semibold tabular-nums">{counts[p.key]}</span>
                    <span className="text-background/70">{p.label}</span>
                  </>
                );
                const tip = p.key === "seller" || p.key === "external" || p.key === "unknown" ? <InfoTip inverse text={causeRuleText(rules, p.key)} /> : null;
                return (
                  <span key={p.key} className="flex items-center gap-1.5">
                    {onPart && counts[p.key] ? (
                      <button className="flex cursor-pointer items-center gap-2 rounded-md outline-none hover:underline focus-visible:underline" type="button" onClick={() => onPart(p.key)}>
                        {body}
                      </button>
                    ) : (
                      <span className="flex items-center gap-2">{body}</span>
                    )}
                    {tip}
                  </span>
                );
              })}
            </div>
            {extra ? <div className="text-background/65 flex flex-col gap-1 text-[13px]">{extra}</div> : null}
            {action ? <div className="pt-1">{action}</div> : null}
          </div>
        </div>

        <div className="border-background/15 grid grid-cols-2 gap-x-6 gap-y-6 border-t pt-6 md:grid-cols-3 min-[1360px]:grid-cols-6">
          {rest.map((k) => (
            <div key={k.code} className="flex min-w-0 flex-col gap-1.5">
              <span className="text-background/65 flex items-center gap-1.5 text-[13px] font-medium">
                <span className="truncate">{k.title}</span>
                <KpiTip extra={k.code === "external_loss_share" ? causeRuleText(rules, "external") : undefined} k={k} />
              </span>
              <span className="flex items-baseline gap-2">
                <BigNumber inverse size={44} suffix={k.unit === "%" && kpiMain(k) != null ? "%" : undefined} value={kpiMain(k)} />
                {k.status ? <span aria-label={statusLabel(k) ?? undefined} className={`${STATUS_BG[k.status]} size-2 shrink-0 rounded-full`} role="img" /> : null}
              </span>
              <span className="text-background/55 text-xs">
                {k.status ? <span className={STATUS_TEXT_INV[k.status]}>{statusLabel(k)}</span> : null}
                {k.status && k.norm ? " · " : null}
                {k.norm ?? (kpiMain(k) == null ? "нет данных" : null)}
              </span>
              <VsAvg k={k} />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export {kpiValueText};

/* ───────────── Среднее по всем выездам — для «лучше / хуже среднего» ───────────── */

let overallPromise: Promise<Kpi[]> | null = null;

/** Показатели по всем выездам: с сервера, если отдаёт `kpis`, иначе — по формулам 13.1. */
export function useOverallKpis(): Kpi[] | null {
  const [data, setData] = useState<Kpi[] | null>(null);
  useEffect(() => {
    let alive = true;
    overallPromise ??= Promise.all([api.overview({limit: 1}), api.signals().catch(() => null), api.regulation().catch(() => null)]).then(([o, sig, reg]) => {
      const t = o.totals;
      const input: KpiInput = {
        visits: t.visits,
        applications: t.applications,
        seller: t.lost_seller,
        external: t.lost_external,
        unknown: Math.max(0, t.visits - t.applications - t.lost_seller - t.lost_external),
        checklistPct: t.checklist_pct ?? null,
        redErrors: sig ? sig.errors.filter((e) => e.severity === "red").reduce((a, e) => a + e.count, 0) : null,
        questions: sig ? sig.questions.reduce((a, q) => a + q.count, 0) : null,
        unanswered: sig ? sig.questions.reduce((a, q) => a + q.unanswered, 0) : null,
      };
      return resolveKpis(o, input, {defs: reg?.regulation.kpis}).kpis;
    });
    overallPromise.then((k) => alive && setData(k)).catch(() => {
      overallPromise = null;
    });
    return () => {
      alive = false;
    };
  }, []);
  return data;
}

export {computeKpis};
