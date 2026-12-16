# GPT 对话 Thinking 评审反馈

**评审建议：需修改（Changes requested）。** 保留本次协议改造：会话选择的字符串档位不再被菜单范围自动换档，`none` 和“不设置”也有所区分。暂不视为验收通过：缺少发送开关对象的新会话无法使用推理快捷菜单，部分迁移过的 OpenAI 模型也没有遵从 Provider 的显式关闭状态。两处根因都早于本次合并；但它们直接影响本次需要兑现的用户操作。

**审查范围。** `sy-f-misc` 的 `quasi-main` 合并提交 `e9159d7b56ee45a745d38c4ca1e5851d2366328a`，对比其第一父提交 `06630cc43434447924b1025244f50d4e550d15dc`，含 Claude 显式模式修正 `8b01fad`。以 [Thinking 配置目标约定](thinking-config.TARGET-SPEC.md) 为准：菜单范围只影响可选项，发包采用用户所选档位或显式映射，不发送时不自动补思考字段，原生 JSON 覆盖仍有效。下面的路径均相对仓库根目录，行号以 `e9159d7` 为准。这是本地评审反馈，不是 GitHub PR 评论或合并决定。

## 1. Major：新会话第一次用推理快捷菜单会抛错

**位置：** `src/func/gpt/chat/main.tsx:131–134,157–171,1357–1378`；`src/func/gpt/model/config.ts:20–36`。

**触发与影响：** 新会话沿用默认配置，且当前模型没有通过 `enabledByDefault` 初始化任何参数开关时，`chatOptionToggles` 不存在。此时在聊天快捷菜单点 `high` 或“不设置”，两条路径都先对不存在的对象做嵌套更新，并抛出 `TypeError: Cannot read properties of undefined (reading 'reasoning_effort')`。前者没有保存档位，后者也没有写入“不发送”状态。用生产菜单回调、实际默认配置、Claude preset 和 `useStoreRef` 已复现；初始化 `chatOptionToggles: {}` 后两个动作都成功。此缺陷在基线已存在。

**建议与回归测试：** 沿用 `ChatSetting.tsx:185–197` 的做法：以 `chatOptionToggles ?? {}` 为底，只更新 `reasoning_effort`，再写回整个开关对象；不要只补新会话默认值，旧会话也可能缺该字段。用缺少该对象的新配置分别点击 `high` 和“不设置”，断言无异常；然后用保存了 `high` 且有其他开关的配置验证取消发送只改目标开关，不清空档位或其他设置。

## 2. Major：旧 OpenAI 模型的兼容字段覆盖了 Provider 的显式关闭

**位置：** `src/func/gpt/openai/adapter.ts:212–219`；`src/func/gpt/model/config_migration.ts:295–300`；`src/func/gpt/setting/ProviderSettingV2.tsx:647–655`。

**触发与影响：** 迁移后的旧 OpenAI 模型可同时有 `capabilities.reasoningEffort=true` 和新的兼容设置。用户在 Provider 里关闭“启用 Reasoning”后，新字段明确为 `compat.thinking.enabled=false`，但请求过滤把它与“未设置”当成一回事，仍允许旧字段放行。用生产 `complete()` 加 mock fetch 已确认：会话仍选 `high` 时，关闭 Provider 开关的请求仍带 `reasoning_effort:"high"`；去掉旧字段后才不发。会话级“不发送”仍有效，不能替代 Provider 级开关应有的语义。此缺陷在基线已存在，本次新增的界面文案明确承诺关闭不自动发送。

**建议与回归测试：** 新开关明确为 `false` 时不走旧值回退；只有新值缺失时才读 `capabilities.reasoningEffort`。补请求级测试：旧字段为 true 时，分别传入新字段 false、缺失、true，验证 false 不发而其余按原有兼容规则处理；再确认会话级关闭仍优先阻止自动发包，手写原生扩展字段不受影响。

## 3. Minor：Claude 显式关闭 thinking 后仍会删除采样参数

**位置：** `src/func/gpt/openai/claude-complete.ts:163–191`。

**触发与影响：** Claude 模型设置为 adaptive，会话选 `high`，但自定义 JSON 指定 `thinking: { "type": "disabled" }`，同时设置温度（例如 `temperature: 0.7`）。最终 payload 正确保留 `disabled`，却仍删除 `temperature` 和 `top_p`。在生产构造链用 mock fetch 对照，关闭会话的 effort 发送开关后，最终模式仍是 disabled，温度才恢复为 0.7。这是本次改造让显式 disabled 生效后暴露出的回归：最终模式与采样处理使用了不同判断。

**建议与回归测试：** 让采样参数处理看最终发送的 `thinking.type`，不要仅凭会话是否选了 effort。断言显式 disabled 保留温度和 `top_p`，同时用最终确实启用 thinking 的现有路径守住原采样约定。

## 另行跟进：Gemini 的局部原生 JSON 会覆盖整块生成配置

**位置：** `src/func/gpt/openai/gemini-complete.ts:172–179,194–198,203–212`。

**触发与影响：** 会话设置 `temperature: 0.7`、`max_tokens: 5000`，只手写 `generationConfig.thinkingConfig.includeThoughts=false`。请求中保留摘要开关，但原本应进入 `generationConfig` 的 `temperature` 和 `maxOutputTokens` 都消失了。生产构造链已复现。原因是基线已有的顶层覆盖；不是本次改动引入，不作为此次阻断。

**建议与回归测试：** 后续在 Gemini builder 合并生成配置，保留不冲突的会话参数，同名字段仍以用户显式值为准，无需做通用合并框架。用只提供摘要开关的局部配置验证温度、输出上限和摘要开关同时出现在最终请求中。

## 验证与验收建议

- 按 YPZ 本机 Pi 的 `review-code`、`review-code-correctness`、`review-code-maintainability` 审查；在内存中打包运行仓库现有 5 组协议测试，**133/133 通过**。新增的针对性对照实验才暴露上面的问题。
- 已核对：列表外档位不被自动替换，字符串 `none` 与不发送分离；Claude 不再自动把 `minimal` 改成 `low`，Gemini 发送 `thinkingLevel`；用户显式映射、预算/布尔模式及服务商报错不换档重试的路径保留。未见需要重做配置架构的问题。
- 验证使用生产菜单回调或请求构造链、实际配置/运行库与替身网络，未操作真实思源界面，也未调用真实服务商。不能据此认定所有模型接受任意档位。审查期间未修改代码、提交或推送。

**验收顺序：** 先修复第 1、2 项并加回归，顺手修正第 3 项的采样判断；Gemini 整块覆盖另开任务。在思源中用没有开关对象的会话试一次选档、取消发送、再恢复原档，确认菜单显示和请求体一致；服务商参数支持单独验证。
