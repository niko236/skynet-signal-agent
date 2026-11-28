import sqlite3, json, threading
from contextlib import contextmanager
from . import config

_lock = threading.RLock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS managers(id INTEGER PRIMARY KEY, name TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS locations(id INTEGER PRIMARY KEY, name TEXT UNIQUE, district TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS shifts(id INTEGER PRIMARY KEY, date TEXT, location_id INTEGER, bus TEXT DEFAULT '',
  is_training INTEGER DEFAULT 0, synth TEXT DEFAULT '{}', synth_error TEXT);
CREATE TABLE IF NOT EXISTS recordings(id INTEGER PRIMARY KEY, shift_id INTEGER, manager_id INTEGER, source TEXT,
  kind TEXT, media_url TEXT, media_path TEXT, orig_path TEXT, duration_sec REAL, status TEXT, error TEXT,
  progress TEXT DEFAULT '', split TEXT, timing_estimated INTEGER DEFAULT 0, created_at TEXT, is_training INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS segments(recording_id INTEGER, idx INTEGER, start_sec REAL, end_sec REAL, role TEXT,
  text TEXT, low_confidence INTEGER DEFAULT 0, PRIMARY KEY(recording_id, idx));
CREATE TABLE IF NOT EXISTS visits(id INTEGER PRIMARY KEY, shift_id INTEGER, recording_id INTEGER, manager_id INTEGER,
  no INTEGER, start_idx INTEGER, end_idx INTEGER, start_sec REAL, end_sec REAL, outcome TEXT, data TEXT);
CREATE TABLE IF NOT EXISTS findings(id INTEGER PRIMARY KEY, visit_id INTEGER, kind TEXT, code TEXT, severity TEXT,
  segment_idx INTEGER, start_sec REAL, quote TEXT, title TEXT, detail TEXT, fix TEXT, source_url TEXT,
  verdict TEXT DEFAULT 'ai_ok', review TEXT DEFAULT 'pending', review_note TEXT, extra TEXT DEFAULT '{}', verdict_reason TEXT);
CREATE TABLE IF NOT EXISTS memos(id INTEGER PRIMARY KEY, shift_id INTEGER, created_at TEXT, finding_ids TEXT, text TEXT);
CREATE TABLE IF NOT EXISTS llm_calls(id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, purpose TEXT, model TEXT,
  ok INTEGER, ms INTEGER, tokens_in INTEGER, tokens_out INTEGER, error TEXT);
CREATE TABLE IF NOT EXISTS shift_managers(shift_id INTEGER, manager_id INTEGER, PRIMARY KEY(shift_id, manager_id));
CREATE TABLE IF NOT EXISTS deliveries(id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, channel TEXT, event TEXT, shift_id INTEGER, ok INTEGER, status INTEGER, error TEXT);
CREATE TABLE IF NOT EXISTS signal_cache(key TEXT PRIMARY KEY, sig TEXT, data TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS reference_versions(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, status TEXT, created_at TEXT, filename TEXT,
  note TEXT DEFAULT '', summary TEXT DEFAULT '', data TEXT, source_chars INTEGER DEFAULT 0, diff TEXT DEFAULT '{}', warnings TEXT DEFAULT '[]');
CREATE INDEX IF NOT EXISTS ix_find_visit ON findings(visit_id);
CREATE INDEX IF NOT EXISTS ix_vis_shift ON visits(shift_id);
"""


def connect():
    c = sqlite3.connect(config.DB_PATH, timeout=30, check_same_thread=False)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA journal_mode=WAL")
    return c


@contextmanager
def tx():
    with _lock:
        c = connect()
        try:
            yield c
            c.commit()
        finally:
            c.close()


def q(sql, args=()):
    with tx() as c:
        return [dict(r) for r in c.execute(sql, args).fetchall()]


def q1(sql, args=()):
    r = q(sql, args)
    return r[0] if r else None


def ex(sql, args=()):
    with tx() as c:
        cur = c.execute(sql, args)
        return cur.lastrowid


def init():
    with tx() as c:
        c.executescript(SCHEMA)
        try:
            c.execute('ALTER TABLE llm_calls ADD COLUMN cost_rub REAL DEFAULT 0')
        except Exception:
            pass
        c.execute("INSERT OR IGNORE INTO shift_managers SELECT DISTINCT shift_id, manager_id FROM recordings WHERE manager_id IS NOT NULL AND shift_id IS NOT NULL")
        if not c.execute("SELECT 1 FROM managers").fetchone():
            for n in ("Анна Белова", "Игорь Соколов", "Мария Орлова"):
                c.execute("INSERT INTO managers(name) VALUES(?)", (n,))


def jl(s, default=None):
    try:
        return json.loads(s) if s else default
    except Exception:
        return default


def jd(o):
    return json.dumps(o, ensure_ascii=False)
