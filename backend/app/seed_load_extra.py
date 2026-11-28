"""Загрузка дополнительных учебных выездов (seed/transcripts/extra_*.json, без заложенной правды) через настоящий конвейер.
Описание — seed/transcripts/extra_meta.json. Разбор платный: перед загрузкой и после каждого выезда проверяется остаток Polza.ai,
при остатке ниже порога загрузка останавливается.
Запуск: venv/bin/python -m app.seed_load_extra [порог_₽=35] [адрес=http://127.0.0.1:8795] [файл_meta=extra_meta.json]"""
import json, sys, time, httpx
from . import config

BALANCE_URL = "https://polza.ai/api/v1/balance"


def balance():
    r = httpx.get(BALANCE_URL, headers={"Authorization": f"Bearer {config.LLM_API_KEY()}"}, timeout=20)
    r.raise_for_status()
    return float(r.json()["available"])


def manager_id(base, name):
    for m in httpx.get(base + "/api/managers").json():
        if m["name"] == name:
            return m["id"]
    r = httpx.post(base + "/api/managers", json={"name": name})
    r.raise_for_status()
    return r.json()["id"]


def wait_done(base, rid, limit=1800):
    t0 = time.time()
    while time.time() - t0 < limit:
        r = httpx.get(f"{base}/api/recordings/{rid}").json()
        if r["status"] in ("done", "error"):
            return r
        time.sleep(10)
    return {"status": "timeout"}


def main(threshold="35", base="http://127.0.0.1:8795", meta_file="extra_meta.json"):
    threshold = float(threshold)
    meta = json.loads((config.SEED / "transcripts" / meta_file).read_text(encoding="utf-8"))
    bal = balance()
    print("остаток до:", bal, flush=True)
    for s in meta:
        if bal < threshold:
            print(f"остаток {bal} ниже {threshold}: остановка перед {s['key']}", flush=True)
            break
        raw = (config.SEED / "transcripts" / s["file"]).read_bytes()
        r = httpx.post(base + "/api/recordings", files={"file": (s["file"], raw)}, timeout=120,
                       data={"manager_id": manager_id(base, s["manager"]), "location_name": s["location"], "date": s["date"],
                             "training": "1", "district": s["district"]})
        j = r.json()
        print(s["key"], r.status_code, j.get("id"), j.get("shift_id"), j.get("error"), flush=True)
        if r.status_code != 200:
            break
        res = wait_done(base, j["id"])
        after = balance()
        print(f"  {s['key']}: статус {res['status']}, потрачено {round(bal - after, 2)}, остаток {after}", flush=True)
        bal = after
        if res["status"] != "done":
            break


if __name__ == "__main__":
    main(*sys.argv[1:])
