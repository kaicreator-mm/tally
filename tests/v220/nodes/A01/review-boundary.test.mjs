import test from 'node:test'
import assert from 'node:assert/strict'
import {scanSource} from '../../../../scripts/v220/runtime-gate.mjs'
for(const source of [
  "import {x} from '\\x40kaicreator/domain-harness/foo'",
  "const pattern='src/**';\nimport {x} from '@kaicreator/domain-harness/foo';\n/* done */",
  "import {x} from // module\n '@kaicreator/domain-harness/foo'",
])test('detect deep import after '+source.slice(0,12),()=>{
  assert.ok(scanSource(source,'root').some(f=>f.rule==='OLD_OR_DEEP_IMPORT'))
})
