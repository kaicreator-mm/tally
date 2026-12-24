import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readdirSync, existsSync, mkdirSync, rmSync} from 'node:fs'
import {join, resolve, dirname} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {unwrapReceiptPreview, projectPreviewDecisions} from '../../../../../packages/tally-engineering-business/src/continuity/report.ts'
import {previewContinuityReceipt} from '../../../../../apps/tally-host/src/continuity/receipt.ts'
import {parseProposal} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  H1, T1, NOW, ORIGIN, REPO, SCOPE, TASK_C05, TASK_C06,
  PUBLIC_REF, makeHandoff, makeReceipt, storeHandoff, makePorts, previewRequest, ctxFor,
} from './fixtures.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..')
const webDir = join(root, 'apps', 'tally-web')
const require = createRequire(join(webDir, 'package.json'))
const pnpmDir = join(webDir, 'node_modules', '.pnpm')
const esbuildPkg = readdirSync(pnpmDir).map(d => join(pnpmDir, d, 'node_modules', 'esbuild')).find(p => existsSync(join(p, 'package.json')))

let renderSeq = 0
async function renderTsx(relPath, exportName, props) {
  assert.ok(esbuildPkg, 'esbuild toolchain available')
  const {buildSync} = require(esbuildPkg)
  const React = require('react'), {renderToStaticMarkup} = require('react-dom/server')
  const dir = join(webDir, 'node_modules', '.cache', 'c05-preview-tests')
  mkdirSync(dir, {recursive: true})
  const outfile = join(dir, exportName + '-' + (++renderSeq) + '.mjs')
  process.on('exit', () => { try { rmSync(outfile, {force: true}) } catch { /* best effort */ } })
  buildSync({
    entryPoints: [join(webDir, relPath)], outfile, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic',
    external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime', 'react/jsx-dev-runtime'], logLevel: 'silent',
  })
  const mod = await import(pathToFileURL(outfile).href)
  return renderToStaticMarkup(React.createElement(mod[exportName], props))
}

async function makeRichHostResult() {
  const {ports, handoffs} = makePorts()
  storeHandoff(handoffs, makeHandoff())
  return previewContinuityReceipt(ports, ctxFor('u1'), previewRequest({
    handoffId: 'ho-c05-0001',
    sources: [
      'https://github.com/kaicreator-mm/tally/pull/905',
      {kind: 'worktree', alias: 'ws-dirty', commit: 'b'.repeat(40), dirty: true, changedPaths: ['src/uncommitted.ts']},
    ],
    text: '全部完成测试全绿\nverify:unit: FAIL\n<script>window.__xss=1</script> token=secretToken999888 <b>raw-html</b>',
    receipt: makeReceipt({attemptId: 'att-second', openItems: ['待办事项 1']}),
  }), {origin: ORIGIN})
}

test('Preview.tsx renders 依据/差异/待归类/排除/改绑/conflict/decision source in zh & en and escapes data', async () => {
  const hostRes = await makeRichHostResult()
  const html = await renderTsx('src/features/v220/continuity/Preview.tsx', 'ContinuityPreview', {
    value: hostRes,
    lang: 'zh-CN',
    tasks: [
      {taskKey: TASK_C05, title: '外部回交与差异预览'},
      {taskKey: TASK_C06, title: '事务接管与中断恢复'},
      {taskKey: {projectId: 'p2', versionId: 'v9', phase: 'implementation', taskId: 'FOREIGN_OPT'}},
    ],
  })

  for (const label of ['依据', '差异', '待归类', '排除', '改绑']) {
    assert.ok(html.includes(label), 'missing label in rendered HTML: ' + label)
  }
  assert.ok(html.includes('冲突'), 'conflict shown in UI')
  assert.ok(html.includes('CLAIM_ALL_GREEN_CHECK_FAILED'))
  assert.ok(html.includes('未提交'), 'dirty uncommitted label shown')
  assert.ok(html.includes('sourceSha') || html.includes('H1') || html.includes('commit'), 'difference sha context shown')

  // No raw HTML or script execution from report content; secrets never rendered
  assert.ok(!html.includes('<script>window.__xss=1</script>'), 'raw script tag rendered')
  assert.ok(html.includes('&lt;script&gt;'))
  assert.ok(!html.includes('secretToken999888'))
  assert.ok(!html.includes('<b>raw-html</b>'))
  assert.ok(!html.includes('dangerouslySetInnerHTML'))

  // Remap select never offers cross-project task targets
  assert.ok(!html.includes('FOREIGN_OPT'), 'cross-project task offered in remap select')
  assert.ok(html.includes('C06'), 'in-scope remap target offered')

  // Safe links only get https github href
  assert.ok(html.includes('href="https://github.com/kaicreator-mm/tally/pull/905"'))
  assert.ok(!html.includes('href="javascript:') && !html.includes("href='javascript:"))

  const enHtml = await renderTsx('src/features/v220/continuity/Preview.tsx', 'Preview', {
    value: hostRes, lang: 'en', tasks: [{taskKey: TASK_C06}],
  })
  for (const label of ['Basis', 'Difference', 'Pending', 'Exclude', 'Rebind', 'Conflict']) {
    assert.ok(enHtml.includes(label), 'missing en label: ' + label)
  }
})

test('Preview.tsx renders plain C01 Proposal (same contract) and local decision projection stays valid', async () => {
  const hostRes = await makeRichHostResult()
  const html = await renderTsx('src/features/v220/continuity/Preview.tsx', 'default', {
    value: {proposal: hostRes.proposal},
    lang: 'zh-CN',
  })
  assert.ok(html.includes('data-preview-id="' + hostRes.proposal.previewId + '"'))

  // Pure local decision projection (used by Preview.tsx button handlers)
  const u = unwrapReceiptPreview(hostRes)
  assert.ok(u.proposal)
  const pItem = u.items.find(i => i.sourceKind === 'pr')
  const decisions = [
    {decisionId: 'pd-local-1', sourceId: pItem.sourceId, action: 'REMAP', taskKeys: [TASK_C06], decidedBy: 'u1', origin: 'HUMAN', reason: '本地预览改绑', decidedAt: NOW},
  ]
  const next = projectPreviewDecisions(u, decisions, {scope: u.proposal.scope})
  assert.equal(parseProposal(next.proposal).ok, true)
  assert.equal(next.items.find(i => i.sourceId === pItem.sourceId).rebound, true)
  assert.ok(next.proposal.matches.some(m => m.sourceId === pItem.sourceId && m.taskKey.taskId === 'C06'))
})

test('Receipt.tsx renders unified return form, handoff/local inputs, initial preview and pending clues', async () => {
  const hostRes = await makeRichHostResult()
  const html = await renderTsx('src/features/v220/continuity/Receipt.tsx', 'ContinuityReceipt', {
    scope: SCOPE,
    lang: 'zh-CN',
    handoffId: 'ho-c05-0001',
    initialResult: hostRes,
    initialText: '预填报告文本',
    tasks: [{taskKey: TASK_C05}, {taskKey: TASK_C06}],
  })
  assert.ok(html.includes('<textarea'))
  assert.ok(html.includes('预填报告文本'))
  assert.ok(html.includes('送入统一预览') || html.includes('统一预览'))
  assert.ok(html.includes('交接') && html.includes('本地变更'))
  assert.ok(html.includes('待核实线索'))
  assert.ok(html.includes('continuity-receipt'))
  assert.ok(html.includes('continuity-preview'), 'Receipt embeds shared Preview component')
  assert.ok(!html.includes('dangerouslySetInnerHTML'))

  const enHtml = await renderTsx('src/features/v220/continuity/Receipt.tsx', 'Receipt', {
    scope: SCOPE, lang: 'en', initialResult: hostRes,
  })
  assert.ok(enHtml.includes('Preview return') || enHtml.includes('Unified preview'))
  assert.ok(enHtml.includes('Pending clues') || enHtml.includes('pending'))
})
