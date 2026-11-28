"""Проверка всей цепочки без сети: вместо модели — подставная функция, ответ которой строится по тексту визита."""
import sys, pathlib, re, json
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import pytest
from app import config, db, llm, pipeline, ingest, summary, prompts

TXT = """[00:00] Менеджер: Здравствуйте, проходите, чем помочь?
[00:05] Посетитель: Здравствуйте, мне интернет на дачу нужен.
[00:10] Менеджер: Берите Кантри, годовой абонемент, первый платёж двадцать три тысячи сто.
[00:20] Посетитель: Ого, дорого. Мы подумаем.
[00:25] Менеджер: Ну, думайте.
[01:30] Менеджер: Коль, термос не видел?
[03:00] Менеджер: Добрый день, что вас интересует?
[03:05] Посетитель: А зимой платить надо?
[03:10] Менеджер: Терминал в аренду стоит триста рублей в месяц.
[03:20] Посетитель: Понятно, спасибо, мы пойдём.
"""


def fake_chat_json(system, user, schema, model=None, purpose="json", max_tokens=0, validator=None, soft=False):
    lines = re.findall(r"^\[(\d+)\] \d\d:\d\d (\S+?)(?: \(неразборчиво\))?: (.*)$", user, re.M)
    if schema is prompts.SPLIT_SCHEMA:
        return {"visits": [{"start_idx": 0, "end_idx": 4}, {"start_idx": 6, "end_idx": 9}], "service": [{"start_idx": 5, "end_idx": 5}]}
    if schema is prompts.ANALYST_SCHEMA:
        mg = [(int(i), t) for i, r, t in lines if r == "Менеджер"]
        first = mg[1] if len(mg) > 1 else mg[0]
        f = [{"ref": "f1", "kind": "price_claim", "segment_idx": first[0], "quote": first[1][:30], "title": "сумма", "price_item": "first_payment" if "двадцать три" in first[1] else "terminal_rent",
              "price_said": 23100 if "двадцать три" in first[1] else 300},
             {"ref": "f2", "kind": "error", "code": "only_total_sum", "segment_idx": first[0], "quote": first[1][:20], "title": "x"},
             {"ref": "f4", "kind": "error", "code": "no_summary", "segment_idx": first[0], "quote": "этой цитаты нигде нет", "title": "x"},
             {"ref": "f3", "kind": "question", "segment_idx": first[0], "quote": first[1][:12], "title": "вопрос", "answered": "none", "topic": "Нужно ли платить зимой", "topic_code": "winter_payment"}]
        return {"outcome": "thinking", "summary": {"headline": "Ушёл подумать", "agreed": "ни о чём"}, "checklist": [{"code": "needs", "score": 1}],
                "refusal": {"reason_code": "first_payment", "cause": "seller", "explanation": "Назвал только общую сумму", "segment_idx": first[0], "quote": first[1][:20]},
                "findings": f, "manager_questions": [{"segment_idx": mg[0][0], "open": True}]}
    if schema is prompts.VERIFY_SCHEMA:
        return {"findings": [{"ref": "f1", "status": "ok"}], "visit": None}
    if schema is prompts.SYNTH_SCHEMA:
        return {"patterns": [], "question_clusters": [], "practice_clusters": []}
    if schema is prompts.ROLES_SCHEMA:
        return {"roles": []}
    raise AssertionError("неожиданная схема")


@pytest.fixture()
def env(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DB_PATH", tmp_path / "t.db")
    monkeypatch.setattr(config, "UPLOADS", tmp_path / "up")
    (tmp_path / "up").mkdir()
    monkeypatch.setattr(llm, "chat_json", fake_chat_json)
    db.init()
    return tmp_path


def test_full_chain(env):
    rid = ingest.create_recording("a.txt", TXT.encode(), 2, "СНТ Тест", "2026-11-01", enqueue=False)
    pipeline.process_recording(rid)
    r = db.q1("SELECT status, error FROM recordings WHERE id=?", (rid,))
    assert r["status"] == "done", r
    sh = db.q1("SELECT id FROM shifts")["id"]
    full = summary.shift_full(sh)
    assert full["totals"]["visits"] == 2 and full["totals"]["thinking"] == 2
    v = summary.visit_full(full["visits"][0]["id"])
    assert v["segments"][0]["idx"] == 0 and v["outcome"] == "thinking"
    # выдуманная цитата отброшена кодом и в ответ не попала
    assert not [f for f in v["findings"] if f["code"] == "no_summary"]
    # цена названа верно (23 100 входит в прайс), у второго визита аренда 300 вместо 100 → ошибка добавлена кодом
    assert v["price_check"][0]["status"] == "match"
    v2 = summary.visit_full(full["visits"][1]["id"])
    assert v2["price_check"][0]["status"] == "mismatch" and v2["price_check"][0]["catalog_value"] == 100
    assert any(f["code"] == "wrong_price" and f["severity"] == "red" for f in v2["findings"])
    assert v["refusal"]["cause"] == "seller" and v["refusal"]["finding_id"]
    assert v["metrics"]["manager_talk_share"] > 0
    # решение руководителя снимает причину отказа → причина уходит в «неизвестна»
    fid = v["refusal"]["finding_id"]
    db.ex("UPDATE findings SET review='rejected' WHERE id=?", (fid,))
    full2 = summary.shift_full(sh)
    assert full2["totals"]["lost_seller"] == full["totals"]["lost_seller"] - 1
    assert summary.overview()["totals"]["visits"] == 2
    assert summary.manager_full(2)["totals"]["visits"] == 2
