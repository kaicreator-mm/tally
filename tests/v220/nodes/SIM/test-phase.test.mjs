// TEST phase: one real `node --test` child runs the fixed host acceptance plus the model's own
// csv.test.mjs. The child's exit code alone decides; the fixed file's digest is pinned around the
// run and the TAP output must prove every fixed test executed.
import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {validFiles,fullProject,deployedProject} from './fixtures.mjs'
import {fixedAcceptancePath} from '../../../../apps/tally-host/src/simulation-project/index.ts'
import {createHash} from 'node:crypto'
const sha=b=>createHash('sha256').update(b).digest('hex')

// Syntactically valid but semantically wrong: joins with bare LF instead of CRLF.
const BROKEN_CSV_JS=String.raw`export function ordersToCsv(rows){
  if(!Array.isArray(rows)||rows.length===0)return '\uFEFF'
  const header=Object.keys(rows[0])
  return '\uFEFF'+[header.join(','),...rows.map(r=>Object.values(r).join(','))].join('\n')
}
`

test('fixed acceptance exists outside any model workspace and covers the CSV contract',()=>{
  const p=fixedAcceptancePath()
  assert.ok(existsSync(p))
  const content=readFileSync(p,'utf8')
  for(const name of ['SIM-01 BOM','SIM-02 CRLF','SIM-03 comma','SIM-04 quote doubling','SIM-05 embedded newline',
    'SIM-06 full rows and columns','SIM-07 empty input','SIM-08 numbers','SIM-09 browser download bytes']){
    assert.ok(content.includes(name),'fixed acceptance must include '+name)
  }
})

test('a good implementation passes: exit code 0, fixed tests ran, digest pinned equal',async t=>{
  const {sim}=await fullProject(t)
  const impl=await sim.implement({files:validFiles()})
  assert.equal(impl.ok,true)
  const result=await sim.runTests()
  assert.equal(result.ok,true,result.reasons?.join(','))
  assert.equal(result.artifacts.exitCode,0)
  assert.equal(result.artifacts.fixedIntact,true)
  assert.equal(result.artifacts.fixedSha256Before,result.artifacts.fixedSha256After)
  assert.equal(result.artifacts.missingFixedNames.length,0)
  assert.equal(result.artifacts.fixedNamesFound.length,9)
  assert.ok(result.artifacts.passCount>=9,'fixed tests plus the model test must have passed')
  assert.equal(result.artifacts.failCount,0)
  assert.equal(sim.state().phase,'DEPLOY')
  const log=join(sim.state().runDir,'03-test','attempt-1.tap.log')
  assert.ok(existsSync(log))
  assert.equal(sha(readFileSync(log)),result.artifacts.tapSha256)
})

test('a broken csv.js fails through the process exit code, not host opinion',async t=>{
  const broken=validFiles({'csv.js':BROKEN_CSV_JS})
  const {sim}=await fullProject(t)
  const impl=await sim.implement({files:broken})
  assert.equal(impl.ok,true,'the static gate cannot catch semantic bugs')
  const result=await sim.runTests()
  assert.equal(result.ok,false)
  assert.notEqual(result.artifacts.exitCode,0)
  assert.ok(result.artifacts.failCount>=1)
  assert.ok(result.artifacts.fixedNamesFound.length>0,'fixed tests still ran')
  assert.equal(sim.state().phase,'BUILD','failed tests send the run back to BUILD')
  assert.ok(sim.events().some(e=>e.phase==='TEST'&&e.ok===false))
})

test('a model test that fails its own assertion also fails the run',async t=>{
  const lying=validFiles({'csv.test.mjs':`import test from 'node:test'
import assert from 'node:assert/strict'
import {ordersToCsv} from './csv.js'
test('project: wrong expectation',()=>{
  assert.equal(ordersToCsv([]),'no BOM at all')
})
`})
  const {sim}=await fullProject(t)
  await sim.implement({files:lying})
  const result=await sim.runTests()
  assert.equal(result.ok,false)
  assert.notEqual(result.artifacts.exitCode,0)
  assert.equal(sim.state().phase,'BUILD')
})

test('a crashing csv.test.mjs (throws while loading) fails the run and keeps evidence',async t=>{
  const crash=validFiles({'csv.test.mjs':`import test from 'node:test'
import {ordersToCsv} from './csv.js'
throw new Error('boom during import')
test('never registered',()=>{})
`})
  const {sim}=await fullProject(t)
  const impl=await sim.implement({files:crash})
  assert.equal(impl.ok,true,'an importing-only crash passes the static gate')
  const result=await sim.runTests()
  assert.equal(result.ok,false)
  assert.notEqual(result.artifacts.exitCode,0)
  assert.equal(sim.state().phase,'BUILD')
  const log=join(sim.state().runDir,'03-test','attempt-1.tap.log')
  assert.ok(existsSync(log))
})

test('fix cycle: after a failed test a second attempt can pass and reach DONE',async t=>{
  const broken=validFiles({'csv.js':BROKEN_CSV_JS})
  const {sim}=await fullProject(t)
  const first=await sim.implement({files:broken})
  assert.equal(first.ok,true)
  const failed=await sim.runTests()
  assert.equal(failed.ok,false)
  const fixed=await sim.implement({files:validFiles()})
  assert.equal(fixed.ok,true)
  const passed=await sim.runTests()
  assert.equal(passed.ok,true,passed.reasons?.join(','))
  assert.equal(passed.artifacts.attempt,2)
  const done=sim.deploy()
  assert.equal(done.ok,true,done.reasons?.join(','))
  assert.equal(sim.state().phase,'DONE')
})

test('the deployed end state serves bytes matching the manifest and a real health pin',async t=>{
  const {sim,pin}=await deployedProject(t)
  const started=await sim.serveStart({host:'127.0.0.1',port:0})
  assert.equal(started.ok,true,started.reasons?.join(','))
  const healthy=await sim.waitUntilHealthy({timeoutMs:5000,intervalMs:100})
  assert.equal(healthy.ok,true,healthy.reasons?.join(','))
  assert.equal(healthy.pin,pin)
  const served=await sim.verifyServed()
  assert.equal(served.ok,true,served.reasons?.join(','))
  assert.equal(served.checked,4)
  await sim.serveStop()
})
