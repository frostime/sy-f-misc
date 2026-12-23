import type { IStoreRef } from '@frostime/solid-signal-ref';

/**
 * 更新会话推理档位与发送开关。
 * 以 `chatOptionToggles ?? {}` 为底写回整个对象，避免缺少该字段的会话在嵌套更新时抛 TypeError；
 * 取消发送时保留已保存的 `reasoning_effort` 与其它参数开关。
 */
export const applyReasoningEffortSelection = (
    config: IStoreRef<IChatSessionConfig>,
    value: ReasoningEffort | '',
) => {
    const currentToggles = config().chatOptionToggles ?? {};
    if (value) {
        config.update('chatOptionToggles', {
            ...currentToggles,
            reasoning_effort: true,
        });
        config.update('chatOption', 'reasoning_effort', value);
    } else {
        config.update('chatOptionToggles', {
            ...currentToggles,
            reasoning_effort: false,
        });
    }
};
