import test from 'node:test';
import assert from 'node:assert/strict';
import {
  handoffUiLang, copyHandoffText, buildHandoffContextDownload, buildHandoffJsonDownload,
  unwrapHandoffValue, createHttpHandoffPorts, handoffRenderOptions,
} from './handoff.ts';
import {buildHandoffPackage} from '../../../../../../packages/tally-engineering-business/src/continuity/handoff.ts';
import type {Id} from '../../../../../../packages/tally-contracts/src/index.ts';

const id = (s: string): Id => s as Id;
const sha = (ch: string) => ch.repeat(40);
const plan = 'd'.repeat(64);

const samplePkg = () => buildHandoffPackage({
  scope: {projectId: id('p1'), versionId: id('v1'), repoId: id('r1'), ref: 'main'},
  task: {
    taskKey: {projectId: id('p1'), versionId: id('v1'), phase: 'implementation', taskId: id('T1')},
    goal: 'Task detail handoff unit test goal',
    writeSet: ['src/a.ts'],
    commandIds: ['verify:unit'],
    criteria: ['Acceptance passes'],
  },
  baseSha: sha('a'),
  planDigest: plan,
  handoffId: 'ho-unit-task-detail',
  lang: 'en',
});

test('handoffUiLang and handoffRenderOptions localize for task-detail zh/en lang values', () => {
  assert.equal(handoffUiLang('zh'), 'zh-CN');
  assert.equal(handoffUiLang('en'), 'en');
  const pkg = samplePkg();
  assert.equal(handoffRenderOptions(pkg, 'zh').lang, 'zh-CN');
  assert.equal(handoffRenderOptions(pkg, 'en').lang, 'en');
});

test('copyHandoffText reports manual copy on rejection and never loses prompt text', async () => {
  const ok = await copyHandoffText('abc', async () => undefined);
  assert.deepEqual([ok.ok, ok.mode], [true, 'clipboard']);
  const fail = await copyHandoffText('abc', async () => { throw Error('denied'); });
  assert.equal(fail.ok, false);
  if (!fail.ok) assert.deepEqual([fail.mode, fail.text], ['manual', 'abc']);
});

test('context and JSON download helpers produce deterministic, parseable outputs', () => {
  const {handoff, renderContext} = samplePkg();
  const ctxFile = buildHandoffContextDownload(handoff, renderContext, 'en');
  assert.equal(ctxFile.fileName, 'handoff-ho-unit-task-detail.md');
  assert.ok(ctxFile.content.includes('ho-unit-task-detail'));
  assert.ok(ctxFile.content.includes('receipt-v1'));
  const jsonFile = buildHandoffJsonDownload(handoff);
  assert.deepEqual(JSON.parse(jsonFile.content), handoff);
  assert.equal(unwrapHandoffValue({items: handoff}).handoff?.handoffId, 'ho-unit-task-detail');
});

test('http-backed handoff ports issue L2 reference-only requests and treat 404 read as empty', async () => {
  const {handoff} = samplePkg();
  const seen: Array<{url: string, method?: string, body?: unknown}> = [];
  const fetchLike = async (url: string, init?: {method?: string, body?: string}) => {
    seen.push({url, method: init?.method, body: init?.body ? JSON.parse(init.body) as unknown : undefined});
    if (url.includes('missing')) return {status: 404, text: async () => '{"error":{"code":"NOT_FOUND"}}'};
    return {status: 200, text: async () => JSON.stringify(handoff)};
  };
  const ports = createHttpHandoffPorts({fetchLike});
  await ports.create({
    scope: {projectId: id('p1'), versionId: id('v1'), repoId: id('r1'), ref: 'main'},
    taskKey: {projectId: id('p1'), versionId: id('v1'), phase: 'implementation', taskId: id('T1')},
    revision: 1, requestId: 'rq1', mode: 'execute', lang: 'en',
  });
  assert.equal(seen[0]?.url, '/api/v1/continuity/handoff');
  const sent = seen[0]?.body as Record<string, unknown>;
  assert.equal(sent.requestId, 'rq1');
  assert.equal(sent.baseSha, undefined);
  assert.equal(await ports.read?.({handoffId: 'missing'}), null);
});
