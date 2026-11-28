"""Точность разбора на учебных данных: сравнение результата конвейера с заложенной правдой (seed/truth.json)."""
import json
from . import config, db, summary, causes
from .db import jl


def _pct(a, b):
    return round(100 * a / b) if b else None


def compute():
    tp = config.SEED / "truth.json"
    if not tp.exists():
        return {"available": False, "message": "Учебные данные ещё не созданы: нет файла seed/truth.json"}
    truth = json.loads(tp.read_text(encoding="utf-8"))
    tot = dict(visits_truth=0, visits_found=0, matched=0, outcome_ok=0, reason_n=0, reason_ok=0, cause_n=0, cause_ok=0, cause_coarse_ok=0,
               err_n=0, err_hit=0, extra_err=0, apps_truth=0, apps_found=0, cm_ok=0, ct_ok=0)
    shifts_out, pending = [], []
    for ts in truth["shifts"]:
        row = db.q1("SELECT s.id, s.synth FROM shifts s JOIN locations l ON l.id=s.location_id WHERE s.date=? AND l.name=? AND s.is_training=1",
                    (ts["date"], ts["location"]))
        entry = {"key": ts["key"], "location": ts["location"], "manager": ts["manager"], "visits_truth": len(ts["visits"])}
        if not row:
            pending.append(ts["location"])
            shifts_out.append({**entry, "processed": False})
            continue
        vs = summary.load_visits("WHERE v.shift_id=?", (row["id"],))
        if not vs:
            pending.append(ts["location"])
            shifts_out.append({**entry, "processed": False})
            continue
        s = dict(visits_found=len(vs), matched=0, outcome_ok=0, reason_n=0, reason_ok=0, cause_n=0, cause_ok=0, err_n=0, err_hit=0, cm_ok=0, ct_ok=0)
        used = set()
        details = []
        for tv in ts["visits"]:
            a, b = tv["start_idx"], tv["end_idx"]
            best, bi = None, 0.0
            for v in vs:
                if v["id"] in used:
                    continue
                inter = max(0, min(b, v["end_idx"]) - max(a, v["start_idx"]) + 1)
                union = (b - a + 1) + (v["end_idx"] - v["start_idx"] + 1) - inter
                iou = inter / union
                if iou > bi:
                    best, bi = v, iou
            d = {"truth_no": tv["no"], "truth_outcome": tv["outcome"], "truth_reason": tv["reason_code"], "truth_cause": tv["cause"], "matched": False}
            tot["apps_truth"] += tv["outcome"] == "application"
            if best is None or bi < 0.5:
                details.append(d)
                continue
            used.add(best["id"])
            s["matched"] += 1
            r = best["data"].get("refusal") or {}
            d.update(matched=True, visit_id=best["id"], found_outcome=best["outcome"], found_reason=r.get("reason_code"), found_cause=r.get("cause"))
            s["outcome_ok"] += best["outcome"] == tv["outcome"]
            if tv["outcome"] != "application":
                s["reason_n"] += 1
                s["reason_ok"] += r.get("reason_code") == tv["reason_code"]
                s["cause_n"] += 1
                cm = r.get("cause_model") or r.get("cause")
                ct = causes.table_cause(r.get("reason_code"), causes.red_codes(best["findings"]))
                cur = (best["ref"] or {}).get("cause")          # действующий способ (по регламенту: model или table)
                s["cause_ok"] += cur == tv["cause"]
                s["cm_ok"] += cm == tv["cause"]
                s["ct_ok"] += ct == tv["cause"]
                tot["cause_coarse_ok"] += (r.get("cause") in ("seller", "mixed")) == (tv["cause"] in ("seller", "mixed")) and r.get("cause") != "unknown"
            codes = {f["code"] for f in best["findings"] if f["kind"] == "error"}
            for e in tv["errors"]:
                s["err_n"] += 1
                s["err_hit"] += e in codes
            tot["extra_err"] += len(codes - set(tv["errors"]))
            tot["apps_found"] += best["outcome"] == "application"
            details.append(d)
        shifts_out.append({**entry, "processed": True, "visits_found": s["visits_found"], "matched": s["matched"],
                           "outcome_accuracy_pct": _pct(s["outcome_ok"], s["matched"]), "reason_accuracy_pct": _pct(s["reason_ok"], s["reason_n"]),
                           "cause_accuracy_pct": _pct(s["cause_ok"], s["cause_n"]), "error_recall_pct": _pct(s["err_hit"], s["err_n"]), "visits": details})
        tot["visits_truth"] += len(ts["visits"])
        tot["visits_found"] += s["visits_found"]
        for k in ("matched", "outcome_ok", "reason_n", "reason_ok", "cause_n", "cause_ok", "err_n", "err_hit", "cm_ok", "ct_ok"):
            tot[k] += s[k]
    return {"available": True, "processed_all": not pending, "pending": pending,
            "summary": {"visits_truth": tot["visits_truth"], "visits_found": tot["visits_found"], "visits_matched": tot["matched"],
                        "visits_found_pct": _pct(tot["matched"], tot["visits_truth"]),
                        "outcome_accuracy_pct": _pct(tot["outcome_ok"], tot["matched"]),
                        "reason_accuracy_pct": _pct(tot["reason_ok"], tot["reason_n"]),
                        "cause_accuracy_pct": _pct(tot["cause_ok"], tot["cause_n"]), "cause_method": config.REGULATION.get("cause_method", "model"),
                        "cause_model_accuracy_pct": _pct(tot["cm_ok"], tot["cause_n"]), "cause_table_accuracy_pct": _pct(tot["ct_ok"], tot["cause_n"]),
                        "cause_seller_vs_external_pct": _pct(tot["cause_coarse_ok"], tot["cause_n"]),
                        "error_recall_pct": _pct(tot["err_hit"], tot["err_n"]), "extra_errors": tot["extra_err"],
                        "applications_truth": tot["apps_truth"], "applications_found": tot["apps_found"]},
            "shifts": shifts_out,
            "method": "Визит считается найденным, если его границы по репликам совпадают с заложенными не менее чем на 50% (пересечение к объединению). Итог, причина и чья причина сравниваются только по найденным визитам. Причина и чья причина — только по визитам без заявки. Ошибки: доля заложенных ошибок, которые агент нашёл (по коду)."}
