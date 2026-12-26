from __future__ import annotations

import json
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Any

from .causes import CAUSE_LABELS, GROUP_LABELS
from .config import Config
from .ledger_db import LedgerDB
from .schema import (
    SchemaMismatchError,
    assert_schema,
    connect_ro,
    fetch_exam_scores,
    fetch_practice,
    fetch_questions,
    fetch_tags,
    find_user,
)
from .local_db import LOCAL_USER_EMAIL
from .quant import QuantConfig, compute_quant, parse_dt
from .subjects import SUBJECT_NAMES, enabled_subjects, is_subject_allowed
from .util import JsonLogger, atomic_write_text, get_tz, now_iso
from .weekly import render_weekly_md

STATUS_LABELS = {"new": "待重做", "reviewing": "复习中", "mastered": "已毕业"}


class ExporterError(Exception):
    """导出前置条件不满足（账号、主库等）。"""


def status_of(question: dict[str, Any], practice_count: int, threshold: float) -> str:
    """掌握状态口径：手动状态优先，否则看作答记录与掌握概率。"""
    if question.get("masterySource") == "manual":
        level = question.get("masteryLevel")
        if level == 0:
            return "new"
        if level == 1:
            return "reviewing"
        return "mastered"
    if practice_count == 0:
        return "new"
    prob = question.get("masteryProbability")
    if prob is not None and float(prob) * 100 >= threshold:
        return "mastered"
    return "reviewing"


def _iso(value: Any, tz: Any) -> str | None:
    dt = parse_dt(value)
    if dt is None:
        return None
    return dt.astimezone(tz).isoformat(timespec="seconds")


def _cell(value: Any) -> str:
    text = str(value if value is not None else "").replace("\n", " ").replace("|", "\\|").strip()
    return text or "—"


def _to_float(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _to_int(value: Any) -> int | None:
    if value is None or value == "":
        return None
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return None


class Exporter:
    """外挂 3：主库只读 + ledger.db → ledger.json + 三份 md + 周报。"""

    def __init__(
        self,
        config: Config,
        ledger: LedgerDB,
        logger: JsonLogger | None = None,
        now: datetime | None = None,
    ):
        self.config = config
        self.ledger = ledger
        self.logger = logger or JsonLogger(None)
        self.tz_name = str(config.student("timezone", "Asia/Shanghai"))
        self.tz = get_tz(self.tz_name)
        self.now = now
        self.shared = config.path("shared")
        self.student_email = str(config.student("student_email", "") or "") or LOCAL_USER_EMAIL

    # ---- 组装 ----

    def build_ledger(self) -> dict[str, Any]:
        if not self.student_email.strip():
            raise ExporterError("未配置 [student].student_email")
        try:
            conn = connect_ro(self.config.path("questions_db"))
        except FileNotFoundError as exc:
            raise ExporterError(str(exc)) from exc
        try:
            try:
                assert_schema(conn)
            except SchemaMismatchError as exc:
                raise ExporterError(str(exc)) from exc
            user = find_user(conn, self.student_email)
            if not user:
                raise ExporterError(f"找不到账号：{self.student_email}")
            questions = fetch_questions(conn, str(user["id"]))
            tags = fetch_tags(conn)
            practice = fetch_practice(conn)
            exam_scores = fetch_exam_scores(conn)
        finally:
            conn.close()

        # 设置里关掉的学科不导出、不进看板与量化；未分类/自定义学科始终保留
        enabled = enabled_subjects(self.config)
        questions = [q for q in questions if is_subject_allowed(q.get("subjectName"), enabled)]
        metas = self.ledger.all_meta()
        threshold = float(user.get("masteryThreshold") or 50)
        counts = {"total": 0, "new": 0, "reviewing": 0, "mastered": 0, "needsReview": 0}
        items: list[dict[str, Any]] = []

        for q in questions:
            qid = str(q["id"])
            records = [r for r in practice.get(qid, []) if r.get("result")]
            attempts = [
                {
                    "date": _iso(r.get("createdAt"), self.tz),
                    "result": r.get("result"),
                    "source": r.get("source"),
                    "difficulty": r.get("difficulty"),
                }
                for r in records
            ]
            practice_count = len(attempts)
            correct_count = sum(1 for a in attempts if a["result"] == "correct")
            status = status_of(q, practice_count, threshold)

            meta = metas.get(qid)
            is_chinese = q.get("subjectKey") == "chinese" or "语文" in str(q.get("subjectName") or "")
            cause = str(meta["cause"]) if meta else "unknown"
            cause_group = str(meta["cause_group"]) if meta else "unknown"
            if is_chinese:
                # 语文只存档打标签：不判因、不进待核、不进量化
                needs_review = False
                review_reason = None
            elif meta is None:
                needs_review = True
                review_reason = "尚未判因"
            else:
                needs_review = bool(meta["needs_review"])
                review_reason = meta.get("review_reason") if needs_review else None
                if needs_review and not review_reason:
                    review_reason = "需人工核对"
            score = _to_float(meta.get("score")) if meta and meta.get("score") is not None else exam_scores.get(qid)

            items.append(
                {
                    "id": qid,
                    "shortId": q.get("shortId"),
                    "seqNo": _to_int(q.get("seqNo")),
                    "subject": q.get("subjectName") or "未分类",
                    "subjectKey": q.get("subjectKey"),
                    "notebook": q.get("subjectName"),
                    "tags": tags.get(qid, []),
                    "cause": cause,
                    "causeGroup": cause_group,
                    "wrongStep": meta.get("wrong_step") if meta else None,
                    "status": status,
                    "mastery": _to_float(q.get("masteryProbability")),
                    "difficulty": _to_int(q.get("difficultyStars")),
                    "score": score,
                    "needsReview": needs_review,
                    "reviewReason": review_reason,
                    "confidence": _to_float(meta.get("confidence")) if meta else None,
                    "source": q.get("source"),
                    "createdAt": _iso(q.get("createdAt"), self.tz),
                    "masteredAt": _iso(q.get("masteryEvaluatedAt"), self.tz) if status == "mastered" else None,
                    "practiceCount": practice_count,
                    "correctCount": correct_count,
                    "attempts": attempts,
                }
            )
            counts["total"] += 1
            counts[status] += 1
            if needs_review:
                counts["needsReview"] += 1

        now = self.now.astimezone(self.tz) if self.now else datetime.now(self.tz)
        return {
            "schema": "zhangfang-ledger",
            "version": 1,
            "generatedAt": now.isoformat(timespec="seconds"),
            "student": {"name": user.get("name") or "", "stage": user.get("educationStage") or ""},
            "enabledSubjects": enabled,
            "allSubjects": list(SUBJECT_NAMES),
            "counts": counts,
            "questions": items,
            "weakPoints": [],
            "weekly": {},
        }

    def compute(self) -> tuple[dict[str, Any], dict[str, Any], QuantConfig]:
        data = self.build_ledger()
        cfg = QuantConfig.from_config(self.config)
        now = self.now.astimezone(self.tz) if self.now else datetime.now(self.tz)
        computed = compute_quant(data, cfg, now, self.tz)
        data["weakPoints"] = computed["weakPoints"]
        data["weekly"] = computed["weekly"]
        data["quantNotes"] = computed["notes"]
        return data, computed, cfg

    # ---- 写文件 ----

    def run_once(self) -> dict[str, Any]:
        started = now_iso(self.tz_name)
        data, _computed, cfg = self.compute()
        self.shared.mkdir(parents=True, exist_ok=True)

        atomic_write_text(self.shared / "ledger.json", json.dumps(data, ensure_ascii=False, indent=2) + "\n")
        atomic_write_text(self.shared / "账本.md", render_ledger_md(data))
        atomic_write_text(self.shared / "薄弱点汇总.md", render_weak_points_md(data, cfg))
        atomic_write_text(self.shared / "待核清单.md", render_review_md(data, self.ledger, self.shared))
        week = str(data["weekly"].get("week") or "")
        if week:
            atomic_write_text(self.shared / f"周报-{week}.md", render_weekly_md(data["weekly"]))

        stats = {
            "questions": len(data["questions"]),
            "weakPoints": len(data["weakPoints"]),
            "needsReview": data["counts"]["needsReview"],
            "week": week,
        }
        self.ledger.kv_set("last_export", {"at": started, "week": week})
        self.ledger.record_run("export", started, now_iso(self.tz_name), True, stats)
        self.logger.info("exporter.done", **stats)
        return stats


# ---- Markdown 渲染 ----


def render_ledger_md(data: dict[str, Any]) -> str:
    counts = data["counts"]
    lines = [
        "# 错题账本",
        "",
        f"> 生成时间：{data['generatedAt']} ｜ 共 {counts['total']} 题："
        f"待重做 {counts['new']} / 复习中 {counts['reviewing']} / 已毕业 {counts['mastered']} ｜ 待核 {counts['needsReview']}",
        "",
    ]
    by_subject: dict[str, list[dict[str, Any]]] = {}
    for q in data["questions"]:
        by_subject.setdefault(str(q.get("subject") or "未分类"), []).append(q)

    if not by_subject:
        lines.append("还没有错题。")
        lines.append("")
        return "\n".join(lines)

    for subject in sorted(by_subject):
        items = sorted(by_subject[subject], key=lambda q: q.get("seqNo") or 0)
        lines += [
            f"## {subject}（{len(items)} 题）",
            "",
            "| 流水号 | 短ID | 知识点 | 错因 | 状态 | 掌握度 | 难度 | 录入日期 |",
            "|---|---|---|---|---|---|---|---|",
        ]
        for q in items:
            seq = f"#{q['seqNo']}" if q.get("seqNo") is not None else "—"
            mastery = f"{round(float(q['mastery']) * 100)}%" if q.get("mastery") is not None else "—"
            difficulty = "★" * int(q["difficulty"]) if q.get("difficulty") else "—"
            date = str(q.get("createdAt") or "")[:10] or "—"
            cause = CAUSE_LABELS.get(str(q.get("cause")), str(q.get("cause")))
            if q.get("needsReview"):
                cause += "（待核）"
            lines.append(
                "| "
                + " | ".join(
                    [
                        seq,
                        _cell(q.get("shortId")),
                        _cell("、".join(q.get("tags") or [])),
                        _cell(cause),
                        STATUS_LABELS.get(str(q.get("status")), str(q.get("status"))),
                        mastery,
                        difficulty,
                        date,
                    ]
                )
                + " |"
            )
        lines.append("")
    return "\n".join(lines)


def render_weak_points_md(data: dict[str, Any], cfg: QuantConfig) -> str:
    lines = [
        "# 薄弱点汇总",
        "",
        f"> 生成时间：{data['generatedAt']} ｜ 按提分潜力 P = F × W × I 排序 ｜ 仅统计样本 ≥{cfg.min_sample_top} 题的知识点",
        "",
        "## 提分潜力 Top 5",
        "",
    ]
    weak = data.get("weakPoints") or []
    if not weak:
        lines.append("暂无样本 ≥5 题的知识点，继续积累。")
        lines.append("")
    else:
        for index, item in enumerate(weak, start=1):
            mastery_text = (
                f"{round(float(item['mastery']) * 100)}%"
                if item.get("mastery") is not None
                else "—（暂无作答记录）"
            )
            lines += [
                f"### {index}. {item['tag']}（{item['subject']}） P={item['potential']}",
                "",
                f"- 证据：{item['evidence']}",
                f"- 掌握度：{mastery_text} ｜ 错题 {item['n']} 题（近 {cfg.recent_days} 天 {item['nWindow']} 题）",
                f"- 错因："
                + "、".join(
                    f"{CAUSE_LABELS.get(cause, cause)} {count}"
                    for cause, count in (item.get("causeBreakdown") or {}).items()
                ),
                "- 复发："
                + (
                    f"做对 {item['correctN']} 次里复发 {item['relapseN']} 次（{round(item['relapseRate'] * 100)}%）"
                    if item.get("relapseRate") is not None
                    else f"样本不足（做对 {item['correctN']} 次，需 ≥5 次）"
                ),
                "",
            ]

    group_counter = Counter(str(q.get("causeGroup") or "unknown") for q in data["questions"])
    lines += [
        "## 错因画像",
        "",
        f"- {GROUP_LABELS['not_know']}（概念 / 方法 / 记忆）：{group_counter.get('not_know', 0)} 题",
        f"- {GROUP_LABELS['unstable']}（计算 / 审题）：{group_counter.get('unstable', 0)} 题",
        f"- 未判定：{group_counter.get('unknown', 0)} 题",
        "",
    ]
    notes = data.get("quantNotes") or {}
    if notes.get("insufficientTags"):
        lines += [f"> 另有 {notes['insufficientTags']} 个知识点样本不足 {cfg.min_sample_top} 题，暂不排名。", ""]
    return "\n".join(lines)


def render_review_md(data: dict[str, Any], ledger: LedgerDB, shared: Path) -> str:
    pending = [q for q in data["questions"] if q.get("needsReview")]
    lines = [
        "# 待核清单",
        "",
        f"> 生成时间：{data['generatedAt']} ｜ 共 {len(pending)} 题需要人工核对：答案不一致 / 低置信 / 无作答痕迹 / 尚未判因",
        "",
    ]
    if not pending:
        lines += ["暂无待核。", ""]
        return "\n".join(lines)
    lines += ["| 短ID | 科目 | 原因 | 原图 | 录入日期 |", "|---|---|---|---|---|"]
    for q in pending:
        photo = "—"
        archive = ledger.archive_path_for(str(q["id"]))
        if archive:
            try:
                photo = Path(archive).resolve().relative_to(shared.resolve()).as_posix()
            except ValueError:
                photo = Path(archive).name
        lines.append(
            "| "
            + " | ".join(
                [
                    _cell(q.get("shortId")),
                    _cell(q.get("subject")),
                    _cell(q.get("reviewReason")),
                    _cell(photo),
                    str(q.get("createdAt") or "")[:10] or "—",
                ]
            )
            + " |"
        )
    lines.append("")
    return "\n".join(lines)
