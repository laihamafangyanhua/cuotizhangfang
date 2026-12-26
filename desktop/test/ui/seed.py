"""给 UI 冒烟造一份临时账房：2 道题、1 道待核、1 道已判因，并导出 ledger.json。"""
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "zhangfang"))

from zhangfang.config import Config, render_config  # noqa: E402
from zhangfang.exporter import Exporter  # noqa: E402
from zhangfang.ledger_db import LedgerDB  # noqa: E402
from zhangfang.local_db import init_db, save_imported  # noqa: E402

ROOT.mkdir(parents=True, exist_ok=True)
(ROOT / "config.toml").write_text(render_config(str(ROOT)), encoding="utf-8")
db = init_db(ROOT / "data" / "questions.db")

q1 = save_imported(
    db,
    {
        "questionText": "如图，导体棒以速度 v 在匀强磁场中向右运动，求感应电动势。",
        "answerText": "E = BLv",
        "analysis": "用 E=BLv，方向由右手定则判断。",
        "wrongAnswerText": "E = BLv/2",
        "mistakeAnalysis": "有效长度看错。",
        "subject": "物理",
        "tags": ["电磁感应"],
        "difficulty": 4,
        "questionType": "计算题",
    },
    "a" * 40,
    "UI 冒烟",
)
q2 = save_imported(
    db,
    {
        "questionText": "加压后 2SO2 + O2 ⇌ 2SO3 平衡如何移动？",
        "answerText": "向正反应方向移动。",
        "analysis": "加压向气体分子数减少的方向移动。",
        "wrongAnswerText": "不移动",
        "mistakeAnalysis": "忽略压强影响。",
        "subject": "化学",
        "tags": ["化学平衡"],
        "difficulty": 3,
        "questionType": "选择题",
    },
    "b" * 40,
    "UI 冒烟",
)

ledger = LedgerDB(ROOT / "ledger.db")
try:
    ledger.upsert_meta(
        q1,
        cause="unknown",
        cause_group="unknown",
        confidence=0.31,
        needs_review=1,
        review_reason="低置信（0.31）",
        classifier_version=1,
        model="vision",
    )
    ledger.upsert_meta(
        q2,
        cause="method",
        cause_group="method",
        confidence=1.0,
        needs_review=0,
        review_reason=None,
        wrong_step="先看气体分子数变化",
        classifier_version=1,
        model="manual",
    )
finally:
    ledger.close()

cfg = Config.load(ROOT / "config.toml")
ledger = LedgerDB(ROOT / "ledger.db")
try:
    Exporter(cfg, ledger, now=datetime.now(timezone(timedelta(hours=8)))).run_once()
finally:
    ledger.close()

print(f"{q1}\t{q2}")
