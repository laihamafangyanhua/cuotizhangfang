from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Any


class LlmError(Exception):
    """模型调用或返回解析失败。"""


class LlmHttpError(LlmError):
    def __init__(self, status: int, message: str, retry_after: float | None = None):
        super().__init__(message)
        self.status = status
        self.retry_after = retry_after


def extract_json_object(text: str) -> dict[str, Any]:
    """从模型文本中取出 JSON 对象（容忍 ```json 代码块与前后废话）。"""
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`").strip()
        if cleaned.lower().startswith("json"):
            cleaned = cleaned[4:].strip()
    try:
        data = json.loads(cleaned)
    except ValueError:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start == -1 or end <= start:
            raise LlmError("模型返回不是 JSON")
        try:
            data = json.loads(cleaned[start : end + 1])
        except ValueError as exc:
            raise LlmError(f"模型返回不是合法 JSON：{exc}") from exc
    if not isinstance(data, dict):
        raise LlmError("模型返回不是 JSON 对象")
    return data


class LlmClient:
    """OpenAI 兼容的 /chat/completions 客户端（DeepSeek 等），只做 JSON 输出。"""

    def __init__(
        self,
        base_url: str,
        api_key: str,
        model: str,
        timeout: float = 90.0,
        max_tokens: int = 800,
    ):
        self.url = base_url.rstrip("/") + "/chat/completions"
        self.api_key = api_key
        self.model = model
        self.timeout = timeout
        self.max_tokens = max_tokens

    def _post(self, payload: dict[str, Any]) -> str:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        request = urllib.request.Request(
            self.url,
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self.api_key}",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                text = response.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", "replace")
            message = raw[:300]
            try:
                parsed = json.loads(raw)
                error = parsed.get("error") if isinstance(parsed, dict) else None
                if isinstance(error, dict) and error.get("message"):
                    message = str(error["message"])
            except ValueError:
                pass
            retry_after = None
            header = exc.headers.get("Retry-After") if exc.headers else None
            if header:
                try:
                    retry_after = float(header)
                except ValueError:
                    retry_after = None
            raise LlmHttpError(exc.code, f"模型接口 HTTP {exc.code}：{message}", retry_after) from exc
        except urllib.error.URLError as exc:
            raise LlmError(f"无法连接模型接口：{exc.reason}") from exc
        except TimeoutError as exc:
            raise LlmError("模型接口超时") from exc
        try:
            data = json.loads(text)
            content = data["choices"][0]["message"]["content"]
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise LlmError(f"模型接口返回结构异常：{text[:200]}") from exc
        if not isinstance(content, str):
            raise LlmError("模型返回内容为空")
        return content

    def complete_json(self, system: str, user: str) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "model": self.model,
            "temperature": 0,
            "max_tokens": self.max_tokens,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
        }
        try:
            text = self._post(payload)
        except LlmHttpError as exc:
            # 个别中转站不支持 response_format，去掉再试一次
            if exc.status == 400 and "response_format" in str(exc):
                payload.pop("response_format", None)
                text = self._post(payload)
            else:
                raise
        return extract_json_object(text)
