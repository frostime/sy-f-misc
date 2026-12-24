---
name: quick-draft-method
description: Quick Draft 修复与日记插入的已实现技术路线、关键取舍与兼容说明
updated: 2026-12-23
scope:
  - /src/func/quick-draft/index.tsx
  - /src/func/quick-draft/logic.ts
  - /src/index.ts
  - /tests/quick-draft.test.ts
---

# Quick Draft 修复：技术路线

目标见 [TARGET-SPEC](quick-draft.TARGET-SPEC.md)，状态见 [PLAN](quick-draft.PLAN.md)。

## 1. 入口与创建流程

`openQuickDraft(body?: unknown)` 是快捷键、菜单、WebSocket 的共享入口。

1. 运行时检查 `enabled`、前端类型 `desktop`、`opening` 互斥。
2. `normalizeQuickDraftBody`：字符串 trim，空串视为无标题；`null/undefined` 允许；其它类型拒绝并提示。
3. 取插件实例、快照 `finishMode`、`dailyNoteTemplate`、`zenMode` 和逐维窗口尺寸。
4. `pickQuickDraftNotebook(lsOpenedNotebooks(), DEFAULT_BOX)`：配置 ID 必须在已打开列表中，否则取第一个；不修改配置。
5. `opening = true`，`try/finally` 复位；流程：
   - `createDailynote(notebook.id)`；
   - `/api/filetree/getPathByID`，要求 `data.notebook === notebook.id` 且路径以 `/${dailyNoteId}.sy` 结尾；
   - `window.Lute.NewNodeID()` 生成新 ID；
   - `/api/filetree/createDoc` 传 `{notebook, path: dailyPath.slice(0,-3)+"/"+newId+".sy", title, md:""}`，要求 `code===0` 且 `data.id===newId`；
   - 构造 `tabOption.data`：`blockId/zenMode/finishMode/dailyNoteTemplate/initialTitle/appendState:'none'`；
   - `transferBlockId = newId` 后 `await openTab(...)`，`finally` 清除标记；随后 `openWindow({height,width,tab})`。
6. 文档创建后页签/窗口失败：只移除仍挂载的临时页签并提示文档已保存在今日日记下。

`transferBlockId` 是渲染器局部标记：主窗口自定义页签 `init` 仅当 `frontend==='desktop'` 且 `data.blockId===transferBlockId` 时跳过挂载；标记不序列化，独立窗口和之后移动/恢复的页签正常渲染。

## 2. 注册、平台与生命周期

- `src/index.ts` 在 `registerPlugin(this)` 后立即调用 Quick Draft 的 `registerTab(this)`，早于首个 `await initSetting(this)`。
- `registerTab` 只在 `desktop` / `desktop-window` 执行，按插件实例幂等，`plugin.addTab` 类型名仍为 `new-card-window`。
- `Custom` 模型：`init(custom)` 归一化 `custom.data`，缺 `blockId` 显示错误；有效时挂载 Solid 视图。`destroy(this: Custom)` 清理对应实例。`Map<Custom, DraftRuntime>` 维护每实例状态。
- `mountDraftView` 移除自有页签头 `item--unupdate`；`cleanupRuntime` 从 `custom.editors` 移除并销毁 Protyle。
- `disposeTabs(plugin)` 在插件实际 `onunload` 中停止响应写入许可、释放视图，再用 `getAllTabs(自定义类型)` 找到并关闭自有页签。这也覆盖恢复后尚未激活的页签；文档不删。
- `load(plugin)` 在桌面设置模块启用状态，仅桌面主窗口注册命令 `openQuickDraftWindow` 与菜单 `QuickDraft`。`unload(plugin)` 置禁用，主窗口调用 `delCommand` 和 `unRegisterMenuTopMenu`。
- 不引入 `allowToUse`；模块和设置键始终在 `src/func/index.ts` 注册表中。
- 操作栏独立于设置加载时序。主窗口读取当前启用状态；独立窗口在写入日记或删除前通过 `finish-permission.ts` 的同源 `BroadcastChannel` 向主窗口查询。设置刚变更还未落盘、宿主未广播存储变更时，也不使用独立窗口的旧配置。无法确认时保留草稿；仅关闭无需查询。

## 3. 完成并关闭

控件在草稿视图内部（不是全局 `#status`）。底栏的单稿选择同步到 `custom.data.finishMode`，因此页签移动后会带上当前选择，不改全局设置。

独立窗口原生关窗收尾依据见 [SPIKE-REPORT](quick-draft.SPIKE-REPORT.md)：

- **不使用**自建 Electron 窗口、`src/func/websocket` 或思源私有关窗 IPC，也不另存正文临时文件。
- **元数据协调器**（`startMainLifecycleCoordinator`，随 `registerTab` 启动、随 `disposeTabs` 销毁）：
  - 存储路径：`/data/storage/${pluginName}/quick-draft-pending.json`（独立于 `plugin.saveData()`）。
  - 协议：`lifecycle-sync.ts` 使用 `BroadcastChannel("${pluginName}/quick-draft/lifecycle")` 传递 `update` / `settled` / `pagehide` / `tab_destroy` / `ping` / `pong`；主窗自身视图更新走进程内直接调用（同一 `BroadcastChannel` 实例不会自收消息）。
  - 触发与护栏：`pagehide` 后等待 `1200ms` 宽限期，或仅在有活跃 `open` 记录时每 `15s` `ping` 探测（连续 2 次超时）；通过 `shouldAutoFinalizeDraft` 确认 `enabled`、`state === 'open'`、`appendState === 'none'`、不在 `getAllTabs()`、近 `10s` 无 `tab_destroy`、且无并发执行。
  - `discard` 软隐藏：`/api/attr/setBlockAttrs` 设 `custom-hidden: "true"` 并持久化 `hidden-pending-delete`；下次主窗加载且功能启用时执行 `removeDocByID` 清理。
  - 显式 `finishDraft` 与后台 `attemptAutoFinalize` 共用 `appendDraftToDailyNote`，确保模板替换、事务解析与 `block-ref` DOM 验证完全一致。

`finishDraft(runtime)`：

1. 检查 `busy/disposed`、编辑器 `ready` 且 Protyle 存在。若 `appendState !== 'none'`，按钮仅关闭页签并保留草稿，不再追加或删除。
2. 置 `busy` 后按 `finishMode` 弹出确认（`discard` 提示删除；`append-keep` 提示 Markdown 复制不保留元数据；`reference` 提示写入引用；`keep` 无确认）。忙时在捕获阶段阻止 `dragstart`，防止宿主提前序列化尚未锁定的 `appendState`。
3. 确认后检查 `isRuntimeOwned`（视图未销毁且页签仍挂在父 Wnd 中）。发出追加或删除请求前查询主窗口当前启用状态，回来后再次检查页签归属。
4. 禁用 Protyle，检查 `isUploading()`；调用 `flushEditor`（若运行时没有 `flushPendingTransactions` 则报错保留）。
5. `keep`：关页签保留文档。
6. `discard`：`removeDocByID` 成功才关页签；失败提示，草稿不删。
7. `append-keep` / `reference`：
   - 正文：`/api/export/exportMdContent` `{id, addTitle:false, yfm:false}`，要求 `code===0`、`hPath` 非空、`content` 非空。
   - 引用：`buildQuickDraftReference(blockId)` → `((<id> '草稿'))`，固定锚点不受标题引号/反斜杠影响。
   - `renderDailyNoteTemplate(template, payload)`：要求模板含 `${content}`，仅做字面 `split/join` 替换；其它 `${...}` 与 `{{...}}` 原样保留。
   - `/api/filetree/getPathByID` 取草稿当前 `notebook`。
   - 发送追加前先把 `data.appendState='unknown'`（同步进 `custom.data` 以跨页签移动保存）并更新信号；`/api/block/appendDailyNoteBlock` 传 `{notebook,dataType:'markdown',data}`。
   - 响应 `code!==0` 时复位 `appendState='none'` 并报错（可重试）；`code===0` 后从 `insert` 操作读取首块 ID、日记 ID 和本次新增块的 DOM。
   - 正文模式用首块 ID；引用模式从该操作的 DOM 找到 `data-id` 精确指向草稿的 `block-ref` 所在块，再通过 `/api/block/getBlockDOM` 核实。标题或分隔线在首块时也能验证引用。
   - 响应缺失、`getBlockInfo` 不能确认新增块属于日记，或引用未通过 DOM 验证：保持 `appendState='unknown'`，提示检查日记并保留草稿，禁止再次追加。
   - 验证通过置 `appendState='done'`，关闭页签；草稿文档始终保留。
8. `finally` 恢复编辑器（未销毁且非错误关闭时）并复位 `busy`。

**关键取舍：** 不提供追加后自动删除草稿。`flushPendingTransactions()` 在上游只等待队列排空，事务队列和 fetch 吞掉失败，无法证明最后编辑已经写入内核；因此追加类模式一律保留草稿。`discard` 是唯一显式删除路径，不涉及复制。旧 `autoDelete` 迁移为忽略字段，不迁移为删除。

## 4. 标题、焦点与界面

- `renameDraft`：先用自建 `Dialog` 安全输入框（`input.value = initialTitle`，不拼 HTML），用户确认后调用 `/api/filetree/renameDocByID` 并检查完整响应 `code`；成功后 `/api/block/getBlockInfo` 读回 `rootTitle`，更新 `custom.tab.updateTitle`、本地标题和 `data.initialTitle`。读回失败提示刷新失败，不误报重命名失败。
- `Dialog` 的 `destroyCallback` 与确认/取消统一走 idempotent `finish`，避免关闭 X 时 Promise 悬挂。
- Protyle 构造放 `onMount`；`after(editor)` 内检查未销毁，把 editor 推入 `custom.editors`，设置 ready，并在 `isOwnedTabActive`（页签头 `.item--focus`）时聚焦首个可编辑块或 `focus()`。
- `Alt+Y` 切换模块自己的聚焦类；不移动或重建 Protyle。`quick-draft.scss` 只隐藏该编辑器的面包屑顶栏；仅在独立窗口只有一个草稿页签时弱化其外观并隐藏冗余操作，不隐藏页签行或关窗入口。
- 清理时移除 keydown 监听、销毁 Protyle、移除 editors。

## 5. 测试与兼容

- 纯逻辑抽到 `src/func/quick-draft/logic.ts`，`tests/quick-draft.test.ts` 覆盖参数、笔记本选择、旧 autoDelete 退役、路径/子路径、模板替换、安全引用、尺寸、追加解析、状态文案；并入 `test:runtime-config`。
- 兼容最低 `minAppVersion 3.8.0`：`appendDailyNoteBlock`、`flushPendingTransactions`、`Custom` 的 `init(custom)`/`destroy(this)` 均按上游接口使用；`flushPendingTransactions` 不在旧的类型声明中，使用窄本地接口并运行时检查。
- 生产构建通过，类型检查仍只有基线诊断。用隔离的思源 3.8.10 内核和 Chromium 验证了“标题 + 引用”模板的返回事务 DOM、块归属和引用读回；桌面窗口交互仍待验收。
