from __future__ import annotations

import os
import re
import tomllib
from pathlib import Path
from typing import Any

# config.example.toml 在包外一层（zhangfang/config.example.toml）
EXAMPLE_FILE = Path(__file__).resolve().parents[1] / "config.example.toml"
# 仅兼容读取旧版配置段，新配置统一使用 [student]
LEGACY_STUDENT_SECTION = "ponynote"


class ConfigError(Exception):
    """配置缺失或格式错误。"""


class Config:
    """config.toml 的薄封装：路径相对 root 解析，密钥支持 env: 前缀。"""

    def __init__(self, path: Path, raw: dict[str, Any]):
        self.file = path
        self.raw = raw
        root = raw.get("paths", {}).get("root") if isinstance(raw.get("paths"), dict) else None
        if not root:
            raise ConfigError("配置缺少 [paths].root")
        self.root = Path(str(root)).expanduser()

    @classmethod
    def load(cls, path: str | Path) -> "Config":
        p = Path(path).expanduser()
        if not p.exists():
            raise ConfigError(f"找不到配置文件：{p}")
        try:
            with p.open("rb") as f:
                raw = tomllib.load(f)
        except tomllib.TOMLDecodeError as exc:
            raise ConfigError(f"配置文件不是合法 TOML：{p}（{exc}）") from exc
        return cls(p, raw)

    def section(self, name: str) -> dict[str, Any]:
        value = self.raw.get(name, {})
        return dict(value) if isinstance(value, dict) else {}

    def get(self, section: str, key: str, default: Any = None) -> Any:
        value = self.raw.get(section)
        if not isinstance(value, dict):
            return default
        return value.get(key, default)

    def student(self, key: str, default: Any = None) -> Any:
        """读取 [student] 段；旧版配置文件只有历史段名时回退读取。"""
        for name in ("student", LEGACY_STUDENT_SECTION):
            section = self.raw.get(name)
            if isinstance(section, dict) and section.get(key) not in (None, ""):
                return section[key]
        return default

    def path(self, key: str) -> Path:
        paths = self.raw.get("paths")
        value = paths.get(key) if isinstance(paths, dict) else None
        if not value:
            raise ConfigError(f"配置缺少 [paths].{key}")
        p = Path(str(value)).expanduser()
        return p if p.is_absolute() else self.root / p

    def secret(self, section: str, key: str) -> str | None:
        value = self.get(section, key)
        if not isinstance(value, str) or not value.strip():
            return None
        text = value.strip()
        if text.startswith("env:"):
            return os.environ.get(text[4:].strip()) or None
        return text

    def require_secret(self, section: str, key: str) -> str:
        value = self.secret(section, key)
        if not value:
            raise ConfigError(
                f"配置 [{section}].{key} 未设置：请直接填写，或用 env:变量名 指向环境变量"
            )
        return value


def default_config_path() -> Path:
    env = os.environ.get("ZHANGFANG_CONFIG")
    return Path(env).expanduser() if env else Path("config.toml")


def render_config(root: str) -> str:
    """按 config.example.toml 生成配置文本，只替换 [paths].root。"""
    if not EXAMPLE_FILE.exists():
        raise ConfigError(f"缺少配置模板：{EXAMPLE_FILE}")
    text = EXAMPLE_FILE.read_text(encoding="utf-8")
    normalized = root.replace("\\", "/").rstrip("/")
    return re.sub(r'(?m)^root\s*=\s*"[^"]*"', f'root = "{normalized}"', text, count=1)
