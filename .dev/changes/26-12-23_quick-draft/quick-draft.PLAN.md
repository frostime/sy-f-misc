---
name: quick-draft-plan
description: Quick Draft 修复与日记插入的执行状态、问题闭环和待验收项
updated: 2026-12-23
---

# Quick Draft 修复：执行计划

目标见 [TARGET-SPEC](quick-draft.TARGET-SPEC.md)，实现路线见 [METHOD](quick-draft.METHOD.md)。

## Mainline

1. **建立工作单元、设计审查与方案收敛** `[I1–I10]` **已完成**
   - 基线 `main @ 43d216c`，分支 `fix/quick-draft`，worktree `.worktrees/261222_quick-draft`。
   - 两轮 `cdf-codex/gpt-6.2-sol` 审查已吸收：不使用 `allowToUse`、提前注册页签工厂、`getPathByID + createDoc`、显式完成动作、实例清理、逐维尺寸、安全引用等。
2. **实现与修订** `[I1–I8]` **已完成**
   - 启动入口、创建路线、平台注册、标题/焦点、菜单/WebSocket、完成并关闭、日记模板、引用与正文追加、实例清理、插件重载关闭自有页签均已实现。
   - 最终代码复审发现的问题已修复：Zen 操作栏遮挡；移动/关闭后旧视图仍删除的风险；append 状态锁定防重复追加；无保存证明时取消“追加后自动删除”模式；控制栏不再依赖延迟的设置加载；页签 `item--unupdate` 清除；固定引用锚点并在追加后验证真实 block-ref；插件重载不再留空白页签。
3. **自动检查** `[I9]` **已完成**
   - `node --test` 运行 `test:runtime-config` 编译产物：16 项通过（含 10 项 Quick Draft）。
   - 类型检查无 Quick Draft 新诊断；基线已有 7 条无关诊断未变化。
   - 生产 `vite build` 通过（含外部模块与打包）。
4. **真实思源验收与 PR** `[I10]` **<< CURRENT**
   - 待用户在实际思源中验收 UI/内核行为；未获授权不合并。
   - 开发完成后提交分支并创建 PR。

## Current Phase

**目标：** 完成真实宿主待验收说明、提交代码与变化文档，创建 PR。

**范围边界：**

- 不实现被否决的自动删除追加源文档、隐藏预热窗口或 QuickInput 合并。
- 不处理仓库已有的 7 条类型诊断。
- 不在真实思源运行记录的 UI 结果中伪造通过。

**Now:** 准备 commit、推送分支并创建 PR；把真实宿主验收项写入 PR 描述。

## Issues

### I1 · 固定 1 秒等待与重复触发

- Status: done
- 结果：入口改为 `enabled + desktop + opening` 护栏；`opening` 覆盖内核创建到 `openWindow` 派发，`finally` 复位；WebSocket 共用入口。
- 证据：`src/func/quick-draft/index.tsx`、`tests/quick-draft.test.ts`。

### I2 · 失败路径、笔记本校验与创建路线

- Status: done
- 结果：`createDailynote → getPathByID → Lute.NewNodeID → /api/filetree/createDoc`；失败立即提示；配置笔记本必须属于打开列表，否则取首个；不轮询、不缓存旧路径。
- 证据：同文件；路径与笔记本选择单测通过。

### I3 · 平台边界、注册表与页签生命周期

- Status: done
- 结果：不使用 `allowToUse`；运行时判断桌面/独立窗口；`FMiscPlugin.onload` 首个 `await` 前注册工厂；主窗口交接标记按 `blockId`；移动/恢复可渲染；清理 `item--unupdate`；实例 Map 清理；插件卸载关闭自有页签保留文档。

### I4 · 标题、焦点、Zen、尺寸与旧逻辑

- Status: done
- 结果：安全对话框 + 内核响应校验 + `getBlockInfo` 规范化 + `custom.tab.updateTitle`；Protyle `after` 聚焦且激活判断；Zen/操作栏同根容器；`userConst` 逐维回退；移除合成 dblclick 与旧 `autoDelete` 控件。

### I5 · 自动删除与关闭生命周期

- Status: dropped（superseded by explicit finish design）
- 原因：上游关闭钩子与 Solid 异步清理无法可靠区分关闭/移动/重载；追加保存也无法证明，故取消原生关闭删除与追加后删除。
- 结果：原生关闭/移动/重载不写入、不删除；显式 `discard` 才删除；追加类动作保留草稿，通过 `appendState` 锁定防重复追加。

### I6 · 完成并关闭与日记插入

- Status: done（自动检查）；真实宿主验收归 I10
- 结果：`keep / discard / append-keep / reference` 枚举、`${content}` 模板、导出 Markdown 或安全引用、`appendDailyNoteBlock` 事务解析、`getBlockInfo` 与 block-ref DOM 验证、失败/未确认保留草稿并锁定，不再追加；逐实例状态与确认流程。

### I7 · 菜单/命令卸载、WebSocket 与快捷键

- Status: done（自动检查）；真实宿主快捷键行为归 I10
- 结果：`unload` 注销命令与菜单，入口检查启用/桌面/进行中；`disabledByUser` 阻止完成后操作；WebSocket body 仅接受字符串或空值；畸形 body 拒绝并返回错误；插件重载关闭自有页签。

### I8 · 启动耗时真实构成测量

- Status: in progress（代码侧固定延迟已移除，真实宿主计时待验收）
- 结果：固定 1 秒 debounce 与失败 3 秒轮询已移除；创建请求从 3 次以上串行降为 `createDailynote → getPathByID → createDoc`；未在用户本机 SiYuan 加入永久计时日志。若后续仍慢，建议按 TARGET/METHOD 在宿主用临时打点细分窗口启动。

### I9 · 审查与修订

- Status: done
- 设计审查与最终实现审查均由 `cdf-codex/gpt-6.2-sol` 完成；最终审查的 blocking/important 问题已全部处理或被安全策略取消（append-delete）。`openai-codex` 提供方当时网络不可达，用户明确授权 cdf/ciyi。

### I10 · 宿主验收与 PR

- Status: in progress
- 已完成：16 项自动检查、类型诊断基线比对、生产构建。
- 待完成：用户按 TARGET-SPEC §4 验收真实思源；提交 commit、推送 `fix/quick-draft` 并创建 PR（目标 `main`）。
