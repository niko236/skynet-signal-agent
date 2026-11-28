"""Расшифровка звука: Nexara (или любой OpenAI-совместимый /audio/transcriptions). Ключ — только из .env."""
import subprocess, mimetypes, httpx
from pathlib import Path
from . import config


class STTError(Exception):
    pass


def duration(path: Path):
    try:
        r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                           capture_output=True, text=True, timeout=30)
        return round(float(r.stdout.strip()), 1)
    except Exception:
        return None


def prepare(path: Path) -> Path:
    """Приводит любую запись к обычному mp3 (моно, 16 кГц). Браузер пишет webm без длительности:
    такой файл не принимает сервис расшифровки и по нему нельзя перематывать в плеере."""
    out = path.with_name("audio.mp3")
    if out.exists() and out.stat().st_size > 0 and out.stat().st_mtime >= path.stat().st_mtime:
        return out
    r = subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(path), "-vn", "-ac", "1", "-ar", "16000", "-b:a", "64k", str(out)],
                       capture_output=True, text=True, timeout=1800)
    if r.returncode != 0 or not out.exists() or out.stat().st_size == 0:
        raise STTError("Не удалось прочитать звуковой файл: формат не распознан или запись пустая")
    return out


def _post(path: Path, extra: dict):
    key = config.STT_API_KEY()
    if config.STT_PROVIDER() == "none" or not key:
        raise STTError("Расшифровка звука не настроена: заполните STT_API_KEY в файле .env или загрузите готовую расшифровку")
    url = config.STT_BASE_URL().rstrip("/") + "/audio/transcriptions"
    ctype = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    data = {"model": config.STT_MODEL(), "language": "ru", "response_format": "verbose_json",
            "timestamp_granularities[]": ["word", "segment"], **extra}
    try:
        with open(path, "rb") as f:
            r = httpx.post(url, headers={"Authorization": f"Bearer {key}"}, data=data,
                           files={"file": (path.name, f, ctype)}, timeout=1200)
    except httpx.HTTPError as e:
        raise STTError(f"Сервис расшифровки не ответил ({type(e).__name__})")
    if r.status_code >= 400:
        detail = " ".join((r.text or "").split())[:200]
        raise STTError(f"Сервис расшифровки вернул ошибку {r.status_code}" + (f": {detail}" if detail else ""))
    return r.json()


def transcribe(path: Path):
    """→ [{start, end, text, speaker|None, conf|None}]. Пробуем разметку говорящих, при отказе — обычную расшифровку."""
    try:
        d = _post(path, {"task": "diarize"})
    except STTError:
        d = _post(path, {})
    segs = d.get("segments") or []
    words = d.get("words") or []
    out = []
    for s in segs:
        text = (s.get("text") or "").strip()
        if not text:
            continue
        st, en = float(s.get("start", 0)), float(s.get("end", 0))
        ws = [w for w in words if st - 0.01 <= float(w.get("start", 0)) <= en + 0.01]
        probs = [w.get("prob", w.get("probability")) for w in ws if (w.get("prob", w.get("probability")) is not None)]
        conf = sum(probs) / len(probs) if probs else None
        out.append({"start": st, "end": en, "text": text, "speaker": s.get("speaker"), "conf": conf})
    if not out and d.get("text"):
        out.append({"start": 0.0, "end": float(d.get("duration") or 0), "text": d["text"].strip(), "speaker": None, "conf": None})
    return out
