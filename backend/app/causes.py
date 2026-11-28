"""«Чья причина» по таблице (раздел 14.2): правило объясняется одной фразой на строку регламента, модель в выборе не участвует."""
from . import config


def table():
    return {r["reason"]: r for r in config.REGULATION.get("cause_table", [])}


def red_codes(findings):
    """Коды учтённых красных ошибок визита (не снятых руководителем, не отклонённых проверкой)."""
    return {f["code"] for f in findings if f["kind"] == "error" and f["severity"] == "red" and f["review"] != "rejected" and f.get("verdict") != "ai_rejected"}


def table_cause(reason_code, error_codes):
    row = table().get(reason_code) if reason_code else None
    if not row:
        return "unknown"
    if not row["answerable"]:
        return "mixed" if "no_next_step" in error_codes else "external"
    return "seller" if set(row["seller_errors"]) & set(error_codes) else "external"
