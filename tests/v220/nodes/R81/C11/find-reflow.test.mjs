import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'

import * as findMod from '../../../../../apps/tally-web/src/elements/find.mjs'

const root = fileURLToPath(new URL('../../../../../', import.meta.url))
const cliPath = join(root, 'apps', 'tally-web', 'tools', 'find-elements.mjs')

test('F1 original findElements/candidate stay locked and elementPool exposes the exact 14 pool', () => {
  assert.equal(findMod.findElements('').length, 14)
  assert.equal(typeof findMod.elementPool, 'function')
  assert.equal(typeof findMod.elementPoolInfo, 'function')
  const pool = findMod.elementPool()
  assert.equal(pool.length, 14)
  assert.equal(new Set(pool.map(e => e.id)).size, 14)
  assert.deepEqual(pool.map(e => e.id).sort(), findMod.findElements('').map(e => e.id).sort())
  // Returned copies cannot mutate the locked catalog.
  pool[0].terms.push('mutation-probe-term')
  assert.ok(!findMod.elementPool()[0].terms.includes('mutation-probe-term'))
  const info = findMod.elementPoolInfo()
  assert.equal(info.poolSize, 14)
  assert.equal(info.adopted, false)
  assert.equal(info.repository, 'kaicreator-mm/domain-elements')

  const c = findMod.candidate('Chat 对话页面')
  assert.equal(c.adopted, false)
  assert.equal(c.candidates[0].id, 'ui.chat.page')
  assert.equal(c.commit, info.commit)
  assert.deepEqual(findMod.findElements('语义去重'), [])
})

test('F2 retrieveElements reuses locked R8 search with full contracts, boundaries and safe query limits', () => {
  assert.equal(typeof findMod.retrieveElements, 'function')
  const r = findMod.retrieveElements('文本去重 重复行')
  assert.equal(r.ok, true)
  assert.equal(r.poolSize, 14)
  assert.equal(r.adopted, false)
  assert.equal(r.noHit, false)
  assert.ok(r.candidates.length >= 1 && r.candidates.length <= 5)
  assert.ok(r.hitIds.includes('data.text.dedup'))
  for (const item of r.candidates) {
    assert.ok(typeof item.id === 'string')
    assert.ok(typeof item.inputContract === 'string' && item.inputContract.length > 0)
    assert.ok(typeof item.outputContract === 'string' && item.outputContract.length > 0)
    assert.ok(typeof item.avoid === 'string')
    assert.ok(typeof item.symbol === 'string')
  }

  // Empty query never fabricates a hit/reuse match.
  const empty = findMod.retrieveElements('   ')
  assert.equal(empty.emptyQuery, true)
  assert.equal(empty.noHit, true)
  assert.deepEqual(empty.candidates, [])

  // Overlong and non-string queries fail safely without throwing.
  const long = findMod.retrieveElements('x'.repeat(600))
  assert.equal(long.ok, false)
  assert.equal(long.error, 'QUERY_TOO_LONG')
  assert.deepEqual(long.candidates, [])
  const badType = findMod.retrieveElements(null)
  assert.equal(badType.ok, false)
  assert.equal(badType.error, 'QUERY_REQUIRED')

  // Semantic dedup misselect guard from R8 search is preserved.
  const semantic = findMod.retrieveElements('语义去重')
  assert.equal(semantic.noHit, true)
  assert.deepEqual(semantic.hitIds, [])

  // Input contract filtering narrows to known contracts or reports UNKNOWN_CONTRACT.
  const contractHit = findMod.retrieveElements('去重', {inputContract: 'text-lines-v1'})
  assert.equal(contractHit.ok, true)
  assert.ok(contractHit.candidates.every(x => x.inputContract === 'text-lines-v1'))
  const unknownContract = findMod.retrieveElements('去重', {inputContract: 'no-such-contract-v9'})
  assert.equal(unknownContract.ok, false)
  assert.equal(unknownContract.error, 'UNKNOWN_CONTRACT')
})

test('F3 evaluateElementMatch distinguishes hit, false-match and unknown element IDs', () => {
  assert.equal(typeof findMod.evaluateElementMatch, 'function')
  const hit = findMod.evaluateElementMatch('Task DAG页面', 'ui.dag.page')
  assert.equal(hit.known, true)
  assert.equal(hit.verdict, 'hit')
  assert.equal(hit.elementInResults, true)
  assert.equal(hit.retrieval.adopted, false)

  const wrong = findMod.evaluateElementMatch('Task DAG页面', 'data.text.dedup')
  assert.equal(wrong.known, true)
  assert.equal(wrong.verdict, 'false-match')
  assert.equal(wrong.elementInResults, false)
  assert.ok(wrong.retrieval.hitIds.includes('ui.dag.page'))

  const noHit = findMod.evaluateElementMatch('语义去重', 'data.text.dedup')
  assert.equal(noHit.known, true)
  assert.equal(noHit.verdict, 'no-hit')

  const unknown = findMod.evaluateElementMatch('Task DAG页面', 'nonexistent.element.id')
  assert.equal(unknown.known, false)
  assert.equal(unknown.verdict, 'unknown-element')
})

test('F4 find-elements CLI keeps exact JSON protocol and pin commit', () => {
  const ok = spawnSync(process.execPath, [cliPath, '经验 反馈 元件 复用'], {cwd: root, encoding: 'utf8'})
  assert.equal(ok.status, 0, ok.stderr)
  const parsed = JSON.parse(ok.stdout)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.adopted, false)
  assert.equal(parsed.commit, findMod.elementPoolInfo().commit)
  assert.ok(Array.isArray(parsed.candidates))

  const hit = execFileSync(process.execPath, [cliPath, 'Task DAG页面'], {cwd: root, encoding: 'utf8'})
  assert.equal(JSON.parse(hit).candidates[0].id, 'ui.dag.page')

  const missing = spawnSync(process.execPath, [cliPath], {cwd: root, encoding: 'utf8'})
  assert.equal(missing.status, 2)
  assert.deepEqual(JSON.parse(missing.stdout), {ok: false, error: 'QUERY_REQUIRED'})
})
