# GPT Thinking 配置：执行计划

目标见 [TARGET-SPEC](thinking-config.TARGET-SPEC.md)，实现路线见 [METHOD](thinking-config.METHOD.md)，检查和审查证据见 [VERIFICATION](thinking-config.VERIFICATION.md)。

## Mainline

1. **文档与实施方案审查** `[I1–I6]` **已完成**
   - 从 `quasi-main @ 4731c8a` 建立功能分支；文档 checkpoint 为 `2061f90`。
   - 目标与路线经独立只读审查。明确保留 checkbox/菜单配置，删除请求层 clamp。
2. **请求与配置行为实现** `[I1–I5]` **已完成**
   - 请求原值、显式映射、none、关闭发送、Native 摘要、preset 启用和用户菜单筛选已落地。
   - 摘要设置与 JSON 优先级按 METHOD 采用明确路线，没有新增型号表、会话状态模块或通用框架。
3. **回归、独立代码审查与宿主验收** `[I6]` **<< CURRENT**
   - 自动回归 225 项通过，发布构建通过；type-check 与基线相同的 7 条诊断，无新增。
   - 独立 `review-code` Stage 0 + correctness + maintainability 已完成，结论 Ready to merge；旧 budgetMap 可见提示已补并通过复核。
   - 真实 API 和思源 UI 尚未验收，不将 mock/构建当成服务商证明。未获授权不合并或推送。

## Current Phase

**范围：** 实现和独立审查已经完成，保留待宿主验证状态，不新增功能或自动兼容措施。

- 基线日志在主工作树 `tmp/thinking-baseline-*.log`，基线为 `4731c8a`。
- 新实现日志在本 worktree `tmp/thinking-final-*.log`；红绿证据为 `tmp/thinking-red.log`。
- 测试 worker 与 UI worker 使用不重叠文件范围；主 Agent 核对生产请求、完整 diff、类型诊断文本及审查意见。没有仍在写文件的 worker。
- 独立审查指出的旧 Gemini budgetMap 不生效问题已用两处说明解决；不新增清除按钮、迁移或状态。局部分派重构与无行为影响的三态 bool 建议不扩大到本轮。
- 宿主验收路径见 VERIFICATION。遇到服务商不支持所选值时，正常展示错误并让用户取消发送，不自动降档或重试。

**Now:** 交付代码 checkpoint 与独立审查结果，等待用户实际验收/后续指示。不要自动开始签名需求或合并旧功能分支。

## Issues

### I1 · 用户菜单配置与请求校正混用

- Status: done（代码与请求检查；宿主交互归 I6）。
- 原因：supportedEfforts 原本同时控制 UI 与 clamp；二者责任不同。
- 结果：checkbox、字段与菜单过滤保留；请求不按列表改值。列表外旧值标注后如实显示，不写回替代值。

### I2 · 字符串 none 与不发送混同

- Status: done。
- 原因：旧代码把字符串 none 当缺失，Qwen/DeepSeek 在缺失 effort 时仍可能自动补关闭字段。
- 结果：标准字符串 none 可发；关闭发送或缺失 effort 不自动补思考控制字段。预算/布尔模式既有语义和显式 JSON 入口保留，生产链测试覆盖。

### I3 · Native 请求与摘要配置不完整

- Status: done（服务商实际返回归 I6）。
- 结果：Gemini thinkingLevel、Claude 原值与 includeThoughts 模型级摘要配置落地；未配置字段时默认请求摘要。没有运行时型号判断。

### I4 · Preset 初始化状态与实际注入条件不一致

- Status: done。
- 原因：具体 Claude preset 首次匹配后不会继承通用 thinking.enabled。
- 结果：具体 preset 补启用/模式及可编辑推荐档位；生产链测试证明新建配置的 effort 能进入 Native 请求。不更新旧存档、不扩到价格等数据。

### I5 · 显式 JSON 被自动对象重建覆盖

- Status: done。
- 结果：完整原生模式控制块由用户拥有，局部扩展合入自动默认，显式 output_config 字段优先；关闭发送只停止自动注入。没有新增通用合并框架；生产链测试覆盖覆盖顺序和透传。

### I6 · 生产链、回归与宿主证据

- Status: in progress（自动与独立审查完成，宿主/真实 API 待验收）。
- 已完成：225 项测试、类型诊断基线对比、构建、diff 检查和独立审查复核。证据集中在 VERIFICATION。
- 待完成：思源中的 checkbox/菜单联动、已保存列表外值显示，以及真实服务商摘要返回。不得据此擅自添加型号拦截或改档。

## 暂不执行

签名回放开关、历史存储迁移、无关参数修复、旧分支合并、自动降档/重试均不属于本轮实施。旧分支与旧原型不作为需求或验收依据。
