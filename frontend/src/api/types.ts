import type {Conclusion, Kpi, KpiDef} from "../lib/kpis";
// Типы строго по docs/CONTRACT.md. Меняется договор — меняем здесь.

export type Outcome = "application" | "thinking" | "not_fit";
export type Cause = "seller" | "external" | "mixed" | "unknown";
export type Role = "manager" | "visitor" | "unknown";
export type FindingKind =
  | "error"
  | "question"
  | "objection"
  | "practice"
  | "price_claim"
  | "refusal"
  | "competitor";
export type Severity = "red" | "yellow" | "gray";
export type Verdict = "ai_ok" | "ai_corrected" | "ai_rejected";
export type Review = "pending" | "confirmed" | "rejected";
export type PriceStatus = "match" | "mismatch" | "not_in_catalog";
export type RecordingStatus =
  | "uploaded"
  | "transcribing"
  | "splitting"
  | "analyzing"
  | "verifying"
  | "done"
  | "error";

/** Ссылка на менеджера: {id, name}. Старый сервер отдавал просто имя — см. refs() в client.ts. */
export interface NamedRef {
  id: number;
  name: string;
}

export interface Segment {
  idx: number;
  start_sec: number | null;
  end_sec: number | null;
  role: Role;
  text: string;
  low_confidence: boolean;
}

export interface Evidence {
  segment_idx: number;
  start_sec: number | null;
  quote: string;
}

export interface ChecklistElement {
  text: string;
  done: boolean;
  segment_idx: number | null;
}

export interface ChecklistItem {
  code: string;
  title: string;
  mandatory: boolean;
  score: number | null;
  elements: ChecklistElement[];
  comment: string;
  evidence: Evidence[];
}

export interface Finding {
  id: number;
  kind: FindingKind;
  code: string | null;
  severity: Severity | null;
  title: string;
  segment_idx: number;
  start_sec: number | null;
  quote: string;
  detail: string;
  fix: string | null;
  source_url: string | null;
  verdict: Verdict;
  review: Review;
}

export interface PriceCheck {
  finding_id: number | null;
  segment_idx: number;
  start_sec: number | null;
  quote: string;
  item: string;
  said: number | null;
  status: PriceStatus;
  catalog_value: number | null;
  note: string | null;
  source_url: string | null;
  viewed_at: string | null;
}

export interface Stage {
  code: string;
  title: string;
  start_idx: number;
  start_sec: number | null;
}

export interface VisitDetail {
  id: number;
  no: number;
  shift: {id: number; date: string; location: string};
  manager: {id: number; name: string};
  media_url: string | null;
  start_sec: number | null;
  end_sec: number | null;
  outcome: Outcome;
  contact_left: boolean;
  summary: {
    headline: string;
    agreed: string | null;
    next_step: string | null;
    client_profile: string | null;
    seasonal: boolean | null;
  };
  refusal: {
    reason_code: string;
    reason_title: string;
    cause: Cause;
    explanation: string;
    finding_id: number | null;
  } | null;
  checklist: ChecklistItem[];
  score_pct: number | null;
  metrics: {
    manager_talk_share: number | null;
    longest_monologue_sec: number | null;
    open_questions: number | null;
  };
  stages: Stage[];
  price_before_needs: boolean;
  price_check: PriceCheck[];
  findings: Finding[];
  segments: Segment[];
  is_training: boolean;
  /** Сверх договора, отдаёт сервер: мало данных для вывода и комментарий второго агента. */
  insufficient_data?: boolean;
  verifier_comment?: string | null;
  client_name?: string | null;
  client_short?: string | null;
}

export interface OverviewShift {
  id: number;
  date: string;
  location: string;
  district: string;
  managers: (NamedRef | string)[];
  visits: number;
  applications: number;
  conversion_pct: number;
  lost_seller: number;
  lost_external: number;
  top_reason: string | null;
  status: string;
  is_training: boolean;
  thinking?: number;
  not_fit?: number;
  recordings?: number;
  error?: string | null;
}

export interface OverviewQuery {
  from?: string;
  to?: string;
  manager_id?: number;
  q?: string;
  sort?: "date" | "visits" | "conversion" | "lost_seller";
  order?: "asc" | "desc";
  limit?: number;
  offset?: number;
}

export interface Overview {
  totals: {
    /** Сколько разговоров разобрано, секунд (CONTRACT 11.6). */
    audio_sec?: number;
    checklist_pct?: number | null;
    shifts: number;
    visits: number;
    applications: number;
    conversion_pct: number;
    lost_seller: number;
    lost_external: number;
    lost_unknown: number;
    /** CONTRACT 15.1 — у старого сервера нет. */
    thinking?: number;
    not_fit?: number;
    thinking_contact?: number;
  };
  shifts: OverviewShift[];
  /** CONTRACT 15.1: даты с выездами (по возрастанию), не зависят от from/to. */
  days?: string[];
  /** CONTRACT 15.1: по дням внутри периода, только дни с выездами. */
  daily?: DayRow[];
  /** CONTRACT 15.1: менеджеры с визитами в периоде. */
  managers?: PeriodManager[];
  trend?: Pick<OverviewShift, "id" | "date" | "location" | "conversion_pct">[];
  reasons?: Pick<ShiftReason, "reason_code" | "title" | "count">[];
  total_shifts?: number;
  kpis?: Kpi[] | null;
  conclusion?: Conclusion | null;
}

export interface DayRow {
  date: string;
  shifts: number;
  visits: number;
  applications: number;
  thinking: number;
  not_fit: number;
}

/** Менеджер за период или в выезде (CONTRACT 15.1, 15.4). */
export interface PeriodManager {
  id: number;
  name: string;
  shifts?: {id: number; location: string; date: string}[];
  visits: number;
  applications: number;
  thinking: number;
  thinking_contact?: number;
  not_fit: number;
  conversion_pct: number;
  lost_seller: number;
  lost_external: number;
  lost_unknown?: number;
  checklist_pct: number | null;
  red_errors: number;
}

export interface ShiftTotals {
  visits: number;
  applications: number;
  thinking: number;
  not_fit: number;
  conversion_pct: number;
  lost_seller: number;
  lost_external: number;
  lost_unknown: number;
  winnable_conversion_pct: number;
  avg_score_pct: number | null;
  thinking_contact?: number;
}

export interface ShiftVisit {
  id: number;
  no: number;
  start_sec: number | null;
  duration_sec: number | null;
  manager: string;
  outcome: Outcome;
  headline: string;
  reason_title: string | null;
  cause: Cause | null;
  score_pct: number | null;
  red_errors: number;
  contact_left: boolean;
  insufficient_data?: boolean;
  manager_id?: number;
  client_name?: string | null;
  client_short?: string | null;
  outcome_title?: string;
}

export interface QuoteRef {
  visit_id: number;
  visit_no?: number;
  finding_id?: number;
  segment_idx?: number;
  start_sec: number | null;
  quote: string;
  manager?: string;
}

export interface ShiftReason {
  reason_code: string;
  title: string;
  count: number;
  seller: number;
  external: number;
  examples: QuoteRef[];
}

export interface BrokenMoment {
  visit_id: number;
  visit_no: number;
  finding_id: number;
  title: string;
  quote: string;
  start_sec: number | null;
  segment_idx?: number;
  fix: string | null;
  manager: string;
  review: Review;
}

export interface Pattern {
  title: string;
  detail: string;
  visit_ids: number[];
  finding_ids: number[];
  count?: number;
  total?: number;
  share_pct?: number;
  tone?: "seller" | "external" | "demand";
  /** Раздел 12 договора: постоянный справочник. Старый сервер не отдаёт. */
  kind?: "error" | "reason" | "question" | "competitor";
  code?: string;
  examples?: {visit_id: number; quote: string; start_sec: number | null; segment_idx?: number}[];
  source?: string;
}

export interface ShiftQuestion {
  topic: string;
  count: number;
  answered_full: number;
  answered_partial: number;
  answered_none: number;
  examples: QuoteRef[];
}

export interface ShiftPractice {
  title: string;
  worked: number;
  of: number;
  examples: QuoteRef[];
}

export interface Competitor {
  name: string;
  mentions: number;
  prices: string[];
  examples: QuoteRef[];
}

export interface ManagerRow {
  id: number;
  name: string;
  visits: number;
  applications: number;
  conversion_pct: number;
  winnable_conversion_pct: number;
  avg_score_pct: number | null;
  talk_share: number | null;
  top_error: string | null;
  /** Есть в ответе сервера (CONTRACT, раздел 9). */
  lost_seller?: number;
  lost_external?: number;
}

export interface Memo {
  id: number;
  shift_id?: number;
  created_at: string;
  text: string;
  finding_ids: number[];
}

export interface ShiftRecording {
  id: number;
  manager: NamedRef | null;
  source: string;
  kind: "audio" | "transcript";
  status: RecordingStatus;
  progress?: string | null;
  error: string | null;
  duration_sec: number | null;
  visits: number;
  created_at: string;
  media_url: string | null;
}

export interface ShiftDetail {
  shift: {id: number; date: string; location: string; district: string; is_training: boolean; managers?: NamedRef[]};
  recordings?: ShiftRecording[];
  status?: string;
  totals: ShiftTotals;
  visits: ShiftVisit[];
  reasons: ShiftReason[];
  broken_moments: BrokenMoment[];
  patterns: Pattern[];
  questions: ShiftQuestion[];
  practices: ShiftPractice[];
  competitors: Competitor[];
  managers: ManagerRow[];
  memos: Memo[];
  /** Свободные наблюдения модели (раздел 12); у старого сервера нет. */
  observations?: Pattern[];
  /** CONTRACT 15.4: менеджеры выезда, тот же состав, что overview.managers. */
  manager_stats?: PeriodManager[];
  kpis?: Kpi[] | null;
  conclusion?: Conclusion | null;
}

export interface ManagerShift {
  id: number;
  date: string;
  location: string;
  district: string;
  visits: number;
  applications: number;
  conversion_pct: number;
  winnable_conversion_pct: number;
  avg_score_pct: number | null;
  lost_seller: number;
  lost_external: number;
}

export interface Location {
  id: number;
  name: string;
  district: string | null;
  shifts: number;
}

export interface ManagerDetail {
  manager: {id: number; name: string};
  kpis?: Kpi[] | null;
  conclusion?: Conclusion | null;
  shifts?: ManagerShift[];
  totals: ShiftTotals;
  checklist_avg: {code: string; title: string; avg_score: number | null}[];
  top_errors: {code: string; title: string; count: number; examples: QuoteRef[]}[];
  practices: ShiftPractice[];
  visits: (ShiftVisit & {shift_id?: number; date?: string; location?: string})[];
}

export interface Recording {
  id: number;
  shift_id: number | null;
  manager_id: number | null;
  manager?: string | null;
  location?: string | null;
  source: "seed" | "upload" | "recorder";
  kind: "audio" | "transcript";
  media_url: string | null;
  duration_sec: number | null;
  status: RecordingStatus;
  error: string | null;
  created_at: string;
  visits?: {id: number; no: number}[];
  /** Сервер отдаёт так (в договоре форма не задана): только номера визитов. */
  visit_ids?: number[];
  /** Текст о ходе обработки, например «визит 3 из 10». */
  progress?: string;
}

export interface ProviderSetting {
  provider?: string | null;
  model?: string | null;
  verify_model?: string | null;
  base_url?: string | null;
  has_key: boolean;
  key_hint?: string | null;
  [key: string]: unknown;
}

export interface SettingsLimits {
  daily_budget_rub: number | null;
  spent_today_rub?: number | null;
  daily_recordings_limit: number | null;
  max_upload_mb: number | null;
  max_audio_minutes: number | null;
}

export interface Settings {
  editable?: boolean;
  integrations?: {webhook?: {configured: boolean} | null; telegram?: {configured: boolean} | null; [k: string]: unknown};
  stt: ProviderSetting;
  llm: ProviderSetting;
  verify?: ProviderSetting;
  limits?: SettingsLimits;
  [key: string]: unknown;
}

/** Тело PUT /api/settings: любые поля необязательны, api_key — только при замене. */
export interface SettingsUpdate {
  stt?: {provider?: string; base_url?: string; model?: string; api_key?: string};
  llm?: {provider?: string; base_url?: string; model?: string; verify_model?: string; api_key?: string};
  limits?: Partial<Omit<SettingsLimits, "spent_today_rub">>;
}

export interface SettingsTestResult {
  stt?: {ok: boolean; message?: string; error?: string};
  llm?: {ok: boolean; message?: string; error?: string};
  [key: string]: unknown;
}

// Регламент и прайс — как есть из файлов backend/data.
export interface Regulation {
  version: string;
  outcomes: {code: Outcome; title: string}[];
  score_scale: {score: number | null; title: string; rule: string}[];
  checklist: {code: string; mandatory: boolean; title: string; elements: string[]}[];
  refusal_reasons: {code: string; title: string}[];
  cause_rule: Record<Cause, string>;
  errors: {code: string; severity: Severity; title: string}[];
  severity: Record<Severity, string>;
  stages: {code: string; title: string}[];
  best_practice_rule: string;
  talk_metrics: {code: string; title: string; unit: string}[];
  /** CONTRACT 13.1 и 13.3 — когда появятся в регламенте. */
  kpis?: KpiDef[];
  conclusion_rules?: {code: string; title: string; tone: string}[];
}

export interface CatalogTariff {
  id: string;
  name: string;
  speed_mbit: number;
  includes: string[];
  monthly_no_subscription: number;
  subscriptions: {days: number; per_month: number; pay_at_once: number; discount_pct: number}[];
  source_url: string;
  viewed_at: string;
}

export interface Catalog {
  viewed_at: string;
  currency: string;
  tariffs: CatalogTariff[];
  connection: {id: string; name: string; price: number; note?: string; source_url: string; viewed_at: string}[];
  equipment: {
    id: string;
    name: string;
    price?: number;
    price_per_month?: number;
    note?: string;
    source_url: string;
    viewed_at: string;
  }[];
  included_free: {id: string; name: string}[];
  included_free_source_url: string;
  facts: {id: string; text: string; source_url?: string; viewed_at?: string; computed?: boolean; amount?: number}[];
  training_conditions: {id: string; training: boolean; text: string; source_url?: string}[];
}

export interface RegulationResponse {
  regulation: Regulation;
  catalog: Catalog;
}

/* ───────────── Четвёртая очередь (сборщик Б): точность и подключения ───────────── */

export interface QualityVisit {
  truth_no: number;
  truth_outcome: Outcome;
  truth_reason: string | null;
  truth_cause: Cause | null;
  matched: boolean;
  visit_id: number | null;
  found_outcome: Outcome | null;
  found_reason: string | null;
  found_cause: Cause | null;
}

export interface QualityShift {
  key: string;
  location: string;
  manager: string;
  visits_truth: number;
  processed: boolean;
  visits_found: number;
  matched: number;
  outcome_accuracy_pct: number | null;
  reason_accuracy_pct: number | null;
  cause_accuracy_pct: number | null;
  error_recall_pct: number | null;
  visits: QualityVisit[];
}

export interface QualityResponse {
  available: boolean;
  message?: string;
  processed_all?: boolean;
  pending?: unknown[];
  summary?: {
    visits_truth: number;
    visits_found: number;
    visits_matched: number;
    visits_found_pct: number;
    outcome_accuracy_pct: number | null;
    reason_accuracy_pct: number | null;
    cause_accuracy_pct: number | null;
    cause_seller_vs_external_pct: number | null;
    error_recall_pct: number | null;
    extra_errors: number;
    applications_truth: number;
    applications_found: number;
  };
  shifts?: QualityShift[];
  method?: string;
}

export interface Delivery {
  id: number;
  at: string;
  channel: "webhook" | "telegram";
  event: string;
  shift_id: number | null;
  ok: boolean;
  status: number | null;
  error: string | null;
}

export interface NotifySettings {
  webhook_url?: string | null;
  telegram_chat_id?: string | null;
  public_url?: string | null;
  has_telegram_token?: boolean;
  telegram_token_hint?: string | null;
}

export interface IntegrationsState {
  api_docs_url?: string | null;
  record_url?: string | null;
  webhook?: {configured: boolean; last: Delivery | null};
  telegram?: {configured: boolean; last: Delivery | null};
}

export interface FileUploadResult {
  ok: boolean;
  version?: string | null;
  warnings?: string[];
}

/* ───────────── Четвёртая очередь (CONTRACT 11) ───────────── */

export interface VisitListQuery {
  cause?: "seller" | "external" | "unknown" | "mixed";
  outcome?: Outcome | "refusal";
  reason?: string;
  q?: string;
  shift_manager_id?: number;
  manager_id?: number;
  shift_id?: number;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface VisitListItem {
  id: number;
  shift_id: number;
  date: string;
  location: string;
  manager: NamedRef | null;
  no: number;
  start_sec?: number | null;
  client_name?: string | null;
  client_short?: string | null;
  outcome: Outcome;
  outcome_title?: string;
  reason_title: string | null;
  cause: Cause | null;
  score_pct: number | null;
  red_errors: number;
  contact_left?: boolean;
}

export interface SignalExample {
  visit_id: number;
  visit_no?: number;
  location?: string;
  date?: string;
  quote: string;
  start_sec: number | null;
  segment_idx?: number | null;
}

export interface Signals {
  visits: number;
  refusals: number;
  reasons: {code: string; title: string; count: number; seller: number; external: number; mixed: number; share_pct: number; shifts: {id: number; location: string; date?: string; count: number}[]; example: SignalExample | null}[];
  questions: {code?: string; title: string; count: number; answered: number; unanswered: number; visits?: number; example: SignalExample | null; examples?: SignalExample[]}[];
  competitors: {name: string; price_text: string | null; prices?: string[]; count: number; locations: string[]; example: SignalExample | null}[];
  errors: {code: string; title: string; severity: Severity | null; count: number; visits?: number; example?: SignalExample | null; examples?: SignalExample[]; managers: {id: number; name: string; count: number}[]}[];
  districts: {district: string; visits: number; applications: number; conversion_pct: number; lost_seller: number; lost_external: number; top_reason: string | null}[];
}

/* ───────────── Регламент и прайс: версии и загрузка из файла (CONTRACT 14.3, сборщик Б) ───────────── */

export type ReferenceKind = "regulation" | "catalog";

export interface ReferenceVersion {
  id: number;
  status: "draft" | "active" | "archived";
  created_at: string;
  filename: string | null;
  note?: string | null;
  summary?: string | Record<string, unknown> | null;
}

/** Элемент разницы: сервер может отдать строку или объект; интерфейс показывает оба вида. */
export type DiffItem =
  | string
  | {
      section?: string | null;
      key?: string | null;
      code?: string | null;
      title?: string | null;
      field?: string | null;
      before?: unknown;
      after?: unknown;
      [k: string]: unknown;
    };

export interface ReferenceImport {
  version_id: number;
  status: "draft";
  data: Record<string, unknown>;
  diff: {added: DiffItem[]; changed: DiffItem[]; removed: DiffItem[]; unchanged?: number | DiffItem[] | null};
  warnings: string[];
  source: {filename: string; chars: number};
}

/* Итоги дня (смены) для руководителя — GET /api/day-report */
export interface ReportExample {
  visit_id: number;
  visit_no: number;
  location: string;
  date: string;
  manager: string;
  quote: string;
  start_sec: number | null;
  segment_idx: number | null;
  fix?: string | null;
  title?: string;
  outcome?: string;
}
export interface DayReport {
  head: {from: string; to: string; visits: number; applications: number; thinking: number; thinking_contact: number; not_fit: number; refusals: number;
    conversion_pct: number; lost_seller: number; lost_external: number; lost_unknown: number; checklist_pct: number | null; places: string[]; conclusion: string | null};
  reasons: {code: string; title: string; count: number; seller: number; external: number; examples: ReportExample[]}[];
  broken: {code: string; title: string; count: number; examples: ReportExample[]}[];
  practices: ReportExample[];
  unanswered: {title: string; visits: number; unanswered: number; example: SignalExample | null}[];
  managers: {id: number; name: string; best: boolean; places: string[]; visits: number; applications: number; conversion_pct: number; lost_seller: number; checklist_pct: number | null}[];
  rules: string[];
  recommendations: {items: {text: string; basis?: string}[]; source: "model" | "rules" | "none"; note?: string};
}
