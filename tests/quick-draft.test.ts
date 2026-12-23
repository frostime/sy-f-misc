import assert from 'node:assert/strict';
import test from 'node:test';

import {
    buildQuickDraftChildPath,
    buildQuickDraftReference,
    DEFAULT_DAILY_NOTE_TEMPLATE,
    extractQuickDraftAppendResult,
    getFinishActionLabel,
    getFinishModeDescription,
    isMatchingDailyNotePath,
    normalizeFinishMode,
    normalizeQuickDraftBody,
    normalizeQuickDraftTabData,
    pickQuickDraftNotebook,
    renderDailyNoteTemplate,
    resolveQuickDraftWindowSize
} from '../src/func/quick-draft/logic.js';

test('Quick Draft body accepts strings and empty values, rejects objects', () => {
    assert.deepEqual(normalizeQuickDraftBody(undefined), { ok: true });
    assert.deepEqual(normalizeQuickDraftBody(null), { ok: true });
    assert.deepEqual(normalizeQuickDraftBody(''), { ok: true });
    assert.deepEqual(normalizeQuickDraftBody('  '), { ok: true });
    assert.deepEqual(normalizeQuickDraftBody('  草稿标题  '), { ok: true, title: '草稿标题' });
    assert.equal(normalizeQuickDraftBody({ title: 'x' }).ok, false);
    assert.equal(normalizeQuickDraftBody(123).ok, false);
});

test('Quick Draft notebook selection validates membership and falls back to first open notebook', () => {
    const notebooks = [{ id: 'box-a' }, { id: 'box-b' }];
    assert.equal(pickQuickDraftNotebook(notebooks, 'box-b')?.id, 'box-b');
    assert.equal(pickQuickDraftNotebook(notebooks, 'closed-box')?.id, 'box-a');
    assert.equal(pickQuickDraftNotebook(notebooks, '')?.id, 'box-a');
    assert.equal(pickQuickDraftNotebook([], 'box-a'), null);
});

test('Quick Draft legacy autoDelete is ignored and defaults to keep', () => {
    const data = normalizeQuickDraftTabData({
        blockId: '20260101000000-abcdefg',
        autoDelete: true,
        zenMode: false
    });
    assert.equal(data.finishMode, 'keep');
    assert.equal(data.dailyNoteTemplate, DEFAULT_DAILY_NOTE_TEMPLATE);
    assert.equal(data.initialTitle, '');
    assert.equal(data.zenMode, false);
    assert.equal(data.appendState, 'none');

    assert.equal(normalizeFinishMode('append-keep'), 'append-keep');
    assert.equal(normalizeFinishMode('append-delete'), 'keep');
    assert.equal(normalizeFinishMode('unknown'), 'keep');
});

test('Quick Draft daily note path validation and child path construction', () => {
    const dailyId = '20260101000000-abcdefg';
    assert.equal(isMatchingDailyNotePath(`/${dailyId}.sy`, dailyId), true);
    assert.equal(isMatchingDailyNotePath(`/parent/${dailyId}.sy`, dailyId), true);
    assert.equal(isMatchingDailyNotePath(`/parent/${dailyId}.sy.bak`, dailyId), false);
    assert.equal(isMatchingDailyNotePath(`${dailyId}.sy`, dailyId), false);
    assert.equal(isMatchingDailyNotePath('', dailyId), false);

    assert.equal(
        buildQuickDraftChildPath(`/parent/${dailyId}.sy`, '20260101000000-zzzzzzz'),
        `/parent/${dailyId}/20260101000000-zzzzzzz.sy`
    );
    assert.equal(
        buildQuickDraftChildPath(`/${dailyId}.sy`, '20260101000000-zzzzzzz'),
        `/${dailyId}/20260101000000-zzzzzzz.sy`
    );
});

test('Quick Draft template replacement only replaces literal content token', () => {
    assert.equal(renderDailyNoteTemplate('${content}', '正文'), '正文');
    assert.equal(renderDailyNoteTemplate('### 随手记\n\n${content}\n尾巴', '正文'), '### 随手记\n\n正文\n尾巴');
    assert.equal(renderDailyNoteTemplate('A${content}B${content}C', 'x'), 'AxBxC');
    assert.equal(renderDailyNoteTemplate('{{content}}', '正文'), null);
    assert.equal(renderDailyNoteTemplate('${content}', '   '), null);
    assert.equal(renderDailyNoteTemplate('${content}', ''), null);
    assert.equal(renderDailyNoteTemplate('前 ${date} ${content}', '正文'), '前 ${date} 正文');
    assert.equal(renderDailyNoteTemplate('${{content}}', '正文'), null);
});

test('Quick Draft reference uses a fixed safe anchor and keeps document id', () => {
    assert.equal(
        buildQuickDraftReference('20260101000000-abcdefg'),
        "((20260101000000-abcdefg '草稿'))"
    );
});

test('Quick Draft window dimensions fall back independently', () => {
    const defaults = { width: 1000, height: 600 };
    assert.deepEqual(resolveQuickDraftWindowSize({ width: 800, height: 700 }, defaults), { width: 800, height: 700 });
    assert.deepEqual(resolveQuickDraftWindowSize({ width: 800 }, defaults), { width: 800, height: 600 });
    assert.deepEqual(resolveQuickDraftWindowSize({ height: 700 }, defaults), { width: 1000, height: 700 });
    assert.deepEqual(resolveQuickDraftWindowSize({ width: 0, height: Number.NaN }, defaults), defaults);
    assert.deepEqual(resolveQuickDraftWindowSize(undefined, defaults), defaults);
});

test('Quick Draft append response extracts inserted block and parent from transactions', () => {
    assert.deepEqual(extractQuickDraftAppendResult({
        code: 0,
        data: [{
            doOperations: [
                { action: 'insert', id: 'block-1', parentID: 'daily-1' }
            ]
        }]
    }), { blockId: 'block-1', parentId: 'daily-1' });

    assert.equal(extractQuickDraftAppendResult({ code: -1, data: [] }), null);
    assert.equal(extractQuickDraftAppendResult({ code: 0, data: [] }), null);
    assert.equal(extractQuickDraftAppendResult({ code: 0, data: [{ doOperations: [{ id: '' }] }] }), null);
    assert.deepEqual(extractQuickDraftAppendResult({
        code: 0,
        data: [{ doOperations: [{ id: 'block-1' }] }]
    }), { blockId: 'block-1', parentId: '' });
});

test('Quick Draft finish descriptions reflect append lock state', () => {
    assert.equal(getFinishActionLabel({ finishMode: 'keep', appendState: 'none' }), '关闭');
    assert.equal(getFinishActionLabel({ finishMode: 'discard', appendState: 'none' }), '丢弃并关闭');
    assert.equal(getFinishActionLabel({ finishMode: 'append-keep', appendState: 'none' }), '完成并关闭');
    assert.equal(getFinishActionLabel({ finishMode: 'reference', appendState: 'none' }), '完成并关闭');
    assert.equal(getFinishActionLabel({ finishMode: 'append-keep', appendState: 'unknown' }), '关闭');
    assert.equal(getFinishActionLabel({ finishMode: 'append-keep', appendState: 'done' }), '关闭');
    assert.match(
        getFinishModeDescription({ finishMode: 'append-keep', appendState: 'unknown' }),
        /未确认/
    );
    assert.match(
        getFinishModeDescription({ finishMode: 'append-keep', appendState: 'done' }),
        /草稿已保留/
    );
});
