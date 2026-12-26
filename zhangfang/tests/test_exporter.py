import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fixture_db import create_fixture_db, insert_question, insert_subject
from zhangfang.config import Config, render_config
from zhangfang.exporter import Exporter, ExporterError, status_of
from zhangfang.ledger_db import LedgerDB

TZ = timezone(timedelta(hours=8))
NOW = datetime(2026, 12, 25, 20, 0, tzinfo=TZ)


class StatusTest(unittest.TestCase):
    def test_status_rules(self):
        self.assertEqual(status_of({}, 0, 50), "new")
        self.assertEqual(status_of({"masteryProbability": 0.4}, 1, 50), "reviewing")
        self.assertEqual(status_of({"masteryProbability": 0.6}, 1, 50), "mastered")
        self.assertEqual(status_of({"masterySource": "manual", "masteryLevel": 2}, 0, 50), "mastered")
        self.assertEqual(status_of({"masterySource": "manual", "masteryLevel": 0}, 3, 50), "new")


class ExporterTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        config_path = self.tmp / "config.toml"
        config_path.write_text(render_config(str(self.tmp)), encoding="utf-8")
        self.cfg = Config.load(config_path)
        self.cfg.raw["student"]["student_email"] = "didi@example.com"
        self.db_path = self.cfg.path("questions_db")
        create_fixture_db(self.db_path)
        insert_question(self.db_path, "e2", seq_no=1002, created_at="2026-12-22T10:00:00Z")
        insert_subject(self.db_path, "s2", "语文", "chinese")
        insert_question(
            self.db_path, "e3", subject_id="s2", seq_no=1003, created_at="2026-12-23T10:00:00Z"
        )
        self.ledger = LedgerDB(self.cfg.path("ledger_db"))
        self.ledger.upsert_meta(
            "e1",
            cause="reading",
            cause_group="unstable",
            wrong_step="漏看条件",
            confidence=0.82,
            answer_agrees=1,
            needs_review=0,
            review_reason=None,
            classifier_version=1,
            model="deepseek-flash",
        )
        self.ledger.create_seen("b" * 64, "q2.jpg")
        self.ledger.update_seen("b" * 64, status="imported", error_item_id="e2",
                                archive_path=str(self.cfg.path("photos") / "2026-12" / "e2.jpg"))

    def tearDown(self):
        self.ledger.close()
        self._tmp.cleanup()

    def test_run_once_writes_shared_folder(self):
        exporter = Exporter(self.cfg, self.ledger, now=NOW)
        stats = exporter.run_once()
        self.assertEqual(stats, {"questions": 3, "weakPoints": 0, "needsReview": 1, "week": "2026-W52"})

        shared = self.cfg.path("shared")
        for name in ("ledger.json", "账本.md", "薄弱点汇总.md", "待核清单.md", "周报-2026-W52.md"):
            self.assertTrue((shared / name).exists(), name)

        data = json.loads((shared / "ledger.json").read_text(encoding="utf-8"))
        self.assertEqual(data["schema"], "zhangfang-ledger")
        self.assertEqual(data["version"], 1)
        self.assertEqual(data["counts"], {"total": 3, "new": 2, "reviewing": 1, "mastered": 0, "needsReview": 1})
        by_id = {item["id"]: item for item in data["questions"]}

        e1 = by_id["e1"]
        self.assertEqual(e1["cause"], "reading")
        self.assertEqual(e1["causeGroup"], "unstable")
        self.assertFalse(e1["needsReview"])
        self.assertEqual(e1["status"], "reviewing")
        self.assertAlmostEqual(e1["mastery"], 0.4)
        self.assertEqual(e1["difficulty"], 3)
        self.assertEqual(e1["score"], 6.0)
        self.assertEqual(e1["tags"], ["电磁感应"])
        self.assertAlmostEqual(e1["confidence"], 0.82)
        self.assertIsNone(e1["reviewReason"])
        self.assertEqual(len(e1["attempts"]), 1)
        self.assertEqual(e1["attempts"][0]["result"], "wrong")

        e2 = by_id["e2"]
        self.assertEqual(e2["cause"], "unknown")
        self.assertTrue(e2["needsReview"])
        self.assertEqual(e2["reviewReason"], "尚未判因")
        self.assertEqual(e2["status"], "new")
        self.assertIsNone(e2["mastery"])  # 没有作答记录不再伪造 0.2
        self.assertIsNone(e2["confidence"])

        self.assertEqual(by_id["e3"]["subject"], "语文")

        ledger_md = (shared / "账本.md").read_text(encoding="utf-8")
        self.assertIn("## 物理（2 题）", ledger_md)
        self.assertIn("## 语文（1 题）", ledger_md)
        self.assertIn("#1000", ledger_md)
        self.assertIn("审题漏条件", ledger_md)
        self.assertIn("（待核）", ledger_md)

        review_md = (shared / "待核清单.md").read_text(encoding="utf-8")
        self.assertIn("尚未判因", review_md)
        self.assertIn("photos/2026-12/e2.jpg", review_md)
        self.assertNotIn("e1", review_md)

        weak_md = (shared / "薄弱点汇总.md").read_text(encoding="utf-8")
        self.assertIn("错因画像", weak_md)
        self.assertIn("不稳（计算 / 审题）：1 题", weak_md)
        self.assertIn("未判定：2 题", weak_md)
        self.assertIn("暂无样本 ≥5 题的知识点", weak_md)

        weekly_md = (shared / "周报-2026-W52.md").read_text(encoding="utf-8")
        self.assertIn("# 周报 2026-W52（2026-12-21 ~ 2026-12-27）", weekly_md)
        self.assertIn("本周新增：1 题", weekly_md)

        # 再跑一次结果一致
        stats2 = exporter.run_once()
        self.assertEqual(stats2, stats)

    def test_disabled_subjects_are_filtered_and_enabled_list_is_exported(self):
        self.cfg.raw["student"]["enabled_subjects"] = ["物理"]
        exporter = Exporter(self.cfg, self.ledger, now=NOW)
        data = exporter.build_ledger()
        self.assertEqual(data["enabledSubjects"], ["物理"])
        self.assertEqual(len(data["allSubjects"]), 9)
        self.assertEqual([q["id"] for q in data["questions"]], ["e1", "e2"])
        self.assertNotIn("e3", [q["id"] for q in data["questions"]])

        stats = exporter.run_once()
        self.assertEqual(stats["questions"], 2)
        saved = json.loads((self.cfg.path("shared") / "ledger.json").read_text(encoding="utf-8"))
        self.assertEqual(saved["enabledSubjects"], ["物理"])
        self.assertEqual([q["id"] for q in saved["questions"]], ["e1", "e2"])
        ledger_md = (self.cfg.path("shared") / "账本.md").read_text(encoding="utf-8")
        self.assertIn("## 物理（2 题）", ledger_md)
        self.assertNotIn("语文", ledger_md)

    def test_missing_main_db_raises_exporter_error(self):
        self.cfg.raw["paths"]["questions_db"] = "data/nope.db"
        with self.assertRaises(ExporterError):
            Exporter(self.cfg, self.ledger, now=NOW).build_ledger()


if __name__ == "__main__":
    unittest.main()
