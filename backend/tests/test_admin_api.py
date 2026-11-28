"""Код администратора, выезды без дублей, привязка записи, настройки без ключей. Без сети и без модели."""
import sys, pathlib, os
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import pytest
from fastapi.testclient import TestClient
from app import config, db, pipeline

TXT = b"[00:00] \xd0\x9c\xd0\xb5\xd0\xbd\xd0\xb5\xd0\xb4\xd0\xb6\xd0\xb5\xd1\x80: \xd0\x97\xd0\xb4\xd1\x80\xd0\xb0\xd0\xb2\xd1\x81\xd1\x82\xd0\xb2\xd1\x83\xd0\xb9\xd1\x82\xd0\xb5\n"


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DB_PATH", tmp_path / "t.db")
    monkeypatch.setattr(config, "UPLOADS", tmp_path / "up")
    monkeypatch.setattr(config, "SETTINGS_FILE", tmp_path / "settings.json")
    (tmp_path / "up").mkdir()
    monkeypatch.setenv("ADMIN_CODE", "TESTCODE")
    monkeypatch.setenv("LLM_API_KEY", "sk-secret-key-123456")
    monkeypatch.setenv("STT_API_KEY", "stt-secret-key-654321")
    monkeypatch.setattr(pipeline, "start_worker", lambda: None)
    monkeypatch.setattr(pipeline, "enqueue", lambda rid: None)
    from app.main import app
    with TestClient(app) as c:
        yield c


H = {"X-Admin-Code": "TESTCODE"}


def test_admin_code_required(client):
    assert client.put("/api/settings", json={"limits": {"max_upload_mb": 5}}).status_code == 403
    r = client.put("/api/settings", json={"limits": {"max_upload_mb": 5}}, headers={"X-Admin-Code": "wrong"})
    assert r.status_code == 403 and r.json() == {"error": "Нужен код администратора"}
    assert client.delete("/api/shifts/1").status_code == 403
    assert client.delete("/api/managers/1").status_code == 403
    assert client.delete("/api/recordings/1").status_code == 403
    assert client.post("/api/admin/check").status_code == 403
    assert client.post("/api/admin/check", headers=H).json() == {"ok": True}


def test_admin_disabled_without_code(client, monkeypatch):
    monkeypatch.setenv("ADMIN_CODE", "")
    r = client.post("/api/admin/check", headers=H)
    assert r.status_code == 403 and "ADMIN_CODE" in r.json()["error"]


def test_settings_never_return_key(client):
    r = client.put("/api/settings", headers=H, json={"llm": {"api_key": "sk-new-key-abcdef9999", "model": "x/model"}, "limits": {"daily_budget_rub": 50}})
    assert r.status_code == 200
    d = r.json()
    assert d["llm"]["key_hint"] == "9999" and d["llm"]["model"] == "x/model" and d["limits"]["daily_budget_rub"] == 50
    assert "sk-new-key" not in r.text and "sk-secret" not in r.text and "stt-secret" not in r.text
    g = client.get("/api/settings")
    assert "api_key" not in str(g.json()) and "sk-new-key" not in g.text
    assert "sk-new-key" in (config.SETTINGS_FILE.read_text())        # в файле на сервере ключ есть, наружу не уходит
    # пустой ключ не затирает прежний
    client.put("/api/settings", headers=H, json={"llm": {"api_key": ""}})
    assert client.get("/api/settings").json()["llm"]["key_hint"] == "9999"


def test_shift_no_duplicates_and_recording_binding(client):
    mid = client.post("/api/managers", json={"name": "Тест Менеджер"}).json()["id"]
    a = client.post("/api/shifts", json={"location_name": "СНТ «Новое»", "district": "Район", "date": "2026-11-20", "manager_ids": [mid]}).json()
    b = client.post("/api/shifts", json={"location_name": "снт «новое»", "date": "2026-11-20", "manager_ids": []}).json()
    assert a["id"] == b["id"] and a["managers"] == [{"id": mid, "name": "Тест Менеджер"}]
    assert len(client.get("/api/locations").json()) == 1
    # запись привязывается к существующему выезду по shift_id
    r = client.post("/api/recordings", data={"manager_id": mid, "shift_id": a["id"]}, files={"file": ("a.txt", TXT)})
    assert r.status_code == 200 and r.json()["shift_id"] == a["id"]
    # и по названию с датой — без дубля
    r2 = client.post("/api/recordings", data={"manager_id": mid, "location_name": "СНТ «Новое»", "date": "2026-11-20"}, files={"file": ("b.txt", TXT)})
    assert r2.json()["shift_id"] == a["id"]
    assert client.get("/api/overview").json()["total_shifts"] == 1
    s = client.get(f"/api/shifts/{a['id']}").json()
    assert len(s["recordings"]) == 2 and s["shift"]["managers"][0]["id"] == mid
    # у менеджера с записями удалить нельзя
    assert client.delete(f"/api/managers/{mid}", headers=H).status_code == 409
    # удаление записи и выезда
    assert client.delete(f"/api/recordings/{r.json()['id']}", headers={**H}).status_code in (200, 409)


def test_overview_filters_and_delete_shift(client):
    m = client.post("/api/managers", json={"name": "Иван"}).json()["id"]
    for d, n in (("2026-11-01", "СНТ Альфа"), ("2026-11-05", "СНТ Бета")):
        client.post("/api/shifts", json={"location_name": n, "date": d, "manager_ids": [m]})
    o = client.get("/api/overview?q=бета").json()
    assert o["total_shifts"] == 1 and o["shifts"][0]["location"] == "СНТ Бета" and o["shifts"][0]["managers"][0]["name"] == "Иван"
    assert client.get("/api/overview?from=2026-11-03").json()["total_shifts"] == 1
    assert [x["date"] for x in client.get("/api/overview?sort=date&order=asc").json()["shifts"]] == ["2026-11-01", "2026-11-05"]
    sid = client.get("/api/overview?q=альфа").json()["shifts"][0]["id"]
    assert client.delete(f"/api/shifts/{sid}", headers=H).json() == {"ok": True}
    assert client.get(f"/api/shifts/{sid}").status_code == 404
    assert client.post("/api/shifts", json={"location_name": "", "date": "2026-11-01"}).status_code == 400
