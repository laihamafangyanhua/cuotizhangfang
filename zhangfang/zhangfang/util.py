from __future__ import annotations

import hashlib
import json
import os
import tempfile
import threading
from datetime import datetime, timedelta, timezone, tzinfo
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

DEFAULT_TZ = "Asia/Shanghai"
_CN_ALIASES = {"Asia/Shanghai", "Asia/Chongqing", "Asia/Harbin", "PRC"}


def get_tz(name: str) -> tzinfo:
    """Windows 没装 tzdata 时 ZoneInfo 会失败：中国时区退回固定 +08:00，其余退回本机时区。"""
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        if name in _CN_ALIASES:
            return timezone(timedelta(hours=8), name)
        return datetime.now().astimezone().tzinfo or timezone.utc


def now_iso(tz: str = DEFAULT_TZ) -> str:
    return datetime.now(get_tz(tz)).isoformat(timespec="seconds")


def today_str(tz: str = DEFAULT_TZ) -> str:
    return datetime.now(get_tz(tz)).strftime("%Y-%m-%d")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def ensure_dir(path: Path) -> Path:
    path.mkdir(parents=True, exist_ok=True)
    return path


def atomic_write_text(path: Path, text: str, encoding: str = "utf-8") -> None:
    """先写同目录临时文件再 os.replace，避免写一半被读到。"""
    ensure_dir(path.parent)
    fd, tmp_name = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=str(path.parent))
    tmp = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding=encoding, newline="\n") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


class JsonLogger:
    """极简 JSON 行日志：写文件，可选同时打印到标准输出。"""

    def __init__(self, path: Path | None = None, echo: bool = False, tz: str = DEFAULT_TZ):
        self.path = path
        self.echo = echo
        self.tz = tz
        self._lock = threading.Lock()
        if path is not None:
            ensure_dir(path.parent)

    def log(self, level: str, event: str, **fields: Any) -> None:
        record: dict[str, Any] = {"ts": now_iso(self.tz), "level": level, "event": event}
        record.update(fields)
        line = json.dumps(record, ensure_ascii=False, default=str)
        with self._lock:
            if self.path is not None:
                with self.path.open("a", encoding="utf-8", newline="\n") as f:
                    f.write(line + "\n")
            if self.echo:
                print(line)

    def info(self, event: str, **fields: Any) -> None:
        self.log("info", event, **fields)

    def warning(self, event: str, **fields: Any) -> None:
        self.log("warning", event, **fields)

    def error(self, event: str, **fields: Any) -> None:
        self.log("error", event, **fields)
