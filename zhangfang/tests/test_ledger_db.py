import tempfile
import unittest
from pathlib import Path

from zhangfang.ledger_db import LedgerDB


class LedgerDBTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.db = LedgerDB(Path(self._tmp.name) / "ledger.db")

    def tearDown(self):
        self.db.close()
        self._tmp.cleanup()

    def test_seen_lifecycle(self):
        sha = "a" * 64
        self.assertTrue(self.db.create_seen(sha, "q1.jpg"))
        self.assertFalse(self.db.create_seen(sha, "q1.jpg"))
        row = self.db.get_seen(sha)
        self.assertEqual(row["status"], "pending")
        self.assertEqual(row["attempts"], 0)

        self.db.update_seen(sha, status="imported", error_item_id="e1", attempts=1)
        row = self.db.get_seen(sha)
        self.assertEqual(row["status"], "imported")
        self.assertEqual(row["error_item_id"], "e1")
        self.assertEqual(self.db.list_seen_by_status("imported")[0]["sha256"], sha)

        with self.assertRaises(ValueError):
            self.db.update_seen(sha, bogus=1)

    def test_kv_and_runs(self):
        self.assertIsNone(self.db.kv_get("last"))
        self.db.kv_set("last", {"week": "2026-W52"})
        self.assertEqual(self.db.kv_get("last"), {"week": "2026-W52"})

        self.db.record_run("watch", "t0", "t1", True, {"seen": 2})
        runs = self.db.recent_runs()
        self.assertEqual(runs[0]["kind"], "watch")
        self.assertEqual(runs[0]["ok"], 1)
        self.assertIn('"seen": 2', runs[0]["stats"])


if __name__ == "__main__":
    unittest.main()
