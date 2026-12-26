"""错因五类与「不会 / 不稳」分组的唯一定义。"""

from __future__ import annotations

CAUSES = ("concept", "method", "calc", "reading", "memory", "unknown")

CAUSE_GROUP = {
    "concept": "not_know",
    "method": "not_know",
    "memory": "not_know",
    "calc": "unstable",
    "reading": "unstable",
    "unknown": "unknown",
}

CAUSE_LABELS = {
    "concept": "概念不懂",
    "method": "方法不会",
    "calc": "计算失误",
    "reading": "审题漏条件",
    "memory": "记忆混淆",
    "unknown": "未判定",
}

GROUP_LABELS = {
    "not_know": "不会",
    "unstable": "不稳",
    "unknown": "未判定",
}
