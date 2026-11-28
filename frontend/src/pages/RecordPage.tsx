import type {DropEvent, FileDropItem} from "@react-types/shared";

import {ArrowLeft, ArrowRight, ArrowRotateLeft, CloudArrowUpIn, FileArrowUp, Microphone, Plus, StopFill, TriangleExclamation} from "@gravity-ui/icons";
import {Alert, Button, Card, Chip, Label, ListBox, Select, Tooltip, toast} from "@heroui/react";
import {DropZone, Stepper} from "@heroui-pro/react";
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {Link as RouterLink, useSearchParams} from "react-router-dom";
import {DrilldownLink} from "../lib/drilldown";

import type {OverviewShift, Recording} from "../api/types";
import {api, USE_MOCKS} from "../api/client";
import {AddManagerModal, ShiftFields, emptyShift, type ShiftFormValue} from "../components/ShiftForm";
import {EmptyBlock, ErrorState} from "../components/ui";
import {LevelMeter} from "../components/record/LevelMeter";
import {addChunk, patchRec, putRec, type PendingRec} from "../components/record/offlineStore";
import {useSendQueue} from "../components/record/useSendQueue";
import {RECORDING_STEPS, fmtDate, fmtDateTime, fmtDuration, plural, stepIndex} from "../lib/format";
import {useApi} from "../lib/useApi";

import "../components/visit/visit.css";

const ACCEPT = "audio/*,video/webm,.mp3,.m4a,.wav,.ogg,.webm,.json,.txt";

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function micAvailable(): {ok: boolean; reason?: string} {
  if (!window.isSecureContext) {
    return {ok: false, reason: "Браузер даёт микрофон только по защищённому соединению (адрес начинается с https) или на этом же компьютере."};
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    return {ok: false, reason: "Этот браузер не умеет записывать звук. Откройте страницу в Chrome или Яндекс Браузере."};
  }
  return {ok: true};
}

/** Страница менеджера в автобусе: отдельная простая раскладка под ноутбук. */
export function RecordPage() {
  const [params] = useSearchParams();
  const managers = useApi(() => api.managers());
  const recent = useApi(() => api.overview({sort: "date", order: "desc", limit: 30}));
  const recs = useApi(() => api.recordings());

  const [managerId, setManagerId] = useState<string | null>(() => localStorageGet("rec.manager"));
  // Выезд: id существующего или "new". Пришли из выезда («Добавить запись») — он выбран сразу.
  const [shiftChoice, setShiftChoice] = useState<string | null>(() => params.get("shift") ?? localStorageGet("rec.shift"));
  const [newShift, setNewShift] = useState<ShiftFormValue>(emptyShift);
  const [extraShift, setExtraShift] = useState<OverviewShift | null>(null);
  const [addingManager, setAddingManager] = useState(false);
  const [mic, setMic] = useState(micAvailable);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [quiet, setQuiet] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<number | null>(null);
  const startedAt = useRef(0);
  const queue = useSendQueue({activeId, onSent: () => {
    toast.success("Запись отправлена на разбор", {description: "Статус обновляется сам — можно продолжать работу"});
    recs.reload();
  }});

  useEffect(() => localStorageSet("rec.manager", managerId), [managerId]);
  useEffect(() => localStorageSet("rec.shift", shiftChoice === "new" ? null : shiftChoice), [shiftChoice]);

  // Сегодняшние выезды — первыми, затем недавние.
  const shiftOptions = useMemo(() => {
    const list = [...(recent.data?.shifts ?? [])];
    if (extraShift && !list.some((s) => s.id === extraShift.id)) list.unshift(extraShift);
    const t = today();
    return list.sort((a, b) => Number(b.date === t) - Number(a.date === t) || b.date.localeCompare(a.date));
  }, [recent.data, extraShift]);

  // Выезд из адреса может быть старым и не попасть в «недавние» — подгрузим его отдельно.
  useEffect(() => {
    const id = Number(shiftChoice);
    if (!id || !recent.data || recent.data.shifts.some((s) => s.id === id)) return;
    api
      .shift(id)
      .then((d) =>
        setExtraShift({id: d.shift.id, date: d.shift.date, location: d.shift.location, district: d.shift.district, managers: d.shift.managers ?? [], visits: d.visits.length, applications: d.totals.applications, conversion_pct: d.totals.conversion_pct, lost_seller: d.totals.lost_seller, lost_external: d.totals.lost_external, top_reason: null, status: d.status ?? "done", is_training: d.shift.is_training}),
      )
      .catch(() => setShiftChoice(null));
  }, [shiftChoice, recent.data]);

  const chosen = shiftOptions.find((s) => String(s.id) === shiftChoice) ?? null;
  const newReady = newShift.location_name.trim().length > 1 && /^\d{4}-\d{2}-\d{2}$/.test(newShift.date);
  const ready = !!managerId && (shiftChoice === "new" ? newReady : !!chosen);

  const destination =
    shiftChoice === "new"
      ? newReady
        ? `новый выезд ${fmtDate(newShift.date)} · ${newShift.location_name.trim()}`
        : null
      : chosen
        ? `выезд ${fmtDate(chosen.date)} · ${chosen.location}`
        : null;

  // Опрос статусов, пока есть незаконченные записи
  const pending = (recs.data ?? []).some((r) => r.status !== "done" && r.status !== "error");
  useEffect(() => {
    if (!pending) return;
    const t = window.setInterval(() => recs.reload(), 3000);
    return () => window.clearInterval(t);
  }, [pending, recs]);

  /** Номер выезда, куда пойдёт запись; новый выезд создаётся здесь (дубликаты сервер не плодит). */
  const resolveShift = useCallback(async (): Promise<number> => {
    if (shiftChoice !== "new") return Number(shiftChoice);
    const s = await api.createShift({...newShift, location_name: newShift.location_name.trim(), manager_ids: managerId ? [Number(managerId)] : []});
    setShiftChoice(String(s.id));
    recent.reload();
    return s.id;
  }, [shiftChoice, newShift, managerId, recent]);

  const upload = useCallback(
    async (file: File, knownShift?: number | null) => {
      if (!ready && !knownShift) {
        toast.warning("Сначала выберите выезд и менеджера");
        return;
      }
      setUploading(true);
      try {
        const shiftId = knownShift ?? (await resolveShift());
        const shift = shiftOptions.find((s) => s.id === shiftId);
        const form = new FormData();
        form.append("file", file);
        form.append("shift_id", String(shiftId));
        if (managerId) form.append("manager_id", managerId);
        // Для сервера без shift_id: найдёт выезд по СНТ и дате.
        form.append("location_name", shift?.location ?? newShift.location_name.trim());
        form.append("date", shift?.date ?? newShift.date);
        await api.uploadRecording(form);
        toast.success("Запись отправлена на разбор", {description: "Статус обновляется сам — можно продолжать работу"});
        recs.reload();
      } catch (e) {
        toast.danger("Не удалось отправить запись", {description: e instanceof Error ? e.message : undefined});
      } finally {
        setUploading(false);
      }
    },
    [ready, resolveShift, shiftOptions, managerId, newShift, recs],
  );

  /**
   * Запись: куски звука каждые 5 секунд кладутся в хранилище браузера (IndexedDB),
   * поэтому запись переживает закрытую вкладку и пропавшую сеть. После «Закончить» — в очередь отправки.
   */
  const start = async () => {
    let shiftId: number;
    try {
      shiftId = await resolveShift();
    } catch (e) {
      toast.danger("Не удалось создать выезд", {description: navigator.onLine === false ? "Без сети можно писать только в уже существующий выезд — выберите его в списке." : e instanceof Error ? e.message : undefined});
      return;
    }
    try {
      const media = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true}});
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m));
      const rec = new MediaRecorder(media, mime ? {mimeType: mime} : undefined);
      const shift = shiftOptions.find((x) => x.id === shiftId);
      const id = `rec-${Date.now()}`;
      const meta: PendingRec = {
        id,
        createdAt: Date.now(),
        mime: rec.mimeType || mime || "audio/webm",
        shiftId,
        managerId: managerId ? Number(managerId) : null,
        locationName: shift?.location ?? newShift.location_name.trim(),
        date: shift?.date ?? newShift.date,
        durationSec: 0,
        size: 0,
        status: "recording",
        attempts: 0,
        nextTryAt: 0,
        lastError: null,
      };
      await putRec(meta);
      let idx = 0;
      let saving: Promise<void> = Promise.resolve();
      rec.ondataavailable = (e) => {
        if (!e.data.size) return;
        const n = idx++;
        saving = saving.then(() => addChunk(id, n, e.data)).catch(() => {
          toast.danger("Не удалось сохранить кусок записи в браузере");
        });
      };
      rec.onstop = () => {
        media.getTracks().forEach((t) => t.stop());
        const dur = Math.round((Date.now() - startedAt.current) / 1000);
        void saving
          .then(() => patchRec(id, {status: "queued", durationSec: dur}))
          .then(() => {
            setActiveId(null);
            return queue.run(true);
          });
      };
      setActiveId(id);
      rec.start(5000);
      recorder.current = rec;
      startedAt.current = Date.now();
      setStream(media);
      setQuiet(false);
      setSeconds(0);
      setRecording(true);
      void queue.refresh();
      timer.current = window.setInterval(() => setSeconds(Math.round((Date.now() - startedAt.current) / 1000)), 500);
    } catch (e) {
      if (e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError" || e.name === "NotFoundError" || e.name === "NotReadableError")) {
        const denied = e.name === "NotAllowedError" || e.name === "SecurityError";
        setMic({ok: false, reason: denied ? "Доступ к микрофону запрещён. Разрешите его в настройках браузера или загрузите файл." : "Микрофон не найден или занят другой программой."});
      } else toast.danger("Не удалось начать запись", {description: e instanceof Error ? e.message : undefined});
    }
  };

  const stop = () => {
    recorder.current?.stop();
    recorder.current = null;
    if (timer.current) window.clearInterval(timer.current);
    setStream(null);
    setRecording(false);
  };

  useEffect(() => () => {
    if (timer.current) window.clearInterval(timer.current);
    recorder.current?.stop();
  }, []);

  const mine = (recs.data ?? []).filter((r) => !managerId || String(r.manager_id) === managerId);

  return (
    <div className="bg-background text-foreground min-h-screen">
      <header className="mx-auto flex max-w-3xl items-center justify-between px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 items-center rounded-xl bg-white px-2">
            <img alt="SkyNet" className="h-8 w-auto" src={`${import.meta.env.BASE_URL}skynet-logo.svg`} />
          </span>
          <span className="text-sm font-medium">Запись в автобусе</span>
        </div>
        <div className="flex items-center gap-2">
          {USE_MOCKS ? <Chip size="sm" variant="soft">образцы данных</Chip> : null}
          <RouterLink to="/">
            <Button size="sm" variant="ghost">
              <ArrowLeft className="size-4" />
              В кабинет руководителя
            </Button>
          </RouterLink>
        </div>
      </header>

      <main className="mx-auto flex max-w-3xl flex-col gap-6 px-5 pb-16">
        <Card className="rounded-2xl">
          <Card.Content className="flex flex-col gap-5 p-6">
            <div className="flex flex-col gap-1">
              <span className="text-muted text-xs">Шаг 1</span>
              <Select
                isDisabled={recording}
                placeholder={recent.loading ? "Загружаем…" : "Выберите выезд"}
                selectedKey={shiftChoice}
                onSelectionChange={(k) => setShiftChoice(k == null ? null : String(k))}
              >
                <Label>Выезд — куда попадёт запись</Label>
                <Select.Trigger>
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    <ListBox.Item id="new" textValue="Новый выезд">
                      <span className="text-accent flex items-center gap-2">
                        <Plus className="size-4" />
                        Новый выезд
                      </span>
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                    {shiftOptions.map((s) => (
                      <ListBox.Item key={s.id} id={String(s.id)} textValue={`${fmtDate(s.date)} · ${s.location}`}>
                        <div className="flex w-full items-center justify-between gap-3">
                          <span>
                            {fmtDate(s.date)} · {s.location}
                          </span>
                          {s.date === today() ? (
                            <Chip color="accent" size="sm" variant="soft">
                              сегодня
                            </Chip>
                          ) : null}
                        </div>
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    ))}
                  </ListBox>
                </Select.Popover>
              </Select>
            </div>

            {shiftChoice === "new" && !recording ? (
              <div className="bg-default/40 rounded-2xl p-4">
                <ShiftFields showManagers={false} value={newShift} onChange={setNewShift} />
              </div>
            ) : null}

            <div className="flex flex-col gap-1">
              <span className="text-muted text-xs">Шаг 2</span>
              <div className="flex items-end gap-2">
                <Select
                  className="flex-1"
                  isDisabled={recording}
                  placeholder={managers.loading ? "Загружаем…" : "Выберите себя"}
                  selectedKey={managerId}
                  onSelectionChange={(k) => setManagerId(k == null ? null : String(k))}
                >
                  <Label>Менеджер</Label>
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {(managers.data ?? []).map((m) => (
                        <ListBox.Item key={m.id} id={String(m.id)} textValue={m.name}>
                          {m.name}
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
                <Button isDisabled={recording} variant="secondary" onPress={() => setAddingManager(true)}>
                  <Plus className="size-4" />
                  Добавить менеджера
                </Button>
              </div>
            </div>

            <div className={`rounded-xl px-4 py-3 text-sm ${destination ? "bg-accent/10" : "bg-default/60"}`}>
              {destination ? (
                <>
                  <span className="text-muted">Запись попадёт в </span>
                  <span className="text-foreground font-medium">{destination}</span>
                </>
              ) : (
                <span className="text-muted">Выберите выезд — тогда будет видно, куда попадёт запись.</span>
              )}
            </div>

            {mic.ok ? (
              recording ? (
                <div className="bg-default/40 flex flex-col items-center gap-4 rounded-2xl px-6 py-6">
                  <div className="flex items-center gap-2">
                    <span className="bg-danger sv-blink size-2.5 rounded-full" />
                    <span className="text-foreground text-sm">Идёт запись</span>
                    <span className="text-muted text-sm">· сохраняется в браузере каждые 5 секунд</span>
                  </div>
                  <span aria-live="off" className="text-foreground text-6xl font-medium leading-none tracking-tight tabular-nums">
                    {formatTimer(seconds)}
                  </span>
                  {stream ? <LevelMeter stream={stream} onQuietChange={setQuiet} /> : null}
                  {quiet ? (
                    <div className="bg-warning/12 text-foreground flex items-center gap-2 rounded-xl px-3 py-2 text-sm" role="status">
                      <TriangleExclamation className="text-warning size-4 shrink-0" />
                      Микрофон почти не слышит: подвиньте его ближе к собеседнику
                    </div>
                  ) : (
                    <p className="text-muted text-xs">Столбики показывают громкость с микрофона за последние секунды</p>
                  )}
                  <Button className="h-14 w-full text-base" size="lg" variant="danger" onPress={stop}>
                    <StopFill className="size-5" />
                    Закончить и отправить на разбор
                  </Button>
                  <p className="text-muted text-center text-xs">Нет сети — запись дождётся её в браузере и отправится сама.</p>
                </div>
              ) : ready ? (
                <div className="flex flex-col gap-2">
                  <Button className="h-16 w-full rounded-2xl text-base" isDisabled={uploading} isPending={uploading} size="lg" onPress={start}>
                    <Microphone className="size-5" />
                    {uploading ? "Отправляем файл…" : "Начать запись"}
                  </Button>
                  <p className="text-muted text-center text-xs">
                    Перед записью спросите разрешения у посетителя. Можно писать всю смену одним файлом — визиты выделятся сами.
                  </p>
                </div>
              ) : (
                <div className="bg-default/60 text-muted flex h-16 w-full items-center justify-center gap-2 rounded-2xl text-sm" role="note">
                  <Microphone className="size-5" />
                  Выберите выезд и менеджера — тогда можно начать запись
                </div>
              )
            ) : (
              <Alert status="warning">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title>Микрофон недоступен</Alert.Title>
                  <Alert.Description>{mic.reason} Загрузите готовый файл записи или расшифровки ниже.</Alert.Description>
                </Alert.Content>
              </Alert>
            )}

            {!recording ? (
              <DropZone>
                <DropZone.Area
                  className="rounded-2xl"
                  isDisabled={!ready || uploading}
                  onDrop={async (e: DropEvent) => {
                    const item = e.items.find((i: DropEvent["items"][number]): i is FileDropItem => i.kind === "file");
                    if (item) void upload(await item.getFile());
                  }}
                >
                  <DropZone.Icon>
                    <FileArrowUp />
                  </DropZone.Icon>
                  <DropZone.Label>{mic.ok ? "Или загрузите готовый файл" : "Загрузить файл"}</DropZone.Label>
                  <DropZone.Description>Звук (mp3, m4a, wav, webm) или расшифровка с ролями (json, txt)</DropZone.Description>
                  <DropZone.Trigger>Выбрать файл</DropZone.Trigger>
                </DropZone.Area>
                <DropZone.Input accept={ACCEPT} onSelect={(files) => files[0] && void upload(files[0])} />
              </DropZone>
            ) : null}
          </Card.Content>
        </Card>

        <PendingList items={queue.items.filter((x) => x.id !== activeId)} storeError={queue.storeError} onSendNow={queue.sendNow} />

        <section className="flex flex-col gap-3">
          <h2 className="text-base font-medium">{managerId ? "Мои записи" : "Все записи"}</h2>
          {recs.error && !recs.data ? (
            <ErrorState message={recs.error} onRetry={recs.reload} />
          ) : mine.length ? (
            <div className="flex flex-col gap-2">
              {mine.map((r) => <RecordingCard key={r.id} r={r} onReprocess={recs.reload} />)}
            </div>
          ) : recs.loading ? (
            <p className="text-muted text-sm">Загружаем…</p>
          ) : (
            <EmptyBlock description="Сделайте первую запись или загрузите файл." icon={<Microphone />} title="Записей пока нет" />
          )}
        </section>
      </main>
      <AddManagerModal
        isOpen={addingManager}
        onAdded={(m) => {
          managers.reload();
          setManagerId(String(m.id));
        }}
        onClose={() => setAddingManager(false)}
      />
    </div>
  );
}

function RecordingCard({r, onReprocess}: {r: Recording; onReprocess: () => void}) {
  const [busy, setBusy] = useState(false);
  const failed = r.status === "error";
  const current = r.status === "done" ? RECORDING_STEPS.length : stepIndex(r.status);
  const visits = r.visits ?? (r.visit_ids ?? []).map((id, i) => ({id, no: i + 1}));
  const date = (r as Recording & {date?: string}).date;
  const title = (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-foreground truncate text-sm font-medium">
        {r.location || "СНТ не указано"}
        <span className="text-muted font-normal"> · {date ? fmtDate(date) : fmtDateTime(r.created_at)}</span>
      </span>
      <span className="text-muted truncate text-xs">
        {r.manager ?? "Менеджер не указан"} · {r.kind === "audio" ? "звук" : "расшифровка"}
        {r.duration_sec ? ` · ${fmtDuration(r.duration_sec)}` : ""}
      </span>
    </div>
  );

  // Готовая запись — одна строка, вся кликабельна и ведёт в выезд.
  if (r.status === "done") {
    const inner = (
      <>
        {title}
        <Chip className="shrink-0" color="success" size="sm" variant="soft">
          готово · {visits.length} {plural(visits.length, ["визит", "визита", "визитов"])}
        </Chip>
        <ArrowRight className="text-muted group-hover:text-foreground size-4 shrink-0 transition-colors" />
      </>
    );
    const cls = "bg-surface hover:bg-surface-secondary sv-lift group grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-4 rounded-2xl px-5 py-3.5";
    return r.shift_id != null ? (
      <DrilldownLink className={`${cls} outline-none focus-visible:ring-2 focus-visible:ring-accent/40`} to={`/shifts/${r.shift_id}`}>
        {inner}
      </DrilldownLink>
    ) : (
      <div className={cls}>{inner}</div>
    );
  }

  const again = async () => {
    setBusy(true);
    try {
      await api.reprocess(r.id);
      toast.success("Запись отправлена на разбор заново");
      onReprocess();
    } catch (e) {
      toast.danger("Не получилось", {description: e instanceof Error ? e.message : undefined});
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="rounded-2xl">
      <Card.Content className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          {title}
          <Chip className="shrink-0" color={failed ? "danger" : "accent"} size="sm" variant="soft">
            {failed ? "ошибка" : r.progress ? `в работе · ${r.progress}` : "в работе"}
          </Chip>
        </div>
        {!failed ? (
          <Stepper currentStep={current} size="sm">
            {RECORDING_STEPS.map((st) => (
              <Stepper.Step key={st.code}>
                <Stepper.Indicator />
                <Stepper.Content>
                  <Stepper.Title>{st.title}</Stepper.Title>
                </Stepper.Content>
                <Stepper.Separator />
              </Stepper.Step>
            ))}
          </Stepper>
        ) : (
          <div className="bg-danger/8 flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-danger text-sm font-medium">Разбор остановился</span>
              <span className="text-foreground text-sm">{r.error ?? "Неизвестная ошибка"}</span>
            </div>
            <Button isPending={busy} size="sm" variant="secondary" onPress={again}>
              <ArrowRotateLeft className="size-4" />
              Разобрать заново
            </Button>
          </div>
        )}
      </Card.Content>
    </Card>
  );
}

/** Записи, которые лежат в браузере и ждут отправки. */
function PendingList({items, storeError, onSendNow}: {items: PendingRec[]; storeError: string | null; onSendNow: (id: string) => void}) {
  if (!items.length && !storeError) return null;
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-base font-medium">Ждут отправки · {items.length}</h2>
        <p className="text-muted text-xs">Записи хранятся в этом браузере, пока сервер не подтвердит приём. Закрывать вкладку можно.</p>
      </div>
      {storeError ? (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>Браузер не даёт сохранять записи</Alert.Title>
            <Alert.Description>{storeError}. Не закрывайте вкладку, пока запись не отправится.</Alert.Description>
          </Alert.Content>
        </Alert>
      ) : null}
      {items.map((p) => {
        const waiting = p.status === "waiting";
        const sending = p.status === "sending";
        return (
          <div key={p.id} className="bg-surface grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 rounded-2xl px-5 py-3.5" data-pending={p.status}>
            <span className={`flex size-9 items-center justify-center rounded-full ${waiting ? "bg-warning/15 text-warning" : "bg-accent/12 text-accent"}`}>
              <CloudArrowUpIn className={`size-4 ${sending ? "sv-blink" : ""}`} />
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-foreground truncate text-sm font-medium">
                {p.locationName} <span className="text-muted font-normal">· {fmtDate(p.date)} · {fmtDuration(p.durationSec)} · {(p.size / 1024 / 1024).toFixed(1).replace(".", ",")} МБ</span>
              </span>
              <span className={`text-xs ${waiting ? "text-warning" : "text-muted"}`}>
                {sending
                  ? "Отправляем…"
                  : waiting
                    ? `Ждёт сети, отправится сама${p.lastError && p.lastError !== "Нет сети" ? ` (${p.lastError})` : ""}`
                    : p.recovered
                      ? "Восстановлена после закрытия вкладки, отправляется"
                      : "В очереди на отправку"}
              </span>
            </div>
            <Tooltip delay={200}>
              <Tooltip.Trigger>
                <Button isDisabled={sending} size="sm" variant="secondary" onPress={() => onSendNow(p.id)}>
                  Отправить сейчас
                </Button>
              </Tooltip.Trigger>
              <Tooltip.Content>Попробовать отправить, не дожидаясь следующей попытки</Tooltip.Content>
            </Tooltip>
          </div>
        );
      })}
    </section>
  );
}

function formatTimer(s: number) {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h ? `${h}:` : ""}${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

function localStorageGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}

function localStorageSet(k: string, v: string | null) {
  try {
    if (v == null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* не страшно */
  }
}
