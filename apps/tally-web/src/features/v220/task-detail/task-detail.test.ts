import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync, rmSync} from 'node:fs';
import {join, dirname, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {numberAttempts} from './index.ts';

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
  const dir = join(root, 'node_modules', '.cache', 'ui-fix-task-detail');
  const outfile = join(dir, 'view-'+Math.random().toString(36).slice(2)+'.mjs');
  mkdirSync(dir, {recursive: true});
  process.on('exit', () => { try { rmSync(dir, {recursive: true, force: true}); } catch { /* best effort */ } });
  buildSync({
    entryPoints: [join(dirname(fileURLToPath(import.meta.url)), 'TaskPage.tsx')],
    outfile, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'], logLevel: 'silent'
  });
  const mod = await import(pathToFileURL(outfile).href) as Record<string, unknown>;
  return renderToStaticMarkup(react.createElement(mod[exportName], props));
}

test('attempts are numbered from the authoritative attemptNo and mark the current one', () => {
  const newestFirst = numberAttempts([
    {attemptId: 'a3', attemptNo: 3, startedAt: '2026-12-21T03:00:00.000Z'},
    {attemptId: 'a2', attemptNo: 2, startedAt: '2026-12-21T02:00:00.000Z'},
    {attemptId: 'a1', attemptNo: 1, startedAt: '2026-12-21T01:00:00.000Z'}
  ]);
  assert.deepEqual(newestFirst.map(x => [x.number, x.current, x.attempt.attemptId]),
    [[3, true, 'a3'], [2, false, 'a2'], [1, false, 'a1']]);

  const oldestFirst = numberAttempts([
    {attemptId: 'a1', attemptNo: 1, startedAt: '2026-12-21T01:00:00.000Z'},
    {attemptId: 'a2', attemptNo: 2, startedAt: '2026-12-21T02:00:00.000Z'}
  ]);
  assert.equal(oldestFirst.find(x => x.current)?.attempt.attemptId, 'a2');

  const legacy = numberAttempts([
    {attemptId: 'a0', startedAt: 'today'},
    {attemptId: 'a1', startedAt: 'today'}
  ]);
  assert.deepEqual(legacy.map(x => [x.number, x.current]), [[2, true], [1, false]]);
});

test('mixed, duplicate and non-monotonic attempt numbers retain unique deterministic current labels', () => {
  const mixed = numberAttempts([
    {attemptId: 'a3', attemptNo: 3},
    {attemptId: 'legacy'},
    {attemptId: 'a1', attemptNo: 1}
  ]);
  assert.deepEqual(mixed.map(x => [x.attempt.attemptId, x.number, x.current]),
    [['a3', 3, true], ['legacy', 2, false], ['a1', 1, false]]);
  const duplicates = numberAttempts([{attemptId: 'a', attemptNo: 2}, {attemptId: 'b', attemptNo: 2}, {attemptId: 'c', attemptNo: 1}]);
  assert.equal(new Set(duplicates.map(x => x.number)).size, 3);
  assert.equal(duplicates.filter(x => x.current).length, 1);
  const nonMonotonic = numberAttempts([{attemptId: 'a', attemptNo: 1}, {attemptId: 'b', attemptNo: 3}, {attemptId: 'c', attemptNo: 2}]);
  assert.equal(nonMonotonic.find(x => x.current)?.attempt.attemptId, 'b');
});

test('task page renders numbered current/history attempts, available details and accessible partitions', {skip}, async () => {
  const target = {projectId: 'p', versionId: 'v', phase: 'testing', taskId: 'D2'};
  const attempts = [
    {
      status: 'EXITED', attemptId: 'run-2', attemptNo: 2,
      startedAt: '2026-12-21T03:00:00.000Z', endedAt: '2026-12-21T03:30:00.000Z', exitCode: 0,
      adapter: 'codex', executor: {adapterId: 'codex'}
    },
    {
      status: 'FAILED', attemptId: 'run-1', attemptNo: 1,
      startedAt: '2026-12-21T01:00:00.000Z', endedAt: '2026-12-21T01:30:00.000Z', exitCode: 1,
      adapter: 'claude', executor: {adapterId: 'claude'}
    }
  ];
  const load = async (id: string, group: string) => ({
    next: null,
    rows: [{attemptId: id, kind: group === 'logs' ? 'log' : 'commit', label: group + '-' + id}]
  });
  const html = await render('TaskPage', {
    target, status: 'RUNNING', attempts, lang: 'zh', chat: () => {}, edit: () => {},
    load, open: async () => ({})
  });
  assert.match(html, /执行尝试 2 · 当前 · run-2 · EXITED/);
  assert.match(html, /执行尝试 1 · 历史 · run-1 · FAILED/);
  assert.match(html, /开始时间/);
  assert.match(html, /2026-12-21T03:00:00\.000Z/);
  assert.match(html, /结束时间/);
  assert.match(html, /2026-12-21T03:30:00\.000Z/);
  assert.match(html, /执行者/);
  assert.match(html, /codex/);
  assert.match(html, /退出码/);
  assert.match(html, /<dd>0<\/dd>/);
  assert.match(html, /role="tablist"/);
  assert.match(html, /role="tab"/);
  assert.match(html, /role="tabpanel"/);
  assert.doesNotMatch(html, /完成标准/);
});
