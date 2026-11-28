"""Постоянные справочники: темы вопросов жителей и нормализация названий конкурентов. Всё считается кодом."""
import re
from . import config, checks, db, llm, prompts
from .db import jl, jd


def directory():
    return config.REGULATION.get("question_topics") or [{"code": "other", "title": "Другое"}]


def title_of(code):
    return next((t["title"] for t in directory() if t["code"] == code), "Другое")


def valid(code):
    return code in {t["code"] for t in directory()}


# Запасная классификация без модели (если у находки нет topic_code): по корням слов, порядок важен.
_RULES = [
    ("winter_payment", r"зим|холод|пуст(ой|ого) дом|не живём|уедем|приостанов|простой"),
    ("own_router", r"свой роутер|нужен ли роутер|роутер"),
    ("wifi_ip", r"wi-?fi|вай-?фай|сигнал|мансард|внешн\w* ip|\bip\b|камер"),
    ("equipment", r"терминал|оборудован|антенн\w* (вместо|на)|аренд"),
    ("coverage", r"техническ\w+ возможн|есть ли подключ|подключени\w* на участк|сеть на линии|появится ли сеть|овраг|вообще"),
    ("timing", r"срок\w* подключ|когда появится|линия|дотянут|очередь"),
    ("compare_alternatives", r"сосед|мобильн|телефон|лучше|сравнен|альтернатив"),
    ("speed_traffic", r"скорост|мбит|трафик|лимит|безлимит"),
    ("payment_scheme", r"разом|ежемесячн|разов|помесячн|частями"),
    ("subscription_terms", r"абонемент|срок абонемента|на год|сезон"),
    ("first_payment", r"первый платёж|первый платеж|на входе|сумм|вход|вся ли|доп\.? платеж|подключени\w* и"),
    ("contract_docs", r"документ|договор|обязательств|паспорт"),
    ("tariff_price", r"сколько стоит|цена|стоимост|тариф|кантри"),
]


def classify_text(text):
    t = (text or "").lower().replace("ё", "е")
    for code, rx in _RULES:
        if re.search(rx.replace("ё", "е"), t):
            return code
    return "other"


def topic_code(extra, title):
    c = (extra or {}).get("topic_code")
    if c and valid(c):
        return c
    return classify_text((extra or {}).get("topic") or title)


# ---------------------------------------------------------------- конкуренты

_COMP = [
    (r"мобильн|телефон|сим|модем|сотов|раздач|lte|4g|5g|мегафон|мтс|билайн|теле2|tele2", "mobile", "Мобильный интернет"),
    (r"лесн", "lesnaya", "Лесная связь"),
    (r"спутник|starlink|старлинк", "satellite", "Спутниковый интернет"),
]


def norm_competitor(name):
    """→ (ключ, название) по правилам; незнакомые названия — как есть, без кавычек и регистра."""
    n = (name or "").lower().replace("ё", "е")
    for rx, key, title in _COMP:
        if re.search(rx, n):
            return key, title
    clean = re.sub(r"[«»\"'()]", "", (name or "").strip())
    clean = " ".join(clean.split()) or "Другой оператор"
    return checks.norm(clean) or "other", clean[:1].upper() + clean[1:]


def competitor_pattern_title(key, title):
    if key == "mobile":
        return "Сравнивали с мобильным интернетом"
    if key == "satellite":
        return "Сравнивали со спутниковым интернетом"
    return f"Сравнивали с оператором «{title}»"


# ---------------------------------------------------------------- один проход классификации существующих вопросов

CLASS_SYSTEM = """Отнеси каждую формулировку вопроса жителя к одной теме из справочника. Справочник (код, название, подсказка):
{dir}
Верни JSON: {"items":[{"id":число,"topic_code":"код"}]} для всех id. Если не подходит ни одна тема, используй other. Другие коды запрещены."""

CLASS_SCHEMA = {"type": "object", "required": ["items"], "properties": {"items": {"type": "array", "items": {
    "type": "object", "required": ["id", "topic_code"], "properties": {"id": {"type": "integer"}, "topic_code": {"type": "string"}}}}}}


def classify_existing():
    """Один вызов модели: проставить extra.topic_code вопросам, у которых его нет. Визиты не разбираются заново."""
    rows = [r for r in db.q("SELECT id, title, extra, quote FROM findings WHERE kind='question' AND verdict!='ai_rejected'")
            if not jl(r["extra"], {}).get("topic_code")]
    if not rows:
        return 0
    d = "\n".join(f"- {t['code']}: {t['title']} ({t.get('hint', '')})" for t in directory())
    user = "\n".join(f"{r['id']}: {jl(r['extra'], {}).get('topic') or r['title']} | «{(r['quote'] or '')[:120]}»" for r in rows)
    res = llm.chat_json(CLASS_SYSTEM.replace("{dir}", d), user, CLASS_SCHEMA, model=config.LLM_MODEL(), purpose="topics", max_tokens=4000)
    m = {x["id"]: x["topic_code"] for x in res["items"]}
    n = 0
    for r in rows:
        ex = jl(r["extra"], {})
        c = m.get(r["id"])
        ex["topic_code"] = c if c and valid(c) else topic_code(ex, r["title"])
        db.ex("UPDATE findings SET extra=? WHERE id=?", (jd(ex), r["id"]))
        n += 1
    return n


def norm_price(p):
    return " ".join(re.sub(r"\(.*?\)", "", str(p or "")).split())


def main_price(counter):
    """Цена конкурента, если у большинства упоминаний с ценой она одна и та же; иначе None (цены разные, показывать нечего)."""
    tot = sum(counter.values())
    if not tot:
        return None
    p, n = counter.most_common(1)[0]
    return p if n * 2 > tot else None
