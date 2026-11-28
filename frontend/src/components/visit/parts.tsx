import type {ReactNode} from "react";

import type {Finding} from "../../api/types";

import "./visit.css";

/** Находка с полями, которые сервер отдаёт сверх договора (раздел 9). */
export type FindingX = Finding & {
  answered?: "full" | "partial" | "none" | null;
  topic?: string | null;
  worked?: boolean | null;
  competitor?: string | null;
  competitor_price?: number | string | null;
  review_note?: string | null;
};

/* ───────────── Цвет-смысл ───────────── */

export type Tone = "success" | "warning" | "danger" | "neutral" | "accent" | "none";

export const TONE_BG: Record<Tone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  neutral: "bg-foreground/45",
  accent: "bg-accent",
  none: "bg-default",
};

export const TONE_TEXT: Record<Tone, string> = {
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
  neutral: "text-foreground",
  accent: "text-accent",
  none: "text-muted",
};

/** Балл пункта чек-листа 0–5: 4–5 зелёный, 3 янтарный, 0–2 красный. */
export function scoreTone(score: number | null): Tone {
  if (score == null) return "none";
  if (score >= 4) return "success";
  if (score >= 3) return "warning";
  return "danger";
}

/** Процент чек-листа: от 80 зелёный, 50–79 янтарный, ниже красный. */
export function pctTone(pct: number | null): Tone {
  if (pct == null) return "none";
  if (pct >= 80) return "success";
  if (pct >= 50) return "warning";
  return "danger";
}

/** Какой точкой помечена находка в расшифровке и на ленте. null — не помечается. */
export function findingTone(f: Finding): Tone | null {
  if (f.review === "rejected") return null;
  if (f.kind === "error") return f.severity === "red" ? "danger" : "warning";
  if (f.kind === "practice") return "success";
  if (f.kind === "question") return "accent";
  return null;
}

export const FINDING_KIND_TITLE: Record<Finding["kind"], string> = {
  error: "Ошибка",
  question: "Вопрос посетителя",
  objection: "Возражение",
  practice: "Удачный приём",
  price_claim: "Названная сумма",
  refusal: "Причина отказа",
  competitor: "Конкурент",
};

export function ToneDot({tone, className = ""}: {tone: Tone; className?: string}) {
  return <span aria-hidden className={`${TONE_BG[tone]} inline-block size-2 shrink-0 rounded-full ${className}`} />;
}

/* ───────────── Кольцо балла ───────────── */

const RING_STROKE: Record<Tone, string> = {
  success: "var(--success)",
  warning: "var(--warning)",
  danger: "var(--danger)",
  neutral: "var(--foreground)",
  accent: "var(--accent)",
  none: "var(--default)",
};

/** Своё: RadialChart из пакета тяжёлый для кольца в 64 px, а здесь нужна одна дуга и число в центре. */
export function ScoreRing({pct, size = 72, stroke = 7}: {pct: number | null; size?: number; stroke?: number}) {
  const r = (size - stroke) / 2;
  const len = 2 * Math.PI * r;
  const tone = pctTone(pct);
  const val = pct == null ? 0 : Math.max(0, Math.min(100, pct));
  return (
    <div className="relative shrink-0" style={{width: size, height: size}}>
      <svg aria-hidden className="-rotate-90" height={size} width={size}>
        <circle cx={size / 2} cy={size / 2} fill="none" r={r} stroke="var(--default)" strokeWidth={stroke} />
        {pct != null ? (
          <circle
            className="sv-ring"
            cx={size / 2}
            cy={size / 2}
            fill="none"
            r={r}
            stroke={RING_STROKE[tone]}
            strokeDasharray={len}
            strokeDashoffset={len * (1 - val / 100)}
            strokeLinecap="round"
            strokeWidth={stroke}
            style={{["--sv-ring-len" as string]: `${len}`}}
          />
        ) : null}
      </svg>
      <span className="absolute inset-0 flex items-center justify-center">
        <span className="text-foreground text-lg font-medium tabular-nums tracking-tight">
          {pct == null ? "—" : pct}
          {pct != null ? <span className="text-muted text-[11px]">%</span> : null}
        </span>
      </span>
    </div>
  );
}

/* ───────────── Подпись + значение ───────────── */

export function Field({label, children}: {label: ReactNode; children: ReactNode}) {
  return (
    <div className="bg-default/60 flex min-w-0 flex-col gap-1 rounded-xl px-3 py-2.5 [overflow-wrap:anywhere]">
      <dt className="text-muted text-xs">{label}</dt>
      <dd className="text-foreground text-sm leading-relaxed">{children}</dd>
    </div>
  );
}
