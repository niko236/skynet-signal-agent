import type {DropEvent, FileDropItem} from "@react-types/shared";

import {CircleCheck, CircleXmark, FileArrowUp, Plus, Xmark} from "@gravity-ui/icons";
import {Button, Chip, Label, ListBox, Modal, Select, Spinner, toast} from "@heroui/react";
import {DropZone} from "@heroui-pro/react";
import {useEffect, useMemo, useState} from "react";
import {useNavigate} from "react-router-dom";

import type {NamedRef, OverviewShift} from "../api/types";
import {api, refs} from "../api/client";
import {fmtDate} from "../lib/format";

import {ShiftFields, emptyShift, todayIso, type ShiftFormValue} from "./ShiftForm";

const ACCEPT = "audio/*,video/webm,.mp3,.m4a,.wav,.ogg,.webm,.json,.txt";
const OK_EXT = /\.(mp3|m4a|wav|ogg|webm|mp4|aac|flac|json|txt)$/i;

type FileState = {file: File; status: "wait" | "sending" | "done" | "error"; error?: string};

function sizeText(b: number) {
  return b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1).replace(".", ",")} МБ` : `${Math.max(1, Math.round(b / 1024))} КБ`;
}

/**
 * «Загрузить записи смены» — окно руководителя: выезд (существующий или новый), чьи разговоры,
 * несколько файлов сразу. После отправки открывается выезд, где видны шаги разбора по каждой записи.
 */
export function UploadRecordings({
  isOpen,
  onClose,
  shiftId,
  initialFiles,
}: {
  isOpen: boolean;
  onClose: () => void;
  /** Выезд уже выбран (кнопка «Добавить запись» на странице выезда). */
  shiftId?: number;
  /** Файлы, перетащенные на страницу. */
  initialFiles?: File[];
}) {
  const navigate = useNavigate();
  const [shifts, setShifts] = useState<OverviewShift[]>([]);
  const [managers, setManagers] = useState<NamedRef[]>([]);
  const [choice, setChoice] = useState<string | null>(null);
  const [newShift, setNewShift] = useState<ShiftFormValue>(emptyShift);
  const [managerId, setManagerId] = useState<string | null>(null);
  const [files, setFiles] = useState<FileState[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setChoice(shiftId ? String(shiftId) : null);
    setNewShift(emptyShift());
    setFiles((initialFiles ?? []).map((file) => ({file, status: "wait"})));
    setBusy(false);
    api.overview({sort: "date", order: "desc", limit: 40}).then((o) => setShifts(o.shifts)).catch(() => setShifts([]));
    api.managers().then((m) => setManagers(m.map(({id, name}) => ({id, name})))).catch(() => setManagers([]));
  }, [isOpen, shiftId, initialFiles]);

  // Сегодняшние — первыми; выбранный выезд мог не попасть в последние 40 — подгрузим.
  useEffect(() => {
    if (!isOpen || !shiftId || shifts.some((s) => s.id === shiftId)) return;
    api
      .shift(shiftId)
      .then((d) =>
        setShifts((list) => [
          {id: d.shift.id, date: d.shift.date, location: d.shift.location, district: d.shift.district, managers: d.shift.managers ?? [], visits: d.visits.length, applications: d.totals.applications, conversion_pct: d.totals.conversion_pct, lost_seller: d.totals.lost_seller, lost_external: d.totals.lost_external, top_reason: null, status: d.status ?? "done", is_training: d.shift.is_training},
          ...list,
        ]),
      )
      .catch(() => undefined);
  }, [isOpen, shiftId, shifts]);

  const chosen = shifts.find((s) => String(s.id) === choice) ?? null;
  // Менеджер по умолчанию — единственный на выезде.
  useEffect(() => {
    const list = chosen ? refs(chosen.managers) : [];
    if (list.length === 1 && list[0].id != null) setManagerId(String(list[0].id));
  }, [chosen]);

  const options = useMemo(() => {
    const t = todayIso();
    return [...shifts].sort((a, b) => Number(b.date === t) - Number(a.date === t) || b.date.localeCompare(a.date));
  }, [shifts]);

  const newReady = newShift.location_name.trim().length > 1 && /^\d{4}-\d{2}-\d{2}$/.test(newShift.date);
  const shiftReady = choice === "new" ? newReady : !!chosen;
  const pending = files.filter((f) => f.status !== "done");
  const ready = shiftReady && !!managerId && pending.length > 0 && !busy;

  // Для нового выезда «чьи разговоры» по умолчанию — первый отмеченный менеджер.
  useEffect(() => {
    if (choice === "new" && newShift.manager_ids.length && !newShift.manager_ids.includes(Number(managerId))) setManagerId(String(newShift.manager_ids[0]));
  }, [choice, newShift.manager_ids, managerId]);

  const addFiles = (list: File[]) => {
    const good = list.filter((f) => OK_EXT.test(f.name) || f.type.startsWith("audio/"));
    if (good.length < list.length) toast.warning("Часть файлов пропущена", {description: "Подходят звук (mp3, m4a, wav, ogg, webm) и расшифровки (json, txt)"});
    setFiles((cur) => [...cur, ...good.filter((g) => !cur.some((c) => c.file.name === g.name && c.file.size === g.size)).map((file) => ({file, status: "wait" as const}))]);
  };

  const destination =
    choice === "new"
      ? newReady
        ? `новый выезд ${fmtDate(newShift.date)} · ${newShift.location_name.trim()}`
        : null
      : chosen
        ? `выезд ${fmtDate(chosen.date)} · ${chosen.location}`
        : null;

  const send = async () => {
    setBusy(true);
    try {
      let id = Number(choice);
      let location = chosen?.location ?? newShift.location_name.trim();
      let date = chosen?.date ?? newShift.date;
      if (choice === "new") {
        const s = await api.createShift({...newShift, location_name: newShift.location_name.trim(), manager_ids: newShift.manager_ids.length ? newShift.manager_ids : managerId ? [Number(managerId)] : []});
        id = s.id;
        location = s.location;
        date = s.date;
        setChoice(String(s.id));
      }
      let ok = 0;
      for (let i = 0; i < files.length; i++) {
        if (files[i].status === "done") continue;
        setFiles((cur) => cur.map((f, j) => (j === i ? {...f, status: "sending", error: undefined} : f)));
        const form = new FormData();
        form.append("file", files[i].file);
        form.append("shift_id", String(id));
        if (managerId) form.append("manager_id", managerId);
        form.append("location_name", location);
        form.append("date", date);
        try {
          await api.uploadRecording(form);
          ok++;
          setFiles((cur) => cur.map((f, j) => (j === i ? {...f, status: "done"} : f)));
        } catch (e) {
          setFiles((cur) => cur.map((f, j) => (j === i ? {...f, status: "error", error: e instanceof Error ? e.message : "Не удалось отправить"} : f)));
        }
      }
      if (ok) {
        toast.success(`${ok} ${ok === 1 ? "запись отправлена" : "записи отправлены"} на разбор`, {description: "На странице выезда видно, как идёт разбор"});
        onClose();
        navigate(`/shifts/${id}`);
      }
    } catch (e) {
      toast.danger("Не удалось создать выезд", {description: e instanceof Error ? e.message : undefined});
    } finally {
      setBusy(false);
    }
  };

  const shiftManagers = chosen
    ? refs(chosen.managers).filter((m): m is NamedRef => m.id != null)
    : choice === "new"
      ? managers.filter((m) => newShift.manager_ids.includes(m.id))
      : [];
  const managerOptions = shiftManagers.length ? [...shiftManagers, ...managers.filter((m) => !shiftManagers.some((x) => x.id === m.id))] : managers;

  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={(o) => !o && !busy && onClose()}>
      <Modal.Container scroll="inside" size="lg">
        <Modal.Dialog aria-label="Загрузить записи смены">
          <Modal.Header className="flex flex-col items-start gap-1">
            <Modal.Heading className="text-lg font-medium">Загрузить записи смены</Modal.Heading>
            <p className="text-muted text-sm">Звук разговоров или готовые расшифровки. Визиты, причины отказов и ошибки появятся после разбора.</p>
          </Modal.Header>
          <Modal.Body className="flex flex-col gap-5">
            <div className="flex flex-col gap-3">
              <Select isDisabled={busy || !!shiftId} placeholder="Выберите выезд" selectedKey={choice} onSelectionChange={(k) => setChoice(k == null ? null : String(k))}>
                <Label>Выезд</Label>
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
                    {options.map((s) => (
                      <ListBox.Item key={s.id} id={String(s.id)} textValue={`${fmtDate(s.date)} · ${s.location}`}>
                        <div className="flex w-full items-center justify-between gap-3">
                          <span>
                            {fmtDate(s.date)} · {s.location}
                          </span>
                          {s.date === todayIso() ? (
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
              {choice === "new" ? (
                <div className="bg-default/40 rounded-2xl p-4">
                  <ShiftFields value={newShift} onChange={setNewShift} />
                </div>
              ) : null}
            </div>

            {choice ? (
              <Select isDisabled={busy} placeholder="Выберите менеджера" selectedKey={managerId} onSelectionChange={(k) => setManagerId(k == null ? null : String(k))}>
                <Label>Чьи разговоры</Label>
                <Select.Trigger>
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    {managerOptions.map((m) => (
                      <ListBox.Item key={m.id} id={String(m.id)} textValue={m.name}>
                        {m.name}
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    ))}
                  </ListBox>
                </Select.Popover>
              </Select>
            ) : null}

            <DropZone>
              <DropZone.Area
                className="rounded-2xl"
                isDisabled={busy}
                onDrop={async (e: DropEvent) => {
                  const items = e.items.filter((i: DropEvent["items"][number]): i is FileDropItem => i.kind === "file");
                  addFiles(await Promise.all(items.map((i) => i.getFile())));
                }}
              >
                <DropZone.Icon>
                  <FileArrowUp />
                </DropZone.Icon>
                <DropZone.Label>Перетащите файлы сюда</DropZone.Label>
                <DropZone.Description>Можно несколько сразу: звук (mp3, m4a, wav, webm) или расшифровки с ролями (json, txt)</DropZone.Description>
                <DropZone.Trigger>Выбрать файлы</DropZone.Trigger>
              </DropZone.Area>
              <DropZone.Input multiple accept={ACCEPT} onSelect={(list) => addFiles([...list])} />
            </DropZone>

            {files.length ? (
              <ul className="flex flex-col gap-1.5">
                {files.map((f, i) => (
                  <li key={`${f.file.name}-${i}`} className="bg-default/50 flex items-center gap-3 rounded-xl px-3 py-2 text-sm">
                    {f.status === "sending" ? (
                      <Spinner size="sm" />
                    ) : f.status === "done" ? (
                      <CircleCheck className="text-success size-4 shrink-0" />
                    ) : f.status === "error" ? (
                      <CircleXmark className="text-danger size-4 shrink-0" />
                    ) : (
                      <FileArrowUp className="text-muted size-4 shrink-0" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="text-foreground block truncate">{f.file.name}</span>
                      <span className={`text-xs ${f.status === "error" ? "text-danger" : "text-muted"}`}>
                        {f.status === "error" ? f.error : `${sizeText(f.file.size)} · ${/\.(json|txt)$/i.test(f.file.name) ? "расшифровка" : "звук"}${f.status === "done" ? " · отправлен" : ""}`}
                      </span>
                    </span>
                    {f.status === "wait" || f.status === "error" ? (
                      <Button isIconOnly aria-label="Убрать файл" size="sm" variant="ghost" onPress={() => setFiles((cur) => cur.filter((_, j) => j !== i))}>
                        <Xmark className="size-4" />
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}

            <div className={`rounded-xl px-4 py-3 text-sm ${destination ? "bg-accent/10" : "bg-default/60"}`}>
              {destination ? (
                <>
                  <span className="text-muted">Записи попадут в </span>
                  <span className="text-foreground font-medium">{destination}</span>
                </>
              ) : (
                <span className="text-muted">Выберите выезд — тогда будет видно, куда попадут записи.</span>
              )}
            </div>
          </Modal.Body>
          <Modal.Footer className="flex justify-end gap-2">
            <Button isDisabled={busy} variant="tertiary" onPress={onClose}>
              Отмена
            </Button>
            <Button isDisabled={!ready} isPending={busy} onPress={send}>
              <FileArrowUp className="size-4" />
              {pending.length > 1 ? `Отправить ${pending.length} файла на разбор` : "Отправить на разбор"}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

/** Перетаскивание файла на страницу открывает окно загрузки с этим файлом. */
export function useFileDropOpen(onFiles: (files: File[]) => void) {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const over = (e: DragEvent) => hasFiles(e) && e.preventDefault();
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      // Внутри открытого окна загрузки файлы принимает его собственная зона.
      if ((e.target as HTMLElement | null)?.closest?.("[role=dialog]")) {
        depth = 0;
        setDragging(false);
        return;
      }
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const list = [...(e.dataTransfer?.files ?? [])];
      if (list.length) onFiles(list);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [onFiles]);
  return dragging;
}

/** Подсказка поверх страницы, пока над ней держат файл. */
export function DropHint({show}: {show: boolean}) {
  if (!show) return null;
  return (
    <div className="bg-background/80 pointer-events-none fixed inset-0 z-50 flex items-center justify-center backdrop-blur-sm">
      <div className="bg-surface flex flex-col items-center gap-2 rounded-3xl px-10 py-8">
        <FileArrowUp className="text-accent size-8" />
        <span className="text-foreground text-base font-medium">Отпустите, чтобы загрузить записи смены</span>
      </div>
    </div>
  );
}
