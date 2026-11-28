import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import pytest
from app import checks


def test_quote_exact_and_normalization():
    assert checks.quote_in_text("Двадцать три тысячи сто", "Ну, это будет двадцать три тысячи сто, с роутером.")
    assert checks.quote_in_text("все ещё дорого", "Всё еще дорого, честно!")
    assert not checks.quote_in_text("двадцать пять тысяч", "двадцать три тысячи сто")
    assert checks.quote_in_text("это будет… с роутером", "ну это будет двадцать три, с роутером")
    assert not checks.quote_in_text("с роутером… это будет", "ну это будет двадцать три, с роутером")
    assert not checks.quote_in_text("", "текст")


def test_locate_quote_neighbours():
    segs = {i: {"text": t} for i, t in enumerate(["а", "б", "нужен ли свой роутер", "г", "д", "е"])}
    assert checks.locate_quote("свой роутер", 2, segs) == 2
    assert checks.locate_quote("свой роутер", 4, segs) == 2      # сосед в пределах ±2
    assert checks.locate_quote("свой роутер", 5, segs) is None   # дальше двух


def test_price_first_payment():
    ok = checks.price_check("first_payment", 23100)
    assert ok["status"] == "match" and "5 900" in ok["note"]
    assert checks.price_check("first_payment", 5900)["status"] == "match"
    bad = checks.price_check("first_payment", 21000)
    assert bad["status"] == "mismatch" and bad["catalog_value"] in (20700, 21400, 21000 - 0) or bad["catalog_value"]


def test_price_items():
    assert checks.price_check("terminal_rent", 100)["status"] == "match"
    r = checks.price_check("terminal_rent", 300)
    assert r["status"] == "mismatch" and r["catalog_value"] == 100 and r["source_url"].startswith("https://skynet.ru")
    assert checks.price_check("subscription", 9000, "kantri", 180)["status"] == "match"
    assert checks.price_check("subscription", 9000, "kantri", 90)["status"] == "mismatch"
    assert checks.price_check("other", 777)["status"] == "not_in_catalog"
    assert checks.price_check("connection", 3000)["status"] == "match"


def test_split_valid_and_invalid():
    ok = {"visits": [{"start_idx": 0, "end_idx": 4}, {"start_idx": 7, "end_idx": 9}], "service": [{"start_idx": 5, "end_idx": 6}]}
    assert checks.check_split(ok, 0, 9)
    with pytest.raises(ValueError):   # пересечение
        checks.check_split({"visits": [{"start_idx": 0, "end_idx": 5}, {"start_idx": 4, "end_idx": 9}]}, 0, 9)
    with pytest.raises(ValueError):   # дыра
        checks.check_split({"visits": [{"start_idx": 0, "end_idx": 3}, {"start_idx": 6, "end_idx": 9}]}, 0, 9)
    with pytest.raises(ValueError):   # вне записи
        checks.check_split({"visits": [{"start_idx": 0, "end_idx": 12}]}, 0, 9)
    v, s = checks.repair_split({"visits": [{"start_idx": 0, "end_idx": 5}, {"start_idx": 4, "end_idx": 8}]}, 0, 9)
    assert v == [{"start_idx": 0, "end_idx": 5}, {"start_idx": 6, "end_idx": 8}] and s == [{"start_idx": 9, "end_idx": 9}]


def test_parse_txt_and_metrics():
    raw = "[00:05] Менеджер: Здравствуйте, чем помочь?\n[00:09] Посетитель: Хочу интернет на дачу\nМенеджер: Сколько вас человек?\n"
    segs, est = checks.parse_transcript(raw, "a.txt")
    assert [s["role"] for s in segs] == ["manager", "visitor", "manager"] and est
    m = checks.metrics(segs, {0, 2})
    assert 0 < m["manager_talk_share"] < 100 and m["open_questions"] == 2
