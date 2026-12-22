import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync, rmSync, readFileSync} from 'node:fs';
import {join, dirname, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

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
  const dir = join(root, 'node_modules', '.cache', 'ui-fix-quality');
  const outfile = join(dir, 'view-'+Math.random().toString(36).slice(2)+'.mjs');
  mkdirSync(dir, {recursive: true});
  process.on('exit', () => { try { rmSync(dir, {recursive: true, force: true}); } catch { /* best effort */ } });
  buildSync({
    entryPoints: [join(dirname(fileURLToPath(import.meta.url)), 'TestEvidence.tsx')],
    outfile, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'], logLevel: 'silent'
  });
  const mod = await import(pathToFileURL(outfile).href) as Record<string, unknown>;
  return renderToStaticMarkup(react.createElement(mod[exportName], props));
}

const row = {
  caseId: 'TS-04', task: 'D2', expected: 'expected', actual: 'actual',
  state: 'failed', report: 'report-1', candidate: 'candidate-1', qa: 'pending'
};

test('quality uses an inline labelled reason/evidence form instead of window.prompt', () => {
  const source = readFileSync(new URL('./TestEvidence.tsx', import.meta.url), 'utf8');
  assert.equal(source.includes('window.prompt'), false);
});

test('decision form renders labelled reason field, action-specific buttons and failure-safe controls', {skip}, async () => {
  const zh = await render('DecisionForm', {
    id: 'decision-1', action: 'return', lang: 'zh', reason: ' evidence ',
    onReason: () => {}, onSubmit: () => {}, onCancel: () => {}, busy: false
  });
  assert.match(zh, /<label for="decision-1">退回缺陷 · 原因及证据<\/label>/);
  assert.match(zh, /<textarea[^>]*id="decision-1"[^>]*required/);
  assert.match(zh, /maxLength="4096"/i);
  assert.match(zh, /确认退回/);
  assert.match(zh, /取消/);
  assert.equal(/<button[^>]*>确认退回<\/button>/.test(zh), true);
  assert.equal(/<button[^>]*disabled=""[^>]*>确认退回<\/button>/.test(zh), false);

  const en = await render('DecisionForm', {
    id: 'decision-2', action: 'requestAcceptance', lang: 'en', reason: '',
    onReason: () => {}, onSubmit: () => {}, onCancel: () => {}, busy: false
  });
  assert.match(en, /Request acceptance · Reason and evidence/);
  assert.match(en, /Confirm acceptance request/);
  assert.match(en, /Cancel/);
  assert.match(en, /<button[^>]*disabled=""[^>]*>Confirm acceptance request<\/button>/);
});

test('test evidence keeps open/details and action controls before an action is selected', {skip}, async () => {
  const html = await render('TestEvidence', {
    rows: [row], open: () => {}, decide: async () => {}, lang: 'zh'
  });
  assert.match(html, /TS-04 · candidate-1 · failed/);
  assert.match(html, /责任任务 D2/);
  assert.match(html, /退回缺陷/);
  assert.match(html, /申请验收/);
  assert.equal(html.includes('<textarea'), false);
});
