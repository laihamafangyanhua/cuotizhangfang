import tempfile
import unittest
from pathlib import Path

from PIL import Image

from zhangfang import local_db
from zhangfang.config import Config, render_config
from zhangfang.ledger_db import LedgerDB
from zhangfang.schema import connect_ro, fetch_questions, fetch_tags
from zhangfang.util import sha256_file
from zhangfang.watcher import Watcher


class FakeOcr:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def recognize(self, data_url):
        self.calls.append(data_url)
        if not self.responses:
            raise AssertionError("FakeOcr 响应耗尽")
        item = self.responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def ok_parsed():
    return {
        "questionText": "导体棒向右切割磁感线，感应电流方向？",
        "answerText": "B",
        "analysis": "楞次定律",
        "subject": "物理",
        "tags": ["电磁感应", "楞次定律"],
        "difficulty": 3,
        "score": 6,
    }


def make_config(tmp: Path) -> Config:
    path = tmp / "config.toml"
    path.write_text(render_config(str(tmp)), encoding="utf-8")
    cfg = Config.load(path)
    cfg.raw["watcher"].update(
        {
            "debounce_seconds": 0,
            "max_retries": 2,
            "retry_cooldown_seconds": 0,
        }
    )
    local_db.init_db(cfg.path("questions_db"))
    return cfg


def make_png(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (40, 30), (255, 255, 255)).save(path)


class WatcherTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.cfg = make_config(self.tmp)
        self.ledger = LedgerDB(self.cfg.path("ledger_db"))

    def tearDown(self):
        self.ledger.close()
        self._tmp.cleanup()

    def _watcher(self, ocr, **kwargs):
        return Watcher(self.cfg, self.ledger, ocr, **kwargs)

    def test_force_stable_imports_on_first_scan_but_skips_part_files(self):
        cfg = make_config(self.tmp)
        cfg.raw["watcher"]["debounce_seconds"] = 5
        cfg_inbox = cfg.path("inbox")
        make_png(cfg_inbox / "photo.jpg")
        (cfg_inbox / "downloading.crdownload").write_bytes(b"partial")

        ocr = FakeOcr([ok_parsed()])
        watcher = Watcher(cfg, self.ledger, ocr)
        stats = watcher.scan_once(force_stable=True)
        self.assertEqual(stats["imported"], 1)
        self.assertFalse((cfg_inbox / "photo.jpg").exists(), "入库后原图应归档离开收件夹")
        self.assertTrue((cfg_inbox / "downloading.crdownload").exists(), "下载临时文件必须跳过")
        self.assertEqual(len(ocr.calls), 1)

    def test_import_success_and_archive(self):
        png = self.cfg.path("inbox") / "q1.png"
        make_png(png)
        sha = sha256_file(png)
        ocr = FakeOcr([ok_parsed()])

        stats = self._watcher(ocr, sleep=lambda s: None, clock=lambda: 0.0).scan_once()
        self.assertEqual(stats["imported"], 1)
        self.assertFalse(png.exists())

        archived = list(self.cfg.path("photos").rglob(f"{sha}.png"))
        self.assertEqual(len(archived), 1)
        qid = "q-" + sha[:16]
        row = self.ledger.get_seen(sha)
        self.assertEqual(row["status"], "imported")
        self.assertEqual(row["error_item_id"], qid)
        self.assertEqual(row["archive_path"], str(archived[0]))
        self.assertTrue(ocr.calls[0].startswith("data:image/jpeg;base64,"))

        # 自有题库里确实写入了题目与知识点标签
        conn = connect_ro(self.cfg.path("questions_db"))
        try:
            questions = fetch_questions(conn, "local")
            tags = fetch_tags(conn)
        finally:
            conn.close()
        self.assertEqual(questions[0]["id"], qid)
        self.assertIn("导体棒", questions[0]["questionText"])
        self.assertEqual(sorted(tags[qid]), ["楞次定律", "电磁感应"])

    def test_subject_whitelist_and_low_confidence_become_unclassified(self):
        self.cfg.raw["student"]["enabled_subjects"] = ["数学", "物理"]
        inbox = self.cfg.path("inbox")
        inbox.mkdir(parents=True, exist_ok=True)
        for idx, name in enumerate(("a.png", "b.png", "c.png")):
            Image.new("RGB", (40 + idx, 30), (255, 255, 255)).save(inbox / name)
        disabled = ok_parsed()
        disabled.update({"subject": "历史", "subjectConfidence": 0.95, "questionText": "历史题干", "tags": ["历史"]})
        low = ok_parsed()
        low.update({"subject": "数学", "subjectConfidence": 0.2, "questionText": "低把握题干", "tags": ["函数"]})
        good = ok_parsed()
        good.update({"subject": "数学", "subjectConfidence": 0.9, "questionText": "数学题干", "tags": ["函数"]})
        ocr = FakeOcr([disabled, low, good])
        watcher = self._watcher(ocr, sleep=lambda s: None, clock=lambda: 0.0)
        stats = watcher.scan_once()
        self.assertEqual(stats["imported"], 3)
        conn = connect_ro(self.cfg.path("questions_db"))
        try:
            qs = fetch_questions(conn, "local")
        finally:
            conn.close()
        by_text = {q["questionText"]: q for q in qs}
        # 未启用的「历史」绝不能被标成历史，只能落「未分类」
        self.assertEqual(by_text["历史题干"]["subjectName"], "未分类")
        self.assertEqual(by_text["历史题干"]["subjectKey"], "other")
        # 学科把握太低的也降为未分类
        self.assertEqual(by_text["低把握题干"]["subjectName"], "未分类")
        # 启用且把握高的正常归到数学
        self.assertEqual(by_text["数学题干"]["subjectName"], "数学")
        self.assertEqual(by_text["数学题干"]["subjectKey"], "math")

    def test_ocr_failure_retries_then_moves_to_failed(self):
        png = self.cfg.path("inbox") / "q1.png"
        make_png(png)
        sha = sha256_file(png)
        ocr = FakeOcr([RuntimeError("AI_TIMEOUT_ERROR"), RuntimeError("AI_TIMEOUT_ERROR")])

        watcher = self._watcher(ocr, sleep=lambda s: None, clock=lambda: 0.0)
        first = watcher.scan_once()
        self.assertEqual(first["pending"], 1)
        row = self.ledger.get_seen(sha)
        self.assertEqual(row["attempts"], 1)
        self.assertEqual(row["status"], "pending")

        second = watcher.scan_once()
        self.assertEqual(second["failed"], 1)
        row = self.ledger.get_seen(sha)
        self.assertEqual(row["attempts"], 2)
        self.assertEqual(row["status"], "failed")
        self.assertFalse(png.exists())
        self.assertTrue((self.cfg.path("failed") / f"{sha}.png").exists())

    def test_same_bytes_do_not_reimport(self):
        png = self.cfg.path("inbox") / "q1.png"
        make_png(png)
        payload = png.read_bytes()
        ocr = FakeOcr([ok_parsed()])

        watcher = self._watcher(ocr)
        self.assertEqual(watcher.scan_once()["imported"], 1)

        again = self.cfg.path("inbox") / "q2.png"
        again.write_bytes(payload)
        stats = watcher.scan_once()
        self.assertEqual(stats["imported"], 1)
        self.assertEqual(len(ocr.calls), 1)
        self.assertFalse(again.exists())

    def test_bad_image_moves_to_failed(self):
        bad = self.cfg.path("inbox") / "bad.jpg"
        bad.parent.mkdir(parents=True, exist_ok=True)
        bad.write_text("not an image", encoding="utf-8")
        sha = sha256_file(bad)
        ocr = FakeOcr([])

        stats = self._watcher(ocr).scan_once()
        self.assertEqual(stats["failed"], 1)
        self.assertEqual(self.ledger.get_seen(sha)["status"], "failed")
        self.assertTrue((self.cfg.path("failed") / f"{sha}.jpg").exists())
        self.assertEqual(ocr.calls, [])

    def test_empty_recognition_is_failure(self):
        png = self.cfg.path("inbox") / "q1.png"
        make_png(png)
        ocr = FakeOcr([{"questionText": "", "answerText": ""}])
        stats = self._watcher(ocr).scan_once()
        self.assertEqual(stats["pending"], 1)
        self.assertIn("没有识别出题干", self.ledger.get_seen(sha256_file(png))["last_error"])

    def test_pending_until_stable(self):
        png = self.cfg.path("inbox") / "q1.png"
        make_png(png)
        now = {"t": 0.0}
        ocr = FakeOcr([ok_parsed()])
        cfg = make_config(self.tmp)
        cfg.raw["watcher"]["debounce_seconds"] = 2
        watcher = Watcher(cfg, self.ledger, ocr, sleep=lambda s: None, clock=lambda: now["t"])

        first = watcher.scan_once()
        self.assertEqual(first["seen"], 0)
        self.assertEqual(first["pending"], 1)
        self.assertEqual(ocr.calls, [])

        now["t"] = 3.0
        second = watcher.scan_once()
        self.assertEqual(second["seen"], 1)
        self.assertEqual(second["imported"], 1)


if __name__ == "__main__":
    unittest.main()
