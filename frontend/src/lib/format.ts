import type {Cause, Outcome, RecordingStatus, Role} from "../api/types";

export function fmtTime(sec: number | null | undefined): string {
  if (sec == null || Number.isNaN(sec)) return "—";
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(r).padStart(2, "0")}`;
}

export function fmtDuration(sec: number | null | undefined): string {
  if (sec == null) return "—";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  if (!m) return `${s} сек`;
  return s ? `${m} мин ${s} сек` : `${m} мин`;
}

const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso.length <= 10 ? `${iso}T12:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const t = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${t}`;
}

export function fmtRub(v: number | null | undefined): string {
  if (v == null) return "—";
  return `${v.toLocaleString("ru-RU")}\u00a0₽`;
}

export function fmtPct(v: number | null | undefined): string {
  return v == null ? "—" : `${Math.round(v)}\u00a0%`;
}

/** Склонение: plural(3, ["визит", "визита", "визитов"]) */
export function plural(n: number, forms: [string, string, string]): string {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b > 1 && b < 5) return forms[1];
  if (b === 1) return forms[0];
  return forms[2];
}

export const OUTCOME: Record<Outcome, {title: string; color: "success" | "warning" | "default"}> = {
  application: {title: "Оформлена заявка", color: "success"},
  thinking: {title: "Ушёл подумать", color: "warning"},
  not_fit: {title: "Не подошли условия", color: "default"},
};

/**
 * Слова о том, кто продаёт. Никита выбирает между «продавец», «менеджер», «продажник» —
 * замена в одном месте: здесь.
 */
export const WORDS = (() => {
  // Падежи слова — одна строка для замены: продавец / менеджер / продажник.
  const w = {nom: "продавец", gen: "продавца", dat: "продавцу", ins: "продавцом"};
  const cap = (x: string) => x[0].toUpperCase() + x.slice(1);
  return {
    ...w,
    /** «продавец» */
    seller: w.nom,
    /** «по вине продавца» */
    bySeller: `по вине ${w.gen}`,
    /** «Отказы по вине продавца» */
    lossTitle: `Отказы по вине ${w.gen}`,
    /** «Ошибка продавца» */
    sellerError: `Ошибка ${w.gen}`,
    /** «ошибка продавца» — подпись вида закономерности */
    sellerErrorLower: `ошибка ${w.gen}`,
    /** «Продавец» — коротко в чипе */
    sellerShort: cap(w.nom),
    /** «в работе продавца» */
    inSellerWork: `в работе ${w.gen}`,
    /** «работа продавца» */
    sellerWork: `работа ${w.gen}`,
    cap,
  };
})();

export const CAUSE: Record<Cause, {title: string; short: string; color: "danger" | "default" | "warning"}> = {
  seller: {title: WORDS.sellerError, short: WORDS.sellerShort, color: "danger"},
  external: {title: "Внешняя причина", short: "Условия", color: "default"},
  mixed: {title: "Смешанная причина", short: "Смешанная", color: "warning"},
  unknown: {title: "Недостаточно данных", short: "Неясно", color: "default"},
};

export const ROLE: Record<Role, string> = {
  manager: "Менеджер",
  visitor: "Посетитель",
  unknown: "Не определено",
};

export const RECORDING_STEPS: {code: RecordingStatus; title: string}[] = [
  {code: "uploaded", title: "Загружена"},
  {code: "transcribing", title: "Расшифровка"},
  {code: "splitting", title: "Нарезка на визиты"},
  {code: "analyzing", title: "Разбор"},
  {code: "verifying", title: "Проверка"},
  {code: "done", title: "Готово"},
];

export function stepIndex(status: RecordingStatus): number {
  const i = RECORDING_STEPS.findIndex((s) => s.code === status);
  return i < 0 ? 0 : i;
}

/** Цвет смысла для полос, точек и колец (docs/DESIGN-V3.md, раздел 1). Классы заданы в styles.css и теме. */
export const TONE_BG = {
  application: "bg-success",
  seller: "bg-danger",
  external: "bg-tone-external",
  unknown: "bg-tone-unknown",
  thinking: "bg-warning",
} as const;

/** Те же цвета для графиков (recharts принимает строку цвета). */
export const TONE_FILL = {
  application: "var(--success)",
  seller: "var(--danger)",
  external: "var(--tone-external)",
  unknown: "var(--tone-unknown)",
  thinking: "var(--warning)",
  accent: "var(--accent)",
} as const;

/** Порог балла чек-листа в процентах: от 80 — хорошо, 50–79 — средне, ниже — плохо. */
export function scoreTone(pct: number | null | undefined): "success" | "warning" | "danger" | "default" {
  if (pct == null) return "default";
  if (pct >= 80) return "success";
  if (pct >= 50) return "warning";
  return "danger";
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}
