from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

from .util import ensure_dir, now_iso

SCHEMA = """
CREATE TABLE IF NOT EXISTS question_meta (
  error_item_id      TEXT PRIMARY KEY,
  cause              TEXT NOT NULL DEFAULT 'unknown',
  cause_group        TEXT NOT NULL DEFAULT 'unknown',
  wrong_step         TEXT,
  score              REAL,
  confidence         REAL,
  answer_agrees      INTEGER,
  needs_review       INTEGER NOT NULL DEFAULT 0,
  review_reason      TEXT,
  classifier_version INTEGER NOT NULL DEFAULT 1,
  model              TEXT,
  source_hash        TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS seen_files (
  sha256        TEXT PRIMARY KEY,
  original_name TEXT,
  archive_path  TEXT,
  task_id       TEXT,
  error_item_id TEXT,
  status        TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  last_error    TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL,
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  ok          INTEGER,
  stats       TEXT,
  error       TEXT
);

CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);
"""

SEEN_UPDATABLE = {"archive_path", "task_id", "error_item_id", "status", "attempts", "last_error"}
META_UPDATABLE = {
    "cause",
    "cause_group",
    "wrong_step",
    "score",
    "confidence",
    "answer_agrees",
    "needs_review",
    "review_reason",
    "classifier_version",
    "model",
    "source_hash",
}


class LedgerDB:
    """账房库：错因 / 待核 / 文件去重 / 运行记录。只写这里，不写自有题库。"""

    def __init__(self, path: str | Path):
        self.path = Path(path)
        ensure_dir(self.path.parent)
        self.conn = sqlite3.connect(str(self.path), timeout=10)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.execute("PRAGMA busy_timeout=5000")
        self.conn.executescript(SCHEMA)
        self.conn.commit()

    def close(self) -> None:
        self.conn.close()

    def __enter__(self) -> "LedgerDB":
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    # ---- seen_files ----

    def get_seen(self, sha256: str) -> dict[str, Any] | None:
        row = self.conn.execute("SELECT * FROM seen_files WHERE sha256 = ?", (sha256,)).fetchone()
        return dict(row) if row else None

    def create_seen(self, sha256: str, original_name: str) -> bool:
        """不存在则插入 pending；返回是否新建。"""
        now = now_iso()
        cur = self.conn.execute(
            "INSERT OR IGNORE INTO seen_files (sha256, original_name, status, created_at, updated_at)"
            " VALUES (?, ?, 'pending', ?, ?)",
            (sha256, original_name, now, now),
        )
        self.conn.commit()
        return cur.rowcount > 0

    def update_seen(self, sha256: str, **fields: Any) -> None:
        unknown = set(fields) - SEEN_UPDATABLE
        if unknown:
            raise ValueError(f"seen_files 不支持更新字段：{sorted(unknown)}")
        if not fields:
            return
        fields["updated_at"] = now_iso()
        assignments = ", ".join(f"{key} = ?" for key in fields)
        self.conn.execute(
            f"UPDATE seen_files SET {assignments} WHERE sha256 = ?",
            (*fields.values(), sha256),
        )
        self.conn.commit()

    def list_seen_by_status(self, status: str) -> list[dict[str, Any]]:
        rows = self.conn.execute(
            "SELECT * FROM seen_files WHERE status = ? ORDER BY created_at", (status,)
        ).fetchall()
        return [dict(row) for row in rows]

    # ---- question_meta ----

    def get_meta(self, error_item_id: str) -> dict[str, Any] | None:
        row = self.conn.execute(
            "SELECT * FROM question_meta WHERE error_item_id = ?", (error_item_id,)
        ).fetchone()
        return dict(row) if row else None

    def meta_versions(self) -> dict[str, int]:
        rows = self.conn.execute(
            "SELECT error_item_id, classifier_version FROM question_meta"
        ).fetchall()
        return {row["error_item_id"]: int(row["classifier_version"]) for row in rows}

    def all_meta(self) -> dict[str, dict[str, Any]]:
        rows = self.conn.execute("SELECT * FROM question_meta").fetchall()
        return {row["error_item_id"]: dict(row) for row in rows}

    def archive_path_for(self, error_item_id: str) -> str | None:
        row = self.conn.execute(
            "SELECT archive_path FROM seen_files WHERE error_item_id = ? AND archive_path IS NOT NULL"
            " ORDER BY updated_at DESC LIMIT 1",
            (error_item_id,),
        ).fetchone()
        return str(row["archive_path"]) if row and row["archive_path"] else None

    def upsert_meta(self, error_item_id: str, **fields: Any) -> None:
        unknown = set(fields) - META_UPDATABLE
        if unknown:
            raise ValueError(f"question_meta 不支持写入字段：{sorted(unknown)}")
        now = now_iso()
        data = {"error_item_id": error_item_id, **fields, "created_at": now, "updated_at": now}
        columns = list(data)
        placeholders = ", ".join("?" for _ in columns)
        updates = ", ".join(f"{col} = excluded.{col}" for col in columns if col != "error_item_id")
        self.conn.execute(
            f"INSERT INTO question_meta ({', '.join(columns)}) VALUES ({placeholders})"
            f" ON CONFLICT(error_item_id) DO UPDATE SET {updates}",
            tuple(data[col] for col in columns),
        )
        self.conn.commit()

    # ---- kv ----

    def kv_get(self, key: str, default: Any = None) -> Any:
        row = self.conn.execute("SELECT value FROM kv WHERE key = ?", (key,)).fetchone()
        if row is None:
            return default
        try:
            return json.loads(row["value"])
        except ValueError:
            return default

    def kv_set(self, key: str, value: Any) -> None:
        self.conn.execute(
            "INSERT INTO kv (key, value) VALUES (?, ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, json.dumps(value, ensure_ascii=False)),
        )
        self.conn.commit()

    # ---- runs ----

    def record_run(
        self,
        kind: str,
        started_at: str,
        finished_at: str | None,
        ok: bool,
        stats: dict[str, Any] | None = None,
        error: str | None = None,
    ) -> int:
        cur = self.conn.execute(
            "INSERT INTO runs (kind, started_at, finished_at, ok, stats, error)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (
                kind,
                started_at,
                finished_at,
                1 if ok else 0,
                json.dumps(stats or {}, ensure_ascii=False),
                error,
            ),
        )
        self.conn.commit()
        return int(cur.lastrowid or 0)

    def recent_runs(self, limit: int = 10) -> list[dict[str, Any]]:
        rows = self.conn.execute(
            "SELECT * FROM runs ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
        return [dict(row) for row in rows]
