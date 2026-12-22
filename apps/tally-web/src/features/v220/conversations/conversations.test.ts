import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync, rmSync} from 'node:fs';
import {join, dirname, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {history, fieldLabel, fieldOptions, actionLabel, DAG_ACTION_OPTIONS, insertHintText, hintsFor, sessionProjects, sessionVersions, sessionTitle, syncDraftContext} from './index.ts';
import type {Thread} from './index.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const toolchain = (() => {
  const require = createRequire(import.meta.url);
  for (const pkg of ['esbuild', 'react', 'react-dom/server']) {
    try { require.resolve(pkg); } catch { return false; }
  }
  return true;
})();
const skip = toolchain ? false : 'needs esbuild+react toolchain';

async function render(exportName: string, props: Record<string, unknown>): Promise<string> {
  const {buildSync} = await import('esbuild') as {
    buildSync: (options: {
      entryPoints: string[]; outfile: string; bundle: boolean; format: 'esm';
      platform: 'node'; jsx: 'automatic'; external: string[]; logLevel: 'silent';
    }) => unknown;
  };
  const react = await import('react') as {createElement: (type: unknown, props: unknown) => unknown};
  const {renderToStaticMarkup} = await import('react-dom/server') as {renderToStaticMarkup: (element: unknown) => string};
  const dir = join(root, 'node_modules', '.cache', 'ui-fix-conversations');
  const outfile = join(dir, 'view-'+Math.random().toString(36).slice(2)+'.mjs');
  mkdirSync(dir, {recursive: true});
  process.on('exit', () => { try { rmSync(dir, {recursive: true, force: true}); } catch { /* best effort */ } });
  buildSync({
    entryPoints: [join(dirname(fileURLToPath(import.meta.url)), 'ConversationPage.tsx')],
    outfile, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'], logLevel: 'silent'
  });
  const mod = await import(pathToFileURL(outfile).href) as Record<string, unknown>;
  return renderToStaticMarkup(react.createElement(mod[exportName], props));
}

const thread = (over: Partial<Thread> = {}): Thread => ({
  id: 'session-1', subject: 'alice', projectId: 'p1', versionId: 'v1', phase: 'testing',
  taskId: 'D2', updated: 1000, last: 2, checkpoint: 1, revision: 2, targetRevision: 2, ...over
});

test('known conversation fields get bilingual labels while unknown fields fall back', () => {
  assert.equal(fieldLabel({name: 'goal', label: 'goal'}, 'zh'), '目标');
  assert.equal(fieldLabel({name: 'goal', label: 'goal'}, 'en'), 'Goal');
  assert.equal(fieldLabel({name: 'format', label: 'format'}, 'zh'), '格式');
  assert.equal(fieldLabel({name: 'reason', label: 'reason'}, 'en'), 'Reason');
  assert.equal(fieldLabel({name: 'notes', label: 'notes'}, 'zh'), '备注');
  assert.equal(fieldLabel({name: 'custom', label: 'Custom label'}, 'en'), 'Custom label');
  assert.equal(fieldLabel({name: 'custom'}, 'zh'), 'custom');
});

test('hint chips are context-derived and only edit text', () => {
  assert.equal(insertHintText('', '重构'), '重构');
  assert.equal(insertHintText('keep', '优化'), 'keep 优化');
  assert.equal(insertHintText('keep ', '优化'), 'keep 优化');
  assert.deepEqual(hintsFor({taskId: 'D2', phase: 'testing'}, 'zh'), ['重构', '优化', '重新实现']);
  assert.deepEqual(hintsFor({taskId: 'D2', phase: 'testing'}, 'en'), ['Refactor', 'Optimize', 'Reimplement']);
  assert.deepEqual(hintsFor({taskId: '', phase: 'testing'}, 'zh'), ['完整验证', '串行验证', '验收已测制品']);
  assert.deepEqual(hintsFor({taskId: '', phase: 'unknown'}, 'en'), []);
  assert.deepEqual(hintsFor({taskId: '', phase: 'testing', hints: ['Host hint']}, 'en'), ['Host hint']);
});

test('session history supports task id/text and linked project and version lists', () => {
  const rows = [
    thread({id: 'session-1', taskId: 'D2', taskName: 'Refactor build', projectName: 'Orders', canonicalVersion: '2.2.0', updated: 20}),
    thread({id: 'other', projectId: 'p2', versionId: 'v2', taskId: 'Q3', taskName: 'Audit ledger', projectName: 'Billing',
      canonicalVersion: '9.9', updated: 10}),
    thread({id: 'hidden', subject: 'bob', taskId: 'D2', taskName: 'Refactor build', updated: 30})
  ];
  assert.equal(history(rows, 'alice', {taskId: 'd2'}).length, 1);
  assert.equal(history(rows, 'alice', {taskId: 'session'}).length, 1);
  assert.equal(history(rows, 'alice', {taskId: 'D3'}).length, 0);
  assert.equal(history(rows, 'alice', {taskId: 'refactor build'}).length, 1);
  assert.equal(history(rows, 'alice', {taskId: 'orders'}).length, 1);
  assert.equal(history(rows, 'alice', {taskId: '9.9'}).length, 1);
  assert.equal(history(rows, 'alice', {taskId: 'audit'}).length, 1);
  assert.equal(history(rows, 'bob', {taskId: 'refactor'}).length, 1);
  assert.deepEqual(sessionProjects(rows, 'alice'), ['p1', 'p2']);
  assert.deepEqual(sessionVersions(rows, 'alice', 'p1'), ['v1']);
  assert.deepEqual(sessionVersions(rows, 'alice'), ['v1', 'v2']);
  assert.equal(sessionTitle(rows[0]!), 'Orders / 2.2.0 / testing / D2 · Refactor build');
  assert.equal(sessionTitle(thread({taskId: '', projectName: '', canonicalVersion: ''})), 'p1 / v1 / testing / DAG');
});

test('rendered sessions show linked selects, task text filter, dates, reset and count', {skip}, async () => {
  const rows = [
    thread({id: 'session-1', taskId: 'D2', updated: 20}),
    thread({id: 'other', projectId: 'p2', versionId: 'v2', taskId: 'Q3', updated: 10})
  ];
  const html = await render('HistorySearch', {rows, subject: 'alice', open: () => {}, lang: 'zh'});
  assert.match(html, /type="datetime-local"/);
  assert.match(html, /重置/);
  assert.match(html, /2 \/ 2 条会话/);
  assert.match(html, /disabled=""/, 'version select waits for a project');
  assert.match(html, /项目、版本或任务名\/ID/);
  assert.match(html, /<option value="p1">p1<\/option>/);
  assert.equal(html.includes('Q3'), true);
});

test('rendered sessions and chat headers display real names with id fallback', {skip}, async () => {
  const rows = [
    thread({id: 'session-1', taskId: 'D2', taskName: 'Refactor build', projectName: 'Orders',
      canonicalVersion: '2.2.0', phase: 'implementation', updated: 20}),
    thread({id: 'other', projectId: 'p2', versionId: 'v2', taskId: 'Q3', projectName: 'Billing', updated: 10})
  ];
  const sessions = await render('HistorySearch', {rows, subject: 'alice', open: () => {}, lang: 'en'});
  assert.match(sessions, /<option value="p1">Orders<\/option>/);
  assert.match(sessions, /<option value="v1">2\.2\.0<\/option>/);
  assert.match(sessions, /Orders \/ 2\.2\.0 \/ implementation \/ D2 · Refactor build/);
  assert.match(sessions, /Billing \/ v2 \/ testing \/ Q3/);
  const view = {
    ...thread({id: 'session-1', taskId: 'D2', taskName: 'Refactor build', projectName: 'Orders',
      canonicalVersion: '2.2.0', phase: 'implementation', last: 0, checkpoint: 0}),
    messages: [], fields: [], rounds: []
  };
  const chat = await render('ConversationPage', {
    initial: view, lang: 'zh', ports: {append: async () => view, finish: async () => view}
  });
  assert.match(chat, /<h2>Orders \/ 2\.2\.0 \/ implementation \/ D2 · Refactor build<\/h2>/);
});

test('sessions show optional Host rounds:number without inventing it', {skip}, async () => {
  const rows = [
    {...thread({id: 'session-1', taskId: 'D2'}), rounds: 3},
    thread({id: 'session-2', taskId: 'D3'})
  ];
  const html = await render('HistorySearch', {rows, subject: 'alice', open: () => {}, lang: 'en'});
  assert.match(html, /3 rounds/);
  assert.match(html, /2 \/ 2 sessions/);
  assert.match(html, /Reset/);
});

test('conversation renders hint chips, field labels and inline checkpoints', {skip}, async () => {
  const view = {
    ...thread({id: 'session-1', phase: 'implementation', taskId: 'D2', last: 2, checkpoint: 1}),
    messages: [{seq: 1, text: 'first line'}, {seq: 2, text: 'second line'}],
    fields: [
      {name: 'goal', label: 'goal'}, {name: 'format', label: 'format'},
      {name: 'reason', label: 'reason'}, {name: 'notes', label: 'notes'}
    ],
    rounds: [{requestId: 'r1', fromExclusive: 0, toInclusive: 1, text: 'round summary'}]
  };
  const html = await render('ConversationPage', {
    initial: view, lang: 'zh', ports: {append: async () => view, finish: async () => view}
  });
  assert.match(html, /重构/);
  assert.match(html, /优化/);
  assert.match(html, /重新实现/);
  assert.match(html, />目标</);
  assert.match(html, />格式</);
  assert.match(html, />原因</);
  assert.match(html, />备注</);
  assert.match(html, /完成检查点/);
  assert.match(html, /first line/);
  assert.match(html, /round summary/);
});

test('planning conversations derive phase hints and English field labels', {skip}, async () => {
  const view = {
    ...thread({id: 'dag-session', phase: 'testing', taskId: '', last: 0, checkpoint: 0}),
    messages: [], fields: [{name: 'goal', label: 'goal'}, {name: 'notes', label: 'notes'}],
    rounds: []
  };
  const html = await render('ConversationPage', {
    initial: view, lang: 'en', ports: {append: async () => view, finish: async () => view}
  });
  assert.match(html, /Full verification/);
  assert.match(html, /Acceptance of tested artifact/);
  assert.match(html, />Goal</);
  assert.match(html, />Notes</);
});

test('context sync preserves matching draft values, prunes removed fields and keeps the text draft', () => {
  const draft = {
    text: 'keep this text',
    form: {goal: 'mine', notes: 'old note', removed: 'gone'},
    context: {targetRevision: 1, fields: ['goal', 'format', 'notes']}
  };
  const view = {targetRevision: 2, fields: [{name: 'goal'}, {name: 'format'}]};
  const first = syncDraftContext(draft, view);
  assert.deepEqual(first.pruned, ['notes', 'removed']);
  assert.deepEqual(first.draft.form, {goal: 'mine'});
  assert.equal(first.draft.text, 'keep this text');
  assert.equal(first.updated, true);
  assert.deepEqual(first.draft.context, {targetRevision: 2, fields: ['goal', 'format']});
  const same = syncDraftContext(first.draft, view);
  assert.equal(same.updated, false);
  assert.deepEqual(same.pruned, []);
  const schemaOnly = syncDraftContext({...first.draft, form: {goal: 'mine', format: 'csv'},
    context: {targetRevision: 2, fields: ['goal', 'format']}}, {targetRevision: 2, fields: [{name: 'goal'}]});
  assert.equal(schemaOnly.updated, true);
  assert.deepEqual(schemaOnly.pruned, ['format']);
  assert.deepEqual(schemaOnly.draft.form, {goal: 'mine'});
  assert.equal(schemaOnly.draft.text, 'keep this text');
  const legacy = syncDraftContext({text: 'legacy text', form: {keep: '1', drop: '2'}}, {targetRevision: 4, fields: [{name: 'keep'}]});
  assert.equal(legacy.updated, true);
  assert.deepEqual(legacy.draft.form, {keep: '1'});
  assert.equal(legacy.draft.text, 'legacy text');
});

test('reopened thread with changed context shows a bilingual notice and synchronized fields without clearing text', {skip}, async () => {
  const view = {
    ...thread({id: 'session-1', taskId: 'D2', targetRevision: 2, last: 2, checkpoint: 1}),
    messages: [], fields: [{name: 'goal', label: 'goal'}, {name: 'format', label: 'format'}], rounds: []
  };
  const drafts = () => new Map([['["alice","session-1"]', {
    text: 'unsubmitted text', form: {goal: 'my goal', notes: 'stale'},
    context: {targetRevision: 1, fields: ['goal', 'format', 'notes']}
  }]]);
  const zh = await render('ConversationPage', {
    initial: view, drafts: drafts(), lang: 'zh', ports: {append: async () => view, finish: async () => view}
  });
  assert.match(zh, /上下文已更新，表单已同步，未提交的修改已保留。/);
  assert.match(zh, />目标</);
  assert.match(zh, />格式</);
  assert.equal(zh.includes('>备注<'), false);
  assert.match(zh, /unsubmitted text/);
  assert.match(zh, /value="my goal"/);
  const en = await render('ConversationPage', {
    initial: view, drafts: drafts(), lang: 'en', ports: {append: async () => view, finish: async () => view}
  });
  assert.match(en, /Context updated; the form was synchronized and your unsubmitted changes were kept./);
  assert.match(en, />Goal</);
  assert.equal(en.includes('>Notes<'), false);
  assert.match(en, /unsubmitted text/);
  assert.match(en, /value="my goal"/);
});

test('structured DAG form renders labelled fields and readable action options from Host fields', {skip}, async () => {
  const view = {
    ...thread({id: 'dag-session', phase: 'testing', taskId: '', last: 0, checkpoint: 0}),
    messages: [], rounds: [],
    fields: [
      {name: 'action', label: 'action', options: ['reviseGoal', 'setDependencies', 'splitTask', 'remove']},
      {name: 'target', label: 'target'}, {name: 'dependencies', label: 'dependencies'},
      {name: 'goal', label: 'goal'}, {name: 'name', label: 'name'},
      {name: 'check', label: 'check'}, {name: 'agent', label: 'agent'}, {name: 'code', label: 'code'}
    ]
  };
  const html = await render('ConversationPage', {
    initial: view, lang: 'zh', ports: {append: async () => view, finish: async () => view}
  });
  assert.match(html, /<label>动作<select[^>]*name="action"/);
  assert.match(html, /<option value="reviseGoal"[^>]*>调整目标<\/option>/);
  assert.match(html, /<option value="setDependencies"[^>]*>调整前置<\/option>/);
  assert.match(html, /<option value="splitTask"[^>]*>拆分子任务<\/option>/);
  assert.match(html, /<option value="remove"[^>]*>删除任务<\/option>/);
  for (const label of ['目标任务', '前置任务', '目标', '名称', '完成标准', '执行者', '代码'])
    assert.match(html, new RegExp('<label>' + label + '<input'), label);
  const actionOnly = await render('ConversationPage', {
    initial: {...view, fields: [{name: 'action', label: 'action'}]}, lang: 'en',
    ports: {append: async () => view, finish: async () => view}
  });
  assert.match(actionOnly, /<option value="reviseGoal"[^>]*>Revise goal<\/option>/);
  assert.deepEqual(fieldOptions({name: 'action'}), [...DAG_ACTION_OPTIONS]);
  assert.equal(actionLabel('reviseGoal', 'en'), 'Revise goal');
});
