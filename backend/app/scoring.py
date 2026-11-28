"""Балл пункта чек-листа — формулой (раздел 14.1): модель отвечает «сделано / не сделано» по элементам, число считает код."""
from . import db
from .db import jl, jd

FORMULA = ("Балл пункта = round(5 × сделано / всего) по элементам пункта, половина округляется вверх: "
           "1 из 2 элементов даёт 3, 1 из 4 даёт 1, 3 из 4 даёт 4. Пункт не применим — балла нет и в общий не входит. "
           "Балл визита, % = сумма баллов ÷ (5 × число применимых пунктов).")


def item_score(done, total):
    if total <= 0:
        return None
    return (10 * done + total) // (2 * total)        # round-half-up без плавающей точки


def score_pct(scores):
    s = [x for x in scores if x is not None]
    return round(100 * sum(s) / (5 * len(s))) if s else None


def apply_formula(checklist):
    """Пересчитывает баллы по элементам; прежний балл (от модели) остаётся в score_model. Пункт без балла модели — не применим."""
    for c in checklist:
        if "score_model" not in c:
            c["score_model"] = c.get("score")
        els = c.get("elements") or []
        c["score"] = item_score(sum(1 for e in els if e.get("done")), len(els)) if c["score_model"] is not None else None
    return score_pct([c["score"] for c in checklist])


def recompute_all():
    """Пересчёт всех разобранных визитов по сохранённым элементам, без вызовов модели. → статистика."""
    n_items = changed = 0
    before, after = [], []
    for v in db.q("SELECT id, data FROM visits"):
        d = jl(v["data"], {})
        if d.get("insufficient_data") or not d.get("checklist"):
            continue
        old = d.get("score_pct")
        for c in d["checklist"]:
            if "score_model" not in c:
                c["score_model"] = c.get("score")
        pct = apply_formula(d["checklist"])
        for c in d["checklist"]:
            if c["score"] is not None:
                n_items += 1
                changed += c["score"] != c["score_model"]
        d["score_pct"] = pct
        if old is not None:
            before.append(old)
        if pct is not None:
            after.append(pct)
        db.ex("UPDATE visits SET data=? WHERE id=?", (jd(d), v["id"]))
    return {"items": n_items, "changed": changed, "avg_before": round(sum(before) / len(before), 1) if before else None,
            "avg_after": round(sum(after) / len(after), 1) if after else None, "visits": len(after)}
