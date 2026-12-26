import sqlite3
import tempfile
import unittest
from pathlib import Path

from fixture_db import create_fixture_db
from zhangfang.schema import (
    SchemaMismatchError,
    assert_schema,
    connect_ro,
    fetch_exam_scores,
    fetch_practice,
    fetch_questions,
    fetch_tags,
    find_user,
)


class SchemaTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self._tmp.name)
        self.db_path = self.dir / "questions.db"
        create_fixture_db(self.db_path)

    def tearDown(self):
        self._tmp.cleanup()

    def test_schema_and_queries(self):
        conn = connect_ro(self.db_path)
        try:
            assert_schema(conn)
            user = find_user(conn, "DIDI@example.com")
            self.assertEqual(user["id"], "u1")
            questions = fetch_questions(conn, "u1")
            self.assertEqual(len(questions), 1)
            self.assertEqual(questions[0]["subjectName"], "物理")
            self.assertEqual(questions[0]["subjectKey"], "physics")
            self.assertEqual(fetch_tags(conn), {"e1": ["电磁感应"]})
            practice = fetch_practice(conn)
            self.assertEqual(practice["e1"][0]["result"], "wrong")
            self.assertEqual(fetch_exam_scores(conn), {"e1": 6.0})
        finally:
            conn.close()

    def test_query_only_blocks_writes(self):
        conn = connect_ro(self.db_path)
        try:
            with self.assertRaises(sqlite3.OperationalError):
                conn.execute('UPDATE "ErrorItem" SET questionText = ? WHERE id = ?', ("x", "e1"))
        finally:
            conn.close()

    def test_missing_column(self):
        broken = self.dir / "broken.db"
        create_fixture_db(broken, drop=("ErrorItem", "mistakeAnalysis"))
        conn = connect_ro(broken)
        try:
            with self.assertRaises(SchemaMismatchError) as ctx:
                assert_schema(conn)
            self.assertIn("ErrorItem.mistakeAnalysis", str(ctx.exception))
        finally:
            conn.close()

    def test_missing_file(self):
        with self.assertRaises(FileNotFoundError):
            connect_ro(self.dir / "nope.db")


if __name__ == "__main__":
    unittest.main()
