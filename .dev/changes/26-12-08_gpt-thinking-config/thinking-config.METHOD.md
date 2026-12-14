# GPT Thinking 配置：技术路线

目标以 [TARGET-SPEC](thinking-config.TARGET-SPEC.md) 为准。本文记录当前路线、已检查事实和待验证细节，不把工程提案写成用户硬性要求。

## 1. 工作基线与实施边界

- 从 `quasi-main @ 4731c8a` 创建 `feat/gpt-thinking-config`；worktree 为 `.worktrees/261208_gpt-thinking-config`。
- 旧 `feat/gpt-gemini-thinking-level @ ac4cde5` 只供参考，不整包 cherry-pick。其型号白名单、运行时换档和 Gemini 专属会话分支不进入新实现。
- 用户已授权按文档开始实施；文档与路线已经独立只读审查。完成后另起独立 subagent，按 `review-code` 的 Stage 0、正确性与可维护性规范审查实际 diff，主 Agent 核实反馈。
- 请求流程仍由通用 adapter 和各 Native builder 拥有，不新增统一型号能力解析器或 Gemini 会话状态模块。

## 2. 已检查的基线与拟改位置

下表路径相对仓库根目录；事实核对基线为 `4731c8a`。

| 文件 | 已检查事实 | 当前路线 |
|---|---|---|
| `src/func/gpt/openai/adapter.ts` | `clampEffort` 根据 supportedEfforts 先找更高档，再找更低档；OpenAI 标准风格删除 none；Qwen/DeepSeek 在没 effort 时仍补布尔开关 | 删除 clamp 消费，不删除配置字段；标准字符串 none 原样处理；没有有效发送意图时停止自动注入 |
| `src/func/gpt/openai/claude-complete.ts` | adaptive 内置 minimal→low；none 与缺失值走相同分支；thinking 对象被重建 | 删除默认换档，区分字符串 none/缺失；由配置表达摘要意图，保留无冲突扩展 |
| `src/func/gpt/openai/gemini-complete.ts` | 目前使用 budgetMap/内置预算表生成 thinkingBudget | 用 thinkingLevel，按用户映射或原值发送；通过配置生成 includeThoughts，无型号表 |
| `src/func/gpt/setting/ProviderSettingV2.tsx` | checkbox 编辑 supportedEfforts；字符串 none 行不能填映射；帮助描述 clamp 和 minimal 默认替换 | checkbox 完整保留；支持字符串 none 的显式映射；更新模式说明、发送示例与摘要设置 |
| `src/func/gpt/setting/ChatSetting.tsx` | supportedEfforts 过滤选项，发送开关另存；首次启用且无值时选默认档 | 保留过滤与已有值；只修正文案、none 语义及开关行为，不另造 Gemini 控件 |
| `src/func/gpt/chat/main.tsx` | 快捷菜单按 supportedEfforts 过滤；不设置写 toggle=false，但标题只读保存的 effort | 保留用户过滤；标题与 toggle 一致；不得为 Gemini 复制分支 |
| `src/func/gpt/model/preset.ts` | 只匹配第一条，不合并通用兜底；部分具体 Claude preset 没有 compat.thinking.enabled | 为新建配置补正确启用/模式与推荐项目，不以 runtime 型号覆盖用户 |
| `src/func/gpt/types.ts` | thinking 下已有 enabled、supportedEfforts、effortMap、budgetMap、claudeMode、thinkingStyle | supportedEfforts 注释改成用户菜单配置；只按实际需要新增摘要字段，沿用其他字段 |

`adapter.ts` 的 capabilities/unsupported 还会过滤参数。实施前要核查其与用户 enabled、发送开关的关系：删除内置换档不意味着删除用户明确的禁用配置，也不能让错误的 preset 状态使用户所选值无效。

## 3. 请求构造顺序

1. 读取已有会话发送开关；关闭则不自动生成思考控制字段。保留保存的 effort。
2. 用户启用参数适配且提供值时，按所选协议/模式处理。字符串模式不把 none 当缺失。
3. 仅应用用户显式填写的字符串映射，或所选预算/布尔模式所需翻译。不使用 supportedEfforts 校验或修正请求值。
4. 在对应 Native builder 中写入原生字段和明确的摘要配置。错误沿用现有展示路径，不自动试别的值。

菜单仍从 supportedEfforts 获取显示子集。已有值不在当前菜单子集时，会话下拉中补一项带“已保存，不在可选范围”的当前值，不写回替代值；切换到用户勾选的档位后，该额外项自然消失。快捷菜单仍只列用户配置的子集。

## 4. 摘要配置：当前采用的工程方案

在 `options.compat.thinking` 增加可选 `includeThoughts?: boolean`，表示用户是否请求可读摘要：

| 配置 | Gemini | Claude Native |
|---|---|---|
| true | thinkingConfig.includeThoughts=true | thinking.display=summarized |
| false | thinkingConfig.includeThoughts=false | thinking.display=omitted |
| 会话取消发送 | 不自动构造 thinkingConfig | 不自动构造 thinking/effort |

它是模型配置的一部分，开关放在 Provider 内模型设置，不新增会话摘要状态。字段缺失时默认请求摘要，以支持既有 reasoning 展示；无需写回旧存档。实施前已向用户说明采用这一方案。字段名称和放置仍属于技术路线，不作为 TARGET-SPEC 对其他实现方式的硬性限制。

标准 OpenAI 兼容风格不承诺存在相同的摘要请求选项。未知服务商是否接受某原生字段交给服务商反馈，不新增客户端按型号猜测。

## 5. 需要先核查的边界

### 显式 JSON 与自动生成字段

`src/func/gpt/chat/ChatSession/use-openai-endpoints.ts` 的 `buildChatOption()` 将 customOptions 作为高优先级配置合并。随后 Native builder 会透传未知字段，再重建 thinking；现状可丢掉手写的 display。不能只改上游合并而误以为问题已解决。

沿用上游显式 JSON 高优先级约定。局部扩展合入自动字段，同名字段由显式值覆盖。若用户已给出完整原生控制模式（Claude thinking.type，或 Gemini thinkingConfig.thinkingLevel/thinkingBudget），整块以显式配置为准，不混入另一模式的预算、档位或摘要默认值。Claude 仅在配置模式和最终发送的 `thinking.type` 都是 adaptive 时自动补 `output_config.effort`；用户手写的 `output_config` 字段始终保留。关闭发送只停止自动注入，不删除手写原生 JSON。由生产链测试覆盖碰撞，不新增通用合并框架。

### 预算/布尔模式

保留已有模式语义：Claude manual-budget 的 none 不自动注入 thinking；DeepSeek 的 none 生成 thinking.type=disabled 且不发 effort；Qwen 的 none 生成 enable_thinking=false。这些不是标准字符串模式，不套用“none 字面值”规则。所有模式中，effort 缺失或会话取消发送均不补关闭字段，显式原生 JSON 仍可透传。Provider 必须按所选模式说明上述差异。

### Preset 与已有配置

`createModelConfig()` 仅取第一个匹配，不叠加通用 preset；storage 加载已有模型不会重新应用新 preset。补 preset 不等于旧配置自动更新。本轮不增加存档迁移或按型号运行时修复。若旧配置缺少启用状态，应如实保留并允许用户编辑，不宣称所有已有配置自动获得新默认值。

## 6. 验证与证据边界

- 测试经过 `tests/gpt-protocol-native.test.ts` 的真实 complete 请求链，验证原值/none/换档移除、摘要、显式 JSON、预算/布尔与预设，不复制生产算法作为被测替身。
- Runner 将 SDK 根导入定位到其已安装的 `settings/utils.mjs`，使用真实 pure deepMerge，避免加载宿主 UI，也避免复制库算法。
- 新分支已经完成测试、类型诊断基线比较及构建；完整结果与独立审查见 [VERIFICATION](thinking-config.VERIFICATION.md)。原版 provider-transfer runner 未顺手修复。
- 没有真实 API/思源宿主验收证据；不能让 mock 或构建替代这些检查。

## 7. 参考入口

- `.dev/docs/gpt-chat-module-cross-file-architecture.md`：理解参数合并和 preset 优先级；部分历史行号、文件拼写和叙述以源码为准。
- OpenAI 参数：<https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/>，已核对 none 在全局参数枚举中，不代表每个模型接受。
- Claude：<https://platform.claude.com/docs/en/build-with-claude/effort>、<https://platform.claude.com/docs/en/build-with-claude/thinking>，用于更新模式与摘要提示，不形成内置禁选名单。
- Gemini：<https://aistudio.google.com/docs/thinking.md?generate-content=true>，用于档位与 includeThoughts 说明，不形成运行时型号能力表。
- 主工作树 `tmp/thinking-settings-prototype/index.html` 的请求演示不等于生产验证；其删除 checkbox/退役 supportedEfforts 的部分与 TARGET-SPEC 冲突，不能照搬。
