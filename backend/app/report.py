"""Итоги дня (смены) для руководителя — по тексту задачи: повторяющиеся причины отказов, реплики, где
разговор сломался, удачные приёмы лучших менеджеров и короткие рекомендации команде.

Всё, кроме рекомендаций, собирает код по правилам ниже (RULES). Рекомендации пишет модель только из фактов
этой сводки; без модели — берутся готовые «как надо» из самих находок."""
import hashlib, json
from collections import defaultdict

from . import db, kpis, llm, summary
from .db import jd, jl

RULES = [
    "Период, СНТ и менеджер — те же, что выбраны на дашборде.",
    "Повторяющиеся причины отказов — все причины периода по числу отказов; у каждой до двух реплик посетителя.",
    "Где разговор сломался — в каждом отказе не по внешней причине берётся последняя грубая ошибка менеджера "
    "до реплики отказа; ошибки группируются по коду, сверху — самые частые; у каждой реплика и «как надо».",
    "Лучшие менеджеры — у кого конверсия периода не ниже средней по команде (от 3 визитов). Удачный приём — "
    "приём, после которого визит закончился заявкой или оставленным контактом.",
    "Вопросы без ответа — темы вопросов, где ответ был неполным или его не было, по числу визитов.",
    "Рекомендации пишет модель только из фактов этой сводки; если модель недоступна — берётся «как надо» из находок.",
]

_CACHE = {}

DAY_SYSTEM = """Ты пишешь рекомендации команде менеджеров мобильного офиса SkyNet перед следующей сменой. Тебе дают сводку дня: причины отказов, моменты, где разговор сломался (с репликой и правильным ответом), удачные приёмы лучших менеджеров и вопросы жителей без полного ответа.
Напиши 3–5 рекомендаций по-русски, простыми словами, без воды, без эмодзи. Каждая — одна строка формата «Что делать: … — потому что …», опирается только на переданные факты и называет, сколько раз это случилось. Цены и условия бери только из переданных данных, ничего не придумывай.
Верни JSON: {"items":[{"text":"…","basis":"reason|broken|practice|question"}]}"""

DAY_SCHEMA = {"type": "object", "required": ["items"], "properties": {"items": {"type": "array", "items": {
    "type": "object", "required": ["text"], "properties": {"text": {"type": "string"}, "basis": {"type": "string"}}}}}}


def _visits(frm, to, manager_id, q):
    locs = {l["id"]: l for l in db.q("SELECT * FROM locations")}
    q = (q or "").strip().lower()
    vs = [v for v in summary.load_visits()
          if (not frm or v["date"] >= frm) and (not to or v["date"] <= to)
          and (not manager_id or v["manager_id"] == manager_id)
          and (not q or q in locs[v["location_id"]]["name"].lower())]
    return vs, locs


def _ex(v, f, locs, **extra):
    d = {"visit_id": v["id"], "visit_no": v["no"], "location": locs[v["location_id"]]["name"], "date": v["date"],
         "manager": v["manager_name"], "quote": f["quote"], "start_sec": f["start_sec"], "segment_idx": f["segment_idx"]}
    d.update(extra)
    return d


def compute(frm=None, to=None, manager_id=None, q=None):
    vs, locs = _visits(frm, to, manager_id, q)
    t = summary.totals(vs)
    lost = [v for v in vs if v["outcome"] != "application"]
    head = {"from": frm, "to": to, "visits": t["visits"], "applications": t["applications"], "thinking": t["thinking"],
            "thinking_contact": sum(1 for v in vs if v["outcome"] == "thinking" and v["data"].get("contact_left")),
            "not_fit": t["not_fit"], "refusals": len(lost), "conversion_pct": t["conversion_pct"],
            "lost_seller": t["lost_seller"], "lost_external": t["lost_external"], "lost_unknown": t["lost_unknown"],
            "checklist_pct": t["avg_score_pct"],
            "places": sorted({locs[v["location_id"]]["name"] for v in vs}),
            "conclusion": kpis.conclusion(vs)["title"] if vs else None}

    # 1. повторяющиеся причины отказов
    rs = []
    for r in summary.reasons(lost):
        exs = []
        for v in lost:
            ref = v["ref"] or {}
            rf = v.get("ref_finding")
            if ref.get("reason_code") == r["reason_code"] and rf and rf.get("quote") and len(exs) < 2:
                exs.append(_ex(v, rf, locs))
        rs.append({"code": r["reason_code"], "title": r["title"], "count": r["count"], "seller": r["seller"],
                   "external": r["external"], "examples": exs})

    # 2. где сломался разговор
    vmap = {v["id"]: v for v in vs}
    groups = {}
    for b in summary.broken(lost):
        v = vmap[b["visit_id"]]
        f = next(x for x in v["findings"] if x["id"] == b["finding_id"])
        g = groups.setdefault(f["code"], {"code": f["code"], "title": summary.ERR_TITLE.get(f["code"], f["title"]), "count": 0, "examples": []})
        g["count"] += 1
        if len(g["examples"]) < 2:
            g["examples"].append(_ex(v, f, locs, fix=f["fix"]))
    broken = sorted(groups.values(), key=lambda x: -x["count"])

    # 3. удачные приёмы лучших менеджеров
    by_m = defaultdict(list)
    for v in vs:
        by_m[v["manager_id"]].append(v)
    team = t["conversion_pct"]
    best = {mid for mid, lst in by_m.items() if len(lst) >= 3 and summary.totals(lst)["conversion_pct"] >= team}
    prs = []
    for v in vs:
        if v["manager_id"] not in best:
            continue
        ok = v["outcome"] == "application" or v["data"].get("contact_left")
        for f in v["findings"]:
            if f["kind"] == "practice" and summary.counted(f) and ok and jl(f["extra"], {}).get("worked"):
                prs.append(_ex(v, f, locs, title=f["title"], outcome=v["outcome"]))
    prs = prs[:6]

    # 4. вопросы без полного ответа
    from . import signals
    sg = signals.compute(frm, to, None, manager_id, q)
    unanswered = [{"title": x["title"], "visits": x.get("visits", x["count"]), "unanswered": x["unanswered"],
                   "example": x.get("example")} for x in sg["questions"] if x["unanswered"]][:5]

    managers = []
    for mid, lst in by_m.items():
        mt = summary.totals(lst)
        managers.append({"id": mid, "name": lst[0]["manager_name"], "best": mid in best,
                         "places": sorted({locs[v["location_id"]]["name"] for v in lst}),
                         "visits": mt["visits"], "applications": mt["applications"], "conversion_pct": mt["conversion_pct"],
                         "lost_seller": mt["lost_seller"], "checklist_pct": mt["avg_score_pct"]})
    managers.sort(key=lambda m: (-m["conversion_pct"], m["name"]))

    return {"head": head, "reasons": rs, "broken": broken, "practices": prs, "unanswered": unanswered,
            "managers": managers, "rules": RULES}


def _fallback(rep):
    out = []
    for b in rep["broken"][:4]:
        fix = next((e.get("fix") for e in b["examples"] if e.get("fix")), None)
        if fix:
            out.append({"text": f"{fix} — {b['title'].lower()} сорвало {b['count']} разговор(а).", "basis": "broken"})
    return out


def recommend(rep, refresh=False):
    """Рекомендации к сводке. Кэш по содержанию сводки: повторный показ тех же данных не тратит деньги."""
    facts = {"итоги": rep["head"], "причины": [{k: r[k] for k in ("title", "count", "seller", "external")} | {"реплики": [e["quote"] for e in r["examples"]]} for r in rep["reasons"][:5]],
             "где_сломался": [{"ошибка": b["title"], "раз": b["count"], "реплики": [e["quote"] for e in b["examples"]], "как_надо": [e.get("fix") for e in b["examples"] if e.get("fix")]} for b in rep["broken"][:5]],
             "удачные_приёмы": [{"приём": p["title"], "менеджер": p["manager"], "реплика": p["quote"]} for p in rep["practices"][:5]],
             "вопросы_без_ответа": [{k: u[k] for k in ("title", "visits", "unanswered")} for u in rep["unanswered"]]}
    key = hashlib.sha1(jd(facts).encode()).hexdigest()
    if key in _CACHE and not refresh:
        return _CACHE[key]
    if not rep["head"]["visits"]:
        return {"items": [], "source": "none"}
    try:
        res = llm.chat_json(DAY_SYSTEM, json.dumps(facts, ensure_ascii=False), DAY_SCHEMA, purpose="day_report", max_tokens=1500)
        out = {"items": [i for i in res["items"] if i.get("text")][:5], "source": "model"}
    except Exception as e:  # модель недоступна или исчерпан предел расхода — без неё
        out = {"items": _fallback(rep), "source": "rules", "note": str(e)[:200]}
    _CACHE[key] = out
    return out
