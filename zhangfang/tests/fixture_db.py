import sqlite3
from pathlib import Path

from zhangfang.schema import REQUIRED_COLUMNS


def create_fixture_db(path: Path, drop: tuple[str, str] | None = None) -> None:
    """最小自有题库：只建只读查询依赖的列，并塞一条物理错题。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path))
    try:
        for table, columns in REQUIRED_COLUMNS.items():
            cols = [c for c in columns if not (drop and drop[0] == table and drop[1] == c)]
            if not cols:
                continue
            conn.execute(
                f'CREATE TABLE "{table}" (' + ", ".join(f'"{c}" TEXT' for c in cols) + ")"
            )
        if drop:
            conn.commit()
            return
        conn.execute(
            'INSERT INTO "User" (id, email, name, educationStage, masteryThreshold) VALUES (?,?,?,?,?)',
            ("u1", "didi@example.com", "弟弟", "senior_high", 50),
        )
        conn.execute(
            'INSERT INTO "Subject" (id, name, stage, subjectKey, userId) VALUES (?,?,?,?,?)',
            ("s1", "物理", "senior_high", "physics", "u1"),
        )
        conn.execute(
            'INSERT INTO "ErrorItem" (id, shortId, seqNo, userId, subjectId, questionText, answerText,'
            " analysis, wrongAnswerText, mistakeAnalysis, mistakeStatus, difficultyStars, questionType,"
            " source, masteryLevel, masteryProbability, masteryEvaluatedAt, nextReviewAt, reviewStage,"
            " createdAt, updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                "e1", "Ab3xY9", 1000, "u1", "s1", "题干", "答案", "解析", "错答", "分析",
                "wrong_attempt", 3, "calculation", "扫描王", 1, 0.4, None, None, 0,
                "2026-12-20T10:00:00Z", "2026-12-20T10:00:00Z",
            ),
        )
        conn.execute(
            'INSERT INTO "KnowledgeTag" (id, name, subject, parentId, tagSet) VALUES (?,?,?,?,?)',
            ("t1", "电磁感应", "physics", None, "default"),
        )
        conn.execute('INSERT INTO "_ErrorItemToKnowledgeTag" (A, B) VALUES (?,?)', ("e1", "t1"))
        conn.execute(
            'INSERT INTO "PracticeRecord" (id, errorItemId, result, difficulty, source, score, createdAt)'
            " VALUES (?,?,?,?,?,?,?)",
            ("p1", "e1", "wrong", "hard", "review", None, "2026-12-21T10:00:00Z"),
        )
        conn.execute('INSERT INTO "ExamQuestion" (errorItemId, score) VALUES (?,?)', ("e1", "6"))
        conn.commit()
    finally:
        conn.close()


def insert_question(
    path: Path,
    error_item_id: str,
    *,
    subject_id: str = "s1",
    question_text: str = "题干",
    wrong_answer: str | None = "错答",
    mistake_analysis: str | None = "分析",
    seq_no: int = 1001,
    created_at: str = "2026-12-21T10:00:00Z",
) -> None:
    conn = sqlite3.connect(str(path))
    try:
        conn.execute(
            'INSERT INTO "ErrorItem" (id, shortId, seqNo, userId, subjectId, questionText, answerText,'
            " analysis, wrongAnswerText, mistakeAnalysis, mistakeStatus, difficultyStars, questionType,"
            " source, masteryLevel, masteryProbability, masteryEvaluatedAt, nextReviewAt, reviewStage,"
            " createdAt, updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                error_item_id, error_item_id[:6], seq_no, "u1", subject_id, question_text, "答案",
                "解析", wrong_answer, mistake_analysis, "wrong_attempt", 3, "calculation",
                "扫描王", 0, None, None, None, 0,
                created_at, created_at,
            ),
        )
        conn.commit()
    finally:
        conn.close()


def insert_subject(path: Path, subject_id: str, name: str, subject_key: str) -> None:
    conn = sqlite3.connect(str(path))
    try:
        conn.execute(
            'INSERT INTO "Subject" (id, name, stage, subjectKey, userId) VALUES (?,?,?,?,?)',
            (subject_id, name, "senior_high", subject_key, "u1"),
        )
        conn.commit()
    finally:
        conn.close()
