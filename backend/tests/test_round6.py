"""Раздел 14: балл формулой, «чья причина» по таблице, версии регламента и прайса, загрузка из файла (модель подменена)."""
import sys, pathlib, json, io, copy, shutil
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import pytest
from fastapi.testclient import TestClient
from app import config, db, llm, pipeline, scoring, causes, versions

H = {"X-Admin-Code": "TESTCODE"}
ROOT = pathlib.Path(__file__).resolve().parent.parent


@pytest.mark.parametrize("done,total,score", [(0, 4, 0), (1, 4, 1), (2, 4, 3), (3, 4, 4), (4, 4, 5), (1, 2, 3), (1, 3, 2), (2, 3, 3), (0, 0, None)])
def test_item_score_formula(done, total, score):
    assert scoring.item_score(done, total) == score          # 2 из 4 = 2,5 → 3 (половина вверх)


def test_apply_formula_keeps_model_score_and_not_applicable():
    cl = [{"code": "a", "score": 5, "elements": [{"done": True}, {"done": False}]},
          {"code": "b", "score": None, "elements": [{"done": False}]},
          {"code": "c", "score": 1, "elements": [{"done": True}, {"done": True}, {"done": True}, {"done": True}]}]
    pct = scoring.apply_formula(cl)
    assert [c["score"] for c in cl] == [3, None, 5] and [c["score_model"] for c in cl] == [5, None, 1]
    assert pct == round(100 * 8 / 10)
    assert scoring.apply_formula(cl) == pct and [c["score_model"] for c in cl] == [5, None, 1]      # идемпотентно


def test_cause_table_rules():
    t = causes.table_cause
    assert t("no_coverage", set()) == "external" and t("no_coverage", {"no_next_step"}) == "mixed"
    assert t("just_asking", {"only_total_sum"}) == "external"                     # ответа нет — ошибки продавца не важны
    assert t("first_payment", {"only_total_sum"}) == "seller" and t("first_payment", set()) == "external"
    assert t("first_payment", {"no_summary"}) == "external"                       # посторонняя ошибка не делает продавца виноватым
    assert t("seasonal", {"question_unanswered", "no_next_step"}) == "seller"
    assert t(None, {"only_total_sum"}) == "unknown" and t("нет такой", set()) == "unknown"
    assert causes.red_codes([{"kind": "error", "severity": "red", "review": "rejected", "code": "x"},
                             {"kind": "error", "severity": "yellow", "review": "pending", "code": "y"},
                             {"kind": "error", "severity": "red", "review": "pending", "code": "z"}]) == {"z"}


def test_cause_table_in_regulation():
    reg = config.REGULATION
    reasons = {r["code"] for r in reg["refusal_reasons"]}
    assert {r["reason"] for r in reg["cause_table"]} == reasons
    assert reg["cause_method"] in ("model", "table") and reg["score_formula"]


# ---------------------------------------------------------------- версии и загрузка

class FakeModel:
    """Подмена вызова модели: возвращает то, что задал тест."""
    def __init__(self):
        self.reg = None
        self.cat = None

    def __call__(self, system, user, schema, model=None, purpose="json", **kw):
        if purpose == "import_regulation":
            return self.reg
        if purpose == "import_catalog":
            return self.cat
        raise AssertionError(purpose)


def reg_answer(reg, tweak=None):
    d = {"summary": "ok", "checklist": copy.deepcopy([{"code": c["code"], "title": c["title"], "mandatory": c["mandatory"], "elements": c["elements"]} for c in reg["checklist"]]),
         "refusal_reasons": [], "errors": []}
    if tweak:
        tweak(d)
    return d


def cat_answer(cat, tweak=None):
    d = {"summary": "ok", "tariffs": copy.deepcopy([{k: v for k, v in t.items() if k not in ("viewed_at",)} for t in cat["tariffs"]]),
         "connection": copy.deepcopy([{k: v for k, v in c.items() if k not in ("viewed_at",)} for c in cat["connection"]]),
         "equipment": copy.deepcopy([{k: v for k, v in e.items() if k not in ("viewed_at",)} for e in cat["equipment"]])}
    if tweak:
        tweak(d)
    return d


DOC = ("Регламент очной консультации. " * 20).encode()


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DB_PATH", tmp_path / "t.db")
    monkeypatch.setattr(config, "UPLOADS", tmp_path / "up")
    monkeypatch.setattr(config, "SETTINGS_FILE", tmp_path / "settings.json")
    monkeypatch.setattr(config, "DATA", tmp_path)
    for n in ("catalog", "regulation"):
        shutil.copy(ROOT / "data" / f"{n}.json", tmp_path / f"{n}.json")
    (tmp_path / "up").mkdir()
    monkeypatch.setenv("ADMIN_CODE", "TESTCODE")
    fm = FakeModel()
    fm.reg, fm.cat = reg_answer(config.REGULATION), cat_answer(config.CATALOG)
    monkeypatch.setattr(llm, "chat_json", fm)
    monkeypatch.setattr(pipeline, "start_worker", lambda: None)
    from app.main import app
    snap = (copy.deepcopy(dict(config.REGULATION)), copy.deepcopy(dict(config.CATALOG)))
    with TestClient(app) as c:
        c.fm = fm
        yield c
    for d, s in zip((config.REGULATION, config.CATALOG), snap):       # вернуть справочники в памяти как были
        d.clear(); d.update(s)
    from app.routes4 import _refresh_modules
    _refresh_modules()


def test_text_extraction_formats():
    import docx, openpyxl
    d = docx.Document(); d.add_paragraph("Пункт один"); t = d.add_table(rows=1, cols=2); t.cell(0, 0).text = "цена"; t.cell(0, 1).text = "4800"
    b = io.BytesIO(); d.save(b)
    txt = versions.extract_text("a.docx", b.getvalue())
    assert "Пункт один" in txt and "цена | 4800" in txt
    wb = openpyxl.Workbook(); wb.active.append(["Тариф", 2800]); b = io.BytesIO(); wb.save(b)
    assert "Тариф | 2800" in versions.extract_text("a.xlsx", b.getvalue())
    assert "привет" in versions.extract_text("a.md", "привет".encode()) and "а;б" in versions.extract_text("a.csv", "а;б".encode("cp1251"))
    with pytest.raises(versions.ImportError_):
        versions.extract_text("a.exe", b"x")


def test_facts_reproduce_current_catalog():
    facts, w = versions.compute_facts(config.CATALOG)
    cur = {f["id"]: f for f in config.CATALOG["facts"] if f.get("computed")}
    assert {k: (v["text"], v["amount"]) for k, v in facts.items()} == {k: (v["text"], v["amount"]) for k, v in cur.items()} and not w


def test_seed_versions_and_access(client):
    v = client.get("/api/regulation/versions").json()
    assert len(v) == 1 and v[0]["status"] == "active" and {"id", "status", "created_at", "filename", "note", "summary"} <= set(v[0])
    assert client.get("/api/catalog/versions").json()[0]["status"] == "active"
    assert client.post("/api/regulation/import", files={"file": ("a.md", DOC)}).status_code == 403
    assert client.get("/api/nothing/versions").status_code == 404
    assert client.get("/api/regulation").json()["score_formula"]


def test_import_unchanged_regulation(client):
    r = client.post("/api/regulation/import", headers=H, files={"file": ("reglament.md", DOC)}).json()
    assert r["status"] == "draft" and r["source"]["filename"] == "reglament.md" and r["source"]["chars"] > 200
    assert r["diff"]["added"] == [] and r["diff"]["changed"] == [] and r["diff"]["removed"] == [] and r["diff"]["unchanged"] >= 8
    assert [c["code"] for c in r["data"]["checklist"]] == [c["code"] for c in config.REGULATION["checklist"]]
    assert r["data"]["errors"] == config.REGULATION["errors"] and r["data"]["cause_table"] == config.REGULATION["cause_table"]     # прочее перенесено
    assert [x["status"] for x in client.get("/api/regulation/versions").json()] == ["draft", "active"]


def test_import_changed_regulation_diff_and_warnings(client):
    def tweak(d):
        d["checklist"].append({"code": "greeting", "title": "Поздоровался", "mandatory": False, "elements": ["Поздоровался и представился"]})
        d["checklist"] = [c for c in d["checklist"] if c["code"] != "close"]
        d["checklist"][0]["title"] = "Выяснил потребности семьи"
    client.fm.reg = reg_answer(config.REGULATION, tweak)
    r = client.post("/api/regulation/import", headers=H, files={"file": ("r.md", DOC)}).json()
    assert [x["code"] for x in r["diff"]["added"]] == ["greeting"] and [x["code"] for x in r["diff"]["removed"]] == ["close"]
    assert [x["code"] for x in r["diff"]["changed"]] == ["needs"] and "Выяснил потребности семьи" in r["diff"]["changed"][0]["change"]
    assert any("close" in w for w in r["warnings"])                  # пропал обязательный пункт кейса


def test_activate_archives_previous_and_applies(client):
    def tweak(d):
        d["checklist"].append({"code": "greeting", "title": "Поздоровался", "mandatory": False, "elements": ["Поздоровался и представился"]})
    client.fm.reg = reg_answer(config.REGULATION, tweak)
    vid = client.post("/api/regulation/import", headers=H, files={"file": ("r.md", DOC)}).json()["version_id"]
    assert client.post(f"/api/regulation/versions/{vid}/activate").status_code == 403
    assert client.post(f"/api/regulation/versions/{vid}/activate", headers=H).json()["status"] == "active"
    vs = client.get("/api/regulation/versions").json()
    assert [x["status"] for x in vs] == ["active", "archived"]
    assert "greeting" in [c["code"] for c in client.get("/api/regulation").json()["regulation"]["checklist"]]
    assert (config.DATA / "regulation.prev.json").exists()
    assert client.post(f"/api/regulation/versions/{vid}/activate", headers=H).status_code == 409        # уже не черновик
    assert client.delete(f"/api/regulation/versions/{vid}", headers=H).status_code == 409               # действующую не удалить


def test_delete_draft(client):
    vid = client.post("/api/regulation/import", headers=H, files={"file": ("r.md", DOC)}).json()["version_id"]
    assert client.delete(f"/api/regulation/versions/{vid}", headers=H).json() == {"ok": True}
    assert len(client.get("/api/regulation/versions").json()) == 1 and client.get(f"/api/regulation/versions/{vid}").status_code == 404


def test_import_catalog_unchanged_and_changed(client):
    r = client.post("/api/catalog/import", headers=H, files={"file": ("price.md", DOC)}).json()
    assert r["diff"]["added"] == [] and r["diff"]["changed"] == [] and r["diff"]["removed"] == []
    assert r["data"]["source_file"]["filename"] == "price.md"
    assert {f["id"]: f["amount"] for f in r["data"]["facts"] if f.get("computed")} == {"min_entry": 5900, "max_entry": 23100, "season_180": 9000}
    assert any(f["id"] == "own_router_ok" for f in r["data"]["facts"])               # не расчётные факты сохранены

    def tweak(d):
        d["connection"][0]["price"] = 1500                                          # подключение 1000 → 1500
        d["equipment"].append({"id": "cable", "name": "Кабель 50 м", "price": 700})
    client.fm.cat = cat_answer(config.CATALOG, tweak)
    r = client.post("/api/catalog/import", headers=H, files={"file": ("price2.md", DOC)}).json()
    assert [x["code"] for x in r["diff"]["added"]] == ["cable"]
    ch = {x["code"]: x for x in r["diff"]["changed"]}
    assert "connect_subscription" in ch and ch["connect_subscription"]["now"] == "1 500 ₽"
    assert ch["min_entry"]["now"] == "6 400 ₽" and ch["max_entry"]["now"] == "23 600 ₽"       # расчётные суммы пересчитал код


def test_bad_files(client):
    assert client.post("/api/regulation/import", headers=H, files={"file": ("a.md", "коротко".encode())}).status_code == 422
    assert client.post("/api/regulation/import", headers=H, files={"file": ("a.exe", DOC)}).status_code == 422
    client.fm.reg = reg_answer(config.REGULATION, lambda d: d["checklist"][0].update(code="Плохой Код"))
    assert client.post("/api/regulation/import", headers=H, files={"file": ("a.md", DOC)}).status_code == 422


def test_json_put_registers_version(client):
    orig = client.get("/api/catalog/file").content
    client.put("/api/catalog", content=orig, headers=H)
    assert [x["status"] for x in client.get("/api/catalog/versions").json()] == ["active", "archived"]
