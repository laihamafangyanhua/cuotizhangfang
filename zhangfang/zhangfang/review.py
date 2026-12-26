from __future__ import annotations

from pathlib import Path
from typing import Any

from .causes import CAUSE_GROUP, CAUSES
from .classifier import CLASSIFIER_VERSION
from .ledger_db import LedgerDB
from .schema import connect_ro

# 人工改判只允许五类真实错因（不含 unknown）
MANUAL_CAUSES = tuple(cause for cause in CAUSES if cause != "unknown")
REVIEW_ACTIONS = ("cause", "ignore", "restore")


class ReviewError(Exception):
    """待核人工处理参数不合法或题目不存在。"""


def apply_review(
    questions_db: str | Path,
    ledger_db_path: str | Path,
    question_id: str,
    action: str,
    *,
    cause: str | None = None,
    wrong_step: str | None = None,
) -> dict[str, Any]:
    """人工处理待核：按五类错因确认/改判、忽略、恢复待核。

    - cause   ：带 cause 为改判；不带 cause 则确认原有判因（原判因必须是五类之一）
    - ignore  ：标记为已忽略，不再进待核，错因保持不变
    - restore ：重新放回待核
    写入的 classifier_version 与当前判因版本一致，避免被自动判因重新覆盖。
    """
    qid = str(question_id or "").strip()
    if not qid:
        raise ReviewError("缺少题目 id")
    if action not in REVIEW_ACTIONS:
        raise ReviewError(f"不支持的操作：{action!r}（可选：{' / '.join(REVIEW_ACTIONS)}）")

    try:
        conn = connect_ro(questions_db)
    except FileNotFoundError as exc:
        raise ReviewError(str(exc)) from exc
    try:
        row = conn.execute('SELECT id FROM "ErrorItem" WHERE id = ?', (qid,)).fetchone()
    finally:
        conn.close()
    if row is None:
        raise ReviewError(f"找不到题目：{qid}")

    with LedgerDB(ledger_db_path) as ledger:
        meta = ledger.get_meta(qid) or {}
        fields: dict[str, Any] = {"classifier_version": CLASSIFIER_VERSION, "model": "manual"}

        if action == "cause":
            chosen = str(cause or "").strip().lower()
            if chosen:
                if chosen not in MANUAL_CAUSES:
                    raise ReviewError("错因只能是：" + "、".join(MANUAL_CAUSES))
            else:
                existing = str(meta.get("cause") or "")
                if existing not in MANUAL_CAUSES:
                    raise ReviewError("该题还没有可用错因，请从五类错因中选择一个")
                chosen = existing
            fields.update(
                cause=chosen,
                cause_group=CAUSE_GROUP[chosen],
                needs_review=0,
                review_reason=None,
                confidence=1.0,
                answer_agrees=1,
            )
            if wrong_step is not None:
                fields["wrong_step"] = str(wrong_step).strip()[:80] or None
        elif action == "ignore":
            fields.update(needs_review=0, review_reason=None, confidence=1.0)
        else:
            fields.update(needs_review=1, review_reason="人工恢复待核")

        ledger.upsert_meta(qid, **fields)
        updated = ledger.get_meta(qid) or {}

    return {
        "id": qid,
        "action": action,
        "cause": updated.get("cause") or "unknown",
        "causeGroup": updated.get("cause_group") or "unknown",
        "needsReview": bool(updated.get("needs_review")),
        "reviewReason": updated.get("review_reason"),
    }
