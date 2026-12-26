import json
import unittest
from unittest.mock import patch

from zhangfang.llm_client import LlmError
from zhangfang.ocr import OcrClient


class OcrClientTest(unittest.TestCase):
    def test_recognize_builds_vision_payload_and_parses_json(self):
        parsed = {
            "questionText": "感应电流方向",
            "answerText": "B",
            "subject": "物理",
            "tags": ["电磁感应"],
            "difficulty": 3,
            "score": None,
            "confidence": 0.9,
        }
        client = OcrClient("https://example.com/v1", "sk-test", "glm-4.5v")
        with patch.object(client.client, "_post", return_value=json.dumps(parsed, ensure_ascii=False)) as post:
            result = client.recognize("data:image/jpeg;base64,AAAA")
        self.assertEqual(result, parsed)
        payload = post.call_args[0][0]
        self.assertEqual(payload["model"], "glm-4.5v")
        content = payload["messages"][1]["content"]
        self.assertEqual(content[1]["type"], "image_url")
        self.assertEqual(content[1]["image_url"]["url"], "data:image/jpeg;base64,AAAA")

    def test_recognize_rejects_non_image_data_url(self):
        client = OcrClient("https://example.com/v1", "sk-test", "glm-4.5v")
        with self.assertRaises(ValueError):
            client.recognize("https://example.com/photo.jpg")

    def test_prompt_only_lists_enabled_subjects(self):
        client = OcrClient("https://example.com/v1", "sk-test", "glm-4.5v", allowed_subjects=["数学", "物理"])
        prompt = client.prompt
        self.assertIn("只能从这些启用科目里选一个：数学 / 物理", prompt)
        self.assertIn("subjectConfidence", prompt)
        self.assertIn("数学：数式运算", prompt)
        self.assertIn("物理：受力分析", prompt)
        self.assertNotIn("历史", prompt)
        self.assertNotIn("地理", prompt)
        self.assertNotIn("政治", prompt)
        # 默认九门全开时才列出全部九门
        all_prompt = OcrClient("https://example.com/v1", "sk-test", "glm-4.5v").prompt
        for name in ("语文", "数学", "英语", "物理", "化学", "生物", "政治", "历史", "地理"):
            self.assertIn(name, all_prompt)
        self.assertIn("未分类", all_prompt)

    def test_recognize_uses_enabled_subject_prompt(self):
        client = OcrClient("https://example.com/v1", "sk-test", "glm-4.5v", allowed_subjects=["数学"])
        with patch.object(client.client, "_post", return_value='{"questionText":"函数题","subject":"数学"}') as post:
            result = client.recognize("data:image/png;base64,AAAA")
        self.assertEqual(result["subject"], "数学")
        system_prompt = post.call_args[0][0]["messages"][0]["content"]
        self.assertIn("只能从这些启用科目里选一个：数学", system_prompt)

    def test_recognize_wraps_invalid_json_as_llm_error(self):
        client = OcrClient("https://example.com/v1", "sk-test", "glm-4.5v")
        with patch.object(client.client, "_post", return_value="sorry I cannot"):
            with self.assertRaises(LlmError):
                client.recognize("data:image/png;base64,AAAA")


if __name__ == "__main__":
    unittest.main()
