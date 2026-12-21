import test from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {verify} from '../../../../scripts/v220/verify.mjs'
import {checkBytes} from '../../../../scripts/v220/sdk-digest.mjs'
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'tally dispatch '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const path=join(dir,'tests/v220/nodes/V01')
  mkdirSync(path,{recursive:true})
  return {dir,file:join(path,'fixture.test.mjs')}
}
test('unknown or empty cannot pass',t=>{
  const {dir}=fixture(t)
  for(const id of ['../V01','A01 & echo X','__proto__','U1']) assert.equal(verify(id,dir).reason,'UNKNOWN_TASK')
  assert.equal(verify('V01',dir).reason,'NO_TESTS')
})
for(const [code,reason] of [
  ['','EMPTY_FILE'],["test('one',()=>{})",'SOURCE_CHECKS_PASSED'],
  ["test('failure',()=>{throw Error('expected negative fixture')})",'TEST_FAILED'],
  ["test.skip('skip',()=>{})",'INCOMPLETE'],["test.todo('todo')",'INCOMPLETE']
]) test(reason+' '+code.slice(0,10),t=>{
  const {dir,file}=fixture(t)
  writeFileSync(file,"import test from 'node:test';"+code)
  const r=verify('V01',dir)
  assert.equal(r.reason,reason)
  if(reason==='SOURCE_CHECKS_PASSED')assert.deepEqual([r.exitCode,r.discovered,r.passed],[0,1,1])
  else assert.notEqual(r.exitCode,0)
})
test('spawn failure and SDK negative inputs',t=>{
  const {dir,file}=fixture(t)
  writeFileSync(file,'bad')
  assert.equal(verify('V01',dir,join(dir,'missing')).reason,'START_FAILED')
  assert.throws(()=>checkBytes('archive',file),/SIZE_OR_TYPE/)
  assert.throws(()=>checkBytes('core',file),/DIGEST_MISMATCH/)
  writeFileSync(file,Buffer.alloc(1521910))
  assert.throws(()=>checkBytes('archive',file),/DIGEST_MISMATCH/)
})
