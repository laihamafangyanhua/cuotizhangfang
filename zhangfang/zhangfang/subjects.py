"""高中学段九门学科的唯一口径，以及「启用学科」配置读取。

默认九门全开（语文、数学、英语、物理、化学、生物、历史、地理、政治）。
客户端设置页可以把不需要的学科关掉，写入 config.toml 的 [student].enabled_subjects；
识图（OCR）只允许模型在启用学科里选，判因/导出也只处理启用学科，避免「生物被判成历史」这类越界误判。
"""

from __future__ import annotations

from typing import Any

# 顺序即界面/文档的默认顺序：语数英 + 理化生 + 政史地（高中九门）
ALL_SUBJECTS: tuple[tuple[str, str], ...] = (
    ("chinese", "语文"),
    ("math", "数学"),
    ("english", "英语"),
    ("physics", "物理"),
    ("chemistry", "化学"),
    ("biology", "生物"),
    ("politics", "政治"),
    ("history", "历史"),
    ("geography", "地理"),
)

SUBJECT_NAMES: list[str] = [name for _key, name in ALL_SUBJECTS]
SUBJECT_KEYS: dict[str, str] = {name: key for key, name in ALL_SUBJECTS}
NAME_BY_KEY: dict[str, str] = {key: name for key, name in ALL_SUBJECTS}
DEFAULT_ENABLED: list[str] = list(SUBJECT_NAMES)
UNCLASSIFIED = "未分类"
OTHER_KEY = "other"

# 容易出现的同义写法（模型返回键名、英文名或带「题/学科」后缀时兜底）→ 统一映射到九门中文名
_ALIASES: dict[str, str] = {
    **{name: name for name in SUBJECT_NAMES},
    **{key: name for key, name in ALL_SUBJECTS},
    **{name + "题": name for name in SUBJECT_NAMES},
    **{name + "学科": name for name in SUBJECT_NAMES},
    "思想政治": "政治",
    "道法": "政治",
    "道德与法治": "政治",
    "生物学": "生物",
    "地理学": "地理",
    "mathematics": "数学",
    "未分类": UNCLASSIFIED,
    "其他": UNCLASSIFIED,
    "other": UNCLASSIFIED,
    "unknown": UNCLASSIFIED,
}


def normalize_subject(raw: Any) -> tuple[str, str]:
    """把任意写法归一成 (学科中文名, key)；认不出来一律归「未分类」（key=other）。"""
    text = str(raw or "").strip()
    if not text:
        return UNCLASSIFIED, OTHER_KEY
    if text in _ALIASES:
        name = _ALIASES[text]
        return (name, SUBJECT_KEYS[name]) if name in SUBJECT_KEYS else (UNCLASSIFIED, OTHER_KEY)
    lowered = text.lower()
    if lowered in _ALIASES:
        name = _ALIASES[lowered]
        return (name, SUBJECT_KEYS[name]) if name in SUBJECT_KEYS else (UNCLASSIFIED, OTHER_KEY)
    # 去掉「高中 / 高一…高三」等前缀再试一次
    for prefix in ("高中", "高一", "高二", "高三"):
        if text.startswith(prefix) and len(text) > len(prefix):
            return normalize_subject(text[len(prefix):])
    return UNCLASSIFIED, OTHER_KEY


def subject_key(raw: Any) -> str:
    return normalize_subject(raw)[1]


def is_known_subject(raw: Any) -> bool:
    return normalize_subject(raw)[0] != UNCLASSIFIED


def normalize_enabled(raw: Any) -> list[str]:
    """规范化启用学科列表（按 ALL_SUBJECTS 顺序、去重）；没有合法项时回退九门全开。"""
    if isinstance(raw, str):
        items = [part.strip() for part in raw.replace("，", ",").split(",") if part.strip()]
    elif isinstance(raw, (list, tuple, set)):
        items = list(raw)
    else:
        items = []
    picked: set[str] = set()
    for item in items:
        name, key = normalize_subject(item)
        if name != UNCLASSIFIED:
            picked.add(name)
    if not picked:
        return list(DEFAULT_ENABLED)
    return [name for name in SUBJECT_NAMES if name in picked]


def enabled_subjects(config: Any = None) -> list[str]:
    """读取 [student].enabled_subjects；缺省/非法/为空时回退高中九门全开。"""
    if config is None:
        return list(DEFAULT_ENABLED)
    try:
        raw = config.student("enabled_subjects", None)
    except Exception:  # noqa: BLE001 - 配置读取异常不应阻断流水线，按默认九门处理
        raw = None
    return normalize_enabled(raw)


def is_subject_allowed(raw: Any, enabled: list[str] | None = None) -> bool:
    """未分类（以及不在九门里的历史自定义学科）始终保留；九门里只保留被启用的。"""
    name, _key = normalize_subject(raw)
    if name == UNCLASSIFIED:
        return True
    allowed = enabled if enabled is not None else DEFAULT_ENABLED
    return name in allowed
