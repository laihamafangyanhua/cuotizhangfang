from __future__ import annotations

from typing import Any, Iterable

from .llm_client import LlmClient, extract_json_object
from .subjects import DEFAULT_ENABLED, normalize_enabled

# 各学科的判定特征：写进提示词，并要求模型只在「启用学科」里选，避免把数学题判成物理、把生物题判成历史。
SUBJECT_HINTS: dict[str, str] = {
    "语文": "字词、文言文、古诗文、现代文阅读、语言运用、作文",
    "数学": "数式运算、函数、几何、数列、概率统计、导数、不等式、集合",
    "英语": "英文题干/选项、语法、完形、阅读、写作、单词",
    "物理": "受力分析、运动学、电路、电磁感应、能量、动量、光学",
    "化学": "物质性质、化学式、反应方程式、化学平衡、实验装置",
    "生物": "细胞、遗传、代谢、生态、调节、生物实验",
    "政治": "经济、哲学、文化、法律、时政",
    "历史": "年代、历史事件、史料、人物、制度",
    "地理": "地图、气候、地形、水文、区位、区域地理",
}


def build_ocr_prompt(allowed_subjects: Iterable[str] | None = None) -> str:
    """按启用学科生成识图提示词：subject 只能是启用列表里的科目，判断不了填 未分类。"""
    allowed = normalize_enabled(list(allowed_subjects) if allowed_subjects is not None else DEFAULT_ENABLED)
    allowed_text = " / ".join(allowed)
    hints = "\n".join(f"  - {name}：{SUBJECT_HINTS[name]}" for name in allowed if name in SUBJECT_HINTS)
    return f"""你是高中错题录入助手。给你一张错题照片，请把它识别成结构化题目信息。
只输出一个 JSON 对象，不要 Markdown 代码块、不要任何解释：
{{
  "questionText": "题目正文（包含题干与所有选项/条件，尽量保留原文）",
  "answerText": "参考答案；照片中没有就填 null",
  "analysis": "解析；照片中没有就填 null",
  "subject": "只能从这些启用科目里选一个：{allowed_text}；实在无法判断才填 未分类",
  "subjectConfidence": 0.0,
  "tags": ["1到3个具体知识点标签，如 电磁感应、楞次定律、化学平衡"],
  "questionType": "选择题 / 填空题 / 计算题 / 实验题 / 解答题 之一",
  "difficulty": 3,
  "score": null,
  "wrongAnswerText": "仅当照片里明确有学生手写的错误答案/作答过程时填写，否则 null",
  "mistakeAnalysis": "仅当照片里明确有学生或老师写的错因批注时填写，否则 null",
  "confidence": 0.0
}}

严格规则：
- 学科只能从这份启用列表里选：{allowed_text}。绝对不可以选未列出的科目（列表里没有的科目绝不能出现在 subject 里），也不要因为某科没启用就把它硬塞进相近科目。
- 先按题目内容判断学科，再输出。各科特征：
{hints}
- 学科判断没有把握（subjectConfidence < 0.5）时，subject 填 未分类，不要硬猜。
- 看不清、照片里没有的内容一律填 null，绝不编造答案或解析。
- difficulty 为 1~5 的整数；score 为数字或 null；confidence 为 0~1 的小数，表示识别把握；subjectConfidence 为 0~1 的小数，表示学科判断把握。
- tags 只填照片中确实涉及的知识点，不要泛泛地写「错题」「知识点」。"""


# 默认九门全开时的提示词（兼容旧引用）
OCR_PROMPT = build_ocr_prompt()


class OcrClient:
    """多模态识图客户端：OpenAI 兼容 /chat/completions，image_url 传 data URL。"""

    def __init__(
        self,
        base_url: str,
        api_key: str,
        model: str,
        timeout: float = 90.0,
        allowed_subjects: Iterable[str] | None = None,
    ):
        self.client = LlmClient(base_url, api_key, model, timeout=timeout, max_tokens=1600)
        self.allowed_subjects = normalize_enabled(
            list(allowed_subjects) if allowed_subjects is not None else DEFAULT_ENABLED
        )
        self.prompt = build_ocr_prompt(self.allowed_subjects)

    def recognize(self, data_url: str) -> dict[str, Any]:
        if not str(data_url or "").startswith("data:image/"):
            raise ValueError("识图需要 data:image/... 格式的图片")
        payload: dict[str, Any] = {
            "model": self.client.model,
            "temperature": 0,
            "max_tokens": 1600,
            "messages": [
                {"role": "system", "content": self.prompt},
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": "请识别这张错题照片，只输出 JSON。"},
                        {"type": "image_url", "image_url": {"url": data_url}},
                    ],
                },
            ],
        }
        text = self.client._post(payload)
        return extract_json_object(text)
