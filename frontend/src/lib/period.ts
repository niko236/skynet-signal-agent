/** Период дашборда: день / неделя (пн–вс) / месяц. Даты — локальные, «сегодня» — по часам браузера. */

export type PeriodKind = "day" | "week" | "month";

export const PERIOD_KINDS: {id: PeriodKind; label: string}[] = [
  {id: "day", label: "День"},
  {id: "week", label: "Неделя"},
  {id: "month", label: "Месяц"},
];

export function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function todayLocal(): string {
  return isoOf(new Date());
}

export function parseIso(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12);
}

export function isIsoDate(s: string | null | undefined): s is string {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parseIso(s).getTime());
}

export function periodRange(kind: PeriodKind, iso: string): {from: string; to: string} {
  const d = parseIso(iso);
  if (kind === "day") return {from: iso, to: iso};
  if (kind === "week") {
    const shift = (d.getDay() + 6) % 7; // понедельник = 0
    const from = new Date(d.getFullYear(), d.getMonth(), d.getDate() - shift, 12);
    const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 6, 12);
    return {from: isoOf(from), to: isoOf(to)};
  }
  const from = new Date(d.getFullYear(), d.getMonth(), 1, 12);
  const to = new Date(d.getFullYear(), d.getMonth() + 1, 0, 12);
  return {from: isoOf(from), to: isoOf(to)};
}

/** Сдвиг на один период; для месяца — на тот же день следующего/прошлого месяца (с обрезкой по концу). */
export function shiftPeriod(kind: PeriodKind, iso: string, step: number): string {
  const d = parseIso(iso);
  if (kind === "day") return isoOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + step, 12));
  if (kind === "week") return isoOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * step, 12));
  const first = new Date(d.getFullYear(), d.getMonth() + step, 1, 12);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return isoOf(new Date(first.getFullYear(), first.getMonth(), Math.min(d.getDate(), last), 12));
}

export function inPeriod(kind: PeriodKind, iso: string, day: string): boolean {
  const r = periodRange(kind, iso);
  return day >= r.from && day <= r.to;
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** «28 ноября» */
export function dayMonth(iso: string): string {
  return parseIso(iso).toLocaleDateString("ru-RU", {day: "numeric", month: "long"});
}

/** «28 ноября, суббота» / «23–29 ноября» / «Ноябрь 2026» */
export function periodLabel(kind: PeriodKind, iso: string): string {
  const d = parseIso(iso);
  if (kind === "day") return `${dayMonth(iso)}, ${d.toLocaleDateString("ru-RU", {weekday: "long"})}`;
  if (kind === "month") return `${cap(d.toLocaleDateString("ru-RU", {month: "long"}))} ${d.getFullYear()}`;
  const {from, to} = periodRange(kind, iso);
  const a = parseIso(from);
  const b = parseIso(to);
  if (a.getMonth() === b.getMonth()) return `${a.getDate()}–${dayMonth(to)}`;
  return `${dayMonth(from)} – ${dayMonth(to)}`;
}

/** Короткая подпись для заголовка итога: «28 ноября» / «23–29 ноября» / «Ноябрь 2026». */
export function periodShort(kind: PeriodKind, iso: string): string {
  return kind === "day" ? dayMonth(iso) : periodLabel(kind, iso);
}

export const RESULT_TITLE: Record<PeriodKind, string> = {day: "Итог дня", week: "Итог недели", month: "Итог месяца"};
export const MANAGERS_TITLE: Record<PeriodKind, string> = {day: "Менеджеры за день", week: "Менеджеры за неделю", month: "Менеджеры за месяц"};
export const EMPTY_TITLE: Record<PeriodKind, string> = {
  day: "В этот день выездов не было",
  week: "На этой неделе выездов не было",
  month: "В этом месяце выездов не было",
};
