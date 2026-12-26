from __future__ import annotations

import hashlib
import secrets
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from .schema import REQUIRED_COLUMNS
from .subjects import ALL_SUBJECTS, OTHER_KEY, SUBJECT_KEYS as _CANON_SUBJECT_KEYS, UNCLASSIFIED
from .util import now_iso

# 错题账房自有题库：表结构与 schema.REQUIRED_COLUMNS 完全一致，
# 所以 classifier / exporter / quant 的只读查询层可直接复用，无需改动。
LOCAL_USER_EMAIL = "local@zhangfang.local"

PRACTICE_RESULTS = ("correct", "wrong")
# 连续做对后的复习间隔（天）；做错归零，次日重来
REVIEW_INTERVALS = (1, 3, 7, 14, 30)
MASTERY_PRIOR_CORRECT = 1.6
MASTERY_PRIOR_TOTAL = 8.0


class LocalDbError(Exception):
    """自有题库写入参数不合法或题目不存在。"""

# 高中九门学科（默认全开，可在设置里开关）；id 形如 s-math / s-history
SUBJECTS = tuple((f"s-{key}", name, key) for key, name in ALL_SUBJECTS)

SUBJECT_KEYS = {
    **_CANON_SUBJECT_KEYS,
    **{key: key for key, _name in ALL_SUBJECTS},
    UNCLASSIFIED: OTHER_KEY,
    OTHER_KEY: OTHER_KEY,
}


def connect_rw(path: str | Path) -> sqlite3.Connection:
    conn = sqlite3.connect(str(path), timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout=10000")
    return conn


def init_db(path: str | Path) -> Path:
    """建自有题库并写入本机默认账号与常见学科；幂等。"""
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    conn = connect_rw(p)
    try:
        primary_keys = {
            "User": ("email",),
            "Subject": ("id",),
            "ErrorItem": ("id",),
            "KnowledgeTag": ("id",),
            "_ErrorItemToKnowledgeTag": ("A", "B"),
            "PracticeRecord": ("id",),
            "ExamQuestion": ("errorItemId",),
        }
        for table, columns in REQUIRED_COLUMNS.items():
            cols = [f'"{c}" TEXT' for c in columns]
            pk = primary_keys.get(table)
            if pk:
                cols.append("PRIMARY KEY (" + ", ".join(f'"{k}"' for k in pk) + ")")
            conn.execute(f'CREATE TABLE IF NOT EXISTS "{table}" (' + ", ".join(cols) + ")")
        conn.execute(
            'INSERT OR IGNORE INTO "User" (id, email, name, educationStage, masteryThreshold)'
            " VALUES (?,?,?,?,?)",
            ("local", LOCAL_USER_EMAIL, "弟弟", "senior_high", 50),
        )
        for sid, name, key in SUBJECTS:
            conn.execute(
                'INSERT OR IGNORE INTO "Subject" (id, name, stage, subjectKey, userId)'
                " VALUES (?,?,?,?,?)",
                (sid, name, "senior_high", key, "local"),
            )
        conn.commit()
    finally:
        conn.close()
    return p


def _text(value: Any, limit: int | None = None) -> str:
    s = str(value).strip() if value is not None else ""
    return s[:limit] if limit else s


def _to_int(value: Any, default: int = 3) -> int:
    try:
        return max(1, min(5, int(value)))
    except (TypeError, ValueError):
        return default


def save_imported(
    path: str | Path,
    parsed: dict[str, Any],
    sha: str,
    source: str,
    tz: str = "Asia/Shanghai",
) -> str:
    """把一次识图结果写进自有题库，返回新题 id。以 sha 作为稳定 id 保证幂等。"""
    qid = "q-" + sha[:16]
    subject = _text(parsed.get("subject"), 40) or UNCLASSIFIED
    subject_key = SUBJECT_KEYS.get(subject, OTHER_KEY)
    created = now_iso(tz)
    conn = connect_rw(path)
    try:
        row = conn.execute(
            'SELECT id FROM "Subject" WHERE name = ? AND userId = ?', (subject, "local")
        ).fetchone()
        if row:
            sid = str(row["id"])
        else:
            if subject_key != OTHER_KEY:
                sid = "s-" + subject_key
            elif subject == UNCLASSIFIED:
                sid = "s-other"
            else:
                sid = "s-other-" + hashlib.sha1(subject.encode("utf-8")).hexdigest()[:8]
            conn.execute(
                'INSERT OR IGNORE INTO "Subject" (id, name, stage, subjectKey, userId)'
                " VALUES (?,?,?,?,?)",
                (sid, subject, "senior_high", subject_key, "local"),
            )

        conn.execute(
            'INSERT OR REPLACE INTO "ErrorItem" ('
            " id, shortId, seqNo, userId, subjectId, questionText, answerText, analysis,"
            " wrongAnswerText, mistakeAnalysis, mistakeStatus, difficultyStars, questionType,"
            " source, masteryLevel, masteryProbability, masteryEvaluatedAt, nextReviewAt,"
            " reviewStage, createdAt, updatedAt"
            ") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                qid,
                sha[:6].upper(),
                None,
                "local",
                sid,
                _text(parsed.get("questionText"), 6000),
                _text(parsed.get("answerText"), 2000) or None,
                _text(parsed.get("analysis"), 3000) or None,
                _text(parsed.get("wrongAnswerText"), 2000) or None,
                _text(parsed.get("mistakeAnalysis"), 2000) or None,
                "wrong_attempt",
                str(_to_int(parsed.get("difficulty"))),
                _text(parsed.get("questionType"), 40) or None,
                source,
                "0",
                None,
                None,
                None,
                "0",
                created,
                created,
            ),
        )

        # 知识点标签：写入KnowledgeTag并关联；按标签名派生稳定 id，避免重复堆积
        conn.execute('DELETE FROM "_ErrorItemToKnowledgeTag" WHERE "A" = ?', (qid,))
        tags = parsed.get("tags")
        if isinstance(tags, list):
            for tag in tags[:8]:
                name = _text(tag, 60)
                if not name:
                    continue
                tid = "kt-" + hashlib.sha1((subject_key + "|" + name).encode("utf-8")).hexdigest()[:16]
                conn.execute(
                    'INSERT OR IGNORE INTO "KnowledgeTag" (id, name, subject, parentId, tagSet)'
                    " VALUES (?,?,?,?,?)",
                    (tid, name, subject_key, None, "default"),
                )
                conn.execute(
                    'INSERT OR IGNORE INTO "_ErrorItemToKnowledgeTag" ("A", "B") VALUES (?,?)',
                    (qid, tid),
                )
        conn.commit()
    finally:
        conn.close()
    return qid


def set_subject(
    path: str | Path,
    question_id: str,
    subject: Any,
    *,
    tz: str = "Asia/Shanghai",
    now: str | None = None,
) -> dict[str, Any]:
    """人工改学科：把题目改到九门之一或「未分类」（未知写法统一归未分类），返回新学科信息。"""
    from .subjects import normalize_subject

    qid = _text(question_id)
    if not qid:
        raise LocalDbError("缺少题目 id")
    name, key = normalize_subject(subject)
    conn = connect_rw(path)
    try:
        row = conn.execute('SELECT id, userId FROM "ErrorItem" WHERE id = ?', (qid,)).fetchone()
        if row is None:
            raise LocalDbError(f"找不到题目：{qid}")
        user_id = row["userId"]
        srow = conn.execute(
            'SELECT id FROM "Subject" WHERE name = ? AND userId = ?', (name, user_id)
        ).fetchone()
        if srow:
            sid = str(srow["id"])
        else:
            if key != OTHER_KEY:
                sid = "s-" + key
            elif name == UNCLASSIFIED:
                sid = "s-other"
            else:
                sid = "s-other-" + hashlib.sha1(name.encode("utf-8")).hexdigest()[:8]
            conn.execute(
                'INSERT OR IGNORE INTO "Subject" (id, name, stage, subjectKey, userId)'
                " VALUES (?,?,?,?,?)",
                (sid, name, "senior_high", key, user_id),
            )
        updated = now or now_iso(tz)
        conn.execute(
            'UPDATE "ErrorItem" SET subjectId = ?, updatedAt = ? WHERE id = ?',
            (sid, updated, qid),
        )
        conn.commit()
    finally:
        conn.close()
    return {"questionId": qid, "subject": name, "subjectKey": key}


def _threshold_percent(value: Any) -> float:
    try:
        threshold = float(value)
    except (TypeError, ValueError):
        return 50.0
    if threshold <= 1:
        threshold *= 100
    return threshold


def add_practice(
    path: str | Path,
    question_id: str,
    result: str,
    *,
    tz: str = "Asia/Shanghai",
    source: str = "review",
    now: str | None = None,
) -> dict[str, Any]:
    """记录一次作答（correct/wrong），并按真实作答重算掌握度与复习节奏。

    掌握度 = (做对次数 + 1.6) / (总作答次数 + 8)：
    新题从 0 开始积累，连续做对 5 次后约 0.508，越过 50% 的已掌握阈值；
    做错会拉低掌握度并把复习阶段归零。结果写回 ErrorItem，供导出与量化直接读取。
    """
    if result not in PRACTICE_RESULTS:
        raise LocalDbError(f"作答结果只能是 {' / '.join(PRACTICE_RESULTS)}，收到：{result!r}")
    qid = _text(question_id)
    if not qid:
        raise LocalDbError("缺少题目 id")

    conn = connect_rw(path)
    try:
        question = conn.execute(
            'SELECT id, userId, difficultyStars FROM "ErrorItem" WHERE id = ?', (qid,)
        ).fetchone()
        if question is None:
            raise LocalDbError(f"找不到题目：{qid}")

        created = now or now_iso(tz)
        record_id = "pr-" + secrets.token_hex(6)
        conn.execute(
            'INSERT INTO "PracticeRecord" (id, errorItemId, result, difficulty, source, score, createdAt)'
            " VALUES (?,?,?,?,?,?,?)",
            (
                record_id,
                qid,
                result,
                str(question["difficultyStars"]) if question["difficultyStars"] not in (None, "") else None,
                _text(source, 40) or "review",
                None,
                created,
            ),
        )

        rows = conn.execute(
            'SELECT id, result, createdAt FROM "PracticeRecord" WHERE errorItemId = ?'
            " ORDER BY createdAt, rowid",
            (qid,),
        ).fetchall()
        total = len(rows)
        correct = sum(1 for r in rows if r["result"] == "correct")
        mastery = (correct + MASTERY_PRIOR_CORRECT) / (total + MASTERY_PRIOR_TOTAL)

        user = conn.execute(
            'SELECT masteryThreshold FROM "User" WHERE id = ?', (question["userId"],)
        ).fetchone()
        threshold = _threshold_percent(user["masteryThreshold"] if user else None)
        status = "mastered" if mastery * 100 >= threshold else "reviewing"

        streak = 0
        for r in reversed(rows):
            if r["result"] != "correct":
                break
            streak += 1
        if streak > 0:
            stage = min(streak, len(REVIEW_INTERVALS))
            interval_days = REVIEW_INTERVALS[stage - 1]
        else:
            stage = 0
            interval_days = REVIEW_INTERVALS[0]
        base_dt = datetime.fromisoformat(created)
        next_review = (base_dt + timedelta(days=interval_days)).isoformat(timespec="seconds")

        conn.execute(
            'UPDATE "ErrorItem" SET masteryLevel = ?, masteryProbability = ?, masterySource = ?,'
            " masteryEvaluatedAt = ?, nextReviewAt = ?, reviewStage = ?, updatedAt = ? WHERE id = ?",
            (
                "2" if status == "mastered" else "1",
                round(mastery, 4),
                "practice",
                created,
                next_review,
                str(stage),
                created,
                qid,
            ),
        )
        conn.commit()
    finally:
        conn.close()

    return {
        "recordId": record_id,
        "questionId": qid,
        "result": result,
        "mastery": round(mastery, 4),
        "masteryPercent": round(mastery * 100, 1),
        "status": status,
        "practiceCount": total,
        "correctCount": correct,
        "reviewStage": stage,
        "nextReviewAt": next_review,
    }
