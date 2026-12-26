import io
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

from zhangfang.cli import main


class CliTest(unittest.TestCase):
    def test_init_creates_structure_and_is_idempotent(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            config_path = base / "cfg" / "config.toml"
            root = base / "账房"

            output = io.StringIO()
            with redirect_stdout(output):
                code = main(["--config", str(config_path), "init", "--root", str(root)])
            self.assertEqual(code, 0)
            self.assertTrue(config_path.exists())
            self.assertTrue((root / "ledger.db").exists())
            self.assertTrue((root / "inbox").exists())
            self.assertTrue((root / "shared" / "inbox").exists())
            self.assertTrue((root / "shared" / "photos").exists())
            self.assertTrue((root / "shared" / "AGENT.md").exists())
            self.assertTrue((root / "shared" / "SKILL.md").exists())
            self.assertTrue((root / "shared" / "README.md").exists())

            agent_md = root / "shared" / "AGENT.md"
            agent_md.write_text("custom", encoding="utf-8")
            with redirect_stdout(io.StringIO()):
                code = main(["--config", str(config_path), "init"])
            self.assertEqual(code, 0)
            self.assertEqual(agent_md.read_text(encoding="utf-8"), "custom")

    def test_init_without_root_fails_when_config_missing(self):
        with tempfile.TemporaryDirectory() as tmp:
            config_path = Path(tmp) / "config.toml"
            with redirect_stdout(io.StringIO()):
                code = main(["--config", str(config_path), "init"])
            self.assertEqual(code, 2)

    def test_doctor_reports_failures_without_own_db(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            config_path = base / "config.toml"
            root = base / "账房"
            with redirect_stdout(io.StringIO()):
                main(["--config", str(config_path), "init", "--root", str(root)])
            output = io.StringIO()
            with redirect_stdout(output):
                code = main(["--config", str(config_path), "doctor"])
            text = output.getvalue()
            self.assertEqual(code, 1)
            self.assertIn("自有题库", text)
            self.assertIn("[FAIL]", text)
            self.assertIn("视觉识图与判因模型", text)

    def test_export_and_quant_run_standalone_without_external_service(self):
        with tempfile.TemporaryDirectory() as tmp:
            config_path = Path(tmp) / "config.toml"
            root = Path(tmp) / "账房"
            with redirect_stdout(io.StringIO()):
                code = main(["--config", str(config_path), "init", "--root", str(root)])
            self.assertEqual(code, 0)
            self.assertTrue((root / "data" / "questions.db").exists())
            for command in ("export", "quant"):
                with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
                    code = main(["--config", str(config_path), command])
                self.assertEqual(code, 0)  # 自有题库已初始化，无需任何外部服务

    def test_classify_requires_model_key(self):
        with tempfile.TemporaryDirectory() as tmp:
            config_path = Path(tmp) / "config.toml"
            root = Path(tmp) / "账房"
            with redirect_stdout(io.StringIO()):
                main(["--config", str(config_path), "init", "--root", str(root)])
            with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
                code = main(["--config", str(config_path), "classify"])
            self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()
