"""Версии регламента и прайса (раздел 14.3): загрузка файла → разбор моделью → черновик с разницей → активация.
Образец — projects/remont (routes_regulation.py, extract.parse_regulation)."""
import copy, datetime, io, json, re
from . import config, db, llm
from .db import jl, jd

KINDS = ("regulation", "catalog")
MANDATORY = ["needs", "tariff", "equipment", "close"]
TEXT_LIMIT = 60000


class ImportError_(Exception):
    pass


def now():
    return datetime.datetime.now().isoformat(timespec="seconds")


def current(kind):
    return copy.deepcopy(config.REGULATION if kind == "regulation" else config.CATALOG)

# ---------------------------------------------------------------- версии в базе

def ensure_seed():
    for kind in KINDS:
        if not db.q1("SELECT id FROM reference_versions WHERE kind=?", (kind,)):
            db.ex("INSERT INTO reference_versions(kind,status,created_at,filename,note,summary,data) VALUES(?,?,?,?,?,?,?)",
                  (kind, "active", now(), f"{kind}.json", "Исходная версия", summarize(kind, current(kind)), jd(current(kind))))
    # визиты, разобранные до появления версий, относятся к исходным версиям
    ids = {k: active_id(k) for k in KINDS}
    for v in db.q("SELECT id, data FROM visits"):
        d = jl(v["data"], {})
        if "regulation_version" not in d or "catalog_version" not in d:
            d.setdefault("regulation_version", ids["regulation"])
            d.setdefault("catalog_version", ids["catalog"])
            db.ex("UPDATE visits SET data=? WHERE id=?", (jd(d), v["id"]))


def active_id(kind):
    r = db.q1("SELECT id FROM reference_versions WHERE kind=? AND status='active' ORDER BY id DESC LIMIT 1", (kind,))
    return r["id"] if r else None


def summarize(kind, d):
    if kind == "regulation":
        return f"{len(d.get('checklist', []))} пунктов чек-листа, {len(d.get('refusal_reasons', []))} причин отказа, {len(d.get('errors', []))} ошибок"
    return f"{len(d.get('tariffs', []))} тарифов, {len(d.get('connection', []))} вариантов подключения, {len(d.get('equipment', []))} позиций оборудования"


def out(r):
    return {"id": r["id"], "status": r["status"], "created_at": r["created_at"], "filename": r["filename"], "note": r["note"] or "", "summary": r["summary"] or ""}


def list_versions(kind):
    return [out(r) for r in db.q("SELECT * FROM reference_versions WHERE kind=? ORDER BY id DESC", (kind,))]


def register_active(kind, data, filename, note=""):
    """Запись версии, когда справочник заменён напрямую (PUT JSON): прежняя уходит в архив."""
    db.ex("UPDATE reference_versions SET status='archived' WHERE kind=? AND status='active'", (kind,))
    return db.ex("INSERT INTO reference_versions(kind,status,created_at,filename,note,summary,data) VALUES(?,?,?,?,?,?,?)",
                 (kind, "active", now(), filename, note, summarize(kind, data), jd(data)))

# ---------------------------------------------------------------- текст из файла

def extract_text(filename, raw):
    ext = filename.lower().rsplit(".", 1)[-1] if "." in filename else ""
    if ext in ("txt", "md", "csv", "markdown"):
        for enc in ("utf-8-sig", "cp1251"):
            try:
                return raw.decode(enc)
            except UnicodeDecodeError:
                pass
        raise ImportError_("Не удалось определить кодировку текстового файла")
    if ext == "docx":
        import docx
        d = docx.Document(io.BytesIO(raw))
        parts = [p.text for p in d.paragraphs if p.text.strip()]
        for t in d.tables:
            for row in t.rows:
                parts.append(" | ".join(c.text.strip() for c in row.cells))
        return "\n".join(parts)
    if ext == "xlsx":
        import openpyxl
        wb = openpyxl.load_workbook(io.BytesIO(raw), data_only=True, read_only=True)
        parts = []
        for ws in wb.worksheets:
            parts.append(f"# Лист: {ws.title}")
            for row in ws.iter_rows(values_only=True):
                cells = [str(c).strip() for c in row if c is not None and str(c).strip()]
                if cells:
                    parts.append(" | ".join(cells))
        return "\n".join(parts)
    if ext == "pdf":
        import pypdf
        r = pypdf.PdfReader(io.BytesIO(raw))
        return "\n".join((p.extract_text() or "") for p in r.pages)
    raise ImportError_("Нужен файл docx, xlsx, pdf, txt, md или csv")

# ---------------------------------------------------------------- регламент

REG_SYSTEM = """Ты раскладываешь документ с регламентом очной консультации по структуре чек-листа. Верни ТОЛЬКО JSON:
{"summary":"одно предложение, что нашёл","checklist":[{"code":"латиницей_snake_case","title":"название пункта","mandatory":true,"elements":["что должен сделать менеджер"]}],
 "refusal_reasons":[{"code":"…","title":"…"}],"errors":[{"code":"…","severity":"red|yellow","title":"…"}]}
Правила:
- Прежний чек-лист дан ниже. Если пункт документа по смыслу совпадает с прежним, ОБЯЗАТЕЛЬНО используй тот же code и сохраняй прежние формулировки title и elements, если в документе они не изменены по смыслу (не перефразируй ради красоты: от этого зависит статистика между версиями).
- Новый пункт получает новый code (латиница, snake_case, до 20 знаков). Пункта, которого в документе нет, в ответе нет.
- mandatory: true для обязательных пунктов документа; если документ не различает, бери значение прежнего пункта, для нового false.
- elements — отдельные проверяемые действия менеджера, по-русски, без номеров.
- refusal_reasons и errors заполняй только если документ их явно задаёт, иначе пустые списки. Прежние причины и ошибки (code и title) даны ниже: если документ называет ту же причину или ошибку, используй её прежний code и прежнее название.
- Ничего не выдумывай."""

REG_SCHEMA = {"type": "object", "required": ["checklist"], "properties": {
    "summary": {"type": ["string", "null"]},
    "checklist": {"type": "array", "minItems": 1, "items": {"type": "object", "required": ["code", "title", "elements"], "properties": {
        "code": {"type": "string"}, "title": {"type": "string"}, "mandatory": {"type": "boolean"},
        "elements": {"type": "array", "minItems": 1, "items": {"type": "string"}}}}},
    "refusal_reasons": {"type": "array", "items": {"type": "object", "required": ["code", "title"], "properties": {"code": {"type": "string"}, "title": {"type": "string"}}}},
    "errors": {"type": "array", "items": {"type": "object", "required": ["code", "severity", "title"], "properties": {
        "code": {"type": "string"}, "severity": {"enum": ["red", "yellow", "gray"]}, "title": {"type": "string"}}}}}}


def parse_regulation(text, cur):
    prev = [{"code": c["code"], "title": c["title"], "mandatory": c["mandatory"], "elements": c["elements"]} for c in cur["checklist"]]
    user = ("Прежний чек-лист:\n" + jd(prev) + "\n\nПрежние причины отказа:\n" + jd(cur.get("refusal_reasons", [])) + "\n\nПрежние ошибки:\n" +
            jd([{"code": e["code"], "title": e["title"]} for e in cur.get("errors", [])]) + "\n\nДокумент:\n" + text[:TEXT_LIMIT])
    d = llm.chat_json(REG_SYSTEM, user, REG_SCHEMA, model=config.LLM_MODEL(), purpose="import_regulation", max_tokens=6000)
    codes = [c["code"] for c in d["checklist"]]
    bad = [c for c in codes if not re.fullmatch(r"[a-z][a-z0-9_]{1,30}", c)]
    if bad or len(set(codes)) != len(codes):
        raise ImportError_("Модель вернула неверные или повторяющиеся коды пунктов: " + ", ".join(bad or codes))
    new = copy.deepcopy(cur)
    old_by = {c["code"]: c for c in cur["checklist"]}
    new["checklist"] = [{"code": c["code"], "title": c["title"].strip(),
                         "mandatory": bool(c["mandatory"]) if "mandatory" in c else bool(old_by.get(c["code"], {}).get("mandatory", False)),
                         "elements": [e.strip() for e in c["elements"] if e.strip()]} for c in d["checklist"]]
    # причины и ошибки: если название совпадает с прежним, код остаётся прежним (статистика не должна разъезжаться)
    from . import checks
    for sec in ("refusal_reasons", "errors"):
        if d.get(sec):
            by_title = {checks.norm(x["title"]): x for x in cur.get(sec, [])}
            out, seen = [], set()
            for x in d[sec]:
                o = by_title.get(checks.norm(x["title"]))
                item = dict(o) if o else dict(x)
                if item["code"] in seen:
                    continue
                seen.add(item["code"])
                out.append(item)
            new[sec] = out
    return new, d.get("summary") or ""


def diff_regulation(new, old):
    added, changed, removed, same = [], [], [], 0
    ob = {c["code"]: c for c in old.get("checklist", [])}
    nb = {c["code"]: c for c in new.get("checklist", [])}
    for code, c in nb.items():
        o = ob.get(code)
        if not o:
            added.append({"section": "checklist", "code": code, "title": c["title"]})
            continue
        ch = []
        if o["title"] != c["title"]:
            ch.append(f"название: «{o['title']}» → «{c['title']}»")
        if bool(o["mandatory"]) != bool(c["mandatory"]):
            ch.append("обязательность: " + ("стал обязательным" if c["mandatory"] else "стал дополнительным"))
        if o["elements"] != c["elements"]:
            add = [e for e in c["elements"] if e not in o["elements"]]
            rem = [e for e in o["elements"] if e not in c["elements"]]
            ch.append("элементы: " + "; ".join(([f"добавлено «{e}»" for e in add]) + ([f"убрано «{e}»" for e in rem])))
        if ch:
            changed.append({"section": "checklist", "code": code, "title": c["title"], "was": o["title"], "now": c["title"], "change": "; ".join(ch)})
        else:
            same += 1
    for code, o in ob.items():
        if code not in nb:
            removed.append({"section": "checklist", "code": code, "title": o["title"]})
    for sec, label in (("refusal_reasons", "причины отказа"), ("errors", "ошибки")):
        a, b = {x["code"]: x for x in old.get(sec, [])}, {x["code"]: x for x in new.get(sec, [])}
        for code, x in b.items():
            if code not in a:
                added.append({"section": sec, "code": code, "title": x["title"]})
            elif a[code] != x:
                changed.append({"section": sec, "code": code, "title": x["title"], "was": a[code]["title"], "now": x["title"], "change": f"{label}: изменён"})
            else:
                same += 1
        for code, x in a.items():
            if code not in b:
                removed.append({"section": sec, "code": code, "title": x["title"]})
    return {"added": added, "changed": changed, "removed": removed, "unchanged": same}


def warn_regulation(new, old):
    w = []
    codes = {c["code"] for c in new["checklist"]}
    for m in MANDATORY:
        if m not in codes:
            title = next((c["title"] for c in old["checklist"] if c["code"] == m), m)
            w.append(f"В документе нет обязательного пункта кейса «{title}» ({m})")
    gone = {c["code"] for c in old["checklist"]} - codes
    if gone:
        w.append("Пропали пункты " + ", ".join(sorted(gone)) + ": старые визиты сохранят их, новые разборы пойдут без них")
    return w

# ---------------------------------------------------------------- прайс

CAT_SYSTEM = """Ты раскладываешь документ с прайсом интернет-провайдера для частного дома по структуре. Верни ТОЛЬКО JSON:
{"summary":"одно предложение","tariffs":[{"id":"…","name":"…","speed_mbit":число|null,"includes":["…"],"monthly_no_subscription":число,
 "subscriptions":[{"days":90,"per_month":число,"pay_at_once":число,"discount_pct":число|null}],"source_url":"…"|null}],
 "connection":[{"id":"…","name":"…","price":число,"note":"…"|null,"source_url":"…"|null}],
 "equipment":[{"id":"…","name":"…","price":число|null,"price_per_month":число|null,"note":"…"|null,"source_url":"…"|null}]}
Правила:
- Прежний прайс (id и названия) дан ниже. Если позиция по смыслу совпадает с прежней, используй тот же id и прежнее название, не перефразируй.
- Новая позиция: id латиницей snake_case. Цены целые числа в рублях, ничего не округляй и не пересчитывай; если цены нет в документе, ставь null.
- Аренда оборудования — price_per_month, покупка — price. Срок абонемента в днях. source_url только если ссылка есть в документе.
- Расчётные суммы (первый платёж и т. п.) не включай: их считает код. Ничего не выдумывай."""

CAT_SCHEMA = {"type": "object", "required": ["tariffs", "connection", "equipment"], "properties": {
    "summary": {"type": ["string", "null"]},
    "tariffs": {"type": "array", "minItems": 1, "items": {"type": "object", "required": ["id", "name", "monthly_no_subscription", "subscriptions"], "properties": {
        "id": {"type": "string"}, "name": {"type": "string"}, "speed_mbit": {"type": ["number", "null"]}, "includes": {"type": "array", "items": {"type": "string"}},
        "monthly_no_subscription": {"type": "number"}, "source_url": {"type": ["string", "null"]},
        "subscriptions": {"type": "array", "minItems": 1, "items": {"type": "object", "required": ["days", "per_month", "pay_at_once"], "properties": {
            "days": {"type": "integer"}, "per_month": {"type": "number"}, "pay_at_once": {"type": "number"}, "discount_pct": {"type": ["number", "null"]}}}}}}},
    "connection": {"type": "array", "minItems": 1, "items": {"type": "object", "required": ["id", "name", "price"], "properties": {
        "id": {"type": "string"}, "name": {"type": "string"}, "price": {"type": "number"}, "note": {"type": ["string", "null"]}, "source_url": {"type": ["string", "null"]}}}},
    "equipment": {"type": "array", "minItems": 1, "items": {"type": "object", "required": ["id", "name"], "properties": {
        "id": {"type": "string"}, "name": {"type": "string"}, "price": {"type": ["number", "null"]}, "price_per_month": {"type": ["number", "null"]},
        "note": {"type": ["string", "null"]}, "source_url": {"type": ["string", "null"]}}}}}}


def _money(n):
    return f"{int(n):,}".replace(",", " ")


def compute_facts(cat):
    """Расчётные суммы прайса считает код из разобранных чисел. → ({id: fact}, предупреждения)."""
    w, facts = [], {}
    conn = next((c for c in cat["connection"] if "subscription" in c["id"]), None) or min(cat["connection"], key=lambda c: c["price"])
    subs = lambda t, d: next((s for s in t["subscriptions"] if s["days"] == d), None)
    t90 = [t for t in cat["tariffs"] if subs(t, 90)]
    t365 = [t for t in cat["tariffs"] if subs(t, 365)]
    t180 = [t for t in cat["tariffs"] if subs(t, 180)]
    rent = next((e for e in cat["equipment"] if e.get("price_per_month")), None)
    buy = next((e for e in cat["equipment"] if e["id"] == "onu_buy" or ("терминал" in e["name"].lower() and e.get("price") and "покупк" in e["name"].lower())), None)
    router = next((e for e in cat["equipment"] if e["id"].startswith("router") and e.get("price")), None)
    if t90 and rent:
        t = min(t90, key=lambda t: subs(t, 90)["pay_at_once"]); s = subs(t, 90)["pay_at_once"]
        tot = conn["price"] + s + rent["price_per_month"]
        facts["min_entry"] = {"id": "min_entry", "computed": True, "amount": int(tot), "text":
            f"Минимальный первый платёж: подключение {_money(conn['price'])} ₽ + абонемент на 90 дней {_money(s)} ₽ + аренда терминала {_money(rent['price_per_month'])} ₽ = {_money(tot)} ₽ (со своим роутером)."}
    else:
        w.append("Не удалось посчитать минимальный первый платёж: нет абонемента на 90 дней или аренды терминала")
    if t365 and buy and router:
        t = min(t365, key=lambda t: subs(t, 365)["pay_at_once"]); s = subs(t, 365)["pay_at_once"]
        tot = conn["price"] + s + buy["price"] + router["price"]
        facts["max_entry"] = {"id": "max_entry", "computed": True, "amount": int(tot), "text":
            f"Первый платёж при годовом абонементе с покупкой терминала и роутера: {_money(conn['price'])} + {_money(s)} + {_money(buy['price'])} + {_money(router['price'])} = {_money(tot)} ₽."}
    else:
        w.append("Не удалось посчитать максимальный первый платёж: нет годового абонемента, покупки терминала или роутера")
    if t180:
        t = min(t180, key=lambda t: subs(t, 180)["pay_at_once"]); s = subs(t, 180)["pay_at_once"]
        facts["season_180"] = {"id": "season_180", "computed": True, "amount": int(s), "text":
            f"Для сезонного проживания (май–сентябрь) подходит абонемент на 180 дней: {_money(s)} ₽ за сезон, зимой платить не нужно."}
    else:
        w.append("Не удалось посчитать сезонный абонемент: нет срока 180 дней")
    return facts, w


def parse_catalog(text, cur, filename):
    prev = {"tariffs": [{"id": t["id"], "name": t["name"]} for t in cur["tariffs"]], "connection": [{"id": c["id"], "name": c["name"]} for c in cur["connection"]],
            "equipment": [{"id": e["id"], "name": e["name"]} for e in cur["equipment"]]}
    user = "Прежний прайс:\n" + jd(prev) + "\n\nДокумент:\n" + text[:TEXT_LIMIT]
    d = llm.chat_json(CAT_SYSTEM, user, CAT_SCHEMA, model=config.LLM_MODEL(), purpose="import_catalog", max_tokens=6000)
    today = datetime.date.today().isoformat()
    old = {k: {x["id"]: x for x in cur.get(k, [])} for k in ("tariffs", "connection", "equipment")}
    new = copy.deepcopy(cur)
    w = []

    def mk(kind, x):
        o = old[kind].get(x["id"], {})
        r = {k: v for k, v in x.items() if v is not None}
        if not r.get("source_url"):
            r.pop("source_url", None)
            if o.get("source_url"):
                r["source_url"] = o["source_url"]
            else:
                w.append(f"У позиции «{x['name']}» нет ссылки на источник")
        if kind == "tariffs":
            r.setdefault("includes", o.get("includes", []))
            if "speed_mbit" not in r and "speed_mbit" in o:
                r["speed_mbit"] = o["speed_mbit"]
            r["subscriptions"] = [{k: v for k, v in s.items() if v is not None} for s in r["subscriptions"]]
        r["viewed_at"] = today
        return r
    for kind in ("tariffs", "connection", "equipment"):
        ids = [x["id"] for x in d[kind]]
        if len(set(ids)) != len(ids) or any(not re.fullmatch(r"[a-z][a-z0-9_]{1,40}", i) for i in ids):
            raise ImportError_(f"Модель вернула неверные или повторяющиеся id в «{kind}»")
        new[kind] = [mk(kind, x) for x in d[kind]]
    facts, fw = compute_facts(new)
    w += fw
    merged, used = [], set()
    for f in cur.get("facts", []):
        if f["id"] in facts:
            merged.append(facts[f["id"]]); used.add(f["id"])
        elif f.get("computed"):
            continue          # расчётная сумма, которую не удалось посчитать, не переносим
        else:
            merged.append(f)
    merged += [f for k, f in facts.items() if k not in used]
    new["facts"] = merged
    new["viewed_at"] = today
    new["source_file"] = {"filename": filename, "uploaded_at": today}
    return new, d.get("summary") or "", w


def _price_str(x):
    return f"{_money(x)} ₽" if x is not None else "—"


def diff_catalog(new, old):
    added, changed, removed, same = [], [], [], 0

    def desc(kind, x):
        if kind == "tariffs":
            return f"в месяц {_price_str(x.get('monthly_no_subscription'))}; " + ", ".join(f"{s['days']} дн. {_price_str(s['pay_at_once'])}" for s in x["subscriptions"])
        if x.get("price_per_month"):
            return f"{_price_str(x['price_per_month'])} в месяц"
        return _price_str(x.get("price"))
    for kind, label in (("tariffs", "Тарифы"), ("connection", "Подключение"), ("equipment", "Оборудование")):
        a, b = {x["id"]: x for x in old.get(kind, [])}, {x["id"]: x for x in new.get(kind, [])}
        for i, x in b.items():
            if i not in a:
                added.append({"section": kind, "code": i, "title": x["name"], "now": desc(kind, x)})
            else:
                da, db_ = desc(kind, a[i]), desc(kind, x)
                if da != db_ or a[i]["name"] != x["name"]:
                    changed.append({"section": kind, "code": i, "title": x["name"], "was": da, "now": db_, "change": f"{da} → {db_}"})
                else:
                    same += 1
        for i, x in a.items():
            if i not in b:
                removed.append({"section": kind, "code": i, "title": x["name"], "was": desc(kind, x)})
    fa, fb = {f["id"]: f for f in old.get("facts", []) if f.get("computed")}, {f["id"]: f for f in new.get("facts", []) if f.get("computed")}
    for i, f in fb.items():
        if i in fa and fa[i].get("amount") != f.get("amount"):
            changed.append({"section": "facts", "code": i, "title": f["text"][:60], "was": _price_str(fa[i].get("amount")), "now": _price_str(f.get("amount")),
                            "change": f"расчётная сумма: {_price_str(fa[i].get('amount'))} → {_price_str(f.get('amount'))}"})
        elif i in fa:
            same += 1
    return {"added": added, "changed": changed, "removed": removed, "unchanged": same}

# ---------------------------------------------------------------- черновик и активация

def create_draft(kind, filename, raw, note=""):
    if len(raw) > 5 * 1024 * 1024:
        raise ImportError_("Файл больше 5 МБ")
    text = extract_text(filename or "file", raw)
    if len(text.strip()) < 200:
        raise ImportError_("В файле почти нет текста: это точно " + ("регламент?" if kind == "regulation" else "прайс?"))
    cur = current(kind)
    warnings = []
    if len(text) > TEXT_LIMIT:
        warnings.append(f"Файл длинный: разобраны первые {TEXT_LIMIT} знаков из {len(text)}")
    if kind == "regulation":
        new, summ = parse_regulation(text, cur)
        diff = diff_regulation(new, cur)
        warnings += warn_regulation(new, cur)
    else:
        new, summ, w = parse_catalog(text, cur, filename)
        diff = diff_catalog(new, cur)
        warnings += w
    # проверка формы теми же правилами, что и у загрузки JSON
    from .routes4 import validate_catalog, validate_regulation
    from .routes2 import ApiError
    try:
        warnings += (validate_regulation if kind == "regulation" else validate_catalog)(new)
    except ApiError as e:
        raise ImportError_("Разобранный документ не прошёл проверку: " + e.msg)
    vid = db.ex("INSERT INTO reference_versions(kind,status,created_at,filename,note,summary,data,source_chars,diff,warnings) VALUES(?,?,?,?,?,?,?,?,?,?)",
                (kind, "draft", now(), filename, note, summ or summarize(kind, new), jd(new), len(text), jd(diff), jd(warnings)))
    return draft_out(db.q1("SELECT * FROM reference_versions WHERE id=?", (vid,)))


def draft_out(r):
    return {"version_id": r["id"], "status": r["status"], "data": jl(r["data"], {}), "diff": jl(r["diff"], {}), "warnings": jl(r["warnings"], []),
            "source": {"filename": r["filename"], "chars": r["source_chars"]}, "summary": r["summary"], "created_at": r["created_at"]}


def activate(kind, vid):
    from .routes4 import _refresh_modules
    r = db.q1("SELECT * FROM reference_versions WHERE id=? AND kind=?", (vid, kind))
    if not r:
        raise LookupError("Версия не найдена")
    if r["status"] != "draft":
        raise ValueError("Применить можно только черновик")
    raw = json.dumps(jl(r["data"], {}), ensure_ascii=False, indent=2).encode("utf-8")
    path = config.DATA / f"{kind}.json"
    prev = config.DATA / f"{kind}.prev.json"
    if path.exists():
        prev.write_bytes(path.read_bytes())
    path.write_bytes(raw)
    config.reload_reference()
    _refresh_modules()
    db.ex("UPDATE reference_versions SET status='archived' WHERE kind=? AND status='active'", (kind,))
    db.ex("UPDATE reference_versions SET status='active' WHERE id=?", (vid,))
    return out(db.q1("SELECT * FROM reference_versions WHERE id=?", (vid,)))
