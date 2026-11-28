"""Уведомления о готовых выездах: вебхук и Telegram. Ошибка отправки никогда не роняет разбор; секреты в журнал не попадают."""
import datetime, threading
import httpx
from . import config, db, summary
from .db import jd


def _now():
    return datetime.datetime.now().isoformat(timespec="seconds")


def webhook_url():
    return config.env("WEBHOOK_URL").strip()


def tg_token():
    return config.env("TELEGRAM_BOT_TOKEN").strip()


def tg_chat():
    return config.env("TELEGRAM_CHAT_ID").strip()


def tg_api():
    return (config.env("TELEGRAM_API_URL") or "https://api.telegram.org").rstrip("/")


def configured(channel):
    return bool(webhook_url()) if channel == "webhook" else bool(tg_token() and tg_chat())


def last_delivery(channel):
    r = db.q1("SELECT * FROM deliveries WHERE channel=? ORDER BY id DESC LIMIT 1", (channel,))
    return {k: r[k] for k in ("id", "at", "channel", "event", "shift_id", "ok", "status", "error")} | {"ok": bool(r["ok"])} if r else None


def log(channel, event, shift_id, ok, status, error):
    db.ex("INSERT INTO deliveries(at,channel,event,shift_id,ok,status,error) VALUES(?,?,?,?,?,?,?)",
          (_now(), channel, event, shift_id, int(ok), status, (error or None) and str(error)[:300]))


def _secret_free(text):
    t = str(text)
    for s in (tg_token(), config.env("LLM_API_KEY"), config.env("STT_API_KEY")):
        if s and len(s) > 6:
            t = t.replace(s, "***")
    return t


def shift_text(sid, url=None):
    """Те же показатели и вывод, что на экране: kpis и conclusion выезда."""
    from . import kpis
    sh = summary.shift_full(sid)
    t, s = sh["totals"], sh["shift"]
    parts = [f"Выезд готов: {s['location']}, {s['date']}.",
             f"Визитов {t['visits']}, заявок {t['applications']} ({t['conversion_pct']}%).",
             kpis.summary_text(sh["kpis"], sh["conclusion"]),
             f"Разбор: {url or shift_url(sid)}"]
    return " ".join(parts)


def shift_url(sid):
    return f"{config.public_url()}/shifts/{sid}"


def shift_payload(event, sid, text=None):
    sh = summary.shift_full(sid)
    t, s = sh["totals"], sh["shift"]
    return {"event": event, "sent_at": _now(),
            "shift": {"id": sid, "date": s["date"], "location": s["location"], "district": s["district"], "managers": s["managers"],
                      "visits": t["visits"], "applications": t["applications"], "conversion_pct": t["conversion_pct"],
                      "lost_seller": t["lost_seller"], "lost_external": t["lost_external"],
                      "top_reason": sh["reasons"][0]["title"] if sh["reasons"] else None, "url": shift_url(sid),
                      "kpis": sh["kpis"], "conclusion": sh["conclusion"]},
            "text": text or shift_text(sid)}


def _post(url, **kw):
    """Тайм-аут 5 секунд, одна повторная попытка. Возвращает (ok, status, error)."""
    last = (False, None, "нет ответа")
    for _ in range(2):
        try:
            r = httpx.post(url, timeout=5, **kw)
            if r.status_code < 300:
                return True, r.status_code, None
            desc = ""
            try:
                desc = r.json().get("description") or ""
            except Exception:
                pass
            last = (False, r.status_code, f"Ответ {r.status_code}" + (f": {desc}" if desc else ""))
            if r.status_code < 500:
                break
        except httpx.HTTPError as e:
            last = (False, None, f"Не удалось отправить ({type(e).__name__})")
    return last


def send_webhook(payload):
    if not webhook_url():
        return False, None, "Вебхук не настроен: укажите адрес в подключениях"
    if not webhook_url().startswith(("http://", "https://")):
        return False, None, "Адрес вебхука должен начинаться с http:// или https://"
    return _post(webhook_url(), json=payload)


def send_telegram(text):
    if not (tg_token() and tg_chat()):
        return False, None, "Telegram не настроен: нужны токен бота и номер чата"
    ok, st, err = _post(f"{tg_api()}/bot{tg_token()}/sendMessage", json={"chat_id": tg_chat(), "text": text[:4000], "disable_web_page_preview": True})
    return ok, st, _secret_free(err) if err else None


def dispatch(event, shift_id, payload=None, text=None, channels=("webhook", "telegram")):
    """Отправить событие во все настроенные каналы; пишет журнал. Возвращает [{channel, ok, status, error}]."""
    out = []
    try:
        payload = payload or shift_payload(event, shift_id, text)
        text = payload["text"]
    except Exception as e:
        log("webhook", event, shift_id, False, None, "Не удалось собрать сообщение")
        return [{"channel": "webhook", "ok": False, "status": None, "error": "Не удалось собрать сообщение"}]
    for ch in channels:
        if not configured(ch):
            continue
        try:
            ok, st, err = send_webhook(payload) if ch == "webhook" else send_telegram(text)
        except Exception as e:  # отправка не должна ничего ронять
            ok, st, err = False, None, _secret_free(f"Внутренняя ошибка отправки ({type(e).__name__})")
        log(ch, event, shift_id, ok, st, err)
        out.append({"channel": ch, "ok": ok, "status": st, "error": err})
    return out


def dispatch_async(event, shift_id, **kw):
    threading.Thread(target=lambda: dispatch(event, shift_id, **kw), daemon=True, name="notify").start()


def shift_ready(shift_id):
    """Вызывается после пересчёта сводки: если все записи выезда обработаны — событие shift.ready."""
    busy = db.q1("SELECT 1 FROM recordings WHERE shift_id=? AND status NOT IN ('done','error')", (shift_id,))
    if not busy and (configured("webhook") or configured("telegram")):
        dispatch_async("shift.ready", shift_id)


def recording_failed(rid, error):
    r = db.q1("SELECT shift_id FROM recordings WHERE id=?", (rid,))
    if r and (configured("webhook") or configured("telegram")):
        sid = r["shift_id"]
        text = f"Запись {rid} не разобрана: {error}"
        try:
            payload = shift_payload("recording.failed", sid, text)
            payload["recording"] = {"id": rid, "error": error}
        except Exception:
            return
        dispatch_async("recording.failed", sid, payload=payload)
