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
    confirm,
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

let DEFAULT_BOX = '';
let DEFAULT_ZEN_MODE = true;
let DEFAULT_FINISH_MODE: QuickDraftFinishMode = 'keep';
let DEFAULT_DAILY_NOTE_TEMPLATE = BUILTIN_DAILY_NOTE_TEMPLATE;
export let enabled = false;
let opening = false;
let transferBlockId: string | null = null;

const tabRegistrations = new WeakMap<FMiscPlugin, (() => void) | undefined>();
const views = new Map<Custom, DraftRuntime>();

interface DraftRuntime {
    plugin: FMiscPlugin;
    model: Custom;
    data: QuickDraftTabData;
    title: string;
    protyle?: Protyle;
    ready: boolean;
    disposed: boolean;
    busy: boolean;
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

const confirmAction = (title: string, message: string): Promise<boolean> => {
    return new Promise(resolve => {
        let settled = false;
        const done = (value: boolean) => {
            if (settled) return;
            settled = true;
            resolve(value);
        };
        confirm(title, message, () => done(true), () => done(false));
    });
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

const removeDraftDocument = async (blockId: string) => {
    const response = await request('/api/filetree/removeDocByID', { id: blockId }, 'response');
    if (!response || response.code !== 0) {
        throw new Error(`删除草稿失败：${response?.msg || '未知错误'}`);
    }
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
        if (mode !== 'keep') {
            const confirmation = mode === 'discard'
                ? {
                    title: '丢弃草稿',
                    message: '将删除当前草稿文档且不写入今日日记。确定继续？'
                }
                : mode === 'append-keep'
                    ? {
                        title: '追加到今日日记',
                        message: '将草稿正文作为 Markdown 追加到今日日记末尾并保留草稿。追加仅复制 Markdown 内容，不保留思源原生块 ID、数据库等元数据。确定继续？'
                    }
                    : {
                        title: '添加今日日记引用',
                        message: '将在今日日记末尾添加指向当前草稿文档的块引用并保留草稿。确定继续？'
                    };
            const confirmed = await confirmAction(confirmation.title, confirmation.message);
            if (!confirmed) return;
        }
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
            closeOwnedTab(runtime);
            return;
        }
        if (mode === 'discard') {
            await requireDraftWritePermission(runtime.plugin);
            if (!isRuntimeOwned(runtime)) return;
            await removeDraftDocument(data.blockId);
            closeOwnedTab(runtime);
            return;
        }

        let payload: string;
        if (mode === 'reference') {
            payload = buildQuickDraftReference(data.blockId);
        } else {
            payload = await exportDraftMarkdown(data.blockId);
        }

        const rendered = renderDailyNoteTemplate(data.dailyNoteTemplate, payload);
        if (rendered === null) {
            throw new Error('日记插入模板必须包含 ${content} 占位符，且插入内容不能为空');
        }
        const notebook = await resolveDraftNotebook(data.blockId);
        if (!isRuntimeOwned(runtime)) return;
        await requireDraftWritePermission(runtime.plugin);
        if (!isRuntimeOwned(runtime)) return;

        data.appendState = 'unknown';
        runtime.setAppendState?.('unknown');
        const appendResponse = await request('/api/block/appendDailyNoteBlock', {
            notebook,
            dataType: 'markdown',
            data: rendered
        }, 'response');
        if (!appendResponse || appendResponse.code !== 0) {
            data.appendState = 'none';
            runtime.setAppendState?.('none');
            throw new Error(`追加到今日日记失败：${appendResponse?.msg || '未知错误'}`);
        }

        const inserted = extractQuickDraftAppendResult(appendResponse);
        const unconfirmed = '追加结果未确认，请检查今日日记；草稿已保留';
        const referenceUnconfirmed = '引用插入结果未确认，请检查今日日记；草稿已保留';
        if (!inserted) throw new Error(unconfirmed);

        let insertedBlockId = inserted.blockId;
        if (mode === 'reference') {
            // SiYuan returns the first block's ID but includes every inserted block in the operation DOM.
            const referenceBlockId = inserted.blockDOM && findQuickDraftReferenceBlockId(inserted.blockDOM, data.blockId);
            if (!referenceBlockId) throw new Error(referenceUnconfirmed);
            insertedBlockId = referenceBlockId;
        }
        if (!(await verifyAppendedBlock(insertedBlockId, inserted.parentId))) {
            throw new Error(unconfirmed);
        }
        if (mode === 'reference' && !(await verifyInsertedReference(insertedBlockId, data.blockId))) {
            throw new Error(referenceUnconfirmed);
        }

        data.appendState = 'done';
        runtime.setAppendState?.('done');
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
    });

    onCleanup(() => {
        tabHeader.removeEventListener('dragstart', blockBusyTabDrag, true);
        tabHeader.classList.remove('fmisc-quick-draft-focus-tab');
        document.removeEventListener('keydown', handleKeyDown);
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
    tabRegistrations.set(plugin, getFrontend() === 'desktop'
        ? answerDraftWritePermission(plugin.name, () => isQuickDraftEnabled(plugin))
        : undefined);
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
            description: '草稿建在该笔记本的今日日记下；未填或未打开时用第一个已打开的笔记本。',
            type: 'textinput',
            get: () => DEFAULT_BOX,
            set: (value: string) => {
                DEFAULT_BOX = value;
            }
        },
        {
            key: 'finishMode',
            title: '默认完成行为',
            description: '新草稿使用此默认值；打开后可单独调整。直接关窗只保留草稿。',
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
