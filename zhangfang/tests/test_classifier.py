import tempfile
import unittest
from pathlib import Path

from fixture_db import create_fixture_db, insert_question, insert_subject
from zhangfang.classifier import Classifier
from zhangfang.config import Config, render_config
from zhangfang.ledger_db import LedgerDB
from zhangfang.llm_client import LlmError


class FakeChat:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def __call__(self, system, user):
        self.calls.append((system, user))
        if not self.responses:
            raise AssertionError("FakeChat 响应耗尽")
        item = self.responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def answer(cause="reading", confidence=0.82, agrees=True, review=False, reason="错答中方向判断反了"):
    return {
        "cause": cause,
        "wrong_step": "漏看‘光滑’条件",
        "answer_agrees": agrees,
        "confidence": confidence,
        "needs_review": review,
        "reason": reason,
    }


class ClassifierTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        config_path = self.tmp / "config.toml"
        config_path.write_text(render_config(str(self.tmp)), encoding="utf-8")
        self.cfg = Config.load(config_path)
        self.cfg.raw["student"]["student_email"] = "didi@example.com"
        self.cfg.raw["classifier"]["confidence_threshold"] = 0.6
        self.cfg.raw["classifier"]["max_per_run"] = 50
        self.db_path = self.cfg.path("questions_db")
        create_fixture_db(self.db_path)
        self.ledger = LedgerDB(self.cfg.path("ledger_db"))

    def tearDown(self):
        self.ledger.close()
        self._tmp.cleanup()

    def _classifier(self, chat):
        return Classifier(self.cfg, self.ledger, chat, sleep=lambda seconds: None)

    def test_normal_and_idempotent(self):
        chat = FakeChat([answer()])
        classifier = self._classifier(chat)
        stats = classifier.run_once()
        self.assertEqual(stats, {"candidates": 1, "classified": 1, "needs_review": 0, "failed": 0})

        meta = self.ledger.get_meta("e1")
        self.assertEqual(meta["cause"], "reading")
        self.assertEqual(meta["cause_group"], "unstable")
        self.assertEqual(meta["needs_review"], 0)
        self.assertEqual(meta["answer_agrees"], 1)
        self.assertAlmostEqual(meta["confidence"], 0.82)
        self.assertEqual(meta["wrong_step"], "漏看‘光滑’条件")
        self.assertIsNone(meta["review_reason"])
        self.assertEqual(meta["classifier_version"], 1)
        self.assertEqual(len(chat.calls), 1)
        self.assertIn("学生错答", chat.calls[0][1])
        self.assertIn("电磁感应", chat.calls[0][1])

        again = classifier.run_once()
        self.assertEqual(again["candidates"], 0)
        self.assertEqual(len(chat.calls), 1)

    def test_no_evidence_forces_unknown_and_review(self):
        insert_question(self.db_path, "e2", wrong_answer=None, mistake_analysis=None, seq_no=1002, created_at="2026-12-21T10:00:00Z")
        import sqlite3
        conn = sqlite3.connect(str(self.db_path))
        conn.execute('UPDATE "ErrorItem" SET answerText = NULL, analysis = NULL WHERE id = ?', ("e2",))
        conn.commit()
        conn.close()
        chat = FakeChat([answer(), answer(cause="concept", confidence=0.9, review=False)])
        stats = self._classifier(chat).run_once()
        self.assertEqual(stats["classified"], 2)
        self.assertEqual(stats["needs_review"], 1)

        meta = self.ledger.get_meta("e2")
        self.assertEqual(meta["cause"], "unknown")
        self.assertEqual(meta["cause_group"], "unknown")
        self.assertEqual(meta["needs_review"], 1)
        self.assertEqual(meta["review_reason"], "既无作答痕迹也无答案/解析，需人工判因")

    def test_photo_question_with_answer_only_can_be_classified(self):
        insert_question(self.db_path, "e3", wrong_answer=None, mistake_analysis=None, seq_no=1003, created_at="2026-12-21T10:00:00Z")
        chat = FakeChat([answer(), answer(cause="concept", confidence=0.75, review=False)])
        stats = self._classifier(chat).run_once()
        self.assertEqual(stats["classified"], 2)
        meta = self.ledger.get_meta("e3")
        self.assertEqual(meta["cause"], "concept")
        self.assertEqual(meta["needs_review"], 0)

    def test_low_confidence_marks_review(self):
        chat = FakeChat([answer(confidence=0.4, review=False, reason="把握不大")])
        self._classifier(chat).run_once()
        meta = self.ledger.get_meta("e1")
        self.assertEqual(meta["cause"], "reading")
        self.assertEqual(meta["needs_review"], 1)
        self.assertEqual(meta["review_reason"], "把握不大")

    def test_answer_disagrees_marks_review(self):
        chat = FakeChat([answer(agrees=False, confidence=0.9, review=False)])
        self._classifier(chat).run_once()
        meta = self.ledger.get_meta("e1")
        self.assertEqual(meta["answer_agrees"], 0)
        self.assertEqual(meta["needs_review"], 1)

    def test_unknown_cause_is_normalized(self):
        chat = FakeChat([answer(cause="careless", confidence=0.9, review=False)])
        self._classifier(chat).run_once()
        meta = self.ledger.get_meta("e1")
        self.assertEqual(meta["cause"], "unknown")
        self.assertEqual(meta["needs_review"], 1)

    def test_chinese_is_skipped(self):
        insert_subject(self.db_path, "s2", "语文", "chinese")
        insert_question(self.db_path, "e6", subject_id="s2", seq_no=1006, created_at="2026-12-22T10:00:00Z")
        chat = FakeChat([answer()])
        stats = self._classifier(chat).run_once()
        self.assertEqual(stats["candidates"], 1)
        self.assertEqual(len(chat.calls), 1)
        self.assertIsNone(self.ledger.get_meta("e6"))

    def test_disabled_subject_is_skipped(self):
        self.cfg.raw["student"]["enabled_subjects"] = ["数学"]
        chat = FakeChat([answer()])
        stats = self._classifier(chat).run_once()
        self.assertEqual(stats["candidates"], 0)
        self.assertEqual(len(chat.calls), 0)
        self.assertIsNone(self.ledger.get_meta("e1"))

    def test_llm_failure_leaves_no_meta_for_retry(self):
        chat = FakeChat([LlmError("timeout"), LlmError("timeout")])
        stats = self._classifier(chat).run_once()
        self.assertEqual(stats, {"candidates": 1, "classified": 0, "needs_review": 0, "failed": 1})
        self.assertIsNone(self.ledger.get_meta("e1"))
        self.assertEqual(len(chat.calls), 2)

        retry_chat = FakeChat([answer()])
        stats = self._classifier(retry_chat).run_once()
        self.assertEqual(stats["classified"], 1)


if __name__ == "__main__":
    unittest.main()
