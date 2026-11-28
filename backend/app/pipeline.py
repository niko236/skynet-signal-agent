"""Конвейер: расшифровка → роли → нарезка → аналитик → проверяющий → проверки кодом → сводка смены."""
import json, threading, queue, traceback, datetime
from concurrent.futures import ThreadPoolExecutor
from . import config, db, llm, stt, checks, prompts, scoring
from .db import jd, jl

REG = config.REGULATION
ERR_SEV = {e["code"]: e["severity"] for e in REG["errors"]}
ERR_TITLE = {e["code"]: e["title"] for e in REG["errors"]}
REASON_TITLE = {r["code"]: r["title"] for r in REG["refusal_reasons"]}
CHECK_TITLE = {c["code"]: c for c in REG["checklist"]}
STAGE_TITLE = {s["code"]: s["title"] for s in REG["stages"]}
CATALOG_URLS = {t["source_url"] for t in config.CATALOG["tariffs"]} | {c["source_url"] for c in config.CATALOG["connection"]} | \
               {e["source_url"] for e in config.CATALOG["equipment"]} | {f["source_url"] for f in config.CATALOG["facts"] if f.get("source_url")} | \
               {checks.URL_TARIFF, checks.URL_PRO, checks.URL_EQ, checks.URL_ONU, checks.URL_HOME}

def refresh_reference():
    """Подхватить новую версию регламента и прайса (после PUT /api/regulation и /api/catalog)."""
    global REG, ERR_SEV, ERR_TITLE, REASON_TITLE, CHECK_TITLE, STAGE_TITLE, CATALOG_URLS
    REG = config.REGULATION
    ERR_SEV = {e["code"]: e["severity"] for e in REG["errors"]}
    ERR_TITLE = {e["code"]: e["title"] for e in REG["errors"]}
    REASON_TITLE = {r["code"]: r["title"] for r in REG["refusal_reasons"]}
    CHECK_TITLE = {c["code"]: c for c in REG["checklist"]}
    STAGE_TITLE = {s["code"]: s["title"] for s in REG["stages"]}
    CATALOG_URLS = ({t["source_url"] for t in config.CATALOG["tariffs"] if t.get("source_url")} | {c["source_url"] for c in config.CATALOG["connection"] if c.get("source_url")} |
                    {e["source_url"] for e in config.CATALOG["equipment"] if e.get("source_url")} | {f["source_url"] for f in config.CATALOG.get("facts", []) if f.get("source_url")} |
                    {checks.URL_TARIFF, checks.URL_PRO, checks.URL_EQ, checks.URL_ONU, checks.URL_HOME})


Q = queue.Queue()
POOL = 8


def now():
    return datetime.datetime.now().isoformat(timespec="seconds")


def set_status(rid, status, error=None, progress=""):
    db.ex("UPDATE recordings SET status=?, error=?, progress=? WHERE id=?", (status, error, progress, rid))


def enqueue(rid):
    Q.put(rid)


def worker():
    while True:
        rid = Q.get()
        try:
            process_recording(rid)
        except Exception as e:  # статус «ошибка» с понятным текстом
            traceback.print_exc()
            msg = str(e) if isinstance(e, (llm.LLMError, stt.STTError, ValueError)) else "Не удалось обработать запись: внутренняя ошибка"
            set_status(rid, "error", msg[:500])
            try:
                from . import notify
                notify.recording_failed(rid, msg[:300])
            except Exception:
                pass
        finally:
            Q.task_done()


def start_worker():
    threading.Thread(target=worker, daemon=True, name="pipeline").start()
    for r in db.q("SELECT id FROM recordings WHERE status NOT IN ('done','error')"):
        enqueue(r["id"])

# ---------------------------------------------------------------- шаги

def load_segments(rid):
    return db.q("SELECT idx,start_sec,end_sec,role,text,low_confidence FROM segments WHERE recording_id=? ORDER BY idx", (rid,))


def save_segments(rid, segs):
    with db.tx() as c:
        c.execute("DELETE FROM segments WHERE recording_id=?", (rid,))
        c.executemany("INSERT INTO segments VALUES(?,?,?,?,?,?,?)",
                      [(rid, s["idx"], s["start_sec"], s["end_sec"], s["role"], s["text"], int(bool(s.get("low_confidence")))) for s in segs])


def do_transcribe(rec):
    rid = rec["id"]
    set_status(rid, "transcribing")
    path_ = stt.prepare(__import__("pathlib").Path(rec["orig_path"]))
    max_min = float(config.env("MAX_AUDIO_MINUTES", "30"))
    dur_ = stt.duration(path_) or 0
    db.ex("UPDATE recordings SET media_path=?, duration_sec=? WHERE id=?", (str(path_), dur_ or None, rid))
    if dur_ > max_min * 60:
        raise RuntimeError(f"Запись длиннее {max_min:.0f} минут ({dur_ / 60:.0f} мин). Разделите её на части: расшифровка платная.")
    raw = stt.transcribe(path_)
    if not raw:
        raise ValueError("В записи не удалось расслышать речь")
    speakers = {r["speaker"] for r in raw if r.get("speaker")}
    segs = []
    for i, r in enumerate(raw):
        segs.append({"idx": i, "start_sec": round(r["start"], 1), "end_sec": round(r["end"], 1), "role": "unknown", "text": r["text"],
                     "low_confidence": r["conf"] is not None and r["conf"] < 0.6, "_spk": r.get("speaker")})
    assign_roles(segs, hint=len(speakers) > 1)
    for s in segs:
        s.pop("_spk", None)
    save_segments(rid, segs)
    return segs


def assign_roles(segs, hint=False):
    todo = [s for s in segs if s["role"] == "unknown"]
    if not todo:
        return
    for a in range(0, len(segs), 400):
        chunk = segs[a:a + 400]
        lines = []
        for s in chunk:
            spk = f" (говорящий {s['_spk']})" if hint and s.get("_spk") else ""
            lines.append(f"[{s['idx']}]{spk} {s['text']}")
        d = llm.chat_json(prompts.ROLES_SYSTEM, "\n".join(lines), prompts.ROLES_SCHEMA, purpose="roles", max_tokens=8000)
        m = {r["idx"]: r["role"] for r in d["roles"]}
        for s in chunk:
            if s["role"] == "unknown" and s["idx"] in m:
                s["role"] = m[s["idx"]]


def do_split(rec, segs):
    rid = rec["id"]
    set_status(rid, "splitting")
    lo, hi = segs[0]["idx"], segs[-1]["idx"]
    user = "Расшифровка смены:\n" + prompts.fmt_segments(segs)
    try:
        d = llm.chat_json(prompts.SPLIT_SYSTEM, user, prompts.SPLIT_SCHEMA, purpose="split", max_tokens=6000,
                          validator=lambda o: checks.check_split(o, lo, hi), soft=True)
        visits, service = sorted(d["visits"], key=lambda x: x["start_idx"]), d.get("service") or []
    except llm.LLMError:
        # последняя страховка: берём что вернула модель и чиним границы кодом
        raise
    return visits, service


def seg_slice(segs, a, b):
    return [s for s in segs if a <= s["idx"] <= b]


def analyze_visit(vsegs, prior=None):
    user = ("Расшифровка визита (номер реплики в квадратных скобках, потом время и говорящий):\n" + prompts.fmt_segments(vsegs) +
            "\n\nВерни JSON разбора визита.")
    return llm.chat_json(prompts.analyst_system(), user, prompts.ANALYST_SCHEMA, model=config.LLM_MODEL(), purpose="analyst", max_tokens=9000)


def verify_visit(vsegs, analysis):
    items = []
    for f in analysis.get("findings", []):
        items.append(dict(f))
    if analysis.get("refusal"):
        items.append({"ref": "refusal", "kind": "refusal", **analysis["refusal"]})
    payload = {"outcome": analysis.get("outcome"), "refusal": analysis.get("refusal"), "findings": items}
    user = ("Расшифровка визита:\n" + prompts.fmt_segments(vsegs) + "\n\nРазбор аналитика:\n" + jd(payload) +
            "\n\nПроверь каждую находку и верни JSON.")
    d = llm.chat_json(prompts.verify_system(), user, prompts.VERIFY_SCHEMA, model=config.LLM_VERIFY_MODEL(), purpose="verifier", max_tokens=6000)
    fs = [{"ref": r, "status": "ok"} for r in d.get("ok", [])]
    fs += [{"ref": c["ref"], "status": "corrected", "reason": c.get("reason"), "corrected": c.get("fix_fields")} for c in d.get("corrected", [])]
    fs += [{"ref": c["ref"], "status": "rejected", "reason": c.get("reason")} for c in d.get("rejected", [])]
    return {"findings": fs, "visit": d.get("visit")}

# ---------------------------------------------------------------- сборка визита кодом

def clean_name(name, vsegs):
    """Имя клиента принимается, только если оно дословно есть в тексте визита."""
    name = " ".join(str(name or "").split())
    if not name or name.lower() in ("null", "нет", "неизвестно") or len(name) > 40:
        return None
    text = checks.norm(" ".join(s["text"] for s in vsegs))
    return name if all(w in text for w in checks.norm(name).split()) else None


def clean_short(t):
    t = " ".join(str(t or "").split()).strip(" .")
    return t[:60] or None


def empty_checklist(comment="Недостаточно данных"):
    return [{"code": c["code"], "title": c["title"], "mandatory": c["mandatory"], "score": None,
             "elements": [{"text": t, "done": False, "segment_idx": None} for t in c["elements"]], "comment": comment, "evidence": []}
            for c in REG["checklist"]]


def finalize_visit(vsegs, analysis, verification, segs_all):
    """Применяет проверяющего, проверяет цитаты и цены кодом. Возвращает (visit_data, findings[list of dict])."""
    by_idx = {s["idx"]: s for s in segs_all}
    lo, hi = vsegs[0]["idx"], vsegs[-1]["idx"]
    vdict = {s["idx"]: s for s in vsegs}
    ver = {f["ref"]: f for f in (verification or {}).get("findings", [])}
    vv = (verification or {}).get("visit") or {}

    def inside(i):
        return i is not None and lo <= i <= hi

    outcome = vv.get("outcome") or analysis["outcome"]
    refusal = analysis.get("refusal") if outcome != "application" else None
    if outcome != "application" and refusal is None:
        refusal = {"reason_code": "other", "cause": "unknown", "explanation": "Причина отказа из разговора не ясна", "segment_idx": None, "quote": None}
    if refusal:
        refusal = dict(refusal)
        if vv.get("reason_code"):
            refusal["reason_code"] = vv["reason_code"]
        if vv.get("cause"):
            refusal["cause"] = vv["cause"]

    findings = []

    def build(f, ref, kind=None):
        kind = kind or f["kind"]
        v = ver.get(ref)
        verdict, reason = "ai_ok", (v or {}).get("reason")
        f = dict(f)
        for k in ("detail", "fix", "source_url", "code"):
            f.setdefault(k, None)
        if v and v["status"] == "rejected":
            verdict = "ai_rejected"
        elif v and v["status"] == "corrected" and v.get("corrected"):
            for k, val in v["corrected"].items():
                if k in ("title", "detail", "fix", "code", "segment_idx", "quote", "answered", "topic") and val not in (None, ""):
                    f[k] = val
            verdict = "ai_corrected"
        # проверка цитаты кодом
        found = checks.locate_quote(f.get("quote", ""), f.get("segment_idx"), by_idx) if f.get("quote") else None
        if found is None or not inside(found):
            verdict = "ai_rejected"
            reason = "Цитата не найдена дословно в указанной реплике"
            found = f.get("segment_idx")
        f["segment_idx"] = found
        seg = by_idx.get(found)
        f["start_sec"] = seg["start_sec"] if seg else None
        if kind == "question":
            from . import topics
            f["topic_code"] = f.get("topic_code") if topics.valid(f.get("topic_code")) else topics.classify_text(f.get("topic") or f.get("title"))
        f["kind"], f["verdict"], f["verdict_reason"], f["ref"] = kind, verdict, reason, ref
        return f

    for n, f in enumerate(analysis.get("findings", [])):
        ref = f.get("ref") or f"f{n + 1}"
        unknown_err = f["kind"] == "error" and f.get("code") not in ERR_SEV
        if unknown_err:
            f["code"] = "other"             # раздел 15.5: неизвестный код — «другая ошибка», суть остаётся в title
        b = build(f, ref)
        if b["kind"] == "error":
            b["severity"] = ERR_SEV.get(b["code"], "yellow")
            b["title"] = b.get("title") or ERR_TITLE.get(b["code"]) or "Другая ошибка (нет в списке)"
        else:
            b["severity"] = None
        if b.get("source_url") not in CATALOG_URLS:
            b["source_url"] = None
        findings.append(b)

    refusal_f = None
    if refusal:
        rq = refusal.get("quote")
        rf = {"kind": "refusal", "code": refusal["reason_code"], "segment_idx": refusal.get("segment_idx"), "quote": rq or "",
              "title": REASON_TITLE[refusal["reason_code"]], "detail": refusal["explanation"], "fix": None, "source_url": None}
        refusal_f = build(rf, "refusal", "refusal")
        refusal_f["severity"] = None
        findings.append(refusal_f)
        if refusal_f["verdict"] == "ai_rejected":
            refusal["cause"] = "unknown"
            refusal["explanation"] = "Причину отказа подтвердить цитатой не удалось. " + refusal["explanation"]

    # цены: сверка кодом
    pcs = []
    for f in list(findings):
        if f["kind"] != "price_claim" or f["verdict"] == "ai_rejected":
            continue
        pc = checks.price_check(f.get("price_item") or "other", f.get("price_said"), f.get("price_tariff"), f.get("price_days"))
        pc.update({"_ref": f["ref"], "segment_idx": f["segment_idx"], "start_sec": f["start_sec"], "quote": f["quote"]})
        pcs.append(pc)
        f["title"] = f"Названа сумма: {pc['item']} — {f.get('price_said'):,.0f} ₽".replace(",", " ") if f.get("price_said") else f["title"]
        f["source_url"] = pc["source_url"]
        if pc["status"] == "mismatch":
            f["detail"] = f.get("detail") or f"Менеджер назвал {pc['item'].lower()} иначе, чем в прайсе"
            f["fix"] = f.get("fix") or f"По прайсу — {checks._money(pc['catalog_value'])}. {pc['note']}"
            if not any(x["kind"] == "error" and x["code"] in ("wrong_price", "false_promise") and x["segment_idx"] == f["segment_idx"] and x["verdict"] != "ai_rejected" for x in findings):
                findings.append({"kind": "error", "code": "wrong_price", "severity": "red", "segment_idx": f["segment_idx"], "start_sec": f["start_sec"],
                                 "quote": f["quote"], "title": ERR_TITLE["wrong_price"],
                                 "detail": f"Менеджер назвал {pc['item'].lower()} {checks._money(pc['said'])}, по прайсу — {checks._money(pc['catalog_value'])}.",
                                 "fix": f"Назвать верную сумму: {checks._money(pc['catalog_value'])}. {pc['note']}", "source_url": pc["source_url"],
                                 "verdict": "ai_ok", "verdict_reason": "Найдено сверкой с прайсом", "ref": "auto_" + f["ref"], "auto": True})

    # показатели
    open_set = {q["segment_idx"] for q in analysis.get("manager_questions", []) if q.get("open") and inside(q["segment_idx"])}
    m = checks.metrics(vsegs, open_set)
    # цена раньше потребностей: считаем кодом, если хватает данных
    live = [f for f in findings if f["verdict"] != "ai_rejected"]
    price_idx = min([f["segment_idx"] for f in live if f["kind"] == "price_claim" and f.get("price_item") in ("first_payment", "subscription", "monthly") and f["segment_idx"] is not None], default=None)
    needs = next((c for c in analysis["checklist"] if c["code"] == "needs"), None)
    need_idx = min([d["s"] for d in (needs or {}).get("done", []) if inside(d.get("s"))] + [e["segment_idx"] for e in (needs or {}).get("elements", []) if e.get("done") and inside(e.get("segment_idx"))], default=None)
    if price_idx is not None:
        pbn = need_idx is None or price_idx < need_idx
    else:
        pbn = bool(analysis.get("price_before_needs"))
    if any(f["kind"] == "error" and f["code"] == "price_before_needs" for f in live):
        pbn = True
    insufficient = bool(analysis.get("insufficient_data"))

    # чек-лист
    cl_in = {c["code"]: c for c in analysis["checklist"]}
    checklist = []
    for c in REG["checklist"]:
        a = cl_in.get(c["code"])
        if not a or insufficient:
            checklist.append(empty_checklist("Недостаточно данных" if insufficient else "Пункт не оценён")[[x["code"] for x in REG["checklist"]].index(c["code"])])
            continue
        ev = []
        for e in a.get("evidence", []):
            i = checks.locate_quote(e["quote"], e["segment_idx"], by_idx)
            if i is not None and inside(i):
                ev.append({"segment_idx": i, "start_sec": by_idx[i]["start_sec"], "quote": e["quote"]})
        if a.get("done") is not None or not a.get("elements"):
            dm = {d["i"]: d.get("s") for d in a.get("done", [])}
            els = [{"text": t, "done": i in dm, "segment_idx": dm.get(i) if inside(dm.get(i)) else None} for i, t in enumerate(c["elements"])]
        else:
            els = [{"text": e["text"], "done": bool(e["done"]), "segment_idx": e.get("segment_idx") if inside(e.get("segment_idx")) else None}
                   for e in a.get("elements", [])]
        checklist.append({"code": c["code"], "title": c["title"], "mandatory": c["mandatory"], "score": a["score"], "score_model": a["score"],
                          "elements": els, "comment": a.get("comment") or "", "evidence": ev})
    score_pct = scoring.apply_formula(checklist)      # балл пункта — формулой по элементам; балл модели остаётся в score_model

    stages = []
    for s in analysis.get("stages", []):
        if inside(s["start_idx"]):
            stages.append({"code": s["code"], "title": STAGE_TITLE[s["code"]], "start_idx": s["start_idx"], "start_sec": by_idx[s["start_idx"]]["start_sec"]})
    stages.sort(key=lambda x: x["start_idx"])

    sm = analysis["summary"]
    data = {"client_name": clean_name(analysis.get("client_name"), vsegs), "client_short": clean_short(analysis.get("client_short")), "contact_left": bool(analysis.get("contact_left")), "insufficient_data": insufficient,
            "summary": {"headline": sm["headline"], "agreed": sm["agreed"], "next_step": sm.get("next_step"),
                        "client_profile": sm.get("client_profile") or "", "seasonal": bool(sm.get("seasonal"))},
            "refusal": ({"reason_code": refusal["reason_code"], "reason_title": REASON_TITLE[refusal["reason_code"]], "cause": refusal["cause"], "cause_model": refusal["cause"],
                         "explanation": refusal["explanation"], "finding_id": None} if refusal else None),
            "checklist": checklist, "score_pct": score_pct, "metrics": m, "stages": stages, "price_before_needs": pbn,
            "price_check": pcs, "verifier_comment": vv.get("comment")}
    return outcome, data, findings


def _stamp_versions(data):
    from . import versions
    data["regulation_version"] = versions.active_id("regulation")
    data["catalog_version"] = versions.active_id("catalog")


def insert_visit(rec, no, a, b, outcome, data, findings, segs_all):
    _stamp_versions(data)
    seg_a, seg_b = segs_all[a], segs_all[b]
    vid = db.ex("INSERT INTO visits(shift_id,recording_id,manager_id,no,start_idx,end_idx,start_sec,end_sec,outcome,data) VALUES(?,?,?,?,?,?,?,?,?,?)",
                (rec["shift_id"], rec["id"], rec["manager_id"], no, seg_a["idx"], seg_b["idx"], seg_a["start_sec"], seg_b["end_sec"], outcome, "{}"))
    ids = {}
    with db.tx() as c:
        for f in findings:
            extra = {k: f.get(k) for k in ("answered", "topic", "topic_code", "worked", "price_item", "price_said", "price_tariff", "price_days", "competitor", "competitor_price", "auto") if f.get(k) is not None}
            cur = c.execute("INSERT INTO findings(visit_id,kind,code,severity,segment_idx,start_sec,quote,title,detail,fix,source_url,verdict,review,extra,verdict_reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                            (vid, f["kind"], f.get("code"), f.get("severity"), f.get("segment_idx"), f.get("start_sec"), f.get("quote"),
                             f.get("title"), f.get("detail"), f.get("fix"), f.get("source_url"), f["verdict"], "pending", jd(extra), f.get("verdict_reason")))
            ids[f["ref"]] = cur.lastrowid
    if data.get("refusal"):
        data["refusal"]["finding_id"] = ids.get("refusal")
    for pc in data["price_check"]:
        pc["finding_id"] = ids.get(pc.pop("_ref", None))
    db.ex("UPDATE visits SET data=? WHERE id=?", (jd(data), vid))
    return vid

# ---------------------------------------------------------------- сводка смены (вызов модели)

def synth_shift(shift_id):
    from . import summary
    vs = db.q("SELECT id,no,outcome,manager_id FROM visits WHERE shift_id=? ORDER BY no", (shift_id,))
    if not vs:
        return
    cards, fcount = [], 0
    for v in vs:
        d = jl(db.q1("SELECT data FROM visits WHERE id=?", (v["id"],))["data"], {})
        fs = db.q("SELECT id,kind,code,title,quote,extra FROM findings WHERE visit_id=? AND verdict!='ai_rejected'", (v["id"],))
        card = {"visit_id": v["id"], "no": v["no"], "outcome": v["outcome"], "headline": d["summary"]["headline"],
                "reason": (d.get("refusal") or {}).get("reason_title"), "cause": (d.get("refusal") or {}).get("cause"),
                "findings": [{"id": f["id"], "kind": f["kind"], "code": f["code"], "title": f["title"], "quote": (f["quote"] or "")[:140],
                              "topic": jl(f["extra"], {}).get("topic")} for f in fs if f["kind"] in ("error", "question", "practice", "objection", "competitor")]}
        cards.append(card)
    user = f"Смена: {len(vs)} визитов.\nКарточки визитов:\n" + jd(cards) + "\n\nВерни JSON."
    try:
        d = llm.chat_json(prompts.synth_system(), user, prompts.SYNTH_SCHEMA, model=config.LLM_MODEL(), purpose="synth", max_tokens=8000)
        db.ex("UPDATE shifts SET synth=?, synth_error=NULL WHERE id=?", (jd(d), shift_id))
    except llm.LLMError as e:
        db.ex("UPDATE shifts SET synth_error=? WHERE id=?", (str(e)[:300], shift_id))

# ---------------------------------------------------------------- главный проход

def process_recording(rid):
    rec = db.q1("SELECT * FROM recordings WHERE id=?", (rid,))
    if not rec:
        return
    set_status(rid, "uploaded")
    # чистим результаты прошлого прогона
    old = [v["id"] for v in db.q("SELECT id FROM visits WHERE recording_id=?", (rid,))]
    with db.tx() as c:
        for vid in old:
            c.execute("DELETE FROM findings WHERE visit_id=?", (vid,))
        c.execute("DELETE FROM visits WHERE recording_id=?", (rid,))
    segs = load_segments(rid)
    if rec["kind"] == "audio" and not segs:
        segs = do_transcribe(rec)
    else:
        if any(s["role"] == "unknown" for s in segs):
            set_status(rid, "transcribing")
            for s in segs:
                s["_spk"] = None
            assign_roles(segs)
            save_segments(rid, segs)
    if not segs:
        raise ValueError("В записи нет ни одной реплики")
    visits, service = do_split(rec, segs)
    visits, service = checks.repair_split({"visits": visits}, segs[0]["idx"], segs[-1]["idx"])[0], None
    db.ex("UPDATE recordings SET split=? WHERE id=?", (jd(visits), rid))
    by_idx = {s["idx"]: s for s in segs}
    contexts = [(seg_slice(segs, v["start_idx"], v["end_idx"]), v) for v in visits]

    set_status(rid, "analyzing", progress=f"0 из {len(contexts)}")
    done = [0]
    lock = threading.Lock()

    def run_a(ctx):
        vsegs, v = ctx
        talk = [s for s in vsegs if s["role"] in ("manager", "visitor")]
        if len(vsegs) < 3 or not any(s["role"] == "visitor" for s in talk) or not any(s["role"] == "manager" for s in talk):
            return None
        try:
            return analyze_visit(vsegs)
        except llm.LLMError:
            return "fail"
        finally:
            with lock:
                done[0] += 1
                set_status(rid, "analyzing", progress=f"{done[0]} из {len(contexts)}")

    with ThreadPoolExecutor(POOL) as ex:
        analyses = list(ex.map(run_a, contexts))

    set_status(rid, "verifying", progress=f"0 из {len(contexts)}")
    done[0] = 0

    def run_v(item):
        ctx, a = item
        if not isinstance(a, dict):
            return None
        try:
            return verify_visit(ctx[0], a)
        except llm.LLMError:
            return None   # проверяющий не ответил: находки останутся с проверкой кодом, пометка в комментарии
        finally:
            with lock:
                done[0] += 1
                set_status(rid, "verifying", progress=f"{done[0]} из {len(contexts)}")

    with ThreadPoolExecutor(POOL) as ex:
        verifs = list(ex.map(run_v, zip(contexts, analyses)))

    shift = db.q1("SELECT * FROM shifts WHERE id=?", (rec["shift_id"],))
    base_no = db.q1("SELECT COALESCE(MAX(no),0) n FROM visits WHERE shift_id=?", (rec["shift_id"],))["n"]
    for n, ((vsegs, v), a, ver) in enumerate(zip(contexts, analyses, verifs), start=1):
        if isinstance(a, dict):
            outcome, data, findings = finalize_visit(vsegs, a, ver, segs)
            if ver is None:
                data["verifier_comment"] = "Проверяющий агент не ответил: находки проверены только кодом"
        else:
            reason = "Слишком короткий разговор или нет второго собеседника" if a is None else "Не удалось получить разбор от модели"
            outcome = "thinking"
            data = {"contact_left": False, "insufficient_data": True,
                    "summary": {"headline": "Недостаточно данных для вывода", "agreed": reason, "next_step": None, "client_profile": "", "seasonal": False},
                    "refusal": None, "checklist": empty_checklist(), "score_pct": None, "client_name": None, "client_short": None, "metrics": checks.metrics(vsegs), "stages": [],
                    "price_before_needs": False, "price_check": [], "verifier_comment": None}
            findings = []
        insert_visit(rec, base_no + n, v["start_idx"], v["end_idx"], outcome, data, findings, by_idx)
    synth_shift(rec["shift_id"])
    set_status(rid, "done", progress=f"{len(contexts)} из {len(contexts)}")
    try:
        from . import signals, notify
        signals.safe_refresh()          # группы вопросов и конкурентов по всем выездам (один вызов модели при новых находках)
        notify.shift_ready(rec["shift_id"])
    except Exception:
        traceback.print_exc()


def reanalyze_visit(vid):
    """Перепрогон одного визита (аналитик, проверяющий, проверки кодом); id визита сохраняется, находки заменяются."""
    v = db.q1("SELECT * FROM visits WHERE id=?", (vid,))
    rec = db.q1("SELECT * FROM recordings WHERE id=?", (v["recording_id"],))
    segs = load_segments(rec["id"])
    vsegs = seg_slice(segs, v["start_idx"], v["end_idx"])
    a = analyze_visit(vsegs)
    ver = None
    try:
        ver = verify_visit(vsegs, a)
    except llm.LLMError:
        pass
    outcome, data, findings = finalize_visit(vsegs, a, ver, segs)
    _stamp_versions(data)
    if ver is None:
        data["verifier_comment"] = "Проверяющий агент не ответил: находки проверены только кодом"
    with db.tx() as c:
        c.execute("DELETE FROM findings WHERE visit_id=?", (vid,))
        c.execute("DELETE FROM visits WHERE id=?", (vid,))
    by_idx = {s["idx"]: s for s in segs}
    # вставляем под тем же номером и id
    db.ex("INSERT INTO visits(id,shift_id,recording_id,manager_id,no,start_idx,end_idx,start_sec,end_sec,outcome,data) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
          (vid, v["shift_id"], v["recording_id"], v["manager_id"], v["no"], v["start_idx"], v["end_idx"], v["start_sec"], v["end_sec"], outcome, "{}"))
    with db.tx() as c:
        ids = {}
        for f in findings:
            extra = {k: f.get(k) for k in ("answered", "topic", "topic_code", "worked", "price_item", "price_said", "price_tariff", "price_days", "competitor", "competitor_price", "auto") if f.get(k) is not None}
            cur = c.execute("INSERT INTO findings(visit_id,kind,code,severity,segment_idx,start_sec,quote,title,detail,fix,source_url,verdict,review,extra,verdict_reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                            (vid, f["kind"], f.get("code"), f.get("severity"), f.get("segment_idx"), f.get("start_sec"), f.get("quote"), f.get("title"), f.get("detail"),
                             f.get("fix"), f.get("source_url"), f["verdict"], "pending", jd(extra), f.get("verdict_reason")))
            ids[f["ref"]] = cur.lastrowid
    if data.get("refusal"):
        data["refusal"]["finding_id"] = ids.get("refusal")
    for pc in data["price_check"]:
        pc["finding_id"] = ids.get(pc.pop("_ref", None))
    db.ex("UPDATE visits SET data=? WHERE id=?", (jd(data), vid))
    return outcome


def backfill_clients(recording_id):
    """Имя и портрет клиента для уже разобранных визитов записи: один вызов на запись, аналитик не перепрогоняется."""
    segs = load_segments(recording_id)
    vs = db.q("SELECT id,no,start_idx,end_idx,data FROM visits WHERE recording_id=? ORDER BY no", (recording_id,))
    if not vs:
        return 0
    parts = []
    for v in vs:
        parts.append(f"=== Визит {v['id']} ===\n" + prompts.fmt_segments(seg_slice(segs, v["start_idx"], v["end_idx"])))
    d = llm.chat_json(prompts.CLIENTS_SYSTEM, "\n\n".join(parts), prompts.CLIENTS_SCHEMA, model=config.LLM_MODEL(), purpose="clients", max_tokens=4000)
    by = {x["visit_id"]: x for x in d["visits"]}
    n = 0
    for v in vs:
        x = by.get(v["id"])
        if not x:
            continue
        data = jl(v["data"], {})
        vsegs = seg_slice(segs, v["start_idx"], v["end_idx"])
        data["client_name"] = clean_name(x.get("client_name"), vsegs)
        data["client_short"] = clean_short(x.get("client_short"))
        db.ex("UPDATE visits SET data=? WHERE id=?", (jd(data), v["id"]))
        n += 1
    return n
