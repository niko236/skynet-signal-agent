import type {ReactNode} from "react";

import {
  ArrowDownToLine,
  ArrowShapeTurnUpRight,
  ArrowUpFromLine,
  BookOpen,
  CircleInfo,
  Code,
  Cpu,
  CreditCard as Wallet,
  FileText,
  Microphone,
  PaperPlane,
  Pencil,
  Persons,
  Thunderbolt,
} from "@gravity-ui/icons";
import {Alert, Button, Description, Input, Label, TextField, toast} from "@heroui/react";
import {Sheet} from "@heroui-pro/react";
import {useEffect, useState} from "react";
import {Link as RouterLink} from "react-router-dom";

import type {IntegrationsState, NotifySettings, Settings, SettingsTestResult, SettingsUpdate} from "../api/types";
import {api, getDeliveries, putSettingsPartial, testIntegration, withBase} from "../api/client";
import {CopyButton, Group, IntegrationCard, LastDelivery, Row, type Health} from "../components/integrations/parts";
import {ErrorState, LoadingState, PageContainer, PageHeader} from "../components/ui";
import {fmtDate} from "../lib/format";
import {useApi} from "../lib/useApi";

import "../components/visit/visit.css";

interface Form {
  llm: {provider: string; base_url: string; model: string; verify_model: string; api_key: string};
  stt: {provider: string; base_url: string; model: string; api_key: string};
  limits: {daily_budget_rub: string; daily_recordings_limit: string; max_upload_mb: string; max_audio_minutes: string};
}

const str = (v: unknown) => (v == null ? "" : String(v));

function toForm(s: Settings): Form {
  return {
    llm: {provider: str(s.llm.provider), base_url: str(s.llm.base_url), model: str(s.llm.model), verify_model: str(s.llm.verify_model), api_key: ""},
    stt: {provider: str(s.stt.provider), base_url: str(s.stt.base_url), model: str(s.stt.model), api_key: ""},
    limits: {
      daily_budget_rub: str(s.limits?.daily_budget_rub),
      daily_recordings_limit: str(s.limits?.daily_recordings_limit),
      max_upload_mb: str(s.limits?.max_upload_mb),
      max_audio_minutes: str(s.limits?.max_audio_minutes),
    },
  };
}

const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));

/** Тело PUT: только изменённые поля; ключ — только если вписан новый. */
function diff(form: Form, base: Form): SettingsUpdate {
  const out: SettingsUpdate = {};
  for (const part of ["llm", "stt"] as const) {
    const changed: Record<string, string> = {};
    for (const [k, v] of Object.entries(form[part])) {
      if (k === "api_key") {
        if (v.trim()) changed.api_key = v.trim();
      } else if (v !== (base[part] as Record<string, string>)[k]) changed[k] = v.trim();
    }
    if (Object.keys(changed).length) (out as Record<string, unknown>)[part] = changed;
  }
  const limits: Record<string, number | null> = {};
  for (const [k, v] of Object.entries(form.limits)) if (v !== (base.limits as Record<string, string>)[k]) limits[k] = num(v);
  if (Object.keys(limits).length) out.limits = limits;
  return out;
}

/** Состояние сервиса по результату последней проверки (до проверки — по наличию ключа). */
function serviceHealth(p: {has_key: boolean; provider?: string | null}, r?: {ok: boolean} | null, lastDone?: string | null): Health {
  if (r) return r.ok ? "ok" : "error";
  if (p.provider === "none") return "off";
  if (lastDone) return "ok";
  return p.has_key ? "unknown" : "off";
}

/** Подпись состояния: после проверки — её итог; иначе — дата последнего успешного разбора. */
function serviceLabel(h: Health, r?: {ok: boolean} | null, lastDone?: string | null): string | undefined {
  if (r) return r.ok ? "работает · проверено сейчас" : "ошибка";
  if (h === "ok" && lastDone) return `работает · последний разбор ${fmtDate(lastDone)}`;
  return undefined;
}

/**
 * «Подключения» (бывшие «Настройки»): откуда приходят записи, кто их разбирает, куда уходит результат,
 * прайс и регламент, пределы расхода. Показано только то, что действительно работает.
 */
export function SettingsPage() {
  const {data, error, loading, reload, setData} = useApi(() => api.settings());
  const deliveries = useApi(() => getDeliveries(20).catch(() => []));
  const reg = useApi(() => api.regulation());
  const recs = useApi(() => api.recordings().catch(() => []));
  const [form, setForm] = useState<Form | null>(null);
  const [base, setBase] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<SettingsTestResult | null>(null);
  const [editServices, setEditServices] = useState(false);
  const [editNotify, setEditNotify] = useState(false);

  useEffect(() => {
    if (data) {
      const f = toForm(data);
      setForm(f);
      setBase(f);
    }
  }, [data]);

  if (error || !data || !form || !base) {
    return (
      <PageContainer wide>
        <PageHeader title="Подключения" />
        {loading && !data ? <LoadingState rows={3} /> : <ErrorState message={error ?? "Нет данных"} onRetry={reload} />}
      </PageContainer>
    );
  }

  const changes = diff(form, base);
  const dirty = Object.keys(changes).length > 0;
  const editable = data.editable !== false;
  const notify = (data.notify ?? {}) as NotifySettings;
  const integ = (data.integrations ?? {}) as IntegrationsState;
  const publicUrl = (notify.public_url || window.location.origin + withBase("")).replace(/\/$/, "");
  const recordUrl = integ.record_url || `${publicUrl}/record`;
  const docsUrl = integ.api_docs_url || `${publicUrl}/docs`;
  const localDocs = withBase("/docs");
  const lastOf = (ch: "webhook" | "telegram") => integ[ch]?.last ?? deliveries.data?.find((d) => d.channel === ch) ?? null;

  const set = <P extends keyof Form>(part: P, key: keyof Form[P], value: string) =>
    setForm((f) => (f ? {...f, [part]: {...f[part], [key]: value}} : f));

  const save = async () => {
    setSaving(true);
    try {
      const next = await api.saveSettings(changes);
      setData(() => next);
      setResult(null);
      setEditServices(false);
      toast.success("Настройки сохранены и уже действуют", {description: "Нажмите «Проверить», чтобы убедиться, что новые адреса и ключи работают"});
    } catch (e) {
      if (!(e instanceof Error && e.message === "Действие отменено")) toast.danger("Не удалось сохранить", {description: e instanceof Error ? e.message : undefined});
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult(await api.testSettings());
    } catch (e) {
      toast.danger("Проверка не прошла", {description: e instanceof Error ? e.message : undefined});
    } finally {
      setTesting(false);
    }
  };

  const llmR = result?.llm as {ok: boolean; message?: string} | undefined;
  const sttR = result?.stt as {ok: boolean; message?: string} | undefined;
  // Успешный разбор — лучшее доказательство, что сервисы работают: расшифровка — по записи со звуком, модель — по любой.
  const done = (recs.data ?? []).filter((r) => r.status === "done").sort((a, b) => b.created_at.localeCompare(a.created_at));
  const lastLlm = done[0]?.created_at ?? null;
  const lastStt = done.find((r) => r.kind === "audio")?.created_at ?? null;
  const sttHealth = serviceHealth(data.stt, sttR, lastStt);
  const llmHealth = serviceHealth(data.llm, llmR, lastLlm);
  const limits = data.limits;
  const spentPct = limits?.daily_budget_rub ? Math.min(100, ((limits.spent_today_rub ?? 0) / limits.daily_budget_rub) * 100) : null;
  const curl = `curl -X POST ${publicUrl}/api/recordings \\\n  -F file=@smena.mp3 \\\n  -F shift_id=12 \\\n  -F manager_id=2`;

  return (
    <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-8 px-5 pb-14 pt-5">
      <PageHeader title="Подключения" />

      {!editable ? (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>Изменение отключено</Alert.Title>
            <Alert.Description>На сервере не задан код администратора (ADMIN_CODE в backend/.env). Пока его нет, подключения можно только смотреть.</Alert.Description>
          </Alert.Content>
        </Alert>
      ) : null}


      <Group
        cols="md:grid-cols-2"
        hint="Подходит любой сервис с OpenAI-совместимым адресом, в том числе модель внутри контура компании — тогда записи не уходят наружу."
        title="Кто разбирает"
      >
        <IntegrationCard
          actions={
            <>
              <Button isPending={testing} size="sm" variant="secondary" onPress={test}>
                <Thunderbolt className="size-4" />
                Проверить
              </Button>
              <Button size="sm" variant="ghost" onPress={() => setEditServices(true)}>
                <Pencil className="size-4" />
                Изменить
              </Button>
            </>
          }
          health={sttHealth}
          healthLabel={serviceLabel(sttHealth, sttR, lastStt)}
          icon={<FileText className="size-4" />}
          title="Расшифровка речи"
        >
          <Row label="Сервис">{data.stt.provider || "—"}</Row>
          <Row label="Адрес">{data.stt.base_url || "—"}</Row>
          <Row label="Модель">{data.stt.model || "—"}</Row>
          <Row label="Ключ">{data.stt.has_key ? "задан" : <span className="text-danger">не задан</span>}</Row>
          {sttR ? <p className={`text-xs ${sttR.ok ? "text-success" : "text-danger"}`}>{sttR.message ?? (sttR.ok ? "Проверка прошла" : "Ошибка")}</p> : null}
        </IntegrationCard>
        <IntegrationCard
          actions={
            <>
              <Button isPending={testing} size="sm" variant="secondary" onPress={test}>
                <Thunderbolt className="size-4" />
                Проверить
              </Button>
              <Button size="sm" variant="ghost" onPress={() => setEditServices(true)}>
                <Pencil className="size-4" />
                Изменить
              </Button>
            </>
          }
          health={llmHealth}
          healthLabel={serviceLabel(llmHealth, llmR, lastLlm)}
          hint="Аналитик разбирает визиты, проверяющий на другой модели перепроверяет каждый вывод."
          icon={<Cpu className="size-4" />}
          title="Модель разбора"
        >
          <Row label="Адрес">{data.llm.base_url || "—"}</Row>
          <Row label="Аналитик">{data.llm.model || "—"}</Row>
          <Row label="Проверяющий">{data.llm.verify_model || "та же модель"}</Row>
          <Row label="Ключ">{data.llm.has_key ? "задан" : <span className="text-danger">не задан</span>}</Row>
          {llmR ? <p className={`text-xs ${llmR.ok ? "text-success" : "text-danger"}`}>{llmR.message ?? (llmR.ok ? "Проверка прошла" : "Ошибка")}</p> : null}
        </IntegrationCard>
      </Group>


      <Group cols="md:grid-cols-2" hint="Новые версии применяются к следующим разборам. Предыдущие версии доступны в истории." title="Прайс и регламент">
        <ReferenceCard
          icon={<CircleInfo className="size-4" />}
          kind="catalog"
          rows={
            reg.data
              ? [
                  ["Прайс просмотрен", fmtDate(reg.data.catalog.viewed_at as string)],
                  ["Тарифов", String((reg.data.catalog.tariffs as unknown[] | undefined)?.length ?? "—")],
                ]
              : []
          }
          title="Прайс"
          onUploaded={reg.reload}
        />
        <ReferenceCard
          icon={<Persons className="size-4" />}
          kind="regulation"
          rows={
            reg.data
              ? [
                  ["Версия", String(reg.data.regulation.version ?? "—")],
                  ["Пунктов чек-листа", String((reg.data.regulation.checklist as unknown[] | undefined)?.length ?? "—")],
                ]
              : []
          }
          title="Регламент"
          onUploaded={reg.reload}
        />
      </Group>

      <Group cols="md:grid-cols-2" title="Пределы и расход">
        <IntegrationCard
          actions={
            <Button size="sm" variant="ghost" onPress={() => setEditServices(true)}>
              <Pencil className="size-4" />
              Изменить пределы
            </Button>
          }
          health={spentPct != null && spentPct >= 100 ? "error" : "ok"}
          healthLabel={spentPct != null && spentPct >= 100 ? "предел исчерпан" : "в пределах"}
          icon={<Wallet className="size-4" />}
          title="Расход сегодня"
        >
          <div className="flex items-baseline gap-2">
            <span className="text-foreground text-[40px] font-medium leading-none tracking-tight tabular-nums">
              {(limits?.spent_today_rub ?? 0).toLocaleString("ru-RU", {maximumFractionDigits: 2})}
              <span className="text-muted ml-1 text-2xl">₽</span>
            </span>
            <span className="text-muted text-sm">
              из {limits?.daily_budget_rub ? `${limits.daily_budget_rub.toLocaleString("ru-RU")} ₽ в день` : "— без предела"}
            </span>
          </div>
          {spentPct != null ? (
            <div className="bg-default h-2 overflow-hidden rounded-full">
              <div className={`${spentPct >= 90 ? "bg-danger" : spentPct >= 60 ? "bg-warning" : "bg-success"} sv-grow h-full rounded-full`} style={{width: `${Math.max(1.5, spentPct)}%`}} />
            </div>
          ) : null}
        </IntegrationCard>
        <IntegrationCard
          actions={
            <Button size="sm" variant="ghost" onPress={() => setEditServices(true)}>
              <Pencil className="size-4" />
              Изменить пределы
            </Button>
          }
          health="ok"
          healthLabel="действуют"
          icon={<CircleInfo className="size-4" />}
          title="Пределы на запись"
        >
          <Row label="Записей в день">{limits?.daily_recordings_limit ?? "без предела"}</Row>
          <Row label="Размер файла">{limits?.max_upload_mb != null ? `до ${limits.max_upload_mb} МБ` : "без предела"}</Row>
          <Row label="Длина записи">{limits?.max_audio_minutes != null ? `до ${limits.max_audio_minutes} минут` : "без предела"}</Row>
        </IntegrationCard>
      </Group>

      {/* Шторка: сервисы разбора и пределы — прежняя форма настроек */}
      <Sheet isOpen={editServices} placement="right" onOpenChange={(o) => !o && setEditServices(false)}>
        <Sheet.Backdrop>
          <Sheet.Content className="w-full max-w-xl">
            <Sheet.Dialog aria-label="Сервисы разбора">
              <Sheet.Header className="flex flex-col items-start gap-1">
                <Sheet.Heading className="text-lg font-medium">Сервисы разбора и пределы</Sheet.Heading>
                <span className="text-muted text-sm">Сохранение спросит код администратора. Ключ вписывайте, только если меняете его.</span>
              </Sheet.Header>
              <Sheet.Body className="flex flex-col gap-6">
                <FormBlock title="Модель разбора">
                  <Field label="Адрес сервиса" placeholder="https://…/v1" value={form.llm.base_url} onChange={(v) => set("llm", "base_url", v)} />
                  <Field label="Модель-аналитик" value={form.llm.model} onChange={(v) => set("llm", "model", v)} />
                  <Field description="Пусто — та же, что у аналитика" label="Модель-проверяющий" value={form.llm.verify_model} onChange={(v) => set("llm", "verify_model", v)} />
                  <Field autoComplete="new-password" description={data.llm.has_key ? "Ключ задан. Оставьте поле пустым, чтобы не менять." : "Ключ не задан."} label="Ключ доступа" placeholder="Вставьте новый ключ" type="password" value={form.llm.api_key} onChange={(v) => set("llm", "api_key", v)} />
                </FormBlock>
                <FormBlock title="Расшифровка речи">
                  <Field description="nexara, openai или none" label="Сервис" value={form.stt.provider} onChange={(v) => set("stt", "provider", v)} />
                  <Field label="Модель" value={form.stt.model} onChange={(v) => set("stt", "model", v)} />
                  <Field label="Адрес сервиса" placeholder="https://…/v1" value={form.stt.base_url} onChange={(v) => set("stt", "base_url", v)} />
                  <Field autoComplete="new-password" description={data.stt.has_key ? "Ключ задан. Оставьте поле пустым, чтобы не менять." : "Ключ не задан."} label="Ключ доступа" placeholder="Вставьте новый ключ" type="password" value={form.stt.api_key} onChange={(v) => set("stt", "api_key", v)} />
                </FormBlock>
                <FormBlock title="Пределы расхода">
                  <Field description="Сколько можно потратить на модели за сутки; 0 — без предела" inputMode="decimal" label="Бюджет в день, ₽" value={form.limits.daily_budget_rub} onChange={(v) => set("limits", "daily_budget_rub", v)} />
                  <Field inputMode="numeric" label="Записей в день" value={form.limits.daily_recordings_limit} onChange={(v) => set("limits", "daily_recordings_limit", v)} />
                  <Field inputMode="numeric" label="Размер файла, МБ" value={form.limits.max_upload_mb} onChange={(v) => set("limits", "max_upload_mb", v)} />
                  <Field inputMode="numeric" label="Длина записи, минут" value={form.limits.max_audio_minutes} onChange={(v) => set("limits", "max_audio_minutes", v)} />
                </FormBlock>
              </Sheet.Body>
              <Sheet.Footer className="flex justify-end gap-2">
                <Button variant="tertiary" onPress={() => { setForm(base); setEditServices(false); }}>
                  Отменить
                </Button>
                <Button isDisabled={!dirty || !editable} isPending={saving} onPress={save}>
                  Сохранить изменения
                </Button>
              </Sheet.Footer>
            </Sheet.Dialog>
          </Sheet.Content>
        </Sheet.Backdrop>
      </Sheet>

      <NotifySheet
        editable={editable}
        isOpen={editNotify}
        notify={notify}
        onClose={() => setEditNotify(false)}
        onSaved={() => {
          setEditNotify(false);
          reload();
          deliveries.reload();
        }}
      />
    </div>
  );
}

function FormBlock({title, children}: {title: string; children: ReactNode}) {
  return (
    <div className="flex flex-col gap-3">
      <span className="text-foreground text-sm font-medium">{title}</span>
      {children}
    </div>
  );
}

/** Канал доставки: состояние, последняя отправка, «Отправить пробное» — только если канал настроен. */
function ChannelCard({
  title,
  hint,
  icon,
  channel,
  configured,
  last,
  detail,
  onConfigure,
}: {
  title: string;
  hint: string;
  icon: ReactNode;
  channel: "webhook" | "telegram";
  configured: boolean;
  last: import("../api/types").Delivery | null;
  detail: ReactNode;
  onConfigure: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const health: Health = !configured ? "off" : last && !last.ok ? "error" : "ok";
  const probe = async () => {
    setBusy(true);
    try {
      const r = await testIntegration(channel);
      if (r.ok) toast.success("Пробное сообщение доставлено");
      else toast.danger("Не доставлено", {description: r.error ?? undefined});
    } catch (e) {
      if (!(e instanceof Error && e.message === "Действие отменено")) toast.danger("Не удалось отправить", {description: e instanceof Error ? e.message : undefined});
    } finally {
      setBusy(false);
    }
  };
  return (
    <IntegrationCard
      actions={
        <>
          {configured ? (
            <Button isPending={busy} size="sm" variant="secondary" onPress={probe}>
              <PaperPlane className="size-4" />
              Отправить пробное
            </Button>
          ) : null}
          <Button size="sm" variant={configured ? "ghost" : "secondary"} onPress={onConfigure}>
            <Pencil className="size-4" />
            {configured ? "Изменить" : "Настроить"}
          </Button>
        </>
      }
      health={health}
      hint={hint}
      icon={icon}
      title={title}
    >
      {detail}
      {configured ? <LastDelivery d={last} /> : <span className="text-muted text-xs">Пока не настроено: сводки никуда не уходят.</span>}
    </IntegrationCard>
  );
}

function NotifySheet({isOpen, onClose, onSaved, notify, editable}: {isOpen: boolean; onClose: () => void; onSaved: () => void; notify: NotifySettings; editable: boolean}) {
  const [v, setV] = useState({webhook_url: "", telegram_chat_id: "", telegram_bot_token: "", public_url: ""});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (isOpen) setV({webhook_url: notify.webhook_url ?? "", telegram_chat_id: notify.telegram_chat_id ?? "", telegram_bot_token: "", public_url: notify.public_url ?? ""});
  }, [isOpen, notify]);
  const save = async () => {
    setBusy(true);
    try {
      await putSettingsPartial({notify: {...v, telegram_bot_token: v.telegram_bot_token.trim()}});
      toast.success("Уведомления сохранены");
      onSaved();
    } catch (e) {
      if (!(e instanceof Error && e.message === "Действие отменено")) toast.danger("Не удалось сохранить", {description: e instanceof Error ? e.message : undefined});
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet isOpen={isOpen} placement="right" onOpenChange={(o) => !o && onClose()}>
      <Sheet.Backdrop>
        <Sheet.Content className="w-full max-w-xl">
          <Sheet.Dialog aria-label="Уведомления">
            <Sheet.Header className="flex flex-col items-start gap-1">
              <Sheet.Heading className="text-lg font-medium">Куда отправлять готовую сводку</Sheet.Heading>
              <span className="text-muted text-sm">Пустое поле — канал выключен. Сохранение спросит код администратора.</span>
            </Sheet.Header>
            <Sheet.Body className="flex flex-col gap-6">
              <FormBlock title="Telegram">
                <Field autoComplete="new-password" description={notify.has_telegram_token ? "Токен бота задан. Оставьте поле пустым, чтобы не менять." : "Токен выдаёт @BotFather при создании бота."} label="Токен бота" placeholder="Вставьте токен" type="password" value={v.telegram_bot_token} onChange={(x) => setV({...v, telegram_bot_token: x})} />
                <Field description="Номер чата или группы, куда бот добавлен. Пусто — Telegram выключен." label="Номер чата" value={v.telegram_chat_id} onChange={(x) => setV({...v, telegram_chat_id: x})} />
              </FormBlock>
              <FormBlock title="Вебхук для CRM">
                <Field description="Сюда уходит POST с JSON о готовом выезде" label="Адрес" placeholder="https://crm.example.ru/hooks/skynet" value={v.webhook_url} onChange={(x) => setV({...v, webhook_url: x})} />
              </FormBlock>
              <FormBlock title="Ссылки в сообщениях">
                <Field description="Адрес кабинета — из него собираются ссылки на разбор" label="Адрес кабинета" value={v.public_url} onChange={(x) => setV({...v, public_url: x})} />
              </FormBlock>
            </Sheet.Body>
            <Sheet.Footer className="flex justify-end gap-2">
              <Button variant="tertiary" onPress={onClose}>
                Отменить
              </Button>
              <Button isDisabled={!editable} isPending={busy} onPress={save}>
                Сохранить
              </Button>
            </Sheet.Footer>
          </Sheet.Dialog>
        </Sheet.Content>
      </Sheet.Backdrop>
    </Sheet>
  );
}

/** Прайс или регламент: что сейчас действует, скачать файл, загрузить новую версию. */
function ReferenceCard({kind, title, icon, rows}: {kind: "catalog" | "regulation"; title: string; icon: ReactNode; rows: [string, string][]; onUploaded?: () => void}) {
  return (
    <IntegrationCard
      actions={
        <>
          <a download href={withBase(`/api/${kind}/file`)}>
            <Button size="sm" variant="secondary">
              <ArrowDownToLine className="size-4" />
              Скачать
            </Button>
          </a>
          <RouterLink to={kind === "catalog" ? "/price" : "/regulation"}>
            <Button size="sm" variant="ghost">
              <ArrowUpFromLine className="size-4" />
              Открыть и загрузить новый
            </Button>
          </RouterLink>
        </>
      }
      health="ok"
      healthLabel="действует"
      icon={icon}
      title={title}
    >
      {rows.map(([l, val]) => (
        <Row key={l} label={l}>
          {val}
        </Row>
      ))}
    </IntegrationCard>
  );
}

function Field({
  label,
  value,
  onChange,
  description,
  placeholder,
  type = "text",
  inputMode,
  autoComplete,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  description?: string;
  placeholder?: string;
  type?: string;
  inputMode?: "decimal" | "numeric";
  autoComplete?: string;
}) {
  return (
    <TextField fullWidth value={value} onChange={onChange}>
      <Label>{label}</Label>
      <Input autoComplete={autoComplete} fullWidth inputMode={inputMode} placeholder={placeholder} type={type} />
      {description ? <Description>{description}</Description> : null}
    </TextField>
  );
}
