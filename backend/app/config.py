"""Настройки только из backend/.env (и переменных окружения). Ключи не логируются и не отдаются."""
import os, re, json
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
DATA = BASE / "data"
MEDIA = DATA / "media"
UPLOADS = DATA / "uploads"
SEED = BASE / "seed"
STATIC = BASE / "static" / "app"
DB_PATH = DATA / "app.db"
for d in (DATA, MEDIA, UPLOADS, SEED):
    d.mkdir(parents=True, exist_ok=True)


def _load_env(path: Path):
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        m = re.match(r'^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*["\']?([^"\'\n#]*)', line)
        if m and m.group(1) not in os.environ:
            os.environ[m.group(1)] = m.group(2).strip()


_load_env(BASE / ".env")


def env(name, default=""):
    return os.environ.get(name, default)


STT_PROVIDER = lambda: env("STT_PROVIDER", "nexara")
STT_API_KEY = lambda: env("STT_API_KEY")
STT_BASE_URL = lambda: env("STT_BASE_URL", "https://api.nexara.ru/v1")
STT_MODEL = lambda: env("STT_MODEL", "whisper-1")
LLM_BASE_URL = lambda: env("LLM_BASE_URL", "https://openrouter.ai/api/v1")
LLM_API_KEY = lambda: env("LLM_API_KEY")
LLM_MODEL = lambda: env("LLM_MODEL")
LLM_VERIFY_MODEL = lambda: env("LLM_VERIFY_MODEL") or env("LLM_MODEL")

REGULATION = json.loads((DATA / "regulation.json").read_text(encoding="utf-8"))
CATALOG = json.loads((DATA / "catalog.json").read_text(encoding="utf-8"))


# ---------------------------------------------------------------- настройки из кабинета (data/settings.json)
SETTINGS_FILE = DATA / "settings.json"
# ключ в settings.json = имя переменной окружения; значение применяется сразу и перекрывает .env
EDITABLE = ["STT_PROVIDER", "STT_BASE_URL", "STT_MODEL", "STT_API_KEY", "LLM_PROVIDER", "LLM_BASE_URL", "LLM_MODEL",
            "LLM_VERIFY_MODEL", "LLM_API_KEY", "DAILY_BUDGET_RUB", "DAILY_RECORDINGS_LIMIT", "MAX_UPLOAD_MB", "MAX_AUDIO_MINUTES",
            "WEBHOOK_URL", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "PUBLIC_URL"]


def load_settings_file():
    try:
        d = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}
    for k, v in d.items():
        if k in EDITABLE:
            os.environ[k] = str(v)
    return d


def save_settings(updates: dict):
    d = load_settings_file()
    for k, v in updates.items():
        if k in EDITABLE:
            d[k] = str(v)
            os.environ[k] = str(v)
    SETTINGS_FILE.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    try:
        os.chmod(SETTINGS_FILE, 0o600)
    except OSError:
        pass


load_settings_file()


def base_path():
    """Начало адреса кабинета. Задаётся BASE_PATH; если не задано — берётся из готовой сборки интерфейса:
    она собрана под конкретное начало адреса (например /skynet), и без него страницы не найдут свои файлы."""
    explicit = env("BASE_PATH", "").rstrip("/")
    if explicit:
        return explicit
    try:
        import re
        m = re.search(r'(?:src|href)="(/[^"]*?)/assets/', (STATIC / "index.html").read_text(encoding="utf-8"))
        return m.group(1).rstrip("/") if m else ""
    except OSError:
        return ""


def public_url():
    default = f"http://{env('HOST', '127.0.0.1')}:{env('PORT', '8795')}{base_path()}"
    return (env("PUBLIC_URL") or default).rstrip("/")


def reload_reference():
    """Перечитать прайс и регламент из файлов в те же словари (чтобы все модули увидели новую версию)."""
    for name, path in (("CATALOG", DATA / "catalog.json"), ("REGULATION", DATA / "regulation.json")):
        new = json.loads(path.read_text(encoding="utf-8"))
        d = globals()[name]
        d.clear()
        d.update(new)
