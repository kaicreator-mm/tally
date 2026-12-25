import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdirSync, rmSync, writeFileSync, readFileSync, existsSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {join as pathJoin, delimiter} from 'node:path'

import {
  formatMaterialCategory, formatFailureSummary, formatDatasetSummary, formatCodeSummary,
  createMaterialPreviewClient, normalizeMaterialPreview,
} from '../../../../../apps/tally-web/src/features/v220/continuity/material-preview.ts'
import {
  makeTemp, openStore, launchT03Host, loginClient, createProjectWithVersion,
  resolveRealRcloneExe, bindProject, seedRegistry, makeLocalRepo, sha256, T03_EVIDENCE_DIR,
} from './helpers.mjs'

test('Web material preview pure formatters and client keep provenance safe and summarize failures/datasets/code', async () => {
  assert.equal(formatMaterialCategory('document', 'zh-CN'), '文档')
  assert.equal(formatMaterialCategory('prompt', 'en'), 'Prompt')
  assert.equal(formatMaterialCategory('binary', 'zh-CN'), '二进制附件')

  const mixedText = formatFailureSummary({
    evidenceClass: 'explicit-failure', realFailureCount: 1,
    priorityIssues: [{kind: 'real-failure', text: '导出测试失败'}, {kind: 'unverified-claim', text: '0 失败'}],
    topIssue: {kind: 'real-failure', text: '导出测试失败'}, verifierProof: false,
  }, 'zh-CN')
  assert.ok(mixedText.includes('导出测试失败'))
  assert.ok(mixedText.indexOf('导出测试失败') < (mixedText.indexOf('0 失败') < 0 ? mixedText.length + 1 : mixedText.indexOf('0 失败')))

  const zeroText = formatFailureSummary({evidenceClass: 'completion-claim', realFailureCount: 0, verifierProof: false}, 'zh-CN')
  assert.ok(zeroText.includes('未核实') || zeroText.includes('自报'))

  assert.ok(formatDatasetSummary({rowCount: 5, duplicateCount: 2, parseErrors: [{line: 4}]}, 'zh-CN').includes('5'))
  assert.match(formatCodeSummary({codeFormat: 'diff', files: [{path: 'a.ts'}], baselineMatch: false, testSuggestions: ['tsc']}, 'zh-CN'), /基线|不符/)

  const normalized = normalizeMaterialPreview({category: 'text', source: {sha256: 'a'.repeat(64), localPath: 'C:/secret/a.txt'}, data: null})
  assert.ok(!JSON.stringify(normalized).includes('C:/secret'))

  const seen = []
  const fetchLike = async (url, init = {}) => {
    seen.push({url, init})
    if (url.endsWith('/session')) return new Response(JSON.stringify({session: {csrfToken: 'csrf-mat'}}), {status: 200})
    const body = JSON.parse(init.body)
    assert.equal(body.path, undefined)
    assert.equal(body.localPath, undefined)
    return new Response(JSON.stringify({category: 'text', previewId: 'p1'}), {status: 200})
  }
  const client = createMaterialPreviewClient({fetchLike})
  await client.preview({projectId: 'p1', versionId: 'v1', stagingId: 'stg1', path: '/bad'})
  await client.manualClassify({projectId: 'p1', versionId: 'v1', stagingId: 'stg1', category: 'document'})
  await client.confirm({projectId: 'p1', versionId: 'v1', previewId: 'p1', sourceDigest: 'b'.repeat(64), expectedRevision: 0, requestId: 'r1'})
  assert.equal(seen.find(s => s.url.includes('material-preview')).init.headers['x-csrf-token'], 'csrf-mat')
})

async function renderPanel(props) {
  const require = createRequire(pathJoin(process.cwd(), 'apps/tally-web/package.json'))
  const {buildSync} = require('esbuild')
  const React = require('react')
  const {renderToStaticMarkup} = require('react-dom/server')
  const webDir = pathJoin(process.cwd(), 'apps', 'tally-web')
  const cache = pathJoin(webDir, 'node_modules', '.cache', 't03-material-panel')
  const outfile = pathJoin(cache, 'panel-' + Math.random().toString(36).slice(2) + '.mjs')
  mkdirSync(cache, {recursive: true})
  process.on('exit', () => { try { rmSync(cache, {recursive: true, force: true}) } catch {} })
  buildSync({
    entryPoints: [pathJoin(webDir, 'src/features/v220/continuity/MaterialPreview.tsx')], outfile, bundle: true, format: 'esm',
    platform: 'node', jsx: 'automatic', external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'], logLevel: 'silent',
  })
  const mod = await import((await import('node:url')).pathToFileURL(outfile).href)
  return renderToStaticMarkup(React.createElement(mod.MaterialPreview, props))
}

test('MaterialPreview component renders failure-first mixed preview, editable candidates, data/code details and cancel/confirm', {timeout: 60000}, async () => {
  const base = {
    schemaVersion: 1, category: 'text', previewKind: 'receipt', previewId: 'pv1', sourceDigest: 'a'.repeat(64), expectedRevision: 0,
    source: {stagingId: 'stg1', sha256: 'a'.repeat(64), bytes: 40, trust: 'unverified'}, gaps: ['TRUST_UNVERIFIED'], verifierProof: false,
  }
  const mixedHtml = await renderPanel({
    lang: 'zh-CN',
    initialPreview: {
      ...base,
      failureSummary: {
        evidenceClass: 'explicit-failure', realFailureCount: 1,
        priorityIssues: [{kind: 'real-failure', text: '导出测试失败'}, {kind: 'unverified-claim', text: '0 失败'}],
        topIssue: {kind: 'real-failure', text: '导出测试失败'}, verifierProof: false,
      },
    },
  })
  assert.ok(mixedHtml.includes('导出测试失败'))
  assert.match(mixedHtml, /确认/)
  assert.match(mixedHtml, /取消/)
  assert.ok(!mixedHtml.includes('name="path"') && !mixedHtml.includes('name="localPath"'))

  const candHtml = await renderPanel({
    lang: 'zh-CN',
    initialPreview: {
      ...base, category: 'document', previewKind: 'candidate',
      candidates: [{candidateId: 'c1', sourceId: 'local-candidate:x', title: '初稿标题', excerpt: '摘要', editable: true, executable: false, taskKey: null}],
    },
  })
  assert.match(candHtml, /name="candidateTitle"/)
  assert.ok(candHtml.includes('初稿标题'))

  const codeHtml = await renderPanel({
    lang: 'en',
    initialPreview: {
      ...base, category: 'code', previewKind: 'candidate',
      code: {codeFormat: 'diff', files: [{path: 'src/a.ts', additions: 1, deletions: 1}], additions: 1, deletions: 1, baselineMatch: false, conflicts: [{path: 'src/a.ts', reason: 'BASELINE_MISMATCH'}], testSuggestions: ['Run tsc (not executed)'], executed: false},
    },
  })
  assert.ok(codeHtml.includes('src/a.ts'))
  assert.ok(!codeHtml.includes('name="command"'))
})
