# Quick Draft（QuickNote）修复与日记插入

- 状态：PR [#52](https://github.com/frostime/sy-f-misc/pull/52) 的审查修正在分支工作树完成，待真实思源桌面 UI 验收。未合并、未发布。
- 创建：2026-12-23T16:55:25+08:00
- 更新：2026-12-24
- 基线：`main @ 43d216c`（release 7.18.2）。
- 分支：`fix/quick-draft`；worktree：`.worktrees/261222_quick-draft`。
- 按 `change-based-development` SKILL 管理。

阅读顺序：[TARGET-SPEC](quick-draft.TARGET-SPEC.md) → [METHOD](quick-draft.METHOD.md) → [PLAN](quick-draft.PLAN.md)。

范围：只修复 Quick Draft / QuickNote 并增加“完成并关闭”时的日记插入；不合并 QuickInput，不做隐藏预热窗口或 Electron 私有 API。原生关闭/移动/重载不写入或删除文档。

验证状态及下一步见 [PLAN](quick-draft.PLAN.md#current-phase)。
