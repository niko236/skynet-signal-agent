"""Раздел 14.3: версии регламента и прайса, загрузка из файла."""
from fastapi import APIRouter, Request, UploadFile, File, Form
from . import db, versions
from .routes2 import ApiError, admin

router = APIRouter()


def _kind_ok(kind):
    if kind not in versions.KINDS:
        raise ApiError("Не найдено", 404)


def _import(kind, request, file, note):
    admin(request)
    raw = file.file.read()
    try:
        return versions.create_draft(kind, file.filename or "file", raw, note)
    except versions.ImportError_ as e:
        raise ApiError(str(e), 422)
    except ApiError:
        raise
    except Exception as e:
        if type(e).__name__ == "LLMError":
            raise ApiError(f"Не удалось разобрать документ: {e}", 502)
        raise ApiError("Не удалось прочитать файл: он повреждён или имеет неподходящий формат", 422)


@router.post("/api/regulation/import")
def regulation_import(request: Request, file: UploadFile = File(...), note: str = Form("")):
    return _import("regulation", request, file, note)


@router.post("/api/catalog/import")
def catalog_import(request: Request, file: UploadFile = File(...), note: str = Form("")):
    return _import("catalog", request, file, note)


@router.get("/api/{kind}/versions")
def versions_list(kind: str):
    _kind_ok(kind)
    return versions.list_versions(kind)


@router.get("/api/{kind}/versions/{vid}")
def version_get(kind: str, vid: int):
    _kind_ok(kind)
    r = db.q1("SELECT * FROM reference_versions WHERE id=? AND kind=?", (vid, kind))
    if not r:
        raise ApiError("Версия не найдена", 404)
    return versions.draft_out(r) | {"filename": r["filename"], "note": r["note"] or ""}


@router.post("/api/{kind}/versions/{vid}/activate")
def version_activate(kind: str, vid: int, request: Request):
    _kind_ok(kind)
    admin(request)
    try:
        return versions.activate(kind, vid)
    except LookupError as e:
        raise ApiError(str(e), 404)
    except ValueError as e:
        raise ApiError(str(e), 409)


@router.delete("/api/{kind}/versions/{vid}")
def version_delete(kind: str, vid: int, request: Request):
    _kind_ok(kind)
    admin(request)
    r = db.q1("SELECT * FROM reference_versions WHERE id=? AND kind=?", (vid, kind))
    if not r:
        raise ApiError("Версия не найдена", 404)
    if r["status"] != "draft":
        raise ApiError("Удалить можно только черновик: действующая и архивные версии нужны для истории", 409)
    db.ex("DELETE FROM reference_versions WHERE id=?", (vid,))
    return {"ok": True}
