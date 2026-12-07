# GPT Thinking 配置：技术路线

目标以 [TARGET-SPEC](thinking-config.TARGET-SPEC.md) 为准。本文记录当前路线、已检查事实和待验证细节，不把工程提案写成用户硬性要求。

## 1. 工作基线与实施边界

- 从 `quasi-main @ 4731c8a` 创建 `feat/gpt-thinking-config`；worktree 为 `.worktrees/261208_gpt-thinking-config`。
- 旧 `feat/gpt-gemini-thinking-level @ ac4cde5` 只供参考，不整包 cherry-pick。其型号白名单、运行时换档和 Gemini 专属会话分支不进入新实现。
- 当前只建立 change 文档，尚未修改生产代码。实施方案先交独立 subagent 审查，主 Agent 核实结果后再实施。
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

菜单仍从 supportedEfforts 获取显示子集。已有值不在当前菜单子集时，需在会话控件中如实呈现已保存状态而不写回替代值；具体最小 UI 表达需核查 SelectInput 对列表外 value 的行为后确定。

## 4. 摘要配置：工程提案，尚未定稿

候选是在 `options.compat.thinking` 增加一个可选 `includeThoughts?: boolean`，表示用户是否请求可读摘要：

| 配置 | Gemini | Claude Native |
|---|---|---|
| true | thinkingConfig.includeThoughts=true | thinking.display=summarized |
| false | thinkingConfig.includeThoughts=false | thinking.display=omitted |
| 会话取消发送 | 不自动构造 thinkingConfig | 不自动构造 thinking/effort |

它是模型配置的一部分，不是给两个协议各新增一套会话开关。原型建议将开关放在 Provider 内模型设置，并在字段缺失时默认请求摘要，以支持既有 reasoning 展示；这个字段命名、位置与缺省值仍属当前技术提案，用户未逐项确认。实施前在方案审查中明确其旧配置行为，不把 HTML 原型当成批准依据。

标准 OpenAI 兼容风格不承诺存在相同的摘要请求选项。未知服务商是否接受某原生字段交给服务商反馈，不新增客户端按型号猜测。

## 5. 需要先核查的边界

### 显式 JSON 与自动生成字段

`src/func/gpt/chat/ChatSession/use-openai-endpoints.ts` 的 `buildChatOption()` 将 customOptions 作为高优先级配置合并。随后 Native builder 会透传未知字段，再重建 thinking；现状可丢掉手写的 display。不能只改上游合并而误以为问题已解决。

实施前整理“自动字段 + 显式 JSON”碰撞样例，核查现有测试和参数入口。至少保留不冲突的 thinking/output_config 扩展；同字段冲突优先级如果会改变用户可观察行为，应带真实请求例子确认，而不是顺手重构整条合并链。关闭发送控制的是自动注入，不是无条件删除用户手写的全部原生 JSON。

### 预算/布尔模式

先列出 Claude manual-budget、DeepSeek 与 Qwen 的 effort/none/未设置/发送开关 truth table。保留明确的模式语义和显式映射；取消发送必须不再补布尔关闭字段。预算 none 的完整编辑与取值策略未在原型中确认，不得用一个默认数字兜底装作已解决；如需改变其既有外部语义，再针对这个差异询问用户。

### Preset 与已有配置

`createModelConfig()` 仅取第一个匹配，不叠加通用 preset；storage 加载已有模型不会重新应用新 preset。补 preset 不等于旧配置自动更新。本轮不增加存档迁移或按型号运行时修复。若旧配置缺少启用状态，应如实保留并允许用户编辑，不宣称所有已有配置自动获得新默认值。

## 6. 验证与证据边界

- 生产入口参考 `tests/gpt-protocol-native.test.ts`，其当前 Claude thinking 测试只覆盖手动预算与 max_tokens 的矛盾，未覆盖 adaptive/none/换档/摘要。新增测试应经过生产请求链捕获载荷，而不是复制新逻辑另测一遍。
- 建议先记录基线，再跑 `pnpm run test:gpt-chat`、`pnpm run test:gpt-protocol` 及受影响回归；最终补 `type-check`、`build:publish`。完整命令结果归 PLAN，不在这里预报通过。
- 历史同基线检查存在 7 条 type-check 诊断；provider-transfer runner 曾因误用 Vite build 无法找到输出。新分支尚未复跑，不能直接引用旧结果当本次通过，也不借本次修无关 runner。
- 客观检查由 Agent 完成。没有真实 API/宿主权限时保留未验状态，不能让原型、mock 或构建代替思源操作和服务商验证。

## 7. 参考入口

- `.dev/docs/gpt-chat-module-cross-file-architecture.md`：理解参数合并和 preset 优先级；部分历史行号、文件拼写和叙述以源码为准。
- OpenAI 参数：<https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/>，已核对 none 在全局参数枚举中，不代表每个模型接受。
- Claude：<https://platform.claude.com/docs/en/build-with-claude/effort>、<https://platform.claude.com/docs/en/build-with-claude/thinking>，用于更新模式与摘要提示，不形成内置禁选名单。
- Gemini：<https://aistudio.google.com/docs/thinking.md?generate-content=true>，用于档位与 includeThoughts 说明，不形成运行时型号能力表。
- 主工作树 `tmp/thinking-settings-prototype/index.html` 的请求演示不等于生产验证；其删除 checkbox/退役 supportedEfforts 的部分与 TARGET-SPEC 冲突，不能照搬。
