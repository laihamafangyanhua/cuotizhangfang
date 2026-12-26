from __future__ import annotations

import argparse
import json
import shutil
import sys
import time
from pathlib import Path

from . import __version__, local_db
from .classifier import Classifier, ClassifierError
from .config import Config, ConfigError, default_config_path, render_config
from .exporter import Exporter, ExporterError
from .ledger_db import LedgerDB
from .llm_client import LlmClient
from .local_db import LocalDbError
from .ocr import OcrClient
from .subjects import enabled_subjects
from .review import ReviewError, apply_review
from .schema import assert_schema, connect_ro, find_user
from .util import JsonLogger, ensure_dir
from .watcher import Watcher

TEMPLATES_DIR = Path(__file__).resolve().parents[1] / "templates"
TEMPLATE_FILES = ("AGENT.md", "SKILL.md", "README.md")


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="zhangfang",
        description="错题账房外挂（M1 监听入库 + M2 判因对账 + M3 导出 + M4 量化）",
    )
    parser.add_argument("--version", action="version", version=f"zhangfang {__version__}")
    parser.add_argument(
        "--config",
        default=None,
        help="配置文件路径（默认取 ZHANGFANG_CONFIG，否则 ./config.toml）；要写在子命令之前",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_init = sub.add_parser("init", help="初始化目录、账房库与共享模板")
    p_init.add_argument("--root", default=None, help="账房根目录（配置不存在时用）")

    sub.add_parser("doctor", help="体检：目录、自有题库结构、账房库、模型配置")
    sub.add_parser("watch", help="只跑收件夹监听")
    sub.add_parser("classify", help="判因对账：新题 → 视觉模型复核 + 五类错因")
    sub.add_parser("export", help="账本导出：ledger.json + 账本.md + 薄弱点汇总.md + 待核清单.md + 周报")
    sub.add_parser("quant", help="只算量化并打印摘要（不写文件）")
    p_run_once = sub.add_parser("run-once", help="跑一轮：扫描收件夹 → 判因 → 导出")
    p_run_once.add_argument(
        "--json",
        action="store_true",
        dest="json_output",
        help="以单行 JSON 汇总各阶段结果（局部失败不中断后续阶段，供桌面客户端调用）",
    )
    p_practice = sub.add_parser("practice", help="记录一次作答（correct/wrong），自动重算掌握度并重新导出")
    p_practice.add_argument("--id", required=True, help="题目 id")
    p_practice.add_argument("--result", required=True, choices=local_db.PRACTICE_RESULTS)
    p_practice.add_argument("--json", action="store_true", dest="json_output", help="输出单行 JSON")
    p_review = sub.add_parser("review", help="人工处理待核：cause（确认/改判五类错因）/ ignore / restore")
    p_review.add_argument("--id", required=True, help="题目 id")
    p_review.add_argument("--action", required=True, choices=("cause", "ignore", "restore"))
    p_review.add_argument("--cause", default=None, choices=("concept", "method", "calc", "reading", "memory"))
    p_review.add_argument("--wrong-step", default=None, dest="wrong_step", help="错在第一步（可选，最多 80 字）")
    p_review.add_argument("--json", action="store_true", dest="json_output", help="输出单行 JSON")
    p_subject = sub.add_parser("subject", help="人工改学科（九门之一或 未分类），自动重新导出")
    p_subject.add_argument("--id", required=True, help="题目 id")
    p_subject.add_argument("--subject", required=True, help="目标学科（如 数学 / 物理 / 未分类）")
    p_subject.add_argument("--json", action="store_true", dest="json_output", help="输出单行 JSON")
    sub.add_parser("daemon", help="常驻：每 2 秒扫描收件夹 + 每 5 分钟判因/导出")
    return parser


def _config_path(args: argparse.Namespace) -> Path:
    return Path(args.config).expanduser() if args.config else default_config_path()


def _load_config(args: argparse.Namespace) -> Config:
    return Config.load(_config_path(args))


def _copy_templates(config: Config) -> list[str]:
    shared = config.path("shared")
    ensure_dir(shared)
    copied: list[str] = []
    for name in TEMPLATE_FILES:
        source = TEMPLATES_DIR / name
        destination = shared / name
        if source.exists() and not destination.exists():
            shutil.copy2(source, destination)
            copied.append(name)
    return copied


def cmd_init(args: argparse.Namespace) -> int:
    path = _config_path(args)
    if not path.exists():
        if not args.root:
            print("配置不存在：请同时给 --root 指定账房根目录（如 D:/错题账房）")
            return 2
        ensure_dir(path.parent)
        path.write_text(render_config(args.root), encoding="utf-8")
        print(f"已生成配置：{path}")
    config = _load_config(args)

    for key in ("data_dir", "inbox", "failed", "shared", "photos", "logs", "backup"):
        ensure_dir(config.path(key))
    ensure_dir(config.path("shared") / "inbox")
    local_db.init_db(config.path("questions_db"))
    with LedgerDB(config.path("ledger_db")):
        pass

    copied = _copy_templates(config)
    print(f"账房根目录：{config.root}")
    print(f"自有题库：{config.path('questions_db')}")
    print(f"账房库：{config.path('ledger_db')}")
    print(f"共享文件夹：{config.path('shared')}")
    if copied:
        print("已复制共享模板：" + "、".join(copied))
    print("下一步：编辑 config.toml（[classifier] 的视觉模型 base_url / api_key / model），然后运行 doctor")
    return 0


def cmd_doctor(args: argparse.Namespace) -> int:
    config = _load_config(args)
    failures = 0

    def check(name: str, ok: bool, detail: str = "", warn: bool = False) -> None:
        nonlocal failures
        if ok:
            print(f"[OK]   {name}" + (f"：{detail}" if detail else ""))
        elif warn:
            print(f"[WARN] {name}" + (f"：{detail}" if detail else ""))
        else:
            failures += 1
            print(f"[FAIL] {name}" + (f"：{detail}" if detail else ""))

    for key in ("inbox", "failed", "shared", "photos", "logs"):
        check(f"目录 {key}", config.path(key).exists(), str(config.path(key)))

    try:
        with LedgerDB(config.path("ledger_db")):
            pass
        check("账房库 ledger.db", True, str(config.path("ledger_db")))
    except Exception as exc:  # noqa: BLE001
        check("账房库 ledger.db", False, str(exc))

    try:
        conn = connect_ro(config.path("questions_db"))
        try:
            assert_schema(conn)
            check("自有题库结构", True, str(config.path("questions_db")))
            user = find_user(conn, local_db.LOCAL_USER_EMAIL)
            check("本机账号", bool(user), local_db.LOCAL_USER_EMAIL)
        finally:
            conn.close()
    except Exception as exc:  # noqa: BLE001 - doctor 要把所有问题都列出来
        check("自有题库", False, str(exc))

    has_classifier = bool(config.get("classifier", "base_url")) and bool(
        config.secret("classifier", "api_key")
    )
    check(
        "视觉识图与判因模型",
        has_classifier,
        str(config.get("classifier", "model", "") or "未配置 [classifier].base_url / api_key / model"),
    )
    print("体检通过" if failures == 0 else f"体检失败：{failures} 项")
    return 1 if failures else 0


def _make_watcher(config: Config, ledger: LedgerDB | None = None) -> Watcher:
    ledger = ledger or LedgerDB(config.path("ledger_db"))
    base_url = str(config.get("classifier", "base_url", "") or "").strip()
    model = str(config.get("classifier", "model", "") or "").strip()
    if not base_url or not model:
        raise ConfigError("配置 [classifier].base_url / model 未设置（用于照片识图与判因）")
    key = config.require_secret("classifier", "api_key")
    timeout = float(config.get("classifier", "timeout", 90))
    ocr = OcrClient(base_url, key, model, timeout=timeout, allowed_subjects=enabled_subjects(config))
    logger = JsonLogger(config.path("logs") / "watcher.log")
    return Watcher(config, ledger, ocr, logger)


def _make_classifier(config: Config, ledger: LedgerDB) -> Classifier:
    base_url = str(config.get("classifier", "base_url", "") or "").strip()
    model = str(config.get("classifier", "model", "") or "").strip()
    if not base_url or not model:
        raise ConfigError("配置 [classifier].base_url / model 未设置")
    key = config.require_secret("classifier", "api_key")
    timeout = float(config.get("classifier", "timeout", 90))
    client = LlmClient(base_url, key, model, timeout=timeout)
    logger = JsonLogger(config.path("logs") / "classify.log")
    return Classifier(config, ledger, client.complete_json, logger)


def _make_exporter(config: Config, ledger: LedgerDB) -> Exporter:
    logger = JsonLogger(config.path("logs") / "export.log")
    return Exporter(config, ledger, logger)


def cmd_watch(args: argparse.Namespace) -> int:
    config = _load_config(args)
    watcher = _make_watcher(config)
    try:
        watcher.run_forever(interval=2.0)
    except KeyboardInterrupt:
        print("已停止监听")
    finally:
        watcher.ledger.close()
    return 0


def cmd_classify(args: argparse.Namespace) -> int:
    config = _load_config(args)
    ledger = LedgerDB(config.path("ledger_db"))
    try:
        stats = _make_classifier(config, ledger).run_once()
    finally:
        ledger.close()
    print(stats)
    return 0


def cmd_export(args: argparse.Namespace) -> int:
    config = _load_config(args)
    ledger = LedgerDB(config.path("ledger_db"))
    try:
        stats = _make_exporter(config, ledger).run_once()
    finally:
        ledger.close()
    print(stats)
    return 0


def cmd_quant(args: argparse.Namespace) -> int:
    config = _load_config(args)
    ledger = LedgerDB(config.path("ledger_db"))
    try:
        data, _computed, _cfg = Exporter(config, ledger).compute()
    finally:
        ledger.close()
    print("counts:", data["counts"])
    weak = data.get("weakPoints") or []
    if not weak:
        print("暂无样本 ≥5 题的知识点")
    for index, item in enumerate(weak, start=1):
        print(f"{index}. {item['tag']}（{item['subject']}）P={item['potential']}  {item['evidence']}")
    weekly = data.get("weekly") or {}
    if weekly:
        print(
            f"weekly {weekly['week']}: added={weekly['added']} graduated={weekly['graduated']} "
            f"relapsed={weekly['relapsed']}"
        )
    return 0


def _ledger_item(config: Config, qid: str) -> dict[str, Any] | None:
    """读刚导出的 ledger.json，取回单题最新状态（供 CLI JSON 回传给桌面端）。"""
    path = config.path("shared") / "ledger.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    for item in data.get("questions") or []:
        if item.get("id") == qid:
            return item
    return None


def _action_error(args: argparse.Namespace, exc: Exception) -> int:
    if getattr(args, "json_output", False):
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
    else:
        print(f"错误：{exc}", file=sys.stderr)
    return 1


def _publish_action(
    config: Config, qid: str, action: str, detail: dict[str, Any]
) -> dict[str, Any]:
    ledger = LedgerDB(config.path("ledger_db"))
    try:
        export = _make_exporter(config, ledger).run_once()
    finally:
        ledger.close()
    return {
        "ok": True,
        "action": action,
        "id": qid,
        "question": _ledger_item(config, qid),
        "export": export,
        "detail": detail,
    }


def cmd_practice(args: argparse.Namespace) -> int:
    config = _load_config(args)
    tz = str(config.student("timezone", "Asia/Shanghai"))
    try:
        detail = local_db.add_practice(config.path("questions_db"), args.id, args.result, tz=tz)
        payload = _publish_action(config, args.id, "practice", detail)
    except (LocalDbError, ExporterError, ConfigError) as exc:
        return _action_error(args, exc)
    if args.json_output:
        print(json.dumps(payload, ensure_ascii=False))
    else:
        question = payload.get("question") or {}
        print(
            f"已记录作答：{args.id} {args.result} → 掌握度 {detail['masteryPercent']}%"
            f"（{question.get('status') or detail['status']}，累计 {detail['practiceCount']} 次）"
        )
    return 0


def cmd_review(args: argparse.Namespace) -> int:
    config = _load_config(args)
    try:
        detail = apply_review(
            config.path("questions_db"),
            config.path("ledger_db"),
            args.id,
            args.action,
            cause=args.cause,
            wrong_step=args.wrong_step,
        )
        payload = _publish_action(config, args.id, "review", detail)
    except (ReviewError, ExporterError, ConfigError) as exc:
        return _action_error(args, exc)
    if args.json_output:
        print(json.dumps(payload, ensure_ascii=False))
    else:
        if args.action == "cause":
            print(f"已处理待核：{args.id} → 错因 {detail['cause']}，不再待核")
        elif args.action == "ignore":
            print(f"已忽略待核：{args.id}")
        else:
            print(f"已恢复待核：{args.id}")
    return 0


def cmd_subject(args: argparse.Namespace) -> int:
    config = _load_config(args)
    tz = str(config.student("timezone", "Asia/Shanghai"))
    try:
        detail = local_db.set_subject(config.path("questions_db"), args.id, args.subject, tz=tz)
        payload = _publish_action(config, args.id, "subject", detail)
    except (LocalDbError, ExporterError, ConfigError) as exc:
        return _action_error(args, exc)
    if args.json_output:
        print(json.dumps(payload, ensure_ascii=False))
    else:
        print(f"已改学科：{args.id} → {detail['subject']}")
    return 0


def _run_stage(stage: str, fn, summary: dict[str, Any]) -> dict[str, Any] | None:
    """单阶段容错：记录错误或结果，不拖死后续阶段（常驻/同步管线都能继续导出）。"""
    try:
        result = fn()
        summary[stage] = result
        return result
    except Exception as exc:  # noqa: BLE001 - 同步汇总要把所有失败原因带给客户端
        message = str(exc) or repr(exc)
        summary[stage] = {"error": message}
        summary["errors"].append({"stage": stage, "error": message})
        return None


def cmd_run_once(args: argparse.Namespace) -> int:
    config = _load_config(args)
    ledger = LedgerDB(config.path("ledger_db"))
    summary: dict[str, Any] = {
        "ok": True,
        "watch": None,
        "classify": None,
        "export": None,
        "errors": [],
    }
    try:
        _run_stage("watch", lambda: _make_watcher(config, ledger).scan_once(force_stable=True), summary)
        _run_stage("classify", lambda: _make_classifier(config, ledger).run_once(), summary)
        _run_stage("export", lambda: _make_exporter(config, ledger).run_once(), summary)
    finally:
        ledger.close()

    if getattr(args, "json_output", False):
        print(json.dumps(summary, ensure_ascii=False))
        return 0

    print("watch:", summary["watch"])
    if summary["classify"] and "error" not in summary["classify"]:
        print("classify:", summary["classify"])
    else:
        print("判因跳过：", (summary["classify"] or {}).get("error", "未知"))
    if summary["export"] and "error" not in summary["export"]:
        print("export:", summary["export"])
    else:
        print("导出跳过：", (summary["export"] or {}).get("error", "未知"))
    return 0


def _run_pipeline(config: Config, ledger: LedgerDB, logger: JsonLogger) -> None:
    try:
        stats = _make_classifier(config, ledger).run_once()
        logger.info("daemon.classify", **stats)
    except (ConfigError, ClassifierError) as exc:
        logger.warning("daemon.classify_skipped", reason=str(exc))
    except Exception as exc:  # noqa: BLE001 - 常驻进程不因单轮异常退出
        logger.error("daemon.classify_error", error=repr(exc))
    try:
        stats = _make_exporter(config, ledger).run_once()
        logger.info("daemon.export", **stats)
    except Exception as exc:  # noqa: BLE001
        logger.error("daemon.export_error", error=repr(exc))


def cmd_daemon(args: argparse.Namespace) -> int:
    config = _load_config(args)
    ledger = LedgerDB(config.path("ledger_db"))
    logger = JsonLogger(config.path("logs") / "daemon.log")
    watcher = _make_watcher(config, ledger)
    loop_interval = float(config.get("daemon", "loop_interval_seconds", 300))
    logger.info("daemon.start", loop_interval=loop_interval)
    last_pipeline: float | None = None
    try:
        while True:
            try:
                stats = watcher.scan_once()
                if any(stats.values()):
                    logger.info("daemon.watch", **stats)
            except Exception as exc:  # noqa: BLE001
                logger.error("daemon.watch_error", error=repr(exc))
            now = time.monotonic()
            if last_pipeline is None or now - last_pipeline >= loop_interval:
                last_pipeline = now
                _run_pipeline(config, ledger, logger)
            time.sleep(2.0)
    except KeyboardInterrupt:
        print("已停止常驻")
    finally:
        ledger.close()
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)
    handlers = {
        "init": cmd_init,
        "doctor": cmd_doctor,
        "watch": cmd_watch,
        "classify": cmd_classify,
        "export": cmd_export,
        "quant": cmd_quant,
        "practice": cmd_practice,
        "review": cmd_review,
        "subject": cmd_subject,
        "run-once": cmd_run_once,
        "daemon": cmd_daemon,
    }
    try:
        return handlers[args.command](args)
    except ConfigError as exc:
        print(f"配置错误：{exc}", file=sys.stderr)
        return 2
    except (ClassifierError, ExporterError, LocalDbError, ReviewError) as exc:
        print(f"错误：{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
