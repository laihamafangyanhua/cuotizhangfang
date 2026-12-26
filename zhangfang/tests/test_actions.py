import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fixture_db import create_fixture_db, insert_question
from zhangfang import local_db
from zhangfang.classifier import CLASSIFIER_VERSION
from zhangfang.cli import main
from zhangfang.config import Config, render_config
from zhangfang.exporter import Exporter
from zhangfang.ledger_db import LedgerDB
from zhangfang.local_db import LocalDbError
from zhangfang.review import ReviewError, apply_review
from zhangfang.schema import connect_ro, fetch_practice, fetch_questions

TZ = timezone(timedelta(hours=8))
NOW = datetime(2026, 12, 25, 20, 0, tzinfo=TZ)


def _make_config(tmp: Path) -> Config:
    path = tmp / "config.toml"
    path.write_text(render_config(str(tmp)), encoding="utf-8")
    return Config.load(path)


class PracticeEngineTest(unittest.TestCase):
    def test_add_practice_mastery_formula_and_review_schedule(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "questions.db"
            local_db.init_db(db)
            qid = local_db.save_imported(
                db, {"questionText": "电磁感应题", "subject": "物理", "tags": ["电磁感应"], "difficulty": 4},
                "c" * 40, "测试",
            )

            with self.assertRaises(LocalDbError):
                local_db.add_practice(db, qid, "maybe")
            with self.assertRaises(LocalDbError):
                local_db.add_practice(db, "q-not-exist", "correct")

            t0 = datetime(2026, 12, 20, 10, 0, tzinfo=TZ)

            def attempt(result, minutes):
                return local_db.add_practice(
                    db, qid, result, now=(t0 + timedelta(minutes=minutes)).isoformat(timespec="seconds")
                )

            first = attempt("correct", 0)
            self.assertEqual(first["practiceCount"], 1)
            self.assertEqual(first["correctCount"], 1)
            self.assertAlmostEqual(first["mastery"], 2.6 / 9, places=4)
            self.assertEqual(first["status"], "reviewing")
            self.assertEqual(first["reviewStage"], 1)
            self.assertEqual(first["nextReviewAt"], "2026-12-21T10:00:00+08:00")

            fourth = None
            for i in range(2, 5):
                fourth = attempt("correct", i)
            self.assertAlmostEqual(fourth["mastery"], 5.6 / 12, places=4)
            self.assertEqual(fourth["status"], "reviewing")  # 4 次做对还差一点
            self.assertEqual(fourth["reviewStage"], 4)
            self.assertEqual(fourth["nextReviewAt"], "2027-01-03T10:04:00+08:00")  # 12-20 10:04 + 14 天

            fifth = attempt("correct", 5)
            self.assertGreater(fifth["mastery"], 0.5)
            self.assertAlmostEqual(fifth["mastery"], 6.6 / 13, places=4)
            self.assertEqual(fifth["status"], "mastered")
            self.assertEqual(fifth["reviewStage"], 5)
            self.assertEqual(fifth["nextReviewAt"], "2027-01-19T10:05:00+08:00")  # 12-20 10:05 + 30 天

            conn = connect_ro(db)
            try:
                row = fetch_questions(conn, "local")[0]
                records = fetch_practice(conn)[qid]
            finally:
                conn.close()
            self.assertEqual(row["masterySource"], "practice")
            self.assertEqual(row["masteryLevel"], "2")
            self.assertAlmostEqual(float(row["masteryProbability"]), 6.6 / 13, places=4)
            self.assertEqual(row["masteryEvaluatedAt"], "2026-12-20T10:05:00+08:00")
            self.assertEqual(row["reviewStage"], "5")
            self.assertEqual(len(records), 5)
            self.assertTrue(all(r["result"] == "correct" for r in records))
            self.assertTrue(all(r["source"] == "review" for r in records))
            self.assertTrue(all(r["id"].startswith("pr-") for r in records))

            wrong = attempt("wrong", 6)
            self.assertEqual(wrong["practiceCount"], 6)
            self.assertEqual(wrong["correctCount"], 5)
            self.assertAlmostEqual(wrong["mastery"], 6.6 / 14, places=4)
            self.assertEqual(wrong["status"], "reviewing")
            self.assertEqual(wrong["reviewStage"], 0)  # 做错归零
            self.assertEqual(wrong["nextReviewAt"], "2026-12-21T10:06:00+08:00")

    def test_five_correct_marks_mastered_in_export_and_weekly(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            cfg = _make_config(tmp_path)
            db = cfg.path("questions_db")
            local_db.init_db(db)
            qid = local_db.save_imported(
                db, {"questionText": "洛伦兹力题", "subject": "物理", "tags": ["磁场"]},
                "d" * 40, "测试",
            )
            for day in range(21, 26):
                local_db.add_practice(
                    db, qid, "correct", now=f"2026-12-{day}T10:00:00+08:00"
                )

            ledger = LedgerDB(cfg.path("ledger_db"))
            try:
                exporter = Exporter(cfg, ledger, now=NOW)
                stats = exporter.run_once()
            finally:
                ledger.close()
            self.assertEqual(stats["questions"], 1)
            data = json.loads((cfg.path("shared") / "ledger.json").read_text(encoding="utf-8"))
            self.assertEqual(data["counts"]["mastered"], 1)
            self.assertEqual(data["counts"]["new"], 0)
            item = data["questions"][0]
            self.assertEqual(item["status"], "mastered")
            self.assertAlmostEqual(item["mastery"], 6.6 / 13, places=3)
            self.assertEqual(item["practiceCount"], 5)
            self.assertEqual(item["correctCount"], 5)
            self.assertEqual(item["masteredAt"], "2026-12-25T10:00:00+08:00")
            self.assertEqual(data["weekly"]["graduated"], 1)
            self.assertEqual(data["weekly"]["added"], 1)
            ledger_md = (cfg.path("shared") / "账本.md").read_text(encoding="utf-8")
            self.assertIn("已毕业 1", ledger_md)


class ReviewTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.cfg = _make_config(self.tmp)
        self.cfg.raw["student"]["student_email"] = "didi@example.com"
        self.db_path = self.cfg.path("questions_db")
        create_fixture_db(self.db_path)
        insert_question(self.db_path, "e2", seq_no=1002, created_at="2026-12-21T10:00:00Z")
        self.ledger_path = self.cfg.path("ledger_db")
        self.ledger = LedgerDB(self.ledger_path)
        self.ledger.upsert_meta(
            "e1", cause="unknown", cause_group="unknown", confidence=0.2,
            needs_review=1, review_reason="低置信（0.20）", classifier_version=1, model="vision",
        )

    def tearDown(self):
        self.ledger.close()
        self._tmp.cleanup()

    def _export(self):
        ledger = LedgerDB(self.ledger_path)
        try:
            data, _computed, _cfg = Exporter(self.cfg, ledger, now=NOW).compute()
        finally:
            ledger.close()
        return {item["id"]: item for item in data["questions"]}, data

    def test_reclassify_moves_out_of_review_and_updates_cause_profile(self):
        result = apply_review(self.db_path, self.ledger_path, "e1", "cause", cause="calc", wrong_step="符号写反")
        self.assertFalse(result["needsReview"])
        self.assertEqual(result["cause"], "calc")
        self.assertEqual(result["causeGroup"], "unstable")

        meta = self.ledger.get_meta("e1")
        self.assertEqual(meta["cause"], "calc")
        self.assertEqual(meta["cause_group"], "unstable")
        self.assertEqual(meta["needs_review"], 0)
        self.assertIsNone(meta["review_reason"])
        self.assertEqual(meta["model"], "manual")
        self.assertAlmostEqual(meta["confidence"], 1.0)
        self.assertEqual(meta["wrong_step"], "符号写反")
        self.assertGreaterEqual(meta["classifier_version"], CLASSIFIER_VERSION)
        self.assertGreaterEqual(self.ledger.meta_versions()["e1"], CLASSIFIER_VERSION)  # 不会被自动判因重判

        by_id, data = self._export()
        self.assertFalse(by_id["e1"]["needsReview"])
        self.assertEqual(by_id["e1"]["cause"], "calc")
        self.assertEqual(by_id["e1"]["wrongStep"], "符号写反")
        self.assertAlmostEqual(by_id["e1"]["confidence"], 1.0)
        self.assertTrue(by_id["e2"]["needsReview"])  # 另一道仍待核
        self.assertEqual(data["counts"]["needsReview"], 1)

    def test_confirm_uses_existing_cause_and_requires_one(self):
        apply_review(self.db_path, self.ledger_path, "e1", "cause", cause="reading")
        confirmed = apply_review(self.db_path, self.ledger_path, "e1", "cause")
        self.assertEqual(confirmed["cause"], "reading")
        self.assertFalse(confirmed["needsReview"])

        with self.assertRaises(ReviewError) as ctx:
            apply_review(self.db_path, self.ledger_path, "e2", "cause")  # 无 meta 也无错因
        self.assertIn("五类错因", str(ctx.exception))

    def test_ignore_restore_and_validation(self):
        ignored = apply_review(self.db_path, self.ledger_path, "e2", "ignore")
        self.assertFalse(ignored["needsReview"])
        by_id, data = self._export()
        self.assertFalse(by_id["e2"]["needsReview"])
        self.assertEqual(by_id["e2"]["cause"], "unknown")
        self.assertEqual(by_id["e2"]["reviewReason"], None)
        self.assertEqual(data["counts"]["needsReview"], 1)  # 只剩 e1

        restored = apply_review(self.db_path, self.ledger_path, "e1", "restore")
        self.assertTrue(restored["needsReview"])
        self.assertEqual(restored["reviewReason"], "人工恢复待核")

        with self.assertRaises(ReviewError):
            apply_review(self.db_path, self.ledger_path, "e1", "delete")
        with self.assertRaises(ReviewError):
            apply_review(self.db_path, self.ledger_path, "e1", "cause", cause="careless")
        with self.assertRaises(ReviewError):
            apply_review(self.db_path, self.ledger_path, "nope", "ignore")


class ActionCliTest(unittest.TestCase):
    def _init(self, base: Path):
        config_path = base / "config.toml"
        with redirect_stdout(io.StringIO()):
            code = main(["--config", str(config_path), "init", "--root", str(base / "账房")])
        self.assertEqual(code, 0)
        cfg = Config.load(config_path)
        return config_path, cfg

    def _run_json(self, args):
        out = io.StringIO()
        err = io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = main(args)
        return code, json.loads(out.getvalue().strip()), err.getvalue()

    def test_practice_five_times_reaches_mastered(self):
        with tempfile.TemporaryDirectory() as tmp:
            config_path, cfg = self._init(Path(tmp))
            qid = local_db.save_imported(
                cfg.path("questions_db"),
                {"questionText": "受力分析题", "subject": "物理", "tags": ["牛顿定律"]},
                "e" * 40, "测试",
            )
            payload = None
            for _ in range(5):
                code, payload, _err = self._run_json(
                    ["--config", str(config_path), "practice", "--id", qid, "--result", "correct", "--json"]
                )
                self.assertEqual(code, 0)
                self.assertTrue(payload["ok"])
                self.assertEqual(payload["action"], "practice")
                self.assertEqual(payload["id"], qid)

            self.assertEqual(payload["question"]["status"], "mastered")
            self.assertGreater(payload["question"]["mastery"], 0.5)
            self.assertEqual(payload["question"]["practiceCount"], 5)
            self.assertEqual(payload["detail"]["reviewStage"], 5)
            self.assertEqual(payload["export"]["questions"], 1)
            ledger = json.loads((cfg.path("shared") / "ledger.json").read_text(encoding="utf-8"))
            self.assertEqual(ledger["weekly"]["graduated"], 1)

            # 再做错一次：状态掉回复习中
            code, wrong, _err = self._run_json(
                ["--config", str(config_path), "practice", "--id", qid, "--result", "wrong", "--json"]
            )
            self.assertEqual(code, 0)
            self.assertEqual(wrong["question"]["status"], "reviewing")
            self.assertLess(wrong["question"]["mastery"], 0.5)

    def test_review_cli_and_error_json(self):
        with tempfile.TemporaryDirectory() as tmp:
            config_path, cfg = self._init(Path(tmp))
            qid = local_db.save_imported(
                cfg.path("questions_db"),
                {"questionText": "化学平衡题", "subject": "化学", "tags": ["化学平衡"]},
                "f" * 40, "测试",
            )
            code, err_payload, _ = self._run_json(
                ["--config", str(config_path), "review", "--id", qid, "--action", "cause", "--json"]
            )
            self.assertEqual(code, 1)
            self.assertFalse(err_payload["ok"])
            self.assertIn("五类错因", err_payload["error"])

            code, payload, _ = self._run_json(
                [
                    "--config", str(config_path), "review", "--id", qid,
                    "--action", "cause", "--cause", "calc", "--wrong-step", "平衡常数写反", "--json",
                ]
            )
            self.assertEqual(code, 0)
            self.assertTrue(payload["ok"])
            self.assertFalse(payload["question"]["needsReview"])
            self.assertEqual(payload["question"]["cause"], "calc")
            self.assertEqual(payload["question"]["wrongStep"], "平衡常数写反")

            # 重新同步（run-once）后不再出现在待核
            with redirect_stdout(io.StringIO()):
                main(["--config", str(config_path), "export"])
            ledger = json.loads((cfg.path("shared") / "ledger.json").read_text(encoding="utf-8"))
            self.assertEqual(ledger["counts"]["needsReview"], 0)
            self.assertEqual(ledger["weekly"]["causeShift"][0]["cause"], "calc")

            code, payload, _ = self._run_json(
                ["--config", str(config_path), "review", "--id", qid, "--action", "ignore", "--json"]
            )
            self.assertEqual(code, 0)
            code, payload, _ = self._run_json(
                ["--config", str(config_path), "review", "--id", qid, "--action", "restore", "--json"]
            )
            self.assertEqual(code, 0)
            self.assertTrue(payload["question"]["needsReview"])

            code, missing, _ = self._run_json(
                ["--config", str(config_path), "practice", "--id", "q-nope", "--result", "correct", "--json"]
            )
            self.assertEqual(code, 1)
            self.assertFalse(missing["ok"])
            self.assertIn("找不到题目", missing["error"])

    def test_plain_text_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            config_path, cfg = self._init(Path(tmp))
            qid = local_db.save_imported(
                cfg.path("questions_db"), {"questionText": "题", "subject": "物理", "tags": []}, "1" * 40, "测试"
            )
            out = io.StringIO()
            with redirect_stdout(out):
                code = main(["--config", str(config_path), "practice", "--id", qid, "--result", "correct"])
            self.assertEqual(code, 0)
            self.assertIn("已记录作答", out.getvalue())


if __name__ == "__main__":
    unittest.main()
