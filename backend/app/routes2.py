"""Вторая очередь: код администратора, настройки из кабинета, выезды, менеджеры, СНТ, удаление записей."""
import shutil, datetime
from fastapi import APIRouter, Request, Header
from . import config, db, summary, ingest, llm, pipeline
from .db import jl

router = APIRouter()


class ApiError(Exception):
    def __init__(self, msg, code=400):
        self.msg, self.code = msg, code


def admin(request: Request):
    code = config.env("ADMIN_CODE")
    if not code:
        raise ApiError("Изменение отключено: не задан ADMIN_CODE", 403)
    import hmac
    if not hmac.compare_digest(request.headers.get("x-admin-code", ""), code):
        raise ApiError("Нужен код администратора", 403)


async def body(request):
    try:
        d = await request.json()
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


@router.post("/api/admin/check")
def admin_check(request: Request):
    admin(request)
    return {"ok": True}

# ------------------------------------------------------------- настройки

def _hint(k):
    k = config.env(k)
    return k[-4:] if len(k) >= 8 else None


def _integrations():
    from . import notify
    base = config.public_url()
    return {"api_docs_url": base + "/docs", "record_url": base + "/record",
            "webhook": {"configured": notify.configured("webhook"), "last": notify.last_delivery("webhook")},
            "telegram": {"configured": notify.configured("telegram"), "last": notify.last_delivery("telegram")}}


def settings_out():
    prov = llm.provider()
    return {"editable": bool(config.env("ADMIN_CODE")),
            "stt": {"provider": config.STT_PROVIDER(), "base_url": config.STT_BASE_URL(), "model": config.STT_MODEL(),
                    "has_key": bool(config.STT_API_KEY()), "key_hint": _hint("STT_API_KEY")},
            "llm": {"provider": prov, "base_url": config.LLM_BASE_URL(),
                    "model": config.LLM_MODEL() if prov == "openai" else config.env("CLAUDE_CLI_MODEL", "sonnet"),
                    "verify_model": config.LLM_VERIFY_MODEL() if prov == "openai" else config.env("CLAUDE_CLI_MODEL", "sonnet"),
                    "has_key": bool(config.LLM_API_KEY()) if prov == "openai" else True, "key_hint": _hint("LLM_API_KEY")},
            "notify": {"webhook_url": config.env("WEBHOOK_URL"), "telegram_chat_id": config.env("TELEGRAM_CHAT_ID"), "public_url": config.public_url(),
                       "has_telegram_token": bool(config.env("TELEGRAM_BOT_TOKEN")), "telegram_token_hint": _hint("TELEGRAM_BOT_TOKEN")},
            "integrations": _integrations(),
            "limits": {"daily_budget_rub": float(config.env("DAILY_BUDGET_RUB", "0") or 0), "spent_today_rub": round(llm.spent_today(), 2),
                       "daily_recordings_limit": int(config.env("DAILY_RECORDINGS_LIMIT", "30") or 30),
                       "max_upload_mb": int(config.env("MAX_UPLOAD_MB", "60") or 60), "max_audio_minutes": float(config.env("MAX_AUDIO_MINUTES", "30") or 30)}}


@router.get("/api/settings")
def get_settings():
    return settings_out()


@router.put("/api/settings")
async def put_settings(request: Request):
    admin(request)
    d = await body(request)
    up = {}
    for sec, pre in (("stt", "STT_"), ("llm", "LLM_")):
        x = d.get(sec) or {}
        if not isinstance(x, dict):
            raise ApiError("Неверная форма настроек")
        for f, env in (("provider", "PROVIDER"), ("base_url", "BASE_URL"), ("model", "MODEL"), ("verify_model", "VERIFY_MODEL"), ("api_key", "API_KEY")):
            if f in x and x[f] is not None and not (sec == "stt" and f == "verify_model"):
                v = str(x[f]).strip()
                if f == "api_key" and not v:
                    continue
                if f == "provider" and v not in (("nexara", "openai", "none") if sec == "stt" else ("openai", "claude-cli")):
                    raise ApiError("Неизвестный провайдер")
                if f == "base_url" and v and not v.startswith(("http://", "https://")):
                    raise ApiError("Адрес должен начинаться с http:// или https://")
                up[pre + env] = v
    nt = d.get("notify") or {}
    for f, env in (("webhook_url", "WEBHOOK_URL"), ("telegram_bot_token", "TELEGRAM_BOT_TOKEN"), ("telegram_chat_id", "TELEGRAM_CHAT_ID"), ("public_url", "PUBLIC_URL")):
        if f in nt and nt[f] is not None:
            v = str(nt[f]).strip()
            if f == "telegram_bot_token" and not v:
                continue
            if f in ("webhook_url", "public_url") and v and not v.startswith(("http://", "https://")):
                raise ApiError("Адрес должен начинаться с http:// или https://")
            up[env] = v
    lim = d.get("limits") or {}
    for f, env, typ in (("daily_budget_rub", "DAILY_BUDGET_RUB", float), ("daily_recordings_limit", "DAILY_RECORDINGS_LIMIT", int),
                        ("max_upload_mb", "MAX_UPLOAD_MB", int), ("max_audio_minutes", "MAX_AUDIO_MINUTES", float)):
        if f in lim and lim[f] is not None:
            try:
                v = typ(lim[f])
            except (TypeError, ValueError):
                raise ApiError("Пределы должны быть числами")
            if v < 0:
                raise ApiError("Пределы не могут быть отрицательными")
            up[env] = v
    config.save_settings(up)
    return settings_out()

# ------------------------------------------------------------- СНТ

@router.get("/api/locations")
def locations():
    return db.q("SELECT l.id, l.name, l.district, (SELECT COUNT(*) FROM shifts s WHERE s.location_id=l.id) shifts FROM locations l ORDER BY l.name")

# ------------------------------------------------------------- выезды

def _shift_out(sid):
    s = db.q1("SELECT * FROM shifts WHERE id=?", (sid,))
    h = summary.shift_head(s)
    return {"id": sid, "date": s["date"], "location": h["location"], "district": h["district"], "managers": h["managers"]}


def _parse_shift(d, need=True):
    name = " ".join(str(d.get("location_name") or "").split())
    date = d.get("date")
    if need and not name:
        raise ApiError("Укажите название СНТ")
    if date is not None:
        try:
            datetime.date.fromisoformat(str(date))
        except ValueError:
            raise ApiError("Дата должна быть в формате ГГГГ-ММ-ДД")
    elif need:
        raise ApiError("Укажите дату выезда")
    ids = d.get("manager_ids")
    if ids is not None:
        if not isinstance(ids, list) or any(not isinstance(i, int) for i in ids):
            raise ApiError("manager_ids — список чисел")
        for i in ids:
            if not db.q1("SELECT id FROM managers WHERE id=?", (i,)):
                raise ApiError("Менеджер не найден")
    return name, date, (d.get("district") or "").strip(), ids


@router.post("/api/shifts")
async def shift_create(request: Request):
    d = await body(request)
    name, date, district, ids = _parse_shift(d)
    sid = ingest.get_shift(str(date), name, district, False)
    for i in ids or []:
        db.ex("INSERT OR IGNORE INTO shift_managers(shift_id, manager_id) VALUES(?,?)", (sid, i))
    return _shift_out(sid)


@router.put("/api/shifts/{sid}")
async def shift_update(sid: int, request: Request):
    s = db.q1("SELECT * FROM shifts WHERE id=?", (sid,))
    if not s:
        raise ApiError("Выезд не найден", 404)
    d = await body(request)
    name, date, district, ids = _parse_shift(d, need=False)
    if name or date:
        lid = ingest.get_location(name, district) if name else s["location_id"]
        nd = str(date) if date else s["date"]
        dup = db.q1("SELECT id FROM shifts WHERE date=? AND location_id=? AND is_training=? AND id!=?", (nd, lid, s["is_training"], sid))
        if dup:
            raise ApiError("Выезд на это СНТ в эту дату уже есть", 409)
        db.ex("UPDATE shifts SET date=?, location_id=? WHERE id=?", (nd, lid, sid))
    elif district:
        db.ex("UPDATE locations SET district=? WHERE id=?", (district, s["location_id"]))
    if name and district:
        db.ex("UPDATE locations SET district=? WHERE id=?", (district, ingest.get_location(name)))
    if ids is not None:
        used = {r["manager_id"] for r in db.q("SELECT manager_id FROM recordings WHERE shift_id=?", (sid,))}
        db.ex("DELETE FROM shift_managers WHERE shift_id=?", (sid,))
        for i in set(ids) | used:
            db.ex("INSERT OR IGNORE INTO shift_managers(shift_id, manager_id) VALUES(?,?)", (sid, i))
    return _shift_out(sid)


def _delete_recording_files(rid):
    d = config.UPLOADS / str(int(rid))
    if d.is_dir() and d.parent == config.UPLOADS:
        shutil.rmtree(d, ignore_errors=True)


def delete_recordings(rids):
    with db.tx() as c:
        for rid in rids:
            for v in c.execute("SELECT id FROM visits WHERE recording_id=?", (rid,)).fetchall():
                c.execute("DELETE FROM findings WHERE visit_id=?", (v["id"],))
            c.execute("DELETE FROM visits WHERE recording_id=?", (rid,))
            c.execute("DELETE FROM segments WHERE recording_id=?", (rid,))
            c.execute("DELETE FROM recordings WHERE id=?", (rid,))
    for rid in rids:
        _delete_recording_files(rid)


@router.delete("/api/shifts/{sid}")
def shift_delete(sid: int, request: Request):
    admin(request)
    if not db.q1("SELECT id FROM shifts WHERE id=?", (sid,)):
        raise ApiError("Выезд не найден", 404)
    busy = db.q1("SELECT 1 FROM recordings WHERE shift_id=? AND status NOT IN ('done','error')", (sid,))
    if busy:
        raise ApiError("В выезде есть запись в обработке. Подождите, пока она закончится", 409)
    delete_recordings([r["id"] for r in db.q("SELECT id FROM recordings WHERE shift_id=?", (sid,))])
    db.ex("DELETE FROM memos WHERE shift_id=?", (sid,))
    db.ex("DELETE FROM shift_managers WHERE shift_id=?", (sid,))
    db.ex("DELETE FROM shifts WHERE id=?", (sid,))
    return {"ok": True}


@router.delete("/api/recordings/{rid}")
def recording_delete(rid: int, request: Request):
    admin(request)
    r = db.q1("SELECT * FROM recordings WHERE id=?", (rid,))
    if not r:
        raise ApiError("Запись не найдена", 404)
    if r["status"] not in ("done", "error"):
        raise ApiError("Запись в обработке. Подождите, пока она закончится", 409)
    delete_recordings([rid])
    if db.q1("SELECT 1 FROM recordings WHERE shift_id=?", (r["shift_id"],)):
        pipeline.synth_shift(r["shift_id"]) if db.q1("SELECT 1 FROM visits WHERE shift_id=?", (r["shift_id"],)) else None
    return {"ok": True}

# ------------------------------------------------------------- менеджеры

def _name(d):
    n = " ".join(str(d.get("name") or "").split())
    if not n:
        raise ApiError("Укажите имя менеджера")
    if len(n) > 80:
        raise ApiError("Имя слишком длинное")
    return n


@router.post("/api/managers")
async def manager_create(request: Request):
    n = _name(await body(request))
    if any(m["name"].casefold() == n.casefold() for m in db.q("SELECT name FROM managers")):
        raise ApiError("Менеджер с таким именем уже есть", 409)
    return {"id": db.ex("INSERT INTO managers(name) VALUES(?)", (n,)), "name": n}


@router.put("/api/managers/{mid}")
async def manager_update(mid: int, request: Request):
    if not db.q1("SELECT id FROM managers WHERE id=?", (mid,)):
        raise ApiError("Менеджер не найден", 404)
    n = _name(await body(request))
    if any(m["name"].casefold() == n.casefold() for m in db.q("SELECT name FROM managers WHERE id!=?", (mid,))):
        raise ApiError("Менеджер с таким именем уже есть", 409)
    db.ex("UPDATE managers SET name=? WHERE id=?", (n, mid))
    return {"id": mid, "name": n}


@router.delete("/api/managers/{mid}")
def manager_delete(mid: int, request: Request):
    admin(request)
    if not db.q1("SELECT id FROM managers WHERE id=?", (mid,)):
        raise ApiError("Менеджер не найден", 404)
    if db.q1("SELECT 1 FROM visits WHERE manager_id=?", (mid,)) or db.q1("SELECT 1 FROM recordings WHERE manager_id=?", (mid,)):
        raise ApiError("У менеджера есть записи и визиты: сначала удалите их или оставьте менеджера", 409)
    db.ex("DELETE FROM shift_managers WHERE manager_id=?", (mid,))
    db.ex("DELETE FROM managers WHERE id=?", (mid,))
    return {"ok": True}
