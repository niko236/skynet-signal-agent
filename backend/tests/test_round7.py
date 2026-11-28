"""Раздел 15: дашборд по дням, показатели без нормы, сигналы, ошибка вне списка (модель подменена)."""
import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import pytest
from fastapi.testclient import TestClient
from app import config, db, llm, pipeline, ingest, summary, kpis, causes
from tests.test_pipeline_fake import TXT, fake_chat_json as base_fake, env  # noqa: F401


def fake_chat_json(system, user, schema, **kw):
    r = base_fake(system, user, schema, **kw)
    if isinstance(r, dict) and r.get("findings") and "outcome" in r:
        f0 = r["findings"][0]
        r["findings"] = r["findings"] + [
            {"ref": "f9", "kind": "error", "code": "придуманный_код", "segment_idx": f0["segment_idx"], "quote": f0["quote"], "title": "Назвал заведомо чужой тариф"},
            {"ref": "f8", "kind": "error", "code": "other", "segment_idx": f0["segment_idx"], "quote": f0["quote"], "title": "Другая беда"}]
    return r


@pytest.fixture()
def data(env, monkeypatch):
    monkeypatch.setattr(llm, "chat_json", fake_chat_json)
    for mid, date in ((1, "2026-11-24"), (2, "2026-11-24"), (2, "2026-11-26")):
        rid = ingest.create_recording("a.txt", TXT.encode(), mid, "СНТ Тест", date, enqueue=False)
        pipeline.process_recording(rid)
        assert db.q1("SELECT status FROM recordings WHERE id=?", (rid,))["status"] == "done"
    return env


def test_regulation_kpis():
    codes = [k["code"] for k in config.REGULATION["kpis"]]
    assert "winnable_conversion" not in codes and len(codes) == 6
    assert next(k for k in config.REGULATION["kpis"] if k["code"] == "checklist")["title"] == "Соответствие чек-листу"
    assert any(e["code"] == "other" and e["severity"] == "yellow" for e in config.REGULATION["errors"])


def test_kpi_norm_optional(monkeypatch):
    ks = [{"code": "conversion", "title": "A", "unit": "%", "formula": "x", "better": "higher"},
          {"code": "seller_loss_share", "title": "B", "unit": "%", "formula": "x", "better": "lower", "good": 25},
          {"code": "unknown_code", "title": "C"},
          {"code": "checklist", "title": "D", "unit": "%", "formula": "x", "better": "higher", "good": 80, "warn": 60}]
    monkeypatch.setitem(config.REGULATION, "kpis", ks)

    class V(dict):
        pass
    vs = []
    for o, c in (("application", None), ("thinking", "seller"), ("thinking", "seller"), ("thinking", "external")):
        vs.append({"outcome": o, "ref": {"cause": c} if c else None, "data": {"score_pct": 70}, "findings": []})
    out = {k["code"]: k for k in kpis.compute(vs)}
    assert out["conversion"]["status"] is None and out["conversion"]["norm"] == "норма не задана"
    assert out["seller_loss_share"]["pct"] == 67 and out["seller_loss_share"]["status"] == "bad"      # нет warn → только good/bad
    assert out["unknown_code"]["status"] is None and out["unknown_code"]["pct"] is None
    assert out["checklist"]["status"] == "warn"
    kpis.compute([])


def test_overview_daily(data):
    o = summary.overview()
    t = o["totals"]
    assert t["visits"] == 6 and t["thinking"] == 6 and t["not_fit"] == 0 and t["thinking_contact"] == 0
    assert o["days"] == ["2026-11-24", "2026-11-26"]
    assert [(d["date"], d["shifts"], d["visits"]) for d in o["daily"]] == [("2026-11-24", 1, 4), ("2026-11-26", 1, 2)]
    assert set(o["daily"][0]) == {"date", "shifts", "visits", "applications", "thinking", "not_fit"}
    # период не влияет на days
    o2 = summary.overview("2026-11-26", "2026-11-26")
    assert o2["days"] == o["days"] and [d["date"] for d in o2["daily"]] == ["2026-11-26"] and o2["totals"]["visits"] == 2
    ms = o["managers"]
    assert [m["id"] for m in ms] == [2, 1] and ms[0]["visits"] == 4 and ms[1]["visits"] == 2      # визитов по убыванию
    assert len(ms[0]["shifts"]) == 2 and set(ms[0]["shifts"][0]) == {"id", "location", "date"}
    for k in ("applications", "thinking", "thinking_contact", "not_fit", "conversion_pct", "lost_seller", "lost_external", "lost_unknown", "checklist_pct", "red_errors"):
        assert k in ms[0]
    # фильтр по менеджеру: days его
    assert summary.overview(manager_id=1)["days"] == ["2026-11-24"]
    assert summary.overview(q="нет такого")["days"] == [] and summary.overview(q="нет такого")["managers"] == []


def test_thinking_contact(data):
    v = db.q1("SELECT id, data FROM visits ORDER BY id LIMIT 1")
    d = db.jl(v["data"], {})
    d["contact_left"] = True
    db.ex("UPDATE visits SET data=? WHERE id=?", (db.jd(d), v["id"]))
    o = summary.overview()
    assert o["totals"]["thinking_contact"] == 1
    sid = db.q1("SELECT shift_id FROM visits WHERE id=?", (v["id"],))["shift_id"]
    full = summary.shift_full(sid)
    assert full["totals"]["thinking_contact"] == 1 and full["manager_stats"][0]["thinking_contact"] == 1


def test_other_error_flow(data):
    errs = db.q("SELECT code, severity, title FROM findings WHERE kind='error' AND code='other'")
    assert errs and all(e["severity"] == "yellow" for e in errs)
    assert not db.q("SELECT 1 FROM findings WHERE code='придуманный_код'")
    assert any(e["title"] == "Назвал заведомо чужой тариф" for e in errs)           # суть осталась в title
    assert causes.red_codes([{"kind": "error", "severity": "yellow", "review": "pending", "code": "other"}]) == set()
    v = summary.load_visits()[0]
    assert not any(f["code"] == "other" and f["severity"] == "red" for f in v["findings"])


def test_signals_visits_and_example(data):
    from app import signals
    s = signals.compute()
    assert all("visits" in q for q in s["questions"]) and all("visits" in e for e in s["errors"])
    e = next(x for x in s["errors"] if x["code"] == "only_total_sum")
    assert e["visits"] == 6 and e["count"] == 6
    assert set(e["example"]) == {"visit_id", "visit_no", "location", "date", "quote", "start_sec", "segment_idx"}
    oth = next(x for x in s["errors"] if x["code"] == "other")
    assert oth["visits"] == 6 and oth["count"] == 12            # две находки «другая» в каждом визите
    assert next(q for q in s["questions"] if q["code"] == "winter_payment")["visits"] == 6


def test_api_shapes(data, monkeypatch):
    from app import main
    c = TestClient(main.app)
    o = c.get("/api/overview").json()
    assert {"days", "daily", "managers"} <= set(o) and "thinking_contact" in o["totals"]
    assert "contact_left" in c.get("/api/visits").json()["visits"][0]
    assert "manager_stats" in c.get("/api/shifts/1").json()
