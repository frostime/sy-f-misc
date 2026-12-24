export type QuickDraftFinishMode =
    | 'keep'
    | 'discard'
    | 'move'
    | 'reference';

export type QuickDraftAppendState = 'none' | 'unknown' | 'done';

export interface QuickDraftTabData {
    blockId: string;
    zenMode: boolean;
    finishMode: QuickDraftFinishMode;
    dailyNoteTemplate: string;
    initialTitle: string;
    appendState: QuickDraftAppendState;
}

export interface QuickDraftResult {
    ok: boolean;
    blockId?: string;
    error?: string;
}

export interface QuickDraftWindowSize {
    width?: number;
    height?: number;
}

export interface QuickDraftAppendResult {
    blockId: string;
    parentId: string;
    blockDOM?: string;
}

export const DEFAULT_DAILY_NOTE_TEMPLATE = '${content}';

export const FINISH_MODE_OPTIONS: Record<QuickDraftFinishMode, string> = {
    keep: '保留草稿文档',
    discard: '删除草稿文档',
    move: '删除并将内容移动到日记',
    reference: '保留文档并在日记中引用'
};

const FINISH_MODE_DESCRIPTIONS: Record<QuickDraftFinishMode, string> = {
    keep: '仅保留草稿文档在今日日记下，不写入今日日记正文。',
    discard: '先隐藏草稿文档，下次启动时删除，不写入今日日记。',
    move: '将正文追加到今日日记末尾并验证后，隐藏草稿并在下次启动时删除。',
    reference: '在今日日记末尾插入指向本稿的块引用，并保留草稿文档。'
};

export const isQuickDraftFinishMode = (value: unknown): value is QuickDraftFinishMode => {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(FINISH_MODE_OPTIONS, value);
};

export const normalizeFinishMode = (value: unknown): QuickDraftFinishMode => {
    if (value === 'append-keep' || value === 'append-delete') {
        return 'move';
    }
    return isQuickDraftFinishMode(value) ? value : 'keep';
};

export const normalizeDailyNoteTemplate = (value: unknown): string => {
    return typeof value === 'string' ? value : DEFAULT_DAILY_NOTE_TEMPLATE;
};

export const normalizeQuickDraftAppendState = (value: unknown): QuickDraftAppendState => {
    return value === 'unknown' || value === 'done' ? value : 'none';
};

export const normalizeQuickDraftTabData = (raw: any): QuickDraftTabData => {
    return {
        blockId: typeof raw?.blockId === 'string' ? raw.blockId : '',
        zenMode: raw?.zenMode !== false,
        finishMode: normalizeFinishMode(raw?.finishMode),
        dailyNoteTemplate: normalizeDailyNoteTemplate(raw?.dailyNoteTemplate),
        initialTitle: typeof raw?.initialTitle === 'string' ? raw.initialTitle : '',
        appendState: normalizeQuickDraftAppendState(raw?.appendState)
    };
};

export const normalizeQuickDraftBody = (
    body: unknown
): { ok: true; title?: string } | { ok: false; error: string } => {
    if (body === undefined || body === null) {
        return { ok: true };
    }
    if (typeof body !== 'string') {
        return { ok: false, error: 'Quick Draft 标题参数必须是字符串或空值' };
    }
    const title = body.trim();
    return title ? { ok: true, title } : { ok: true };
};

export const pickQuickDraftNotebook = <T extends { id: string }>(
    notebooks: T[],
    configuredBox: string
): T | null => {
    if (!Array.isArray(notebooks) || notebooks.length === 0) {
        return null;
    }
    const matched = configuredBox
        ? notebooks.find(notebook => notebook.id === configuredBox)
        : undefined;
    return matched ?? notebooks[0];
};

export const isMatchingDailyNotePath = (path: unknown, dailyNoteId: string): path is string => {
    return typeof path === 'string'
        && path.startsWith('/')
        && path.endsWith(`/${dailyNoteId}.sy`);
};

export const buildQuickDraftChildPath = (dailyNotePath: string, newDocId: string): string => {
    return `${dailyNotePath.slice(0, -3)}/${newDocId}.sy`;
};

export const buildQuickDraftReference = (blockId: string): string => {
    return `((${blockId} '草稿'))`;
};

export const renderDailyNoteTemplate = (template: string, payload: string): string | null => {
    const source = typeof template === 'string' ? template : '';
    if (!source.includes('${content}')) {
        return null;
    }
    if (typeof payload !== 'string' || payload.trim().length === 0) {
        return null;
    }
    return source.split('${content}').join(payload);
};

export const resolveQuickDraftWindowSize = (
    userSize: QuickDraftWindowSize | undefined,
    defaultSize: { width: number; height: number }
): { width: number; height: number } => {
    const dimension = (value: unknown, fallback: number) => {
        return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
    };
    return {
        width: dimension(userSize?.width, defaultSize.width),
        height: dimension(userSize?.height, defaultSize.height)
    };
};

export const getFinishModeDescription = (
    data: Pick<QuickDraftTabData, 'finishMode' | 'appendState'>
): string => {
    if (data.appendState === 'unknown') {
        return '上次追加结果未确认，请检查今日日记；草稿已保留，不能再次自动追加。';
    }
    if (data.appendState === 'done') {
        return '已追加到今日日记，草稿已保留；可手动关闭或删除草稿。';
    }
    return FINISH_MODE_DESCRIPTIONS[data.finishMode];
};

export const getFinishActionLabel = (
    data: Pick<QuickDraftTabData, 'finishMode' | 'appendState'>
): string => {
    if (data.appendState !== 'none') {
        return '关闭';
    }
    switch (data.finishMode) {
        case 'discard':
            return '丢弃并关闭';
        case 'move':
        case 'reference':
            return '完成并关闭';
        default:
            return '关闭';
    }
};

export const extractQuickDraftAppendResult = (response: any): QuickDraftAppendResult | null => {
    if (!response || response.code !== 0 || !Array.isArray(response.data)) {
        return null;
    }
    for (const transaction of response.data) {
        const operations = transaction?.doOperations;
        if (!Array.isArray(operations)) {
            continue;
        }
        for (const operation of operations) {
            if (operation?.action === 'insert' && typeof operation.id === 'string' && operation.id
                && typeof operation.parentID === 'string' && operation.parentID) {
                return {
                    blockId: operation.id,
                    parentId: operation.parentID,
                    blockDOM: typeof operation.data === 'string' ? operation.data : undefined
                };
            }
        }
    }
    return null;
};

export function findQuickDraftReferenceBlockId(blockDOM: string, targetId: string): string | undefined {
    const template = document.createElement('template');
    template.innerHTML = blockDOM;
    for (const ref of template.content.querySelectorAll('[data-type~="block-ref"][data-id]')) {
        if (ref.getAttribute('data-id') !== targetId) continue;
        const blockId = ref.closest('[data-node-id]')?.getAttribute('data-node-id');
        if (blockId) return blockId;
    }
}
