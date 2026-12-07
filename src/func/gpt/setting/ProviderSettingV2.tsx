import { Component, createSignal, For, Show, Accessor, createMemo, onCleanup } from "solid-js";
import Form from "@/libs/components/Form";
import { llmProviders, resolveEndpointUrl, defaultModelId, defaultConfig, formatModelPrice } from "../model/store";
import { confirmDialog, inputDialog } from "@frostime/siyuan-plugin-kits";
import { createSimpleContext } from "@/libs/simple-context";
import { documentDialog, solidDialog } from "@/libs/dialog";
import SvgSymbol from "@/libs/components/Elements/IconSymbol";
import styles from "./SettingListStyles.module.scss";
import { createSignalRef } from "@frostime/solid-signal-ref";
import { showMessage } from "siyuan";
import { BasicDraggableList } from "@/libs/components/drag-list";
import { createModelConfig } from "../model/preset";
import Heading from "./Heading";
import providerEditStyles from "./provider-edit.module.scss";
import {
    decodeProviderTransfer,
    encodeProviderTransfer,
    nextPastedProviderName
} from "./provider-transfer";
import {
    pickTestModel,
    testProviderConnection,
    type ProviderTestOutcome
} from "./provider-test";
// import { Button } from "@frostime/siyuan-plugin-kits/element";
import { ButtonInput } from "@/libs/components/Elements";
import { LeftRight } from "@/libs/components/Elements/Flex";
import { TextAreaWithActionButton } from "@/libs/components/Elements/TextArea";
import * as agent from "../openai/tiny-agent";
import { OPENAI_ENDPONITS, getDefaultEndpointByProtocol, normalizeProviderProtocol } from "../model/url_utils";



// ============================================
// Types
// ============================================
// ============================================
// Context for Provider Editing
// ============================================

const { SimpleProvider: ProviderEditProvider, useSimpleContext: useProviderEditContext } = createSimpleContext<{
    providerIndex: Accessor<number>;
    updateProvider: (field: keyof ILLMProviderV2, value: any) => void;
    updateModel: (modelIndex: number, field: keyof ILLMConfigV2, value: any) => void;
    addModel: () => void;
    removeModel: (index: number) => void;
}>();

// ============================================
// Model Configuration Panel (Right Side)
// ============================================

const ModelConfigPanel: Component<{
    model: ILLMConfigV2;
    modelIndex: number;
    onClose: () => void;
}> = (props) => {
    const { updateModel, providerIndex } = useProviderEditContext();

    const provider = () => llmProviders()[providerIndex()];
    const providerProtocol = createMemo<LLMProviderProtocol>(() => normalizeProviderProtocol(provider()));

    const model = () => props.model;
    const index = () => props.modelIndex;

    // 模态能力选择
    // const availableModalities: LLMModality[] = ['text', 'image', 'file', 'audio', 'video'];
    const availableModalities: LLMModality[] = ['text', 'image', 'audio', 'file'];

    const toggleModality = (direction: 'input' | 'output', modality: LLMModality) => {
        const current = model().modalities[direction] || [];
        const newList = current.includes(modality)
            ? current.filter(m => m !== modality)
            : [...current, modality];

        updateModel(index(), 'modalities', {
            ...model().modalities,
            [direction]: newList
        });
    };

    const updateCapability = (key: keyof ILLMConfigV2['capabilities'], value: boolean) => {
        updateModel(index(), 'capabilities', {
            ...model().capabilities,
            [key]: value
        });
    };

    const updateLimit = (key: string, value: any) => {
        updateModel(index(), 'limits', {
            ...model().limits,
            [key]: value
        });
    };

    const updatePrice = (field: 'inputPerM' | 'outputPerM' | 'unit', value: any) => {
        const price = model().price || { inputPerM: 0, outputPerM: 0, unit: 'USD' };
        updateModel(index(), 'price', {
            ...price,
            [field]: value
        });
    };

    /** 价格行里的字段名，比 Form.Wrap 的标题弱一档，避免三个标题撑高版面 */
    const priceLabelStyle = { 'font-size': '12px', color: 'var(--b3-theme-on-surface-light)' };

    const updateUnsupportedOptions = (value: string) => {
        const options = value.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
        const compat = (model().options as any)?.compat || {};
        updateModel(index(), 'options', {
            ...model().options,
            compat: { ...compat, unsupported: options.length ? options : undefined },
            unsupported: undefined,  // 清理 legacy 字段
        });
    };

    /** 更新 options.compat 的某个字段，保持其余字段不变 */
    const updateCompat = (patch: Partial<ILLMOptionCompat>) => {
        const current = (model().options as any)?.compat || {};
        updateModel(index(), 'options', {
            ...model().options,
            compat: { ...current, ...patch }
        });
    };

    /** 更新 options.compat.thinking 的某个字段 */
    const updateCompatThinking = (patch: Partial<NonNullable<ILLMOptionCompat['thinking']>>) => {
        const current = (model().options as any)?.compat || {};
        const currentThinking = current.thinking || {};
        updateModel(index(), 'options', {
            ...model().options,
            compat: { ...current, thinking: { ...currentThinking, ...patch } }
        });
    };

    const CONFIGURABLE_OPTIONS: ConfigurableChatOption[] = [
        'temperature', 'max_tokens', 'top_p', 'frequency_penalty', 'presence_penalty', 'reasoning_effort'
    ];
    const EFFORT_LEVELS: ReasoningEffort[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
    const DEFAULT_BUDGET_HINTS: Partial<Record<ReasoningEffort, number>> = {
        minimal: 1024,
        low: 2048,
        medium: 8192,
        high: 16384,
        xhigh: 32768,
        max: 65536,
    };

    const getThinkingConfig = () => ((model().options as any)?.compat?.thinking ?? {}) as NonNullable<ILLMOptionCompat['thinking']>;
    const getSupportedEfforts = () => getThinkingConfig().supportedEfforts ?? [];
    const getEffortMap = () => getThinkingConfig().effortMap ?? {};
    const getBudgetMap = () => getThinkingConfig().budgetMap ?? {};

    const updateSupportedEffort = (level: ReasoningEffort, checked: boolean) => {
        const current = getSupportedEfforts();
        const next = checked
            ? Array.from(new Set([...current, level]))
            : current.filter(item => item !== level);
        updateCompatThinking({ supportedEfforts: next.length ? next : undefined });
    };

    const updateEffortMapValue = (level: ReasoningEffort, value: string) => {
        const nextValue = value.trim();
        const nextMap = { ...getEffortMap() };
        if (!nextValue || nextValue === level) {
            delete nextMap[level];
        } else {
            nextMap[level] = nextValue;
        }
        updateCompatThinking({ effortMap: Object.keys(nextMap).length ? nextMap : undefined });
    };

    const updateBudgetMapValue = (level: ReasoningEffort, value: string) => {
        const nextValue = value.trim();
        const nextMap = { ...getBudgetMap() };
        if (!nextValue || level === 'none') {
            delete nextMap[level];
        } else {
            const parsed = Number.parseInt(nextValue, 10);
            if (Number.isNaN(parsed) || parsed < 0) {
                showMessage('Budget 必须是大于等于 0 的整数');
                return;
            }
            nextMap[level] = parsed;
        }
        updateCompatThinking({ budgetMap: Object.keys(nextMap).length ? nextMap : undefined });
    };

    const effortEditorMode = createMemo<'string-map' | 'budget-map' | 'claude-adaptive' | 'deepseek-map' | 'qwen-switch'>(() => {
        if (providerProtocol() === 'claude') {
            return getThinkingConfig().claudeMode === 'manual-budget' ? 'budget-map' : 'claude-adaptive';
        }
        if (providerProtocol() === 'gemini') {
            return 'string-map';
        }
        const style = getThinkingConfig().thinkingStyle ?? 'openai';
        if (style === 'deepseek') return 'deepseek-map';
        if (style === 'qwen') return 'qwen-switch';
        return 'string-map';
    });

    const showsStringMapping = () =>
        effortEditorMode() === 'string-map'
        || effortEditorMode() === 'claude-adaptive'
        || effortEditorMode() === 'deepseek-map';

    const effortEditorDescription = () => {
        const common = '左侧勾选只决定会话设置和快捷菜单显示哪些档位，不会在发送时换档；全部取消勾选表示不限制。';
        switch (effortEditorMode()) {
            case 'budget-map':
                return `${common}右侧填写各档位的 thinking budget；留空使用内置预算。`;
            case 'qwen-switch':
                return `${common}Qwen 风格用 enable_thinking 布尔值表达是否思考；右侧不发送映射。`;
            case 'deepseek-map':
                return `${common}右侧填写非 none 档位的 reasoning_effort 映射；none 发送 thinking.type = disabled。`;
            case 'claude-adaptive':
                return `${common}右侧填写 Claude effort 的显式映射；留空按原值发送，none 也按字面发送。`;
            default:
                return `${common}右侧填写 API 原生字符串映射；留空按原值发送，none 也按字面发送。`;
        }
    };

    const showEffortCompatHelp = () => {
        const protocol = providerProtocol();
        const mode = effortEditorMode();
        const thinking = getThinkingConfig();
        const style = thinking.thinkingStyle ?? 'openai';
        const supported = getSupportedEfforts();
        const supportedText = supported.length ? supported.join(', ') : '不限制（菜单显示全部档位）';
        const mapExample = protocol === 'claude'
            ? '`xhigh -> max`'
            : '`max -> max` / `xhigh -> max`';

        const mappingHelp = (() => {
            if (mode === 'budget-map') {
                return '- 数字输入：`budgetMap`，把标准 effort 映射成 thinking token budget。留空使用内置默认值。';
            }
            if (mode === 'qwen-switch') {
                return '- Qwen 风格不读取 `effortMap`；所选档位只决定 `enable_thinking` 的布尔值。';
            }
            if (mode === 'deepseek-map') {
                return `- 字符串输入：\`effortMap\`，把标准 effort 映射成 API 原生字符串。留空表示直接使用 effort 名称。例如 ${mapExample}。\`none\` 是 DeepSeek 的关闭开关，不使用此映射。`;
            }
            return `- 字符串输入：\`effortMap\`，把标准 effort 映射成 API 原生字符串。留空表示直接使用 effort 名称，\`none\` 也可以填写。例如 ${mapExample}。`;
        })();

        const sendBehavior = (() => {
            if (protocol === 'claude' && mode === 'claude-adaptive') {
                return `
## 当前发送方式：Claude adaptive

当本次聊天实际选择 \`effort = high\` 时，请求会包含：

\`\`\`json
{
  "thinking": { "type": "adaptive" },
  "output_config": { "effort": "high" }
}
\`\`\`

发送值计算规则：\`effortMap[所选 effort] ?? 所选 effort\`；没有 \`minimal → low\` 之类的内置换档。

- 选择 \`high\` 且右侧留空 → 发送 \`output_config.effort = "high"\`
- 选择 \`high\` 且右侧填 \`medium\` → 发送 \`output_config.effort = "medium"\`
- 选择 \`none\` 且右侧留空 → 发送字面值 \`"none"\`；服务商可能拒绝，插件不会改写。若只想不发送，请关闭会话的发送开关（快捷菜单“不设置”）。
- 关闭发送 → 不自动生成 \`thinking\` 和 \`output_config.effort\`；会话保存的 effort 不变

开启“返回思考摘要”时附带 \`thinking.display = "summarized"\`，关闭时为 \`"omitted"\`；它只影响摘要返回，不改变所选强度。
`;
            }
            if (protocol === 'claude' && mode === 'budget-map') {
                return `
## 当前发送方式：Claude manual-budget

当本次聊天实际选择 \`effort = high\` 时，请求会包含：

\`\`\`json
{
  "thinking": { "type": "enabled", "budget_tokens": 16384 }
}
\`\`\`

右侧数字是 \`thinking.budget_tokens\`。留空时使用内置默认值；\`max\` 默认是 \`65536\`。

此模式不自动写入 \`output_config.effort\`。

- 选择 \`none\` → 预算模式的 \`none\` 不自动注入 \`thinking\` / \`budget_tokens\`，也不自动写入 \`output_config.effort\`；它不保证模型关闭思考，模型默认行为由服务商决定。
- 关闭发送 → 同样不自动注入思考字段；区别是会话仍保存档位，重新开启会恢复。

发送 thinking 时，开启“返回思考摘要”会附带 \`thinking.display = "summarized"\`，关闭时为 \`"omitted"\`。
`;
            }
            if (protocol === 'gemini') {
                return `
## 当前发送方式：Gemini Native

当本次聊天实际选择 \`effort = high\` 时，请求会包含：

\`\`\`json
{
  "generationConfig": {
    "thinkingConfig": { "thinkingLevel": "high", "includeThoughts": true }
  }
}
\`\`\`

发送值计算规则：\`effortMap[所选 effort] ?? 所选 effort\`。\`none\` 发送字面值 \`"none"\`。

“返回思考摘要”开/关会写入 \`includeThoughts: true/false\`，缺省开启。

旧 Gemini、未知型号或中转别名可能不接受 \`thinkingLevel\`；插件不按型号拦截。被拒绝时，可在会话设置或快捷菜单选择“不设置”来停止发送思考参数。关闭发送后不会自动生成 \`thinkingConfig\`。

旧 \`budgetMap\` 保留在配置中，但不再用于 Gemini Native 请求；现在使用上方字符串映射。
`;
            }
            if (style === 'qwen') {
                return `
## 当前发送方式：OpenAI-compatible / Qwen

Qwen 风格不发送 \`reasoning_effort\`，用布尔开关表达是否思考：

\`\`\`json
{ "enable_thinking": true }
\`\`\`

- 非 \`none\` 档位 → 发送 \`enable_thinking = true\`
- 选择 \`none\` → 发送 \`enable_thinking = false\`
- 右侧映射不参与 Qwen 风格。
- 关闭发送 → 不自动补 \`enable_thinking\`（不会用 \`false\` 代替）。
`;
            }
            if (style === 'deepseek') {
                return `
## 当前发送方式：OpenAI-compatible / DeepSeek

当本次聊天实际选择 \`effort = max\` 时，请求会包含：

\`\`\`json
{
  "thinking": { "type": "enabled" },
  "reasoning_effort": "max"
}
\`\`\`

非 \`none\` 档位的发送值为 \`effortMap[所选 effort] ?? 所选 effort\`。

选择 \`none\` 时发送 \`thinking.type = "disabled"\`，且不发送 \`reasoning_effort\`；这里的 \`none\` 是 DeepSeek 风格的关闭开关，不使用右侧映射。

关闭发送 → 不自动补 \`thinking\` 或 \`reasoning_effort\`（不会用 \`disabled\` 代替）。
`;
            }
            return `
## 当前发送方式：OpenAI-compatible / OpenAI

当本次聊天实际选择 \`effort = max\` 时，请求会包含：

\`\`\`json
{ "reasoning_effort": "max" }
\`\`\`

\`reasoning_effort\` 的发送值为 \`effortMap[所选 effort] ?? 所选 effort\`。选择 \`none\` 时发送字面值 \`"none"\`，不是省略字段。

关闭发送 → 不发送 \`reasoning_effort\`；会话保存值不变。
`;
        })();

        documentDialog({
            title: 'Effort 兼容配置',
            markdown: `
# Effort 兼容配置

当前模型：\`${model().model}\`  
当前协议：\`${protocol}\`  
当前模式：\`${mode}${protocol === 'openai' ? ` / ${style}` : ''}\`  
当前 supportedEfforts：\`${supportedText}\`

## 左侧勾选：菜单可选档位

左侧 supportedEfforts 只决定会话设置与快捷菜单中显示哪些 effort；它不参与发送校验。

- 有勾选项：菜单只显示这些档位。
- 全部取消勾选：存储为空，表示不限制，菜单显示所有档位。
- 会话保存的 effort 不在勾选范围时：设置界面仍显示原值，发送也按原值或显式映射执行，不会自动换成别的档位。

## 右侧输入

${mappingHelp}

${sendBehavior}
`
        });
    };

    const updateCustomOverride = (value: string) => {
        try {
            const parsed = value.trim() ? JSON.parse(value) : {};
            updateModel(index(), 'options', {
                ...model().options,
                customOverride: parsed
            });
        } catch (e) {
            showMessage('自定义参数格式错误，请使用 JSON 格式');
        }
    };

    return (
        <div style={{
            'display': 'flex',
            'flex-direction': 'column',
            'height': '100%',
            'min-height': 0,
            'padding': '12px 16px 0',
        }}>
            <LeftRight
                containerStyle={{ 'margin-bottom': '12px' }}
                left={
                    <h3 style={{
                        color: 'var(--b3-theme-primary)',
                        'flex': '1',
                        'margin': 0,
                        'text-align': 'left'
                    }}>
                        <span style={{ color: 'var(--b3-theme-on-surface)', 'font-weight': 400 }}>正在编辑：</span>
                        {model().displayName || model().model}
                    </h3>
                }
                right={
                    <button class="b3-button b3-button--text" onClick={props.onClose}>
                        <SvgSymbol size="18px">iconClose</SvgSymbol>
                    </button>
                }

            />

            {/* 只有表单区滚动，标题始终可见，不会滚走后看不出正在编辑哪个模型 */}
            <div class={providerEditStyles.paneScroll} style={{ 'padding-bottom': '16px' }}>

                <div style={{ 'border': '1px solid var(--b3-border-color)', 'border-radius': '4px' }}>

                    {/* 基本信息 */}
                    <Form.Wrap title="模型 ID" description="实际发送给 API 的模型名称" direction="row">
                        <Form.Input
                            type="textinput"
                            value={model().model}
                            changed={(v) => updateModel(index(), 'model', v)}
                            style={{ width: '100%' }}
                        />
                    </Form.Wrap>

                    <Form.Wrap title="显示名称" description="在界面中显示的名称（可选）" direction="row">
                        <Form.Input
                            type="textinput"
                            value={model().displayName || ''}
                            changed={(v) => updateModel(index(), 'displayName', v || undefined)}
                            style={{ width: '100%' }}
                        />
                    </Form.Wrap>

                    <Form.Wrap title="服务类型" description="决定使用哪个 endpoint；可选择多个（多用途模型）" direction="row">
                        <div style={{ 'display': 'flex', 'flex-wrap': 'wrap', 'gap': '8px', 'margin-top': '8px' }}>
                            <For each={['chat', 'image-gen', 'image-edit', 'audio-stt', 'audio-tts'] as LLMServiceType[]}>
                                {(serviceType) => {
                                    const isSelected = () => {
                                        const types = Array.isArray(model().type) ? model().type : [model().type];
                                        return types.includes(serviceType);
                                    };

                                    const typeLabels: Record<string, string> = {
                                        'chat': '对话',
                                        'image-gen': '图像生成',
                                        'image-edit': '图像编辑',
                                        'audio-stt': '语音转文本',
                                        'audio-tts': '文本转语音',
                                    };

                                    return (
                                        <label style={{
                                            'display': 'flex',
                                            'align-items': 'center',
                                            'gap': '4px',
                                            'padding': '4px 8px',
                                            'border': '1px solid var(--b3-border-color)',
                                            'border-radius': '4px',
                                            'cursor': 'pointer',
                                            'background': isSelected() ? 'var(--b3-theme-primary-lightest)' : 'transparent'
                                        }}>
                                            <input
                                                type="checkbox"
                                                checked={isSelected()}
                                                onChange={(e) => {
                                                    const currentTypes = Array.isArray(model().type)
                                                        ? [...model().type]
                                                        : [model().type];

                                                    if (e.currentTarget.checked) {
                                                        // 添加 type
                                                        if (!currentTypes.includes(serviceType)) {
                                                            const newTypes = [...currentTypes, serviceType];
                                                            updateModel(index(), 'type', newTypes.length === 1 ? newTypes[0] : newTypes);
                                                        }
                                                    } else {
                                                        // 移除 type
                                                        const newTypes = currentTypes.filter(t => t !== serviceType);
                                                        if (newTypes.length > 0) {
                                                            updateModel(index(), 'type', newTypes.length === 1 ? newTypes[0] : newTypes);
                                                        } else {
                                                            // 至少保留一个 type
                                                            showMessage('至少需要保留一个服务类型');
                                                        }
                                                    }
                                                }}
                                            />
                                            <span>{typeLabels[serviceType]}</span>
                                        </label>
                                    );
                                }}
                            </For>
                        </div>
                    </Form.Wrap>

                    <Form.Wrap title="禁用" description="如果禁用, 则在对话模型列表中不会看到这一项">
                        <Form.Input
                            type="checkbox"
                            value={model().disabled ?? false}
                            changed={(v) => updateModel(index(), 'disabled', v)}
                        />
                    </Form.Wrap>

                    {/* 标价：只用于选购对比，一行放完，不单独占用版面 */}
                    <Form.Wrap title="价格" description="每 1M tokens，可选">
                        <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
                            <span style={priceLabelStyle}>输入</span>
                            <Form.Input
                                type="number"
                                value={model().price?.inputPerM ?? 0}
                                changed={(v) => updatePrice('inputPerM', parseFloat(v) || 0)}
                                number={{ min: 0, step: 0.01 }}
                                style={{ width: '72px' }}
                            />
                            <span style={priceLabelStyle}>输出</span>
                            <Form.Input
                                type="number"
                                value={model().price?.outputPerM ?? 0}
                                changed={(v) => updatePrice('outputPerM', parseFloat(v) || 0)}
                                number={{ min: 0, step: 0.01 }}
                                style={{ width: '72px' }}
                            />
                            <Form.Input
                                type="select"
                                value={model().price?.unit || 'USD'}
                                options={{ USD: 'USD', CNY: 'CNY' }}
                                changed={(v) => updatePrice('unit', v)}
                                fn_size={false}
                                style={{ width: '84px' }}
                            />
                        </div>
                    </Form.Wrap>
                </div>



                {/* 模态能力 */}
                <div style={{ 'margin-top': '20px', 'border': '1px solid var(--b3-border-color)', 'border-radius': '4px' }}>
                    <Form.Wrap title="模态" description="模型允许的输入输出模态" direction="row">

                        <LeftRight
                            left={<strong>输入</strong>}
                            right={
                                <div style={{ 'display': 'flex', 'flex-wrap': 'wrap', 'gap': '8px', 'margin-top': '8px' }}>
                                    <For each={availableModalities}>
                                        {(modality) => (
                                            <label style={{ 'display': 'flex', 'align-items': 'center', 'gap': '4px' }}>
                                                <input
                                                    type="checkbox"
                                                    checked={model().modalities.input?.includes(modality)}
                                                    onChange={() => toggleModality('input', modality)}
                                                />
                                                <span>{modality}</span>
                                            </label>
                                        )}
                                    </For>
                                </div>
                            }
                        />

                        {/* <LeftRight
                            left={<strong>输出</strong>}
                            right={
                                <div style={{ 'display': 'flex', 'flex-wrap': 'wrap', 'gap': '8px', 'margin-top': '8px' }}>
                                    <For each={availableModalities}>
                                        {(modality) => (
                                            <label style={{ 'display': 'flex', 'align-items': 'center', 'gap': '4px' }}>
                                                <input
                                                    type="checkbox"
                                                    checked={model().modalities.output?.includes(modality)}
                                                    onChange={() => toggleModality('output', modality)}
                                                />
                                                <span>{modality}</span>
                                            </label>
                                        )}
                                    </For>
                                </div>
                            }
                        /> */}

                    </Form.Wrap>


                </div>

                {/* 能力标记 - 仅当模型类型为 chat 时显示 */}
                <Show when={model().type === 'chat'}>
                    <div style={{ 'margin-top': '20px', 'border': '1px solid var(--b3-border-color)', 'border-radius': '4px' }}>
                        {/* <h4 style={{ 'margin-top': '0' }}>功能支持 (Capabilities)</h4> */}

                        <For each={[
                            { key: 'streaming', label: '流式输出', desc: '支持 SSE 流式响应' },
                            { key: 'tools', label: '工具调用', desc: '支持 tool calling' },
                            // { key: 'reasoning', label: '推理模式 (Reasoning)', desc: '支持 reasoning_content' },
                            // { key: 'jsonMode', label: 'JSON 模式', desc: '支持 response_format: json_object' }
                        ] as const}>
                            {(item) => (
                                <Form.Wrap title={item.label} description={item.desc}>
                                    <Form.Input
                                        type="checkbox"
                                        value={model().capabilities[item.key] ?? false}
                                        changed={(v) => updateCapability(item.key, v)}
                                    />
                                </Form.Wrap>
                            )}
                        </For>
                    </div>
                </Show>

                {/* 限制参数 */}
                {/* #TODO 暂时隐藏 */}
                {/* <div style={{ 'margin-top': '20px', 'padding': '16px', 'border': '1px solid var(--b3-border-color)', 'border-radius': '4px' }}>
                    <h4 style={{ 'margin-top': '0' }}>限制参数 (Limits)</h4>

                    <Form.Wrap title="最大上下文 (tokens)" description="Context Window" direction="row">
                        <Form.Input
                            type="number"
                            value={model().limits?.maxContext || 0}
                            changed={(v) => updateLimit('maxContext', parseInt(v) || undefined)}
                            number={{ min: 0, step: 1000 }}
                            style={{ width: '100%' }}
                        />
                    </Form.Wrap>

                    <Form.Wrap title="最大输出 (tokens)" description="Max Output Tokens" direction="row">
                        <Form.Input
                            type="number"
                            value={model().limits?.maxOutput || 0}
                            changed={(v) => updateLimit('maxOutput', parseInt(v) || undefined)}
                            number={{ min: 0, step: 100 }}
                            style={{ width: '100%' }}
                        />
                    </Form.Wrap>
                </div> */}

                {/* 高级选项 */}
                <div style={{ 'margin-top': '20px', 'border': '1px solid var(--b3-border-color)', 'border-radius': '4px' }}>
                    {/* <h4 style={{ 'margin-top': '0' }}>高级选项</h4> */}

                    {/* ── 参数兼容 ── */}
                    <Form.Wrap
                        title="启用 Reasoning"
                        description="该模型是否支持 reasoning / thinking 参数"
                    >
                        <Form.Input
                            type="checkbox"
                            value={(model().options as any)?.compat?.thinking?.enabled ?? false}
                            changed={(v) => updateCompatThinking({ enabled: v })}
                        />
                    </Form.Wrap>

                    <Show when={providerProtocol() === 'openai'}>
                        <Form.Wrap
                            title="Thinking 风格"
                            description="OpenAI 兼容路径下 thinking 参数的发送方式"
                        >
                            <Form.Input
                                type="select"
                                value={(model().options as any)?.compat?.thinking?.thinkingStyle ?? 'openai'}
                                changed={(v) => updateCompatThinking({ thinkingStyle: v as any })}
                                options={{ openai: 'openai（默认）', deepseek: 'deepseek', qwen: 'qwen' }}
                            />
                        </Form.Wrap>
                    </Show>

                    <Show when={providerProtocol() === 'claude'}>
                        <Form.Wrap
                            title="Claude Thinking 模式"
                            description="Claude 协议内部的 thinking 模式选择；不复用 OpenAI 的 Thinking 风格概念"
                        >
                            <Form.Input
                                type="select"
                                value={(model().options as any)?.compat?.thinking?.claudeMode ?? 'adaptive'}
                                changed={(v) => updateCompatThinking({ claudeMode: v as any })}
                                options={{ adaptive: 'adaptive（推荐）', 'manual-budget': 'manual-budget（旧式）' }}
                            />
                        </Form.Wrap>
                    </Show>

                    <Show when={providerProtocol() === 'claude' || providerProtocol() === 'gemini'}>
                        <Form.Wrap
                            title="返回思考摘要"
                            description="发送思考参数时，是否请求模型返回可读的思考摘要（Gemini 写入 includeThoughts，Claude 写入 thinking.display）。缺省开启；它只控制摘要返回，不是 thinking 开关，也不改变所选强度。模型是否支持或实际返回摘要由服务商决定。"
                        >
                            <Form.Input
                                type="checkbox"
                                value={getThinkingConfig().includeThoughts ?? true}
                                changed={(v) => updateCompatThinking({ includeThoughts: v })}
                            />
                        </Form.Wrap>
                    </Show>

                    <Form.Wrap
                        title="Effort 兼容配置"
                        description={effortEditorDescription()}
                        direction="row"
                        help={showEffortCompatHelp}
                    >
                        <div style={{ width: '100%', display: 'grid', gap: '8px' }}>
                            <Show when={providerProtocol() === 'gemini' && Object.keys(getBudgetMap()).length > 0}>
                                <div style={{ color: 'var(--b3-theme-on-surface-light)' }}>
                                    已保存的旧 budgetMap 不再用于 Gemini Native 请求；配置会保留，当前按字符串档位或显式映射发送。
                                </div>
                            </Show>
                            <For each={EFFORT_LEVELS}>
                                {(level) => (
                                    <div style={{
                                        display: 'grid',
                                        'grid-template-columns': '140px minmax(0, 1fr)',
                                        gap: '12px',
                                        'align-items': 'center'
                                    }}>
                                        <label style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
                                            <input
                                                type="checkbox"
                                                class="b3-checkbox"
                                                checked={getSupportedEfforts().includes(level)}
                                                onChange={(e) => updateSupportedEffort(level, e.currentTarget.checked)}
                                            />
                                            <span>{level}</span>
                                        </label>

                                        <Show when={showsStringMapping()}>
                                            <Show
                                                when={effortEditorMode() !== 'deepseek-map' || level !== 'none'}
                                                fallback={<span style={{ color: 'var(--b3-theme-on-surface-light)' }}>DeepSeek 的 none 发送 thinking.type = disabled，不使用映射</span>}
                                            >
                                                <input
                                                    class="b3-text-field fn__flex-center"
                                                    value={getEffortMap()[level] ?? ''}
                                                    placeholder={level}
                                                    onChange={(e) => updateEffortMapValue(level, e.currentTarget.value)}
                                                />
                                            </Show>
                                        </Show>

                                        <Show when={effortEditorMode() === 'qwen-switch'}>
                                            <span style={{ color: 'var(--b3-theme-on-surface-light)' }}>
                                                {level === 'none' ? '发送 enable_thinking = false' : '发送 enable_thinking = true'}
                                            </span>
                                        </Show>

                                        <Show when={effortEditorMode() === 'budget-map'}>
                                            <Show
                                                when={level !== 'none'}
                                                fallback={<span style={{ color: 'var(--b3-theme-on-surface-light)' }}>预算模式的 none 不自动注入 thinking/预算</span>}
                                            >
                                                <input
                                                    class="b3-text-field fn__flex-center"
                                                    type="number"
                                                    min="0"
                                                    step="1"
                                                    value={getBudgetMap()[level] ?? ''}
                                                    placeholder={String(DEFAULT_BUDGET_HINTS[level] ?? '')}
                                                    onChange={(e) => updateBudgetMapValue(level, e.currentTarget.value)}
                                                />
                                            </Show>
                                        </Show>
                                    </div>
                                )}
                            </For>
                        </div>
                    </Form.Wrap>

                    <Form.Wrap
                        title="不支持的参数"
                        description="不支持的 ChatOption 参数，用逗号或换行分隔（如: frequency_penalty, presence_penalty）"
                        direction="row"
                    >
                        <Form.Input
                            type="textarea"
                            value={(((model().options as any)?.compat?.unsupported as string[] | undefined) ?? model().options?.unsupported ?? []).join('\n')}
                            changed={updateUnsupportedOptions}
                            style={{ width: '100%', height: '80px' }}
                        />
                    </Form.Wrap>

                    <Form.Wrap
                        title="默认启用的参数"
                        description="新建 session 时默认 toggle=true 的参数"
                        direction="row"
                    >
                        <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '6px' }}>
                            {CONFIGURABLE_OPTIONS.map(key => {
                                const defaults: ConfigurableChatOption[] = (model().options as any)?.compat?.enabledByDefault ?? [];
                                return (
                                    <label style={{ display: 'flex', 'align-items': 'center', gap: '4px' }}>
                                        <input
                                            type="checkbox"
                                            class="b3-checkbox"
                                            checked={defaults.includes(key)}
                                            onChange={(e) => {
                                                const cur: ConfigurableChatOption[] = (model().options as any)?.compat?.enabledByDefault ?? [];
                                                const next = e.currentTarget.checked
                                                    ? [...cur, key]
                                                    : cur.filter(x => x !== key);
                                                updateCompat({ enabledByDefault: next.length ? next : undefined });
                                            }}
                                        />
                                        {key}
                                    </label>
                                );
                            })}
                        </div>
                    </Form.Wrap>

                    <Form.Wrap
                        title="自定义参数覆盖"
                        description={`强制覆盖的参数，JSON 格式（如: {\"reasoning_effort\": \"medium\"}）; 便利起见, 可以点击按钮 'JSON' 辅助生成 JSON`}
                        direction="row"
                    >
                        <TextAreaWithActionButton
                            value={(function () {
                                const value = model().options?.customOverride;
                                if (!value || Object.keys(value).length === 0) {
                                    return '';
                                }
                                return JSON.stringify(value, null, 2);
                            })()}
                            onChanged={updateCustomOverride}
                            actionText="JSON"
                            action={
                                async function (text: string) {
                                    if (!text.trim()) return;
                                    const formalized = await agent.jsonAgent({
                                        text: text,
                                        schema: '遵循 OpenAI Completion Option 格式',
                                    });
                                    if (formalized.ok) {
                                        updateCustomOverride(formalized.content);
                                    }
                                }
                            }
                        />
                    </Form.Wrap>
                </div>
            </div>
        </div >
    );
};

// ============================================
// Provider Basic Config Component
// ============================================

const ProviderBasicConfig: Component = () => {
    const { providerIndex, updateProvider } = useProviderEditContext();
    const provider = () => llmProviders()[providerIndex()];
    const hideApiKey = createSignalRef(true);
    const providerProtocol = createMemo<LLMProviderProtocol>(() => normalizeProviderProtocol(provider()));

    const endpointUrlExample = createMemo(() => {
        const url = resolveEndpointUrl(provider(), 'chat');
        return url;
    });

    const updateProtocol = (protocol: LLMProviderProtocol) => {
        const oldProtocol = providerProtocol();
        const endpoints = { ...provider().endpoints };

        // 仅在 chat endpoint 未自定义时，自动切换到新协议默认值
        const currentChat = endpoints.chat;
        const oldDefault = getDefaultEndpointByProtocol(oldProtocol, 'chat');
        const nextDefault = getDefaultEndpointByProtocol(protocol, 'chat');
        if (!currentChat || currentChat === oldDefault) {
            endpoints.chat = nextDefault;
        }

        updateProvider('protocol', protocol);
        updateProvider('protocal', protocol);
        updateProvider('endpoints', endpoints);
    };

    const endpointItems = createMemo(() => {
        if (providerProtocol() !== 'openai') {
            return [
                {
                    key: 'chat' as LLMServiceType,
                    label: 'Chat',
                    default: getDefaultEndpointByProtocol(providerProtocol(), 'chat')
                }
            ];
        }
        return [
            { key: 'chat' as LLMServiceType, label: 'Chat', default: OPENAI_ENDPONITS['chat'] },
            { key: 'image-gen' as LLMServiceType, label: 'Image', default: OPENAI_ENDPONITS['image-gen'] },
            { key: 'image-edit' as LLMServiceType, label: 'Image Edit', default: OPENAI_ENDPONITS['image-edit'] },
            { key: 'audio-stt' as LLMServiceType, label: 'Speech-to-Text', default: OPENAI_ENDPONITS['audio-stt'] },
            { key: 'audio-tts' as LLMServiceType, label: 'Text-to-Speech', default: OPENAI_ENDPONITS['audio-tts'] }
        ];
    });

    const updateEndpoint = (type: LLMServiceType, path: string) => {
        const endpoints = { ...provider().endpoints };
        if (path.trim()) {
            endpoints[type] = path;
        } else {
            delete endpoints[type];
        }
        updateProvider('endpoints', endpoints);
    };

    const updateCustomHeaders = (value: string) => {
        try {
            const parsed = value.trim() ? JSON.parse(value) : undefined;
            updateProvider('customHeaders', parsed);
        } catch (e) {
            showMessage('自定义请求头格式错误，请使用 JSON 格式');
        }
    };

    return (
        <div style={{ 'padding': '4px 0 16px' }}>
            <Form.Wrap title="Provider 名称" description="用于区分不同的服务商" direction="row">
                <Form.Input
                    type="textinput"
                    value={provider().name}
                    changed={(v) => updateProvider('name', v)}
                    style={{ width: '100%' }}
                />
            </Form.Wrap>

            <Form.Wrap title="Protocol" description="API 协议类型；claude/gemini 当前仅支持 complete(chat)" direction="row">
                <Form.Input
                    type="select"
                    value={providerProtocol()}
                    options={{
                        'openai': 'OpenAI Compatible',
                        'claude': 'Claude Native',
                        'gemini': 'Gemini Native',
                    }}
                    changed={(v) => updateProtocol(v as LLMProviderProtocol)}
                    fn_size={false}
                    style={{ width: '100%' }}
                />
            </Form.Wrap>

            <Form.Wrap title="Base URL" description={`
                API 基础地址（不含 endpoint），如: https://api.openai.com/v1
                <br/>
                当前方案: ${endpointUrlExample()}
                `} direction="row">
                <Form.Input
                    type="textinput"
                    value={provider().baseUrl}
                    changed={(v) => updateProvider('baseUrl', v)}
                    style={{ width: '100%' }}
                />
            </Form.Wrap>

            <Form.Wrap title="API Key" description="API 密钥" direction="row"
                action={
                    <button class="b3-button b3-button--text" onClick={() => hideApiKey.update(!hideApiKey())}>
                        <SvgSymbol size="15px">iconEye</SvgSymbol>
                    </button>
                }
            >
                <Form.Input
                    type="textinput"
                    value={provider().apiKey}
                    changed={(v) => updateProvider('apiKey', v)}
                    password={hideApiKey()}
                    style={{ width: '100%' }}
                />
            </Form.Wrap>

            <Form.Wrap title="禁用该 Provider" description="禁用后，该 Provider 的模型将不会出现在选择列表中">
                <Form.Input
                    type="checkbox"
                    value={provider().disabled ?? false}
                    changed={(v) => updateProvider('disabled', v)}
                />
            </Form.Wrap>

            {/* Endpoints 配置 */}
            <Heading>Endpoints</Heading>

            <Show when={providerProtocol() !== 'openai'}>
                <div style={{ 'margin': '0 0 6px 24px', 'color': 'var(--b3-theme-on-surface-light)', 'font-size': '12px' }}>
                    当前协议仅开放 chat endpoint；其余接口暂不支持。
                </div>
            </Show>

            <For each={endpointItems()}>
                {(item) => (
                    <Form.Wrap
                        title={`${item.label} Endpoint`}
                        description={`默认: ${item.default}`}
                        direction="row"
                    >
                        <Form.Input
                            type="textinput"
                            value={provider().endpoints?.[item.key] || ''}
                            changed={(v) => updateEndpoint(item.key, v)}
                            placeholder={item.default}
                            style={{ width: '100%' }}
                        />
                    </Form.Wrap>
                )}
            </For>

            {/* 自定义请求头 */}
            <Heading>其他自定义</Heading>
            <Form.Wrap
                title="自定义请求头 (可选)"
                description="额外的 HTTP 请求头，JSON 格式; 可以点击按钮 'JSON' 辅助生成 JSON"
                direction="row"
            >
                <TextAreaWithActionButton
                    value={(function () {
                        if (!provider().customHeaders || Object.keys(provider().customHeaders).length === 0) {
                            return ''
                        }
                        return JSON.stringify(provider().customHeaders, null, 2);
                    })()}
                    onChanged={updateCustomHeaders}
                    textareaStyle={{ width: '100%', height: '72px', 'font-family': 'var(--b3-font-family-code)' }}
                    actionText="JSON"
                    action={
                        async function (text: string) {
                            if (!text.trim()) return;
                            const formalized = await agent.jsonAgent({
                                text: text,
                                schema: '遵循 HTTP Header 请求头的 JSON 格式',
                            });
                            if (formalized.ok) {
                                updateCustomHeaders(formalized.content);
                            }
                        }
                    }
                />
            </Form.Wrap>
        </div>
    );
};

// ============================================
// Models List Component（列表 + 选中模型配置）
// ============================================

const ModelsListPanel: Component = () => {
    const { providerIndex, updateProvider, addModel, removeModel } = useProviderEditContext();

    const provider = () => llmProviders()[providerIndex()];
    const models = () => provider()?.models || [];
    // 列表里展示的名字也是“当前这一行”的身份：用它追踪选中项，拖拽排序后不会串行
    const modelKey = (model: ILLMConfigV2) => model.displayName || model.model;
    // 默认选中第一个模型：右侧配置区始终有内容，不会开局就空出一块
    const [selectedModelKey, setSelectedModelKey] = createSignal<string | null>(
        models().length > 0 ? modelKey(models()[0]) : null
    );
    const selectedModelIndex = createMemo(() => {
        const key = selectedModelKey();
        return key === null ? -1 : models().findIndex(model => modelKey(model) === key);
    });
    const selectedModel = createMemo(() => {
        const index = selectedModelIndex();
        return index < 0 ? undefined : models()[index];
    });

    const handleAddModel = () => {
        inputDialog({
            title: '添加模型',
            // defaultText: '输入模型 ID（如: gpt-4o-2024-05-13）',
            confirm: (modelName) => {
                if (!modelName?.trim()) return;

                // 使用预设配置创建模型
                const newModel = createModelConfig(modelName.trim());

                const currentModels = models();
                updateProvider('models', [...currentModels, newModel]);

                // 自动选中新添加的模型
                setSelectedModelKey(modelKey(newModel));
            },
            width: '450px'
        });
    };

    const handleRemoveModel = (index: number) => {
        const model = models()[index];
        const modelBareId = `${model.model}@${provider().name}`;
        const currentDefaultId = defaultModelId();
        const utilityModelId = defaultConfig().utilityModelId;

        // 检查是否为默认模型（支持 model@provider 和 model@provider:type 格式）
        const isDefaultModel = currentDefaultId === modelBareId || currentDefaultId.startsWith(modelBareId + ':');
        const isUtilityModel = utilityModelId === modelBareId || utilityModelId?.startsWith(modelBareId + ':');

        if (isDefaultModel) {
            showMessage(`无法删除：该模型 "${model.displayName || model.model}" 是当前的默认模型`, 4000, 'error');
            return;
        }

        if (isUtilityModel) {
            showMessage(`无法删除：该模型 "${model.displayName || model.model}" 是当前的工具模型`, 4000, 'error');
            return;
        }

        confirmDialog({
            title: '确认删除模型',
            content: `确定要删除模型 "${model.displayName || model.model}" 吗？`,
            confirm: () => {
                if (modelKey(model) === selectedModelKey()) {
                    setSelectedModelKey(null);
                }
                removeModel(index);
            }
        });
    };

    const handleModelOrder = (newModels: ILLMConfigV2[]) => {
        updateProvider('models', newModels);
    };

    return (
        <div class={providerEditStyles.paneRight}>
            <div class={`${providerEditStyles.modelsListWrap}${selectedModel() ? ` ${providerEditStyles.modelsListWrapSelected}` : ''}`}>
                <div class={providerEditStyles.paneHeader}>
                    <span>共 {models().length} 个模型</span>
                    <span class={providerEditStyles.spacer} />
                    <ButtonInput onClick={handleAddModel}>
                        <SvgSymbol size="18px">{'iconAdd'}</SvgSymbol>
                    </ButtonInput>
                </div>

                <div class={providerEditStyles.modelsListScroll}>
                    <BasicDraggableList
                        items={models().map((m, i) => ({ ...m, name: m.displayName || m.model, id: i }))}
                        listContainerClass={`fn__flex-1 ${styles.listContainer}`}
                        itemClass={styles.listItem}
                        onOrderChange={(newItems) => {
                            const newModels = newItems.map(item => {
                                const { name, id, ...rest } = item;
                                return rest as ILLMConfigV2;
                            });
                            handleModelOrder(newModels);
                        }}
                        onEdit={(item) => {
                            setSelectedModelKey(item.name);
                        }}
                        onDelete={(item) => {
                            const index = models().findIndex(m => (m.displayName || m.model) === item.name);
                            if (index !== -1) handleRemoveModel(index);
                        }}
                        onItemClick={(item) => {
                            setSelectedModelKey(item.name);
                        }}
                        isItemActive={(item) => item.name === selectedModelKey()}
                        renderBadge={(item) => {
                            const model = item as any as ILLMConfigV2;
                            const types = Array.isArray(model.type) ? model.type : [model.type];

                            return (
                                <>
                                    <Show when={item.disabled}>
                                        <SvgSymbol size="15px">iconEyeoff</SvgSymbol>
                                    </Show>
                                    <For each={types}>
                                        {(type) => (
                                            <span style={{
                                                'background': 'var(--b3-theme-primary)',
                                                'padding': '2px 6px',
                                                'border-radius': '3px',
                                                'color': 'var(--b3-theme-on-primary)',
                                                'margin-left': '4px',
                                                'font-size': '11px'
                                            }}>
                                                {type}
                                            </span>
                                        )}
                                    </For>
                                    <Show when={formatModelPrice(model.price)}>
                                        <span style={{
                                            'margin-left': '6px',
                                            'font-size': '11px',
                                            'color': 'var(--b3-theme-on-surface-variant)'
                                        }}>
                                            {formatModelPrice(model.price)}
                                        </span>
                                    </Show>
                                </>
                            );
                        }}
                        emptyText="暂无模型：点击右上角 + 添加"
                    />
                </div>
            </div>

            <Show when={selectedModel()}>
                <div class={providerEditStyles.modelConfig}>
                    <ModelConfigPanel
                        model={selectedModel()!}
                        modelIndex={selectedModelIndex()!}
                        onClose={() => setSelectedModelKey(null)}
                    />
                </div>
            </Show>
        </div>
    );
};

// ============================================
// Provider Edit Form
// ============================================

const shortTestError = (error: string): string => {
    const line = (error.split('\n').find(text => text.trim()) ?? '')
        .replace(/^\[Error\]\s*/, '')
        .trim();
    return line.length > 36 ? `${line.slice(0, 36)}…` : line;
};

const ProviderTestErrorDialog: Component<{ model: string; error: string }> = (props) => {
    return (
        <div style={{
            display: 'flex',
            'flex-direction': 'column',
            gap: '10px',
            height: '100%',
            padding: '12px 20px'
        }}>
            <div style={{ 'font-size': '13px', color: 'var(--b3-theme-on-surface)' }}>
                使用 <code>{props.model}</code> 发起测试请求失败
            </div>
            <pre style={{
                flex: 1,
                margin: 0,
                padding: '10px 12px',
                overflow: 'auto',
                background: 'var(--b3-theme-surface)',
                border: '1px solid var(--b3-border-color)',
                'border-radius': '4px',
                'font-size': '12px',
                'line-height': 1.5,
                'white-space': 'pre-wrap',
                'word-break': 'break-word'
            }}>{props.error}</pre>
            <div style={{ display: 'flex', 'justify-content': 'flex-end' }}>
                <button
                    class="b3-button b3-button--outline"
                    onClick={() => {
                        navigator.clipboard.writeText(props.error).then(
                            () => showMessage('已复制错误信息'),
                            () => showMessage('复制失败：无法写入剪贴板', 3000, 'error')
                        );
                    }}
                >
                    复制
                </button>
            </div>
        </div>
    );
};

type ConnectionTestState =
    | { status: 'idle' }
    | { status: 'running'; model: string }
    | { status: 'ok'; model: string; elapsedMs: number }
    | { status: 'err'; model: string; elapsedMs: number; error: string };

const ProviderEditForm: Component<{
    providerIndex: Accessor<number>;
}> = (props) => {
    const provider = () => llmProviders()[props.providerIndex()];
    const index = () => props.providerIndex();

    const updateProvider = (field: keyof ILLMProviderV2, value: any) => {
        llmProviders.update(index(), field, value);
    };

    const updateModel = (modelIndex: number, field: keyof ILLMConfigV2, value: any) => {
        const models = [...provider().models];
        models[modelIndex] = { ...models[modelIndex], [field]: value };
        updateProvider('models', models);
    };

    const addModel = () => {
        // 由 ModelsListPanel 处理
    };

    const removeModel = (modelIndex: number) => {
        const models = provider().models.filter((_, i) => i !== modelIndex);
        updateProvider('models', models);
    };

    // ---- 连通性测试 ----
    const [connectionTest, setConnectionTest] = createSignal<ConnectionTestState>({ status: 'idle' });
    const testModel = createMemo(() => pickTestModel(provider()));
    let testAbort: AbortController | undefined;
    let disposed = false;

    onCleanup(() => {
        disposed = true;
        testAbort?.abort();
    });

    const runConnectionTest = async () => {
        const target = provider();
        const model = pickTestModel(target);
        if (!model) {
            showMessage('该 Provider 没有可用的 chat 模型', 4000, 'error');
            return;
        }

        testAbort?.abort();
        const controller = new AbortController();
        testAbort = controller;
        setConnectionTest({ status: 'running', model: model.model });

        const outcome: ProviderTestOutcome = await testProviderConnection(target, {
            abortSignal: controller.signal
        });
        if (disposed || controller.signal.aborted) return;

        if (outcome.ok) {
            setConnectionTest({ status: 'ok', model: outcome.model, elapsedMs: outcome.elapsedMs });
        } else {
            setConnectionTest({
                status: 'err',
                model: outcome.model,
                elapsedMs: outcome.elapsedMs,
                error: outcome.error
            });
        }
    };

    const showTestError = () => {
        const state = connectionTest();
        if (state.status !== 'err') return;
        solidDialog({
            title: '测试连接失败',
            width: '640px',
            height: '420px',
            loader: () => <ProviderTestErrorDialog model={state.model} error={state.error} />
        });
    };

    const renderTestStatus = () => {
        const state = connectionTest();
        if (state.status === 'running') {
            return (
                <span class={providerEditStyles.testStatus}>
                    <span class={providerEditStyles.spinner} />
                    测试中…
                </span>
            );
        }
        if (state.status === 'ok') {
            return (
                <span class={`${providerEditStyles.testStatus} ${providerEditStyles.testStatusOk}`}>
                    ✓ {state.elapsedMs}ms
                    <span class={providerEditStyles.testStatusModel}>· {state.model}</span>
                </span>
            );
        }
        if (state.status === 'err') {
            return (
                <span
                    class={`${providerEditStyles.testStatus} ${providerEditStyles.testStatusErr} ${providerEditStyles.testStatusClickable}`}
                    title="查看错误详情"
                    onClick={showTestError}
                >
                    ✗ {shortTestError(state.error)}
                    <span class={providerEditStyles.testStatusModel}>· 详情</span>
                </span>
            );
        }
        return <span class={providerEditStyles.testStatus}>未测试</span>;
    };

    return (
        <ProviderEditProvider state={{
            providerIndex: () => index(),
            updateProvider,
            updateModel,
            addModel,
            removeModel
        }}>
            <div class={providerEditStyles.root}>
                <div class={providerEditStyles.body}>
                    <div class={providerEditStyles.paneLeft}>
                        <div class={providerEditStyles.paneHeader}>
                            <span class={providerEditStyles.paneHeaderTitle}>Provider 配置</span>
                        </div>
                        <div class={providerEditStyles.paneScroll}>
                            <ProviderBasicConfig />
                        </div>
                    </div>

                    <ModelsListPanel />
                </div>

                <div class={providerEditStyles.footer}>
                    {renderTestStatus()}
                    <button
                        class={providerEditStyles.testButton}
                        disabled={connectionTest().status === 'running' || !testModel()}
                        title={testModel() ? '使用第一个启用的 chat 模型发起最小对话请求' : '该 Provider 没有可用的 chat 模型'}
                        onClick={runConnectionTest}
                    >
                        <SvgSymbol size="14px">iconPlugZap</SvgSymbol>
                        测试连接
                    </button>
                </div>
            </div>
        </ProviderEditProvider>
    );
};

// ============================================
// Main Component: ProviderSettingV2
// ============================================

const ProviderSettingV2 = () => {
    const openEditDialog = (index: number) => {
        solidDialog({
            title: `编辑 Provider: ${llmProviders()[index].name}`,
            loader: () => <ProviderEditForm providerIndex={() => index} />,
            width: '1300px',
            height: '80vh',
            // 表单容器自带内边距，贴边显示避免外层露出 dialog 默认底色
            flush: true
        });
    };

    const addProvider = () => {
        inputDialog({
            title: '新建 Provider',
            // defaultText: '输入 Provider 名称（如: OpenAI, Claude 等）',
            type: 'textline',
            confirm: (name) => {
                if (!name?.trim()) return;

                const newProvider: ILLMProviderV2 = {
                    name: name.trim(),
                    baseUrl: '',
                    protocol: 'openai',
                    protocal: 'openai',
                    endpoints: {
                        chat: '/chat/completions'
                    },
                    apiKey: '',
                    disabled: false,
                    models: []
                };

                llmProviders.update(prev => [newProvider, ...prev]);

                // 直接打开编辑对话框
                setTimeout(() => openEditDialog(0), 10);
            },
            width: '450px'
        });
    };

    const removeProvider = (index: number) => {
        const provider = llmProviders()[index];
        const currentDefaultId = defaultModelId();
        const utilityModelId = defaultConfig().utilityModelId;

        // 检查该 Provider 下的模型是否包含默认模型
        const hasDefaultModel = provider.models?.some(model => {
            const modelBareId = `${model.model}@${provider.name}`;
            return currentDefaultId === modelBareId || currentDefaultId.startsWith(modelBareId + ':');
        });

        // 检查该 Provider 下的模型是否包含工具模型
        const hasUtilityModel = provider.models?.some(model => {
            const modelBareId = `${model.model}@${provider.name}`;
            return utilityModelId === modelBareId || utilityModelId?.startsWith(modelBareId + ':');
        });

        if (hasDefaultModel) {
            showMessage(`无法删除：Provider "${provider.name}" 包含当前的默认模型`, 4000, 'error');
            return;
        }

        if (hasUtilityModel) {
            showMessage(`无法删除：Provider "${provider.name}" 包含当前的工具模型`, 4000, 'error');
            return;
        }

        confirmDialog({
            title: `确认删除 Provider: ${provider.name}?`,
            content: `该 Provider 下的 ${provider.models?.length || 0} 个模型将会被删除`,
            confirm: () => {
                llmProviders.update(prev => prev.filter((_, i) => i !== index));
            }
        });
    };

    const copyProvider = async (item: ILLMProviderV2) => {
        const { id: _id, ...provider } = item as ILLMProviderV2 & { id?: number };
        try {
            await navigator.clipboard.writeText(encodeProviderTransfer(provider));
            showMessage(`已复制 Provider "${provider.name}"（含 API Key）`, 3000);
        } catch (error) {
            showMessage(`复制失败：${error instanceof Error ? error.message : String(error)}`, 4000, 'error');
        }
    };

    const pasteProvider = async () => {
        let text: string;
        try {
            text = await navigator.clipboard.readText();
        } catch {
            showMessage('无法读取剪贴板，请检查应用权限', 4000, 'error');
            return;
        }

        const decoded = decodeProviderTransfer(text);
        if (!decoded.ok) {
            showMessage(`粘贴失败：${decoded.error}`, 5000, 'error');
            return;
        }

        const name = nextPastedProviderName(decoded.provider.name, llmProviders().map(p => p.name));
        llmProviders.update(prev => [{ ...decoded.provider, name }, ...prev]);
        showMessage(`已粘贴 Provider "${name}"`, 3000);
    };

    return (
        // <div class={styles.sectionContainer} >

        // </div>
        <>
            <LeftRight
                containerStyle={{
                    margin: '5px 24px'
                }}
                left={<span class="b3-label__text">LLM Provider 配置 - 共{llmProviders().length}个Provider</span>}
                right={(
                    <div style={{ display: 'flex', 'align-items': 'center', gap: '2px' }}>
                        <button
                            class="b3-button b3-button--text"
                            title="从剪贴板粘贴 Provider"
                            onClick={pasteProvider}
                        >
                            <SvgSymbol size="16px">iconPaste</SvgSymbol>
                        </button>
                        <ButtonInput onClick={addProvider}>
                            <SvgSymbol size="18px">{'iconAdd'}</SvgSymbol>
                        </ButtonInput>
                    </div>
                )}
            />
            <BasicDraggableList
                items={llmProviders().map((p, i) => ({ ...p, id: i }))}
                listContainerClass={`fn__flex-1 ${styles.listContainer}`}
                itemClass={styles.listItem}
                onOrderChange={(newItems) => {
                    const newProviders = newItems.map(item => {
                        const { id, ...rest } = item;
                        return rest as ILLMProviderV2;
                    });
                    llmProviders(newProviders);
                }}
                onEdit={(item) => {
                    const index = llmProviders().findIndex(p => p.name === item.name);
                    if (index !== -1) openEditDialog(index);
                }}
                onDelete={(item) => {
                    const index = llmProviders().findIndex(p => p.name === item.name);
                    if (index !== -1) removeProvider(index);
                }}
                renderBadge={(item) => (
                    <>
                        <Show when={item.disabled}>
                            <SvgSymbol size="15px">iconEyeoff</SvgSymbol>
                        </Show>
                        <span style={{
                            'font-size': '12px',
                            'color': 'var(--b3-theme-on-surface-light)',
                            'margin-left': '8px'
                        }}>
                            {item.models?.length || 0} 个模型
                        </span>
                    </>
                )}
                renderActions={(item) => (
                    <button
                        class="b3-button b3-button--text"
                        title="复制 Provider（含 API Key）"
                        onClick={() => copyProvider(item as ILLMProviderV2)}
                    >
                        <SvgSymbol size="15px">iconCopy</SvgSymbol>
                    </button>
                )}
                emptyText="暂无 Provider 配置：点击右上角 + 新建，或点击粘贴按钮导入"
            />
        </>
    );
};

export default ProviderSettingV2;
