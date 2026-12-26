import unittest
from datetime import datetime, timedelta, timezone

from zhangfang.quant import QuantConfig, compute_quant, parse_dt

TZ = timezone(timedelta(hours=8))
NOW = datetime(2026, 12, 25, 20, 0, tzinfo=TZ)


def q(
    qid,
    *,
    subject="物理",
    subject_key="physics",
    tags=("电磁感应",),
    created="2026-12-21T10:00:00+08:00",
    difficulty=3,
    score=None,
    cause="reading",
    group="unstable",
    mastery=0.4,
    status="reviewing",
    attempts=(),
    mastered_at=None,
):
    return {
        "id": qid,
        "subject": subject,
        "subjectKey": subject_key,
        "tags": list(tags),
        "createdAt": created,
        "difficulty": difficulty,
        "score": score,
        "cause": cause,
        "causeGroup": group,
        "mastery": mastery,
        "status": status,
        "masteredAt": mastered_at,
        "attempts": list(attempts),
    }


class ParseDtTest(unittest.TestCase):
    def test_variants(self):
        expected = datetime(2026, 12, 20, 10, 0, tzinfo=timezone.utc)
        self.assertEqual(parse_dt("2026-12-20T10:00:00Z"), expected)
        self.assertEqual(parse_dt("2026-12-20 10:00:00+00:00"), expected)
        self.assertEqual(parse_dt("2026-12-20 10:00:00 +00:00"), expected)
        self.assertEqual(parse_dt("2026-12-20T10:00:00"), expected)  # naive 按 UTC
        self.assertEqual(parse_dt(int(expected.timestamp() * 1000)), expected)
        self.assertIsNone(parse_dt("not a date"))
        self.assertIsNone(parse_dt(None))


class QuantTest(unittest.TestCase):
    def test_top_potential_and_weekly(self):
        questions = [
            q("q1", created="2026-12-21T10:00:00+08:00", attempts=[
                {"date": "2026-12-22T10:00:00+08:00", "result": "correct"},
                {"date": "2026-12-23T10:00:00+08:00", "result": "wrong"},
            ]),
            q("q2", created="2026-12-22T10:00:00+08:00", cause="concept", group="not_know"),
            q("q3", created="2026-12-23T10:00:00+08:00", cause="concept", group="not_know"),
            q("q4", created="2026-12-24T10:00:00+08:00"),
            q("q5", created="2026-12-25T10:00:00+08:00", cause="concept", group="not_know",
              mastery=1.0, status="mastered", mastered_at="2026-12-24T18:00:00+08:00"),
            # 样本不足 5 题
            q("b1", tags=("匀变速直线运动",), created="2026-11-01T10:00:00+08:00"),
            q("b2", tags=("匀变速直线运动",), created="2026-11-02T10:00:00+08:00"),
            # 30 天窗口外，F=0
            *[q(f"c{i}", tags=("化学平衡",), created="2026-10-01T10:00:00+08:00") for i in range(5)],
            # 语文不进量化
            q("z1", subject="语文", subject_key="chinese", tags=("文言文",)),
        ]
        result = compute_quant({"questions": questions}, QuantConfig(), NOW, TZ)
        weak = result["weakPoints"]
        self.assertEqual(len(weak), 1)
        item = weak[0]
        self.assertEqual(item["tag"], "电磁感应")
        self.assertEqual(item["n"], 5)
        self.assertEqual(item["nWindow"], 5)
        self.assertEqual(item["F"], 6)  # 5 新增 + 1 复发
        self.assertAlmostEqual(item["W"], 1.0)
        self.assertAlmostEqual(item["I"], 0.82)  # 2 不稳 / 5 已判因
        self.assertAlmostEqual(item["potential"], 4.92)
        self.assertAlmostEqual(item["mastery"], 0.524, places=3)  # 时间衰减加权：越新的题权重越高
        self.assertEqual(item["causeBreakdown"], {"reading": 2, "concept": 3})
        self.assertEqual(item["relapseN"], 1)
        self.assertEqual(item["correctN"], 1)
        self.assertIsNone(item["relapseRate"])  # 做对 <5 次不展示
        self.assertIn("近30天新增5题、复发1次（F=6）", item["evidence"])
        self.assertIn("概念不懂为主（3题）", item["evidence"])
        self.assertEqual(result["notes"], {"insufficientTags": 1, "tags": 3})

        weekly = result["weekly"]
        self.assertEqual(weekly["week"], "2026-W52")
        self.assertEqual(weekly["range"], ["2026-12-21", "2026-12-27"])
        self.assertEqual(weekly["added"], 5)
        self.assertEqual(weekly["graduated"], 1)
        self.assertEqual(weekly["relapsed"], 1)
        shift = {row["cause"]: row for row in weekly["causeShift"]}
        self.assertEqual(shift["reading"]["thisWeek"], 2)
        self.assertEqual(shift["concept"]["thisWeek"], 3)
        self.assertEqual(len(weekly["top3"]), 1)

    def test_score_weight_ranks_higher_score_tag(self):
        questions = [
            *[q(f"f{i}", tags=("函数",), score=10, cause="calc", created="2026-12-22T10:00:00+08:00") for i in range(5)],
            *[q(f"s{i}", tags=("数列",), score=5, cause="calc", created="2026-12-22T10:00:00+08:00") for i in range(5)],
        ]
        weak = compute_quant({"questions": questions}, QuantConfig(), NOW, TZ)["weakPoints"]
        self.assertEqual([item["tag"] for item in weak], ["函数", "数列"])
        self.assertAlmostEqual(weak[0]["W"], 1.333, places=2)
        self.assertAlmostEqual(weak[1]["W"], 0.667, places=2)
        self.assertAlmostEqual(weak[0]["potential"], 6.667, places=2)
        self.assertAlmostEqual(weak[1]["potential"], 3.333, places=2)

    def test_relapse_rate(self):
        attempts = []
        day = datetime(2026, 12, 1, 10, 0, tzinfo=TZ)
        for i in range(10):
            attempts.append({
                "date": (day + timedelta(days=i)).isoformat(),
                "result": "correct" if i % 2 == 0 else "wrong",
            })
        questions = [
            q("q1", tags=("电学",), created="2026-12-01T10:00:00+08:00", attempts=attempts),
            *[q(f"q{i}", tags=("电学",), created="2026-12-01T10:00:00+08:00") for i in range(2, 6)],
        ]
        weak = compute_quant({"questions": questions}, QuantConfig(), NOW, TZ)["weakPoints"]
        item = weak[0]
        self.assertEqual(item["correctN"], 5)
        self.assertEqual(item["relapseN"], 5)
        self.assertAlmostEqual(item["relapseRate"], 1.0)

    def test_min_sample_threshold(self):
        questions = [q(f"x{i}", tags=("小样本",), created="2026-12-22T10:00:00+08:00") for i in range(4)]
        result = compute_quant({"questions": questions}, QuantConfig(), NOW, TZ)
        self.assertEqual(result["weakPoints"], [])
        self.assertEqual(result["notes"]["insufficientTags"], 1)

    def test_missing_mastery_stays_none_and_is_excluded_from_weighted_average(self):
        # 全都没有作答记录：知识点掌握度为 None，而不是回退成 0.2
        empty = [
            q(f"n{i}", tags=("无记录",), created="2026-12-22T10:00:00+08:00", mastery=None)
            for i in range(5)
        ]
        weak = compute_quant({"questions": empty}, QuantConfig(), NOW, TZ)["weakPoints"]
        self.assertEqual(len(weak), 1)
        self.assertIsNone(weak[0]["mastery"])

        # 只有部分题有掌握度：只对非 None 的题加权，结果等于该题掌握度
        mixed = [q(f"m{i}", tags=("部分记录",), created="2026-12-22T10:00:00+08:00", mastery=None) for i in range(4)]
        mixed.append(q("m4", tags=("部分记录",), created="2026-12-22T10:00:00+08:00", mastery=0.6))
        weak = compute_quant({"questions": mixed}, QuantConfig(), NOW, TZ)["weakPoints"]
        self.assertEqual(len(weak), 1)
        self.assertAlmostEqual(weak[0]["mastery"], 0.6, places=3)


if __name__ == "__main__":
    unittest.main()
