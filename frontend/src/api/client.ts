import type {DayReport, 
  Finding,
  Location,
  NamedRef,
  OverviewQuery,
  SettingsUpdate,
  Signals,
  VisitListItem,
  VisitListQuery,
  ManagerDetail,
  ManagerRow,
  Memo,
  Overview,
  Recording,
  RegulationResponse,
  Review,
  Settings,
  SettingsTestResult,
  ShiftDetail,
  VisitDetail,
} from "./types";

/** Начало адреса, под которым открыт кабинет ("" или "/skynet"). */
export const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

/** Добавляет начало адреса к путям сервера: /api/… и /media/…. */
export function withBase(path: string): string {
  return path.startsWith("/") ? BASE + path : path;
}


export const USE_MOCKS = import.meta.env.VITE_USE_MOCKS === "1";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(withBase(path), init);
  } catch {
    throw new ApiError("Сервер не отвечает. Проверьте, что он запущен.", 0);
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const msg =
      body && typeof body === "object" && "error" in body
        ? String((body as {error: unknown}).error)
        : body && typeof body === "object" && "detail" in body
          ? String((body as {detail: unknown}).detail)
          : `Сервер вернул ошибку ${res.status}`;
    throw new ApiError(msg, res.status);
  }
  if (body === null) throw new ApiError("Сервер прислал пустой или непонятный ответ", res.status);
  return body as T;
}

function json(method: string, data: unknown): RequestInit {
  return {method, headers: {"Content-Type": "application/json"}, body: JSON.stringify(data)};
}

/** Менеджеры приходят объектами {id, name}; старый сервер отдавал только имена — приводим к одному виду. */
export function refs(list: (NamedRef | string)[] | undefined | null): {id: number | null; name: string}[] {
  return (list ?? []).map((m) => (typeof m === "string" ? {id: null, name: m} : m));
}

/* ───────────── Код администратора ─────────────
 * Опасные действия (PUT /api/settings, все DELETE) требуют заголовок X-Admin-Code.
 * Код спрашиваем один раз в окне (его рисует AdminCodeProvider), держим в sessionStorage,
 * при ответе 403 спрашиваем снова. */
const ADMIN_KEY = "skynet.admin-code";
type AdminPrompt = (message?: string) => Promise<string | null>;
let adminPrompt: AdminPrompt | null = null;

export function setAdminPrompt(fn: AdminPrompt | null) {
  adminPrompt = fn;
}

function storedCode(): string | null {
  try {
    return sessionStorage.getItem(ADMIN_KEY);
  } catch {
    return null;
  }
}

function storeCode(code: string | null) {
  try {
    if (code) sessionStorage.setItem(ADMIN_KEY, code);
    else sessionStorage.removeItem(ADMIN_KEY);
  } catch {
    /* без хранилища спросим ещё раз в следующий раз */
  }
}

/** Выполняет действие с кодом администратора: спрашивает код, при 403 спрашивает снова.
 *  Отмена окна — ApiError со статусом 0 и текстом «Действие отменено». */
export async function withAdminCode<T>(run: (code: string) => Promise<T>): Promise<T> {
  let code = storedCode();
  let message: string | undefined;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (!code) {
      if (!adminPrompt) throw new ApiError("Нужен код администратора", 403);
      code = await adminPrompt(message);
      if (!code) throw new ApiError("Действие отменено", 0);
    }
    try {
      const res = await run(code);
      storeCode(code);
      return res;
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) {
        storeCode(null);
        // Изменение выключено на сервере — спрашивать код бессмысленно.
        if (/отключено/i.test(e.message)) throw e;
        code = null;
        message = /нужен код/i.test(e.message) ? "Код не подошёл. Попробуйте ещё раз." : e.message;
        continue;
      }
      throw e;
    }
  }
  throw new ApiError("Код не подошёл", 403);
}

export function adminRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  return withAdminCode((code) => {
    // В заголовке HTTP допустимы только латинские символы: русская раскладка — частая причина «не подошло».
    if (/[^\x20-\x7e]/.test(code)) {
      return Promise.reject(new ApiError("Код не подошёл: в нём есть русские буквы или знаки — проверьте раскладку клавиатуры.", 403));
    }
    const headers = new Headers(init.headers);
    headers.set("X-Admin-Code", code);
    return request<T>(path, {...init, headers});
  });
}

function query(q: OverviewQuery | undefined): string {
  if (!q) return "";
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const str = p.toString();
  return str ? `?${str}` : "";
}

export interface ShiftInput {
  location_name: string;
  district?: string;
  date: string;
  manager_ids: number[];
}

type Api = {
  overview(q?: OverviewQuery): Promise<Overview>;
  visits(q: VisitListQuery): Promise<{total: number; visits: VisitListItem[]}>;
  signals(q?: {from?: string; to?: string; district?: string; manager_id?: number; q?: string}): Promise<Signals>;
  dayReport(q: {from: string; to: string; manager_id?: number; q?: string; refresh?: string}): Promise<DayReport>;
  createShift(body: ShiftInput): Promise<{id: number; date: string; location: string; district: string; managers: NamedRef[]}>;
  updateShift(id: number, body: ShiftInput): Promise<unknown>;
  deleteShift(id: number): Promise<unknown>;
  locations(): Promise<Location[]>;
  createManager(name: string): Promise<NamedRef>;
  updateManager(id: number, name: string): Promise<NamedRef>;
  deleteManager(id: number): Promise<unknown>;
  deleteRecording(id: number): Promise<unknown>;
  saveSettings(body: SettingsUpdate): Promise<Settings>;
  checkAdmin(): Promise<{ok: boolean}>;
  sendMemo(id: number): Promise<{ok: boolean; channels?: string[]}>;
  shift(id: number): Promise<ShiftDetail>;
  visit(id: number): Promise<VisitDetail>;
  review(findingId: number, review: Review, note?: string): Promise<Finding>;
  setVisitReason(visitId: number, reasonCode: string | null): Promise<{ok: boolean}>;
  createMemo(shiftId: number, findingIds: number[]): Promise<Memo>;
  updateMemo(memoId: number, text: string): Promise<Memo>;
  managers(): Promise<ManagerRow[]>;
  manager(id: number, q?: {from?: string; to?: string}): Promise<ManagerDetail>;
  regulation(): Promise<RegulationResponse>;
  recordings(): Promise<Recording[]>;
  uploadRecording(form: FormData): Promise<Recording>;
  reprocess(id: number): Promise<Recording>;
  settings(): Promise<Settings>;
  testSettings(): Promise<SettingsTestResult>;
};

// Сервер может вернуть список как массив или обёрнутым в объект — принимаем оба вида.
function unwrapList<T>(body: unknown, key: string): T[] {
  if (Array.isArray(body)) return body as T[];
  if (body && typeof body === "object" && Array.isArray((body as Record<string, unknown>)[key])) {
    return (body as Record<string, T[]>)[key];
  }
  return [];
}

const realApi: Api = {
  overview: (q) => request(`/api/overview${query(q)}`),
  visits: (q) => request(`/api/visits${query(q as OverviewQuery)}`),
  signals: (q) => request(`/api/signals${query(q as OverviewQuery)}`),
  dayReport: (q) => request(`/api/day-report${query(q as OverviewQuery)}`),
  createShift: (body) => request("/api/shifts", json("POST", body)),
  updateShift: (id, body) => request(`/api/shifts/${id}`, json("PUT", body)),
  deleteShift: (id) => adminRequest(`/api/shifts/${id}`, {method: "DELETE"}),
  locations: async () => unwrapList<Location>(await request("/api/locations"), "locations"),
  createManager: (name) => request("/api/managers", json("POST", {name})),
  updateManager: (id, name) => request(`/api/managers/${id}`, json("PUT", {name})),
  deleteManager: (id) => adminRequest(`/api/managers/${id}`, {method: "DELETE"}),
  deleteRecording: (id) => adminRequest(`/api/recordings/${id}`, {method: "DELETE"}),
  saveSettings: (body) => adminRequest("/api/settings", json("PUT", body)),
  checkAdmin: () => adminRequest("/api/admin/check", {method: "POST"}),
  sendMemo: (id) => adminRequest(`/api/memos/${id}/send`, {method: "POST"}),
  shift: (id) => request(`/api/shifts/${id}`),
  visit: (id) => request(`/api/visits/${id}`),
  setVisitReason: (visitId, reasonCode) => request(`/api/visits/${visitId}/reason`, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({reason_code: reasonCode})}),
  review: (id, review, note) => request(`/api/findings/${id}/review`, json("POST", {review, note})),
  createMemo: (shiftId, ids) => request(`/api/shifts/${shiftId}/memo`, json("POST", {finding_ids: ids})),
  updateMemo: (id, text) => request(`/api/memos/${id}`, json("PUT", {text})),
  managers: async () => unwrapList<ManagerRow>(await request("/api/managers"), "managers"),
  manager: (id, q) => request(`/api/managers/${id}${q?.from ? `?from=${q.from}&to=${q.to ?? q.from}` : ""}`),
  regulation: () => request("/api/regulation"),
  recordings: async () => unwrapList<Recording>(await request("/api/recordings"), "recordings"),
  uploadRecording: (form) => request("/api/recordings", {method: "POST", body: form}),
  reprocess: (id) => request(`/api/recordings/${id}/reprocess`, {method: "POST"}),
  settings: () => request("/api/settings"),
  testSettings: () => request("/api/settings/test", {method: "POST"}),
};

let mockApiPromise: Promise<Api> | null = null;
function getMockApi(): Promise<Api> {
  mockApiPromise ??= import("../mocks/api").then((m) => m.mockApi as unknown as Api);
  return mockApiPromise;
}

// Образцы данных подгружаются отдельным файлом и только при VITE_USE_MOCKS=1.
export const api: Api = new Proxy({} as Api, {
  get(_t, prop: keyof Api) {
    if (!USE_MOCKS) return realApi[prop];
    return (...args: unknown[]) =>
      getMockApi().then((m) => (m[prop] as (...a: unknown[]) => Promise<unknown>)(...args));
  },
});

/* ───────────── Четвёртая очередь (сборщик Б): точность разбора и подключения ───────────── */

export function getQuality(): Promise<import("./types").QualityResponse> {
  return request("/api/quality");
}

export async function getDeliveries(limit = 20): Promise<import("./types").Delivery[]> {
  return unwrapList<import("./types").Delivery>(await request(`/api/deliveries?limit=${limit}`), "deliveries");
}

/** Пробная отправка в канал. Требует код администратора. */
export function testIntegration(channel: "webhook" | "telegram"): Promise<{ok: boolean; status?: number | null; error?: string | null}> {
  return adminRequest("/api/integrations/test", json("POST", {channel}));
}

/** Сохранить часть настроек (тело той же формы, что GET /api/settings). Требует код администратора. */
export function putSettingsPartial(body: Record<string, unknown>): Promise<unknown> {
  return adminRequest("/api/settings", json("PUT", body));
}

/** Загрузить прайс или регламент файлом JSON как есть. Требует код администратора. */
export function uploadReferenceFile(kind: "catalog" | "regulation", text: string): Promise<import("./types").FileUploadResult> {
  return adminRequest(`/api/${kind}`, {method: "PUT", headers: {"Content-Type": "application/json"}, body: text});
}

/* ───────────── Регламент и прайс: версии и загрузка из файла (CONTRACT 14.3, сборщик Б) ───────────── */

/** Загрузить файл любого формата: сервер достаёт текст, модель раскладывает по структуре → черновик с разницей. */
export function importReference(kind: import("./types").ReferenceKind, file: File): Promise<import("./types").ReferenceImport> {
  const form = new FormData();
  form.append("file", file);
  return adminRequest(`/api/${kind}/import`, {method: "POST", body: form});
}

export async function referenceVersions(kind: import("./types").ReferenceKind): Promise<import("./types").ReferenceVersion[]> {
  return unwrapList<import("./types").ReferenceVersion>(await request(`/api/${kind}/versions`), "versions");
}

export function activateReferenceVersion(kind: import("./types").ReferenceKind, id: number): Promise<unknown> {
  return adminRequest(`/api/${kind}/versions/${id}/activate`, {method: "POST"});
}

export function deleteReferenceVersion(kind: import("./types").ReferenceKind, id: number): Promise<unknown> {
  return adminRequest(`/api/${kind}/versions/${id}`, {method: "DELETE"});
}
