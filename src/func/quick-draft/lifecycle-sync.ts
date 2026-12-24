import type { QuickDraftAppendState, QuickDraftFinishMode } from './logic.js';

export type PendingDraftState = 'open' | 'hidden-pending-delete';

export interface PendingDraftRecord {
    blockId: string;
    finishMode: QuickDraftFinishMode;
    dailyNoteTemplate: string;
    appendState: QuickDraftAppendState;
    state: PendingDraftState;
    updatedAt: number;
}

export type LifecycleTriggerReason = 'pagehide' | 'ping-timeout';

export type LifecycleMessage =
    | { type: 'ping'; id: string; blockId: string }
    | { type: 'pong'; id: string; blockId: string }
    | {
        type: 'update';
        blockId: string;
        finishMode: QuickDraftFinishMode;
        dailyNoteTemplate: string;
        appendState: QuickDraftAppendState;
    }
    | {
        type: 'settled';
        blockId: string;
        appendState: QuickDraftAppendState;
        remove: boolean;
    }
    | { type: 'pagehide'; blockId: string }
    | { type: 'tab_destroy'; blockId: string };

export const lifecycleChannelName = (pluginName: string) =>
    `${pluginName}/quick-draft/lifecycle`;

export const pendingStoragePath = (pluginName: string) =>
    `/data/storage/${pluginName}/quick-draft-pending.json`;

export const shouldAutoFinalizeDraft = (input: {
    record: PendingDraftRecord | undefined;
    isEnabled: boolean;
    isTabInMain: boolean;
    sawTabDestroyRecently: boolean;
    inFlight: boolean;
    reason: LifecycleTriggerReason;
}): boolean => {
    const { record, isEnabled, isTabInMain, sawTabDestroyRecently, inFlight } = input;
    if (!record || !isEnabled || inFlight) return false;
    if (record.state !== 'open') return false;
    if (record.appendState !== 'none') return false;
    if (isTabInMain) return false;
    if (sawTabDestroyRecently) return false;
    return true;
};

const VALID_MODES = new Set<QuickDraftFinishMode>(['keep', 'discard', 'append-keep', 'reference']);
const VALID_APPEND_STATES = new Set<QuickDraftAppendState>(['none', 'unknown', 'done']);

export const normalizePendingDraftRecords = (raw: unknown): PendingDraftRecord[] => {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const result: PendingDraftRecord[] = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Partial<PendingDraftRecord>;
        if (typeof rec.blockId !== 'string' || !rec.blockId || seen.has(rec.blockId)) continue;
        const finishMode = VALID_MODES.has(rec.finishMode as QuickDraftFinishMode)
            ? (rec.finishMode as QuickDraftFinishMode)
            : 'keep';
        const appendState = VALID_APPEND_STATES.has(rec.appendState as QuickDraftAppendState)
            ? (rec.appendState as QuickDraftAppendState)
            : 'none';
        const state: PendingDraftState = rec.state === 'hidden-pending-delete'
            ? 'hidden-pending-delete'
            : 'open';
        const dailyNoteTemplate = typeof rec.dailyNoteTemplate === 'string'
            ? rec.dailyNoteTemplate
            : '${content}';
        const updatedAt = typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt)
            ? rec.updatedAt
            : 0;
        seen.add(rec.blockId);
        result.push({
            blockId: rec.blockId,
            finishMode,
            dailyNoteTemplate,
            appendState,
            state,
            updatedAt
        });
    }
    return result;
};

export const postLifecycleMessage = (pluginName: string, message: LifecycleMessage): void => {
    const channel = new BroadcastChannel(lifecycleChannelName(pluginName));
    try {
        channel.postMessage(message);
    } finally {
        channel.close();
    }
};
