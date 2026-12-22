import test from 'node:test'
import assert from 'node:assert/strict'
import {scanSource} from '../../../../scripts/v220/runtime-gate.mjs'

test('module specifiers separated by comments are still checked',()=>{
  const source="import {x} from /* module */ '@kaicreator/domain-harness/foo'"
  assert.ok(scanSource(source,'root').some(f=>f.rule==='OLD_OR_DEEP_IMPORT'))
})
