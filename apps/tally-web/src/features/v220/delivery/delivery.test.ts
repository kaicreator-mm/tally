import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync, rmSync} from 'node:fs';
import {join, dirname, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {followUpGoal, validateFollowUp} from './model.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const toolchain = (() => {
  const require = createRequire(import.meta.url);
  for (const pkg of ['esbuild', 'react', 'react-dom/server']) {
    try { require.resolve(pkg); } catch { return false; }
  }
  return true;
})();
const skip = toolchain ? false : 'needs esbuild+react toolchain';

async function render(exportName: string, props: Record<string, unknown>, entry = 'index.tsx'): Promise<string> {
  const {buildSync} = await import('esbuild') as {
    buildSync: (options: {
      entryPoints: string[]; outfile: string; bundle: boolean; format: 'esm';
      platform: 'node'; jsx: 'automatic'; external: string[]; logLevel: 'silent';
    }) => unknown;
  };
  const react = await import('react') as {createElement: (type: unknown, props: unknown) => unknown};
  const {renderToStaticMarkup} = await import('react-dom/server') as {renderToStaticMarkup: (element: unknown) => string};
  const dir = join(root, 'node_modules', '.cache', 'ui-fix-delivery');
  const outfile = join(dir, 'view-'+Math.random().toString(36).slice(2)+'.mjs');
  mkdirSync(dir, {recursive: true});
  process.on('exit', () => { try { rmSync(dir, {recursive: true, force: true}); } catch { /* best effort */ } });
  buildSync({
    entryPoints: [join(dirname(fileURLToPath(import.meta.url)), entry)],
    outfile, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'], logLevel: 'silent'
  });
  const mod = await import(pathToFileURL(outfile).href) as Record<string, unknown>;
  return renderToStaticMarkup(react.createElement(mod[exportName], props));
}

const row = {source: 'release/rel-42', decision: 'rollback', actor: 'ops', time: '2026-12-22T09:00:00.000Z'};

test('follow-up model keeps the exact runtime reference in the goal', () => {
  const goal = followUpGoal(row, 'restore orders');
  assert.ok(goal.includes('release/rel-42'));
  assert.ok(goal.includes('rollback'));
  assert.equal(validateFollowUp(row, {canonicalVersion: '2.3', goal: ' restore orders ', acceptance: ' rows restored '}).goal, goal);
});

test('follow-up form exposes labelled required inputs and the exact runtime reference', {skip}, async () => {
  const html = await render('FollowUpForm', {
    row, id: 'runtime-follow-up-0', lang: 'en', busy: false,
    onSubmit: () => {}, onCancel: () => {}
  });
  assert.match(html, /source=release\/rel-42/);
  assert.match(html, /decision=rollback/);
  assert.match(html, /<label>New version name<input[^>]*name="canonicalVersion"[^>]*required/);
  assert.match(html, /<label>Follow-up goal<textarea[^>]*name="goal"[^>]*required/);
  assert.match(html, /<label>Acceptance criteria<textarea[^>]*name="acceptance"[^>]*required/);
  assert.match(html, /<button[^>]*type="submit"/);
});

test('governance renders one accessible follow-up disclosure per real history row', {skip}, async () => {
  const rows = [row, {...row, source: 'release/rel-43', decision: 'switch', time: '2026-12-22T10:00:00.000Z'}];
  const html = await render('Governance', {
    rows, lang: 'zh', open: () => {}, followUp: async () => {}
  }, '../governance/index.tsx');
  assert.equal((html.match(/aria-expanded="false"/g) ?? []).length, 2);
  assert.equal((html.match(/aria-controls="runtime-follow-up-/g) ?? []).length, 2);
  assert.match(html, /从运行记录创建跟进需求/);
  const plain = await render('Governance', {rows, lang: 'zh', open: () => {}}, '../governance/index.tsx');
  assert.equal(plain.includes('从运行记录创建跟进需求'), false);
  assert.equal(plain.includes('runtime-follow-up-'), false);
});
