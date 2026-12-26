from __future__ import annotations

import shutil
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from . import local_db
from .config import Config
from .images import ImagePrepError, prepare_image
from .ledger_db import LedgerDB
from .subjects import UNCLASSIFIED, enabled_subjects, normalize_subject
from .util import JsonLogger, get_tz, sha256_file

SUPPORTED_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".bmp"}
TEMP_SUFFIXES = {".tmp", ".part", ".crdownload", ".download"}


class Watcher:
    """外挂 1：监听收件夹 → 压缩 / 哈希去重 → 多模态大模型识图 → 写入自有题库 → 归档 / 重试。"""

    def __init__(
        self,
        config: Config,
        ledger: LedgerDB,
        ocr: Any,
        logger: JsonLogger | None = None,
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
    ):
        self.config = config
        self.ledger = ledger
        self.ocr = ocr  # 需提供 recognize(data_url) -> dict
        self.logger = logger or JsonLogger(None)
        self.sleep = sleep
        self.clock = clock

        self.tz = str(config.student("timezone", "Asia/Shanghai"))
        self.inbox = config.path("inbox")
        self.failed_dir = config.path("failed")
        self.photos_dir = config.path("photos")
        self.source_prefix = str(config.student("source_prefix", "错题账房"))
        # 启用学科白名单：识图结果只能落进这些学科，其它一律降为「未分类」，不会出现「生物判成历史」
        self.enabled_subjects = enabled_subjects(config)

        section = config.section("watcher")
        self.debounce = float(section.get("debounce_seconds", 2))
        self.max_side = int(section.get("max_side", 2048))
        self.quality = int(section.get("jpeg_quality", 85))
        self.max_bytes = int(section.get("max_bytes", 1_500_000))
        self.max_retries = int(section.get("max_retries", 3))
        self.retry_cooldown = float(section.get("retry_cooldown_seconds", 60))

        self._stable: dict[Path, tuple[int, int, float]] = {}

    # ---- 扫描 ----

    def scan_once(self, force_stable: bool = False) -> dict[str, int]:
        """扫描一轮收件夹。force_stable=True 用于手动同步（.tmp/.part 仍跳过），不必多等一轮防抖。"""
        stats = {"seen": 0, "imported": 0, "duplicate": 0, "failed": 0, "pending": 0, "review": 0}
        if not self.inbox.exists():
            return stats

        for path in sorted(self.inbox.rglob("*")):
            if not path.is_file() or not self._is_candidate(path):
                continue
            if not force_stable and not self._is_stable(path):
                stats["pending"] += 1
                continue
            self._stable.pop(path, None)
            stats["seen"] += 1
            try:
                result = self.process_file(path)
            except Exception as exc:  # 单个文件异常不影响其他文件
                self.logger.error("watcher.error", file=path.name, error=repr(exc))
                stats["failed"] += 1
                continue

            if result in stats:
                stats[result] += 1
            elif result == "analyzing":
                stats["pending"] += 1
        return stats

    def _is_candidate(self, path: Path) -> bool:
        name = path.name
        if name.startswith(".") or name.startswith("~$"):
            return False
        if path.suffix.lower() in TEMP_SUFFIXES:
            return False
        return path.suffix.lower() in SUPPORTED_EXTS

    def _is_stable(self, path: Path) -> bool:
        try:
            stat = path.stat()
        except OSError:
            return False
        signature = (stat.st_size, stat.st_mtime_ns)
        now = self.clock()
        previous = self._stable.get(path)
        if previous and previous[0] == signature[0] and previous[1] == signature[1]:
            return now - previous[2] >= self.debounce
        self._stable[path] = (signature[0], signature[1], now)
        return self.debounce <= 0

    # ---- 单个文件 ----

    def process_file(self, path: Path) -> str:
        sha = sha256_file(path)
        self.ledger.create_seen(sha, path.name)
        row = self.ledger.get_seen(sha)
        if row is None:  # 理论上不会发生
            return "pending"
        status = str(row["status"])

        if status in ("imported", "duplicate"):
            # 上次已入库但文件没来得及归档（如归档前进程退出）
            self._archive(path, sha)
            return status
        if status == "review":
            return "review"
        if status == "failed" and int(row["attempts"] or 0) >= self.max_retries:
            self._move_failed(path, sha)
            return "failed"
        if int(row["attempts"] or 0) > 0 and self._recently_updated(row, self.retry_cooldown):
            return "pending"

        try:
            prepared = prepare_image(path, self.max_side, self.quality, self.max_bytes)
        except ImagePrepError as exc:
            return self._fail_permanently(path, sha, f"图片处理失败：{exc}")

        try:
            parsed = self.ocr.recognize(prepared["data_url"])
        except Exception as exc:  # noqa: BLE001 - 识图失败交给重试/冷却机制
            return self._handle_failure(path, sha, str(exc))

        if not isinstance(parsed, dict):
            return self._handle_failure(path, sha, "识图模型未返回结构化结果")
        if not str(parsed.get("questionText") or "").strip():
            return self._handle_failure(path, sha, "没有识别出题干文字，请换更清晰的照片")

        parsed = self._sanitize_subject(parsed)
        source = f"{self.source_prefix}-{self._file_date(path)}"
        try:
            qid = local_db.save_imported(
                self.config.path("questions_db"), parsed, sha, source, self.tz
            )
        except Exception as exc:  # noqa: BLE001
            return self._handle_failure(path, sha, f"写入自有题库失败：{exc}")

        return self._finish_saved(path, sha, qid)

    def _sanitize_subject(self, parsed: dict[str, Any]) -> dict[str, Any]:
        """把模型给的学科收进启用白名单：禁用科目/低把握/乱写的学科一律降为「未分类」。"""
        raw = parsed.get("subject")
        name, _key = normalize_subject(raw)
        conf = parsed.get("subjectConfidence")
        low_conf = isinstance(conf, (int, float)) and not isinstance(conf, bool) and conf < 0.5
        if name != UNCLASSIFIED and (low_conf or name not in self.enabled_subjects):
            self.logger.warning(
                "watcher.subject_rejected",
                raw=str(raw or "")[:40],
                reason="low_confidence" if low_conf else "not_enabled",
            )
            name = UNCLASSIFIED
        out = dict(parsed)
        out["subject"] = name
        return out

    def _finish_saved(self, path: Path, sha: str, qid: str) -> str:
        self.ledger.update_seen(sha, status="imported", error_item_id=qid, last_error=None)
        self._archive(path, sha)
        self.logger.info("watcher.imported", sha256=sha[:12], error_item_id=qid)
        return "imported"

    def _handle_failure(self, path: Path, sha: str, error: str | None) -> str:
        row = self.ledger.get_seen(sha) or {}
        attempts = int(row.get("attempts") or 0) + 1
        message = (error or "未知错误")[:500]
        self.ledger.update_seen(sha, attempts=attempts, last_error=message)
        self.logger.warning(
            "watcher.task_failed", sha256=sha[:12], attempts=attempts, error=message[:200]
        )
        if attempts >= self.max_retries:
            return self._fail_permanently(path, sha, message)
        return "pending"

    def _fail_permanently(self, path: Path, sha: str, error: str) -> str:
        self.ledger.update_seen(sha, status="failed", last_error=(error or "")[:500])
        self._move_failed(path, sha)
        self.logger.error("watcher.failed", sha256=sha[:12], error=(error or "")[:200])
        return "failed"

    # ---- 文件搬运 ----

    def _archive(self, path: Path, sha: str) -> None:
        if not path.exists():
            return
        month = self._file_date(path)[:7]
        destination_dir = self.photos_dir / month
        destination_dir.mkdir(parents=True, exist_ok=True)
        destination = destination_dir / f"{sha}{path.suffix.lower() or '.jpg'}"
        if not destination.exists():
            shutil.copy2(path, destination)
        try:
            path.unlink()
        except OSError:
            pass
        self.ledger.update_seen(sha, archive_path=str(destination))

    def _move_failed(self, path: Path, sha: str) -> None:
        if not path.exists():
            return
        self.failed_dir.mkdir(parents=True, exist_ok=True)
        destination = self.failed_dir / f"{sha}{path.suffix.lower() or '.jpg'}"
        try:
            shutil.move(str(path), str(destination))
        except OSError as exc:
            self.logger.error("watcher.move_failed_error", file=path.name, error=str(exc))

    def _file_date(self, path: Path) -> str:
        try:
            return datetime.fromtimestamp(path.stat().st_mtime, get_tz(self.tz)).strftime("%Y-%m-%d")
        except (OSError, ValueError):
            return datetime.now(get_tz(self.tz)).strftime("%Y-%m-%d")

    def _recently_updated(self, row: dict[str, Any], seconds: float) -> bool:
        raw = row.get("updated_at")
        if not raw:
            return False
        try:
            updated = datetime.fromisoformat(str(raw))
        except ValueError:
            return False
        now = datetime.now(updated.tzinfo) if updated.tzinfo else datetime.now()
        return (now - updated).total_seconds() < seconds

    # ---- 常驻 ----

    def run_forever(self, interval: float = 2.0) -> None:
        self.logger.info("watcher.start", inbox=str(self.inbox))
        while True:
            try:
                stats = self.scan_once()
                if any(stats.values()):
                    self.logger.info("watcher.scan", **stats)
            except Exception as exc:  # 常驻进程不因单轮异常退出
                self.logger.error("watcher.scan_error", error=repr(exc))
            self.sleep(interval)
