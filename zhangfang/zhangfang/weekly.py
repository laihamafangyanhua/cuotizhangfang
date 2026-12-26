from __future__ import annotations

from typing import Any


def render_weekly_md(weekly: dict[str, Any]) -> str:
    lines = [
        f"# 周报 {weekly['week']}（{weekly['range'][0]} ~ {weekly['range'][1]}）",
        "",
        f"- 本周新增：{weekly['added']} 题",
        f"- 本周毕业：{weekly['graduated']} 题",
        f"- 本周复发：{weekly['relapsed']} 次",
        "",
        "## 错因变化",
        "",
    ]
    shift = weekly.get("causeShift") or []
    if shift:
        lines += ["| 错因 | 本周 | 上周 |", "|---|---|---|"]
        for item in shift:
            lines.append(f"| {item['label']} | {item['thisWeek']} | {item['lastWeek']} |")
    else:
        lines.append("本周与上周都没有新增错题。")

    lines += ["", "## 下周先补这 3 个", ""]
    top3 = weekly.get("top3") or []
    if top3:
        for index, item in enumerate(top3, start=1):
            lines.append(
                f"{index}. **{item['tag']}**（{item['subject']}）P={item['potential']} —— {item['evidence']}"
            )
    else:
        lines.append("暂无样本 ≥5 题的知识点，先继续积累。")
    lines.append("")
    return "\n".join(lines)
