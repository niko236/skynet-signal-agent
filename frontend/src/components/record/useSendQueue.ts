import {useCallback, useEffect, useRef, useState} from "react";

import {api} from "../../api/client";

import {deleteRec, getBlob, listRecs, patchRec, type PendingRec} from "./offlineStore";

/** Пауза перед следующей попыткой: 5, 10, 20, 40 секунд, дальше раз в минуту. */
function backoff(attempts: number) {
  return Math.min(60, 5 * 2 ** Math.max(0, attempts - 1)) * 1000;
}

/**
 * Очередь отправки записей, сохранённых в браузере. Отправляет сама: сразу после записи,
 * по таймеру с нарастающей паузой и как только браузер сообщает, что сеть вернулась.
 * После подтверждения сервера запись удаляется из хранилища.
 */
export function useSendQueue({activeId, onSent}: {activeId: string | null; onSent: () => void}) {
  const [items, setItems] = useState<PendingRec[]>([]);
  const [storeError, setStoreError] = useState<string | null>(null);
  const busy = useRef(false);
  const active = useRef(activeId);
  active.current = activeId;
  const sentCb = useRef(onSent);
  sentCb.current = onSent;

  const refresh = useCallback(async () => {
    try {
      setItems(await listRecs());
    } catch (e) {
      setStoreError(e instanceof Error ? e.message : "Хранилище браузера недоступно");
    }
  }, []);

  const sendOne = useCallback(async (rec: PendingRec): Promise<boolean> => {
    await patchRec(rec.id, {status: "sending"});
    await refresh();
    try {
      const blob = await getBlob(rec);
      if (!blob.size) throw new Error("Запись пустая");
      const ext = rec.mime.includes("mp4") ? "m4a" : "webm";
      const form = new FormData();
      form.append("file", new File([blob], `zapis-${rec.createdAt}.${ext}`, {type: rec.mime}));
      form.append("shift_id", String(rec.shiftId));
      if (rec.managerId != null) form.append("manager_id", String(rec.managerId));
      form.append("location_name", rec.locationName);
      form.append("date", rec.date);
      await api.uploadRecording(form);
      await deleteRec(rec.id);
      sentCb.current();
      return true;
    } catch (e) {
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      const attempts = rec.attempts + 1;
      await patchRec(rec.id, {
        status: "waiting",
        attempts,
        nextTryAt: Date.now() + backoff(attempts),
        lastError: offline ? "Нет сети" : e instanceof Error ? e.message : "Сервер не ответил",
      });
      return false;
    } finally {
      await refresh();
    }
  }, [refresh]);

  /** Пройти очередь: отправить всё, чему пришло время (force — не ждать паузу). */
  const run = useCallback(
    async (force = false) => {
      if (busy.current) return;
      busy.current = true;
      try {
        const list = await listRecs();
        for (const rec of list) {
          if (rec.id === active.current) continue; // ещё пишется
          if (rec.status === "recording") {
            // Вкладку закрыли посреди записи: отправляем то, что успело сохраниться.
            await patchRec(rec.id, {status: "queued", recovered: true});
            rec.status = "queued";
          }
          if (!force && rec.status === "waiting" && rec.nextTryAt > Date.now()) continue;
          if (!force && navigator.onLine === false) {
            await patchRec(rec.id, {status: "waiting", lastError: "Нет сети", nextTryAt: Date.now() + backoff(rec.attempts || 1)});
            continue;
          }
          const ok = await sendOne(rec);
          if (!ok && navigator.onLine === false) break;
        }
      } catch (e) {
        setStoreError(e instanceof Error ? e.message : "Хранилище браузера недоступно");
      } finally {
        busy.current = false;
        await refresh();
      }
    },
    [refresh, sendOne],
  );

  useEffect(() => {
    void run();
    const onOnline = () => void run(true);
    window.addEventListener("online", onOnline);
    const t = window.setInterval(() => void run(), 5000);
    return () => {
      window.removeEventListener("online", onOnline);
      window.clearInterval(t);
    };
  }, [run]);

  return {items, storeError, refresh, run, sendNow: (id: string) => {
    void patchRec(id, {nextTryAt: 0}).then(() => run(true));
  }};
}
