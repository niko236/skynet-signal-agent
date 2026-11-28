"""Раздел 13: постоянные показатели с нормами и таблица выводов. Без сети и базы."""
import sys, pathlib, json
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import pytest
from app import kpis, config, summary


def V(outcome="thinking", cause="seller", score=50, red=0, questions=()):
    fs = [{"kind": "error", "severity": "red", "review": "pending", "id": i} for i in range(red)]
    fs += [{"kind": "question", "review": "pending", "extra": json.dumps({"answered": a}), "id": 100 + i} for i, a in enumerate(questions)]
    return {"outcome": outcome, "ref": ({"cause": cause} if outcome != "application" else None), "data": {"score_pct": score}, "findings": fs}


def K(vs, code):
    return next(k for k in kpis.compute(vs) if code in k["code"] and k["code"] == code)


def test_five_conclusion_rules():
    assert kpis.conclusion([])["code"] == "no_visits"
    assert kpis.conclusion([V("application"), V("application")])["code"] == "no_refusals"
    assert kpis.conclusion([V(cause="unknown"), V(cause="unknown"), V(cause="seller")])["code"] == "unknown_major"       # 2 из 3
    assert kpis.conclusion([V(cause="unknown"), V(cause="seller"), V(cause="seller")])["code"] != "unknown_major"        # 1 из 3
    assert kpis.conclusion([V(cause="unknown"), V(cause="external")])["code"] == "unknown_major"                          # ровно половина
    assert kpis.conclusion([V(cause="seller"), V(cause="external")])["code"] == "seller_major"                           # поровну — продавец
    assert kpis.conclusion([V(cause="mixed"), V(cause="external"), V(cause="external")])["code"] == "external_major"
    c = kpis.conclusion([V(cause="seller")])
    assert c == {"code": "seller_major", "title": "Главная потеря — работа продавца", "tone": "bad"}
    assert kpis.conclusion([V(cause="external")])["tone"] == "warn"


def test_empty_and_no_division_by_zero():
    ks = kpis.compute([])
    assert [k["code"] for k in ks] == ["seller_loss_share", "external_loss_share", "conversion", "checklist", "red_errors_per_visit", "unanswered_share"]
    assert all(k["status"] is None and k["pct"] is None for k in ks)
    ks = {k["code"]: k for k in kpis.compute([V("application"), V("application")])}      # отказов нет, вопросов нет
    assert ks["seller_loss_share"]["pct"] is None and ks["seller_loss_share"]["status"] is None and ks["unanswered_share"]["status"] is None
    assert ks["conversion"]["pct"] == 100 and ks["conversion"]["status"] == "good"
    # все отказы внешние: знаменатель «конверсии без внешних» равен нулю
    ks = {k["code"]: k for k in kpis.compute([V(cause="external")])}


@pytest.mark.parametrize("seller,total,status", [(25, 100, "good"), (26, 100, "warn"), (50, 100, "warn"), (51, 100, "bad")])
def test_seller_loss_thresholds(seller, total, status):
    vs = [V(cause="seller") for _ in range(seller)] + [V(cause="external") for _ in range(total - seller)]
    k = K(vs, "seller_loss_share")
    assert (k["value"], k["of"], k["pct"], k["status"]) == (seller, total, seller, status)


@pytest.mark.parametrize("apps,total,status", [(25, 100, "good"), (24, 100, "warn"), (10, 100, "warn"), (9, 100, "bad")])
def test_conversion_thresholds(apps, total, status):
    vs = [V("application") for _ in range(apps)] + [V() for _ in range(total - apps)]
    assert K(vs, "conversion")["status"] == status


@pytest.mark.parametrize("score,status", [(80, "good"), (79, "warn"), (60, "warn"), (59, "bad")])
def test_checklist_thresholds(score, status):
    assert K([V(score=score)], "checklist")["status"] == status


@pytest.mark.parametrize("red,visits,status", [(1, 2, "good"), (2, 2, "warn"), (3, 2, "warn"), (4, 2, "bad")])
def test_red_errors_thresholds(red, visits, status):
    vs = [V(red=red)] + [V() for _ in range(visits - 1)]
    k = K(vs, "red_errors_per_visit")
    assert k["pct"] == round(red / visits, 2) and k["status"] == status and k["unit"] == "на визит"


def test_unanswered_and_reference_kpi_without_status():
    vs = [V(questions=["full", "full", "none", "partial", "full", "full"])]
    k = K(vs, "unanswered_share")
    assert (k["value"], k["of"], k["pct"], k["status"]) == (2, 6, 33, "warn")
    assert K([V(cause="external")], "external_loss_share")["status"] is None


def test_vs_avg_direction():
    allv = [V(cause="seller")] * 2 + [V(cause="external")] * 2           # среднее 50 %
    mine = [V(cause="seller")]                                           # 100 % — хуже
    k = next(x for x in kpis.compute(mine, allv) if x["code"] == "seller_loss_share")
    assert k["vs_avg"] == {"diff": 50, "unit": "п.п.", "better": False}
    k = next(x for x in kpis.compute([V("application")], allv) if x["code"] == "conversion")
    assert k["vs_avg"]["better"] is True and k["vs_avg"]["unit"] == "п.п."
    assert next(x for x in kpis.compute(mine) if x["code"] == "conversion")["vs_avg"] is None


def test_converges_with_totals():
    vs = [V(cause="seller"), V(cause="mixed"), V(cause="external"), V(cause="unknown"), V("application")]
    for v in vs:
        v.update({"dur": 0})
        v["data"]["score_pct"] = 50
    t = summary.totals(vs)
    ks = {k["code"]: k for k in kpis.compute(vs)}
    assert ks["seller_loss_share"]["value"] == t["lost_seller"] == 2
    assert ks["conversion"]["pct"] == t["conversion_pct"]
    assert ks["checklist"]["pct"] == t["avg_score_pct"]


def test_summary_text_uses_same_numbers():
    vs = [V(cause="seller"), V(cause="seller")]
    ks, c = kpis.compute(vs), kpis.conclusion(vs)
    t = kpis.summary_text(ks, c)
    assert c["title"] in t and "Отказы по вине продавца: 100 %" in t and "норма — не больше 25 %" in t


def test_regulation_has_kpis_and_rules():
    reg = config.REGULATION
    assert [k["code"] for k in reg["kpis"]][:3] == ["seller_loss_share", "external_loss_share", "conversion"]
    assert [r["code"] for r in reg["conclusion_rules"]] == ["no_visits", "no_refusals", "unknown_major", "seller_major", "external_major"]
