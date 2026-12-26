import tempfile
import unittest
from pathlib import Path

from zhangfang.config import Config, render_config
from zhangfang.subjects import (
    ALL_SUBJECTS,
    DEFAULT_ENABLED,
    SUBJECT_NAMES,
    enabled_subjects,
    is_subject_allowed,
    normalize_enabled,
    normalize_subject,
)


class SubjectsTest(unittest.TestCase):
    def test_default_nine_high_school_subjects(self):
        self.assertEqual(len(ALL_SUBJECTS), 9)
        self.assertEqual(SUBJECT_NAMES, ["语文", "数学", "英语", "物理", "化学", "生物", "政治", "历史", "地理"])
        self.assertEqual(DEFAULT_ENABLED, SUBJECT_NAMES)
        self.assertEqual(normalize_enabled(None), SUBJECT_NAMES)
        self.assertEqual(normalize_enabled([]), SUBJECT_NAMES)
        self.assertEqual(normalize_enabled([" 数学 ", "物理", "物理", "不认识"]), ["数学", "物理"])

    def test_normalize_subject_aliases_and_unknown(self):
        self.assertEqual(normalize_subject("数学"), ("数学", "math"))
        self.assertEqual(normalize_subject("math"), ("数学", "math"))
        self.assertEqual(normalize_subject(" 高中数学 "), ("数学", "math"))
        self.assertEqual(normalize_subject("物理题"), ("物理", "physics"))
        self.assertEqual(normalize_subject("思想政治"), ("政治", "politics"))
        self.assertEqual(normalize_subject("geography"), ("地理", "geography"))
        self.assertEqual(normalize_subject("不存在的科目"), ("未分类", "other"))
        self.assertEqual(normalize_subject(None), ("未分类", "other"))

    def test_enabled_subjects_from_config(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "config.toml"
            path.write_text(render_config(tmp), encoding="utf-8")
            cfg = Config.load(path)
            self.assertEqual(enabled_subjects(cfg), SUBJECT_NAMES)
            cfg.raw["student"]["enabled_subjects"] = ["物理", "数学"]
            self.assertEqual(enabled_subjects(cfg), ["数学", "物理"])
            cfg.raw["student"]["enabled_subjects"] = "数学，英语"
            self.assertEqual(enabled_subjects(cfg), ["数学", "英语"])
            cfg.raw["student"]["enabled_subjects"] = []
            self.assertEqual(enabled_subjects(cfg), SUBJECT_NAMES)  # 非法/为空回退九门全开
            cfg.raw["student"].pop("enabled_subjects")
            self.assertEqual(enabled_subjects(cfg), SUBJECT_NAMES)

    def test_is_subject_allowed(self):
        enabled = ["数学", "物理"]
        self.assertTrue(is_subject_allowed("数学", enabled))
        self.assertFalse(is_subject_allowed("历史", enabled))
        self.assertTrue(is_subject_allowed("未分类", enabled))
        self.assertTrue(is_subject_allowed("综合", enabled))  # 自定义/不在九门里的始终保留


if __name__ == "__main__":
    unittest.main()
