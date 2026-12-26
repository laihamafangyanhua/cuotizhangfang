from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone, tzinfo
from typing import Any

from .causes import CAUSE_LABELS, CAUSES
from .util import get_tz

STAR_WEIGHT = {1: 0.6, 2: 0.8, 3: 1.0, 4: 1.2, 5: 1.4}
TOP_LIMIT = 5


@dataclass(frozen=True)
class QuantConfig:
    half_life_days: float = 30.0
    relapse_window_days: int = 14
    recent_days: int = 30
    min_sample_top: int = 5

    @classmethod
    def from_config(cls, config: Any) -> "QuantConfig":
        section = config.section("quant")
        return cls(
            half_life_days=float(section.get("half_life_days", 30)),
            relapse_window_days=int(section.get("relapse_window_days", 14)),
            recent_days=int(section.get("recent_days", 30)),
            min_sample_top=int(section.get("min_sample_top", 5)),
        )


def parse_dt(value: Any) -> datetime | None:
    """容忍 ISO 字符串、SQLite 常见写法与 Unix 毫秒/秒。"""
    if value is None:
        return None
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, (int, float)):
        seconds = value / 1000 if abs(value) > 1e11 else value
        try:
            dt = datetime.fromtimestamp(seconds, tz=timezone.utc)
        except (OverflowError, OSError, ValueError):
            return None
    else:
        text = str(value).strip()
        if not text:
            return None
        normalized = text.replace("Z", "+00:00")
        if normalized.endswith(" +00:00"):
            normalized = normalized[:-7] + "+00:00"
        try:
            dt = datetime.fromisoformat(normalized)
        except ValueError:
            return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _attempts(question: dict[str, Any]) -> list[dict[str, Any]]:
    result = []
    for raw in question.get("attempts") or []:
        dt = parse_dt(raw.get("date"))
        if dt is None:
            continue
        result.append({"dt": dt, "result": raw.get("result")})
    result.sort(key=lambda item: item["dt"])
    return result


def _difficulty(question: dict[str, Any]) -> int:
    try:
        value = int(question.get("difficulty") or 3)
    except (TypeError, ValueError):
        value = 3
    return min(5, max(1, value))


def _evidence(
    tag: str,
    cfg: QuantConfig,
    new_window: int,
    rel_window: int,
    F: int,
    W: float,
    I: float,
    cause_breakdown: dict[str, int],
) -> str:
    parts = [f"近{cfg.recent_days}天新增{new_window}题、复发{rel_window}次（F={F}）"]
    if cause_breakdown:
        cause, count = max(cause_breakdown.items(), key=lambda kv: kv[1])
        parts.append(f"错因以{CAUSE_LABELS.get(cause, cause)}为主（{count}题）")
    parts.append(f"分值权重{W:.2f}，可改进性{I:.2f}")
    return f"{tag}：" + "；".join(parts)


def _weekly(
    questions: list[dict[str, Any]],
    created_by_id: dict[str, datetime],
    relapse_events: list[tuple[str, datetime]],
    top: list[dict[str, Any]],
    now: datetime,
) -> dict[str, Any]:
    week_start = (now - timedelta(days=now.weekday())).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    week_end = week_start + timedelta(days=7)
    prev_start = week_start - timedelta(days=7)
    iso = now.isocalendar()

    added = [q for q in questions if week_start <= created_by_id[q["id"]] < week_end]
    graduated = 0
    for q in questions:
        if q.get("status") != "mastered":
            continue
        dt = parse_dt(q.get("masteredAt"))
        if dt and week_start <= dt < week_end:
            graduated += 1
    relapsed = sum(1 for (_qid, dt) in relapse_events if week_start <= dt < week_end)

    cause_shift = []
    for cause in CAUSES:
        this_week = sum(1 for q in added if (q.get("cause") or "unknown") == cause)
        last_week = sum(
            1
            for q in questions
            if prev_start <= created_by_id[q["id"]] < week_start
            and (q.get("cause") or "unknown") == cause
        )
        if this_week or last_week:
            cause_shift.append(
                {
                    "cause": cause,
                    "label": CAUSE_LABELS[cause],
                    "thisWeek": this_week,
                    "lastWeek": last_week,
                }
            )

    return {
        "week": f"{iso.year}-W{iso.week:02d}",
        "range": [
            week_start.date().isoformat(),
            (week_end - timedelta(days=1)).date().isoformat(),
        ],
        "added": len(added),
        "graduated": graduated,
        "relapsed": relapsed,
        "causeShift": cause_shift,
        "top3": [
            {
                "tag": item["tag"],
                "subject": item["subject"],
                "potential": item["potential"],
                "evidence": item["evidence"],
            }
            for item in top[:3]
        ],
    }


def compute_quant(
    ledger: dict[str, Any],
    cfg: QuantConfig,
    now: datetime,
    tz: tzinfo | None = None,
) -> dict[str, Any]:
    """纯函数：输入 ledger（questions/attempts），输出 weakPoints + weekly + notes。"""
    tz = tz or now.tzinfo or get_tz("Asia/Shanghai")
    now = now.astimezone(tz)
    # 语文只存档打标，不判因、不进提分量化
    questions: list[dict[str, Any]] = [
        q
        for q in (ledger.get("questions") or [])
        if q.get("subjectKey") != "chinese" and "语文" not in str(q.get("subject") or "")
    ]
    window_start = now - timedelta(days=cfg.recent_days)

    attempts_by_id: dict[str, list[dict[str, Any]]] = {}
    weights: dict[str, float] = {}
    mastery: dict[str, float | None] = {}
    created_by_id: dict[str, datetime] = {}
    relapse_events: list[tuple[str, datetime]] = []
    correct_attempts: Counter[str] = Counter()

    for q in questions:
        qid = q["id"]
        attempts = _attempts(q)
        attempts_by_id[qid] = attempts
        created = parse_dt(q.get("createdAt")) or now
        created_by_id[qid] = created
        last_activity = max([created] + [item["dt"] for item in attempts])
        days = max(0.0, (now - last_activity).total_seconds() / 86400.0)
        recency = 0.5 ** (days / cfg.half_life_days) if cfg.half_life_days > 0 else 1.0
        weights[qid] = (_difficulty(q) / 3.0) * recency
        # 没有掌握度就保持 None（界面显示“—”），不再回退成看起来算过的 0.2
        prob = q.get("mastery")
        mastery[qid] = float(prob) if prob is not None else None

        last_correct: datetime | None = None
        for item in attempts:
            if item["result"] == "correct":
                last_correct = item["dt"]
                correct_attempts[qid] += 1
            elif item["result"] == "wrong":
                if last_correct is not None and item["dt"] - last_correct <= timedelta(
                    days=cfg.relapse_window_days
                ):
                    relapse_events.append((qid, item["dt"]))
                last_correct = None

    scored = [float(q["score"]) for q in questions if q.get("score") not in (None, "")]
    global_avg_score = sum(scored) / len(scored) if scored else 0.0

    groups: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for q in questions:
        subject = str(q.get("subject") or "未分类")
        for tag in q.get("tags") or []:
            groups.setdefault((subject, tag), []).append(q)

    weak_points: list[dict[str, Any]] = []
    insufficient = 0
    for (subject, tag), items in groups.items():
        ids = {q["id"] for q in items}
        n = len(items)
        if n < cfg.min_sample_top:
            insufficient += 1
            continue

        new_window = sum(1 for q in items if created_by_id[q["id"]] >= window_start)
        rel_window = sum(
            1 for (qid, dt) in relapse_events if qid in ids and dt >= window_start
        )
        F = new_window + rel_window

        weight_values = []
        for q in items:
            score = q.get("score")
            if score not in (None, "") and global_avg_score > 0:
                weight_values.append(float(score) / global_avg_score)
            else:
                weight_values.append(STAR_WEIGHT[_difficulty(q)])
        W = sum(weight_values) / len(weight_values)

        classified = [q for q in items if q.get("causeGroup") in ("not_know", "unstable")]
        if classified:
            unstable = sum(1 for q in classified if q.get("causeGroup") == "unstable")
            I = 0.7 + 0.3 * (unstable / len(classified))
        else:
            I = 0.8

        # 知识点掌握度只统计有掌握度的题；全都没有作答记录时为 None
        known = [q for q in items if mastery[q["id"]] is not None]
        weight_sum = sum(weights[q["id"]] for q in known)
        tag_mastery = (
            sum(weights[q["id"]] * float(mastery[q["id"]]) for q in known) / weight_sum
            if known and weight_sum > 0
            else None
        )

        cause_counter = Counter(str(q.get("cause") or "unknown") for q in items)
        cause_breakdown = {
            cause: cause_counter[cause] for cause in CAUSES if cause_counter.get(cause)
        }
        correct_total = sum(correct_attempts[q["id"]] for q in items)
        relapses_total = sum(1 for (qid, _dt) in relapse_events if qid in ids)
        relapse_rate = round(relapses_total / correct_total, 3) if correct_total >= 5 else None

        potential = round(F * W * I, 3)
        weak_points.append(
            {
                "tag": tag,
                "subject": subject,
                "potential": potential,
                "n": n,
                "nWindow": new_window,
                "mastery": round(tag_mastery, 3) if tag_mastery is not None else None,
                "F": F,
                "W": round(W, 3),
                "I": round(I, 3),
                "causeBreakdown": cause_breakdown,
                "relapseRate": relapse_rate,
                "relapseN": relapses_total,
                "correctN": correct_total,
                "evidence": _evidence(tag, cfg, new_window, rel_window, F, W, I, cause_breakdown),
            }
        )

    weak_points.sort(key=lambda item: (-item["potential"], -item["n"], item["tag"]))
    top = [item for item in weak_points if item["potential"] > 0][:TOP_LIMIT]
    weekly = _weekly(questions, created_by_id, relapse_events, top, now)
    return {
        "weakPoints": top,
        "weekly": weekly,
        "notes": {"insufficientTags": insufficient, "tags": len(groups)},
    }
