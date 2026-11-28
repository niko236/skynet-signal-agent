"""Сигналы по всем выездам: причины, вопросы жителей, конкуренты, ошибки, районы.
Вопросы и конкуренты — свободный текст: объединяются одним вызовом модели на пересчёт (результат в базе, пересчёт
только при новых находках); для не вошедших в группы — нормализация строк."""
import hashlib, json, datetime
from collections import Counter, defaultdict
from . import config, db, llm, summary, checks, prompts, topics
from .db import jl, jd

SYSTEM = """Тебе дают два списка свободных формулировок из разборов разговоров с жителями садовых товариществ: вопросы жителей (id, тема) и упоминания других операторов (id, название, цена). Объедини одинаковые по смыслу.
Верни JSON: {"questions":[{"title":"короткая формулировка вопроса простыми словами, например «Нужно ли платить зимой»","finding_ids":[]}],
"competitors":[{"name":"название оператора или «Мобильный интернет»","price_text":"цена как названа или null","finding_ids":[]}]}.
Каждый id должен попасть ровно в одну группу; не выдумывай id; разные по смыслу вопросы не склеивай. Названия операторов с разным написанием («Лесная связь», «ЛесСвязь») объединяй."""

SCHEMA = {"type": "object", "properties": {
    "questions": {"type": "array", "items": {"type": "object", "required": ["title", "finding_ids"], "properties": {
        "title": {"type": "string"}, "finding_ids": {"type": "array", "items": {"type": "integer"}}}}},
    "competitors": {"type": "array", "items": {"type": "object", "required": ["name", "finding_ids"], "properties": {
        "name": {"type": "string"}, "price_text": {"type": ["string", "null"]}, "finding_ids": {"type": "array", "items": {"type": "integer"}}}}}}}


def _items():
    rows = db.q("SELECT id, kind, title, extra FROM findings WHERE kind IN ('question','competitor') AND verdict!='ai_rejected' ORDER BY id")
    q, c = [], []
    for r in rows:
        ex = jl(r["extra"], {})
        if r["kind"] == "question":
            q.append({"id": r["id"], "text": ex.get("topic") or r["title"]})
        else:
            c.append({"id": r["id"], "name": ex.get("competitor") or r["title"], "price": ex.get("competitor_price")})
    return q, c


def _sig(q, c):
    return hashlib.md5(jd([q, c]).encode()).hexdigest()


def cached():
    r = db.q1("SELECT * FROM signal_cache WHERE key='groups'")
    return (r["sig"], jl(r["data"], {})) if r else (None, {})


def refresh(force=False):
    """С раздела 12 группы вопросов и конкурентов считает код (темы из регламента, нормализация названий); модель не нужна."""
    return False


def safe_refresh():
    try:
        return refresh()
    except Exception:
        return False   # сигналы работают и без группировки моделью: тогда строки нормализуются


def _groups(kind, items, cache):
    """finding_id → (ключ группы, название группы)."""
    m = {}
    for g in cache.get("questions" if kind == "q" else "competitors", []):
        for fid in g.get("finding_ids", []):
            m.setdefault(fid, (checks.norm(g.get("title") or g.get("name")), g))
    return m


def _example(visit, finding, location):
    return {"visit_id": visit["id"], "visit_no": visit["no"], "location": location, "date": visit["date"],
            "quote": finding["quote"], "start_sec": finding["start_sec"], "segment_idx": finding["segment_idx"]}


def compute(frm=None, to=None, district=None, manager_id=None, q=None):
    locs = {l["id"]: l for l in db.q("SELECT * FROM locations")}
    q = (q or "").strip().lower()
    vs = [v for v in summary.load_visits() if (not frm or v["date"] >= frm) and (not to or v["date"] <= to)
          and (not manager_id or v["manager_id"] == manager_id)
          and (not district or locs[v["location_id"]]["district"] == district)
          and (not q or q in locs[v["location_id"]]["name"].lower())]
    _, cache = cached()
    lost = [v for v in vs if v["outcome"] != "application"]
    # причины
    rg = {}
    for v in vs:
        r = v["ref"]
        if not r or not r.get("reason_code"):
            continue
        e = rg.setdefault(r["reason_code"], {"code": r["reason_code"], "title": r["reason_title"], "count": 0, "seller": 0, "external": 0, "mixed": 0,
                                             "shifts": {}, "example": None})
        e["count"] += 1
        if r["cause"] in ("seller", "external", "mixed"):
            e[r["cause"]] += 1
        loc = locs[v["location_id"]]["name"]
        sh = e["shifts"].setdefault(v["shift_id"], {"id": v["shift_id"], "location": loc, "date": v["date"], "count": 0})
        sh["count"] += 1
        rf = v.get("ref_finding")
        if rf and not e["example"]:
            e["example"] = _example(v, rf, loc)
    reasons = sorted(rg.values(), key=lambda x: -x["count"])
    for e in reasons:
        e["share_pct"] = round(100 * e["count"] / len(lost)) if lost else 0
        e["shifts"] = sorted(e["shifts"].values(), key=lambda x: -x["count"])
    # вопросы жителей — по постоянным темам; конкуренты — нормализация названий кодом
    qg, cg = {}, {}
    for v in vs:
        loc = locs[v["location_id"]]["name"]
        for f in v["findings"]:
            if f["review"] == "rejected":
                continue
            ex = jl(f["extra"], {})
            if f["kind"] == "question":
                code = topics.topic_code(ex, f["title"])
                # Вопрос вне тем регламента: своя строка по формулировке модели, одинаковые формулировки складываются в счётчик.
                raw_t = " ".join(str(ex.get("topic") or f["title"] or "").split()).strip(" .?") if code == "other" else ""
                key = f"other:{raw_t.lower().replace('ё', 'е')}" if raw_t else code
                title = (raw_t[:1].upper() + raw_t[1:]) if raw_t else topics.title_of(code)
                e = qg.setdefault(key, {"code": code, "title": title, "count": 0, "answered": 0, "unanswered": 0, "example": None, "raw": set(), "_v": set()})
                e["count"] += 1
                e["_v"].add(v["id"])
                if ex.get("answered") == "full":
                    e["answered"] += 1
                else:
                    e["unanswered"] += 1
                if code == "other":
                    e["raw"].add(ex.get("topic") or f["title"])
                if not e["example"]:
                    e["example"] = _example(v, f, loc)
                if len(e.setdefault("examples", [])) < 20:
                    e["examples"].append(_example(v, f, loc))
            elif f["kind"] == "competitor":
                key, name = topics.norm_competitor(ex.get("competitor") or f["title"])
                e = cg.setdefault(key, {"name": name, "prices": Counter(), "count": 0, "locations": [], "example": None})
                if ex.get("competitor_price"):
                    e["prices"][topics.norm_price(ex["competitor_price"])] += 1
                e["count"] += 1
                if loc not in e["locations"]:
                    e["locations"].append(loc)
                if not e["example"]:
                    e["example"] = _example(v, f, loc)
    questions = []
    for e in sorted(qg.values(), key=lambda x: (-len(x["_v"]), x["code"] == "other", x["title"])):
        raw = sorted(e.pop("raw"))
        e["visits"] = len(e.pop("_v"))
        if e["code"] == "other":
            e["raw_topics"] = raw
        questions.append(e)
    competitors = []
    for e in sorted(cg.values(), key=lambda x: (-x["count"], x["name"])):
        competitors.append({"name": e["name"], "price_text": topics.main_price(e["prices"]),
                            "prices": [p for p, _ in e["prices"].most_common(5)], "count": e["count"],
                            "locations": e["locations"], "example": e["example"]})
    # ошибки
    eg = {}
    for v in vs:
        for f in v["findings"]:
            if f["kind"] == "error" and f["review"] != "rejected":
                e = eg.setdefault(f["code"], {"code": f["code"], "title": summary.ERR_TITLE.get(f["code"], f["code"]), "severity": f["severity"], "count": 0, "m": Counter(), "names": {}, "_v": set(), "example": None, "examples": []})
                e["count"] += 1
                e["_v"].add(v["id"])
                if not e["example"]:
                    e["example"] = _example(v, f, locs[v["location_id"]]["name"])
                if len(e["examples"]) < 20:
                    e["examples"].append(_example(v, f, locs[v["location_id"]]["name"]))
                e["m"][v["manager_id"]] += 1
                e["names"][v["manager_id"]] = v["manager_name"]
    errors = sorted(({"code": e["code"], "title": e["title"], "severity": e["severity"], "count": e["count"], "visits": len(e["_v"]), "example": e["example"], "examples": e["examples"],
                      "managers": [{"id": i, "name": e["names"][i], "count": n} for i, n in e["m"].most_common()]} for e in eg.values()),
                    key=lambda x: (-x["count"]))
    # районы
    by = defaultdict(list)
    for v in vs:
        by[locs[v["location_id"]]["district"] or "Район не указан"].append(v)
    districts = []
    for d, lst in by.items():
        t = summary.totals(lst)
        rs = summary.reasons(lst)
        districts.append({"district": d, "visits": t["visits"], "applications": t["applications"], "conversion_pct": t["conversion_pct"],
                          "lost_seller": t["lost_seller"], "lost_external": t["lost_external"], "top_reason": rs[0]["title"] if rs else None})
    districts.sort(key=lambda x: -x["visits"])
    return {"visits": len(vs), "refusals": len(lost), "reasons": reasons, "questions": questions, "competitors": competitors,
            "errors": errors, "districts": districts}
