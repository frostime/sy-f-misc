---
name: quick-draft-spike-report
description: SiYuan 3.8.10 独立草稿窗生命周期与 custom-hidden 实测报告
updated: 2026-12-24
---

# Quick Draft Spike 报告：后台收尾信号与 `custom-hidden`

## 1. 背景与待验证问题

前序审查已确认思源 3.8.10（Windows）没有公开的可等待、可取消关窗钩子（原生 `×` 走 `titleBarOverlay` → `SIYUAN_SAVE_CLOSE` → `closeWindow()` → 仅等待工作空间 flush 后 `destroy()`，不再调用 `plugin.onunload()`）。

为避免走自建 Electron 窗口承载 `Protyle` 或依赖 `src/func/websocket` 的重型路线，本实验在真实运行的思源 3.8.10 dev 空间（`H:\Project_Active\SiYuanDevSpace`）部署了临时探针插件 `quick-draft-spike`（测完已清理），验证两个决定方案能否成立的运行时事实：

1. **小窗生命周期信号**：`BroadcastChannel` 的 5s `setInterval` 心跳与主窗 `ping/pong` 探测，在窗口被遮挡、最小化、拖回主窗口、点击原生 `×` 时表现如何；`pagehide` / `unload` / `Custom.beforeDestroy` / `Custom.destroy` 各自何时触发。
2. **`custom-hidden: "true"` 语义**：设上该文档属性后，文档树、全文搜索和 SQL 查询的行为分别是什么，恢复后是否正常。

## 2. 实验环境

- 宿主：SiYuan Desktop `3.8.10`（Windows）
- 工作空间：`H:\Project_Active\SiYuanDevSpace`（API 端口 `4059`）
- 通信通道：独立 `BroadcastChannel("quick-draft-spike-v1")`（与 `sy-f-misc` 完全隔离）
- 探针代码：临时插件 `quick-draft-spike`（Plain CJS，已删除）

## 3. Run 1 结果：`custom-hidden` 与 `saveData()` 重载陷阱

### 3.1 `custom-hidden: "true"`（2 轮往返一致）

| 操作 | 读回属性 | `listDocsByPath` (`showHidden: false`) | `listDocsByPath` (`showHidden: true`) | 全文搜索命中 | SQL 命中 |
|---|---|---|---|---|---|
| 设为 `"true"` | `"true"` | **`false`（已隐藏）** | `true` | **`2`（仍命中）** | **`4`（仍命中）** |
| 设为 `""` | `null` | **`true`（已恢复）** | `true` | `2` | `4` |

结论：
- `custom-hidden: "true"` 是思源内核原生支持的文档树隐藏属性（对应 `kernel/filesys/doc_tree.go`），可逆且立即生效，适合作为 `discard` 的软隐藏缓冲（关窗先隐藏，下次启动再 `removeDocByID`）。
- **它不会把文档从全文搜索和 SQL 中排除**，因此不能替代最终删除。

### 3.2 意外发现：`saveData()` 触发小窗插件重载

Run 1 中探针主窗口每秒调用 `this.saveData()` 写日志，且未覆盖 `onDataChanged()`。结果小窗打开 `0.2s` 后（`09:47:08.077` → `09:47:08.274`）即触发了 `plugin.onunload()` + `plugin.onload()`，随后按 ~1s 周期循环重载 240 次，导致 Run 1 心跳数据作废。

核查本机思源 3.8.10 前端代码确认：
- `saveData()` 会向其他窗口通知 `dataChangePlugins`；
- 宿主检查 `onDataChanged === Plugin.prototype.onDataChanged`，若插件未覆盖 `onDataChanged()`，则直接执行 `onunload()` + `onload()` 重载。

对 `sy-f-misc` 的影响：`FMiscPlugin` 已在 `src/index.ts` 覆盖 `onDataChanged()`，不会触发循环重载；但待处理草稿清单仍应存放在独立工作区文件（如 `/data/storage/${pluginName}/quick-draft-pending.json`，位于 `petal/` 之外），避免无谓触发设置 reconciliation。

## 4. Run 2 结果：生命周期信号（修复探针日志路径后重测）

探针改用 `/api/file/putFile` 写入 `/temp/qd-spike-log.json` 并补充空 `onDataChanged()`。共采集 203 条事件：

| 场景 | 持续时长 / 次数 | `timer` 心跳 (5s) | `ping/pong` (5s) | `tab_beforeDestroy` / `tab_destroy` | `pagehide` / `unload` | 主窗 `getAllTabs()` (`tabInMain`) |
|---|---|---|---|---|---|---|
| **主窗完全遮挡小窗** | ~70s (`10:00:25`–`10:01:35`) | 16 次，最大间隔 `5025ms` | 15 次，最大 RTT `3ms`，**0 丢失** | 无 | 无 | `false` |
| **小窗最小化** | ~68s (`10:01:48`–`10:02:55`, `visibilityState=hidden`) | 15 次；恢复瞬间 1 次 `8107ms` | 16 次，最大 RTT `7ms`，**0 丢失** | 无 | 无 | `false` |
| **拖回主窗口** | 2 次 (`10:03:10`, `10:03:35`) | —（见说明） | —（见说明） | **触发** | 无 | **下一拍变 `true`** |
| **点击系统原生 `×`** | 1 次 (`10:03:56.204`–`.205`) | 立刻停止 | 立刻连续 `PING_MISS`（6 次） | 无 | **同步触发** (`persisted: false`) | `false` |

### 关键细节与纠偏

1. **原生 `×` 会触发 `window.pagehide` 和 `window.unload`**：
   - 时间线：`window_blur` (`10:03:56.204`) → `visibilitychange(hidden)` (`10:03:56.204`) → `window_pagehide(persisted=false)` (`10:03:56.205`) → `window_unload` (`10:03:56.205`)。
   - 此前基于 `window?.destroy()` 文档推测它们可能不触发，被实测证伪。
2. **`tab_destroy` 与 `pagehide` 在两类场景中天然互斥**：
   - 拖回主窗口：`tab_beforeDestroy` + `tab_destroy` 触发，`pagehide`/`unload` 不触发，且 `getAllTabs()` 立刻包含该 `blockId`。
   - 原生 `×`：`pagehide` + `unload` 触发，`tab_beforeDestroy`/`tab_destroy` 不触发，且 `getAllTabs()` 不包含该 `blockId`。
3. **`BroadcastChannel` 不会投递给发送实例自身**：
   - 拖回主窗口后，探针在主窗口内的 `tab_init` 向同一个 `channel` 实例发消息，因此主窗自身的 `onmessage` 未收到。生产代码在主窗口内应直接调用本地状态更新方法，并以 `getAllTabs()` 作为权威判断。

## 5. 未覆盖条件（边界说明）

以下情况本实验未实测，审查时需保持知情：
- 最小化超过 **5 分钟**（可能触发 Chromium 强背景节流）；
- 独立窗口存在多页签时仅关闭其中一个页签，或关闭**最后一个页签**触发自动关窗；
- 在两个独立小窗之间直接拖动（不经过主窗口）；
- 进程崩溃 / 强制结束进程（`pagehide` 不会触发，靠下次启动时的安全策略兜底，不对未经确认的 `open` 草稿自动追加）。

## 6. 落地方案与审查核对清单

基于以上实测证据，采用最轻充分路线：**不引入自建 Electron 窗口、不引入 `src/func/websocket` 依赖、不另存正文临时文件、不劫持私有关窗 IPC**。

1. **待处理清单（仅元数据）**：主窗口维护 `PendingDraftRecord[]`（`blockId`, `finishMode`, `dailyNoteTemplate`, `appendState`, `state`, `updatedAt`），持久化至 `/data/storage/${pluginName}/quick-draft-pending.json`。
2. **后台收尾信号组合**：
   - 小窗同步上报 `update` / `settled` / `tab_destroy` / `pagehide`（仅 `desktop-window` 且 `!persisted`），并响应主窗 `ping`。
   - 收到 `pagehide` 后等待短宽限期（如 `1200ms`），确认 `enabled`、`state === 'open'`、`appendState === 'none'`、不在 `getAllTabs()`、近期无 `tab_destroy`，再执行收尾。
   - 低频兜底探活（仅在存在活跃 `open` 记录时运行，无空闲开销）：每 `15s` 发一次 `ping`，连续 2 次无 `pong` 且满足上述护栏时触发收尾。
3. **读写分离与安全底线**：
   - `keep`：仅移除记录；
   - `discard`：打 `custom-hidden: "true"` 并标为 `hidden-pending-delete`，下次主窗加载时真删；
   - `append-keep` / `reference`：复用现有导出、模板、事务解析与 `block-ref` DOM 验证逻辑；空正文在后台自动收尾时安静跳过/保留；失败或未确认时保留草稿、锁定 `appendState` 并弹出错误提示；
   - 显式「完成」按钮保留，并通过 `settled` 状态与后台收尾互斥，绝不重复追加；
   - 插件加载时仅清理已确认 `hidden-pending-delete` 的草稿，不对上次未关闭的 `open` 记录盲目自动追加。
4. **审查重点**：
   - 主窗与小窗同一 `BroadcastChannel` 实例不自收消息，主窗本地操作须走进程内回调。
   - `finishMode` 变更与 `pagehide` 顺序（同源 `BroadcastChannel` FIFO）。
   - `append-keep` / `reference` 显式完成与 `pagehide` 之间不发生双写。
   - 拖回主窗口、插件禁用、插件重载均不触发写入或隐藏/删除。
   - 独立存储路径不触发 `plugin.saveData()` / `onDataChanged()`。
