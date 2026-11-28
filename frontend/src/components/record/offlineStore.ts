/**
 * Запись без сети: куски звука и сведения о записи лежат в IndexedDB браузера,
 * пока сервер не подтвердит приём. Переживает закрытую вкладку и пропавший интернет.
 */

export type PendingStatus = "recording" | "queued" | "sending" | "waiting";

export interface PendingRec {
  id: string;
  createdAt: number;
  mime: string;
  shiftId: number;
  managerId: number | null;
  locationName: string;
  date: string;
  durationSec: number;
  size: number;
  status: PendingStatus;
  attempts: number;
  nextTryAt: number;
  lastError: string | null;
  /** Вкладка закрылась во время записи — собрали из сохранённых кусков. */
  recovered?: boolean;
}

const DB = "skynet-recorder";
const RECS = "recs";
const CHUNKS = "chunks";

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("Браузер не даёт сохранять записи на этом компьютере"));
      return;
    }
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains(RECS)) d.createObjectStore(RECS, {keyPath: "id"});
      if (!d.objectStoreNames.contains(CHUNKS)) {
        const s = d.createObjectStore(CHUNKS, {autoIncrement: true});
        s.createIndex("recId", "recId");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB недоступна"));
  });
  dbPromise.catch(() => {
    dbPromise = null;
  });
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("Запись в хранилище прервана"));
  });
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putRec(rec: PendingRec): Promise<void> {
  const tx = (await db()).transaction(RECS, "readwrite");
  tx.objectStore(RECS).put(rec);
  await done(tx);
}

export async function patchRec(id: string, patch: Partial<PendingRec>): Promise<PendingRec | null> {
  const tx = (await db()).transaction(RECS, "readwrite");
  const store = tx.objectStore(RECS);
  const cur = (await wrap(store.get(id))) as PendingRec | undefined;
  if (!cur) {
    await done(tx);
    return null;
  }
  const next = {...cur, ...patch};
  store.put(next);
  await done(tx);
  return next;
}

export async function addChunk(recId: string, idx: number, blob: Blob): Promise<void> {
  const tx = (await db()).transaction([CHUNKS, RECS], "readwrite");
  tx.objectStore(CHUNKS).add({recId, idx, blob});
  const recs = tx.objectStore(RECS);
  const cur = (await wrap(recs.get(recId))) as PendingRec | undefined;
  if (cur) recs.put({...cur, size: cur.size + blob.size});
  await done(tx);
}

export async function listRecs(): Promise<PendingRec[]> {
  const tx = (await db()).transaction(RECS, "readonly");
  const all = (await wrap(tx.objectStore(RECS).getAll())) as PendingRec[];
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

export async function getBlob(rec: PendingRec): Promise<Blob> {
  const tx = (await db()).transaction(CHUNKS, "readonly");
  const rows = (await wrap(tx.objectStore(CHUNKS).index("recId").getAll(rec.id))) as {idx: number; blob: Blob}[];
  rows.sort((a, b) => a.idx - b.idx);
  return new Blob(
    rows.map((r) => r.blob),
    {type: rec.mime},
  );
}

export async function deleteRec(id: string): Promise<void> {
  const tx = (await db()).transaction([CHUNKS, RECS], "readwrite");
  tx.objectStore(RECS).delete(id);
  const idx = tx.objectStore(CHUNKS).index("recId");
  const keys = await wrap(idx.getAllKeys(id));
  for (const k of keys) tx.objectStore(CHUNKS).delete(k);
  await done(tx);
}
