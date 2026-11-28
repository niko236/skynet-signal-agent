"""Четвёртая очередь (раздел 11 договора): список визитов, сигналы, выгрузка CSV, уведомления, прайс и регламент файлами."""
import csv, io, json, datetime, importlib
from fastapi import APIRouter, Request
from fastapi.responses import Response, JSONResponse
from . import config, db, summary, notify, signals
from .routes2 import ApiError, admin, body

router = APIRouter()
CAUSE_RU = {"seller": "Продавец", "external": "Условия", "mixed": "Смешанная", "unknown": "Не ясно"}


def _date(v, name):
    if v:
        try:
            datetime.date.fromisoformat(v)
        except ValueError:
            raise ApiError(f"Параметр {name}: дата в формате ГГГГ-ММ-ДД")
    return v or None


def _int(request, k, d=None):
    v = request.query_params.get(k)
    if v in (None, ""):
        return d
    try:
        return int(v)
    except ValueError:
        raise ApiError(f"Параметр {k} должен быть числом")

# ------------------------------------------------------------- 11.5 список визитов

def filtered_visits(request):
    qp = request.query_params
    frm, to = _date(qp.get("from"), "from"), _date(qp.get("to"), "to")
    mid, sid = _int(request, "manager_id"), _int(request, "shift_id")
    # На дашборде менеджер отбирает выезды, в которых он участвовал целиком.
    shift_manager = _int(request, "shift_manager_id")
    allowed_shifts = None
    if shift_manager:
        allowed_shifts = {r["shift_id"] for r in db.q(
            "SELECT shift_id FROM shift_managers WHERE manager_id=? UNION SELECT shift_id FROM recordings WHERE manager_id=? "
            "UNION SELECT shift_id FROM visits WHERE manager_id=?", (shift_manager,) * 3)}
    search = (qp.get("q") or "").strip().lower()
    allowed_locations = {r["id"] for r in db.q("SELECT id,name FROM locations") if search in r["name"].lower()} if search else None
    cause, outcome, reason = qp.get("cause"), qp.get("outcome"), qp.get("reason")
    if cause and cause not in ("seller", "external", "mixed", "unknown"):
        raise ApiError("cause: seller, external, mixed или unknown")
    if outcome and outcome not in ("application", "thinking", "not_fit", "refusal"):
        raise ApiError("outcome: application, thinking, not_fit или refusal")
    out = []
    for v in summary.load_visits():
        if frm and v["date"] < frm or to and v["date"] > to or mid and v["manager_id"] != mid or sid and v["shift_id"] != sid:
            continue
        if allowed_shifts is not None and v["shift_id"] not in allowed_shifts:
            continue
        if allowed_locations is not None and v["location_id"] not in allowed_locations:
            continue
        if outcome == "refusal" and v["outcome"] == "application":
            continue
        if outcome and outcome != "refusal" and v["outcome"] != outcome:
            continue
        r = v["ref"] or {}
        c = r.get("cause") if v["outcome"] != "application" else None
        if cause:
            # как в сводках: «seller» включает смешанные причины
            if cause == "seller" and c not in ("seller", "mixed") or cause == "external" and c != "external" \
                    or cause == "mixed" and c != "mixed" or cause == "unknown" and (v["outcome"] == "application" or c not in (None, "unknown")):
                continue
        if reason and r.get("reason_code") != reason:
            continue
        out.append(v)
    out.sort(key=lambda v: (v["date"], v["shift_id"], v["no"]), reverse=True)
    return out


@router.get("/api/visits")
def visits_list(request: Request):
    limit = max(1, min(200, _int(request, "limit", 50)))
    offset = max(0, _int(request, "offset", 0))
    vs = filtered_visits(request)
    locs = {l["id"]: l["name"] for l in db.q("SELECT id,name FROM locations")}
    items = []
    for v in vs[offset:offset + limit]:
        it = summary.visit_item(v)
        items.append({"id": v["id"], "shift_id": v["shift_id"], "date": v["date"], "location": locs[v["location_id"]],
                      "manager": {"id": v["manager_id"], "name": v["manager_name"]}, "no": v["no"], "start_sec": v["start_sec"],
                      "client_name": it["client_name"], "client_short": it["client_short"], "outcome": v["outcome"],
                      "outcome_title": it["outcome_title"], "reason_title": it["reason_title"], "cause": it["cause"],
                      "score_pct": it["score_pct"], "red_errors": it["red_errors"], "contact_left": it["contact_left"]})
    return {"total": len(vs), "visits": items}

# ------------------------------------------------------------- 11.4 сигналы

@router.get("/api/day-report")
def day_report(request: Request):
    """Итоги дня (смены) для руководителя: сводка по правилам и рекомендации команде."""
    from . import report
    qp = request.query_params
    rep = report.compute(_date(qp.get("from"), "from"), _date(qp.get("to"), "to"), _int(request, "manager_id"), qp.get("q"))
    rep["recommendations"] = report.recommend(rep, refresh=qp.get("refresh") == "1")
    return rep


@router.get("/api/signals")
def signals_get(request: Request):
    qp = request.query_params
    return signals.compute(_date(qp.get("from"), "from"), _date(qp.get("to"), "to"), qp.get("district") or None, _int(request, "manager_id"), qp.get("q"))

# ------------------------------------------------------------- 11.1 выгрузка

def _cell(x):
    if x is None:
        return ""
    s = str(x)
    return "'" + s if s[:1] in ("=", "+", "-", "@") else s


def _csv(rows, header, name):
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";", lineterminator="\r\n")
    w.writerow(header)
    for r in rows:
        w.writerow([_cell(x) for x in r])
    data = ("﻿" + buf.getvalue()).encode("utf-8")
    return Response(data, media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{name}"'})


def _mmss(s):
    s = int(s or 0)
    return f"{s // 60}:{s % 60:02d}"


@router.get("/api/export/visits.csv")
def export_visits(request: Request):
    vs = filtered_visits(request)
    vs.sort(key=lambda v: (v["date"], v["shift_id"], v["no"]))
    locs = {l["id"]: l for l in db.q("SELECT * FROM locations")}
    base = config.public_url()
    rows = []
    for v in vs:
        r = v["ref"] or {}
        it = summary.visit_item(v)
        l = locs[v["location_id"]]
        rows.append([v["date"], l["name"], l["district"], v["manager_name"], v["no"], _mmss(v["start_sec"]), _mmss(v["dur"]),
                     v["data"].get("client_name") or v["data"].get("client_short") or "", it["outcome_title"],
                     r.get("reason_title") or "", CAUSE_RU.get(r.get("cause"), "") if v["outcome"] != "application" else "",
                     v["data"].get("score_pct") if v["data"].get("score_pct") is not None else "", it["red_errors"],
                     v["data"]["summary"].get("next_step") or "", f"{base}/visits/{v['id']}"])
    return _csv(rows, ["Дата", "СНТ", "Район", "Менеджер", "Номер визита", "Начало (мин:сек)", "Длительность (мин:сек)", "Клиент", "Итог",
                       "Причина отказа", "Чья причина", "Балл чек-листа, %", "Грубых ошибок", "Следующий шаг", "Ссылка на разбор"], "visits.csv")


@router.get("/api/export/shifts.csv")
def export_shifts(request: Request):
    qp = request.query_params
    o = summary.overview(
        frm=_date(qp.get("from"), "from"),
        to=_date(qp.get("to"), "to"),
        manager_id=_int(request, "manager_id"),
        q=qp.get("q"),
        order="asc",
        limit=None,
    )
    base = config.public_url()
    rows = [[s["date"], s["location"], s["district"], ", ".join(m["name"] for m in s["managers"]), s["visits"], s["applications"], s["thinking"],
             s["not_fit"], s["conversion_pct"], s["lost_seller"], s["lost_external"], s["lost_unknown"], s["top_reason"] or "", s["recordings"],
             s["status"], f"{base}/shifts/{s['id']}"] for s in o["shifts"]]
    return _csv(rows, ["Дата", "СНТ", "Район", "Менеджеры", "Визитов", "Заявок", "Ушли подумать", "Не подошли условия", "Конверсия, %",
                       "Потеряно по вине продавца", "Потеряно из-за условий", "Причина не ясна", "Главная причина", "Записей", "Статус", "Ссылка"], "shifts.csv")

# ------------------------------------------------------------- 11.2 уведомления

@router.get("/api/deliveries")
def deliveries(request: Request):
    limit = max(1, min(200, _int(request, "limit", 20)))
    return [{"id": r["id"], "at": r["at"], "channel": r["channel"], "event": r["event"], "shift_id": r["shift_id"], "ok": bool(r["ok"]),
             "status": r["status"], "error": r["error"]} for r in db.q("SELECT * FROM deliveries ORDER BY id DESC LIMIT ?", (limit,))]


@router.post("/api/integrations/test")
async def integrations_test(request: Request):
    admin(request)
    ch = (await body(request)).get("channel")
    if ch not in ("webhook", "telegram"):
        raise ApiError("channel: webhook или telegram")
    if not notify.configured(ch):
        return {"ok": False, "status": None, "error": "Канал не настроен: заполните его в подключениях"}
    sh = db.q1("SELECT s.id FROM shifts s WHERE NOT EXISTS (SELECT 1 FROM recordings r WHERE r.shift_id=s.id AND r.status NOT IN ('done','error')) "
               "AND EXISTS (SELECT 1 FROM visits v WHERE v.shift_id=s.id) ORDER BY s.date DESC, s.id DESC LIMIT 1")
    if not sh:
        return {"ok": False, "status": None, "error": "Нет ни одного готового выезда для пробной отправки"}
    text = "Пробное сообщение из кабинета SkyNet Signal. " + notify.shift_text(sh["id"])
    payload = notify.shift_payload("shift.ready", sh["id"], text)
    payload["test"] = True
    res = notify.dispatch("shift.ready", sh["id"], payload=payload, channels=(ch,))
    return {k: res[0][k] for k in ("ok", "status", "error")} if res else {"ok": False, "status": None, "error": "Канал не настроен"}


@router.post("/api/shifts/{sid}/notify")
def shift_notify(sid: int, request: Request):
    admin(request)
    if not db.q1("SELECT id FROM shifts WHERE id=?", (sid,)):
        raise ApiError("Выезд не найден", 404)
    if not (notify.configured("webhook") or notify.configured("telegram")):
        raise ApiError("Ни один канал не настроен: заполните вебхук или Telegram в подключениях", 409)
    res = notify.dispatch("shift.ready", sid)
    return {"ok": all(r["ok"] for r in res) and bool(res), "channels": res}


@router.post("/api/memos/{mid}/send")
def memo_send(mid: int, request: Request):
    admin(request)
    m = db.q1("SELECT * FROM memos WHERE id=?", (mid,))
    if not m:
        raise ApiError("Памятка не найдена", 404)
    if not (notify.configured("webhook") or notify.configured("telegram")):
        raise ApiError("Ни один канал не настроен: заполните вебхук или Telegram в подключениях", 409)
    res = notify.dispatch("memo.created", m["shift_id"], text=m["text"])
    return {"ok": all(r["ok"] for r in res) and bool(res), "channels": res}

# ------------------------------------------------------------- 11.3 прайс и регламент

def _need(d, keys, warns, where):
    for k in keys:
        if k not in d:
            raise ApiError(f"{where}: нет обязательного поля «{k}»")


def _list_of(d, key, fields, where):
    if not isinstance(d.get(key), list) or not d[key]:
        raise ApiError(f"{where}: «{key}» должен быть непустым списком")
    for i, x in enumerate(d[key]):
        if not isinstance(x, dict) or any(f not in x for f in fields):
            raise ApiError(f"{where}: в «{key}» у элемента {i + 1} должны быть поля {', '.join(fields)}")


def validate_catalog(d):
    w = []
    if not isinstance(d, dict):
        raise ApiError("Прайс: ожидается JSON-объект")
    _need(d, ["tariffs", "connection", "equipment", "viewed_at"], w, "Прайс")
    _list_of(d, "tariffs", ["id", "name", "monthly_no_subscription", "subscriptions", "source_url"], "Прайс")
    for t in d["tariffs"]:
        if not isinstance(t["subscriptions"], list) or not t["subscriptions"] or any(not all(k in s for k in ("days", "per_month", "pay_at_once")) for s in t["subscriptions"]):
            raise ApiError(f"Прайс: у тарифа «{t['name']}» у абонементов должны быть days, per_month, pay_at_once")
    _list_of(d, "connection", ["id", "name", "price"], "Прайс")
    _list_of(d, "equipment", ["id", "name"], "Прайс")
    try:
        age = (datetime.date.today() - datetime.date.fromisoformat(d["viewed_at"])).days
        if age > 60:
            w.append(f"Прайс просмотрен {age} дней назад: проверьте актуальность цен")
    except ValueError:
        raise ApiError("Прайс: viewed_at должен быть датой ГГГГ-ММ-ДД")
    for t in d["tariffs"]:
        if not t.get("source_url"):
            w.append(f"У тарифа «{t['name']}» нет ссылки на источник")
    # сверка с кодом проверки цен: id, на которые он опирается
    need_ids = {"onu_buy", "onu_rent", "router_wr3000"}
    have = {e["id"] for e in d["equipment"]}
    if need_ids - have:
        w.append("В оборудовании нет позиций " + ", ".join(sorted(need_ids - have)) + ": сверка этих сумм будет возвращать «нет в прайсе»")
    return w


def validate_regulation(d):
    w = []
    if not isinstance(d, dict):
        raise ApiError("Регламент: ожидается JSON-объект")
    _need(d, ["outcomes", "checklist", "refusal_reasons", "errors", "stages", "cause_rule", "score_scale"], w, "Регламент")
    _list_of(d, "outcomes", ["code", "title"], "Регламент")
    if {o["code"] for o in d["outcomes"]} != {"application", "thinking", "not_fit"}:
        raise ApiError("Регламент: итоги визита должны быть application, thinking, not_fit")
    _list_of(d, "checklist", ["code", "title", "mandatory", "elements"], "Регламент")
    _list_of(d, "refusal_reasons", ["code", "title"], "Регламент")
    _list_of(d, "errors", ["code", "severity", "title"], "Регламент")
    _list_of(d, "stages", ["code", "title"], "Регламент")
    if "question_topics" in d:
        _list_of(d, "question_topics", ["code", "title"], "Регламент")
        if "other" not in {t["code"] for t in d["question_topics"]}:
            raise ApiError("Регламент: в question_topics нужна тема other («Другое»)")
    else:
        w.append("Нет справочника тем вопросов question_topics: вопросы жителей попадут в «Другое»")
    if "kpis" in d:
        _list_of(d, "kpis", ["code", "title", "unit", "formula"], "Регламент")
        from .kpis import _values, raw
        known = set(_values(raw([])))
        bad = [k["code"] for k in d["kpis"] if k["code"] not in known]
        if bad:
            raise ApiError("Регламент: неизвестные показатели " + ", ".join(bad) + ". Формулы заданы в коде для: " + ", ".join(sorted(known)))
    if "conclusion_rules" in d:
        _list_of(d, "conclusion_rules", ["code", "title", "tone"], "Регламент")
        need = {"no_visits", "no_refusals", "unknown_major", "seller_major", "external_major"}
        if need - {r["code"] for r in d["conclusion_rules"]}:
            raise ApiError("Регламент: в conclusion_rules должны быть правила " + ", ".join(sorted(need)))
    if any(e["severity"] not in ("red", "yellow", "gray") for e in d["errors"]):
        raise ApiError("Регламент: severity ошибки — red, yellow или gray")
    for key in ("checklist", "refusal_reasons", "errors", "stages"):
        codes = [x["code"] for x in d[key]]
        if len(codes) != len(set(codes)):
            raise ApiError(f"Регламент: коды в «{key}» повторяются")
    if sum(1 for c in d["checklist"] if c["mandatory"]) != 4:
        w.append("В чек-листе не 4 обязательных пункта, как в условии задачи")
    if "wrong_price" not in {e["code"] for e in d["errors"]}:
        w.append("Нет ошибки wrong_price: сверка с прайсом не сможет добавлять её сама")
    cur = {e["code"] for e in config.REGULATION["errors"]} | {c["code"] for c in config.REGULATION["checklist"]}
    if cur - ({e["code"] for e in d["errors"]} | {c["code"] for c in d["checklist"]}):
        w.append("Часть прежних кодов исчезла: старые визиты останутся с ними, новые разборы пойдут по новым кодам")
    return w


def _refresh_modules():
    from . import prompts, pipeline
    importlib.reload(prompts)
    pipeline.refresh_reference()
    summary.refresh_reference()


def _save_reference(name, raw, d, version):
    path = config.DATA / f"{name}.json"
    prev = config.DATA / f"{name}.prev.json"
    if path.exists():
        prev.write_bytes(path.read_bytes())
    path.write_bytes(raw)
    config.reload_reference()
    _refresh_modules()
    from . import versions
    versions.register_active(name, d, f"{name}.json (загрузка JSON)", "")
    return version


async def _put(request, name, validator, version_of):
    admin(request)
    raw = await request.body()
    if len(raw) > 2_000_000:
        raise ApiError("Файл больше 2 МБ", 413)
    try:
        d = json.loads(raw.decode("utf-8-sig"))
    except Exception:
        raise ApiError("Это не JSON: проверьте файл")
    warnings = validator(d)
    ver = _save_reference(name, raw, d, version_of(d))
    return {"ok": True, "version": ver, "warnings": warnings}


def _file(name):
    p = config.DATA / f"{name}.json"
    return Response(p.read_bytes(), media_type="application/json", headers={"Content-Disposition": f'attachment; filename="{name}.json"'})


@router.get("/api/catalog/file")
def catalog_file():
    return _file("catalog")


@router.get("/api/regulation/file")
def regulation_file():
    return _file("regulation")


@router.put("/api/catalog")
async def catalog_put(request: Request):
    return await _put(request, "catalog", validate_catalog, lambda d: d.get("viewed_at"))


@router.put("/api/regulation")
async def regulation_put(request: Request):
    return await _put(request, "regulation", validate_regulation, lambda d: str(d.get("version") or ""))
