from __future__ import annotations

import sqlite3
from pathlib import Path
from typing import Any

# 历史来源：早期版本复用 PonyNote 的表结构，现已完全独立，本模块只描述自有题库。
# 只读查询层依赖这些表与列；题库升级后缺列要立刻报错（见 assert_schema）。
REQUIRED_COLUMNS: dict[str, tuple[str, ...]] = {
    "User": ("id", "email", "name", "educationStage", "masteryThreshold"),
    "Subject": ("id", "name", "stage", "subjectKey", "userId"),
    "ErrorItem": (
        "id",
        "shortId",
        "seqNo",
        "userId",
        "subjectId",
        "questionText",
        "answerText",
        "analysis",
        "wrongAnswerText",
        "mistakeAnalysis",
        "mistakeStatus",
        "difficultyStars",
        "questionType",
        "source",
        "masteryLevel",
        "masteryProbability",
        "masterySource",
        "masteryEvaluatedAt",
        "nextReviewAt",
        "reviewStage",
        "createdAt",
        "updatedAt",
    ),
    "KnowledgeTag": ("id", "name", "subject", "parentId", "tagSet"),
    "_ErrorItemToKnowledgeTag": ("A", "B"),
    "PracticeRecord": ("id", "errorItemId", "result", "difficulty", "source", "score", "createdAt"),
    "ExamQuestion": ("errorItemId", "score"),
}


class SchemaMismatchError(Exception):
    """自有题库结构与预期不一致。"""


def connect_ro(path: str | Path) -> sqlite3.Connection:
    """只读连接：PRAGMA query_only 禁止任何写操作。"""
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"找不到自有题库：{p}")
    conn = sqlite3.connect(str(p), timeout=5)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout=5000")
    conn.execute("PRAGMA query_only=ON")
    return conn


def assert_schema(conn: sqlite3.Connection) -> None:
    missing: list[str] = []
    for table, columns in REQUIRED_COLUMNS.items():
        rows = conn.execute(f'PRAGMA table_info("{table}")').fetchall()
        existing = {row["name"] for row in rows}
        if not existing:
            missing.append(f"表 {table}")
            continue
        for column in columns:
            if column not in existing:
                missing.append(f"{table}.{column}")
    if missing:
        raise SchemaMismatchError(
            "自有题库结构不匹配，缺少："
            + "、".join(missing)
            + "。请先备份题库文件，再重新初始化或升级。"
        )


def find_user(conn: sqlite3.Connection, email: str) -> dict[str, Any] | None:
    if not email or not email.strip():
        return None
    row = conn.execute(
        "SELECT id, email, name, educationStage, masteryThreshold FROM User"
        " WHERE lower(email) = lower(?)",
        (email.strip(),),
    ).fetchone()
    return dict(row) if row else None


def fetch_questions(conn: sqlite3.Connection, user_id: str) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT e.id, e.shortId, e.seqNo, e.questionText, e.answerText, e.analysis,
               e.wrongAnswerText, e.mistakeAnalysis, e.mistakeStatus, e.difficultyStars,
               e.questionType, e.source, e.masteryLevel, e.masteryProbability, e.masterySource,
               e.masteryEvaluatedAt, e.nextReviewAt, e.reviewStage,
               e.createdAt, e.updatedAt,
               s.name AS subjectName, s.subjectKey AS subjectKey
        FROM ErrorItem e
        LEFT JOIN Subject s ON s.id = e.subjectId
        WHERE e.userId = ?
        ORDER BY e.createdAt
        """,
        (user_id,),
    ).fetchall()
    return [dict(row) for row in rows]


def fetch_tags(conn: sqlite3.Connection) -> dict[str, list[str]]:
    rows = conn.execute(
        """
        SELECT l.A AS errorItemId, t.name AS name
        FROM "_ErrorItemToKnowledgeTag" l
        JOIN KnowledgeTag t ON t.id = l.B
        ORDER BY t.name
        """
    ).fetchall()
    result: dict[str, list[str]] = {}
    for row in rows:
        result.setdefault(row["errorItemId"], []).append(row["name"])
    return result


def fetch_practice(conn: sqlite3.Connection) -> dict[str, list[dict[str, Any]]]:
    rows = conn.execute(
        """
        SELECT id, errorItemId, result, difficulty, source, score, createdAt
        FROM PracticeRecord
        WHERE errorItemId IS NOT NULL
        ORDER BY createdAt
        """
    ).fetchall()
    result: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        result.setdefault(row["errorItemId"], []).append(dict(row))
    return result


def fetch_exam_scores(conn: sqlite3.Connection) -> dict[str, float]:
    rows = conn.execute(
        """
        SELECT errorItemId, MAX(score) AS score
        FROM ExamQuestion
        WHERE errorItemId IS NOT NULL AND score IS NOT NULL
        GROUP BY errorItemId
        """
    ).fetchall()
    return {row["errorItemId"]: float(row["score"]) for row in rows}
