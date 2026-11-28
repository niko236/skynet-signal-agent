"""Постоянные показатели с нормами и таблица выводов (раздел 13). Формулы и выбор вывода — только здесь, интерфейс ничего не считает."""
from . import config
from .db import jl


def _pct(a, b):
    return round(100 * a / b) if b else None


def _fmt(x):
    return str(x).replace(".", ",")


def _red_errors(v):
    return sum(1 for f in v["findings"] if f["kind"] == "error" and f["severity"] == "red" and f["review"] != "rejected")


def raw(vs):
    """Исходные счётчики по визитам и находкам (без снятых руководителем) — те же, что дают `totals`."""
    n = len(vs)
    apps = sum(1 for v in vs if v["outcome"] == "application")
    lost = n - apps
    sel = ext = 0
    for v in vs:
        if v["outcome"] == "application":
            continue
        c = (v["ref"] or {}).get("cause", "unknown")
        if c in ("seller", "mixed"):
            sel += 1
        elif c == "external":
            ext += 1
    scores = [v["data"]["score_pct"] for v in vs if v["data"].get("score_pct") is not None]
    qs = [f for v in vs for f in v["findings"] if f["kind"] == "question" and f["review"] != "rejected"]
    q_bad = sum(1 for f in qs if jl(f["extra"], {}).get("answered") != "full")
    return {"visits": n, "apps": apps, "lost": lost, "seller": sel, "external": ext, "unknown": lost - sel - ext,
            "scores": scores, "red": sum(_red_errors(v) for v in vs), "questions": len(qs), "q_bad": q_bad}


def _norm_text(k):
    if k.get("good") is None or k.get("better") is None:
        return "норма не задана"
    word = "не больше" if k["better"] == "lower" else "не меньше"
    u = "" if k.get("unit") == "на визит" else " %"
    return f"норма — {word} {_fmt(k['good'])}{u}"


def _status(k, pct):
    if pct is None or k.get("better") is None or k.get("good") is None:
        return None
    if k["better"] == "lower":
        return "good" if pct <= k["good"] else "bad" if k.get("warn") is None else "warn" if pct <= k["warn"] else "bad"
    return "good" if pct >= k["good"] else "bad" if k.get("warn") is None else "warn" if pct >= k["warn"] else "bad"


def _values(r):
    """code → (value, of, pct)."""
    return {
        "seller_loss_share": (r["seller"], r["lost"], _pct(r["seller"], r["lost"])),
        "external_loss_share": (r["external"], r["lost"], _pct(r["external"], r["lost"])),
        "conversion": (r["apps"], r["visits"], _pct(r["apps"], r["visits"])),
        "checklist": (round(sum(r["scores"]) / len(r["scores"])) if r["scores"] else None, len(r["scores"]),
                      round(sum(r["scores"]) / len(r["scores"])) if r["scores"] else None),
        "red_errors_per_visit": (r["red"], r["visits"], round(r["red"] / r["visits"], 2) if r["visits"] else None),
        "unanswered_share": (r["q_bad"], r["questions"], _pct(r["q_bad"], r["questions"])),
    }


def compute(vs, ref=None):
    """kpis[] для набора визитов vs; ref — все визиты для сравнения со средним (vs_avg), None → vs_avg: null."""
    vals = _values(raw(vs))
    refv = _values(raw(ref)) if ref is not None else None
    out = []
    for k in config.REGULATION.get("kpis", []):
        value, of, pct = vals[k["code"]] if k["code"] in vals else (None, 0, None)
        item = {"code": k["code"], "title": k.get("title", k["code"]), "value": value, "of": of, "pct": pct, "unit": k.get("unit", "%"),
                "status": _status(k, pct), "norm": _norm_text(k), "formula": k.get("formula", ""), "vs_avg": None}
        if refv is not None and k["code"] in refv:
            avg = refv[k["code"]][2]
            if pct is not None and avg is not None:
                diff = round(pct - avg, 2) if k.get("unit") == "на визит" else round(pct - avg)
                good = None if diff == 0 or k.get("better") is None else (diff < 0) == (k["better"] == "lower")
                item["vs_avg"] = {"diff": diff, "unit": "на визит" if k.get("unit") == "на визит" else "п.п.", "better": good}
        out.append(item)
    return out


def conclusion(vs):
    """Первое подходящее правило из regulation.json → conclusion_rules. Условия — здесь, тексты — в регламенте."""
    r = raw(vs)
    if r["visits"] == 0:
        code = "no_visits"
    elif r["lost"] == 0:
        code = "no_refusals"
    elif r["unknown"] * 2 >= r["lost"]:
        code = "unknown_major"
    elif r["seller"] >= r["external"] and r["seller"] > 0:
        code = "seller_major"
    else:
        code = "external_major"
    rule = next((x for x in config.REGULATION.get("conclusion_rules", []) if x["code"] == code), None)
    return {"code": code, "title": rule["title"] if rule else code, "tone": rule["tone"] if rule else "neutral"}


def block(vs, ref=None):
    return {"kpis": compute(vs, ref), "conclusion": conclusion(vs)}


def summary_text(kp, concl):
    """Короткий текст для вебхука и Telegram из тех же kpis и conclusion, что видит экран."""
    parts = [concl["title"] + "."]
    worst = [k for k in kp if k["status"] in ("bad", "warn")]
    worst.sort(key=lambda k: (k["status"] != "bad"))
    for k in worst[:3]:
        v = _fmt(k["pct"]) + ("" if k["unit"] == "на визит" else " %") if k["pct"] is not None else "нет данных"
        parts.append(f"{k['title']}: {v} ({k['norm']}).")
    return " ".join(parts)
