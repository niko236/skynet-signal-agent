"""Раздел 11: список визитов, сигналы, выгрузка CSV, уведомления (локальные заглушки), прайс и регламент файлами."""
import sys, pathlib, json, threading, shutil, time
from http.server import BaseHTTPRequestHandler, HTTPServer
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import pytest
from fastapi.testclient import TestClient
from app import config, db, llm, pipeline, ingest
from tests.test_pipeline_fake import fake_chat_json, TXT

H = {"X-Admin-Code": "TESTCODE"}


class Stub(BaseHTTPRequestHandler):
    got = []
    code = 200

    def do_POST(self):
        n = int(self.headers.get("content-length", 0))
        Stub.got.append((self.path, json.loads(self.rfile.read(n) or b"{}")))
        self.send_response(Stub.code)
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"ok":true}' if Stub.code < 300 else b'{"ok":false,"description":"Unauthorized"}')

    def log_message(self, *a):
        pass


@pytest.fixture()
def stub():
    Stub.got, Stub.code = [], 200
    srv = HTTPServer(("127.0.0.1", 0), Stub)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_port}"
    srv.shutdown()


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DB_PATH", tmp_path / "t.db")
    monkeypatch.setattr(config, "UPLOADS", tmp_path / "up")
    monkeypatch.setattr(config, "SETTINGS_FILE", tmp_path / "settings.json")
    monkeypatch.setattr(config, "DATA", tmp_path)
    shutil.copy(pathlib.Path(__file__).resolve().parent.parent / "data" / "catalog.json", tmp_path / "catalog.json")
    shutil.copy(pathlib.Path(__file__).resolve().parent.parent / "data" / "regulation.json", tmp_path / "regulation.json")
    (tmp_path / "up").mkdir()
    for k in ("WEBHOOK_URL", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "TELEGRAM_API_URL"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("ADMIN_CODE", "TESTCODE")
    monkeypatch.setattr(llm, "chat_json", fake_chat_json)
    monkeypatch.setattr(pipeline, "start_worker", lambda: None)
    monkeypatch.setattr(pipeline, "enqueue", lambda rid: None)
    from app import signals
    monkeypatch.setattr(signals, "safe_refresh", lambda: False)
    from app.main import app
    with TestClient(app) as c:
        rid = ingest.create_recording("a.txt", TXT.encode() if isinstance(TXT, str) else TXT, 2, "СНТ Тест", "2026-11-01", enqueue=False)
        pipeline.process_recording(rid)
        c.rid = rid
        yield c


def test_visits_list_filters(client):
    d = client.get("/api/visits").json()
    assert d["total"] == 2 and d["visits"][0]["manager"]["id"] == 2 and "outcome_title" in d["visits"][0] and "client_short" in d["visits"][0]
    assert client.get("/api/visits?cause=seller").json()["total"] == 2 and client.get("/api/visits?cause=external").json()["total"] == 0
    assert client.get("/api/visits?outcome=application").json()["total"] == 0
    assert client.get("/api/visits?reason=first_payment&limit=1").json()["visits"].__len__() == 1
    assert client.get("/api/visits?cause=bogus").status_code == 400
    assert client.get("/api/visits?from=2026-12-01").json()["total"] == 0


def test_overview_new_totals(client):
    t = client.get("/api/overview").json()["totals"]
    assert t["audio_sec"] > 0 and "checklist_pct" in t


def test_signals_shape(client):
    s = client.get("/api/signals").json()
    assert s["visits"] == 2 and s["refusals"] == 2
    r = s["reasons"][0]
    assert r["code"] == "first_payment" and r["count"] == 2 and "share_pct" in r and r["shifts"][0]["location"] == "СНТ Тест"
    assert {"questions", "competitors", "errors", "districts"} <= set(s)
    assert client.get("/api/signals?district=Нет такого").json()["visits"] == 0
    assert client.get("/api/signals?manager_id=1").json()["visits"] == 0


def test_csv_exports(client):
    r = client.get("/api/export/visits.csv")
    assert r.status_code == 200 and r.content.startswith("﻿".encode()) and "attachment" in r.headers["content-disposition"]
    lines = r.content.decode("utf-8-sig").splitlines()
    assert lines[0].startswith("Дата;СНТ;Район;Менеджер") and len(lines) == 3 and "/visits/" in lines[1]
    s = client.get("/api/export/shifts.csv").content.decode("utf-8-sig").splitlines()
    assert s[0].startswith("Дата;СНТ") and len(s) == 2


def test_shift_csv_export_filters_all_matching_shifts(client):
    with db.tx() as conn:
        location_id = conn.execute("SELECT id FROM locations WHERE name=?", ("СНТ Тест",)).fetchone()["id"]
        conn.executemany("INSERT INTO shifts(date, location_id) VALUES(?, ?)", [("2026-11-02", location_id)] * 200)

    url = "/api/export/shifts.csv"
    matched = client.get(url, params={"q": " тЕст "}).content.decode("utf-8-sig").splitlines()
    assert len(matched) == 202
    manager = client.get(url, params={"manager_id": 2}).content.decode("utf-8-sig").splitlines()
    assert len(manager) == 2 and manager[1].startswith("2026-11-01;")
    no_match = client.get(url, params={"q": "несуществующее СНТ", "manager_id": 2})
    assert len(no_match.content.decode("utf-8-sig").splitlines()) == 1
    date = client.get(url, params={"from": "2026-11-02"}).content.decode("utf-8-sig").splitlines()
    assert len(date) == 201


def test_webhook_and_telegram_stub(client, stub):
    # без настроек — понятная ошибка, ничего не падает
    r = client.post("/api/integrations/test", headers=H, json={"channel": "telegram"})
    assert r.json()["ok"] is False and "не настроен" in r.json()["error"]
    assert client.post("/api/integrations/test", json={"channel": "webhook"}).status_code == 403
    client.put("/api/settings", headers=H, json={"notify": {"webhook_url": stub + "/hook", "telegram_bot_token": "123456:SECRETTOKEN", "telegram_chat_id": "42"}})
    import os
    os.environ["TELEGRAM_API_URL"] = stub
    s = client.get("/api/settings").json()
    assert s["notify"]["has_telegram_token"] and "SECRETTOKEN" not in json.dumps(s) and s["integrations"]["webhook"]["configured"]
    assert client.post("/api/integrations/test", headers=H, json={"channel": "webhook"}).json()["ok"] is True
    path, body = Stub.got[-1]
    assert path == "/hook" and body["event"] == "shift.ready" and body["shift"]["location"] == "СНТ Тест" and body["text"] and body["shift"]["url"].endswith("/shifts/" + str(body["shift"]["id"]))
    assert client.post("/api/integrations/test", headers=H, json={"channel": "telegram"}).json()["ok"] is True
    path, body = Stub.got[-1]
    assert path == "/bot123456:SECRETTOKEN/sendMessage" and body["chat_id"] == "42"
    # повторная отправка сводки и журнал
    sid = client.get("/api/overview").json()["shifts"][0]["id"]
    r = client.post(f"/api/shifts/{sid}/notify", headers=H).json()
    assert r["ok"] and len(r["channels"]) == 2
    log = client.get("/api/deliveries?limit=5").json()
    assert len(log) >= 4 and log[0]["ok"] is True and "SECRETTOKEN" not in json.dumps(log)
    # отправка памятки
    mid = db.ex("INSERT INTO memos(shift_id,created_at,finding_ids,text) VALUES(?,?,?,?)", (sid, "2026-11-28", "[]", "Памятка команде"))
    assert client.post(f"/api/memos/{mid}/send", headers=H).json()["ok"]
    assert Stub.got[-1][1].get("text") == "Памятка команде" or Stub.got[-2][1].get("text") == "Памятка команде"
    # ошибка получателя не роняет и не светит токен
    Stub.code = 401
    r = client.post("/api/integrations/test", headers=H, json={"channel": "telegram"}).json()
    assert r["ok"] is False and r["status"] == 401 and "SECRETTOKEN" not in json.dumps(r)
    os.environ.pop("TELEGRAM_API_URL", None)


def test_ready_event_after_processing(client, stub):
    client.put("/api/settings", headers=H, json={"notify": {"webhook_url": stub + "/hook"}})
    from app import notify
    notify.shift_ready(db.q1("SELECT id FROM shifts")["id"])
    for _ in range(40):
        if Stub.got:
            break
        time.sleep(0.1)
    assert Stub.got and Stub.got[0][1]["event"] == "shift.ready"


def test_unreachable_webhook_does_not_raise(client):
    client.put("/api/settings", headers=H, json={"notify": {"webhook_url": "http://127.0.0.1:9/none"}})
    r = client.post("/api/integrations/test", headers=H, json={"channel": "webhook"}).json()
    assert r["ok"] is False and r["error"]


def test_catalog_regulation_files(client):
    orig = client.get("/api/catalog/file").content
    assert json.loads(orig)["tariffs"]
    assert client.put("/api/catalog", content=orig).status_code == 403
    r = client.put("/api/catalog", content=orig, headers=H).json()
    assert r["ok"] is True and "warnings" in r and (config.DATA / "catalog.prev.json").exists()
    bad = json.loads(orig); del bad["tariffs"]
    assert client.put("/api/catalog", content=json.dumps(bad).encode(), headers=H).status_code == 400
    assert client.put("/api/catalog", content=b"not json", headers=H).status_code == 400
    reg = client.get("/api/regulation/file").content
    assert client.put("/api/regulation", content=reg, headers=H).json()["ok"] is True
    bad = json.loads(reg); bad["outcomes"] = [{"code": "x", "title": "y"}]
    assert client.put("/api/regulation", content=json.dumps(bad).encode(), headers=H).status_code == 400
    assert client.get("/api/catalog/file").content == orig        # неудачная загрузка ничего не испортила


def test_docs_have_curl_example(client):
    spec = client.get("/openapi.json").json()
    assert "curl -X POST" in spec["paths"]["/api/recordings"]["post"]["description"]
    assert client.get("/docs").status_code == 200


def test_patterns_by_code_deterministic(client):
    sid = db.q1("SELECT id FROM shifts")["id"]
    a = client.get(f"/api/shifts/{sid}").json()
    b = client.get(f"/api/shifts/{sid}").json()
    assert a["patterns"] == b["patterns"] and a["questions"] == b["questions"] and a["patterns"]
    kinds = {(p["kind"], p["code"]): p for p in a["patterns"]}
    r = kinds[("reason", "first_payment")]
    assert r["title"] == "Дорогой первый платёж" and r["count"] == 2 == r["total"] and r["share_pct"] == 100
    assert r["tone"] == "seller" and len(r["examples"]) == 2 and {"visit_id", "finding_id", "quote", "start_sec"} <= set(r["examples"][0])
    q = kinds[("question", "winter_payment")]
    assert q["title"] == "Спрашивали: нужно ли платить зимой" and q["tone"] == "demand"
    assert all({"title", "detail", "count", "total", "share_pct", "tone", "visit_ids", "finding_ids", "kind", "code", "examples"} <= set(p) for p in a["patterns"])
    assert "observations" in a
    top = a["questions"][0]
    assert top["code"] == "winter_payment" and top["topic"] == "Нужно ли платить зимой"
    s = client.get("/api/signals").json()
    assert s["questions"][0]["code"] == "winter_payment" and s["questions"][0]["title"] == "Нужно ли платить зимой"
    # снятая руководителем находка не учитывается
    fid = q["finding_ids"][0]
    client.post(f"/api/findings/{fid}/review", json={"review": "rejected"})
    after = client.get(f"/api/shifts/{sid}").json()
    assert not [p for p in after["patterns"] if p["code"] == "winter_payment"]       # остался один визит: меньше двух


def test_topics_in_regulation_and_fallbacks(client):
    from app import topics
    reg = client.get("/api/regulation").json()["regulation"]
    codes = [t["code"] for t in reg["question_topics"]]
    assert "other" in codes and "winter_payment" in codes and len(codes) >= 13
    assert topics.classify_text("Нужно ли платить зимой?") == "winter_payment"
    assert topics.classify_text("Свой роутер") == "own_router"
    assert topics.classify_text("что-то совсем иное") == "other"
    assert topics.norm_competitor("мобильный интернет с SIM-карты")[0] == "mobile"
    assert topics.norm_competitor("Лесная связь")[1] == "Лесная связь"
    assert topics.norm_competitor("«Вымпел»")[1] == "Вымпел"


def test_kpis_in_api_and_converge(client):
    o = client.get("/api/overview").json()
    k = {x["code"]: x for x in o["kpis"]}
    assert k["seller_loss_share"]["value"] == o["totals"]["lost_seller"] and k["conversion"]["pct"] == o["totals"]["conversion_pct"]
    assert o["conclusion"]["code"] == "seller_major" and all(x["vs_avg"] is None for x in o["kpis"])
    sid = o["shifts"][0]["id"]
    s = client.get(f"/api/shifts/{sid}").json()
    assert s["conclusion"]["code"] == "seller_major" and all(x["vs_avg"] is not None or x["pct"] is None for x in s["kpis"])
    m = client.get("/api/managers").json()
    assert all("kpis" in r and "conclusion" in r for r in m)
    assert next(r for r in m if r["id"] == 1)["conclusion"]["code"] == "no_visits"          # менеджер без визитов
    assert client.get("/api/managers/2").json()["kpis"][0]["code"] == "seller_loss_share"
    assert client.get("/api/overview?q=нет такого").json()["conclusion"]["code"] == "no_visits"
    reg = client.get("/api/regulation").json()["regulation"]
    assert len(reg["kpis"]) == 6 and len(reg["conclusion_rules"]) == 5
    from app import notify
    text = notify.shift_text(sid)
    assert s["conclusion"]["title"] in text
