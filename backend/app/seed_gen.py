"""Генерация учебных выездов: модель пишет живые разговоры по сценариям, код склеивает их в поток смены с таймкодами.
Запуск: venv/bin/python -m app.seed_gen   (32 вызова модели; уже готовые визиты пропускаются)."""
import json, random
from concurrent.futures import ThreadPoolExecutor
from . import config, db, llm, checks
from .seed_specs import SHIFTS, MGR

SCHEMA = {"type": "object", "required": ["turns"], "properties": {"turns": {"type": "array", "minItems": 14, "maxItems": 46, "items": {
    "type": "object", "required": ["role", "text"], "properties": {"role": {"enum": ["manager", "visitor"]}, "text": {"type": "string", "minLength": 1}}}}}}

SYSTEM = """Ты пишешь учебные расшифровки живых разговоров для обучения системы разбора продаж. Мобильный офис интернет-провайдера SkyNet стоит в садовом товариществе, менеджер консультирует жителей. Пиши как настоящую расшифровку устной речи: короткие реплики, «ну», «э-э», «значит», обрывы фраз, уточнения, иногда перебивания, без литературных красот и без авторских ремарок. Числа и цены пиши словами или цифрами как говорят вслух («двадцать три тысячи сто», «пять девятьсот»).
Прайс (цены называть только из него, кроме случаев, когда в сценарии сказано иначе):
- Тариф «Кантри» 250 Мбит/с + 22 телеканала: без абонемента 2 800 ₽/мес; абонемент 90 дней — 4 800 ₽ разом (1 600/мес), 180 дней — 9 000 ₽ (1 500/мес), 365 дней — 16 800 ₽ (1 400/мес).
- «Кантри Pro» 600 Мбит/с + внешний IP: 3 800 ₽/мес; 90 дней — 6 300 ₽, 180 дней — 12 000 ₽, 365 дней — 22 800 ₽.
- Подключение при абонементе от 90 дней — 1 000 ₽, при помесячной оплате — 3 000 ₽. Терминал Eltex: покупка 1 800 ₽ или аренда 100 ₽/мес. Роутер Cudy WR3000 — 3 500 ₽ (необязателен, свой роутер подходит, настройка бесплатная).
- Минимальный первый платёж 5 900 ₽ (подключение 1 000 + абонемент 90 дней 4 800 + аренда терминала 100), со своим роутером. Максимальный — 23 100 ₽ (1 000 + 16 800 + 1 800 + 3 500).
- Для сезонных жителей (май–сентябрь) подходит абонемент на 180 дней — 9 000 ₽ за сезон, зимой платить не нужно. Трафик безлимитный.
Верни JSON: {"turns":[{"role":"manager|visitor","text":"..."}]}. Разговор начинает менеджер приветствием или посетитель вопросом. От 18 до 34 реплик. Ничего лишнего, только JSON."""


def gen_visit(shift, v, n):
    path = config.SEED / "visits" / f"{shift['key']}_{n:02d}.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    mname, mstyle = MGR[shift["mgr"]]
    user = (f"Менеджер: {mname}. Манера: {mstyle}\n\nСценарий визита: {v['brief']}\n\n"
            f"Итог разговора по сценарию: {'заявка оформлена' if v['outcome']=='application' else 'клиент ушёл подумать' if v['outcome']=='thinking' else 'условия не подошли, подключение невозможно'}. "
            f"Напиши полный разговор от начала до ухода посетителя.")
    d = llm.chat_json(SYSTEM, user, SCHEMA, purpose="seed_gen", max_tokens=6000)
    path.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    return d


SERVICE_LINES = [
    ("manager", "Паш, термос там у тебя не остался? Нет, ладно, найду."),
    ("manager", "Раз-два, проверка записи. Ага, мигает."),
    ("manager", "Так, листовки кончились, надо будет из ящика достать."),
    ("manager", "Тут ещё кто-нибудь будет? Ну ладно, пока чай попью."),
    ("manager", "Коль, там дверь прикрой, дует. Спасибо."),
    ("manager", "Планшет на зарядку поставлю, а то сядет."),
]


def assemble():
    rnd = random.Random(2611)
    truth = {"note": "Заложенная правда учебных выездов: по ней считается точность разбора", "shifts": []}
    for sh in SHIFTS:
        segs, idx, t = [], 0, 20.0
        tv = []
        def add(role, text, gap=None):
            nonlocal idx, t
            dur = checks.est_dur(text)
            segs.append({"idx": idx, "start_sec": round(t, 1), "end_sec": round(t + dur, 1), "role": role, "text": text})
            t += dur + (gap if gap is not None else rnd.uniform(0.3, 1.4))
            idx += 1
        for k in range(2):
            add(*rnd.choice(SERVICE_LINES), gap=rnd.uniform(5, 20))
        svc_ranges = [(0, 1)]
        low_marks = 0
        for n, v in enumerate(sh["visits"], start=1):
            d = json.loads((config.SEED / "visits" / f"{sh['key']}_{n:02d}.json").read_text(encoding="utf-8"))
            start = idx
            for i, tn in enumerate(d["turns"]):
                text = tn["text"].strip()
                if tn["role"] == "visitor" and 4 < i < len(d["turns"]) - 3 and rnd.random() < 0.05 and low_marks < 2:
                    ws = text.split()
                    if len(ws) > 4:
                        k = rnd.randrange(1, len(ws) - 1)
                        ws[k] = "(неразборчиво)"
                        text = " ".join(ws)
                        low_marks += 1
                add(tn["role"], text)
            tv.append({"no": n, "start_idx": start, "end_idx": idx - 1, "outcome": v["outcome"], "reason_code": v["reason"], "cause": v["cause"],
                       "errors": v["errors"], "contact_left": v["contact_left"], "seasonal": v["seasonal"], "brief": v["brief"]})
            t += rnd.uniform(25, 140)
            if n < len(sh["visits"]) and rnd.random() < 0.5:
                s0 = idx
                add(*rnd.choice(SERVICE_LINES), gap=rnd.uniform(10, 40))
                svc_ranges.append((s0, idx - 1))
                t += rnd.uniform(5, 30)
        (config.SEED / "transcripts" / f"{sh['key']}.json").write_text(json.dumps(segs, ensure_ascii=False, indent=1), encoding="utf-8")
        truth["shifts"].append({"key": sh["key"], "location": sh["location"], "district": sh["district"], "date": sh["date"], "manager": sh["manager"],
                                "bus": sh["bus"], "replies": idx, "service_ranges": svc_ranges, "visits": tv})
    (config.SEED / "truth.json").write_text(json.dumps(truth, ensure_ascii=False, indent=1), encoding="utf-8")
    return truth


def main():
    db.init()
    jobs = [(sh, v, n) for sh in SHIFTS for n, v in enumerate(sh["visits"], start=1)]
    with ThreadPoolExecutor(6) as ex:
        list(ex.map(lambda j: gen_visit(*j), jobs))
    t = assemble()
    for s in t["shifts"]:
        print(s["key"], "реплик", s["replies"], "визитов", len(s["visits"]))


if __name__ == "__main__":
    main()
