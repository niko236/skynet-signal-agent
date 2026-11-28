import mimetypes, subprocess, datetime, json
from pathlib import Path
from fastapi import FastAPI, Request, UploadFile, File, Form
from fastapi.responses import JSONResponse, FileResponse, StreamingResponse, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from starlette.exceptions import HTTPException as HTTPEx
from . import config, db, pipeline, summary, ingest, llm, stt, prompts
from .db import jl, jd

app = FastAPI(title="SkyNet Signal", docs_url=None, redoc_url=None, openapi_url=None,
              description="API кабинета руководителя мобильных офисов. Договор — docs/CONTRACT.md.")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


# Приложение может жить под адресом вида https://домен/skynet/: тогда BASE_PATH=/skynet.
# Запросы принимаются и с этим началом пути, и без него.
BASE_PATH = config.base_path()


@app.middleware("http")
async def _base_path(request, call_next):
    path = request.scope["path"]
    if BASE_PATH:
        if path == BASE_PATH or path.startswith(BASE_PATH + "/"):
            new = path[len(BASE_PATH):] or "/"
            request.scope["path"] = new
            request.scope["raw_path"] = new.encode()
        elif path == "/":
            from starlette.responses import RedirectResponse
            return RedirectResponse(BASE_PATH + "/", status_code=307)
    return await call_next(request)


from .routes2 import ApiError, router as _router2
app.include_router(_router2)
from .routes4 import router as _router4
app.include_router(_router4)
from .routes6 import router as _router6
app.include_router(_router6)


@app.get("/openapi.json", include_in_schema=False)
def _openapi():
    return JSONResponse(app.openapi())


@app.get("/docs", include_in_schema=False)
def _docs():
    from fastapi.openapi.docs import get_swagger_ui_html
    return get_swagger_ui_html(openapi_url=(BASE_PATH or "") + "/openapi.json", title="SkyNet Signal: API")


@app.exception_handler(ApiError)
async def _api_err(_, e):
    return JSONResponse({"error": e.msg}, status_code=e.code)


@app.exception_handler(HTTPEx)
async def _http_err(_, e):
    msgs = {404: "Не найдено", 405: "Такой метод здесь не поддерживается", 403: "Нет доступа"}
    return JSONResponse({"error": msgs.get(e.status_code, str(e.detail))}, status_code=e.status_code)


@app.exception_handler(RequestValidationError)
async def _val_err(_, e):
    return JSONResponse({"error": "Неверные данные запроса: проверьте обязательные поля"}, status_code=422)


@app.exception_handler(Exception)
async def _any_err(_, e):
    return JSONResponse({"error": "Внутренняя ошибка сервера"}, status_code=500)


@app.on_event("startup")
def _start():
    db.init()
    from . import versions
    versions.ensure_seed()
    pipeline.start_worker()


async def body(request):
    try:
        d = await request.json()
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}

# ------------------------------------------------------------- данные

@app.get("/api/overview")
def api_overview(request: Request):
    qp = request.query_params

    def num(k, d):
        try:
            return int(qp.get(k, d))
        except ValueError:
            raise ApiError(f"Параметр {k} должен быть числом")
    for k in ("from", "to"):
        if qp.get(k):
            try:
                datetime.date.fromisoformat(qp[k])
            except ValueError:
                raise ApiError("Даты в отборе — в формате ГГГГ-ММ-ДД")
    return summary.overview(qp.get("from") or None, qp.get("to") or None, num("manager_id", 0) or None, qp.get("q"),
                            qp.get("sort", "date"), qp.get("order", "desc"), max(1, min(200, num("limit", 20))), max(0, num("offset", 0)))


@app.get("/api/shifts/{sid}")
def api_shift(sid: int):
    r = summary.shift_full(sid)
    if not r:
        raise ApiError("Выезд не найден", 404)
    return r


@app.get("/api/visits/{vid}")
def api_visit(vid: int):
    r = summary.visit_full(vid)
    if not r:
        raise ApiError("Визит не найден", 404)
    return r


@app.post("/api/visits/{vid}/reason")
async def api_visit_reason(vid: int, request: Request):
    """Руководитель выбирает причину отказа из списка регламента; null — вернуть причину разбора."""
    d = await request.json()
    code = d.get("reason_code")
    if code is not None and code not in summary.REASON_TITLE_ALL():
        raise ApiError("Такой причины нет в регламенте")
    v = db.q1("SELECT data, outcome FROM visits WHERE id=?", (vid,))
    if not v:
        raise ApiError("Визит не найден", 404)
    if v["outcome"] == "application":
        raise ApiError("У визита с заявкой нет причины отказа")
    data = json.loads(v["data"] or "{}")
    if code is None:
        data.pop("refusal_override", None)
    else:
        data["refusal_override"] = {"reason_code": code, "at": datetime.datetime.now().isoformat(timespec="seconds")}
    db.ex("UPDATE visits SET data=? WHERE id=?", (json.dumps(data, ensure_ascii=False), vid))
    return {"ok": True, "reason_code": code}


@app.post("/api/findings/{fid}/review")
async def api_review(fid: int, request: Request):
    d = await body(request)
    rv = d.get("review")
    if rv not in ("confirmed", "rejected", "pending"):
        raise ApiError("Решение должно быть: confirmed, rejected или pending")
    f = db.q1("SELECT * FROM findings WHERE id=?", (fid,))
    if not f or f["verdict"] == "ai_rejected":
        raise ApiError("Находка не найдена", 404)
    db.ex("UPDATE findings SET review=?, review_note=? WHERE id=?", (rv, d.get("note"), fid))
    f = db.q1("SELECT * FROM findings WHERE id=?", (fid,))
    out = summary._finding_out(f)
    out["visit_id"] = f["visit_id"]
    return out


def _shift_findings(sid, ids):
    rows = db.q(f"SELECT f.*, v.no vno, v.shift_id, m.name mname FROM findings f JOIN visits v ON v.id=f.visit_id JOIN managers m ON m.id=v.manager_id "
                f"WHERE f.id IN ({','.join('?' * len(ids))}) AND f.verdict!='ai_rejected'", ids)
    return [r for r in rows if r["shift_id"] == sid]


def _memo_out(m):
    return {"id": m["id"], "shift_id": m["shift_id"], "created_at": m["created_at"], "finding_ids": jl(m["finding_ids"], []), "text": m["text"]}


@app.post("/api/shifts/{sid}/memo")
async def api_memo(sid: int, request: Request):
    d = await body(request)
    ids = [i for i in d.get("finding_ids", []) if isinstance(i, int)]
    if not db.q1("SELECT id FROM shifts WHERE id=?", (sid,)):
        raise ApiError("Выезд не найден", 404)
    if not ids:
        raise ApiError("Отметьте хотя бы одну находку для памятки")
    rows = _shift_findings(sid, ids)
    if not rows:
        raise ApiError("Отмеченные находки не относятся к этому выезду")
    items = [{"тип": r["kind"], "визит": r["vno"], "менеджер": r["mname"], "заголовок": r["title"], "цитата": r["quote"],
              "что произошло": r["detail"], "как лучше": r["fix"]} for r in rows]
    try:
        text = llm.chat([{"role": "system", "content": prompts.MEMO_SYSTEM},
                         {"role": "user", "content": "Отмеченные находки:\n" + jd(items)}], purpose="memo", max_tokens=3000, temperature=0.4).strip()
    except llm.LLMError as e:
        raise ApiError(f"Не удалось написать памятку: {e}", 502)
    mid = db.ex("INSERT INTO memos(shift_id,created_at,finding_ids,text) VALUES(?,?,?,?)", (sid, pipeline.now(), jd([r["id"] for r in rows]), text))
    return _memo_out(db.q1("SELECT * FROM memos WHERE id=?", (mid,)))


@app.put("/api/memos/{mid}")
async def api_memo_put(mid: int, request: Request):
    d = await body(request)
    t = d.get("text")
    if not isinstance(t, str) or not t.strip():
        raise ApiError("Текст памятки не может быть пустым")
    if not db.q1("SELECT id FROM memos WHERE id=?", (mid,)):
        raise ApiError("Памятка не найдена", 404)
    db.ex("UPDATE memos SET text=? WHERE id=?", (t, mid))
    return _memo_out(db.q1("SELECT * FROM memos WHERE id=?", (mid,)))


@app.get("/api/managers")
def api_managers():
    return summary.managers_table()


@app.get("/api/managers/{mid}")
def api_manager(mid: int, request: Request):
    qp = request.query_params
    r = summary.manager_full(mid, qp.get("from") or None, qp.get("to") or None)
    if not r:
        raise ApiError("Менеджер не найден", 404)
    return r


@app.get("/api/regulation")
def api_regulation():
    return {"regulation": config.REGULATION, "catalog": config.CATALOG, "score_formula": config.REGULATION.get("score_formula")}


@app.get("/api/quality")
def api_quality():
    from . import quality
    return quality.compute()

# ------------------------------------------------------------- записи

@app.get("/api/recordings")
def api_recordings():
    return [ingest.recording_out(r) for r in db.q("SELECT * FROM recordings ORDER BY id DESC")]


UPLOAD_DOC = """Загрузить запись смены (звук) или готовую расшифровку и поставить её в разбор. Подходит для приёма записей из других систем.

Поля формы (multipart): `file` (webm, ogg, mp3, wav, m4a или .json/.txt с ролями), `manager_id` (число), `shift_id` (выезд; предпочтительно) либо `location_name` и `date` (ГГГГ-ММ-ДД): выезд найдётся или создастся без дубля.

Пример:

    curl -X POST https://ВАШ-АДРЕС/api/recordings \\
      -F "file=@смена.mp3" -F "manager_id=2" -F "shift_id=5"

Ответ — запись со статусом; ход разбора смотрите в `GET /api/recordings/{id}`."""


@app.post("/api/recordings", description=UPLOAD_DOC, summary="Загрузить запись смены")
async def api_upload(file: UploadFile = File(...), manager_id: int = Form(...), location_name: str = Form(""), date: str = Form(""),
                     training: str = Form(""), district: str = Form(""), shift_id: str = Form("")):
    content = await file.read()
    max_mb = int(config.env("MAX_UPLOAD_MB", "60"))
    if len(content) > max_mb * 1024 * 1024:
        raise ApiError(f"Файл больше {max_mb} МБ", 413)
    if training != "1":
        limit = int(config.env("DAILY_RECORDINGS_LIMIT", "30"))
        today = db.q1("SELECT COUNT(*) n FROM recordings WHERE source!='seed' AND substr(created_at,1,10)=date('now','localtime')")["n"]
        if today >= limit:
            raise ApiError(f"На сегодня принято {limit} записей — это дневной предел. Попробуйте завтра.", 429)
    try:
        tr = training == "1"
        rid = ingest.create_recording(file.filename, content, manager_id, location_name, date or None, source="seed" if tr else "upload", is_training=tr, district=district,
                                     shift_id=int(shift_id) if shift_id.strip().isdigit() else None)
    except ValueError as e:
        raise ApiError(str(e))
    return ingest.recording_out(db.q1("SELECT * FROM recordings WHERE id=?", (rid,)))


@app.get("/api/recordings/{rid}")
def api_recording(rid: int):
    r = db.q1("SELECT * FROM recordings WHERE id=?", (rid,))
    if not r:
        raise ApiError("Запись не найдена", 404)
    return ingest.recording_out(r)


@app.post("/api/recordings/{rid}/reprocess")
def api_reprocess(rid: int):
    r = db.q1("SELECT * FROM recordings WHERE id=?", (rid,))
    if not r:
        raise ApiError("Запись не найдена", 404)
    if r["status"] not in ("done", "error"):
        raise ApiError("Запись уже в обработке", 409)
    db.ex("UPDATE recordings SET status='uploaded', error=NULL, progress='' WHERE id=?", (rid,))
    pipeline.enqueue(rid)
    return ingest.recording_out(db.q1("SELECT * FROM recordings WHERE id=?", (rid,)))

# ------------------------------------------------------------- настройки

@app.post("/api/settings/test")
def api_settings_test():
    res = {}
    try:
        t = llm.chat([{"role": "user", "content": "Ответь одним словом: ок"}], purpose="test", max_tokens=20)
        res["llm"] = {"ok": True, "message": "Работает"}
    except Exception as e:
        res["llm"] = {"ok": False, "message": str(e)}
    try:
        p = config.DATA / "test_silence.wav"
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", "1", str(p)], check=True, timeout=30)
        stt._post(p, {})
        res["stt"] = {"ok": True, "message": "Работает"}
    except Exception as e:
        res["stt"] = {"ok": False, "message": str(e)}
    return res

# ------------------------------------------------------------- звук

MIME = {".webm": "audio/webm", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".mp3": "audio/mpeg", ".wav": "audio/wav",
        ".m4a": "audio/mp4", ".aac": "audio/aac", ".mp4": "audio/mp4", ".flac": "audio/flac"}


@app.get("/media/{rid}")
def media(rid: int, request: Request):
    r = db.q1("SELECT media_path FROM recordings WHERE id=?", (rid,))
    if not r or not r["media_path"] or not Path(r["media_path"]).exists():
        raise ApiError("У этой записи нет звука", 404)
    path = Path(r["media_path"])
    size = path.stat().st_size
    ctype = MIME.get(path.suffix.lower()) or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    rng = request.headers.get("range")
    start, end, status = 0, size - 1, 200
    if rng and rng.startswith("bytes="):
        try:
            a, b = rng[6:].split(",")[0].split("-")
            if a == "":
                start = max(0, size - int(b))
            else:
                start = int(a)
                end = int(b) if b else size - 1
            end = min(end, size - 1)
            if start > end or start >= size:
                return Response(status_code=416, headers={"Content-Range": f"bytes */{size}"})
            status = 206
        except ValueError:
            start, end, status = 0, size - 1, 200

    def gen():
        with open(path, "rb") as f:
            f.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = f.read(min(65536, left))
                if not chunk:
                    break
                left -= len(chunk)
                yield chunk
    h = {"Accept-Ranges": "bytes", "Content-Length": str(end - start + 1)}
    if status == 206:
        h["Content-Range"] = f"bytes {start}-{end}/{size}"
    return StreamingResponse(gen(), status_code=status, media_type=ctype, headers=h)

# ------------------------------------------------------------- интерфейс (SPA)

@app.get("/{full_path:path}")
def spa(full_path: str):
    if full_path.startswith(("api/", "media/")) or full_path in ("api", "media"):
        raise ApiError("Не найдено", 404)
    root = config.STATIC
    f = (root / full_path).resolve()
    if full_path and f.is_file() and root.resolve() in f.parents:
        return FileResponse(f)
    idx = root / "index.html"
    if idx.is_file():
        return FileResponse(idx, headers={"Cache-Control": "no-cache"})
    return JSONResponse({"error": "Интерфейс ещё не собран: папка backend/static/app пуста"}, status_code=404)
