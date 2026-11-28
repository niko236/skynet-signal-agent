"""Проверки кодом: цитаты, прайс, показатели, нарезка, разбор загруженной расшифровки. Без обращений к сети."""
import re, json
from itertools import product
from . import config

# ---------- цитаты ----------

def norm(s):
    s = (s or "").lower().replace("ё", "е")
    s = re.sub(r"[^\w\s]", " ", s, flags=re.U)
    s = s.replace("_", " ")
    return re.sub(r"\s+", " ", s).strip()


def quote_in_text(quote, text):
    """Цитата дословно (после нормализации) есть в тексте. Многоточие «…» делит цитату на куски,
    каждый кусок должен найтись, и в том же порядке."""
    parts = [norm(p) for p in re.split(r"…|\.\.\.", quote or "")]
    parts = [p for p in parts if p]
    if not parts:
        return False
    t = norm(text)
    pos = 0
    for p in parts:
        i = t.find(p, pos)
        if i < 0:
            return False
        pos = i + len(p)
    return True


def locate_quote(quote, idx, segs_by_idx, window=2):
    """Возвращает idx реплики, где цитата найдена (сначала указанная, потом соседние ±window), либо None."""
    if idx is None:
        return None
    order = [0] + [s * d for d in range(1, window + 1) for s in (1, -1)]
    for d in order:
        s = segs_by_idx.get(idx + d)
        if s and quote_in_text(quote, s["text"]):
            return idx + d
    return None

# ---------- прайс ----------

def _money(n):
    return f"{int(n):,}".replace(",", " ") + " ₽"


def _sets():
    cat = config.CATALOG
    tariffs = cat["tariffs"]
    subs = {}
    for t in tariffs:
        for s in t["subscriptions"]:
            subs[(t["id"], s["days"])] = s
    conn = [c["price"] for c in cat["connection"]]
    onu = [e["price"] for e in cat["equipment"] if e["id"] == "onu_buy"] + [e["price_per_month"] for e in cat["equipment"] if e["id"] == "onu_rent"] + [0]
    routers = [0] + [e["price"] for e in cat["equipment"] if e["id"] in ("router_wr3000", "mesh_m3000")]
    first = set()
    for (tid, d), s in subs.items():
        for c, o, r in product(conn, onu, routers):
            first.add(c + s["pay_at_once"] + o + r)
    return cat, tariffs, subs, first


MIN_ENTRY = 5900
URL_TARIFF = "https://skynet.ru/internet-v-chastnyj-dom/tarif-internet-country/"
URL_PRO = "https://skynet.ru/internet-v-chastnyj-dom/tarif-internet-country-pro/"
URL_EQ = "https://skynet.ru/internet-v-chastnyj-dom/vse-oborudovanie/"
URL_ONU = "https://skynet.ru/internet-v-chastnyj-dom/vse-oborudovanie/ONU-Eltex-viborg/"
URL_HOME = "https://skynet.ru/internet-v-chastnyj-dom/"
PRICE_KINDS = ["first_payment", "subscription", "monthly", "connection", "terminal_buy", "terminal_rent", "router", "mesh", "other"]
KIND_TITLES = {"first_payment": "Первый платёж", "subscription": "Абонемент", "monthly": "Абонентская плата в месяц",
               "connection": "Подключение", "terminal_buy": "Оптический терминал, покупка", "terminal_rent": "Оптический терминал, аренда",
               "router": "Роутер", "mesh": "Mesh-система", "other": "Другая сумма"}


def price_check(kind, said, tariff=None, days=None):
    """Сверка названной суммы с catalog.json. Возвращает словарь поля price_check (без привязки к находке)."""
    cat, tariffs, subs, first = _sets()
    title = KIND_TITLES.get(kind, "Другая сумма")
    out = {"item": title, "said": said, "status": "not_in_catalog", "catalog_value": None, "note": "", "source_url": None,
           "viewed_at": cat.get("viewed_at")}
    if said is None or kind not in PRICE_KINDS or kind == "other":
        out["note"] = "Такой суммы в прайсе нет: проверить нечем"
        return out
    said = int(round(said))
    if kind == "first_payment":
        valid = first
        out["source_url"] = URL_TARIFF
        out["note"] = f"Минимальный вход — {_money(MIN_ENTRY)} (подключение 1 000 + абонемент на 90 дней 4 800 + аренда терминала 100), со своим роутером"
    elif kind == "subscription":
        valid = set()
        for (tid, d), s in subs.items():
            valid |= {s["pay_at_once"], s["per_month"]}
        if tariff in [t["id"] for t in tariffs] and days in (90, 180, 365):
            s = subs[(tariff, days)]
            exp = {s["pay_at_once"], s["per_month"]}
            if said in exp:
                valid = exp
            else:
                out.update(status="mismatch", catalog_value=s["pay_at_once"],
                           note=f"Абонемент на {days} дней: {_money(s['pay_at_once'])} разом, {_money(s['per_month'])} в месяц")
                out["source_url"] = next(t["source_url"] for t in tariffs if t["id"] == tariff)
                return out
        out["source_url"] = URL_TARIFF
    elif kind == "monthly":
        valid = {t["monthly_no_subscription"] for t in tariffs}
        for (tid, d), s in subs.items():
            valid.add(s["per_month"])
        out["source_url"] = URL_TARIFF
    elif kind == "connection":
        valid = {c["price"] for c in cat["connection"]}
        out["source_url"] = URL_HOME
    elif kind == "terminal_buy":
        valid = {1800}; out["source_url"] = URL_ONU
    elif kind == "terminal_rent":
        valid = {100}; out["source_url"] = URL_ONU
    elif kind == "router":
        valid = {3500}; out["source_url"] = URL_EQ
    else:  # mesh
        valid = {4500, 16000}; out["source_url"] = URL_EQ
    if said in valid:
        out.update(status="match", catalog_value=said)
        if kind != "first_payment":
            out["note"] = "Совпадает с прайсом"
    else:
        near = min(valid, key=lambda v: abs(v - said))
        out.update(status="mismatch", catalog_value=near)
        if kind != "first_payment":
            out["note"] = f"В прайсе ближайшее значение — {_money(near)}"
        else:
            out["note"] += f". Названная сумма {_money(said)} не складывается из позиций прайса"
    return out

# ---------- показатели ----------

def metrics(segs, open_idx_set=None):
    """segs: реплики визита. Доля речи менеджера — по длительности, самый длинный монолог — подряд идущие реплики менеджера."""
    mt = vt = 0.0
    longest = cur = 0.0
    for s in segs:
        d = max(0.0, (s["end_sec"] or 0) - (s["start_sec"] or 0))
        if d == 0:
            d = len((s["text"] or "").split()) * 0.4
        if s["role"] == "manager":
            mt += d
            cur += d
            longest = max(longest, cur)
        else:
            if s["role"] == "visitor":
                vt += d
            cur = 0.0
    share = round(100 * mt / (mt + vt)) if mt + vt else 0
    managers_idx = {s["idx"] for s in segs if s["role"] == "manager"}
    open_q = len([i for i in (open_idx_set or set()) if i in managers_idx])
    return {"manager_talk_share": share, "longest_monologue_sec": int(round(longest)), "open_questions": open_q}

# ---------- нарезка ----------

def check_split(obj, lo, hi):
    """Строгая проверка ответа модели: без пересечений, по порядку, всё покрыто визитами или служебными паузами.
    obj = {"visits":[{start_idx,end_idx}], "service":[{start_idx,end_idx}]}; lo..hi — первый и последний idx записи."""
    v, s = obj.get("visits") or [], obj.get("service") or []
    if not v:
        raise ValueError("не найдено ни одного визита")
    items = sorted([(x["start_idx"], x["end_idx"], "v") for x in v] + [(x["start_idx"], x["end_idx"], "s") for x in s])
    pos = lo
    for a, b, _ in items:
        if a > b:
            raise ValueError(f"начало {a} больше конца {b}")
        if a < lo or b > hi:
            raise ValueError(f"границы {a}-{b} вне записи {lo}-{hi}")
        if a < pos:
            raise ValueError(f"диапазон {a}-{b} пересекается с предыдущим")
        if a > pos:
            raise ValueError(f"реплики {pos}-{a - 1} не вошли ни в один визит и не помечены служебными")
        pos = b + 1
    if pos != hi + 1:
        raise ValueError(f"реплики {pos}-{hi} не вошли ни в один визит и не помечены служебными")
    vs = sorted((x["start_idx"] for x in v))
    # визиты должны идти в порядке и не пересекаться (проверено выше)
    return True


def repair_split(obj, lo, hi):
    """Мягкая починка: обрезать вылеты и пересечения, пропуски — в служебные. Возвращает (visits, service)."""
    vis = sorted(({"start_idx": max(lo, x["start_idx"]), "end_idx": min(hi, x["end_idx"])} for x in obj.get("visits") or []),
                 key=lambda x: x["start_idx"])
    out, pos = [], lo
    for x in vis:
        a = max(x["start_idx"], pos)
        if x["end_idx"] >= a:
            out.append({"start_idx": a, "end_idx": x["end_idx"]})
            pos = x["end_idx"] + 1
    service, pos = [], lo
    for x in out:
        if x["start_idx"] > pos:
            service.append({"start_idx": pos, "end_idx": x["start_idx"] - 1})
        pos = x["end_idx"] + 1
    if pos <= hi:
        service.append({"start_idx": pos, "end_idx": hi})
    return out, service

# ---------- разбор загруженной расшифровки ----------

ROLE_WORDS = {"менеджер": "manager", "продавец": "manager", "консультант": "manager", "м": "manager", "manager": "manager",
              "посетитель": "visitor", "клиент": "visitor", "покупатель": "visitor", "житель": "visitor", "п": "visitor",
              "visitor": "visitor", "client": "visitor", "customer": "visitor"}
LINE_RE = re.compile(r"^\s*(?:\[?\(?(\d{1,2}:\d{2}(?::\d{2})?)(?:\s*[–\-—]\s*\d{1,2}:\d{2}(?::\d{2})?)?\)?\]?\s*)?"
                     r"(?:([A-Za-zА-Яа-яЁё]+(?:\s?\d)?)\s*[:\-—]\s*)?(.+?)\s*$")


def _tsec(s):
    p = [int(x) for x in s.split(":")]
    return p[0] * 3600 + p[1] * 60 + p[2] if len(p) == 3 else p[0] * 60 + p[1]


def est_dur(text):
    return round(len(text.split()) * 0.4 + 0.6, 1)


def parse_transcript(raw, filename):
    """.json или .txt с ролями → ([{idx,start_sec,end_sec,role,text,low_confidence}], timing_estimated)."""
    items = []
    if filename.lower().endswith(".json"):
        d = json.loads(raw)
        if isinstance(d, dict):
            d = d.get("segments") or d.get("transcript") or d.get("utterances") or []
        for x in d:
            text = (x.get("text") or x.get("content") or "").strip()
            if not text:
                continue
            role = ROLE_WORDS.get(str(x.get("role") or x.get("speaker") or "").strip().lower(), "unknown")
            st = x.get("start_sec", x.get("start"))
            en = x.get("end_sec", x.get("end"))
            items.append({"start": st, "end": en, "role": role, "text": text})
    else:
        for line in raw.splitlines():
            if not line.strip():
                continue
            m = LINE_RE.match(line)
            if not m:
                continue
            ts, who, text = m.groups()
            role = None
            if who:
                role = ROLE_WORDS.get(who.strip().lower())
                if role is None and not ts:
                    text = line.strip()   # «Слово: …» не роль — часть реплики
                    who = None
                elif role is None:
                    role = "unknown"
            if not text:
                continue
            if who is None and ts is None and items:
                items[-1]["text"] += " " + text   # перенос строки внутри реплики
                continue
            items.append({"start": _tsec(ts) if ts else None, "end": None, "role": role or "unknown", "text": text.strip()})
    if not items:
        raise ValueError("в файле не нашлось ни одной реплики")
    estimated = any(i["start"] is None or i["end"] is None for i in items)
    t = 0.0
    out = []
    for n, i in enumerate(items):
        st = float(i["start"]) if i["start"] is not None else t
        nxt = items[n + 1]["start"] if n + 1 < len(items) else None
        en = float(i["end"]) if i["end"] is not None else min(st + est_dur(i["text"]), float(nxt)) if nxt is not None else st + est_dur(i["text"])
        if en <= st:
            en = st + est_dur(i["text"])
        t = en + 0.8 if i["start"] is None else max(t, en)
        low = bool(re.search(r"неразборчив|\[\s*\.\.\.\s*\]|\(\s*\?\s*\)", i["text"], re.I))
        out.append({"idx": n, "start_sec": round(st, 1), "end_sec": round(en, 1), "role": i["role"], "text": i["text"], "low_confidence": low})
    return out, estimated
