"""Сборка ответов API из базы. Сводки считаются кодом по текущим решениям руководителя."""
from collections import Counter, defaultdict
from . import db, checks, config, kpis, causes
from .db import jl

REASON_TITLE = {r["code"]: r["title"] for r in config.REGULATION["refusal_reasons"]}
CHECK_TITLE = {c["code"]: c["title"] for c in config.REGULATION["checklist"]}
ERR_TITLE = {e["code"]: e["title"] for e in config.REGULATION["errors"]}
OUTCOME_TITLE = {o["code"]: o["title"] for o in config.REGULATION["outcomes"]}


def refresh_reference():
    global REASON_TITLE, CHECK_TITLE, ERR_TITLE, OUTCOME_TITLE
    REASON_TITLE = {r["code"]: r["title"] for r in config.REGULATION["refusal_reasons"]}
    CHECK_TITLE = {c["code"]: c["title"] for c in config.REGULATION["checklist"]}
    ERR_TITLE = {e["code"]: e["title"] for e in config.REGULATION["errors"]}
    OUTCOME_TITLE = {o["code"]: o["title"] for o in config.REGULATION["outcomes"]}


def _finding_out(f):
    ex = jl(f.get("extra"), {})
    out = {k: f[k] for k in ("id", "kind", "code", "severity", "title", "segment_idx", "start_sec", "quote", "detail", "fix", "source_url", "verdict", "review")}
    out["review_note"] = f.get("review_note")
    for k in ("answered", "topic", "worked", "competitor", "competitor_price"):
        if k in ex:
            out[k] = ex[k]
    return out


def load_visits(where="", args=()):
    """Все разобранные визиты с находками: [{...visit, data, findings(не отклонённые ИИ)}]."""
    vs = db.q(f"SELECT v.*, m.name manager_name, s.date, s.location_id, s.is_training FROM visits v JOIN managers m ON m.id=v.manager_id "
              f"JOIN shifts s ON s.id=v.shift_id {where} ORDER BY v.shift_id, v.no", args)
    if not vs:
        return []
    ids = [v["id"] for v in vs]
    fs = db.q(f"SELECT * FROM findings WHERE visit_id IN ({','.join('?' * len(ids))}) AND verdict!='ai_rejected' ORDER BY segment_idx, id", ids)
    by = defaultdict(list)
    for f in fs:
        by[f["visit_id"]].append(f)
    for v in vs:
        v["data"] = jl(v["data"], {})
        v["findings"] = by[v["id"]]
        v["dur"] = round((v["end_sec"] or 0) - (v["start_sec"] or 0))
        _effective(v)
    return vs


def REASON_TITLE_ALL():
    return {r["code"]: r["title"] for r in config.REGULATION.get("refusal_reasons", [])}


def _effective(v):
    """Итоговая причина с учётом решений руководителя: снята находка-отказ → причина «неизвестна»."""
    r = v["data"].get("refusal")
    v["ref"] = None
    if v["outcome"] == "application" or not r:
        return
    rf = next((f for f in v["findings"] if f["id"] == r.get("finding_id")), None)
    eff = dict(r)
    ov = v["data"].get("refusal_override")
    if ov and ov.get("reason_code") in REASON_TITLE_ALL():
        # Руководитель выбрал причину сам: она главнее модели, «чья причина» считается по той же таблице.
        eff["reason_code"] = ov["reason_code"]
        eff["reason_title"] = REASON_TITLE_ALL()[ov["reason_code"]]
        eff["by_manager"] = True
        eff["cause"] = causes.table_cause(ov["reason_code"], causes.red_codes(v["findings"]))
        if v["data"].get("insufficient_data"):
            eff["cause"] = "unknown"
        v["ref"] = eff
        v["ref_finding"] = rf
        return
    if rf and rf["review"] == "rejected":
        eff["cause"] = "unknown"
        eff["reason_code"] = None
        eff["reason_title"] = None
    elif config.REGULATION.get("cause_method") == "table":
        eff["cause"] = causes.table_cause(r.get("reason_code"), causes.red_codes(v["findings"]))      # раздел 14.2: по таблице регламента
    if v["data"].get("insufficient_data"):
        eff["cause"] = "unknown"
    v["ref"] = eff
    v["ref_finding"] = rf


def counted(f):
    return f["review"] != "rejected"


def totals(vs):
    n = len(vs)
    app = sum(1 for v in vs if v["outcome"] == "application")
    th = sum(1 for v in vs if v["outcome"] == "thinking")
    nf = sum(1 for v in vs if v["outcome"] == "not_fit")
    ls = le = lu = 0
    for v in vs:
        if v["outcome"] == "application":
            continue
        c = (v["ref"] or {}).get("cause", "unknown")
        if c in ("seller", "mixed"):
            ls += 1
        elif c == "external":
            le += 1
        else:
            lu += 1
    scores = [v["data"]["score_pct"] for v in vs if v["data"].get("score_pct") is not None]
    win_base = n - le
    thc = sum(1 for v in vs if v["outcome"] == "thinking" and v["data"].get("contact_left"))
    return {"visits": n, "applications": app, "thinking": th, "not_fit": nf, "thinking_contact": thc,
            "conversion_pct": round(100 * app / n) if n else 0,
            "lost_seller": ls, "lost_external": le, "lost_unknown": lu,
            "winnable_conversion_pct": round(100 * app / win_base) if win_base > 0 else 0,
            "avg_score_pct": round(sum(scores) / len(scores)) if scores else None}


def visit_item(v):
    r = v["ref"] or {}
    return {"id": v["id"], "no": v["no"], "start_sec": v["start_sec"], "duration_sec": v["dur"], "manager": v["manager_name"],
            "outcome": v["outcome"], "headline": v["data"]["summary"]["headline"], "reason_title": r.get("reason_title"),
            "cause": r.get("cause"), "score_pct": v["data"].get("score_pct"),
            "red_errors": sum(1 for f in v["findings"] if f["kind"] == "error" and f["severity"] == "red" and counted(f)),
            "contact_left": v["data"].get("contact_left", False), "insufficient_data": v["data"].get("insufficient_data", False),
            "manager_id": v["manager_id"], "client_name": v["data"].get("client_name"), "client_short": v["data"].get("client_short"),
            "outcome_title": OUTCOME_TITLE.get(v["outcome"])}


def _ex(v, f, extra=None):
    d = {"visit_id": v["id"], "visit_no": v["no"], "finding_id": f["id"], "segment_idx": f["segment_idx"], "start_sec": f["start_sec"],
         "quote": f["quote"], "manager": v["manager_name"]}
    if extra:
        d.update(extra)
    return d


def reasons(vs):
    g = {}
    for v in vs:
        r = v["ref"]
        if not r or not r.get("reason_code"):
            continue
        e = g.setdefault(r["reason_code"], {"reason_code": r["reason_code"], "title": r["reason_title"], "count": 0, "seller": 0, "external": 0, "examples": []})
        e["count"] += 1
        if r["cause"] in ("seller", "mixed"):
            e["seller"] += 1
        elif r["cause"] == "external":
            e["external"] += 1
        rf = v.get("ref_finding")
        if rf and len(e["examples"]) < 5:
            e["examples"].append(_ex(v, rf))
    return sorted(g.values(), key=lambda x: -x["count"])


def broken(vs):
    """Один момент срыва на потерянный визит: последняя грубая ошибка менеджера перед отказом клиента.
    Визиты с заявкой и с чисто внешней причиной сюда не попадают — там разговор сломал не менеджер."""
    out = []
    for v in vs:
        if v["outcome"] == "application":
            continue
        ref = v["ref"] or {}
        if ref.get("cause") == "external":
            continue
        reds = [f for f in v["findings"] if f["kind"] == "error" and f["severity"] == "red" and counted(f)]
        if not reds:
            continue
        rf = next((f for f in v["findings"] if f["id"] == ref.get("finding_id")), None)
        pivot = rf["segment_idx"] if rf and rf["segment_idx"] is not None else None
        before = [f for f in reds if pivot is None or (f["segment_idx"] is not None and f["segment_idx"] <= pivot)]
        f = max(before, key=lambda x: x["segment_idx"] or 0) if before else reds[0]
        out.append({"visit_id": v["id"], "visit_no": v["no"], "finding_id": f["id"], "title": f["title"], "quote": f["quote"],
                    "segment_idx": f["segment_idx"], "start_sec": f["start_sec"], "fix": f["fix"], "manager": v["manager_name"],
                    "review": f["review"]})
    return out


def _fmap(vs):
    return {f["id"]: (v, f) for v in vs for f in v["findings"]}


def observations(vs, synth):
    """Свободные закономерности модели (второстепенный блок «Наблюдения ИИ»): та же форма, что была у patterns, плюс source."""
    ids = {v["id"] for v in vs}
    fm = _fmap(vs)
    out = []
    for p in synth.get("patterns", []):
        vids = [i for i in p.get("visit_ids", []) if i in ids]
        fids = [i for i in p.get("finding_ids", []) if i in fm and counted(fm[i][1])]
        if len(vids) >= 2:
            out.append({"title": p["title"], "detail": p["detail"], "visit_ids": vids, "finding_ids": fids, "count": len(vids), "total": len(vs),
                        "share_pct": round(100 * len(vids) / len(vs)), "tone": _tone(vs, vids, fids, fm), "source": "ai"})
    return out


def _cause_of(v):
    return (v["ref"] or {}).get("cause") if v["outcome"] != "application" else None


def _pattern(kind, code, title, group, vs, tone, detail_fn):
    """group: [(visit, finding)] → закономерность или None (меньше двух визитов)."""
    vids = sorted({v["id"] for v, _ in group})
    if len(vids) < 2:
        return None
    by = {v["id"]: v for v, _ in group}
    lost = [by[i] for i in vids if by[i]["outcome"] != "application"]
    seller = sum(1 for v in lost if _cause_of(v) in ("seller", "mixed"))
    external = sum(1 for v in lost if _cause_of(v) == "external")
    seen, ex = set(), []
    for v, f in group:
        if v["id"] not in seen and len(ex) < 3:
            seen.add(v["id"])
            ex.append({"visit_id": v["id"], "finding_id": f["id"], "quote": f["quote"], "start_sec": f["start_sec"]})
    return {"kind": kind, "code": code, "title": title, "detail": detail_fn(len(vids), len(vs), len(lost), seller, external, group),
            "count": len(vids), "total": len(vs), "share_pct": round(100 * len(vids) / len(vs)), "tone": tone, "visit_ids": vids,
            "finding_ids": [f["id"] for _, f in group], "examples": ex}


def _ru(n, one, few, many):
    n = abs(n) % 100
    d = n % 10
    return one if d == 1 and n != 11 else few if 2 <= d <= 4 and not 12 <= n <= 14 else many


def _lost_phrase(lost, seller, external):
    if not lost:
        return "Все эти визиты закончились заявкой."
    return f"Без заявки закончились {lost}: по вине продавца {seller}, из-за условий {external}."


def patterns(vs, synth=None):
    """Закономерности выезда строит код по постоянным справочникам (ошибки, причины отказа, темы вопросов, конкуренты)."""
    from . import topics
    out = []
    # ошибки
    g = defaultdict(list)
    for v in vs:
        for f in v["findings"]:
            if f["kind"] == "error" and counted(f):
                g[f["code"]].append((v, f))
    for code, grp in g.items():
        p = _pattern("error", code, ERR_TITLE.get(code, code), grp, vs, "seller",
                     lambda n, t, lost, s, e, grp: f"Встретилось в {n} {_ru(n, 'визите', 'визитах', 'визитах')} из {t}. {_lost_phrase(lost, s, e)}")
        if p:
            out.append(p)
    # причины отказа
    g = defaultdict(list)
    for v in vs:
        r = v["ref"]
        if r and r.get("reason_code") and v.get("ref_finding"):
            g[r["reason_code"]].append((v, v["ref_finding"]))
    for code, grp in g.items():
        causes = [_cause_of(v) for v, _ in grp]
        tone = "external" if sum(c == "external" for c in causes) * 2 >= len(causes) else "seller"
        p = _pattern("reason", code, REASON_TITLE.get(code, code), grp, vs, tone,
                     lambda n, t, lost, s, e, grp: f"Названа причиной отказа в {n} {_ru(n, 'визите', 'визитах', 'визитах')} из {t}: по вине продавца {s}, из-за условий {e}.")
        if p:
            out.append(p)
    # темы вопросов
    g = defaultdict(list)
    for v in vs:
        for f in v["findings"]:
            if f["kind"] == "question" and counted(f):
                c = topics.topic_code(jl(f["extra"], {}), f["title"])
                if c != "other":
                    g[c].append((v, f))
    for code, grp in g.items():
        full = sum(1 for _, f in grp if jl(f["extra"], {}).get("answered") == "full")
        t0 = topics.title_of(code)
        w0 = t0.split()[0]
        title = "Спрашивали: " + (t0[:1].lower() + t0[1:] if w0.isalpha() and w0[1:].islower() else t0)
        p = _pattern("question", code, title, grp, vs, "demand",
                     lambda n, t, lost, s, e, grp: f"Вопрос задали в {n} {_ru(n, 'визите', 'визитах', 'визитах')} из {t}, всего вопросов {len(grp)}: полный ответ получили {full}, без полного ответа остались {len(grp) - full}.")
        if p:
            out.append(p)
    # конкуренты
    g, names, prices = defaultdict(list), {}, defaultdict(Counter)
    for v in vs:
        for f in v["findings"]:
            if f["kind"] == "competitor" and counted(f):
                ex = jl(f["extra"], {})
                key, title = topics.norm_competitor(ex.get("competitor") or f["title"])
                g[key].append((v, f))
                names[key] = title
                if ex.get("competitor_price"):
                    prices[key][topics.norm_price(ex["competitor_price"])] += 1
    for key, grp in g.items():
        pr = [(topics.main_price(prices[key]),)] if topics.main_price(prices[key]) else []
        p = _pattern("competitor", key, topics.competitor_pattern_title(key, names[key]), grp, vs, "demand",
                     lambda n, t, lost, s, e, grp, pr=pr: f"Упоминали в {n} {_ru(n, 'визите', 'визитах', 'визитах')} из {t}." + (f" Названная цена: {pr[0][0]}." if pr else ""))
        if p:
            out.append(p)
    out.sort(key=lambda p: (-p["count"], p["tone"] != "seller", p["kind"], p["code"]))
    return out


def _tone(vs, vids, fids, fm):
    """seller — большинство находок закономерности это ошибки менеджера; иначе external — у большинства визитов причина отказа внешняя;
    иначе demand — запрос жителей (вопросы, возражения, конкуренты). Без находок решают причины визитов."""
    kinds = [fm[i][1]["kind"] for i in fids if i in fm]
    if kinds and sum(k == "error" for k in kinds) * 2 >= len(kinds):
        return "seller"
    byid = {v["id"]: v for v in vs}
    causes = [(byid[i]["ref"] or {}).get("cause") for i in vids if i in byid and byid[i]["outcome"] != "application"]
    if causes and sum(c == "external" for c in causes) * 2 >= len(causes):
        return "external"
    if not kinds and causes and sum(c in ("seller", "mixed") for c in causes) * 2 >= len(causes):
        return "seller"
    return "demand"


def questions(vs, synth=None):
    """Вопросы жителей по постоянным темам справочника (extra.topic_code); «Другое» отдаёт исходные формулировки."""
    from . import topics
    g = defaultdict(list)
    for v in vs:
        for f in v["findings"]:
            if f["kind"] == "question" and counted(f):
                ex = jl(f["extra"], {})
                g[topics.topic_code(ex, f["title"])].append((v, f, ex))
    out = []
    for code, grp in g.items():
        ans = Counter((ex.get("answered") or "none") for _, _, ex in grp)
        item = {"topic": topics.title_of(code), "code": code, "count": len(grp), "answered_full": ans["full"], "answered_partial": ans["partial"],
                "answered_none": ans["none"],
                "examples": [{"visit_id": v["id"], "finding_id": f["id"], "quote": f["quote"], "start_sec": f["start_sec"], "segment_idx": f["segment_idx"]}
                             for v, f, _ in grp[:4]]}
        if code == "other":
            item["raw_topics"] = sorted({ex.get("topic") or f["title"] for _, f, ex in grp})
        out.append(item)
    return sorted(out, key=lambda x: (x["code"] == "other", -x["count"], x["topic"]))


def practices(vs, synth):
    fm = _fmap(vs)
    pf = {fid: (v, f) for fid, (v, f) in fm.items() if f["kind"] == "practice" and counted(f)}
    used, groups = set(), []
    for c in synth.get("practice_clusters", []):
        ids = [i for i in c["finding_ids"] if i in pf and i not in used]
        used.update(ids)
        if ids:
            groups.append((c["title"], ids))
    for fid, (v, f) in pf.items():
        if fid not in used:
            groups.append((f["title"], [fid]))
    out = []
    for title, ids in groups:
        def worked(i):
            v, f = pf[i]
            return bool(jl(f["extra"], {}).get("worked")) and (v["outcome"] == "application" or v["data"].get("contact_left"))
        ids = sorted(ids, key=lambda i: not worked(i))
        out.append({"title": title, "worked": sum(1 for i in ids if worked(i)), "of": len(ids),
                    "examples": [_ex(pf[i][0], pf[i][1], {"worked": worked(i)}) for i in ids[:4]]})
    return sorted(out, key=lambda x: (-x["worked"], -x["of"]))


def competitors(vs):
    g = {}
    for v in vs:
        for f in v["findings"]:
            if f["kind"] == "competitor" and counted(f):
                ex = jl(f["extra"], {})
                name = (ex.get("competitor") or f["title"] or "Другой оператор").strip()
                e = g.setdefault(checks.norm(name), {"name": name, "mentions": 0, "prices": [], "examples": []})
                e["mentions"] += 1
                if ex.get("competitor_price") and ex["competitor_price"] not in e["prices"]:
                    e["prices"].append(ex["competitor_price"])
                if len(e["examples"]) < 4:
                    e["examples"].append(_ex(v, f))
    return sorted(g.values(), key=lambda x: -x["mentions"])


def top_error(vs):
    c = Counter(f["code"] for v in vs for f in v["findings"] if f["kind"] == "error" and counted(f))
    return ERR_TITLE.get(c.most_common(1)[0][0]) if c else None


def manager_rows(vs, ref=None):
    by = defaultdict(list)
    for v in vs:
        by[v["manager_id"]].append(v)
    out = []
    for mid, lst in by.items():
        t = totals(lst)
        shares = [v["data"]["metrics"]["manager_talk_share"] for v in lst if v["data"].get("metrics")]
        out.append({"id": mid, "name": lst[0]["manager_name"], "visits": t["visits"], "applications": t["applications"],
                    "conversion_pct": t["conversion_pct"], "winnable_conversion_pct": t["winnable_conversion_pct"],
                    "avg_score_pct": t["avg_score_pct"], "talk_share": round(sum(shares) / len(shares)) if shares else None,
                    "top_error": top_error(lst), "lost_seller": t["lost_seller"], "lost_external": t["lost_external"], **kpis.block(lst, ref)})
    return out


def manager_stats(vs):
    """Объективные цифры по менеджерам набора визитов (раздел 15.1): визит принадлежит visits.manager_id."""
    by = defaultdict(list)
    for v in vs:
        by[v["manager_id"]].append(v)
    out = []
    for mid, lst in by.items():
        t = totals(lst)
        sh = {}
        for v in lst:
            if v["shift_id"] not in sh:
                loc = db.q1("SELECT name FROM locations WHERE id=?", (v["location_id"],))
                sh[v["shift_id"]] = {"id": v["shift_id"], "location": loc["name"] if loc else None, "date": v["date"]}
        out.append({"id": mid, "name": lst[0]["manager_name"], "shifts": sorted(sh.values(), key=lambda x: (x["date"], x["id"])),
                    "visits": t["visits"], "applications": t["applications"], "thinking": t["thinking"],
                    "thinking_contact": t["thinking_contact"], "not_fit": t["not_fit"], "conversion_pct": t["conversion_pct"],
                    "lost_seller": t["lost_seller"], "lost_external": t["lost_external"], "lost_unknown": t["lost_unknown"],
                    "checklist_pct": t["avg_score_pct"], "red_errors": kpis.raw(lst)["red"]})
    out.sort(key=lambda x: (-x["visits"], x["name"]))
    return out


def daily_rows(shift_rows):
    by = {}
    for r in shift_rows:
        d = by.setdefault(r["date"], {"date": r["date"], "shifts": 0, "visits": 0, "applications": 0, "thinking": 0, "not_fit": 0})
        d["shifts"] += 1
        for k in ("visits", "applications", "thinking", "not_fit"):
            d[k] += r[k]
    return [by[k] for k in sorted(by)]


def shift_status(shift_id):
    st = [r["status"] for r in db.q("SELECT status FROM recordings WHERE shift_id=?", (shift_id,))]
    for bad in ("error",):
        if bad in st:
            return "error"
    for s in ("uploaded", "transcribing", "splitting", "analyzing", "verifying"):
        if s in st:
            return s
    return "done" if st else "done"


def shift_managers(shift_id):
    return db.q("SELECT DISTINCT m.id, m.name FROM managers m WHERE m.id IN (SELECT manager_id FROM shift_managers WHERE shift_id=? "
                "UNION SELECT manager_id FROM recordings WHERE shift_id=? UNION SELECT manager_id FROM visits WHERE shift_id=?) ORDER BY m.id", (shift_id,) * 3)


def shift_head(s):
    loc = db.q1("SELECT * FROM locations WHERE id=?", (s["location_id"],))
    return {"id": s["id"], "date": s["date"], "location": loc["name"], "district": loc["district"], "is_training": bool(s["is_training"]),
            "managers": shift_managers(s["id"])}


def shift_error(shift_id):
    r = db.q1("SELECT error FROM recordings WHERE shift_id=? AND status='error' AND error IS NOT NULL ORDER BY id DESC LIMIT 1", (shift_id,))
    return r["error"] if r else None


def overview(frm=None, to=None, manager_id=None, q=None, sort="date", order="desc", limit=20, offset=0):
    shifts = db.q("SELECT * FROM shifts")
    allv = load_visits()
    rows = []
    day_set = set()
    for s in shifts:
        h = shift_head(s)
        if manager_id and manager_id not in [m["id"] for m in h["managers"]]:
            continue
        if q and q.strip().lower() not in h["location"].lower():
            continue
        day_set.add(s["date"])
        if frm and s["date"] < frm or to and s["date"] > to:
            continue
        vs = [v for v in allv if v["shift_id"] == s["id"]]
        tt = totals(vs)
        rs = reasons(vs)
        rows.append({"id": s["id"], "date": s["date"], "location": h["location"], "district": h["district"], "managers": h["managers"],
                     "visits": tt["visits"], "applications": tt["applications"], "thinking": tt["thinking"], "not_fit": tt["not_fit"],
                     "conversion_pct": tt["conversion_pct"], "lost_seller": tt["lost_seller"], "lost_external": tt["lost_external"],
                     "lost_unknown": tt["lost_unknown"], "top_reason": rs[0]["title"] if rs else None, "status": shift_status(s["id"]),
                     "recordings": db.q1("SELECT COUNT(*) n FROM recordings WHERE shift_id=?", (s["id"],))["n"], "error": shift_error(s["id"]),
                     "is_training": bool(s["is_training"]), "_v": vs})
    key = {"date": lambda r: (r["date"], r["id"]), "visits": lambda r: r["visits"], "conversion": lambda r: r["conversion_pct"],
           "lost_seller": lambda r: r["lost_seller"]}.get(sort, lambda r: (r["date"], r["id"]))
    rows.sort(key=key, reverse=(order != "asc"))
    sel = [v for r in rows for v in r["_v"]]
    t = totals(sel)
    total = len(rows)
    page = rows[offset:offset + limit] if limit is not None else rows[offset:]
    for r in rows:
        r.pop("_v")
    recent = sorted((r for r in rows if r["visits"]), key=lambda r: (r["date"], r["id"]))[-12:]
    trend = [{k: r[k] for k in ("id", "date", "location", "conversion_pct")} for r in recent]
    refusal_reasons = [{k: r[k] for k in ("reason_code", "title", "count")}
                       for r in reasons([v for v in sel if v["outcome"] != "application"])]
    return {"totals": {"shifts": total, "visits": t["visits"], "applications": t["applications"], "conversion_pct": t["conversion_pct"],
                       "thinking": t["thinking"], "not_fit": t["not_fit"], "thinking_contact": t["thinking_contact"],
                       "lost_seller": t["lost_seller"], "lost_external": t["lost_external"], "lost_unknown": t["lost_unknown"],
                       "audio_sec": sum(v["dur"] for v in sel), "checklist_pct": t["avg_score_pct"]},
            "total_shifts": total, "shifts": page, "trend": trend,
            "days": sorted(day_set), "daily": daily_rows(rows), "managers": manager_stats(sel), "reasons": refusal_reasons, **kpis.block(sel)}


def shift_full(shift_id):
    s = db.q1("SELECT * FROM shifts WHERE id=?", (shift_id,))
    if not s:
        return None
    vs = load_visits("WHERE v.shift_id=?", (shift_id,))
    synth = jl(s["synth"], {})
    qs = questions(vs, synth)
    unanswered = [q for q in qs if q["answered_full"] == 0]
    recs = []
    for r in db.q("SELECT * FROM recordings WHERE shift_id=? ORDER BY id", (shift_id,)):
        m = db.q1("SELECT id,name FROM managers WHERE id=?", (r["manager_id"],))
        recs.append({"id": r["id"], "manager": m, "source": r["source"], "kind": r["kind"], "status": r["status"], "progress": r["progress"] or "",
                     "error": r["error"], "duration_sec": r["duration_sec"], "visits": sum(1 for v in vs if v["recording_id"] == r["id"]),
                     "created_at": r["created_at"], "media_url": f"/media/{r['id']}" if r["media_path"] else None})
    return {"shift": shift_head(s), "recordings": recs, "status": shift_status(shift_id), "totals": totals(vs), **kpis.block(vs, load_visits()), "visits": [visit_item(v) for v in vs],
            "reasons": reasons(vs), "broken_moments": broken(vs), "patterns": patterns(vs), "observations": observations(vs, synth), "questions": qs, "unanswered": unanswered,
            "practices": practices(vs, synth), "competitors": competitors(vs), "managers": manager_rows(vs), "manager_stats": manager_stats(vs),
            "memos": [{"id": m["id"], "created_at": m["created_at"], "text": m["text"], "finding_ids": jl(m["finding_ids"], [])}
                      for m in db.q("SELECT * FROM memos WHERE shift_id=? ORDER BY id DESC", (shift_id,))]}


def visit_full(vid):
    vs = load_visits("WHERE v.id=?", (vid,))
    if not vs:
        return None
    v = vs[0]
    d = v["data"]
    s = db.q1("SELECT * FROM shifts WHERE id=?", (v["shift_id"],))
    rec = db.q1("SELECT * FROM recordings WHERE id=?", (v["recording_id"],))
    sh = shift_head(s)
    refusal = None
    if v["ref"]:
        refusal = {k: v["ref"].get(k) for k in ("reason_code", "reason_title", "cause", "explanation", "finding_id", "by_manager")}
        refusal["review"] = v["ref_finding"]["review"] if v.get("ref_finding") else None
    segs = db.q("SELECT idx,start_sec,end_sec,role,text,low_confidence FROM segments WHERE recording_id=? AND idx BETWEEN ? AND ? ORDER BY idx",
                (v["recording_id"], v["start_idx"], v["end_idx"]))
    for x in segs:
        x["low_confidence"] = bool(x["low_confidence"])
    return {"id": v["id"], "no": v["no"], "shift": {"id": s["id"], "date": s["date"], "location": sh["location"]},
            "manager": {"id": v["manager_id"], "name": v["manager_name"]}, "recording_id": rec["id"],
            "media_url": f"/media/{rec['id']}" if rec["media_path"] else None, "start_sec": v["start_sec"], "end_sec": v["end_sec"],
            "start_idx": v["start_idx"], "end_idx": v["end_idx"], "outcome": v["outcome"], "contact_left": d.get("contact_left", False),
            "client_name": d.get("client_name"), "client_short": d.get("client_short"), "insufficient_data": d.get("insufficient_data", False), "summary": d["summary"], "refusal": refusal, "checklist": d["checklist"],
            "score_pct": d.get("score_pct"), "regulation_version": d.get("regulation_version"), "catalog_version": d.get("catalog_version"), "metrics": d["metrics"], "stages": d["stages"], "price_before_needs": d["price_before_needs"],
            "price_check": d["price_check"], "findings": [_finding_out(f) for f in v["findings"] if f["kind"] != "price_claim" or True],
            "segments": segs, "is_training": bool(s["is_training"]), "verifier_comment": d.get("verifier_comment")}


def manager_full(mid, frm=None, to=None):
    m = db.q1("SELECT * FROM managers WHERE id=?", (mid,))
    if not m:
        return None
    vs = [v for v in load_visits("WHERE v.manager_id=?", (mid,)) if (not frm or v["date"] >= frm) and (not to or v["date"] <= to)]
    avg = []
    for code, title in CHECK_TITLE.items():
        sc = [c["score"] for v in vs for c in v["data"].get("checklist", []) if c["code"] == code and c["score"] is not None]
        avg.append({"code": code, "title": title, "avg_score": round(sum(sc) / len(sc), 1) if sc else None})
    errs = defaultdict(list)
    for v in vs:
        for f in v["findings"]:
            if f["kind"] == "error" and counted(f):
                errs[f["code"]].append(_ex(v, f))
    top = sorted(({"code": c, "title": ERR_TITLE.get(c, c), "count": len(e), "examples": e[:4]} for c, e in errs.items()), key=lambda x: -x["count"])
    prs = [{"finding_id": f["id"], "visit_id": v["id"], "title": f["title"], "quote": f["quote"], "start_sec": f["start_sec"],
            "worked": bool(jl(f["extra"], {}).get("worked"))} for v in vs for f in v["findings"] if f["kind"] == "practice" and counted(f)]
    items = []
    for v in vs:
        it = visit_item(v)
        it["shift_id"] = v["shift_id"]
        it["date"] = v["date"]
        items.append(it)
    by_shift = defaultdict(list)
    for v in vs:
        by_shift[v["shift_id"]].append(v)
    shs = []
    for sid, lst in by_shift.items():
        sh = db.q1("SELECT * FROM shifts WHERE id=?", (sid,))
        h = shift_head(sh)
        t = totals(lst)
        shs.append({"id": sid, "date": sh["date"], "location": h["location"], "district": h["district"], "visits": t["visits"],
                    "applications": t["applications"], "conversion_pct": t["conversion_pct"], "winnable_conversion_pct": t["winnable_conversion_pct"],
                    "avg_score_pct": t["avg_score_pct"], "lost_seller": t["lost_seller"], "lost_external": t["lost_external"]})
    shs.sort(key=lambda x: (x["date"], x["id"]), reverse=True)
    return {"manager": {"id": m["id"], "name": m["name"]}, "shifts": shs, "totals": totals(vs), **kpis.block(vs, load_visits()), "checklist_avg": avg, "top_errors": top,
            "practices": prs, "visits": items}


def managers_table():
    allv = load_visits()
    rows = {r["id"]: r for r in manager_rows(allv, allv)}
    out = []
    for m in db.q("SELECT * FROM managers ORDER BY id"):
        r = rows.get(m["id"]) or {"id": m["id"], "name": m["name"], "visits": 0, "applications": 0, "conversion_pct": 0,
                                   "winnable_conversion_pct": 0, "avg_score_pct": None, "talk_share": None, "top_error": None,
                                   "lost_seller": 0, "lost_external": 0, **kpis.block([], allv)}
        out.append(r)
    return out
