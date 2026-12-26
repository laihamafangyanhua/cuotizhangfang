from __future__ import annotations

import time
from pathlib import Path
from typing import Any, Callable

from .causes import CAUSE_GROUP, CAUSES
from .config import Config
from .local_db import LOCAL_USER_EMAIL
from .ledger_db import LedgerDB
from .llm_client import LlmError
from .schema import connect_ro, fetch_questions, fetch_tags, find_user
from .subjects import enabled_subjects, is_subject_allowed
from .util import JsonLogger, now_iso

CLASSIFIER_VERSION = 1
PROMPT_FILE = Path(__file__).resolve().parents[1] / "prompts" / "classify.md"


class ClassifierError(Exception):
    """判因任务的前置条件不满足（配置、账号等）。"""


class Classifier:
    """外挂 2：新题 → DeepSeek 复核答案 + 五类判因 → question_meta；低置信/不一致/无痕迹 → 待核。"""

    def __init__(
        self,
        config: Config,
        ledger: LedgerDB,
        chat: Callable[[str, str], dict[str, Any]],
        logger: JsonLogger | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ):
        self.config = config
        self.ledger = ledger
        self.chat = chat
        self.logger = logger or JsonLogger(None)
        self.sleep = sleep

        self.prompt = PROMPT_FILE.read_text(encoding="utf-8").strip()
        self.tz = str(config.student("timezone", "Asia/Shanghai"))
        self.student_email = str(config.student("student_email", "") or "") or LOCAL_USER_EMAIL
        self.threshold = float(config.get("classifier", "confidence_threshold", 0.6))
        self.max_per_run = int(config.get("classifier", "max_per_run", 50))
        self.model = str(config.get("classifier", "model", ""))
        self.max_attempts = 2
        # 设置里关掉的学科不再送判因（省额度，也和看板/导出口径一致）
        self.enabled_subjects = enabled_subjects(config)

    def run_once(self) -> dict[str, int]:
        if not self.student_email.strip():
            raise ClassifierError("未配置 [student].student_email")
        started = now_iso(self.tz)
        stats = {"candidates": 0, "classified": 0, "needs_review": 0, "failed": 0}

        conn = connect_ro(self.config.path("questions_db"))
        try:
            user = find_user(conn, self.student_email)
            if not user:
                raise ClassifierError(f"找不到账号：{self.student_email}")
            questions = fetch_questions(conn, str(user["id"]))
            tags = fetch_tags(conn)
        finally:
            conn.close()

        versions = self.ledger.meta_versions()
        candidates = [q for q in questions if self._is_candidate(q, versions)]
        stats["candidates"] = len(candidates)

        for question in candidates[: self.max_per_run]:
            result = self._classify_one(question, tags.get(question["id"], []))
            if result is None:
                stats["failed"] += 1
                continue
            self.ledger.upsert_meta(question["id"], **result)
            stats["classified"] += 1
            if result["needs_review"]:
                stats["needs_review"] += 1

        self.ledger.record_run("classify", started, now_iso(self.tz), True, stats)
        return stats

    # ---- 筛选 ----

    @staticmethod
    def _is_chinese(question: dict[str, Any]) -> bool:
        return question.get("subjectKey") == "chinese" or "语文" in str(
            question.get("subjectName") or ""
        )

    def _is_candidate(self, question: dict[str, Any], versions: dict[str, int]) -> bool:
        if not str(question.get("questionText") or "").strip():
            return False
        if self._is_chinese(question):
            return False
        if not is_subject_allowed(question.get("subjectName"), self.enabled_subjects):
            return False
        return versions.get(question["id"], 0) < CLASSIFIER_VERSION

    # ---- 单题 ----

    def _classify_one(self, question: dict[str, Any], tags: list[str]) -> dict[str, Any] | None:
        message = self._build_user_message(question, tags)
        last_error = ""
        for attempt in range(1, self.max_attempts + 1):
            try:
                raw = self.chat(self.prompt, message)
            except LlmError as exc:
                last_error = str(exc)
                self.logger.warning(
                    "classifier.llm_error",
                    error_item_id=question["id"],
                    attempt=attempt,
                    error=last_error[:200],
                )
                if attempt < self.max_attempts:
                    self.sleep(2.0)
                continue
            if isinstance(raw, dict):
                return self._normalize(question, raw)
            last_error = "模型返回不是 JSON 对象"
        self.logger.error(
            "classifier.gave_up",
            error_item_id=question["id"],
            error=last_error[:200],
        )
        return None

    def _build_user_message(self, question: dict[str, Any], tags: list[str]) -> str:
        def cut(value: Any, limit: int) -> str:
            text = str(value or "").strip()
            if not text:
                return "（无）"
            return text if len(text) <= limit else text[:limit] + "…（截断）"

        return "\n\n".join(
            [
                f"题目：\n{cut(question.get('questionText'), 6000)}",
                f"参考答案：\n{cut(question.get('answerText'), 2000)}",
                f"解析：\n{cut(question.get('analysis'), 3000)}",
                f"学生错答：\n{cut(question.get('wrongAnswerText'), 2000)}",
                f"学生错因分析：\n{cut(question.get('mistakeAnalysis'), 2000)}",
                f"作答状态：{question.get('mistakeStatus') or 'unknown'}",
                f"知识点：{'、'.join(tags) if tags else '（无）'}",
            ]
        )

    def _normalize(self, question: dict[str, Any], raw: dict[str, Any]) -> dict[str, Any]:
        cause = str(raw.get("cause") or "unknown").strip().lower()
        if cause not in CAUSES:
            cause = "unknown"

        wrong_step = raw.get("wrong_step")
        wrong_step_text = str(wrong_step).strip() if wrong_step not in (None, "") else None
        if wrong_step_text:
            wrong_step_text = wrong_step_text[:80]

        answer_agrees = raw.get("answer_agrees")
        answer_agrees = answer_agrees if isinstance(answer_agrees, bool) else None

        try:
            confidence = float(raw.get("confidence", 0.0))
        except (TypeError, ValueError):
            confidence = 0.0
        confidence = max(0.0, min(1.0, confidence))

        needs_review = bool(raw.get("needs_review", False))
        reason = str(raw.get("reason") or "").strip()[:200]

        # 有学生错答/批注最佳；拍照录入的题往往只有题干+参考答案/解析，
        # 此时也允许模型依据题目与解析判因，但证据不足时应降低置信度、交待核。
        has_evidence = bool(
            str(question.get("wrongAnswerText") or "").strip()
            or str(question.get("mistakeAnalysis") or "").strip()
            or str(question.get("answerText") or "").strip()
            or str(question.get("analysis") or "").strip()
        )
        if not has_evidence:
            cause = "unknown"
            needs_review = True
            reason = "既无作答痕迹也无答案/解析，需人工判因"
        elif answer_agrees is None:
            needs_review = True
            reason = reason or "模型未返回答案对照结果"

        if answer_agrees is False:
            needs_review = True
        if confidence < self.threshold:
            needs_review = True
        if cause == "unknown":
            needs_review = True

        return {
            "cause": cause,
            "cause_group": CAUSE_GROUP[cause],
            "wrong_step": wrong_step_text,
            "confidence": confidence,
            "answer_agrees": None if answer_agrees is None else int(answer_agrees),
            "needs_review": 1 if needs_review else 0,
            "review_reason": (reason or "需人工核对") if needs_review else None,
            "classifier_version": CLASSIFIER_VERSION,
            "model": self.model,
        }
