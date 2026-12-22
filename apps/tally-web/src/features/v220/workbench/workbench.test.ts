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

test('countTasks walks the real cursor pages without duplicating rows', async () => {
  const catalog = [{projectId: 'P', name: 'P', versions: [{versionId: 'v1', canonicalVersion: '2.2.0'}]}];
  const row = (taskId: string) => ({
    key: {projectId: 'P', versionId: 'v1', phase: 'implementation', taskId},
    projectName: 'P', canonicalVersion: '2.2.0', status: 'SUCCEEDED' as const,
    startedAt: null, completedAt: null, updatedAt: null, attempts: 0
  });
  const pages: Record<string, {data: Row[]; nextCursor?: string}> = {
    '': {data: [row('D1')], nextCursor: 'cursor-2'},
    'cursor-2': {data: [row('D2')], nextCursor: 'cursor-3'},
    'cursor-3': {data: [row('D3')]}
  };
  const read = async (path: string) => {
    const cursor = new URL(path, 'http://localhost').searchParams.get('cursor') ?? '';
    const page = pages[cursor]!;
    return {
      ok: true as const,
      value: {
        data: page.data, scope: {kind: 'VISIBLE_SET'} as const, revision: 1,
        observedAt: '2026-12-21T00:00:00.000Z', completeness: {status: 'complete'} as const,
        allowedActions: [], ...(page.nextCursor ? {nextCursor: page.nextCursor} : {})
      }
    };
  };
  assert.equal(await countTasks(read, initial(), catalog), 3);
  const loop = async (_path: string) => {
    const page = await read('');
    return {...page, value: {...page.value, nextCursor: 'same'}};
  };
  await assert.rejects(() => countTasks(loop, initial(), catalog), /BAD_PAGE|DUPLICATE/);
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
