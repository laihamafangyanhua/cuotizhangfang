import tempfile
import unittest
from pathlib import Path

from zhangfang import local_db
from zhangfang.schema import connect_ro, fetch_questions, fetch_tags, find_user


class LocalDbTest(unittest.TestCase):
    def test_init_and_save_imported_idempotent(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "data" / "questions.db"
            local_db.init_db(db)
            local_db.init_db(db)  # 幂等

            parsed = {
                "questionText": "斜面摩擦力做功",
                "answerText": "A",
                "analysis": "受力分析",
                "subject": "物理",
                "tags": ["牛顿第二定律", "摩擦力"],
                "difficulty": 4,
            }
            qid = local_db.save_imported(db, parsed, "a" * 40, "错题账房-2026-12-25")
            self.assertEqual(qid, "q-" + "a" * 16)
            qid2 = local_db.save_imported(db, parsed, "a" * 40, "错题账房-2026-12-25")
            self.assertEqual(qid2, qid)

            conn = connect_ro(db)
            try:
                user = find_user(conn, local_db.LOCAL_USER_EMAIL)
                self.assertIsNotNone(user)
                qs = fetch_questions(conn, "local")
                tags = fetch_tags(conn)
            finally:
                conn.close()
            self.assertEqual(len(qs), 1)
            self.assertEqual(qs[0]["subjectName"], "物理")
            self.assertEqual(qs[0]["subjectKey"], "physics")
            self.assertEqual(sorted(tags[qid]), ["摩擦力", "牛顿第二定律"])

    def test_nine_subjects_seeded_and_unknown_subject_keeps_other_key(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "questions.db"
            local_db.init_db(db)
            conn = connect_ro(db)
            try:
                names = {r["name"] for r in conn.execute('SELECT name FROM "Subject"').fetchall()}
            finally:
                conn.close()
            self.assertEqual(
                names,
                {"语文", "数学", "英语", "物理", "化学", "生物", "政治", "历史", "地理"},
            )
            # 地理现在是九门之一，直接归到 geography
            qid = local_db.save_imported(db, {"questionText": "某题", "subject": "地理", "tags": []}, "b" * 40, "手动")
            conn = connect_ro(db)
            try:
                qs = fetch_questions(conn, "local")
            finally:
                conn.close()
            self.assertEqual(qs[0]["id"], qid)
            self.assertEqual(qs[0]["subjectName"], "地理")
            self.assertEqual(qs[0]["subjectKey"], "geography")

            # 九门之外的自定义学科仍能落库，subjectKey 记为 other
            local_db.save_imported(db, {"questionText": "综合题", "subject": "综合", "tags": []}, "c" * 40, "手动")
            conn = connect_ro(db)
            try:
                qs = fetch_questions(conn, "local")
            finally:
                conn.close()
            other = [q for q in qs if q["subjectName"] == "综合"][0]
            self.assertEqual(other["subjectKey"], "other")

    def test_set_subject_moves_question_and_falls_back_to_unclassified(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "questions.db"
            local_db.init_db(db)
            qid = local_db.save_imported(db, {"questionText": "函数题", "subject": "物理", "tags": []}, "d" * 40, "测试")
            detail = local_db.set_subject(db, qid, "数学")
            self.assertEqual(detail, {"questionId": qid, "subject": "数学", "subjectKey": "math"})
            conn = connect_ro(db)
            try:
                q = fetch_questions(conn, "local")[0]
            finally:
                conn.close()
            self.assertEqual((q["subjectName"], q["subjectKey"]), ("数学", "math"))
            # 人工改学科也接受 key 写法；未知写法降为未分类
            self.assertEqual(local_db.set_subject(db, qid, "english")["subject"], "英语")
            self.assertEqual(local_db.set_subject(db, qid, "不存在的科目")["subject"], "未分类")
            conn = connect_ro(db)
            try:
                q = fetch_questions(conn, "local")[0]
            finally:
                conn.close()
            self.assertEqual((q["subjectName"], q["subjectKey"]), ("未分类", "other"))
            with self.assertRaises(local_db.LocalDbError):
                local_db.set_subject(db, "q-missing", "数学")


if __name__ == "__main__":
    unittest.main()
