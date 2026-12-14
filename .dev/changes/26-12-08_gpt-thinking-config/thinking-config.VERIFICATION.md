# GPT Thinking 配置：验证与独立审查

验证时间：2026-12-08T03:30:45+08:00。基线为 `4731c8a`，实现位于 `feat/gpt-thinking-config`。本文只记录本变更的证据，不表示真实服务商接受任意档位。

## 自动验证

| 检查 | 结果 | 工作树日志 |
|---|---|---|
| `pnpm run test:gpt-chat` | 40/40 | `tmp/thinking-final-chat.log` |
| `pnpm run test:gpt-protocol` | 132/132：parser 47 + 请求/回放 85 | `tmp/thinking-final-protocol.log` |
| `pnpm run test:gpt-archive` | 5/5 | `tmp/thinking-final-archive.log` |
| `pnpm run test:gpt-tools` | 38/38 | `tmp/thinking-final-tools.log` |
| Provider transfer 的现有测试，用 esbuild 单独打包执行 | 10/10 | `tmp/thinking-final-provider-transfer.log` |
| `pnpm run type-check` | exit 2；7 条既有诊断，无新增 | `tmp/thinking-final-types.log` |
| `pnpm run build:publish` | exit 0；审查修正后已重跑 | `tmp/thinking-final-build.log` |
| `git diff --check` | exit 0 | 仅 Git 换行转换提醒 |

共 **225 项测试通过**。原版 Provider transfer runner 误用 Vite build，未在本轮顺手修复；单独验证复用的是原测试和 Vite 所带 esbuild，未新增依赖。

类型检查基线在未改的主工作树重跑：docfile-tools 4 条、provider-transfer 1 条、ProviderSettingV2 2 条。将诊断位置的行列变化标准化后，本分支 7 条错误文本与基线完全相同。类型检查没有通过，不能写成零错误。

新增契约测试经过生产 `complete()`、adapter、Native builder 与解析链，只替换宿主和网络边界。Preset 测试使用 SDK 的真实 pure deepMerge 叶模块，没有复制算法作为假实现。

红绿证据：修改请求代码前，新增测试确实复现 OpenAI none 被删除，以及关闭发送后 DeepSeek 仍自动补 thinking。日志为 `tmp/thinking-red.log`；修改后上述用例及其余契约用例通过。

覆盖的主要合同：列表外值不被 clamp、Claude minimal 原样、Gemini 未知型号 xhigh 原样、字符串 none 与取消发送不同、显式映射、原始输入不被改写、摘要默认与显式关闭、完整原生 JSON 控制块和局部扩展、预算/布尔模式保留、服务商错误不自动重试及手动 opt-out、新建 Claude preset 的生产请求。

## 独立代码审查

独立 subagent 未继承实现会话，只得到用户目标、change 文档及 diff 基线；只读审查 `4731c8a` 到实现工作树的差异。已加载 `review-code`、`review-code-correctness`、`review-code-maintainability`，先做 Stage 0，再做正确性与结构审查。

初次结论为 **Ready to merge；无 Blocker/Major**，仍需宿主/真实 API 验证。主 Agent 已核对其源文件指针和触发条件。

Stage 0 的实际变化：

- 配置合同：新增可选模型级摘要字段；supportedEfforts 从“菜单 + 请求校正”变为仅菜单；显式原生 JSON 优先级明确。配置仍由原存储系统拥有，没有新存储设施或迁移。
- 失败语义：不再自动换档以规避服务商拒绝；错误正常呈现，用户取消发送作为 fallback。这是用户明确要求。
- 既有值语义：OpenAI/Claude adaptive 的 none 从省略变为字面发送；Gemini 的 none 从预算 0 变为字面 thinkingLevel。预算/布尔模式另按明确规则处理。
- 状态/确定性、执行/并发、资源/规模、信任/权限没有新增机制。无新后台任务、型号表、重试、会话状态模块或通用配置框架。
- 可逆性：实现可回退，无批量存档改写；可选字段和行为语义的改变仍是实际的配置合同变化，不能说成“完全没有合同变化”。

审查反馈处理：

1. 旧 Gemini budgetMap 成为不生效的保留字段：已在 Provider 帮助及存在旧 budgetMap 的模型面板中加入可见说明，不删存档、不增加清除机制。
2. Provider 内模式说明/编辑分派点较多：确认局限于原有编辑面板，服务于真实模式差异。本轮不为此新增描述对象框架或跨模块抽象。
3. 显式 bool 不能回到“缺省”：当前 true 与缺省等价，没有行为缺陷，不增加三态控件。

独立审查已复核两处 budgetMap 提示：均为纯展示，未改变 checkbox/菜单行为，也无新状态或配置写入。

后续审查发现：Claude 显式 `thinking.type` 改为预算模式后，仍会收到 adaptive 自动生成的 effort。已修正：显式模式不同则不补 effort；手写 `output_config` 仍保留；显式 adaptive 不受影响。回归测试在修复前捕获到多余的 `effort: "high"`，修复后协议测试 133/133、发布构建通过（`tmp/thinking-override-{red,green,build}.log`）。宿主和真实 API 验收仍未完成。

## 尚未验证：真实服务商与思源宿主

没有使用真实 API key，也没有在思源中操作新构建。自动测试不证明服务商接受 none/minimal/xhigh 等值；拒绝这些值可以是预期结果。

宿主验收建议：

1. 在 Provider 模型设置只勾 low/high，确认会话与快捷菜单显示相应子集。再勾 xhigh，确认可选，不被 preset 恢复覆盖。
2. 切换到菜单子集不包含当前保存值的模型，确认设置页如实标出已保存值，不写回另一档。
3. 字符串模式勾选 none 与取消发送分别操作；取消后快捷菜单标题为“不设置”，重新开启保留原选择。服务商拒绝档位时可取消发送后重试。
4. Gemini/Claude 分别开关返回摘要；检查请求对应字段及 reasoning 面板。实际能否返回由服务商和模型决定；关闭摘要不等于关闭思考。
5. 带旧 Gemini budgetMap 的配置应出现“不再用于当前 Native 请求”的提示；原配置未被自动删除。

这些剩余项是验证缺口，不是已完成的用户验收。未合并到 main/quasi-main，未推送。
