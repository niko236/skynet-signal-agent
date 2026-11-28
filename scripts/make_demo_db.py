#!/usr/bin/env python3
"""Собирает демонстрационную базу для открытого репозитория: только учебные выезды с готовым разбором.
Настоящие записи, журнал вызовов модели и журнал отправок в неё не попадают.
Использование: python3 scripts/make_demo_db.py [откуда backend/data/app.db] [куда backend/seed/demo.sqlite]"""
import shutil, sqlite3, sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
src = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "backend/data/app.db"
dst = Path(sys.argv[2]) if len(sys.argv) > 2 else root / "backend/seed/demo.sqlite"
shutil.copyfile(src, dst)
c = sqlite3.connect(dst)
q = lambda sql, *a: c.execute(sql, a)

real = [r[0] for r in q("SELECT id FROM shifts WHERE is_training = 0")]
for sid in real:
    recs = [r[0] for r in q("SELECT id FROM recordings WHERE shift_id = ?", sid)]
    q("DELETE FROM findings WHERE visit_id IN (SELECT id FROM visits WHERE shift_id = ?)", sid)
    q("DELETE FROM visits WHERE shift_id = ?", sid)
    for rid in recs:
        q("DELETE FROM segments WHERE recording_id = ?", rid)
    q("DELETE FROM recordings WHERE shift_id = ?", sid)
    q("DELETE FROM shift_managers WHERE shift_id = ?", sid)
    q("DELETE FROM memos WHERE shift_id = ?", sid)
    q("DELETE FROM shifts WHERE id = ?", sid)
for t in ("llm_calls", "deliveries", "signal_cache"):
    q(f"DELETE FROM {t}")
q("UPDATE recordings SET media_path = NULL, orig_path = NULL, media_url = NULL")
q("DELETE FROM locations WHERE id NOT IN (SELECT location_id FROM shifts)")
q("DELETE FROM reference_versions WHERE status = 'draft'")
c.commit()
c.execute("VACUUM")
c.commit()
print("выездов:", q("SELECT count(*) FROM shifts").fetchone()[0],
      "| визитов:", q("SELECT count(*) FROM visits").fetchone()[0],
      "| находок:", q("SELECT count(*) FROM findings").fetchone()[0],
      "| убрано настоящих выездов:", len(real), "| размер, КБ:", dst.stat().st_size // 1024)
