import os
import tempfile
import unittest
from pathlib import Path

from zhangfang.config import LEGACY_STUDENT_SECTION, Config, ConfigError, render_config


class ConfigTest(unittest.TestCase):
    def test_render_replaces_root(self):
        text = render_config("D:\\错题账房\\")
        self.assertIn('root = "D:/错题账房"', text)

    def test_load_and_resolve_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "config.toml"
            path.write_text(render_config(tmp), encoding="utf-8")
            cfg = Config.load(path)
            self.assertEqual(cfg.root, Path(tmp))
            self.assertEqual(cfg.path("ledger_db"), Path(tmp) / "ledger.db")
            self.assertEqual(cfg.path("photos"), Path(tmp) / "shared" / "photos")
            self.assertEqual(cfg.get("watcher", "max_retries"), 3)
            self.assertEqual(cfg.get("watcher", "missing", "fallback"), "fallback")

    def test_secret_env(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "config.toml"
            path.write_text(render_config(tmp), encoding="utf-8")
            cfg = Config.load(path)
            cfg.raw["classifier"]["api_key"] = "env:ZF_TEST_KEY"
            os.environ["ZF_TEST_KEY"] = "abc123"
            try:
                self.assertEqual(cfg.secret("classifier", "api_key"), "abc123")
                self.assertEqual(cfg.require_secret("classifier", "api_key"), "abc123")
            finally:
                del os.environ["ZF_TEST_KEY"]
            self.assertIsNone(cfg.secret("classifier", "api_key"))
            with self.assertRaises(ConfigError):
                cfg.require_secret("classifier", "api_key")

    def test_student_section_and_legacy_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "config.toml"
            path.write_text(render_config(tmp), encoding="utf-8")
            cfg = Config.load(path)
            self.assertEqual(cfg.student("timezone"), "Asia/Shanghai")
            self.assertEqual(cfg.student("missing", "fallback"), "fallback")
            cfg.raw["student"].pop("timezone")
            cfg.raw[LEGACY_STUDENT_SECTION] = {"timezone": "UTC", "source_prefix": "旧配置"}
            self.assertEqual(cfg.student("timezone"), "UTC")  # 新段缺省时回退旧段
            self.assertEqual(cfg.student("source_prefix"), "旧配置")
            cfg.raw["student"]["timezone"] = "Asia/Chongqing"
            self.assertEqual(cfg.student("timezone"), "Asia/Chongqing")  # [student] 优先

    def test_missing_root(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "config.toml"
            path.write_text("[paths]\ninbox = 'inbox'\n", encoding="utf-8")
            with self.assertRaises(ConfigError):
                Config.load(path)


if __name__ == "__main__":
    unittest.main()
