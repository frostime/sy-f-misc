/*
 * Copyright (c) 2024 by frostime. All Rights Reserved.
 * @Author       : frostime
 * @Date         : 2024-12-20 01:32:32
 * @FilePath     : /src/func/gpt/types.ts
 * @LastEditTime : 2026-01-06 14:03:19
 * @Description  :
 */
// ============================================================================
// Message Content Types（ OpenAI 规范）
// 参考 https://platform.openai.com/docs/api-reference/chat/create
// ============================================================================

/**
 * 文本内容部分
 */
interface ITextContentPart {
    type: 'text';
    text: string;
}

/**
 * 图片内容部分
 */
interface IImageContentPart {
    type: 'image_url';
    image_url: {
        url: string;  // URL 或 base64 encoded image data
        detail?: 'auto' | 'low' | 'high';
    };
}

/**
 * 音频内容部分
 * 注意：OpenAI 使用 input_audio，不是 audio_url
 */
interface IAudioContentPart {
    type: 'input_audio';
    input_audio: {
        data: string;  // Base64 encoded audio data
        format: 'wav' | 'mp3';
    };
}

/**
 * 文件内容部分
 * 注意：OpenAI 使用 file，不是 file_url
 */
interface IFileContentPart {
    type: 'file';
    file: {
        file_data?: string;   // Base64 encoded file data
        file_id?: string;     // Uploaded file ID
        filename?: string;    // File name
    };
}

/**
 * 内容部分联合类型
 */
type TMessageContentPart =
    | ITextContentPart
    | IImageContentPart
    | IAudioContentPart
    | IFileContentPart
// | string;

/**
 * 消息内容类型
 * 可以是简单字符串，或内容部分数组
 */
type TMessageContent = string | TMessageContentPart[];

// ============================================================================
// Message Types
// ============================================================================

/**
 * 用户消息
 */
interface IUserMessage {
    role: 'user';
    content: TMessageContent;
    name?: string;  // 可选的参与者名称
}

/**
 * 助手消息
 */
/**
 * Internal replay data. Adapters restore native fields; `extra` itself is never an API parameter.
 *
 * Ownership: `content` owns visible body text, `tool_calls` owns names/arguments,
 * `reasoning_content` owns reasoning text. Replay metadata may carry only values that cannot be
 * rebuilt from those fields (signatures, encrypted blocks, native ids, ordering). Reasoning is
 * referenced by slot length (`chars`), never copied into replay metadata.
 *
 * - `v: 2` (narrow): body text and call arguments are rebuilt from canonical fields.
 * - no `v` (legacy full-native): written before the narrow contract; replayed verbatim and never
 *   reinterpreted. Editing a message removes its replay metadata, so a stale copy cannot win.
 */
type IReplaySource = { model?: string; provider?: string };

type ClaudeReplaySlot =
    // `chars` is the length of this block's text inside `reasoning_content`, in slot order.
    | { kind: 'thinking'; chars: number; signature?: string }
    | { kind: 'text' }
    | { kind: 'tool_use'; id: string }
    // redacted_thinking and unknown future kinds: kept verbatim, no readable reasoning text.
    | { kind: 'opaque'; block: unknown };

type GeminiReplaySlot =
    // `chars` is the length of this part's thought text inside `reasoning_content`, in slot order.
    | { kind: 'thought'; chars: number; signature?: string }
    | { kind: 'text'; signature?: string }
    | { kind: 'function_call'; id?: string; signature?: string }
    | { kind: 'empty_signed_text'; part: IGeminiPart }
    | { kind: 'opaque'; part: IGeminiPart };

type IMessageExtra = (
    | { protocol: 'openai'; data: { reasoning_content?: string; reasoning?: string; reasoning_details?: any[] } }
    | { protocol: 'claude'; v: 2; slots: ClaudeReplaySlot[] }
    | { protocol: 'gemini'; v: 2; slots: GeminiReplaySlot[] }
    | { protocol: 'claude'; data: { content: ClaudeContentBlock[] } }
    | { protocol: 'gemini'; data: { parts: IGeminiPart[] } }
) & IReplaySource;

interface IAssistantMessage {
    role: 'assistant';
    content: string | null;
    name?: string;
    refusal?: string | null;  // 拒绝回答的原因
    extra?: IMessageExtra;
    reasoning_content?: string;
    tool_calls?: IToolCall[];
}

/**
 * 系统消息
 */
interface ISystemMessage {
    role: 'system';
    content: string;
    name?: string;
}

/**
 * 工具消息（工具调用的结果）
 */
interface IToolMessage {
    role: 'tool';
    content: string;
    tool_call_id: string;
    name?: string;  // function name; used by Gemini's functionResponse.name to avoid reconstructing via map
}

interface IMessageLoose {
    extra?: IMessageExtra;
    role: 'user' | 'assistant' | 'system' | 'tool';
    content: TMessageContent | string | null;
    name?: string;
    refusal?: string | null;
    reasoning_content?: string;
    tool_calls?: IToolCall[];
    tool_call_id?: string;
    [key: string]: any;
}

/**
 * 消息联合类型
 */
type IMessageStrict =
    | IUserMessage
    | IAssistantMessage
    | ISystemMessage
    | IToolMessage;

// 较为宽松，规避严格类型检查
// type IMessageLoose = {
//     role: 'user' | 'assistant' | 'system' | 'tool';
//     content: TMessageContent;
//     reasoning_content?: string;
//     tool_call_id?: string;
//     tool_calls?: IToolCallResponse[];
//     [key: string]: any;
// };

type IMessage = IMessageStrict | IMessageLoose;



interface IPromptTemplate {
    name: string;
    content: string;
    type: 'system' | 'user';
}

/**
 * Interface defining the options for interacting with the OpenAI GPT API.
 */
/**
 * JSON Schema 属性类型，用于 OpenAI tool call
 */
interface JSONSchemaProperty {
    type: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array';
    description?: string;
    enum?: any[];
    items?: JSONSchemaProperty | JSONSchemaProperty[];  // 用于数组类型
    properties?: Record<string, JSONSchemaProperty>;    // 用于对象类型
    required?: string[];                               // 用于对象类型
    minimum?: number;                                 // 用于数值类型
    maximum?: number;                                 // 用于数值类型
}

interface IToolCall {
    id: string;
    index?: number;
    type: 'function';
    function: {
        name: string;
        arguments: string;  // JSON string
    };
}

interface IToolDefinition {
    type: 'function';
    function: {
        name: string;
        description?: string;
        parameters: {
            type: 'object';
            properties: Record<string, JSONSchemaProperty>;
            required?: string[];
            additionalProperties?: boolean;
        };
        strict?: boolean;
    };
}

/**
 * 工具选择，用于控制模型如何选择工具
 */
type IToolChoice =
    | 'auto'
    | 'none'
    | 'required'
    | { type: 'function'; function: { name: string } };

// ============================================================================
// Chat Completion Options
// ============================================================================


/**
 * 工具调用响应，模型生成的工具调用
 */
interface IToolCallResponse extends IToolCall {
}

interface IChatCompleteOption {


    // Sampling parameters
    temperature?: number;  // 0-2
    top_p?: number;  // 0-1
    max_tokens?: number;
    max_completion_tokens?: number;

    // Penalties
    frequency_penalty?: number;  // -2 to 2
    presence_penalty?: number;   // -2 to 2

    // Stop sequences
    stop?: string | string[];

    // Streaming
    stream?: boolean;
    stream_options?: {
        include_usage?: boolean;
    };

    // Tools
    tools?: IToolDefinition[];
    tool_choice?: IToolChoice;
    parallel_tool_calls?: boolean;

    // Response format
    response_format?: {
        type: 'text' | 'json_object' | 'json_schema';
        json_schema?: {
            name: string;
            description?: string;
            schema: Record<string, any>;
            strict?: boolean;
        };
    };

    reasoning_effort?: ReasoningEffort;

    // Audio
    audio?: {
        voice: 'alloy' | 'echo' | 'fable' | 'onyx' | 'nova' | 'shimmer';
        format: 'wav' | 'mp3' | 'flac' | 'opus' | 'pcm16';
    };

    // Modalities
    modalities?: ('text' | 'audio')[];

    // Other
    seed?: number;
    n?: number;  // Number of completions
    logprobs?: boolean;
    top_logprobs?: number;
    logit_bias?: Record<string, number>;
    user?: string;

    // Metadata
    metadata?: Record<string, string>;
    store?: boolean;
}



// ========================================
// Response
// ========================================
/**
 * 归一化的 usage 明细桶。
 * 协议归一化语义（详见 openai/response-parse.ts 与 change 单元 reference/protocol-evidence.md）：
 * - cached_tokens / cache_creation_tokens 均视为 prompt_tokens 的子集（Claude 原始计数是相加的，
 *   归一化时已折算进 prompt_tokens，原始值保留在 providerMeta.claudeUsage）。
 * - reasoning_tokens 视为 completion_tokens 的子集（Gemini 的 thoughtsTokenCount 原始计数不在
 *   candidatesTokenCount 内，归一化时已折算进 completion_tokens）。
 * - 未上报的字段保持 undefined，不伪造 0。
 */
interface ICompletionUsageDetails {
    /** 保留提供方实际给出的其他标准数字明细字段（如 image_tokens、text_tokens、cache_write_tokens 等） */
    [key: string]: number | undefined;
}

interface ICompletionUsage {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;

    prompt_tokens_details?: ICompletionUsageDetails & {
        /** 缓存读取 token */
        cached_tokens?: number;
        /** 缓存写入 token（Claude cache_creation_input_tokens / OpenAI cache_write_tokens） */
        cache_creation_tokens?: number;
        audio_tokens?: number;
    };
    completion_tokens_details?: ICompletionUsageDetails & {
        /** 推理（thinking/reasoning）token，completion_tokens 的子集 */
        reasoning_tokens?: number;
        audio_tokens?: number;
        accepted_prediction_tokens?: number;
        rejected_prediction_tokens?: number;
    };
}

// interface ICompletionResponse {
//     id: string;
//     object: 'chat.completion';
//     created: number;
//     model: string;
//     choices: {
//         index: number;
//         message: IAssistantMessage;
//         finish_reason: 'stop' | 'length' | 'tool_calls' | 'content_filter' | 'function_call';
//         logprobs?: any;
//     }[];
//     usage?: ICompletionUsage;
//     system_fingerprint?: string;

//     // Extended fields (from our wrapper)
//     references?: { title?: string; url: string }[];
//     time?: {
//         latency: number;  // ms
//         throughput?: number;  // tokens/s
//     };
// }


interface ICompletionResult {
    extra?: IMessageExtra;
    ok?: boolean;
    content: string;
    usage?: ICompletionUsage | null;
    reasoning_content?: string;
    references?: {
        title?: string;
        url: string;
    }[];
    time?: {
        latency: number; // ms
        throughput?: number; // tokens/s
    };
    tool_calls?: IToolCall[];
    providerMeta?: Record<string, any>;
}


// ========================================
// Chat Option 参数控制
// ========================================

/**
 * 归一化 reasoning 级别，严格匹配 OpenAI Chat Completions 官方值
 * https://developers.openai.com/api/reference/resources/chat/subresources/completions
 */
type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** ChatSetting UI 中用户可手动 toggle 的 6 个采样参数 */
type ConfigurableChatOption =
    | 'temperature' | 'max_tokens' | 'top_p'
    | 'frequency_penalty' | 'presence_penalty' | 'reasoning_effort';

/**
 * 模型级别的兼容性配置，挂载在 ILLMConfigV2.options.compat
 */
interface ILLMOptionCompat {
    /** 模型不支持的参数，发送前删除 */
    unsupported?: (keyof IChatCompleteOption)[];
    /** 该模型默认启用哪些可配置参数。
     *  仅用于初始化 session 的 chatOptionToggles；adapter 层不做过滤 */
    enabledByDefault?: ConfigurableChatOption[];
    /** thinking / reasoning 相关配置 */
    thinking?: {
        /** 用户是否启用该模型的 reasoning / thinking 参数适配 */
        enabled: boolean;
        /** OpenAI 兼容路径下 thinking 参数的发送风格（Claude/Gemini 协议各自处理，无需此字段）
         *  - 'openai'（默认）: { reasoning_effort: "high" }
         *  - 'deepseek': { thinking: { type: "enabled" }, reasoning_effort: "high" }
         *  - 'qwen': { enable_thinking: true }
         */
        thinkingStyle?: 'openai' | 'deepseek' | 'qwen';
        /** 用户配置的菜单档位子集；未设置/空列表显示全部，不校正请求中的已选值 */
        supportedEfforts?: ReasoningEffort[];
        /** 用户显式指定的 effort → API 原生字符串映射；未填写的值原样发送 */
        effortMap?: Partial<Record<ReasoningEffort, string>>;
        /** effort → token 预算（Claude manual-budget 模式用）
         *  缺省时使用内置回退: minimal=1024, low=2048, medium=8192, high=16384, xhigh=32768, max=65536 */
        budgetMap?: Partial<Record<ReasoningEffort, number>>;
        /** Claude 协议内部的 thinking 模式，不复用 OpenAI-compatible 的 thinkingStyle */
        claudeMode?: 'adaptive' | 'manual-budget';
        /** Native Gemini / Claude 是否请求可读思考摘要；缺省 true，不改变思考强度 */
        includeThoughts?: boolean;
    };
}

// ========================================
// LLM V1 版本配置; To be deprecated; 替代为 ILLMProviderV2
// ========================================
interface IGPTProvider {
    name: string;  //provider 的名称, 例如 OpenAI, V3 等等
    models: string[];  //所有的模型
    url: string;
    apiKey: string;
    disabled?: boolean;  //是否禁用该provider
    redirect?: Record<string, string>;  //模型名称重定向; 适合字节火山等使用接入端点而非模型名称作为输入的情况
}

// ========================================
// LLM V2 版本类型替代
// ========================================

type ModelBareId = string | 'siyuan';  // <modelName>@<providerName> 或 <modelName>@<providerName>:<type>

type LLMServiceType =
    | 'chat'          // 对应 /chat/completions
    | 'embeddings'    // 对应 /embeddings
    | 'image-gen'         // 对应 /images/generations
    | 'image-edit'         // 对应 /images/edits
    | 'audio-stt'     // 对应 /audio/transcriptions
    | 'audio-tts'     // 对应 /audio/speech
    | 'moderation'    // 对应 /moderations
    // | string;         // 扩展

type LLMModality = 'text' | 'image' | 'file' | 'audio' | 'video';

type LLMProviderProtocol = 'openai' | 'claude' | 'gemini';

//替代 IGPTProvider
interface ILLMProviderV2 {
    name: string;  //provider 的名称, 例如 OpenAI, V3 等等
    baseUrl: string;  //API URL, 例如 https://api.openai.com/v1
    apiKey: string;
    protocol?: LLMProviderProtocol;  // 协议类型，默认 openai
    protocal?: LLMProviderProtocol;  // 兼容旧拼写
    customHeaders?: Record<string, string>;  // 自定义请求头

    disabled: boolean;  //是否禁用该provider

    /** OpenAI 兼容的 endpoint 映射 */
    endpoints: Partial<Record<LLMServiceType, string>> & {
        /** chat 一般都是 /chat/completions 或 /responses */
        chat?: string;
        /** embeddings 多半是 /embeddings */
        embeddings?: string;
        /** 图像生成 */
        image?: string;
        audio_speech?: string;
        audio_transcriptions?: string;
    };
    // baseUrl + endpoints[type] 组成完整的 API URL

    models: ILLMConfigV2[];  //所有的模型
}

//替代 IGPTProvider['models']
interface ILLMConfigV2 {
    model: string;  //模型名称
    displayName?: string; //显示名称; 在火山方舟这种场景下比较有用

    type: LLMServiceType | LLMServiceType[]; // 决定使用 provider.endpoints 中的哪个路径; 支持多个

    disabled?: boolean;

    modalities: {
        input: LLMModality[];
        output: LLMModality[];
    };

    capabilities: {
        tools?: boolean;  //是否支持工具调用 默认 true
        streaming?: boolean; //是否支持流式输出 默认 true
        reasoning?: boolean; // 是否支持推理字段 (reasoning_content),
        jsonMode?: boolean;  // 是否支持 json_object
        /** @deprecated use options.compat.thinking.enabled */
        reasoningEffort?: boolean; // 是否支持 reasoning_effort: 'none' | 'low' | 'medium' | 'high'
        // structuredOutputs?: boolean;  // json_schema
    }

    limits: {
        maxContext?: number;      // 最大上下文窗口 (Context Window)
        maxOutput?: number;       // 最大输出 token
        temperatureRange?: [number, number];
        [key: string]: any; //后面再扩展吧
    }

    options: {
        //强制覆盖对话中的选项; 比如指定 think effort 等
        customOverride?: Partial<IChatCompleteOption & Record<string, any>>;
        /** @deprecated use options.compat.unsupported */
        unsupported?: (keyof IChatCompleteOption | string)[];
        /** 结构化兼容性配置，替代散落的 capabilities/unsupported/deleteIfEqual 逻辑 */
        compat?: ILLMOptionCompat;
    };

    /**
     * 选购参考用的标价，只做记录与展示，不参与任何计费计算。
     * 0 与缺省都视作未填：该侧不参与显示，也不进入比价。
     */
    price?: {
        inputPerM?: number;   // 每 1M tokens 的输入价格
        outputPerM?: number;  // 每 1M tokens 的输出价格
        unit?: string;        // 价格单位, "USD" | "CNY"
    }
}

interface IRuntimeLLM {
    // modelToUse?: string; //模型, 发送给 Chat 请求用的名称, 如果为空则使用 model
    model: string;  //模型名称
    url: string;
    apiKey: string;
    bareId: ModelBareId;  // model@Provider 或 model@Provider:type
    type: LLMServiceType;  // 运行时使用的具体服务类型
    protocol?: LLMProviderProtocol;
    config?: ILLMConfigV2;
    provider?: Omit<ILLMProviderV2, 'models'>;
}

/**
 * 聊天会话的快照数据，用于性能优化的历史记录列表显示
 */
interface IChatSessionSnapshot {
    type: 'snapshot'; // 类型标识; 将 History 和 Snapshot 区分开来
    id: string;
    title: string;
    timestamp: number;
    updated?: number;
    tags?: string[];
    preview: string; // 前500字的内容预览
    messageCount: number; // 消息数量
    lastMessageAuthor: string; // 最后一条消息的作者
    lastMessageTime: number; // 最后一条消息的时间
    // systemPrompt?: string;
}

/**
 * 历史记录快照文件的数据结构
 */
interface IHistorySnapshot {
    schema: '1.0'; // snapshot数据结构版本，用于兼容性检查
    lastUpdated: number; // snapshot最后更新时间
    sessions: IChatSessionSnapshot[]; // 会话快照数组
}

interface IChatSessionConfig {
    attachedHistory: number;
    //GPT 常常使用 \( \) 语法，但是 md 习惯使用 $ $ 语法，需要转换
    convertMathSyntax: boolean;
    maxInputLenForAutoTitle: number;
    utilityModelId?: string;
    renderInStreamMode: boolean; // 是否在 stream 模式下渲染 markdown
    toolCallMaxRounds: number; // 工具调用最大轮次
    chatOption: IChatCompleteOption;
    /** 参数显式开关。key 不存在 ≈ toggle=true（兼容旧数据，默认发送）*/
    chatOptionToggles?: Partial<Record<keyof IChatCompleteOption, boolean>>;

    /** @deprecated Retained for stored-config compatibility; masking was removed in schema 3.5. */
    enablePrivacyMask?: boolean;
    /** @deprecated Retained for stored-config compatibility; masking was removed in schema 3.5. */
    privacyFields?: unknown[];
}


// ================================================================
// 以下类型弃用，见 types-v2.ts
// ================================================================

/**
 * 对话 Session 中各个 item 记录
 */
interface IChatSessionMsgItem {
    /**
     * 如果是 message 代表一个对话的记录
     * 如果是 seperator，代表清空上下文记录，开启一个新的会话段落，此时无需关注
    */
    type: 'message' | 'seperator';
    id: string;
    message?: IMessageLoose;  // 如果多版本 versions 存在, 则 message === versions[currentVersion]
    currentVersion?: string; // 当前 version
    versions?: Record<string, {
        content: IMessage['content'];
        reasoning_content?: IAssistantMessage['reasoning_content'];
        author?: IChatSessionMsgItem['author'];
        timestamp?: IChatSessionMsgItem['timestamp'];
        token?: IChatSessionMsgItem['token'];
        time?: ICompletionResult['time'];
    }>; //多版本 message 情况下有用

    /**
     * 文本上下文（保留用于 UI 显示）
     * 实际发送时会转换为 message.content 的一部分
     */
    context?: IProvidedContext[];

    /**
     * 多模态附件（图片、音频、文件等）
     * 存储为 OpenAI 标准的 TMessageContentPart 格式
     * 注意：持久化时需要将 Blob URL 转换为 DataURL
     */
    multiModalAttachments?: TMessageContentPart[];

    // 为了在 MessageItem 当中隐藏 context prompt，在这里记录 prompt 字符串的起止位置
    // 通过 slice 可以 获取 user prompt, 而去掉 context prompt 部分
    userPromptSlice?: [number, number];
    token?: number;
    usage?: ICompletionUsage;
    time?: {
        latency: number; // ms
        throughput?: number; // tokens/s
    };
    author?: string;
    timestamp?: number;
    title?: string;
    loading?: boolean;  // 用于存储消息的输出状态，仅仅在等待过程中需求使用
    hidden?: boolean;   // 用于标识是否在获取上下文时跳过此消息
    pinned?: boolean;   // 用于标识是否固定此消息（即使超出上下文范围也保留）
    // msgChars?: number;  //消息的字数
    attachedItems?: number;  //上下文消息条目数量, 不包括自身
    attachedChars?: number;  //上下文的字数, 不包括自身
    branchFrom?: {
        sessionId: string;
        sessionTitle: string;
        messageId: string;
    };
    branchTo?: {
        sessionId: string;
        sessionTitle: string;
        messageId: string;
    }[];
    /**
     * 工具调用链结果（如果这条消息经过了工具调用）
     */
    toolChainResult?: {
        // 工具调用历史记录
        toolCallHistory: {
            callId: string;
            toolName: string;
            args: any;
            result: {
                status: any;  // ToolExecuteStatus
                data?: any;
                error?: string;
                rejectReason?: string;
            };
            startTime: number;
            endTime: number;
            roundIndex: number;
            resultRejected?: boolean;
            resultRejectReason?: string;
            // 本轮的 token 使用情况（如果有）
            llmUsage?: {
                prompt_tokens: number;
                completion_tokens: number;
                total_tokens: number;
            };
        }[];
        // 执行统计
        stats: {
            totalRounds: number;
            totalCalls: number;
            totalTime: number;
            startTime: number;
            endTime: number;
        };
        // 完成状态
        status: 'completed' | 'aborted' | 'error' | 'timeout';
        error?: string;
    };
}

interface IChatSessionHistory {
    type?: 'history'; // 类型标识; 将 History 和 Snapshot 区分开来; 可选; 默认就为 history
    id: string;
    title: string;
    timestamp: number;
    updated?: number;
    items: IChatSessionMsgItem[];
    sysPrompt?: string;
    tags?: string[];
    customOptions?: Record<string, any>;
}
