"""Подсказки и схемы ответов для агентов. Регламент и прайс подставляются из файлов."""
import json
from . import config

ERROR_CODES = [e["code"] for e in config.REGULATION["errors"]]
CHECK_CODES = [c["code"] for c in config.REGULATION["checklist"]]
REASON_CODES = [r["code"] for r in config.REGULATION["refusal_reasons"]]
STAGE_CODES = [s["code"] for s in config.REGULATION["stages"]]
KINDS = ["error", "question", "objection", "practice", "price_claim", "competitor"]
PRICE_KINDS = ["first_payment", "subscription", "monthly", "connection", "terminal_buy", "terminal_rent", "router", "mesh", "other"]

S = {"type": "string"}
SN = {"type": ["string", "null"]}
IN = {"type": ["integer", "null"]}


def _reg_text():
    r = {k: v for k, v in config.REGULATION.items() if not k.startswith("_")}
    return json.dumps(r, ensure_ascii=False)


def _cat_text():
    c = {k: v for k, v in config.CATALOG.items() if not k.startswith("_")}
    return json.dumps(c, ensure_ascii=False)


def fmt_time(s):
    s = int(s or 0)
    return f"{s // 60:02d}:{s % 60:02d}"


def fmt_segments(segs):
    names = {"manager": "Менеджер", "visitor": "Посетитель"}
    out = []
    for s in segs:
        mark = " (неразборчиво)" if s.get("low_confidence") else ""
        out.append(f"[{s['idx']}] {fmt_time(s['start_sec'])} {names.get(s['role'], '?')}{mark}: {s['text']}")
    return "\n".join(out)


COMMON = """Ты работаешь в кабинете руководителя интернет-провайдера SkyNet. Менеджеры в «мобильном офисе» (автобус в садовых товариществах) очно консультируют дачников; разговоры записаны и расшифрованы.
Правила, общие для всех ответов:
- Отвечай ТОЛЬКО одним JSON-объектом, без пояснений и без markdown.
- Все тексты для человека пиши по-русски, простыми словами, с буквой ё, без канцелярита.
- Нет дословной цитаты с номером реплики — нет вывода. Цитата берётся из текста одной реплики без изменений (допустимо многоточие «…» между кусками). Не пересказывай и не исправляй цитату.
- Реплики с пометкой (неразборчиво) нельзя использовать как основание для вывода. Если данных мало, так и скажи (insufficient_data=true) и не выдумывай.
- Разбирай только то, что есть в тексте. Цены сверяй только с прайсом ниже.

РЕГЛАМЕНТ (шкала, чек-лист, причины отказов, ошибки):
{reg}

ПРАЙС SKYNET:
{cat}
"""

SPLIT_SYSTEM = """Ты режешь расшифровку рабочей смены мобильного офиса провайдера на отдельные визиты.
Визит — один разговор менеджера с одним посетителем или одной семьёй: от приветствия или вопроса до ухода. Между визитами бывают паузы и служебные реплики (менеджер говорит с коллегой, водителем, сам с собой, проверка связи): их помечай как служебные, они не входят в визиты.
Если подряд идут два разных человека или семьи (сменился собеседник, новый участок, новое приветствие) — это два разных визита. Один визит не разрывай из-за паузы или реплики соседа в той же беседе.
Верни JSON: {"visits":[{"start_idx":число,"end_idx":число}],"service":[{"start_idx":число,"end_idx":число}]}.
Границы включительные, по номерам реплик в квадратных скобках. Диапазоны идут по порядку, не пересекаются, и каждая реплика входит ровно в один диапазон: визит или служебная пауза."""

SPLIT_SCHEMA = {
    "type": "object", "required": ["visits"],
    "properties": {"visits": {"type": "array", "minItems": 1, "items": {"type": "object", "required": ["start_idx", "end_idx"],
                   "properties": {"start_idx": {"type": "integer"}, "end_idx": {"type": "integer"}}}},
                   "service": {"type": "array", "items": {"type": "object", "required": ["start_idx", "end_idx"],
                   "properties": {"start_idx": {"type": "integer"}, "end_idx": {"type": "integer"}}}}}}

ROLES_SYSTEM = """Тебе дана расшифровка разговоров в мобильном офисе провайдера. Для каждой реплики определи, кто говорит: «manager» (менеджер SkyNet: приветствует, объясняет тарифы, называет цены) или «visitor» (житель, посетитель: задаёт вопросы, возражает). Если подсказка о говорящем есть в скобках, используй её, но смысл важнее. Если не понять — «unknown».
Верни JSON: {"roles":[{"idx":число,"role":"manager|visitor|unknown"}]} для всех реплик."""

ROLES_SCHEMA = {"type": "object", "required": ["roles"], "properties": {"roles": {"type": "array", "items": {
    "type": "object", "required": ["idx", "role"], "properties": {"idx": {"type": "integer"},
    "role": {"enum": ["manager", "visitor", "unknown"]}}}}}}

ANALYST_SYSTEM = COMMON + """
ТВОЯ РОЛЬ: аналитик. Разбери один визит.

Итог визита (outcome):
- application — оформлена заявка или назначено подключение, клиент согласился.
- thinking — клиент ушёл подумать, посоветоваться, вернуться позже; вопрос остался открытым (в том числе если оставил контакт).
- not_fit — условия компании клиенту не подошли окончательно: нет технической возможности, у клиента уже проведено другое, он прямо сказал, что возвращаться не будет.
contact_left — клиент оставил телефон или договорились о следующем контакте.

Причина отказа (refusal, null при заявке). cause по правилу:
- seller: ответ был в прайсе или условиях, но не прозвучал или прозвучал неверно (например, назвал только 23 100 ₽ и не сказал про вход за 5 900 ₽ со своим роутером; уклонился от вопроса про зиму и не предложил абонемент на 180 дней).
- external: ответа у компании нет: нет покрытия, конкурент объективно дешевле при верно названных ценах, человек не собирался подключаться, сроки или чужие условия не зависят от менеджера.
- mixed: внешняя причина была, но менеджер не использовал доступный ответ.
- unknown: данных не хватает.
Если по прайсу ответ был, а менеджер его не дал — это seller, даже если клиент сказал «дорого» словами. Не ставь seller, если менеджер всё сказал верно, а условие компании объективно не подходит.

Чек-лист: 8 пунктов из регламента. score — твоя предварительная оценка 0–5 (окончательный балл посчитает код по выполненным элементам), null — пункт неприменим (до этого этапа разговор не дошёл). Самое важное — честно и точно отметить в done, какие элементы пункта действительно прозвучали. Для каждого пункта: done — список выполненных элементов регламента как {"i":номер элемента с нуля,"s":номер реплики или null} (невыполненные не перечисляй, тексты элементов не переписывай), comment — до 12 слов, evidence — не больше одной цитаты с номером реплики (пустой список, если цитировать нечего).
КРАТКОСТЬ ОБЯЗАТЕЛЬНА: ответ целиком не длиннее 1500 слов. Цитаты — самый короткий кусок реплики, который подтверждает вывод (до 15 слов). Не пересказывай и не переписывай расшифровку. headline до 90 знаков; explanation, detail, fix — по одному предложению; client_profile до 12 слов. Находок не больше 10: оставляй самые важные (ошибки, вопросы жителей, возражения, суммы, удачные приёмы).
Находки (findings), каждая с дословной цитатой и номером реплики:
- error — ошибка менеджера; code из списка ошибок регламента; для ошибок «до выяснения потребностей» и подобных цитируй реплику, где она случилась. Не придумывай ошибок: каждая должна следовать из текста. Ошибок в визите может быть сколько угодно, каждая — отдельной находкой со своей цитатой. Если ошибка не подходит ни под один код из списка, ставь code="other", а в title коротко (до 10 слов) напиши суть ошибки.
- question — вопрос клиента; title = суть вопроса, topic = короткая тема («Нужно ли платить зимой»), topic_code — ОБЯЗАТЕЛЬНО код темы из question_topics регламента (если ни одна не подходит — other; других кодов не придумывай), answered: full | partial | none (получил ли прямой ответ).
- objection — возражение клиента; title = суть; answered: full|partial|none.
- practice — удачный приём менеджера (не ошибка); title = что за приём; worked=true, если после него возражение снято.
- price_claim — менеджер назвал сумму: price_item (first_payment, subscription, monthly, connection, terminal_buy, terminal_rent, router, mesh, other), price_said (число в рублях), для абонемента price_tariff (kantri|kantri_pro) и price_days (90|180|365), если понятны. Цитата с суммой.
- competitor — упомянут другой оператор или мобильный интернет: competitor (название), competitor_price (строка с ценой или null).
Для ошибок severity ставит система по регламенту. source_url — ссылка на страницу прайса, если fix опирается на цену; иначе null.
price_before_needs — true, если цену назвали раньше, чем спросили про семью, дом или задачи.
manager_questions — вопросы менеджера (по одному на реплику): open=true для открытых («как пользуетесь интернетом?»), false для закрытых («да/нет»).
stages — этапы разговора из регламента с номером реплики, где этап начался.
client_name — имя клиента, только если он назвался или менеджер обратился к нему по имени в разговоре (иначе null; имя спутника не считается); client_short — портрет клиента в 2–4 слова («пара, живут летом», «мужчина, круглый год», «пенсионерка, сезонно»).
summary: headline — одна строка для шапки (итог и главная причина), agreed — о чём договорились, next_step — следующий шаг или null, client_profile — кто клиент, одной строкой, seasonal — true, если живёт сезонно.
Короткие поля: title находки до 90 знаков, detail 1–2 предложения «что произошло», fix — как надо было ответить, конкретно, с цифрами прайса.

Форма ответа:
{"insufficient_data":false,"outcome":"application|thinking|not_fit","contact_left":false,"client_name":null,"client_short":"пара, живут летом",
 "summary":{"headline":"","agreed":"","next_step":null,"client_profile":"","seasonal":false},
 "refusal":null или {"reason_code":"<из списка причин>","cause":"seller|external|mixed|unknown","explanation":"","segment_idx":0,"quote":""},
 "checklist":[{"code":"needs","score":0,"done":[{"i":0,"s":3}],"comment":"","evidence":[{"segment_idx":0,"quote":""}]}],
 "stages":[{"code":"contact","start_idx":0}],"price_before_needs":false,
 "manager_questions":[{"segment_idx":0,"open":true}],
 "findings":[{"ref":"f1","kind":"error|question|objection|practice|price_claim|competitor","code":"","segment_idx":0,"quote":"","title":"","detail":"","fix":"","source_url":null,
   "answered":null,"topic":null,"topic_code":null,"worked":null,"price_item":null,"price_said":null,"price_tariff":null,"price_days":null,"competitor":null,"competitor_price":null}]}"""

ANALYST_SCHEMA = {
    "type": "object", "required": ["outcome", "summary", "checklist", "findings"],
    "properties": {
        "insufficient_data": {"type": "boolean"},
        "outcome": {"enum": ["application", "thinking", "not_fit"]},
        "contact_left": {"type": "boolean"},
        "client_name": SN, "client_short": SN,
        "summary": {"type": "object", "required": ["headline", "agreed"], "properties": {
            "headline": S, "agreed": S, "next_step": SN, "client_profile": SN, "seasonal": {"type": "boolean"}}},
        "refusal": {"anyOf": [{"type": "null"}, {"type": "object", "required": ["reason_code", "cause", "explanation"], "properties": {
            "reason_code": {"enum": REASON_CODES}, "cause": {"enum": ["seller", "external", "mixed", "unknown"]},
            "explanation": S, "segment_idx": IN, "quote": SN}}]},
        "checklist": {"type": "array", "items": {"type": "object", "required": ["code", "score"], "properties": {
            "code": {"enum": CHECK_CODES}, "score": {"type": ["integer", "null"], "minimum": 0, "maximum": 5},
            "done": {"type": "array", "items": {"type": "object", "required": ["i"], "properties": {"i": {"type": "integer"}, "s": IN}}},
            "elements": {"type": "array", "items": {"type": "object", "required": ["text", "done"], "properties": {
                "text": S, "done": {"type": "boolean"}, "segment_idx": IN}}},
            "comment": SN,
            "evidence": {"type": "array", "items": {"type": "object", "required": ["segment_idx", "quote"], "properties": {
                "segment_idx": {"type": "integer"}, "quote": S}}}}}},
        "stages": {"type": "array", "items": {"type": "object", "required": ["code", "start_idx"], "properties": {
            "code": {"enum": STAGE_CODES}, "start_idx": {"type": "integer"}}}},
        "price_before_needs": {"type": "boolean"},
        "manager_questions": {"type": "array", "items": {"type": "object", "required": ["segment_idx", "open"], "properties": {
            "segment_idx": {"type": "integer"}, "open": {"type": "boolean"}}}},
        "findings": {"type": "array", "items": {"type": "object", "required": ["kind", "segment_idx", "quote", "title"], "properties": {
            "ref": S, "kind": {"enum": KINDS}, "code": SN, "segment_idx": {"type": "integer"}, "quote": S, "title": S,
            "detail": SN, "fix": SN, "source_url": SN, "answered": {"enum": ["full", "partial", "none", None]},
            "topic": SN, "topic_code": SN, "worked": {"type": ["boolean", "null"]}, "price_item": {"enum": PRICE_KINDS + [None]},
            "price_said": {"type": ["number", "null"]}, "price_tariff": SN, "price_days": IN,
            "competitor": SN, "competitor_price": SN}}},
    }}

VERIFY_SYSTEM = COMMON + """
ТВОЯ РОЛЬ: проверяющий. Тебе дают расшифровку визита и разбор первого аналитика. Ты ничего не добавляешь, только проверяешь.
Ответ делай КОРОТКИМ: находки, с которыми ты согласен, перечисли только номерами в ok. Подробно описывай лишь corrected и rejected. Реши по каждой находке (ref):
- ok — вывод следует из цитаты;
- corrected — вывод в целом верен, но формулировка, код, ответ (answered) или номер реплики неточны: верни исправленные поля в corrected;
- rejected — цитаты нет в тексте, вывод из неё не следует, ошибка выдумана, цена названа верно, но помечена как неверная, и т. п.
Находка refusal (ref «refusal») — это причина отказа: проверь, что цитата её подтверждает.
Отдельно проверь итог визита и причину: если outcome, reason_code или cause неверны по тексту и правилу чья причина, укажи верные значения в visit (иначе null). Правило: seller — ответ был в прайсе, но не прозвучал или прозвучал неверно; external — ответа у компании нет; mixed — внешняя причина была, но менеджер не использовал доступный ответ.
Форма ответа:
{"ok":["f1","f2"],
 "corrected":[{"ref":"f3","reason":"коротко","fix_fields":{"title":"","detail":"","fix":"","code":"","segment_idx":0,"quote":"","answered":"full|partial|none"}}],
 "rejected":[{"ref":"f4","reason":"коротко"}],
 "visit":{"outcome":null,"reason_code":null,"cause":null,"comment":""}}"""

VERIFY_SCHEMA = {
    "type": "object",
    "properties": {"ok": {"type": "array", "items": S},
        "corrected": {"type": "array", "items": {"type": "object", "required": ["ref"], "properties": {"ref": S, "reason": SN, "fix_fields": {"type": ["object", "null"]}}}},
        "rejected": {"type": "array", "items": {"type": "object", "required": ["ref"], "properties": {"ref": S, "reason": SN}}},
        "visit": {"type": ["object", "null"], "properties": {
            "outcome": {"enum": ["application", "thinking", "not_fit", None]}, "reason_code": {"enum": REASON_CODES + [None]},
            "cause": {"enum": ["seller", "external", "mixed", "unknown", None]}, "comment": SN}}}}

SYNTH_SYSTEM = COMMON + """
ТВОЯ РОЛЬ: аналитик смены. Тебе дают краткие карточки всех визитов одной смены (с номерами визитов и находок). Найди закономерности между разговорами и сгруппируй однотипные находки.
Верни JSON:
{"patterns":[{"title":"одна фраза с числом, например «В 6 визитах из 10 менеджер сразу называл сумму с роутером»","detail":"1–3 предложения: что общего и почему это важно","visit_ids":[],"finding_ids":[]}],
 "question_clusters":[{"topic":"тема вопроса жителей простыми словами","finding_ids":[]}],
 "practice_clusters":[{"title":"название удачного приёма","finding_ids":[]}],
 "unanswered":[{"topic":"вопрос, на который у менеджеров нет ответа в прайсе или условиях","finding_ids":[]}]}
Закономерность — минимум 2 визита. Не выдумывай: каждый visit_id и finding_id берётся из карточек. Числа в заголовке должны сходиться с visit_ids. Если закономерностей нет, верни пустой список. Каждая находка вопроса и удачного приёма должна попасть ровно в одну группу."""

SYNTH_SCHEMA = {"type": "object", "properties": {
    "patterns": {"type": "array", "items": {"type": "object", "required": ["title", "detail", "visit_ids"], "properties": {
        "title": S, "detail": S, "visit_ids": {"type": "array", "items": {"type": "integer"}},
        "finding_ids": {"type": "array", "items": {"type": "integer"}}}}},
    "question_clusters": {"type": "array", "items": {"type": "object", "required": ["topic", "finding_ids"], "properties": {
        "topic": S, "finding_ids": {"type": "array", "items": {"type": "integer"}}}}},
    "practice_clusters": {"type": "array", "items": {"type": "object", "required": ["title", "finding_ids"], "properties": {
        "title": S, "finding_ids": {"type": "array", "items": {"type": "integer"}}}}},
    "unanswered": {"type": "array", "items": {"type": "object", "required": ["topic", "finding_ids"], "properties": {
        "topic": S, "finding_ids": {"type": "array", "items": {"type": "integer"}}}}}}}

MEMO_SYSTEM = """Ты пишешь памятку для команды менеджеров мобильного офиса SkyNet по итогам смены. Тебе дают отмеченные руководителем находки (ошибки, удачные приёмы, вопросы жителей) с цитатами и правильными ответами.
Напиши памятку по-русски, простыми словами, с буквой ё, без воды и канцелярита, без эмодзи. Формат: заголовок одной строкой; затем 3–6 коротких пунктов «Что случилось → Как лучше» с живой цитатой из разговора (в кавычках) и верным ответом с цифрами из находок; в конце одна строка «Главное на следующую смену». Цены бери только из переданных находок. Верни только текст памятки, без пояснений."""


def analyst_system():
    return ANALYST_SYSTEM.replace("{reg}", _reg_text()).replace("{cat}", _cat_text())


def verify_system():
    return VERIFY_SYSTEM.replace("{reg}", _reg_text()).replace("{cat}", _cat_text())


def synth_system():
    return SYNTH_SYSTEM.replace("{reg}", _reg_text()).replace("{cat}", _cat_text())


CLIENTS_SYSTEM = """Тебе дают расшифровки нескольких визитов клиентов в мобильный офис провайдера (номер визита, затем реплики). Для каждого визита определи:
- client_name — имя клиента, только если он сам назвался или менеджер обратился к нему по имени (одно имя или имя с отчеством, как в тексте). Имя спутника, соседа или родственника не считается. Нет имени — null.
- client_short — портрет клиента в 2–4 слова по-русски: «пара, живут летом», «мужчина, круглый год», «пенсионерка, сезонно».
Верни JSON: {"visits":[{"visit_id":число,"client_name":null,"client_short":"..."}]} для всех визитов."""

CLIENTS_SCHEMA = {"type": "object", "required": ["visits"], "properties": {"visits": {"type": "array", "items": {
    "type": "object", "required": ["visit_id"], "properties": {"visit_id": {"type": "integer"}, "client_name": SN, "client_short": SN}}}}}
