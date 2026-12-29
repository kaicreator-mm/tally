import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync, rmSync} from 'node:fs';
import {join, dirname, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {completedAtFor, taskStatusText, countTasks, initial} from './index.ts';
import type {Query, Row} from './index.ts';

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
  const dir = join(root, 'node_modules', '.cache', 'ui-fix-workbench');
  const outfile = join(dir, 'view-'+Math.random().toString(36).slice(2)+'.mjs');
  mkdirSync(dir, {recursive: true});
  process.on('exit', () => { try { rmSync(dir, {recursive: true, force: true}); } catch { /* best effort */ } });
  buildSync({
    entryPoints: [join(dirname(fileURLToPath(import.meta.url)), 'Workbench.tsx')],
    outfile, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'], logLevel: 'silent'
  });
  const mod = await import(pathToFileURL(outfile).href) as Record<string, unknown>;
  return renderToStaticMarkup(react.createElement(mod[exportName], props));
}

test('waiting taxonomy is localized and completedAt is shown only for SUCCEEDED', () => {
  const failed = {status: 'FAILED' as const, completedAt: '2026-12-21T10:00:00.000Z'};
  assert.equal(completedAtFor(failed), null);
  assert.equal(completedAtFor({...failed, status: 'SUCCEEDED'}), '2026-12-21T10:00:00.000Z');
  assert.equal(completedAtFor({...failed, status: 'RUNNING'}), null);
  assert.equal(taskStatusText({status: 'REQUESTED', waitingReason: 'DEPENDENCY'}, 'zh-CN'), '等待执行 · 等待上游');
  assert.equal(taskStatusText({status: 'REQUESTED', waitingReason: 'APPROVAL'}, 'en'), 'Waiting · Waiting for approval');
  assert.equal(taskStatusText({status: 'REQUESTED', waitingReason: 'CUSTOM_WAIT'}, 'en'), 'Waiting · CUSTOM_WAIT');
  assert.equal(taskStatusText({status: 'SUCCEEDED'}, 'zh-CN'), '已完成');
});

test('countTasks reads one authorized Host total and rejects malformed responses', async () => {
  const catalog = [{projectId: 'P', name: 'P', versions: [{versionId: 'v1', canonicalVersion: '2.2.0'}]}];
  const read = async (path: string) => {
    assert.match(path, /^\/task-count(?:\?|$)/);
    assert.equal(new URL(path, 'http://localhost').searchParams.has('cursor'), false);
    return {ok: true as const, value: {total: 3, scope: {kind: 'VISIBLE_SET'} as const}};
  };
  assert.equal(await countTasks(read, initial(), catalog), 3);
  const malformed = async (_path: string) => ({ok: true as const, value: {total: '3', scope: {kind: 'VISIBLE_SET'} as const}});
  await assert.rejects(() => countTasks(malformed, initial(), catalog), /BAD_PAGE/);
  const wrongScope = async (_path: string) => ({ok: true as const, value: {total: 3, scope: {kind: 'PROJECT', projectId: 'Q', versionId: null} as const}});
  await assert.rejects(() => countTasks(wrongScope, initial(), catalog), /BAD_SCOPE/);
});

test('rendered task results show N / M count, waiting taxonomy and completedAt suppression', {skip}, async () => {
  const catalog = [{projectId: 'P', name: 'P', versions: [{versionId: 'v1', canonicalVersion: '2.2.0'}]}];
  const rows: Row[] = [
    {
      key: {projectId: 'P', versionId: 'v1', phase: 'implementation', taskId: 'D2'},
      projectName: 'P', canonicalVersion: '2.2.0', status: 'SUCCEEDED',
      startedAt: '2026-12-20T17:30:00.000Z', completedAt: '2026-12-20T18:00:00.000Z',
      updatedAt: '2026-12-20T18:00:00.000Z', attempts: 1, name: 'Build'
    },
    {
      key: {projectId: 'P', versionId: 'v1', phase: 'testing', taskId: 'Q3'},
      projectName: 'P', canonicalVersion: '2.2.0', status: 'FAILED',
      startedAt: '2026-12-20T17:30:00.000Z', completedAt: '2026-12-20T18:30:00.000Z',
      updatedAt: '2026-12-20T18:30:00.000Z', attempts: 2
    },
    {
      key: {projectId: 'P', versionId: 'v1', phase: 'requirements', taskId: 'P1'},
      projectName: 'P', canonicalVersion: '2.2.0', status: 'REQUESTED',
      startedAt: null, completedAt: null, updatedAt: null, attempts: 0, waitingReason: 'DEPENDENCY'
    }
  ];
  const query: Query = {...initial(), cursor: 'cursor-2', back: ['']};
  const html = await render('TaskResults', {
    page: {
      data: rows, scope: {kind: 'VISIBLE_SET'}, revision: 1,
      observedAt: '2026-12-21T00:00:00.000Z', completeness: {status: 'complete'},
      allowedActions: [], nextCursor: 'cursor-3'
    },
    query, subject: 'reader', locale: 'zh-CN', timeZone: 'Asia/Yangon', total: 3, overall: 5,
    catalog
  });
  assert.match(html, /3 \/ 5 项任务/);
  assert.match(html, /等待执行 · 等待上游/);
  assert.match(html, /第 2 页/);
  assert.match(html, /D2 · Build/);
  assert.equal((html.match(/—/g) ?? []).length >= 2, true, 'failed completedAt and missing startedAt render as dash');
});

test('the tool row keeps the six filters and the reset/refresh pair on one line', {skip}, async () => {
  const {readFileSync} = await import('node:fs');
  (globalThis as {history?: unknown}).history = {state: null};
  const catalog = [{projectId: 'P', name: 'P', versions: [{versionId: 'v1', canonicalVersion: '2.2.0'}]}];
  const html = await render('Workbench', {
    subject: 'reader', projects: catalog,
    http: {read: async () => { throw Error('not needed on the server'); }} as never,
    timeZone: 'Asia/Yangon', locale: 'zh-CN'
  });
  assert.equal((html.match(/<label>/g) ?? []).length, 6, 'project, version, phase, status and the two dates');
  assert.match(html, /<div class="task-tools"><button type="button"[^>]*>重置<\/button><button type="button"[^>]*>刷新<\/button><\/div>/);
  assert.equal((html.match(/<button/g) ?? []).length, 3, 'reset, refresh and search only');
  assert.match(html,/type="search".*type="submit".*搜索/)
  assert.doesNotMatch(html,/交接|接续|已完成|执行中/)
  // The one-line layout is owned by the stylesheet: nowrap on the desktop, an explicit breakpoint
  // below it, and the pair never split from itself.
  const css = readFileSync(join(root, 'src/shell/views/shell.css'), 'utf8');
  assert.match(css, /\.w01-main \.task-filters \{[^}]*flex-wrap: nowrap;/);
  assert.match(css, /\.w01-main \.task-filters > \.task-tools \{[^}]*flex: 0 0 auto;/);
  const narrow = css.slice(css.indexOf('@media (max-width: 899px)'));
  assert.match(narrow, /\.w01-main \.task-filters \{ flex-wrap: wrap; \}/);
});
