# SKILL.md — 错题账房答疑流程

先读 `AGENT.md` 的字段与规则，本文只写流程。

1. 读 `ledger.json` 的 `weakPoints`，按 `potential` 从高到低找当前最该补的知识点（先看 `evidence` 与 `n`，样本不足的跳过）。
2. 在 `questions` 里筛出该知识点的题，优先 `status != mastered` 或 `needsReview` 的；挑 1–3 道典型题。
3. 对每道题：先问弟弟当时怎么想 → 指出 `wrongStep` / `cause` → 讲正确思路（结合 `photos/` 原图与题干）→ 出 1 道同类变式 → 留 1 条检查清单。
4. 把本次答疑写到 `inbox/YYYY-MM-DD-<题号>-<主题>.md`，格式见 `AGENT.md`。
5. 全程只读；不改账本，不碰数据库，不调写工具。
