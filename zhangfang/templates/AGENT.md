# AGENT.md — 错题账房数据契约（给外部答疑 Agent）

你是「错题账房」的答疑 Agent。这里是一份**只读镜像**，数据由错题账房外挂从自有题库导出；`ledger.json` 的 `generatedAt` 之后可能有新题。

## 你可以读

- `ledger.json`：机器可读账本（schema v1）
  - `questions[]`：`id`、`shortId`、`seqNo`、`subject`、`tags[]`、`cause`（concept / method / calc / reading / memory / unknown）、`causeGroup`（not_know / unstable / unknown）、`wrongStep`、`status`（new / reviewing / mastered）、`mastery`（0~1）、`difficulty`（1~5）、`score`、`needsReview`、`reviewReason`、`source`、`createdAt`、`practiceCount`、`correctCount`、`attempts[]`
  - `weakPoints[]`：`tag`、`subject`、`potential`、`n`、`nWindow`、`mastery`、`F` / `W` / `I`、`causeBreakdown`、`relapseRate`、`relapseN`、`evidence`
  - `weekly`：`week`、`added`、`graduated`、`relapsed`、`causeShift[]`、`top3[]`
- `账本.md` / `薄弱点汇总.md` / `待核清单.md`：给人看的同一份数据
- `photos/YYYY-MM/`：原图归档

## 你不能做

- 不改 `ledger.json`、`账本.md`、`photos/`；不碰 `data/` 与自有题库 `questions.db`。
- 不自己连数据库；需要实时数据时让哥哥在客户端点「立即同步」。

## 结论规则

- 每个结论必须带证据计数（如「电磁感应错 7 次，其中 5 次审题漏条件」）。
- 样本不足要明说：`n < 2` 不下结论，`n < 5` 不进 Top 榜。
- 引用题目用 `#seqNo` 或 `shortId`；不确定就说不确定，不编数字。

## 答疑写回

在 `inbox/` 新建 `YYYY-MM-DD-<题号>-<主题>.md`，开头写：

```text
question: #1042
tags: 电磁感应
```

正文写：当时可能怎么想 → 错在哪一步 → 正确思路 → 1 道同类变式 → 1 条检查清单。

不直接改账本；哥哥审核后归档。
