"""Создание записи: сохранение файла, разбор расшифровки, выезд и место."""
import shutil, datetime
from pathlib import Path
from . import config, db, checks, stt, pipeline
from .db import jd

AUDIO_EXT = {".webm", ".ogg", ".oga", ".opus", ".mp3", ".wav", ".m4a", ".aac", ".mp4", ".flac"}
TEXT_EXT = {".json", ".txt"}


def get_location(location_name, district=""):
    name = " ".join((location_name or "").split())
    loc = next((l for l in db.q("SELECT * FROM locations") if l["name"].casefold() == name.casefold()), None)
    if loc:
        if district and not loc["district"]:
            db.ex("UPDATE locations SET district=? WHERE id=?", (district, loc["id"]))
        return loc["id"]
    return db.ex("INSERT INTO locations(name,district) VALUES(?,?)", (name, district or ""))


def get_shift(date, location_name, district="", is_training=False):
    lid = get_location(location_name, district)
    s = db.q1("SELECT * FROM shifts WHERE date=? AND location_id=? AND is_training=?", (date, lid, int(is_training)))
    return s["id"] if s else db.ex("INSERT INTO shifts(date,location_id,is_training) VALUES(?,?,?)", (date, lid, int(is_training)))


def create_recording(filename, content: bytes, manager_id, location_name, date=None, source="upload", is_training=False, district="", enqueue=True, shift_id=None):
    ext = Path(filename or "").suffix.lower()
    if ext not in AUDIO_EXT | TEXT_EXT:
        raise ValueError("Неподходящий формат файла. Нужен звук (webm, ogg, mp3, wav, m4a) или расшифровка (.json, .txt)")
    if not content:
        raise ValueError("Файл пустой")
    if not db.q1("SELECT id FROM managers WHERE id=?", (manager_id,)):
        raise ValueError("Менеджер не найден")
    if shift_id:
        sh = db.q1("SELECT * FROM shifts WHERE id=?", (shift_id,))
        if not sh:
            raise ValueError("Выезд не найден")
    else:
        location_name = (location_name or "").strip() or "Без названия"
        date = date or datetime.date.today().isoformat()
        try:
            datetime.date.fromisoformat(date)
        except ValueError:
            raise ValueError("Дата должна быть в формате ГГГГ-ММ-ДД")
    kind = "audio" if ext in AUDIO_EXT else "transcript"
    segs = None
    est = 0
    if kind == "transcript":
        try:
            segs, est = checks.parse_transcript(content.decode("utf-8-sig"), filename)
        except UnicodeDecodeError:
            raise ValueError("Файл должен быть в кодировке UTF-8")
        except Exception as e:
            raise ValueError(f"Не удалось прочитать расшифровку: {e}")
    sid = shift_id or get_shift(date, location_name, district, is_training)
    db.ex("INSERT OR IGNORE INTO shift_managers(shift_id, manager_id) VALUES(?,?)", (sid, manager_id))
    rid = db.ex("INSERT INTO recordings(shift_id,manager_id,source,kind,status,created_at,is_training,timing_estimated) VALUES(?,?,?,?,?,?,?,?)",
                (sid, manager_id, source, kind, "uploaded", pipeline.now(), int(is_training), int(bool(est))))
    d = config.UPLOADS / str(rid)
    d.mkdir(parents=True, exist_ok=True)
    path = d / ("orig" + ext)
    path.write_bytes(content)
    if kind == "audio":
        dur = stt.duration(path)
        db.ex("UPDATE recordings SET orig_path=?, media_path=?, media_url=?, duration_sec=? WHERE id=?", (str(path), str(path), f"/media/{rid}", dur, rid))
    else:
        pipeline.save_segments(rid, segs)
        db.ex("UPDATE recordings SET orig_path=?, duration_sec=? WHERE id=?", (str(path), segs[-1]["end_sec"], rid))
    if enqueue:
        pipeline.enqueue(rid)
    return rid


def recording_out(r):
    mgr = db.q1("SELECT name FROM managers WHERE id=?", (r["manager_id"],))
    s = db.q1("SELECT s.date, l.name FROM shifts s JOIN locations l ON l.id=s.location_id WHERE s.id=?", (r["shift_id"],))
    vids = [x["id"] for x in db.q("SELECT id FROM visits WHERE recording_id=? ORDER BY no", (r["id"],))]
    return {"id": r["id"], "shift_id": r["shift_id"], "manager_id": r["manager_id"], "manager": mgr["name"] if mgr else None,
            "date": s["date"] if s else None, "location": s["name"] if s else None, "source": r["source"], "kind": r["kind"],
            "media_url": f"/media/{r['id']}" if r["media_path"] else None, "duration_sec": r["duration_sec"], "status": r["status"],
            "error": r["error"], "progress": r["progress"] or "", "timing_estimated": bool(r["timing_estimated"]),
            "created_at": r["created_at"], "is_training": bool(r["is_training"]), "visit_ids": vids}
