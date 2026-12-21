import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { complete } from '../src/func/gpt/openai/complete';
import { executeToolChain } from '../src/func/gpt/tools/toolchain';
import type { ToolExecutor } from '../src/func/gpt/tools/executor';
import { toolChainToCompletion } from '../src/func/gpt/chat/ChatSession/tool-chain-result';
import { createModelConfig } from '../src/func/gpt/model/preset';
import { syntheticModel, mockFetch, restoreFetch, fetchCalls, jsonResponse, sseResponse } from './fixtures/gpt-protocol-host';

afterEach(restoreFetch);

const lookupCall: IToolCall = {
    id: 'lookup-1', type: 'function', function: { name: 'lookup', arguments: '{"q":"test"}' },
};
const tools: IToolDefinition[] = [{
    type: 'function', function: {
        name: 'lookup', parameters: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
    },
}];
const initialReply = (protocol: LLMProviderProtocol) => protocol === 'openai'
    ? { choices: [{ message: { content: '', tool_calls: [lookupCall] } }] }
    : protocol === 'claude'
        ? { content: [{ type: 'tool_use', id: 'lookup-1', name: 'lookup', input: { q: 'test' } }], stop_reason: 'tool_use' }
        : { candidates: [{ content: { parts: [{ functionCall: { name: 'lookup', args: { q: 'test' } } }] }, finishReason: 'STOP' }] };

const memoryExecutor = (execute: () => unknown) => ({ execute }) as unknown as ToolExecutor;

type ThinkingConfig = NonNullable<ILLMOptionCompat['thinking']>;

const successfulReply = (protocol: LLMProviderProtocol) => jsonResponse(protocol === 'claude'
    ? { content: [{ type: 'text', text: 'done' }] }
    : protocol === 'gemini'
        ? { candidates: [{ content: { parts: [{ text: 'done' }] } }] }
        : { choices: [{ message: { content: 'done' } }] });

const sendStringEffort = async (
    protocol: LLMProviderProtocol,
    effort: ReasoningEffort,
    thinking: ThinkingConfig,
    modelName?: string,
) => {
    const model = syntheticModel(protocol, {
        ...(modelName ? { model: modelName } : {}),
        config: { options: { compat: { thinking } } },
    });
    const option = { reasoning_effort: effort };
    const optionBefore = structuredClone(option);
    const configBefore = structuredClone(model.config);
    mockFetch(successfulReply(protocol));
    const result = await complete('hello', { model, stream: false, option });
    assert.equal(result.ok, true, `${protocol}/${effort}`);
    assert.deepEqual(option, optionBefore, `${protocol}/${effort}: input option mutated`);
    assert.deepEqual(model.config, configBefore, `${protocol}/${effort}: model config mutated`);
    return fetchCalls[0].body;
};

const sendNativeOption = async (
    protocol: LLMProviderProtocol,
    thinking: ThinkingConfig,
    option: Record<string, any>,
    toggles?: Partial<Record<keyof IChatCompleteOption, boolean>>,
) => {
    const model = syntheticModel(protocol, { config: { options: { compat: { thinking } } } });
    mockFetch(successfulReply(protocol));
    const result = await complete('hello', { model, stream: false, option: option as IChatCompleteOption, toggles });
    assert.equal(result.ok, true, protocol);
    return fetchCalls[0].body;
};

test('string efforts reach each native request verbatim without supportedEfforts clamping', async () => {
    const openaiNone = await sendStringEffort('openai', 'none', { enabled: true, supportedEfforts: ['low', 'high'] });
    assert.equal(openaiNone.reasoning_effort, 'none');
    const openaiOutOfMenu = await sendStringEffort('openai', 'medium', { enabled: true, supportedEfforts: ['low', 'high'] });
    assert.equal(openaiOutOfMenu.reasoning_effort, 'medium');

    const claudeMinimal = await sendStringEffort('claude', 'minimal', { enabled: true, claudeMode: 'adaptive', supportedEfforts: ['low', 'high'] });
    assert.equal(claudeMinimal.output_config?.effort, 'minimal');
    const claudeNone = await sendStringEffort('claude', 'none', { enabled: true, claudeMode: 'adaptive', supportedEfforts: ['low', 'high'] });
    assert.equal(claudeNone.output_config?.effort, 'none');

    const geminiXhigh = await sendStringEffort('gemini', 'xhigh', { enabled: true, supportedEfforts: ['low', 'high'] }, 'gemini-unknown-relay');
    assert.equal(geminiXhigh.generationConfig?.thinkingConfig?.thinkingLevel, 'xhigh');
    const geminiNone = await sendStringEffort('gemini', 'none', { enabled: true, supportedEfforts: ['low', 'high'] }, 'gemini-unknown-relay');
    assert.equal(geminiNone.generationConfig?.thinkingConfig?.thinkingLevel, 'none');
});

test('explicit effortMap changes native values, including none, and leaves unmapped values alone', async () => {
    const openaiMappedNone = await sendStringEffort('openai', 'none', { enabled: true, effortMap: { none: 'high' } });
    assert.equal(openaiMappedNone.reasoning_effort, 'high');
    const openaiUnmapped = await sendStringEffort('openai', 'medium', { enabled: true, effortMap: { high: 'max' } });
    assert.equal(openaiUnmapped.reasoning_effort, 'medium');

    const claudeMappedNone = await sendStringEffort('claude', 'none', { enabled: true, claudeMode: 'adaptive', effortMap: { none: 'minimal' } });
    assert.equal(claudeMappedNone.output_config?.effort, 'minimal');
    const claudeUnmapped = await sendStringEffort('claude', 'high', { enabled: true, claudeMode: 'adaptive', effortMap: { none: 'minimal' } });
    assert.equal(claudeUnmapped.output_config?.effort, 'high');

    const geminiMapped = await sendStringEffort('gemini', 'high', { enabled: true, effortMap: { high: 'low' } });
    assert.equal(geminiMapped.generationConfig?.thinkingConfig?.thinkingLevel, 'low');
    const geminiUnmapped = await sendStringEffort('gemini', 'xhigh', { enabled: true, effortMap: { high: 'low' } });
    assert.equal(geminiUnmapped.generationConfig?.thinkingConfig?.thinkingLevel, 'xhigh');
});

test('disabling effort sending removes automatic thinking fields for every OpenAI-compatible style', async () => {
    for (const style of ['openai', 'deepseek', 'qwen'] as const) {
        const model = syntheticModel('openai', { config: { options: { compat: { thinking: { enabled: true, thinkingStyle: style } } } } });
        mockFetch(jsonResponse({ choices: [{ message: { content: 'done' } }] }));
        const result = await complete('hello', {
            model, stream: false, option: { reasoning_effort: 'high' }, toggles: { reasoning_effort: false },
        });
        assert.equal(result.ok, true, style);
        const body = fetchCalls[0].body;
        assert.equal('reasoning_effort' in body, false, `${style}: reasoning_effort`);
        assert.equal('thinking' in body, false, `${style}: thinking`);
        assert.equal('enable_thinking' in body, false, `${style}: enable_thinking`);
    }
});

test('a missing effort does not turn on automatic boolean thinking fields', async () => {
    for (const style of ['deepseek', 'qwen'] as const) {
        const model = syntheticModel('openai', { config: { options: { compat: { thinking: { enabled: true, thinkingStyle: style } } } } });
        mockFetch(jsonResponse({ choices: [{ message: { content: 'done' } }] }));
        const result = await complete('hello', { model, stream: false, option: {} });
        assert.equal(result.ok, true, style);
        const body = fetchCalls[0].body;
        assert.equal('thinking' in body, false, `${style}: thinking`);
        assert.equal('enable_thinking' in body, false, `${style}: enable_thinking`);
        assert.equal('reasoning_effort' in body, false, `${style}: reasoning_effort`);
    }
});

test('hand-written OpenAI-compatible native fields survive an automatic-send opt-out', async () => {
    const deepseekThinking = { type: 'enabled', custom: 'keep' };
    const deepseek = await sendNativeOption('openai', { enabled: true, thinkingStyle: 'deepseek' }, {
        reasoning_effort: 'high', thinking: deepseekThinking,
    }, { reasoning_effort: false });
    assert.deepEqual(deepseek.thinking, deepseekThinking);
    assert.equal('reasoning_effort' in deepseek, false);

    const qwen = await sendNativeOption('openai', { enabled: true, thinkingStyle: 'qwen' }, {
        reasoning_effort: 'high', enable_thinking: true,
    }, { reasoning_effort: false });
    assert.equal(qwen.enable_thinking, true);
});

test('native summary defaults to includeThoughts and honors an explicit false', async () => {
    const geminiDefault = await sendStringEffort('gemini', 'high', { enabled: true });
    assert.deepEqual(geminiDefault.generationConfig.thinkingConfig, { thinkingLevel: 'high', includeThoughts: true });
    const claudeDefault = await sendStringEffort('claude', 'high', { enabled: true, claudeMode: 'adaptive' });
    assert.deepEqual(claudeDefault.thinking, { type: 'adaptive', display: 'summarized' });
    assert.equal(claudeDefault.output_config?.effort, 'high');

    const geminiWithoutThoughts = await sendStringEffort('gemini', 'high', { enabled: true, includeThoughts: false });
    assert.deepEqual(geminiWithoutThoughts.generationConfig.thinkingConfig, { thinkingLevel: 'high', includeThoughts: false });
    const claudeWithoutThoughts = await sendStringEffort('claude', 'high', { enabled: true, claudeMode: 'adaptive', includeThoughts: false });
    assert.deepEqual(claudeWithoutThoughts.thinking, { type: 'adaptive', display: 'omitted' });

    for (const protocol of ['claude', 'gemini'] as const) {
        const model = syntheticModel(protocol, { config: { options: { compat: { thinking: { enabled: true, claudeMode: 'adaptive' } } } } });
        mockFetch(successfulReply(protocol));
        const result = await complete('hello', {
            model, stream: false, option: { reasoning_effort: 'high' }, toggles: { reasoning_effort: false },
        });
        assert.equal(result.ok, true, protocol);
        const body = fetchCalls[0].body;
        assert.equal('thinking' in body, false, `${protocol}: thinking`);
        assert.equal(body.output_config?.effort, undefined, `${protocol}: effort`);
        assert.equal(body.generationConfig?.thinkingConfig, undefined, `${protocol}: thinkingConfig`);
    }
});

test('Claude explicit thinking mode does not inherit effort from a different configured mode', async () => {
    const config = { enabled: true, claudeMode: 'adaptive' } as const;
    const thinking = { type: 'enabled', budget_tokens: 2048, display: 'omitted' };
    const option = { reasoning_effort: 'high', thinking };
    const body = await sendNativeOption('claude', config, option);
    assert.deepEqual(body.thinking, thinking);
    assert.equal(body.output_config?.effort, undefined);

    const outputConfig = { effort: 'low', custom_field: 'keep' };
    const withExplicitEffort = await sendNativeOption('claude', config, { ...option, output_config: outputConfig });
    assert.deepEqual(withExplicitEffort.output_config, outputConfig);

    const sameMode = await sendNativeOption('claude', config, { ...option, thinking: { type: 'adaptive' } });
    assert.equal(sameMode.output_config?.effort, 'high');
});

test('Gemini explicit thinking modes own their whole block', async () => {
    const geminiLevel = await sendNativeOption('gemini', { enabled: true }, {
        reasoning_effort: 'high', generationConfig: { thinkingConfig: { thinkingLevel: 'low' } },
    });
    assert.deepEqual(geminiLevel.generationConfig.thinkingConfig, { thinkingLevel: 'low' });

    const geminiBudget = await sendNativeOption('gemini', { enabled: true }, {
        reasoning_effort: 'high', generationConfig: { thinkingConfig: { thinkingBudget: 4096 } },
    });
    assert.deepEqual(geminiBudget.generationConfig.thinkingConfig, { thinkingBudget: 4096 });
});

test('partial native extensions merge without overriding explicit fields', async () => {
    const claude = await sendNativeOption('claude', { enabled: true, claudeMode: 'adaptive' }, {
        reasoning_effort: 'high',
        thinking: { display: 'omitted' },
        output_config: { effort: 'low', custom_field: 'keep' },
    });
    assert.deepEqual(claude.thinking, { type: 'adaptive', display: 'omitted' });
    assert.deepEqual(claude.output_config, { effort: 'low', custom_field: 'keep' });

    const gemini = await sendNativeOption('gemini', { enabled: true }, {
        reasoning_effort: 'high',
        generationConfig: { temperature: 0.3, topK: 7, thinkingConfig: { includeThoughts: false } },
    });
    assert.deepEqual(gemini.generationConfig, {
        temperature: 0.3, topK: 7, thinkingConfig: { thinkingLevel: 'high', includeThoughts: false },
    });
});

test('disabling automatic sending preserves hand-written native JSON', async () => {
    const claudeThinking = { type: 'enabled', budget_tokens: 2048, display: 'omitted' };
    const claudeOutputConfig = { effort: 'low', custom_field: 'keep' };
    const claude = await sendNativeOption('claude', { enabled: true, claudeMode: 'adaptive' }, {
        reasoning_effort: 'high', thinking: claudeThinking, output_config: claudeOutputConfig,
    }, { reasoning_effort: false });
    assert.deepEqual(claude.thinking, claudeThinking);
    assert.deepEqual(claude.output_config, claudeOutputConfig);

    const geminiConfig = { temperature: 0.3, thinkingConfig: { thinkingLevel: 'low', thinkingBudget: 2048, includeThoughts: true } };
    const gemini = await sendNativeOption('gemini', { enabled: true }, {
        reasoning_effort: 'high', generationConfig: geminiConfig,
    }, { reasoning_effort: false });
    assert.deepEqual(gemini.generationConfig, geminiConfig);
});

test('native adapters send complete JSON Schema, including referenced definitions and root constraints', async () => {
    const schema = {
        type: 'object', properties: { q: { $ref: '#/$defs/Query' } }, required: ['q'],
        $defs: { Query: { type: 'string', minLength: 1 } },
        additionalProperties: false, allOf: [{ required: ['q'] }],
    };
    const original = structuredClone(schema);
    for (const protocol of ['claude', 'gemini'] as const) {
        mockFetch(jsonResponse(protocol === 'claude'
            ? { content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' }
            : { candidates: [{ content: { parts: [{ text: 'done' }] } }] }));
        const result = await complete('hello', {
            model: syntheticModel(protocol), stream: false,
            option: { tools: [{ type: 'function', function: { name: 'lookup', parameters: schema } }] as any },
        });
        assert.equal(result.ok, true);
        const definition = fetchCalls[0].body.tools[0];
        assert.deepEqual(protocol === 'claude' ? definition.input_schema : definition.functionDeclarations[0].parametersJsonSchema, schema);
        if (protocol === 'gemini') assert.equal('parameters' in definition.functionDeclarations[0], false);
        assert.deepEqual(schema, original);
    }
});

test('Claude rejects contradictory manual thinking limits before fetch, but respects an explicit interleaved exception', async () => {
    const model = syntheticModel('claude', { config: { options: { compat: { thinking: { enabled: true, claudeMode: 'manual-budget' } } } } });
    mockFetch();
    const invalid = await complete('hello', { model, option: { reasoning_effort: 'medium' } });
    assert.equal(invalid.ok, false);
    assert.match(invalid.content, /budget_tokens \(8192\).*max_tokens \(4096\)/);
    assert.equal(fetchCalls.length, 0);
    mockFetch(jsonResponse({ content: [{ type: 'text', text: 'done' }] }));
    const valid = await complete('hello', { model, option: { reasoning_effort: 'medium', max_tokens: 16384 } });
    assert.equal(valid.ok, true);
    assert.equal(fetchCalls[0].body.max_tokens, 16384);
    assert.deepEqual(fetchCalls[0].body.thinking, { type: 'enabled', budget_tokens: 8192, display: 'summarized' });
    model.provider.customHeaders = { 'Anthropic-Beta': 'other-beta, interleaved-thinking-2025-05-14' };
    mockFetch(jsonResponse({ content: [{ type: 'text', text: 'done' }] }));
    const interleaved = await complete('hello', { model, option: { reasoning_effort: 'medium' } });
    assert.equal(interleaved.ok, true);
    assert.equal(fetchCalls[0].body.max_tokens, 4096);
    assert.equal(fetchCalls[0].body.thinking.budget_tokens, 8192);
});

test('Claude manual-budget does not invent a thinking budget for none', async () => {
    const model = syntheticModel('claude', { config: { options: { compat: { thinking: { enabled: true, claudeMode: 'manual-budget' } } } } });
    mockFetch(jsonResponse({ content: [{ type: 'text', text: 'done' }] }));
    const result = await complete('hello', { model, stream: false, option: { reasoning_effort: 'none' } });
    assert.equal(result.ok, true);
    assert.equal(fetchCalls[0].body.thinking, undefined);
    assert.equal(fetchCalls[0].body.output_config, undefined);
});

test('DeepSeek and Qwen keep their explicit boolean translations', async () => {
    const deepseekHigh = await sendStringEffort('openai', 'high', { enabled: true, thinkingStyle: 'deepseek' });
    assert.deepEqual(deepseekHigh.thinking, { type: 'enabled' });
    assert.equal(deepseekHigh.reasoning_effort, 'high');
    const deepseekNone = await sendStringEffort('openai', 'none', { enabled: true, thinkingStyle: 'deepseek' });
    assert.deepEqual(deepseekNone.thinking, { type: 'disabled' });
    assert.equal(deepseekNone.reasoning_effort, undefined);

    const qwenHigh = await sendStringEffort('openai', 'high', { enabled: true, thinkingStyle: 'qwen' });
    assert.equal(qwenHigh.enable_thinking, true);
    assert.equal(qwenHigh.reasoning_effort, undefined);
    const qwenNone = await sendStringEffort('openai', 'none', { enabled: true, thinkingStyle: 'qwen' });
    assert.equal(qwenNone.enable_thinking, false);
});

test('provider effort errors are returned once and opting out lets the same request succeed', async () => {
    const model = syntheticModel('openai', { config: { options: { compat: { thinking: { enabled: true } } } } });
    const providerMessage = "Unsupported value: 'xhigh' is not supported with this model.";
    mockFetch(jsonResponse({ error: { message: providerMessage } }, 400, 'Bad Request'));
    const option = { reasoning_effort: 'xhigh' as ReasoningEffort };
    const failed = await complete('hello', { model, stream: false, option });
    assert.equal(failed.ok, false);
    assert.match(failed.content, /Unsupported value: 'xhigh' is not supported with this model\./);
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].body.reasoning_effort, 'xhigh');

    mockFetch(jsonResponse({ choices: [{ message: { content: 'done' } }] }));
    const succeeded = await complete('hello', {
        model, stream: false, option, toggles: { reasoning_effort: false },
    });
    assert.equal(succeeded.ok, true);
    assert.equal(fetchCalls.length, 1);
    assert.equal('reasoning_effort' in fetchCalls[0].body, false);
    assert.equal('thinking' in fetchCalls[0].body, false);
});

test('a concrete Claude preset reaches native thinking through createModelConfig', async () => {
    const config = createModelConfig('claude-opus-5.5');
    const model = syntheticModel('claude', { model: 'claude-opus-5.5', config });
    mockFetch(successfulReply('claude'));
    const result = await complete('hello', { model, stream: false, option: { reasoning_effort: 'high' } });
    assert.equal(result.ok, true);
    assert.equal(fetchCalls[0].body.output_config?.effort, 'high');
    assert.deepEqual(fetchCalls[0].body.thinking, { type: 'adaptive', display: 'summarized' });
});

test('OpenAI explicit compat.thinking.enabled=false overrides legacy capabilities.reasoningEffort', async () => {
    const legacyCaps = { tools: true, streaming: true, reasoningEffort: true };

    const disabledModel = syntheticModel('openai', {
        config: { capabilities: legacyCaps, options: { compat: { thinking: { enabled: false } } } },
    });
    mockFetch(successfulReply('openai'));
    const disabledRes = await complete('hello', {
        model: disabledModel,
        stream: false,
        option: { reasoning_effort: 'high', thinking: { custom: 'keep' } } as IChatCompleteOption,
    });
    assert.equal(disabledRes.ok, true);
    assert.equal('reasoning_effort' in fetchCalls[0].body, false);
    assert.deepEqual(fetchCalls[0].body.thinking, { custom: 'keep' });

    const enabledModel = syntheticModel('openai', {
        config: { capabilities: legacyCaps, options: { compat: { thinking: { enabled: true } } } },
    });
    mockFetch(successfulReply('openai'));
    const enabledRes = await complete('hello', { model: enabledModel, stream: false, option: { reasoning_effort: 'high' } });
    assert.equal(enabledRes.ok, true);
    assert.equal(fetchCalls[0].body.reasoning_effort, 'high');

    const fallbackModel = syntheticModel('openai', {
        config: { capabilities: legacyCaps },
    });
    mockFetch(successfulReply('openai'));
    const fallbackRes = await complete('hello', { model: fallbackModel, stream: false, option: { reasoning_effort: 'high' } });
    assert.equal(fallbackRes.ok, true);
    assert.equal(fetchCalls[0].body.reasoning_effort, 'high');

    mockFetch(successfulReply('openai'));
    const optedOutRes = await complete('hello', {
        model: fallbackModel,
        stream: false,
        option: { reasoning_effort: 'high' },
        toggles: { reasoning_effort: false },
    });
    assert.equal(optedOutRes.ok, true);
    assert.equal('reasoning_effort' in fetchCalls[0].body, false);
});

test('Claude explicit thinking disabled keeps sampling parameters while active thinking strips them', async () => {
    const disabledAdaptive = await sendNativeOption('claude', { enabled: true, claudeMode: 'adaptive' }, {
        reasoning_effort: 'high',
        temperature: 0.7,
        top_p: 0.9,
        thinking: { type: 'disabled' },
    });
    assert.deepEqual(disabledAdaptive.thinking, { type: 'disabled' });
    assert.equal(disabledAdaptive.output_config?.effort, undefined);
    assert.equal(disabledAdaptive.temperature, 0.7);
    assert.equal(disabledAdaptive.top_p, 0.9);

    const disabledManual = await sendNativeOption('claude', { enabled: true, claudeMode: 'manual-budget' }, {
        reasoning_effort: 'high',
        temperature: 0.7,
        top_p: 0.9,
        thinking: { type: 'disabled' },
    });
    assert.deepEqual(disabledManual.thinking, { type: 'disabled' });
    assert.equal(disabledManual.temperature, 0.7);
    assert.equal(disabledManual.top_p, 0.9);

    const activeAdaptive = await sendNativeOption('claude', { enabled: true, claudeMode: 'adaptive' }, {
        reasoning_effort: 'high',
        temperature: 0.7,
        top_p: 0.9,
    });
    assert.equal(activeAdaptive.thinking?.type, 'adaptive');
    assert.equal('temperature' in activeAdaptive, false);
    assert.equal('top_p' in activeAdaptive, false);
});

test('Gemini partial generationConfig extension preserves non-conflicting session sampling options', async () => {
    const merged = await sendNativeOption('gemini', { enabled: true }, {
        reasoning_effort: 'high',
        temperature: 0.7,
        max_tokens: 5000,
        generationConfig: { thinkingConfig: { includeThoughts: false } },
    });
    assert.deepEqual(merged.generationConfig, {
        temperature: 0.7,
        maxOutputTokens: 5000,
        thinkingConfig: { thinkingLevel: 'high', includeThoughts: false },
    });

    const overridden = await sendNativeOption('gemini', { enabled: true }, {
        reasoning_effort: 'high',
        temperature: 0.7,
        max_tokens: 5000,
        generationConfig: { temperature: 0.2, thinkingConfig: { includeThoughts: false } },
    });
    assert.equal(overridden.generationConfig.temperature, 0.2);
    assert.equal(overridden.generationConfig.maxOutputTokens, 5000);
});

test('each protocol preserves executed tool facts when the real continuation request fails', async () => {
    for (const protocol of ['openai', 'claude', 'gemini'] as const) {
        const model = syntheticModel(protocol);
        mockFetch(jsonResponse(initialReply(protocol)), jsonResponse({ error: { message: 'synthetic continuation failure' } }, 500));
        const initial = await complete('lookup test', { model, stream: false, option: { tools } });
        assert.equal(initial.ok, true, protocol);
        let executed = 0;
        const chain = await executeToolChain(memoryExecutor(async () => {
            executed++;
            return { status: 'success', data: 'known tool fact', finalText: 'known tool fact' };
        }), initial, {
            model, contextMessages: [{ role: 'user', content: 'lookup test' }], chatOption: { stream: false, tools }, callbacks: { onLLMResponseUpdate: () => {} },
        });
        assert.equal(executed, 1, protocol);
        assert.equal(fetchCalls.length, 2, protocol);
        assert.equal(chain.status, 'error', protocol);
        assert.match(chain.error ?? '', /synthetic continuation failure/);
        const completion = toolChainToCompletion(chain, initial);
        assert.equal(completion.ok, false);
        assert.match(completion.content, /synthetic continuation failure/);
        assert.equal(completion.toolChainMessages?.find(message => message.role === 'tool')?.content, 'known tool fact');
        assert.equal(completion.toolChainResult?.toolCallHistory.length, 1);
    }
});

test('text-only models accept a tool-call assistant message with null content', async () => {
    for (const protocol of ['openai', 'claude', 'gemini'] as const) {
        const reply = protocol === 'openai' ? { choices: [{ message: { content: 'done' } }] }
            : protocol === 'claude' ? { content: [{ type: 'text', text: 'done' }] }
                : { candidates: [{ content: { parts: [{ text: 'done' }] } }] };
        mockFetch(jsonResponse(reply));
        const result = await complete([
            { role: 'user', content: 'lookup' },
            { role: 'assistant', content: null, tool_calls: [lookupCall] },
            { role: 'tool', content: 'known fact', tool_call_id: lookupCall.id, name: 'lookup' },
        ], { model: syntheticModel(protocol, { config: { modalities: { input: ['text'] } } }), stream: false });
        assert.equal(result.ok, true, protocol);
        assert.equal(result.content, 'done');
        assert.equal(fetchCalls.length, 1);
        assert.match(JSON.stringify(fetchCalls[0].body), /known fact/);
    }
});

test('a truncated stream with a partial tool call cannot start a tool', async () => {
    mockFetch(sseResponse([{ choices: [{ delta: { tool_calls: [{ index: 0, ...lookupCall }] } }] }]));
    const model = syntheticModel('openai');
    const initial = await complete('lookup', { model, stream: true });
    assert.equal(initial.ok, false);
    assert.equal(initial.tool_calls?.length, 1);
    let executed = 0;
    const chain = await executeToolChain(memoryExecutor(async () => { executed++; }), initial, {
        model, contextMessages: [{ role: 'user', content: 'lookup' }], callbacks: { onLLMResponseUpdate: () => {} },
    });
    assert.equal(chain.status, 'error');
    assert.equal(executed, 0);
    assert.equal(fetchCalls.length, 1);
});

test('a failed follow-up containing tool calls is not executed and summary failure is not completed', async () => {
    const model = syntheticModel('claude');
    const initial: ICompletionResult = { ok: true, content: '', tool_calls: [lookupCall] };
    let executed = 0;
    const executor = memoryExecutor(async () => { executed++; return { status: 'success', finalText: 'known fact' }; });
    mockFetch(sseResponse([
        { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'must-not-run', name: 'lookup', input: { q: 'test' } } },
        { type: 'error', error: { message: 'synthetic stream failure' } },
    ]));
    const failed = await executeToolChain(executor, initial, {
        model, contextMessages: [{ role: 'user', content: 'lookup' }], chatOption: { stream: true }, callbacks: { onLLMResponseUpdate: () => {} },
    });
    assert.equal(executed, 1);
    assert.equal(failed.status, 'error');
    assert.match(failed.responseContent, /synthetic stream failure/);
    assert.equal(fetchCalls.length, 1);
    mockFetch(jsonResponse({ error: { message: 'synthetic summary failure' } }, 500));
    const summary = await executeToolChain(executor, initial, {
        model, contextMessages: [{ role: 'user', content: 'lookup' }], chatOption: { stream: false }, maxRounds: 0, callbacks: { onLLMResponseUpdate: () => {} },
    });
    assert.equal(summary.status, 'error');
    assert.match(summary.error ?? '', /synthetic summary failure/);
    assert.equal(summary.toolCallHistory.length, 0);
    assert.equal(executed, 1);
    assert.match(String(summary.messages.toolChain.find(message => message.role === 'tool')?.content), /incomplete/);
});
