import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync, rmSync} from 'node:fs';
import {join, dirname, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {versionRecordFilename, versionRecordJson} from './model.ts';
import type {VersionRecordData} from './model.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const toolchain = (() => {
  const require = createRequire(import.meta.url);
  for (const pkg of ['esbuild', 'react', 'react-dom/server']) {
    try { require.resolve(pkg); } catch { return false; }
  }
  return true;
})();
const skip = toolchain ? false : 'needs esbuild+react toolchain';

const sample: VersionRecordData = {
  projectId: 'orders', versionId: 'v2', project: 'Orders', version: '2.2', goal: 'restore snapshot',
  acceptance: 'all rows restored',
  phases: [
    {phase: 'requirements', source: 'plan', plan: {seq: 4, revision: 1, digest: 'a'.repeat(64), state: 'FROZEN', tasks: 3},
      chat: {rounds: 0, messages: 0, checkpoint: 0}},
    {phase: 'architecture', source: 'chat', plan: null, chat: {rounds: 1, messages: 2, checkpoint: 2}},
    {phase: 'implementation', source: 'chat', plan: null, chat: {rounds: 0, messages: 0, checkpoint: 0}},
    {phase: 'testing', source: 'chat', plan: null, chat: {rounds: 0, messages: 0, checkpoint: 0}},
    {phase: 'operations', source: 'chat', plan: null, chat: {rounds: 0, messages: 0, checkpoint: 0}}
  ],
  snapshots: {
    perPhaseLimit: 25, truncated: false,
    items: [
      {phase: 'requirements', seq: 1, revision: 1, digest: 'a'.repeat(64), state: 'DRAFT', tasks: 3,
        author: 'alice', review: null, approval: null, graph: {nodes: [{key: {taskId: 'PRD'}}]}}
    ]
  },
  runtime: {
    available: true, live: 'v2.2', checks: [{id: 'api', healthy: true}],
    history: [{source: 'release', decision: 'switch', actor: 'ops', time: '2026-12-22T00:00:00.000Z'}],
    release: {candidate: 'cand', tree: 'tree', artifact: 'artifact', report: 'report', target: 'prod', baseline: 'v2.1',
      eligible: true, independent: true, staged: true, conflict: false, unknown: false, permit: null, effects: ['switch']}
  }
};

async function render(props: Record<string, unknown>): Promise<string> {
  const {buildSync} = await import('esbuild') as {
    buildSync: (options: {
      entryPoints: string[]; outfile: string; bundle: boolean; format: 'esm';
      platform: 'node'; jsx: 'automatic'; external: string[]; logLevel: 'silent';
    }) => unknown;
  };
  const react = await import('react') as {createElement: (type: unknown, props: unknown) => unknown};
  const {renderToStaticMarkup} = await import('react-dom/server') as {renderToStaticMarkup: (element: unknown) => string};
  const dir = join(root, 'node_modules', '.cache', 'ui-fix-versions');
  const outfile = join(dir, 'view-'+Math.random().toString(36).slice(2)+'.mjs');
  mkdirSync(dir, {recursive: true});
  process.on('exit', () => { try { rmSync(dir, {recursive: true, force: true}); } catch { /* best effort */ } });
  buildSync({
    entryPoints: [join(dirname(fileURLToPath(import.meta.url)), 'index.tsx')],
    outfile, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'], logLevel: 'silent'
  });
  const mod = await import(pathToFileURL(outfile).href) as Record<string, unknown>;
  return renderToStaticMarkup(react.createElement(mod.VersionRecord, props));
}

test('version record export keeps the exact API response and a safe filename', () => {
  const json = versionRecordJson(sample);
  assert.equal(json, JSON.stringify(sample, null, 2));
  assert.deepEqual(JSON.parse(json), sample);
  assert.equal(versionRecordFilename(sample), 'version-record-orders-v2.json');
  assert.equal(versionRecordFilename({...sample, projectId: '../x y'}), 'version-record-x_y-v2.json');
});

test('version record renders goal, phase progress, snapshot list, release records and export', {skip}, async () => {
  const exported: [VersionRecordData, string, string][] = [];
  const html = await render({data: sample, lang: 'zh', onExport: (data: VersionRecordData, json: string, filename: string) => {
    exported.push([data, json, filename]);
  }});
  assert.match(html, /Orders · 2\.2/);
  assert.match(html, /版本目标<\/dt><dd><p>restore snapshot/);
  assert.match(html, /验收条件<\/dt><dd><p>all rows restored/);
  assert.match(html, /需求/);
  assert.match(html, /3 个任务/);
  assert.match(html, /已冻结/);
  assert.match(html, /变更与历史快照/);
  assert.match(html, new RegExp('a'.repeat(12)));
  assert.match(html, /发布与运行记录/);
  assert.match(html, /switch/);
  assert.match(html, /导出 JSON/);
});

test('version record distinguishes a missing provider from empty records', {skip}, async () => {
  const html = await render({data: {...sample, acceptance: null, runtime: null,
    snapshots: {...sample.snapshots, items: [], truncated: true}}, lang: 'en'});
  assert.match(html, /Version goal<\/dt><dd><p>restore snapshot/);
  assert.match(html, /Acceptance criteria<\/dt><dd><p>No acceptance criteria recorded/);
  assert.match(html, /No immutable plan snapshots yet\./);
  assert.match(html, /Snapshots exceed the limit/);
  assert.match(html, /No runtime connected; no release records available\./);
  assert.match(html, /1 rounds · 2 messages/);
});

test('version record shows a skip source with digest, reason, verified evidence and state', {skip}, async () => {
  const skipDigest = 'b'.repeat(64), evidenceDigest = 'e'.repeat(64), context = 'c'.repeat(64);
  const data: VersionRecordData = {...sample, snapshots: {...sample.snapshots, perPhaseLimit: 10, items: []},
    phases: sample.phases.map(row => row.phase === 'requirements' ? {
      phase: 'requirements', source: 'skip', plan: null,
      skip: {phase: 'requirements', seq: 3, digest: skipDigest, reason: '沿用已冻结产品文档',
        evidence: {kind: 'report', refId: 'ref-product', label: 'approved product', digest: evidenceDigest,
          mediaType: 'text/markdown', origin: 'host'},
        author: 'alice', review: {actor: 'bob', reason: 'independent'}, approval: {actor: 'carol', reason: 'approved'},
        previous: null, state: 'APPROVED', context},
      chat: row.chat} : row)};
  const html = await render({data, lang: 'zh'});
  assert.match(html, /需求<\/td><td>跳过<\/td><td[^>]*>沿用已冻结产品文档<\/td><td>已批准<\/td>/);
  assert.match(html, /已跳过流程/);
  assert.match(html, new RegExp(skipDigest));
  assert.match(html, /跳过依据<\/dt><dd>沿用已冻结产品文档/);
  assert.match(html, /核验依据<\/dt><dd>report · approved product · <code>ref-product<\/code> · <code>/);
  assert.match(html, new RegExp(evidenceDigest));
  assert.match(html, /审核<\/dt><dd>bob · independent/);
  assert.match(html, /批准<\/dt><dd>carol · approved/);
  assert.match(html, new RegExp(context));
  const en = await render({data: {...data, phases: data.phases.map(row => row.phase === 'requirements' ?
    {...row, skip: {...row.skip!, state: 'DRAFT' as const, review: null, approval: null}} : row)}, lang: 'en'});
  assert.match(en, /Skipped phases/);
  assert.match(en, /<td>Skipped<\/td>/);
  assert.match(en, /<dt>Plan state<\/dt><dd>Draft<\/dd>/);
});
