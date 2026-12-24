/*
 * Copyright (c) 2025 by frostime. All Rights Reserved.
 * @Author       : frostime
 * @Date         : 2025-01-02 10:46:11
 * @FilePath     : /src/func/quick-draft/index.tsx
 * @LastEditTime : 2025-06-13 12:53:35
 * @Description  : 
 */
import { createEffect, For, onCleanup, onMount, Show } from "solid-js";
import { createSignalRef } from "@frostime/solid-signal-ref";
import {
    Dialog,
    getAllTabs,
    getFrontend,
    openTab,
    openWindow,
    Protyle,
    showMessage,
    type Custom,
    type Tab
} from "siyuan";
import {
    app,
    createDailynote,
    formatSiYuanTimestamp,
    lsOpenedNotebooks,
    thisPlugin,
    translateHotkey
} from "@frostime/siyuan-plugin-kits";
import { request } from "@frostime/siyuan-plugin-kits/api";
import { render } from "solid-js/web";
import type FMiscPlugin from "@/index";
import { defaultConstants, userConst } from "../shared-configs";
import { answerDraftWritePermission, requestDraftWritePermission } from "./finish-permission";
import {
    lifecycleChannelName,
    normalizePendingDraftRecords,
    pendingStoragePath,
    postLifecycleMessage,
    shouldAutoFinalizeDraft,
    type LifecycleMessage,
    type LifecycleTriggerReason,
    type PendingDraftRecord
} from "./lifecycle-sync";
import "./quick-draft.scss";
import {
    buildQuickDraftChildPath,
    buildQuickDraftReference,
    DEFAULT_DAILY_NOTE_TEMPLATE as BUILTIN_DAILY_NOTE_TEMPLATE,
    extractQuickDraftAppendResult,
    findQuickDraftReferenceBlockId,
    FINISH_MODE_OPTIONS,
    getFinishActionLabel,
    getFinishModeDescription,
    isMatchingDailyNotePath,
    normalizeDailyNoteTemplate,
    normalizeFinishMode,
    normalizeQuickDraftBody,
    normalizeQuickDraftTabData,
    pickQuickDraftNotebook,
    renderDailyNoteTemplate,
    resolveQuickDraftWindowSize,
    type QuickDraftFinishMode,
    type QuickDraftResult,
    type QuickDraftTabData,
    type QuickDraftAppendState
} from "./logic";

const NEW_CARD_WINDOW_TYPE = "new-card-window";
const COMMAND_KEY = "openQuickDraftWindow";
const MENU_KEY = "QuickDraft";
const PAGEHIDE_GRACE_MS = 1200;
const TAB_DESTROY_SUPPRESS_MS = 10000;
const WATCHDOG_INTERVAL_MS = 15000;
const PING_TIMEOUT_MS = 4000;
const REQUIRED_PING_MISSES = 2;

let DEFAULT_BOX = '';
let DEFAULT_ZEN_MODE = true;
let DEFAULT_FINISH_MODE: QuickDraftFinishMode = 'keep';
let DEFAULT_DAILY_NOTE_TEMPLATE = BUILTIN_DAILY_NOTE_TEMPLATE;
export let enabled = false;
let opening = false;
let transferBlockId: string | null = null;

const tabRegistrations = new WeakMap<FMiscPlugin, (() => void) | undefined>();
const views = new Map<Custom, DraftRuntime>();
let mainCoordinator: DraftLifecycleCoordinator | undefined;

interface DraftLifecycleCoordinator {
    dispose: () => void;
    trackDraft: (record: Omit<PendingDraftRecord, 'state' | 'updatedAt'>) => void;
    updateDraft: (payload: {
        blockId: string;
        finishMode: QuickDraftFinishMode;
        dailyNoteTemplate: string;
        appendState: QuickDraftAppendState;
    }) => void;
    settleDraft: (blockId: string, appendState: QuickDraftAppendState, remove: boolean) => void;
    markHiddenPendingDelete: (blockId: string) => void;
}

interface DraftRuntime {
    plugin: FMiscPlugin;
    model: Custom;
    data: QuickDraftTabData;
    title: string;
    protyle?: Protyle;
    ready: boolean;
    disposed: boolean;
    busy: boolean;
    lifecycleChannel?: BroadcastChannel;
    renderDispose?: () => void;
    setBusy?: (busy: boolean) => void;
    setReady?: (ready: boolean) => void;
    setNotice?: (notice: string) => void;
    setAppendState?: (state: QuickDraftAppendState) => void;
}

interface ProtyleWithFlush extends Protyle {
    flushPendingTransactions?: () => Promise<void> | void;
}

const isDesktopFrontend = () => {
    const frontend = getFrontend();
    return frontend === 'desktop' || frontend === 'desktop-window';
};

const isQuickDraftEnabled = (plugin: FMiscPlugin) =>
    enabled && plugin.getConfig('Enable', `Enable${name}`) === true;

const requireDraftWritePermission = async (plugin: FMiscPlugin) => {
    const permission = getFrontend() === 'desktop'
        ? (isQuickDraftEnabled(plugin) ? 'allowed' : 'disabled')
        : await requestDraftWritePermission(plugin.name);
    if (permission === 'unavailable') {
        throw new Error('无法从主窗口确认 Quick Draft 是否启用，草稿已保留');
    }
    if (permission === 'disabled') {
        console.warn('[quick-draft] write permission denied', {
            frontend: getFrontend(),
            enabled,
            configValue: plugin.getConfig('Enable', `Enable${name}`),
            isActiveRuntime: plugin.isActiveRuntime
        });
        throw new Error('Quick Draft 已禁用，不能写入日记或丢弃草稿');
    }
};

const renameDraft = async (runtime: DraftRuntime) => {
    if (runtime.busy || runtime.disposed) return;
    runtime.busy = true;
    runtime.setBusy?.(true);
    try {
        const next = await promptDraftTitle(runtime.title);
        if (next === null) return;
        const title = next.trim();
        if (!title) {
            showMessage('标题不能为空', 2500, 'error');
            return;
        }
        if (runtime.disposed) return;
        const response = await request('/api/filetree/renameDocByID', {
            id: runtime.data.blockId,
            title
        }, 'response');
        if (!response || response.code !== 0) {
            throw new Error(response?.msg || '未知错误');
        }
        const infoResponse = await request('/api/block/getBlockInfo', {
            id: runtime.data.blockId
        }, 'response');
        const normalizedTitle = infoResponse?.code === 0 && typeof infoResponse.data?.rootTitle === 'string'
            ? infoResponse.data.rootTitle
            : '';
        if (normalizedTitle) {
            runtime.title = normalizedTitle;
            runtime.data.initialTitle = normalizedTitle;
            if (!runtime.disposed) {
                runtime.model.tab?.updateTitle(normalizedTitle);
            }
        } else if (!runtime.disposed) {
            showMessage('标题已修改，但刷新页签标题失败', 4000, 'error');
        }
    } catch (error) {
        if (!runtime.disposed) {
            showMessage(`修改标题失败：${errorMessage(error)}`, 4000, 'error');
        }
    } finally {
        runtime.busy = false;
        if (!runtime.disposed) {
            runtime.setBusy?.(false);
        }
    }
};

const flushEditor = async (editor: Protyle) => {
    const withFlush = editor as ProtyleWithFlush;
    if (typeof withFlush.flushPendingTransactions !== 'function') {
        throw new Error('当前思源版本无法确认编辑器保存状态，请稍后重试');
    }
    await withFlush.flushPendingTransactions();
};

const exportDraftMarkdown = async (blockId: string): Promise<string> => {
    const response = await request('/api/export/exportMdContent', {
        id: blockId,
        addTitle: false,
        yfm: false
    }, 'response');
    if (!response || response.code !== 0) {
        throw new Error(`读取草稿正文失败：${response?.msg || '未知错误'}`);
    }
    const content = response.data?.content;
    const hPath = response.data?.hPath;
    if (typeof hPath !== 'string' || !hPath.trim() || typeof content !== 'string' || !content.trim()) {
        throw new Error('草稿正文为空或无法读取，已保留草稿');
    }
    return content;
};

const resolveDraftNotebook = async (blockId: string): Promise<string> => {
    const response = await request('/api/filetree/getPathByID', { id: blockId }, 'response');
    if (!response || response.code !== 0 || typeof response.data?.notebook !== 'string' || !response.data.notebook) {
        throw new Error(`无法确定草稿所在笔记本：${response?.msg || '未知错误'}`);
    }
    return response.data.notebook;
};

const verifyAppendedBlock = async (blockId: string, parentId: string): Promise<boolean> => {
    const response = await request('/api/block/getBlockInfo', { id: blockId }, 'response');
    return response?.code === 0 && response.data?.rootID === parentId;
};

const isRuntimeOwned = (runtime: DraftRuntime) => {
    if (runtime.disposed) return false;
    const tab = runtime.model.tab;
    if (!tab) return false;
    const parent = tab.parent;
    if (parent && Array.isArray(parent.children)) {
        return parent.children.includes(tab);
    }
    return true;
};

const verifyInsertedReference = async (blockId: string, draftId: string): Promise<boolean> => {
    const response = await request('/api/block/getBlockDOM', { id: blockId }, 'response');
    if (response?.code !== 0 || typeof response.data?.dom !== 'string') {
        return false;
    }
    return findQuickDraftReferenceBlockId(response.data.dom, draftId) === blockId;
};

const isDraftDocEmpty = async (blockId: string): Promise<boolean> => {
    const response = await request('/api/export/exportMdContent', {
        id: blockId,
        addTitle: false,
        yfm: false
    }, 'response');
    if (!response || response.code !== 0) {
        return false;
    }
    const content = response.data?.content;
    return typeof content !== 'string' || !content.trim();
};

const hideDraftDocument = async (blockId: string) => {
    const response = await request('/api/attr/setBlockAttrs', {
        id: blockId,
        attrs: { 'custom-hidden': 'true' }
    }, 'response');
    if (!response || response.code !== 0) {
        throw new Error(`隐藏草稿失败：${response?.msg || '未知错误'}`);
    }
};

const readPendingFile = async (path: string): Promise<PendingDraftRecord[]> => {
    try {
        const response = await fetch('/api/file/getFile', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path })
        });
        if (!response.ok) return [];
        const text = await response.text();
        if (!text.trim()) return [];
        return normalizePendingDraftRecords(JSON.parse(text));
    } catch {
        return [];
    }
};

const writePendingFile = async (path: string, records: PendingDraftRecord[]): Promise<void> => {
    const formData = new FormData();
    formData.append('path', path);
    formData.append('isDir', 'false');
    formData.append('modTime', Math.floor(Date.now() / 1000).toString());
    formData.append(
        'file',
        new Blob([JSON.stringify(records, null, 2)], { type: 'application/json' }),
        'quick-draft-pending.json'
    );
    const response = await fetch('/api/file/putFile', {
        method: 'POST',
        body: formData
    });
    if (!response.ok) {
        throw new Error(`保存待处理草稿清单失败：HTTP ${response.status}`);
    }
};

const isBlockOpenInMainWindow = (plugin: FMiscPlugin, blockId: string): boolean => {
    if (!blockId) return false;
    const tabs = getAllTabs(plugin.name + NEW_CARD_WINDOW_TYPE);
    for (const tab of tabs) {
        const modelBlockId = (tab?.model as Custom | undefined)?.data?.blockId;
        if (modelBlockId === blockId) return true;
        const initRaw = tab?.headElement?.getAttribute?.('data-initdata');
        if (initRaw) {
            try {
                const parsed = JSON.parse(initRaw);
                if (parsed?.data?.blockId === blockId) return true;
            } catch {
                // ignore malformed initdata
            }
        }
    }
    return false;
};

const sendLifecycleFromView = (plugin: FMiscPlugin, message: LifecycleMessage, channel?: BroadcastChannel) => {
    if (getFrontend() === 'desktop') {
        if (!mainCoordinator) return;
        if (message.type === 'update') {
            mainCoordinator.updateDraft(message);
        } else if (message.type === 'settled') {
            mainCoordinator.settleDraft(message.blockId, message.appendState, message.remove);
        } else if (message.type === 'hidden-pending-delete') {
            mainCoordinator.markHiddenPendingDelete(message.blockId);
        }
        return;
    }
    try {
        if (channel) {
            // Reuse the open channel so messages (especially during pagehide) aren't dropped by immediate close().
            channel.postMessage(message);
        } else {
            postLifecycleMessage(plugin.name, message);
        }
    } catch (error) {
        console.warn('[quick-draft] post lifecycle message failed', error);
    }
};

const appendDraftToDailyNote = async (options: {
    blockId: string;
    mode: 'move' | 'reference';
    dailyNoteTemplate: string;
    beforeAppend: () => Promise<boolean>;
    onAppendState: (state: QuickDraftAppendState) => void;
}): Promise<{ ok: true } | { ok: false; aborted?: boolean; message?: string }> => {
    const { blockId, mode, dailyNoteTemplate, beforeAppend, onAppendState } = options;
    const payload = mode === 'reference'
        ? buildQuickDraftReference(blockId)
        : await exportDraftMarkdown(blockId);

    const rendered = renderDailyNoteTemplate(dailyNoteTemplate, payload);
    if (rendered === null) {
        throw new Error('日记插入模板必须包含 ${content} 占位符，且插入内容不能为空');
    }
    const notebook = await resolveDraftNotebook(blockId);
    if (!(await beforeAppend())) {
        return { ok: false, aborted: true };
    }

    onAppendState('unknown');
    const appendResponse = await request('/api/block/appendDailyNoteBlock', {
        notebook,
        dataType: 'markdown',
        data: rendered
    }, 'response');
    if (!appendResponse || appendResponse.code !== 0) {
        onAppendState('none');
        throw new Error(`追加到今日日记失败：${appendResponse?.msg || '未知错误'}`);
    }

    const inserted = extractQuickDraftAppendResult(appendResponse);
    const unconfirmed = '追加结果未确认，请检查今日日记；草稿已保留';
    const referenceUnconfirmed = '引用插入结果未确认，请检查今日日记；草稿已保留';
    if (!inserted) throw new Error(unconfirmed);

    let insertedBlockId = inserted.blockId;
    if (mode === 'reference') {
        // SiYuan returns the first block's ID but includes every inserted block in the operation DOM.
        const referenceBlockId = inserted.blockDOM && findQuickDraftReferenceBlockId(inserted.blockDOM, blockId);
        if (!referenceBlockId) throw new Error(referenceUnconfirmed);
        insertedBlockId = referenceBlockId;
    }
    if (!(await verifyAppendedBlock(insertedBlockId, inserted.parentId))) {
        throw new Error(unconfirmed);
    }
    if (mode === 'reference' && !(await verifyInsertedReference(insertedBlockId, blockId))) {
        throw new Error(referenceUnconfirmed);
    }

    onAppendState('done');
    return { ok: true };
};

const startMainLifecycleCoordinator = (plugin: FMiscPlugin): DraftLifecycleCoordinator => {
    const storagePath = pendingStoragePath(plugin.name);
    const channel = new BroadcastChannel(lifecycleChannelName(plugin.name));
    const records = new Map<string, PendingDraftRecord>();
    const activeSessionIds = new Set<string>();
    const inFlight = new Set<string>();
    const lastTabDestroyAt = new Map<string, number>();
    const pagehideTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const pingMisses = new Map<string, number>();
    const pendingPings = new Map<string, { blockId: string; timer: ReturnType<typeof setTimeout> }>();
    let watchdogTimer: ReturnType<typeof setInterval> | undefined;
    let disposed = false;
    let saveChain: Promise<void> = Promise.resolve();

    const persist = () => {
        const snapshot = Array.from(records.values());
        saveChain = saveChain
            .then(() => writePendingFile(storagePath, snapshot))
            .catch(error => console.warn('[quick-draft] persist pending drafts failed', error));
    };

    const clearPagehideTimer = (blockId: string) => {
        const timer = pagehideTimers.get(blockId);
        if (timer) {
            clearTimeout(timer);
            pagehideTimers.delete(blockId);
        }
    };

    const syncWatchdog = () => {
        if (disposed || activeSessionIds.size === 0) {
            if (watchdogTimer) {
                clearInterval(watchdogTimer);
                watchdogTimer = undefined;
            }
            return;
        }
        if (watchdogTimer) return;
        watchdogTimer = setInterval(() => {
            if (disposed) return;
            for (const blockId of Array.from(activeSessionIds)) {
                const record = records.get(blockId);
                if (!record || record.state !== 'open' || record.appendState !== 'none') {
                    activeSessionIds.delete(blockId);
                    continue;
                }
                if (inFlight.has(blockId) || pagehideTimers.has(blockId)) continue;
                if (isBlockOpenInMainWindow(plugin, blockId)) {
                    pingMisses.delete(blockId);
                    continue;
                }
                const lastDestroy = lastTabDestroyAt.get(blockId);
                if (lastDestroy && Date.now() - lastDestroy < TAB_DESTROY_SUPPRESS_MS) continue;

                const pingId = `${blockId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
                const timer = setTimeout(() => {
                    pendingPings.delete(pingId);
                    if (disposed) return;
                    const misses = (pingMisses.get(blockId) ?? 0) + 1;
                    pingMisses.set(blockId, misses);
                    if (misses >= REQUIRED_PING_MISSES) {
                        void attemptAutoFinalize(blockId, 'ping-timeout');
                    }
                }, PING_TIMEOUT_MS);
                pendingPings.set(pingId, { blockId, timer });
                try {
                    channel.postMessage({ type: 'ping', id: pingId, blockId } satisfies LifecycleMessage);
                } catch {
                    clearTimeout(timer);
                    pendingPings.delete(pingId);
                }
            }
            syncWatchdog();
        }, WATCHDOG_INTERVAL_MS);
    };

    const attemptAutoFinalize = async (blockId: string, reason: LifecycleTriggerReason) => {
        clearPagehideTimer(blockId);
        const record = records.get(blockId);
        const lastDestroy = lastTabDestroyAt.get(blockId);
        const sawTabDestroyRecently = !!lastDestroy && Date.now() - lastDestroy < TAB_DESTROY_SUPPRESS_MS;
        const canRun = shouldAutoFinalizeDraft({
            record,
            isEnabled: isQuickDraftEnabled(plugin),
            isTabInMain: isBlockOpenInMainWindow(plugin, blockId),
            sawTabDestroyRecently,
            inFlight: inFlight.has(blockId),
            reason
        });
        if (!canRun || !record) return;

        inFlight.add(blockId);
        activeSessionIds.delete(blockId);
        pingMisses.delete(blockId);
        syncWatchdog();

        try {
            if (record.finishMode === 'keep') {
                records.delete(blockId);
                persist();
                return;
            }
            if (record.finishMode === 'discard') {
                await hideDraftDocument(blockId);
                if (disposed) return;
                records.set(blockId, {
                    ...record,
                    state: 'hidden-pending-delete',
                    updatedAt: Date.now()
                });
                persist();
                showMessage('草稿已隐藏，将在下次启动时清理', 2500, 'info');
                return;
            }

            if (await isDraftDocEmpty(blockId)) {
                records.delete(blockId);
                persist();
                return;
            }

            const result = await appendDraftToDailyNote({
                blockId,
                mode: record.finishMode,
                dailyNoteTemplate: record.dailyNoteTemplate,
                beforeAppend: async () => !disposed && isQuickDraftEnabled(plugin) && !isBlockOpenInMainWindow(plugin, blockId),
                onAppendState: state => {
                    const current = records.get(blockId);
                    if (!current) return;
                    records.set(blockId, { ...current, appendState: state, updatedAt: Date.now() });
                    persist();
                }
            });
            if (result.ok) {
                if (record.finishMode === 'move') {
                    await hideDraftDocument(blockId);
                    if (disposed) return;
                    records.set(blockId, {
                        ...record,
                        appendState: 'done',
                        state: 'hidden-pending-delete',
                        updatedAt: Date.now()
                    });
                    persist();
                    showMessage('已移动到今日日记（原稿已隐藏，将在下次启动时清理）', 3000, 'info');
                } else {
                    records.delete(blockId);
                    persist();
                    showMessage('已在今日日记添加草稿引用（草稿已保留）', 3000, 'info');
                }
            }
        } catch (error) {
            if (!disposed) {
                const message = errorMessage(error);
                showMessage(`Quick Draft 自动收尾失败，草稿已保留：${message}`, 5000, 'error');
            }
        } finally {
            inFlight.delete(blockId);
        }
    };

    const sweepHiddenDrafts = async () => {
        if (disposed || !isQuickDraftEnabled(plugin)) return;
        let changed = false;
        for (const [blockId, record] of Array.from(records.entries())) {
            if (record.state !== 'hidden-pending-delete') continue;
            if (disposed) return;
            try {
                const info = await request('/api/block/getBlockInfo', { id: blockId }, 'response');
                if (info?.code === -1) {
                    records.delete(blockId);
                    changed = true;
                    continue;
                }
                const removed = await request('/api/filetree/removeDocByID', { id: blockId }, 'response');
                if (removed?.code === 0) {
                    records.delete(blockId);
                    changed = true;
                }
            } catch (error) {
                console.warn('[quick-draft] sweep hidden draft failed', blockId, error);
            }
        }
        if (changed) {
            persist();
        }
    };

    const updateDraft: DraftLifecycleCoordinator['updateDraft'] = ({ blockId, finishMode, dailyNoteTemplate, appendState }) => {
        if (!blockId || disposed) return;
        clearPagehideTimer(blockId);
        pingMisses.delete(blockId);
        const prev = records.get(blockId);
        if (prev?.state === 'hidden-pending-delete') return;
        const next: PendingDraftRecord = {
            blockId,
            finishMode,
            dailyNoteTemplate,
            appendState,
            state: 'open',
            updatedAt: Date.now()
        };
        records.set(blockId, next);
        if (appendState === 'none') {
            activeSessionIds.add(blockId);
        } else {
            activeSessionIds.delete(blockId);
        }
        persist();
        syncWatchdog();
    };

    const settleDraft: DraftLifecycleCoordinator['settleDraft'] = (blockId, appendState, remove) => {
        if (!blockId || disposed) return;
        clearPagehideTimer(blockId);
        pingMisses.delete(blockId);
        activeSessionIds.delete(blockId);
        if (remove) {
            records.delete(blockId);
        } else {
            const prev = records.get(blockId);
            if (prev) {
                records.set(blockId, { ...prev, appendState, updatedAt: Date.now() });
            }
        }
        persist();
        syncWatchdog();
    };

    const markHiddenPendingDelete = (blockId: string) => {
        if (!blockId || disposed) return;
        clearPagehideTimer(blockId);
        pingMisses.delete(blockId);
        activeSessionIds.delete(blockId);
        const prev = records.get(blockId);
        records.set(blockId, {
            blockId,
            finishMode: 'discard',
            dailyNoteTemplate: prev?.dailyNoteTemplate ?? DEFAULT_DAILY_NOTE_TEMPLATE,
            appendState: prev?.appendState ?? 'none',
            state: 'hidden-pending-delete',
            updatedAt: Date.now()
        });
        persist();
        syncWatchdog();
    };

    channel.onmessage = ({ data }: MessageEvent<LifecycleMessage>) => {
        if (disposed || !data || typeof data !== 'object') return;
        if (data.type === 'pong') {
            const entry = pendingPings.get(data.id);
            if (entry) {
                clearTimeout(entry.timer);
                pendingPings.delete(data.id);
            }
            clearPagehideTimer(data.blockId);
            pingMisses.delete(data.blockId);
            return;
        }
        if (data.type === 'update') {
            updateDraft(data);
            return;
        }
        if (data.type === 'settled') {
            settleDraft(data.blockId, data.appendState, data.remove);
            return;
        }
        if (data.type === 'hidden-pending-delete') {
            markHiddenPendingDelete(data.blockId);
            return;
        }
        if (data.type === 'tab_destroy') {
            lastTabDestroyAt.set(data.blockId, Date.now());
            clearPagehideTimer(data.blockId);
            return;
        }
        if (data.type === 'pagehide') {
            if (!records.has(data.blockId)) return;
            clearPagehideTimer(data.blockId);
            const timer = setTimeout(() => {
                pagehideTimers.delete(data.blockId);
                void attemptAutoFinalize(data.blockId, 'pagehide');
            }, PAGEHIDE_GRACE_MS);
            pagehideTimers.set(data.blockId, timer);
        }
    };

    // Load persisted metadata (do not auto-finalize stale 'open' docs from previous app runs).
    void readPendingFile(storagePath).then(loaded => {
        if (disposed) return;
        for (const rec of loaded) {
            if (!records.has(rec.blockId)) {
                records.set(rec.blockId, rec);
            }
        }
        void sweepHiddenDrafts();
    });

    return {
        dispose: () => {
            disposed = true;
            if (watchdogTimer) {
                clearInterval(watchdogTimer);
                watchdogTimer = undefined;
            }
            for (const timer of pagehideTimers.values()) clearTimeout(timer);
            pagehideTimers.clear();
            for (const entry of pendingPings.values()) clearTimeout(entry.timer);
            pendingPings.clear();
            channel.close();
        },
        trackDraft: record => updateDraft(record),
        updateDraft,
        settleDraft,
        markHiddenPendingDelete
    };
};

const finishDraft = async (runtime: DraftRuntime) => {
    if (runtime.busy || runtime.disposed) return;
    if (!runtime.ready || !runtime.protyle) {
        showMessage('编辑器尚未就绪，请稍后再试', 2500, 'info');
        return;
    }

    const data = runtime.data;
    if (data.appendState !== 'none') {
        closeOwnedTab(runtime);
        return;
    }

    const mode = data.finishMode;
    runtime.busy = true;
    runtime.setBusy?.(true);
    runtime.setNotice?.('');
    const editor = runtime.protyle;
    let editorDisabled = false;

    try {
        if (runtime.disposed || !isRuntimeOwned(runtime)) return;

        if (typeof editor.disable === 'function') {
            editor.disable();
            editorDisabled = true;
        }
        if (typeof editor.isUploading === 'function' && editor.isUploading()) {
            throw new Error('仍有文件上传中，请稍后再完成');
        }
        await flushEditor(editor);
        if (runtime.disposed || !isRuntimeOwned(runtime)) return;

        if (mode === 'keep') {
            sendLifecycleFromView(runtime.plugin, {
                type: 'settled',
                blockId: data.blockId,
                appendState: data.appendState,
                remove: true
            }, runtime.lifecycleChannel);
            closeOwnedTab(runtime);
            return;
        }
        if (mode === 'discard') {
            await requireDraftWritePermission(runtime.plugin);
            if (!isRuntimeOwned(runtime)) return;
            // Soft-hide immediately so clicking 完成 without a confirmation dialog stays reversible until next startup.
            await hideDraftDocument(data.blockId);
            sendLifecycleFromView(runtime.plugin, {
                type: 'hidden-pending-delete',
                blockId: data.blockId
            }, runtime.lifecycleChannel);
            showMessage('草稿已隐藏，将在下次启动时清理', 2500, 'info');
            closeOwnedTab(runtime);
            return;
        }

        const result = await appendDraftToDailyNote({
            blockId: data.blockId,
            mode,
            dailyNoteTemplate: data.dailyNoteTemplate,
            beforeAppend: async () => {
                if (!isRuntimeOwned(runtime)) return false;
                await requireDraftWritePermission(runtime.plugin);
                return isRuntimeOwned(runtime);
            },
            onAppendState: state => {
                data.appendState = state;
                runtime.setAppendState?.(state);
                sendLifecycleFromView(runtime.plugin, {
                    type: 'update',
                    blockId: data.blockId,
                    finishMode: data.finishMode,
                    dailyNoteTemplate: data.dailyNoteTemplate,
                    appendState: state
                }, runtime.lifecycleChannel);
            }
        });
        if (!result.ok) return;

        if (mode === 'move') {
            // Append is already verified in today's daily note; soft-hide now and hard-delete on next startup.
            await hideDraftDocument(data.blockId);
            sendLifecycleFromView(runtime.plugin, {
                type: 'hidden-pending-delete',
                blockId: data.blockId
            }, runtime.lifecycleChannel);
            showMessage('已移动到今日日记（原稿已隐藏，将在下次启动时清理）', 3000, 'info');
        } else {
            sendLifecycleFromView(runtime.plugin, {
                type: 'settled',
                blockId: data.blockId,
                appendState: 'done',
                remove: true
            }, runtime.lifecycleChannel);
        }
        if (!runtime.disposed && isRuntimeOwned(runtime)) {
            closeOwnedTab(runtime);
        }
    } catch (error) {
        if (!runtime.disposed) {
            const message = errorMessage(error);
            runtime.setNotice?.(message);
            showMessage(message, 4500, 'error');
        }
    } finally {
        if (editorDisabled && !runtime.disposed && editor && typeof editor.enable === 'function') {
            try {
                editor.enable();
            } catch (error) {
                console.warn('[quick-draft] re-enable editor failed', error);
            }
        }
        runtime.busy = false;
        if (!runtime.disposed) {
            runtime.setBusy?.(false);
        }
    }
};

const closeOwnedTab = (runtime: DraftRuntime) => {
    const tab = runtime.model.tab;
    if (!tab) return;
    if (tab.parent && typeof tab.parent.removeTab === 'function') {
        tab.parent.removeTab(tab.id);
    } else if (typeof (tab as Tab).close === 'function') {
        tab.close();
    }
};

const errorMessage = (error: unknown) => {
    if (error instanceof Error) return error.message;
    return String(error);
};

const promptDraftTitle = (initialTitle: string): Promise<string | null> => {
    return new Promise(resolve => {
        let settled = false;
        const finish = (value: string | null) => {
            if (settled) return;
            settled = true;
            resolve(value);
        };
        const dialog = new Dialog({
            title: '修改文档标题',
            content: `<div style="padding: 16px 24px;">
                <input class="b3-text-field fn__block" type="text" spellcheck="false">
            </div>
            <div class="b3-dialog__action">
                <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button>
                <div class="fn__space"></div>
                <button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button>
            </div>`,
            width: '520px',
            destroyCallback: () => finish(null)
        });
        const input = dialog.element.querySelector('input') as HTMLInputElement | null;
        const buttons = dialog.element.querySelectorAll('.b3-button');
        if (!input) {
            finish(null);
            dialog.destroy();
            return;
        }
        input.value = initialTitle;
        input.addEventListener('keydown', (event: KeyboardEvent) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                event.stopPropagation();
                const value = input.value;
                finish(value);
                dialog.destroy();
            } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                finish(null);
                dialog.destroy();
            }
        });
        buttons[0]?.addEventListener('click', () => {
            finish(null);
            dialog.destroy();
        });
        buttons[1]?.addEventListener('click', () => {
            const value = input.value;
            finish(value);
            dialog.destroy();
        });
        setTimeout(() => {
            if (settled) return;
            input.focus();
            input.select();
        }, 0);
    });
};

const isOwnedTabActive = (runtime: DraftRuntime) => {
    const headElement = runtime.model.tab?.headElement;
    return !headElement || headElement.classList.contains('item--focus');
};

const focusDraftEditor = (runtime: DraftRuntime, editor: Protyle) => {
    if (runtime.disposed || !isOwnedTabActive(runtime)) return;
    try {
        const wysiwyg = editor.protyle?.wysiwyg?.element;
        const firstBlock = wysiwyg?.querySelector?.('[data-node-id]') as HTMLElement | null;
        if (firstBlock && typeof editor.focusBlock === 'function') {
            editor.focusBlock(firstBlock, true);
        } else {
            editor.focus();
        }
    } catch (error) {
        console.warn('[quick-draft] focus editor failed', error);
    }
};

function ProtyleComponent(props: { runtime: DraftRuntime }) {
    const runtime = props.runtime;
    const busy = createSignalRef(runtime.busy);
    const ready = createSignalRef(runtime.ready);
    const focused = createSignalRef(runtime.data.zenMode);
    const finishMode = createSignalRef(runtime.data.finishMode);
    const appendState = createSignalRef(runtime.data.appendState);
    const notice = createSignalRef(
        runtime.data.appendState === 'unknown'
            ? '上次追加结果未确认，请检查今日日记；草稿已保留。'
            : runtime.data.appendState === 'done'
                ? '已追加到今日日记，草稿已保留。'
                : ''
    );
    let editorHost!: HTMLDivElement;

    runtime.setBusy = busy;
    runtime.setReady = ready;
    runtime.setAppendState = appendState;
    runtime.setNotice = notice;

    const tabHeader = runtime.model.tab.headElement;
    createEffect(() => {
        tabHeader.classList.toggle('fmisc-quick-draft-focus-tab', focused());
    });

    const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key.toLowerCase() === 'y' && event.altKey && isOwnedTabActive(runtime)) {
            event.preventDefault();
            if (event.repeat) return;
            const next = !focused();
            runtime.data.zenMode = next;
            focused(next);
            requestAnimationFrame(() => runtime.protyle?.resize());
        }
    };

    const blockBusyTabDrag = (event: DragEvent) => {
        if (!runtime.busy) return;
        // SiYuan snapshots custom tab data at dragstart, before the drop.
        event.preventDefault();
        event.stopImmediatePropagation();
    };
    tabHeader.addEventListener('dragstart', blockBusyTabDrag, true);

    const pingChannel = getFrontend() === 'desktop-window'
        ? new BroadcastChannel(lifecycleChannelName(runtime.plugin.name))
        : undefined;
    runtime.lifecycleChannel = pingChannel;

    const handlePageHide = (event: PageTransitionEvent) => {
        if (getFrontend() !== 'desktop-window' || event.persisted) return;
        sendLifecycleFromView(runtime.plugin, {
            type: 'pagehide',
            blockId: runtime.data.blockId
        }, pingChannel);
    };
    if (pingChannel) {
        pingChannel.onmessage = ({ data }: MessageEvent<LifecycleMessage>) => {
            if (!data || data.type !== 'ping' || data.blockId !== runtime.data.blockId) return;
            pingChannel.postMessage({
                type: 'pong',
                id: data.id,
                blockId: runtime.data.blockId
            } satisfies LifecycleMessage);
        };
    }

    onMount(() => {
        const protyle = new Protyle(app, editorHost, {
            blockId: runtime.data.blockId,
            render: {
                background: false,
                breadcrumb: true,
                breadcrumbDocName: true,
                title: false,
                scroll: true,
                gutter: true
            },
            after: (editor) => {
                if (runtime.disposed) return;
                runtime.protyle = editor;
                runtime.ready = true;
                const editors = runtime.model.editors;
                if (Array.isArray(editors) && !editors.includes(editor)) {
                    editors.push(editor);
                }
                runtime.setReady?.(true);
                focusDraftEditor(runtime, editor);
            }
        });
        runtime.protyle = protyle;
        document.addEventListener('keydown', handleKeyDown);
        window.addEventListener('pagehide', handlePageHide);
        sendLifecycleFromView(runtime.plugin, {
            type: 'update',
            blockId: runtime.data.blockId,
            finishMode: runtime.data.finishMode,
            dailyNoteTemplate: runtime.data.dailyNoteTemplate,
            appendState: runtime.data.appendState
        }, pingChannel);
    });

    onCleanup(() => {
        tabHeader.removeEventListener('dragstart', blockBusyTabDrag, true);
        tabHeader.classList.remove('fmisc-quick-draft-focus-tab');
        document.removeEventListener('keydown', handleKeyDown);
        window.removeEventListener('pagehide', handlePageHide);
        runtime.lifecycleChannel = undefined;
        pingChannel?.close();
        cleanupRuntime(runtime);
    });

    const actionDescription = () => getFinishModeDescription({ finishMode: finishMode(), appendState: appendState() });

    return <div class="fmisc-quick-draft" classList={{ 'fmisc-quick-draft--focused': focused() }}>
        <div class="fmisc-quick-draft__editor" ref={editorHost} />
        <Show when={notice()}>
            <div class="fmisc-quick-draft__notice" role="status">{notice()}</div>
        </Show>
        <div class="fmisc-quick-draft__footer">
            <label class="fmisc-quick-draft__policy" title={actionDescription()}>
                <span aria-hidden="true">本稿</span>
                <strong aria-hidden="true">{FINISH_MODE_OPTIONS[finishMode()]}</strong>
                <svg aria-hidden="true"><use href="#iconDown" /></svg>
                <select
                    aria-label="本稿完成时如何处理"
                    aria-description={actionDescription()}
                    disabled={busy() || appendState() !== 'none'}
                    onChange={event => {
                        const next = normalizeFinishMode(event.currentTarget.value);
                        // The host serializes this data when moving or restoring the tab.
                        runtime.data.finishMode = next;
                        finishMode(next);
                        sendLifecycleFromView(runtime.plugin, {
                            type: 'update',
                            blockId: runtime.data.blockId,
                            finishMode: next,
                            dailyNoteTemplate: runtime.data.dailyNoteTemplate,
                            appendState: runtime.data.appendState
                        }, runtime.lifecycleChannel);
                    }}
                >
                    <For each={Object.entries(FINISH_MODE_OPTIONS)}>
                        {([mode, label]) => <option value={mode} selected={mode === finishMode()}>{label}</option>}
                    </For>
                </select>
            </label>
            <button
                type="button"
                class="fmisc-quick-draft__rename"
                title="修改草稿标题"
                aria-label="修改草稿标题"
                disabled={busy()}
                onClick={() => { void renameDraft(runtime); }}
            >
                <svg aria-hidden="true"><use href="#iconEdit" /></svg>
            </button>
            <button
                type="button"
                class="fmisc-quick-draft__finish"
                disabled={busy() || !ready()}
                onClick={() => { void finishDraft(runtime); }}
            >
                {getFinishActionLabel({ finishMode: finishMode(), appendState: appendState() })}
            </button>
        </div>
    </div>;
}

const mountDraftView = (plugin: FMiscPlugin, model: Custom, data: QuickDraftTabData) => {
    const runtime: DraftRuntime = {
        plugin,
        model,
        data,
        title: model.tab?.title || data.initialTitle || '草稿',
        ready: false,
        disposed: false,
        busy: false
    };
    views.set(model, runtime);
    model.tab?.headElement?.classList.remove('item--unupdate');
    const element = model.element as HTMLElement;
    element.replaceChildren();
    runtime.renderDispose = render(() => <ProtyleComponent runtime={runtime} />, element);
};

const cleanupRuntime = (runtime: DraftRuntime) => {
    if (runtime.disposed) return;
    runtime.disposed = true;
    runtime.ready = false;
    runtime.setReady?.(false);
    const editor = runtime.protyle;
    runtime.protyle = undefined;
    if (editor) {
        const editors = runtime.model.editors;
        if (Array.isArray(editors)) {
            const index = editors.indexOf(editor);
            if (index >= 0) {
                editors.splice(index, 1);
            }
        }
        try {
            editor.destroy();
        } catch (error) {
            console.warn('[quick-draft] destroy protyle failed', error);
        }
    }
};

const disposeDraftView = (model: Custom) => {
    const runtime = views.get(model);
    if (!runtime) return;
    views.delete(model);
    if (getFrontend() === 'desktop-window' && runtime.data.blockId) {
        sendLifecycleFromView(runtime.plugin, {
            type: 'tab_destroy',
            blockId: runtime.data.blockId
        }, runtime.lifecycleChannel);
    }
    const disposer = runtime.renderDispose;
    runtime.renderDispose = undefined;
    try {
        disposer?.();
    } catch (error) {
        console.warn('[quick-draft] dispose view failed', error);
    }
    cleanupRuntime(runtime);
};

export const registerTab = (plugin: FMiscPlugin) => {
    if (!isDesktopFrontend() || tabRegistrations.has(plugin)) return;
    plugin.addTab({
        type: NEW_CARD_WINDOW_TYPE,
        init(custom: Custom) {
            const data = normalizeQuickDraftTabData(custom.data ?? {});
            custom.data = data;
            if (getFrontend() === 'desktop' && data.blockId && data.blockId === transferBlockId) {
                return;
            }
            if (!data.blockId) {
                (custom.element as HTMLElement).textContent = 'Quick Draft 缺少文档 ID';
                return;
            }
            mountDraftView(plugin, custom, data);
        },
        destroy(this: Custom) {
            disposeDraftView(this);
        }
    });
    if (getFrontend() === 'desktop') {
        const stopPermission = answerDraftWritePermission(
            plugin.name,
            () => isQuickDraftEnabled(plugin),
            () => plugin.isActiveRuntime
        );
        const coordinator = startMainLifecycleCoordinator(plugin);
        mainCoordinator = coordinator;
        tabRegistrations.set(plugin, () => {
            stopPermission();
            coordinator.dispose();
            if (mainCoordinator === coordinator) {
                mainCoordinator = undefined;
            }
        });
    } else {
        tabRegistrations.set(plugin, undefined);
    }
};

export const disposeTabs = (plugin: FMiscPlugin) => {
    if (!tabRegistrations.has(plugin)) return;
    tabRegistrations.get(plugin)?.();
    tabRegistrations.delete(plugin);

    // The host also returns lazy restored tabs that haven't created a view yet.
    const tabs = getAllTabs(plugin.name + NEW_CARD_WINDOW_TYPE);
    for (const model of views.keys()) {
        disposeDraftView(model);
    }
    for (const tab of tabs) {
        try {
            if (tab.parent && Array.isArray(tab.parent.children) && tab.parent.children.includes(tab)) {
                tab.parent.removeTab(tab.id);
            }
        } catch (error) {
            console.warn('[quick-draft] close tab during teardown failed', error);
        }
    }
};

const buildNotebookSelectOptions = (): Record<string, string> => {
    const options: Record<string, string> = {
        '': '自动（第一个已打开的笔记本）'
    };
    const notebooks = Array.isArray(window?.siyuan?.notebooks) ? lsOpenedNotebooks() : [];
    for (const notebook of notebooks) {
        options[notebook.id] = notebook.name || notebook.id;
    }
    if (DEFAULT_BOX && !Object.prototype.hasOwnProperty.call(options, DEFAULT_BOX)) {
        options[DEFAULT_BOX] = `${DEFAULT_BOX}（当前未打开）`;
    }
    return options;
};

export const declareModuleConfig: IFuncModule['declareModuleConfig'] = {
    key: 'quick-draft',
    title: 'Quick Draft',
    load: (data: any) => {
        if (!data || typeof data !== 'object') return;
        data.box && (DEFAULT_BOX = data.box);
        data.finishMode !== undefined && (DEFAULT_FINISH_MODE = normalizeFinishMode(data.finishMode));
        data.dailyNoteTemplate !== undefined && (DEFAULT_DAILY_NOTE_TEMPLATE = normalizeDailyNoteTemplate(data.dailyNoteTemplate));
        data.zenMode !== undefined && (DEFAULT_ZEN_MODE = data.zenMode);
    },
    items: [
        {
            key: 'box',
            title: '默认笔记本',
            description: '草稿建在该笔记本的今日日记下；未选择或未打开时用第一个已打开的笔记本。',
            type: 'select',
            get options() {
                return buildNotebookSelectOptions();
            },
            get: () => DEFAULT_BOX,
            set: (value: string) => {
                DEFAULT_BOX = value;
            }
        },
        {
            key: 'finishMode',
            title: '默认完成行为',
            description: '新草稿使用此默认值；打开后可单独调整。关闭独立草稿窗会自动按本稿选择处理。',
            type: 'select',
            options: FINISH_MODE_OPTIONS,
            get: () => DEFAULT_FINISH_MODE,
            set: (value: QuickDraftFinishMode) => {
                DEFAULT_FINISH_MODE = normalizeFinishMode(value);
            }
        },
        {
            key: 'dailyNoteTemplate',
            title: '日记插入模板',
            description: '追加正文或引用时，把 ${content} 替换成正文或草稿引用。',
            type: 'textarea',
            direction: 'row',
            get: () => DEFAULT_DAILY_NOTE_TEMPLATE,
            set: (value: string) => {
                DEFAULT_DAILY_NOTE_TEMPLATE = normalizeDailyNoteTemplate(value);
            }
        },
        {
            key: 'zenMode',
            title: '打开时进入聚焦模式',
            description: '隐藏编辑器顶栏，保留页签和关闭入口。Alt+Y 可临时切换。',
            type: 'checkbox',
            get: () => DEFAULT_ZEN_MODE,
            set: (value: boolean) => {
                DEFAULT_ZEN_MODE = value;
            }
        }
    ]
};

export const openQuickDraft = async (body?: unknown): Promise<QuickDraftResult> => {
    if (!enabled || getFrontend() !== 'desktop') {
        return { ok: false, error: 'Quick Draft 未启用或当前环境不支持' };
    }
    if (opening) {
        return { ok: false, error: 'Quick Draft 正在打开中' };
    }
    const normalized = normalizeQuickDraftBody(body);
    if ('error' in normalized) {
        showMessage(normalized.error, 3000, 'error');
        return { ok: false, error: normalized.error };
    }

    const plugin = thisPlugin() as FMiscPlugin | undefined;
    if (!plugin) {
        const error = '插件实例尚未就绪';
        showMessage(error, 3000, 'error');
        return { ok: false, error };
    }
    if (!isQuickDraftEnabled(plugin)) {
        return { ok: false, error: 'Quick Draft 未启用' };
    }

    const notebooks = lsOpenedNotebooks();
    const notebook = pickQuickDraftNotebook(notebooks, DEFAULT_BOX);
    if (!notebook) {
        const error = '没有已打开的笔记本，无法创建 Quick Draft';
        showMessage(error, 3500, 'error');
        return { ok: false, error };
    }

    const finishMode = DEFAULT_FINISH_MODE;
    const dailyNoteTemplate = DEFAULT_DAILY_NOTE_TEMPLATE;
    const zenMode = DEFAULT_ZEN_MODE;
    const windowSize = resolveQuickDraftWindowSize(userConst?.quickDraftWinSize, defaultConstants.quickDraftWinSize);

    opening = true;
    let createdDocId: string | undefined;
    let createdTab: Tab | undefined;
    try {
        const dailyNoteId = await createDailynote(notebook.id);
        if (!dailyNoteId) {
            throw new Error('创建或读取今日日记失败');
        }

        const pathResponse = await request('/api/filetree/getPathByID', { id: dailyNoteId }, 'response');
        const dailyNotePath = pathResponse?.code === 0 ? pathResponse.data?.path : '';
        if (!isMatchingDailyNotePath(dailyNotePath, dailyNoteId) || pathResponse.data?.notebook !== notebook.id) {
            throw new Error(`无法解析今日日记路径：${pathResponse?.msg || '返回无效'}`);
        }

        const newDocId = window.Lute?.NewNodeID?.();
        if (typeof newDocId !== 'string' || !newDocId) {
            throw new Error('编辑器尚未就绪，无法生成新的文档 ID');
        }
        const docTitle = normalized.title ?? formatSiYuanTimestamp();
        const childPath = buildQuickDraftChildPath(dailyNotePath, newDocId);
        const createResponse = await request('/api/filetree/createDoc', {
            notebook: notebook.id,
            path: childPath,
            title: docTitle,
            md: ''
        }, 'response');
        if (createResponse?.code !== 0 || createResponse.data?.id !== newDocId) {
            throw new Error(createResponse?.msg || '创建草稿文档失败');
        }
        createdDocId = newDocId;

        const tabOption = {
            icon: "iconCardBox",
            title: docTitle,
            data: {
                blockId: newDocId,
                zenMode,
                finishMode,
                dailyNoteTemplate,
                initialTitle: docTitle,
                appendState: 'none'
            },
            id: plugin.name + NEW_CARD_WINDOW_TYPE
        };

        transferBlockId = newDocId;
        try {
            createdTab = await openTab({
                app,
                custom: tabOption,
                removeCurrentTab: false
            });
        } finally {
            transferBlockId = null;
        }
        if (!createdTab) {
            throw new Error('创建草稿页签失败');
        }
        openWindow({
            height: windowSize.height,
            width: windowSize.width,
            tab: createdTab
        });
        mainCoordinator?.trackDraft({
            blockId: newDocId,
            finishMode,
            dailyNoteTemplate,
            appendState: 'none'
        });
        return { ok: true, blockId: newDocId };
    } catch (error) {
        transferBlockId = null;
        if (createdTab?.parent && typeof createdTab.parent.removeTab === 'function') {
            try {
                createdTab.parent.removeTab(createdTab.id);
            } catch (cleanupError) {
                console.warn('[quick-draft] cleanup transfer tab failed', cleanupError);
            }
        }
        const reason = errorMessage(error);
        const message = createdDocId
            ? `草稿已创建并保存在今日日记下，但打开窗口失败：${reason}`
            : `创建 Quick Draft 失败：${reason}`;
        showMessage(message, 4500, 'error');
        return { ok: false, error: reason };
    } finally {
        opening = false;
    }
};

export let name = "QuickNote";

export const load = (plugin: FMiscPlugin) => {
    const frontend = getFrontend();
    if (frontend !== 'desktop' && frontend !== 'desktop-window') return;
    if (enabled) return;
    enabled = true;

    if (frontend !== 'desktop') return;

    plugin.addCommand({
        langKey: COMMAND_KEY,
        langText: "打开新窗口以新建笔记草稿",
        hotkey: translateHotkey("Shift+Alt+G"),
        globalCallback: () => {
            void openQuickDraft();
        }
    });

    plugin.registerMenuTopMenu(MENU_KEY, [
        {
            icon: 'iconEdit',
            label: 'Quick Draft',
            click: () => {
                void openQuickDraft();
            }
        }
    ]);
};

export const unload = (plugin?: FMiscPlugin) => {
    if (!enabled) return;
    enabled = false;
    if (getFrontend() === 'desktop') {
        plugin?.delCommand(COMMAND_KEY);
        plugin?.unRegisterMenuTopMenu(MENU_KEY);
    }
};

export const declareToggleEnabled = {
    title: '💡 QuickDraft',
    description: '快速创建笔记草稿',
    defaultEnabled: false
};
