// Мок-API: собирает ответы в форме docs/CONTRACT.md из учебных визитов seed.ts.
import type {
  BrokenMoment,
  Location,
  NamedRef,
  OverviewQuery,
  Settings,
  SettingsUpdate,
  ShiftRecording,
  Finding,
  ManagerDetail,
  ManagerRow,
  Memo,
  Overview,
  QuoteRef,
  Recording,
  RecordingStatus,
  RegulationResponse,
  Review,
  Segment,
  ShiftDetail,
  ShiftTotals,
  ShiftVisit,
  VisitDetail,
  VisitListItem,
  VisitListQuery,
} from "../api/types";
import catalog from "../../../backend/data/catalog.json";
import regulation from "../../../backend/data/regulation.json";

import {ApiError, withAdminCode} from "../api/client";
import {CLIENTS, MANAGERS, PATTERNS, RECORDINGS, SHIFTS, VIEWED, VISITS, VISIT_MANAGER, type SeedVisit} from "./seed";

/** Код администратора для образцов данных. На сервере — ADMIN_CODE из backend/.env. */
const MOCK_ADMIN_CODE = "1234";
function checkCode(code: string) {
  if (code !== MOCK_ADMIN_CODE) throw new ApiError("Нужен код администратора", 403);
}

const delay = <T,>(v: T, ms = 250): Promise<T> =>
  new Promise((r) => setTimeout(() => r(structuredClone(v)), ms));

const REG_CHECKLIST = regulation.checklist;
const reviews = new Map<number, Review>();
const memos: (Memo & {shift_id: number})[] = [];

// ── изменяемые списки: менеджеры и выезды ──
const managers: NamedRef[] = MANAGERS.map((m) => ({...m}));

type ShiftKind = "seed" | "archive" | "error" | "running" | "empty";
interface MockShift {
  id: number;
  date: string;
  location: string;
  district: string;
  manager_ids: number[];
  kind: ShiftKind;
  /** Только у архивных: итоговые цифры без подробностей. */
  archive?: {visits: number; applications: number; thinking: number; lost_seller: number; lost_external: number; top_reason: string};
}

const shifts: MockShift[] = SHIFTS.map((s) => ({
  id: s.id, date: s.date, location: s.location, district: s.district,
  manager_ids: s.id === 3 ? [3, 1] : [s.manager_id], kind: "seed" as ShiftKind,
}));
shifts.push(
  {id: 4, date: "2026-06-28", location: "СНТ «Лесная поляна»", district: "Ломоносовский район", manager_ids: [2], kind: "error"},
  {id: 5, date: "2026-11-27", location: "СНТ «Дружба»", district: "Гатчинский район", manager_ids: [3], kind: "running"},
  {id: 6, date: "2026-11-28", location: "СНТ «Ромашка»", district: "Всеволожский район", manager_ids: [1], kind: "empty"},
);
// Архив прошлых выездов: только итоги, чтобы проверить сортировку, отбор и постраничный вывод.
{
  const places = ["СНТ «Берёзка»", "СНТ «Ветеран»", "СНТ «Луч»", "СНТ «Мичуринец»", "СНТ «Надежда»", "СНТ «Озерки»", "СНТ «Радуга»", "СНТ «Северянка»"];
  const districts = ["Всеволожский район", "Гатчинский район", "Ломоносовский район", "Тосненский район"];
  const reasons = ["Дорогой первый платёж", "Живут только в сезон, не хотят платить зимой", "Нет технической возможности по адресу", "Есть другой интернет или предложение дешевле"];
  for (let i = 0; i < 24; i++) {
    const visits = 6 + ((i * 7) % 9);
    const apps = (i * 3) % 4;
    const lostSeller = Math.min(visits - apps, (i * 3) % 6);
    const month = 5 + Math.floor(i / 6);
    shifts.push({
      id: 100 + i,
      date: `2026-${String(month).padStart(2, "0")}-${String(1 + ((i * 4) % 27)).padStart(2, "0")}`,
      location: places[i % places.length],
      district: districts[i % districts.length],
      manager_ids: [1 + (i % 3)],
      kind: "archive",
      archive: {visits, applications: apps, thinking: Math.max(0, visits - apps - 2), lost_seller: lostSeller, lost_external: visits - apps - lostSeller, top_reason: reasons[i % reasons.length]},
    });
  }
}

function shiftOf(id: number): MockShift {
  const s = shifts.find((x) => x.id === id);
  if (!s) throw new ApiError("Выезд не найден", 404);
  return s;
}

function managerRef(id: number): NamedRef {
  return managers.find((m) => m.id === id) ?? {id, name: "Менеджер удалён"};
}

// ── звук для визитов с audio=true: тихий WAV, чтобы проверять перемотку без сервера ──
const audioUrls = new Map<number, string>();
function silentWav(seconds: number): string {
  const rate = 8000;
  const n = Math.ceil(seconds * rate);
  const buf = new ArrayBuffer(44 + n);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + n, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  w(36, "data"); v.setUint32(40, n, true);
  new Uint8Array(buf, 44).fill(128);
  return URL.createObjectURL(new Blob([buf], {type: "audio/wav"}));
}

// ── сборка реплик с таймкодами ──
interface Built {
  seed: SeedVisit;
  segments: Segment[];
  base: number; // глобальный idx первой реплики визита в записи выезда
  end: number;
  findings: Finding[];
}

const built = new Map<number, Built>();
{
  const nextIdx = new Map<number, number>();
  for (const v of VISITS) {
    const base = nextIdx.get(v.shift_id) ?? 0;
    let t = v.start;
    const segments: Segment[] = v.lines.map(([role, text], i) => {
      const words = text.split(/\s+/).length;
      const dur = Math.max(2.2, words * 0.42);
      const s = {idx: base + i, start_sec: +t.toFixed(1), end_sec: +(t + dur).toFixed(1), role, text, low_confidence: false};
      t += dur + 0.7;
      return s;
    });
    // одна неразборчивая реплика для демонстрации
    if (v.id === 7) segments[7].low_confidence = true;
    nextIdx.set(v.shift_id, base + v.lines.length + 2);
    const findings: Finding[] = v.findings.map((f, i) => ({
      id: v.id * 100 + i,
      kind: f.kind,
      code: f.code,
      severity: f.severity,
      title: f.title,
      segment_idx: base + f.at,
      start_sec: segments[f.at].start_sec,
      quote: f.quote,
      detail: f.detail,
      fix: f.fix ?? null,
      source_url: f.source_url ?? null,
      verdict: i === 2 && v.id === 4 ? "ai_corrected" : "ai_ok",
      review: "pending",
    }));
    built.set(v.id, {seed: v, segments, base, end: t, findings});
  }
}

function findingsOf(b: Built): Finding[] {
  return b.findings.map((f) => ({...f, review: reviews.get(f.id) ?? f.review}));
}

function scorePct(v: SeedVisit): number | null {
  const scores = Object.values(v.checklist).map((c) => c[0]).filter((s): s is number => s !== null);
  if (!scores.length) return null;
  return Math.round((scores.reduce((a, b) => a + b, 0) / (5 * scores.length)) * 100);
}

function managerOf(v: SeedVisit): NamedRef {
  return managerRef(VISIT_MANAGER[v.id] ?? shiftOf(v.shift_id).manager_ids[0]);
}

function visitDetail(id: number): VisitDetail {
  const b = built.get(id);
  if (!b) throw new Error("Визит не найден");
  const v = b.seed;
  const shift = shiftOf(v.shift_id);
  const seg = (local: number) => b.segments[local];
  const findings = findingsOf(b);
  if (v.audio && !audioUrls.has(id)) audioUrls.set(id, silentWav(b.end + 3));
  return {
    id: v.id,
    no: v.no,
    shift: {id: shift.id, date: shift.date, location: shift.location},
    manager: managerOf(v),
    media_url: v.audio ? audioUrls.get(id)! : null,
    start_sec: b.segments[0].start_sec,
    end_sec: b.segments[b.segments.length - 1].end_sec,
    outcome: v.outcome,
    contact_left: v.contact_left,
    summary: {headline: v.headline, agreed: v.agreed, next_step: v.next_step, client_profile: v.client_profile, seasonal: v.seasonal},
    refusal: v.refusal
      ? {
          reason_code: v.refusal.reason_code,
          reason_title: v.refusal.reason_title,
          cause: v.refusal.cause,
          explanation: v.refusal.explanation,
          finding_id: v.refusal.finding !== undefined ? findings[v.refusal.finding].id : null,
        }
      : null,
    checklist: REG_CHECKLIST.map((item) => {
      const [score, comment, ev] = v.checklist[item.code] ?? [null, "", []];
      const doneCount = score === null ? 0 : Math.round((score / 5) * item.elements.length);
      return {
        code: item.code,
        title: item.title,
        mandatory: item.mandatory,
        score,
        comment,
        elements: item.elements.map((text, i) => ({
          text,
          done: i < doneCount,
          segment_idx: i < doneCount && ev[i] !== undefined ? seg(ev[i]).idx : null,
        })),
        evidence: ev.map((l) => ({segment_idx: seg(l).idx, start_sec: seg(l).start_sec, quote: seg(l).text})),
      };
    }),
    score_pct: scorePct(v),
    metrics: {manager_talk_share: v.metrics[0], longest_monologue_sec: v.metrics[1], open_questions: v.metrics[2]},
    stages: v.stages.map(([code, at]) => ({
      code,
      title: regulation.stages.find((s) => s.code === code)?.title ?? code,
      start_idx: seg(at).idx,
      start_sec: seg(at).start_sec,
    })),
    price_before_needs: v.price_before_needs,
    price_check: v.prices.map((p) => ({
      finding_id: null,
      segment_idx: seg(p.at).idx,
      start_sec: seg(p.at).start_sec,
      quote: p.quote,
      item: p.item,
      said: p.said,
      status: p.status,
      catalog_value: p.catalog_value,
      note: p.note,
      source_url: p.source_url,
      viewed_at: VIEWED,
    })),
    findings,
    segments: b.segments,
    client_name: CLIENTS[v.id]?.[0] ?? null,
    client_short: CLIENTS[v.id]?.[1] ?? null,
    is_training: true,
  };
}

function shiftVisitRow(b: Built): ShiftVisit {
  const v = b.seed;
  return {
    id: v.id,
    no: v.no,
    start_sec: b.segments[0].start_sec,
    duration_sec: Math.round(b.end - v.start),
    manager: managerOf(v).name,
    outcome: v.outcome,
    headline: v.headline,
    reason_title: v.refusal?.reason_title ?? null,
    cause: v.refusal?.cause ?? null,
    score_pct: scorePct(v),
    red_errors: findingsOf(b).filter((f) => f.kind === "error" && f.severity === "red" && f.review !== "rejected").length,
    contact_left: v.contact_left,
    manager_id: managerOf(v).id,
    client_name: CLIENTS[v.id]?.[0] ?? null,
    client_short: CLIENTS[v.id]?.[1] ?? null,
    outcome_title: {application: "Оформлена заявка", thinking: "Ушёл подумать", not_fit: "Не подошли условия"}[v.outcome],
  };
}

function totalsOf(list: Built[]): ShiftTotals {
  const n = list.length;
  const apps = list.filter((b) => b.seed.outcome === "application").length;
  const cause = (c: string[]) => list.filter((b) => b.seed.refusal && c.includes(b.seed.refusal.cause)).length;
  const external = cause(["external"]);
  const scores = list.map((b) => scorePct(b.seed)).filter((s): s is number => s !== null);
  return {
    visits: n,
    applications: apps,
    thinking: list.filter((b) => b.seed.outcome === "thinking").length,
    not_fit: list.filter((b) => b.seed.outcome === "not_fit").length,
    conversion_pct: n ? Math.round((apps / n) * 100) : 0,
    lost_seller: cause(["seller", "mixed"]),
    lost_external: external,
    lost_unknown: cause(["unknown"]),
    winnable_conversion_pct: n - external ? Math.round((apps / (n - external)) * 100) : 0,
    avg_score_pct: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
  };
}

function ref(b: Built, f: Finding): QuoteRef {
  return {visit_id: b.seed.id, visit_no: b.seed.no, finding_id: f.id, segment_idx: f.segment_idx, start_sec: f.start_sec, quote: f.quote, manager: managerOf(b.seed).name};
}

function managerRows(list: Built[]): ManagerRow[] {
  const byManager = new Map<number, Built[]>();
  for (const b of list) {
    const m = managerOf(b.seed).id;
    byManager.set(m, [...(byManager.get(m) ?? []), b]);
  }
  return [...byManager.entries()].map(([id, items]) => {
    const t = totalsOf(items);
    const errs = new Map<string, number>();
    items.forEach((b) => findingsOf(b).filter((f) => f.kind === "error" && f.review !== "rejected").forEach((f) => errs.set(f.title, (errs.get(f.title) ?? 0) + 1)));
    const top = [...errs.entries()].sort((a, b) => b[1] - a[1])[0];
    return {
      id,
      name: managerRef(id).name,
      visits: t.visits,
      applications: t.applications,
      conversion_pct: t.conversion_pct,
      winnable_conversion_pct: t.winnable_conversion_pct,
      avg_score_pct: t.avg_score_pct,
      talk_share: Math.round(items.reduce((a, b) => a + b.seed.metrics[0], 0) / items.length),
      top_error: top ? top[0] : null,
    };
  });
}

function groupPractices(list: Built[]) {
  const map = new Map<string, {title: string; worked: number; of: number; examples: QuoteRef[]}>();
  for (const b of list) {
    b.seed.findings.forEach((sf, i) => {
      if (sf.kind !== "practice") return;
      const f = findingsOf(b)[i];
      if (f.review === "rejected") return;
      const key = sf.topic ?? sf.title;
      const g = map.get(key) ?? {title: key, worked: 0, of: 0, examples: []};
      g.of += 1;
      if (sf.worked) g.worked += 1;
      g.examples.push(ref(b, f));
      map.set(key, g);
    });
  }
  return [...map.values()].sort((a, b) => b.worked - a.worked);
}

function shiftDetail(id: number): ShiftDetail {
  const shift = shiftOf(id);
  const list = [...built.values()].filter((b) => b.seed.shift_id === id);

  const reasons = new Map<string, ShiftDetail["reasons"][number]>();
  const questions = new Map<string, ShiftDetail["questions"][number]>();
  const competitors: ShiftDetail["competitors"] = [];
  const broken: BrokenMoment[] = [];

  for (const b of list) {
    const fs = findingsOf(b);
    const r = b.seed.refusal;
    if (r) {
      const g = reasons.get(r.reason_code) ?? {reason_code: r.reason_code, title: r.reason_title, count: 0, seller: 0, external: 0, examples: []};
      g.count += 1;
      if (r.cause === "seller" || r.cause === "mixed") g.seller += 1;
      if (r.cause === "external") g.external += 1;
      const f = r.finding !== undefined ? fs[r.finding] : fs.find((x) => x.kind === "refusal") ?? fs[0];
      if (f) g.examples.push(ref(b, f));
      reasons.set(r.reason_code, g);
    }
    b.seed.findings.forEach((sf, i) => {
      const f = fs[i];
      if (f.review === "rejected") return;
      // Один момент на потерянный визит: первая грубая ошибка в визите без заявки.
      if (sf.kind === "error" && sf.severity === "red" && b.seed.outcome !== "application" && !broken.some((x) => x.visit_id === b.seed.id)) {
        broken.push({visit_id: b.seed.id, visit_no: b.seed.no, finding_id: f.id, title: f.title, quote: f.quote, start_sec: f.start_sec, segment_idx: f.segment_idx, fix: f.fix, manager: managerOf(b.seed).name, review: f.review});
      }
      if (sf.kind === "question" && sf.topic) {
        const g = questions.get(sf.topic) ?? {topic: sf.topic, count: 0, answered_full: 0, answered_partial: 0, answered_none: 0, examples: []};
        g.count += 1;
        if (sf.answered === "full") g.answered_full += 1;
        else if (sf.answered === "partial") g.answered_partial += 1;
        else g.answered_none += 1;
        g.examples.push(ref(b, f));
        questions.set(sf.topic, g);
      }
      if (sf.kind === "competitor" && sf.competitor) {
        competitors.push({name: sf.competitor.name, mentions: 1, prices: [sf.competitor.price], examples: [ref(b, f)]});
      }
    });
  }

  const recs = recordingsOfShift(id);
  return {
    shift: {id: shift.id, date: shift.date, location: shift.location, district: shift.district, is_training: shift.kind !== "empty", managers: shift.manager_ids.map(managerRef)},
    status: recs.some((r) => r.status === "error") ? "error" : recs.some((r) => r.status !== "done") ? "processing" : recs.length ? "done" : "empty",
    recordings: recs,
    totals: totalsOf(list),
    visits: list.map(shiftVisitRow),
    reasons: [...reasons.values()].sort((a, b) => b.count - a.count),
    broken_moments: broken,
    observations: id === 2 ? [
      {title: "Менеджер торопится к цене", detail: "В половине разговоров сумма прозвучала в первые 20 секунд, ещё до вопросов о семье.", visit_ids: [4, 5], finding_ids: [], source: "ai"},
      {title: "Посетители приходят парами", detail: "Решение часто откладывают, чтобы посоветоваться с супругом, — стоит предлагать расчёт с собой.", visit_ids: [4, 7], finding_ids: [], source: "ai"},
    ] : [],
    patterns: (PATTERNS[id] ?? []).map((p) => ({
      ...p,
      kind: ({seller: "error", demand: "question", external: "reason"} as const)[p.tone],
      count: p.visit_ids.length,
      total: list.length,
      share_pct: list.length ? Math.round((p.visit_ids.length / list.length) * 100) : 0,
      finding_ids: p.visit_ids.flatMap((vid) => findingsOf(built.get(vid)!).filter((f) => f.kind === "error").map((f) => f.id)),
    })),
    questions: [...questions.values()].sort((a, b) => b.count - a.count),
    practices: groupPractices(list),
    competitors,
    managers: managerRows(list),
    memos: memos.filter((m) => m.shift_id === id),
  };
}

function shiftRow(s: MockShift) {
  const list = [...built.values()].filter((b) => b.seed.shift_id === s.id);
  const st = totalsOf(list);
  const reasonsCount = new Map<string, number>();
  list.forEach((b) => b.seed.refusal && reasonsCount.set(b.seed.refusal.reason_title, (reasonsCount.get(b.seed.refusal.reason_title) ?? 0) + 1));
  const top = [...reasonsCount.entries()].sort((a, b) => b[1] - a[1])[0];
  const recs = recordingsOfShift(s.id);
  const a = s.archive;
  const visits = a ? a.visits : st.visits;
  const apps = a ? a.applications : st.applications;
  return {
    id: s.id, date: s.date, location: s.location, district: s.district,
    managers: s.manager_ids.map(managerRef),
    visits, applications: apps,
    conversion_pct: visits ? Math.round((apps / visits) * 100) : 0,
    thinking: a ? a.thinking : st.thinking,
    not_fit: a ? visits - apps - a.thinking : st.not_fit,
    lost_seller: a ? a.lost_seller : st.lost_seller,
    lost_external: a ? a.lost_external : st.lost_external,
    top_reason: a ? a.top_reason : top ? top[0] : null,
    status: recs.some((r) => r.status === "error") ? "error" : recs.some((r) => r.status !== "done") ? "processing" : recs.length || a ? "done" : "empty",
    recordings: a ? 1 : recs.length,
    error: recs.find((r) => r.status === "error")?.error ?? null,
    is_training: s.kind !== "empty",
  };
}

function overview(q: OverviewQuery = {}): Overview {
  let rows = shifts.map(shiftRow);
  if (q.from) rows = rows.filter((r) => r.date >= q.from!);
  if (q.to) rows = rows.filter((r) => r.date <= q.to!);
  if (q.manager_id) rows = rows.filter((r) => r.managers.some((m) => m.id === Number(q.manager_id)));
  if (q.q) rows = rows.filter((r) => r.location.toLowerCase().includes(q.q!.toLowerCase().trim()));
  const key = {date: "date", visits: "visits", conversion: "conversion_pct", lost_seller: "lost_seller"}[q.sort ?? "date"] as "date" | "visits" | "conversion_pct" | "lost_seller";
  const dir = q.order === "asc" ? 1 : -1;
  rows.sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : b.id - a.id) * dir);
  const sum = (k: "visits" | "applications" | "lost_seller" | "lost_external") => rows.reduce((acc, r) => acc + r[k], 0);
  const visits = sum("visits");
  const offset = Number(q.offset ?? 0);
  const limit = Number(q.limit ?? 20);
  const shiftIds = new Set(rows.map((r) => r.id));
  const reasons = new Map<string, NonNullable<Overview["reasons"]>[number]>();
  for (const {seed} of built.values()) {
    if (!shiftIds.has(seed.shift_id) || seed.outcome === "application" || !seed.refusal) continue;
    const {reason_code, reason_title} = seed.refusal;
    const entry = reasons.get(reason_code) ?? {reason_code, title: reason_title, count: 0};
    entry.count += 1;
    reasons.set(reason_code, entry);
  }
  return {
    totals: {shifts: rows.length, visits, applications: sum("applications"), conversion_pct: visits ? Math.round((sum("applications") / visits) * 100) : 0, lost_seller: sum("lost_seller"), lost_external: sum("lost_external"), lost_unknown: 0},
    total_shifts: rows.length,
    shifts: rows.slice(offset, offset + limit),
    trend: rows.filter((r) => r.visits).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id).slice(-12)
      .map(({id, date, location, conversion_pct}) => ({id, date, location, conversion_pct})),
    reasons: [...reasons.values()].sort((a, b) => b.count - a.count),
  };
}

function visitList(query: VisitListQuery) {
  const search = query.q?.trim().toLowerCase();
  const matching = shifts.filter((s) =>
    (!query.shift_id || s.id === query.shift_id) &&
    (!query.shift_manager_id || s.manager_ids.includes(query.shift_manager_id)) &&
    (!search || s.location.toLowerCase().includes(search)) &&
    (!query.from || s.date >= query.from) && (!query.to || s.date <= query.to));
  const matchingShifts = new Map(matching.map((s) => [s.id, s]));
  const visits: VisitListItem[] = [];
  for (const b of built.values()) {
    const {seed} = b;
    const shift = matchingShifts.get(seed.shift_id);
    if (!shift || (query.manager_id && managerOf(seed).id !== query.manager_id)) continue;
    const refused = seed.outcome !== "application";
    if (query.outcome && (query.outcome === "refusal" ? !refused : seed.outcome !== query.outcome)) continue;
    const reason = refused ? seed.refusal : undefined;
    if (query.reason && reason?.reason_code !== query.reason) continue;
    const cause = reason?.cause ?? "unknown";
    if (query.cause && (!refused || (query.cause !== cause && !(query.cause === "seller" && cause === "mixed")))) continue;
    visits.push({...shiftVisitRow(b), manager: managerOf(seed), shift_id: shift.id, date: shift.date, location: shift.location});
  }
  visits.sort((a, b) => b.date.localeCompare(a.date) || b.shift_id - a.shift_id || b.no - a.no);
  const offset = Math.max(0, query.offset ?? 0);
  const limit = Math.max(1, Math.min(200, query.limit ?? 50));
  return {total: visits.length, visits: visits.slice(offset, offset + limit)};
}

function managerDetail(id: number): ManagerDetail {
  const m = managers.find((x) => x.id === id);
  if (!m) throw new ApiError("Менеджер не найден", 404);
  const list = [...built.values()].filter((b) => managerOf(b.seed).id === id);
  const errs = new Map<string, {code: string; title: string; count: number; examples: QuoteRef[]}>();
  list.forEach((b) => findingsOf(b).filter((f) => f.kind === "error" && f.review !== "rejected").forEach((f) => {
    const code = f.code ?? f.title;
    const g = errs.get(code) ?? {code, title: f.title, count: 0, examples: [] as QuoteRef[]};
    g.count += 1;
    g.examples.push(ref(b, f));
    errs.set(code, g);
  }));
  return {
    manager: m,
    shifts: shifts
      .filter((sh) => sh.manager_ids.includes(id))
      .map((sh) => {
        const r = shiftRow(sh);
        const t = totalsOf([...built.values()].filter((b) => b.seed.shift_id === sh.id && managerOf(b.seed).id === id));
        const own = sh.kind === "archive" ? r : {...r, visits: t.visits, applications: t.applications, conversion_pct: t.conversion_pct, lost_seller: t.lost_seller, lost_external: t.lost_external};
        return {id: sh.id, date: sh.date, location: sh.location, district: sh.district, visits: own.visits, applications: own.applications, conversion_pct: own.conversion_pct, winnable_conversion_pct: own.visits - own.lost_external ? Math.round((own.applications / (own.visits - own.lost_external)) * 100) : 0, avg_score_pct: sh.kind === "archive" ? 40 + ((sh.id * 7) % 45) : t.avg_score_pct, lost_seller: own.lost_seller, lost_external: own.lost_external};
      })
      .sort((a, b) => b.date.localeCompare(a.date)),
    totals: totalsOf(list),
    checklist_avg: REG_CHECKLIST.map((c) => {
      const s = list.map((b) => b.seed.checklist[c.code]?.[0]).filter((x): x is number => x != null);
      return {code: c.code, title: c.title, avg_score: s.length ? +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(1) : null};
    }),
    top_errors: [...errs.values()].sort((a, b) => b.count - a.count),
    practices: groupPractices(list),
    visits: list.map((b) => {
      const s = shiftOf(b.seed.shift_id);
      return {...shiftVisitRow(b), shift_id: s.id, date: s.date, location: s.location};
    }),
  };
}

// ── записи: новая запись проходит шаги по таймеру ──
const STEPS: RecordingStatus[] = ["uploaded", "transcribing", "splitting", "analyzing", "verifying", "done"];
type MockRecording = Recording & {_born?: number};
const recordings: MockRecording[] = RECORDINGS.map((r) => ({
  id: r.id, shift_id: r.shift_id, manager_id: r.manager_id,
  manager: managerRef(r.manager_id).name,
  location: shiftOf(r.shift_id).location,
  source: r.source, kind: r.kind, media_url: null, duration_sec: r.duration_sec,
  status: r.status, error: null, created_at: r.created_at,
  visits: VISITS.filter((v) => v.shift_id === r.shift_id).map((v) => ({id: v.id, no: v.no})),
}));
recordings.push(
  {id: 4, shift_id: 4, manager_id: 2, manager: "Игорь Соколов", location: "СНТ «Лесная поляна»", source: "recorder", kind: "audio", media_url: null, duration_sec: 312, status: "error", error: "Не удалось расшифровать: запись слишком тихая. Попробуйте поставить микрофон ближе.", created_at: "2026-06-28T12:05:00", visits: []},
  {id: 5, shift_id: 5, manager_id: 3, manager: "Мария Орлова", location: "СНТ «Дружба»", source: "recorder", kind: "audio", media_url: null, duration_sec: 2410, status: "analyzing", error: null, progress: "3 из 8", created_at: "2026-11-27T17:20:00", visits: []},
);

function recordingsOfShift(shiftId: number): ShiftRecording[] {
  tickRecordings();
  return recordings
    .filter((r) => r.shift_id === shiftId)
    .map((r) => ({
      id: r.id,
      manager: r.manager_id ? managerRef(r.manager_id) : null,
      source: r.source, kind: r.kind, status: r.status, progress: r.progress ?? null, error: r.error,
      duration_sec: r.duration_sec, visits: r.visits?.length ?? 0, created_at: r.created_at, media_url: null,
    }));
}

function findOrCreateShift(location: string, date: string, district?: string, managerIds: number[] = []): MockShift {
  const name = location.trim();
  const found = shifts.find((x) => x.location.toLowerCase() === name.toLowerCase() && x.date === date);
  if (found) {
    managerIds.forEach((m) => found.manager_ids.includes(m) || found.manager_ids.push(m));
    return found;
  }
  const known = shifts.find((x) => x.location.toLowerCase() === name.toLowerCase());
  const s: MockShift = {id: Math.max(...shifts.map((x) => x.id)) + 1, date, location: name, district: district || known?.district || "", manager_ids: managerIds, kind: "empty"};
  shifts.push(s);
  return s;
}

function publicShift(s: MockShift) {
  return {id: s.id, date: s.date, location: s.location, district: s.district, managers: s.manager_ids.map(managerRef)};
}

let settingsState: Settings = {
  editable: true,
  stt: {provider: "nexara", base_url: "https://api.nexara.ru/v1", model: "whisper-1", has_key: true, key_hint: "7f2a"},
  llm: {provider: "openai", base_url: "https://polza.ai/api/v1", model: "anthropic/claude-haiku-5.5", verify_model: "google/gemini-3.8-flash", has_key: true, key_hint: "c91e"},
  limits: {daily_budget_rub: 500, spent_today_rub: 86.4, daily_recordings_limit: 30, max_upload_mb: 200, max_audio_minutes: 240},
};

function tickRecordings() {
  const now = Date.now();
  for (const r of recordings) {
    if (r._born && r.status !== "done" && r.status !== "error") {
      const step = Math.min(STEPS.length - 1, Math.floor((now - r._born) / 4000));
      r.status = STEPS[step];
    }
  }
}

function memoText(ids: number[]): string {
  const all = [...built.values()].flatMap((b) => findingsOf(b).map((f) => ({f, b})));
  const picked = all.filter(({f}) => ids.includes(f.id));
  const errors = picked.filter(({f}) => f.kind === "error");
  const good = picked.filter(({f}) => f.kind === "practice");
  const qs = picked.filter(({f}) => f.kind === "question");
  const lines: string[] = ["Памятка команде по итогам выезда", ""];
  if (errors.length) {
    lines.push("Чего не делаем:");
    errors.forEach(({f}) => lines.push(`— ${f.title}. Как надо: ${f.fix ?? "см. регламент"}`));
    lines.push("");
  }
  if (qs.length) {
    lines.push("Что спрашивают жители и как отвечать:");
    qs.forEach(({f}) => lines.push(`— «${f.quote}» — ${f.detail}`));
    lines.push("");
  }
  if (good.length) {
    lines.push("Что работает:");
    good.forEach(({f, b}) => lines.push(`— ${f.title} (${managerOf(b.seed).name}): «${f.quote}»`));
    lines.push("");
  }
  lines.push("Помните: минимальный вход — 5 900 ₽ со своим роутером, на сезон — абонемент на 180 дней за 9 000 ₽.");
  return lines.join("\n");
}

function wrap<T>(fn: () => T, ms?: number): Promise<T> {
  try {
    return delay(fn(), ms);
  } catch (e) {
    return new Promise((_, rej) => setTimeout(() => rej(e), 200));
  }
}

export const mockApi = {
  overview: (q?: OverviewQuery) => wrap(() => overview(q)),
  visits: (query: VisitListQuery) => wrap(() => visitList(query)),
  createShift: (body: {location_name: string; district?: string; date: string; manager_ids: number[]}) =>
    wrap(() => {
      if (!body.location_name?.trim()) throw new ApiError("Укажите СНТ", 400);
      return publicShift(findOrCreateShift(body.location_name, body.date, body.district, body.manager_ids));
    }, 400),
  updateShift: (id: number, body: {location_name: string; district?: string; date: string; manager_ids: number[]}) =>
    wrap(() => {
      const s = shiftOf(id);
      Object.assign(s, {location: body.location_name, district: body.district ?? s.district, date: body.date, manager_ids: body.manager_ids});
      return publicShift(s);
    }),
  deleteShift: (id: number) =>
    withAdminCode((code) =>
      wrap(() => {
        checkCode(code);
        const i = shifts.findIndex((x) => x.id === id);
        if (i < 0) throw new ApiError("Выезд не найден", 404);
        shifts.splice(i, 1);
        return {ok: true};
      }),
    ),
  locations: () =>
    wrap((): Location[] => {
      const map = new Map<string, Location>();
      shifts.forEach((s) => {
        const l = map.get(s.location) ?? {id: map.size + 1, name: s.location, district: s.district, shifts: 0};
        l.shifts += 1;
        map.set(s.location, l);
      });
      return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "ru"));
    }),
  createManager: (name: string) =>
    wrap(() => {
      if (!name.trim()) throw new ApiError("Укажите имя", 400);
      const m = {id: Math.max(...managers.map((x) => x.id)) + 1, name: name.trim()};
      managers.push(m);
      return m;
    }, 300),
  updateManager: (id: number, name: string) =>
    wrap(() => {
      const m = managers.find((x) => x.id === id);
      if (!m) throw new ApiError("Менеджер не найден", 404);
      m.name = name;
      return m;
    }),
  deleteManager: (id: number) =>
    withAdminCode((code) =>
      wrap(() => {
        checkCode(code);
        if ([...built.values()].some((b) => managerOf(b.seed).id === id)) throw new ApiError("У менеджера есть визиты — удалить нельзя", 409);
        const i = managers.findIndex((x) => x.id === id);
        if (i < 0) throw new ApiError("Менеджер не найден", 404);
        managers.splice(i, 1);
        shifts.forEach((s) => (s.manager_ids = s.manager_ids.filter((x) => x !== id)));
        return {ok: true};
      }),
    ),
  deleteRecording: (id: number) =>
    withAdminCode((code) =>
      wrap(() => {
        checkCode(code);
        const i = recordings.findIndex((x) => x.id === id);
        if (i < 0) throw new ApiError("Запись не найдена", 404);
        recordings.splice(i, 1);
        return {ok: true};
      }),
    ),
  saveSettings: (body: SettingsUpdate) =>
    withAdminCode((code) =>
      wrap(() => {
        checkCode(code);
        const next = structuredClone(settingsState);
        for (const part of ["stt", "llm"] as const) {
          const upd = body[part];
          if (!upd) continue;
          const {api_key, ...rest} = upd;
          Object.assign(next[part], rest);
          if (api_key) Object.assign(next[part], {has_key: true, key_hint: api_key.slice(-4)});
        }
        if (body.limits) next.limits = {...next.limits!, ...body.limits};
        settingsState = next;
        return settingsState;
      }, 500),
    ),
  sendMemo: () => withAdminCode((code) => wrap(() => (checkCode(code), {ok: true, channels: ["telegram"]}))),
  checkAdmin: () => withAdminCode((code) => wrap(() => (checkCode(code), {ok: true}))),
  shift: (id: number) => wrap(() => shiftDetail(id)),
  visit: (id: number) => wrap(() => visitDetail(id)),
  review: (id: number, review: Review) =>
    wrap(() => {
      reviews.set(id, review);
      const b = [...built.values()].find((x) => x.findings.some((f) => f.id === id));
      if (!b) throw new Error("Находка не найдена");
      return findingsOf(b).find((f) => f.id === id)!;
    }, 300),
  createMemo: (shiftId: number, ids: number[]) =>
    wrap(() => {
      const m = {id: memos.length + 1, shift_id: shiftId, created_at: new Date().toISOString(), finding_ids: ids, text: memoText(ids)};
      memos.unshift(m);
      return m;
    }, 900),
  updateMemo: (id: number, text: string) =>
    wrap(() => {
      const m = memos.find((x) => x.id === id);
      if (!m) throw new Error("Памятка не найдена");
      m.text = text;
      return m;
    }),
  managers: () =>
    wrap(() => {
      const rows = managerRows([...built.values()]);
      // Новые менеджеры без визитов тоже видны в таблице.
      managers.forEach((m) => rows.some((r) => r.id === m.id) || rows.push({id: m.id, name: m.name, visits: 0, applications: 0, conversion_pct: 0, winnable_conversion_pct: 0, avg_score_pct: null, talk_share: null, top_error: null}));
      return rows;
    }),
  manager: (id: number) => wrap(() => managerDetail(id)),
  regulation: () => wrap(() => ({regulation, catalog}) as unknown as RegulationResponse),
  recordings: () =>
    wrap(() => {
      tickRecordings();
      return [...recordings].sort((a, b) => b.created_at.localeCompare(a.created_at)).map(({_born, ...r}) => r);
    }, 150),
  uploadRecording: (form: FormData) =>
    wrap(() => {
      const file = form.get("file") as File | null;
      const managerId = Number(form.get("manager_id")) || null;
      const shiftId = Number(form.get("shift_id")) || null;
      const shift = shiftId
        ? shiftOf(shiftId)
        : findOrCreateShift(String(form.get("location_name") ?? ""), String(form.get("date") ?? new Date().toISOString().slice(0, 10)), undefined, managerId ? [managerId] : []);
      if (managerId && !shift.manager_ids.includes(managerId)) shift.manager_ids.push(managerId);
      if (shift.kind === "empty") shift.kind = "running";
      const r: MockRecording = {
        id: Math.max(...recordings.map((x) => x.id)) + 1, shift_id: shift.id, manager_id: managerId,
        manager: managerId ? managerRef(managerId).name : null,
        location: shift.location,
        source: "recorder",
        kind: file && /\.(json|txt)$/i.test(file.name) ? "transcript" : "audio",
        media_url: null, duration_sec: null, status: "uploaded", error: null,
        created_at: new Date().toISOString(), visits: [], _born: Date.now(),
      };
      recordings.push(r);
      const {_born, ...rest} = r;
      return rest;
    }, 700),
  reprocess: (id: number) =>
    wrap(() => {
      const r = recordings.find((x) => x.id === id);
      if (!r) throw new Error("Запись не найдена");
      r.status = "uploaded";
      r.error = null;
      r._born = Date.now();
      const {_born, ...rest} = r;
      return rest;
    }),
  settings: () => wrap(() => settingsState),
  testSettings: () =>
    wrap(() => ({stt: {ok: true, message: "Расшифровка работает"}, llm: {ok: false, error: "Модель не ответила за 30 секунд"}}), 1200),
};
