import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync, rmSync} from 'node:fs';
import {join, dirname, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {pendingHumanActions, recentSessions} from './index.ts';
import type {Thread} from '../conversations/index.ts';
import type {Row as TaskRow} from '../workbench/index.ts';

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
  const dir = join(root, 'node_modules', '.cache', 'ui-fix-account');
  const outfile = join(dir, 'view-'+Math.random().toString(36).slice(2)+'.mjs');
  mkdirSync(dir, {recursive: true});
  process.on('exit', () => { try { rmSync(dir, {recursive: true, force: true}); } catch { /* best effort */ } });
  buildSync({
    entryPoints: [join(dirname(fileURLToPath(import.meta.url)), 'Me.tsx')],
    outfile, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'], logLevel: 'silent'
  });
  const mod = await import(pathToFileURL(outfile).href) as Record<string, unknown>;
  return renderToStaticMarkup(react.createElement(mod[exportName], props));
}

const task = (taskId: string, over: Partial<TaskRow> = {}): TaskRow => ({
  key: {projectId: 'p1', versionId: 'v1', phase: 'implementation', taskId},
  projectName: 'Orders', canonicalVersion: '2.2.0', status: 'REQUESTED', attempts: 0,
  startedAt: null, completedAt: null, updatedAt: null, ...over
});

const session = (id: string, over: Partial<Thread> = {}): Thread => ({
  id, subject: 'alice', projectId: 'p1', versionId: 'v1', phase: 'implementation', taskId: 'D2',
  updated: 100, last: 1, checkpoint: 1, revision: 1, targetRevision: 1, ...over
});

const ports = {
  probe: async () => { throw Error('not used'); },
  save: async () => { throw Error('not used'); },
  preferences: async () => {},
  rotate: async () => {},
  expired: () => {},
  back: () => {}
};

test('pending human actions require an explicit Host waiting reason in the human-action taxonomy', () => {
  const rows = [
    task('APPROVAL', {waitingReason: 'APPROVAL'}),
    task('REVIEW', {waitingReason: ' review '}),
    task('RUN', {waitingReason: 'RUN_AUTHORITY'}),
    task('INPUT', {waitingReason: 'INPUT'}),
    task('REQUEST', {waitingReason: 'NO_REQUEST'}),
    task('DEPENDENCY', {waitingReason: 'DEPENDENCY'}),
    task('NOTES', {waitingReason: 'NOTES_ONLY'}),
    task('OBSERVE', {waitingReason: 'OBSERVE_ONLY'}),
    task('UNKNOWN', {waitingReason: 'SOMETHING_ELSE'}),
    task('BLANK', {waitingReason: '   '}),
    task('BARE'),
    task('DONE', {waitingReason: 'APPROVAL', status: 'SUCCEEDED'}),
    task('AUTHOR', {waitingReason: 'INDEPENDENT_REVIEW'})
  ];
  assert.deepEqual(pendingHumanActions(rows).map(row => row.key.taskId),
    ['APPROVAL', 'REVIEW', 'INPUT']);
  assert.deepEqual(pendingHumanActions([task('BARE', {status: 'REQUESTED'})]), []);
});

test('recent sessions use real thread rows for the subject, newest first, unique and bounded', () => {
  const rows = [
    session('a', {updated: 10}), session('b', {updated: 30, subject: 'alice'}),
    session('a', {updated: 5}), session('other', {updated: 99, subject: 'bob'}),
    ...Array.from({length: 15}, (_, i) => session('n'+i, {updated: 100+i}))
  ];
  const recent = recentSessions(rows, 'alice', 12);
  assert.equal(recent.length, 12);
  assert.ok(recent.every(row => row.subject === 'alice'));
  assert.equal(new Set(recent.map(row => row.id)).size, 12);
  assert.deepEqual(recent.slice(0, 3).map(row => row.id), ['n14', 'n13', 'n12']);
  assert.deepEqual(recentSessions(rows, 'nobody'), []);
  assert.deepEqual(recentSessions(rows, 'alice', 0), []);
});

test('the Me page shows account preferences/password, explicit pending tasks and recent sessions without demo reset', {skip}, async () => {
  const tasks = [
    task('D2', {name: 'Build orders', waitingReason: 'REVIEW'}),
    task('D3', {name: 'Waiting upstream', waitingReason: 'DEPENDENCY'}),
    task('D4', {name: 'Started elsewhere'})
  ];
  const sessions = [
    session('s1', {subject: 'account-1', taskName: 'Build orders', projectName: 'Orders', canonicalVersion: '2.2.0', updated: 200}),
    session('s2', {subject: 'account-1', taskId: '', phase: 'requirements', projectName: 'Orders', canonicalVersion: '2.2.0', updated: 100})
  ];
  const base = {
    subject: 'account-1', name: 'alice', lang: 'zh-CN',
    preferences: {language: 'en' as const, background: 'dark', agentConcurrency: 5},
    ports, tasks, sessions, openSession: () => {}, settingsHref: '#/settings?projectId=p1&versionId=v1',
    sessionsHref: '#/sessions?projectId=p1&versionId=v1', timeZone: 'Asia/Yangon'
  };
  const zh = await render('MePage', base);
  assert.match(zh, />用户</);
  assert.match(zh, />alice</);
  assert.match(zh, />账号</);
  assert.match(zh, />account-1</);
  assert.match(zh, /待我处理/);
  assert.match(zh, /D2 · Build orders/);
  assert.match(zh, /等待执行 · 等待复核/);
  assert.equal(zh.includes('D3'), false, 'dependency waits are not human-action items');
  assert.equal(zh.includes('D4'), false, 'status alone is not a Host reason');
  assert.match(zh, /最近会话/);
  assert.match(zh, /Orders \/ 2\.2\.0 \/ implementation \/ D2 · Build orders/);
  assert.match(zh, /Orders \/ 2\.2\.0 \/ requirements \/ DAG/);
  assert.match(zh, /最大并发任务数/);
  assert.match(zh, /name="language"/);
  assert.match(zh, /name="background"/);
  assert.match(zh, /name="agentConcurrency"/);
  assert.match(zh, /<option value="5" selected="">5<\/option>/);
  assert.match(zh, /name="old"/);
  assert.match(zh, /name="next"/);
  assert.match(zh, /href="#\/settings\?projectId=p1&amp;versionId=v1"/);
  assert.equal(/重置|reset/i.test(zh), false, 'no demo reset control');
  const en = await render('MePage', {...base, lang: 'en'});
  assert.match(en, />User</);
  assert.match(en, />Waiting for me</);
  assert.match(en, />Recent sessions</);
  assert.match(en, /Waiting · Waiting for review/);
  assert.match(en, /Max concurrent tasks/);
  assert.equal(/重置|reset/i.test(en), false, 'no demo reset control');
});
