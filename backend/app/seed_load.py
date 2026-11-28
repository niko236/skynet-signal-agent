"""Загрузка учебных выездов в базу через настоящий конвейер (расшифровка смены подаётся одним потоком).
Запуск: venv/bin/python -m app.seed_load  (ставит записи в очередь работающего процесса: делает POST на сервер)."""
import json, sys, httpx
from . import config, db


def main(base="http://127.0.0.1:8795"):
    truth = json.loads((config.SEED / "truth.json").read_text(encoding="utf-8"))
    mgrs = {m["name"]: m["id"] for m in httpx.get(base + "/api/managers").json()}
    for s in truth["shifts"]:
        raw = (config.SEED / "transcripts" / f"{s['key']}.json").read_bytes()
        r = httpx.post(base + "/api/recordings", files={"file": (f"{s['key']}.json", raw)},
                       data={"manager_id": mgrs[s["manager"]], "location_name": s["location"], "date": s["date"], "training": "1", "district": s["district"]})
        print(s["key"], r.status_code, r.json().get("id"), r.json().get("error"))


if __name__ == "__main__":
    main(*sys.argv[1:])
