import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

from zhangfang.cli import main


class _FakeRunner:
    def __init__(self, result=None, exc=None):
        self._result = result
        self._exc = exc

    def scan_once(self, **kwargs):
        if self._exc:
            raise self._exc
        return self._result

    run_once = scan_once


class RunOnceJsonTest(unittest.TestCase):
    def _init_config(self, base: Path) -> Path:
        config_path = base / "config.toml"
        with redirect_stdout(io.StringIO()):
            code = main(["--config", str(config_path), "init", "--root", str(base / "账房")])
        self.assertEqual(code, 0)
        return config_path

    def test_json_summary_all_ok(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = self._init_config(Path(tmp))
            out = io.StringIO()
            with (
                patch("zhangfang.cli._make_watcher", return_value=_FakeRunner({"imported": 1})),
                patch("zhangfang.cli._make_classifier", return_value=_FakeRunner({"classified": 2, "needs_review": 1})),
                patch("zhangfang.cli._make_exporter", return_value=_FakeRunner({"total": 3, "file": "ledger.json"})),
                redirect_stdout(out),
            ):
                code = main(["--config", str(cfg), "run-once", "--json"])
            self.assertEqual(code, 0)
            data = json.loads(out.getvalue().strip())
            self.assertTrue(data["ok"])
            self.assertEqual(data["watch"]["imported"], 1)
            self.assertEqual(data["classify"]["classified"], 2)
            self.assertEqual(data["export"]["total"], 3)
            self.assertEqual(data["errors"], [])

    def test_missing_model_key_does_not_block_classify_and_export(self):
        from zhangfang.config import ConfigError

        with tempfile.TemporaryDirectory() as tmp:
            cfg = self._init_config(Path(tmp))
            out = io.StringIO()
            classify_runner = _FakeRunner({"classified": 1})
            export_runner = _FakeRunner({"total": 1})
            with (
                patch("zhangfang.cli._make_watcher", side_effect=ConfigError("未设置视觉模型 api_key")),
                patch("zhangfang.cli._make_classifier", return_value=classify_runner),
                patch("zhangfang.cli._make_exporter", return_value=export_runner),
                redirect_stdout(out),
            ):
                code = main(["--config", str(cfg), "run-once", "--json"])
            self.assertEqual(code, 0)
            data = json.loads(out.getvalue().strip())
            self.assertIn("未设置视觉模型 api_key", data["watch"]["error"])
            self.assertEqual(data["classify"], {"classified": 1})
            self.assertEqual(data["export"], {"total": 1})
            self.assertEqual([e["stage"] for e in data["errors"]], ["watch"])

    def test_human_readable_fallback_still_works(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = self._init_config(Path(tmp))
            out = io.StringIO()
            err = io.StringIO()
            with (
                patch("zhangfang.cli._make_watcher", return_value=_FakeRunner({"imported": 0})),
                patch("zhangfang.cli._make_classifier", return_value=_FakeRunner(exc=RuntimeError("模型超时"))),
                patch("zhangfang.cli._make_exporter", return_value=_FakeRunner(exc=RuntimeError("缺主库"))),
                redirect_stdout(out),
                redirect_stderr(err),
            ):
                code = main(["--config", str(cfg), "run-once"])
            self.assertEqual(code, 0)
            text = out.getvalue()
            self.assertIn("watch:", text)
            self.assertIn("判因跳过：", text)
            self.assertIn("模型超时", text)


if __name__ == "__main__":
    unittest.main()
