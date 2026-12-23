// SPEC and REVIEW phases: the model answers through the injected port; the host parses, bounds and
// digests the reply, persists artifacts and re-validates them independently. A model that declares
// itself passing never changes any verdict.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {fakeModel,specEnvelopeText,tmpRun,SPEC_TITLE,SPEC_REQUIREMENTS} from './fixtures.mjs'
import {createSimulationProject} from '../../../../apps/tally-host/src/simulation-project/index.ts'
import {parseSpecEnvelope} from '../../../../apps/tally-host/src/simulation-project/index.ts'

const sha=b=>createHash('sha256').update(b).digest('hex')

async function started(t,model){
  const runDir=tmpRun(t,'spec')
  const sim=createSimulationProject({model,runDir})
  return {sim,runDir}
}

test('spec phase turns the model reply into structured markdown and acceptance, recorded with id/model/digests',async t=>{
  const model=fakeModel([specEnvelopeText(),specEnvelopeText()])
  const {sim,runDir}=await started(t,model)
  assert.equal(sim.state().phase,'SPEC')
  const spec=await sim.generateSpec({title:SPEC_TITLE,requirements:SPEC_REQUIREMENTS})
  assert.equal(spec.ok,true,spec.reasons?.join(','))
  assert.equal(spec.artifacts.acceptanceCount,4)
  assert.equal(spec.artifacts.responseId,'resp-fixture-1')
  assert.equal(spec.artifacts.model,'fixture-model')
  // The prompt asked for the required sections and the acceptance ids travel into it.
  assert.ok(model.calls[0].user.includes('## 需求'))
  assert.ok(model.calls[0].system.includes('无权判定'))
  // Artifacts persist with digests that match what the phase recorded.
  const markdown=readFileSync(join(runDir,'01-spec','spec.md'))
  const acceptance=readFileSync(join(runDir,'01-spec','acceptance.json'),'utf8')
  const response=JSON.parse(readFileSync(join(runDir,'01-spec','response.json'),'utf8'))
  assert.equal(sha(markdown),spec.artifacts.specSha256)
  assert.equal(sha(acceptance.trim()),spec.artifacts.acceptanceSha256)
  assert.equal(response.rawSha256,spec.artifacts.rawSha256)
  assert.deepEqual(response.id,'resp-fixture-1')
  assert.equal(sim.state().phase,'REVIEW')
})

test('a model that declares success inside its reply is still judged by schema alone',async t=>{
  const model=fakeModel([specEnvelopeText({status:'PASSED',passed:true,verdict:'all good'})])
  const {sim}=await started(t,model)
  const spec=await sim.generateSpec({title:SPEC_TITLE,requirements:SPEC_REQUIREMENTS})
  // The envelope carries self-verdict keys; the host refuses to even read them.
  assert.equal(spec.ok,false)
  assert.ok(spec.reasons.includes('ENVELOPE_CARRIES_SELF_VERDICT'))
  assert.equal(sim.state().phase,'SPEC','a rejected reply cannot advance the machine')
  // Same for a self-reported pass inside acceptance items.
  const sneaky=JSON.stringify({markdown:'# x\n\n## 需求\na\n\n## 架构\nb\n\n## 验收\nc',
    acceptance:[{id:'TS-01',title:'t',detail:'d',passed:true}]})
  const model2=fakeModel([sneaky])
  const sim2=createSimulationProject({model:model2,runDir:tmpRun(t,'spec2')})
  const r3=await sim2.generateSpec({title:SPEC_TITLE,requirements:SPEC_REQUIREMENTS})
  assert.equal(r3.ok,false)
  assert.ok(r3.reasons.includes('ACCEPTANCE_ITEM_BAD_SHAPE'))
})

test('bad envelopes are rejected with reasons and never advance the phase',async t=>{
  const cases=[
    ['not json','totally not json'],
    ['array envelope','[1,2,3]'],
    ['missing acceptance',JSON.stringify({markdown:'# 订单\n\n## 需求\nx\n\n## 架构\ny\n\n## 验收\nz'})],
    ['missing section',JSON.stringify({markdown:'# x\nno headings here',acceptance:[{id:'TS-01',title:'t',detail:'d'}]})],
    ['bad acceptance id',JSON.stringify({markdown:'# x\n\n## 需求\na\n\n## 架构\nb\n\n## 验收\nc',
      acceptance:[{id:'case-1',title:'t',detail:'d'}]})],
    ['duplicate ids',JSON.stringify({markdown:'# x\n\n## 需求\na\n\n## 架构\nb\n\n## 验收\nc',
      acceptance:[{id:'TS-01',title:'t',detail:'d'},{id:'TS-01',title:'u',detail:'e'}]})],
  ]
  for(const [label,text] of cases){
    const {sim}=await started(t,fakeModel([text]))
    const r=await sim.generateSpec({title:SPEC_TITLE,requirements:SPEC_REQUIREMENTS})
    assert.equal(r.ok,false,label+' must fail')
    assert.equal(sim.state().phase,'SPEC',label+' must not advance')
    const last=sim.events().at(-1)
    assert.equal(last.ok,false,label+' must leave a failed evidence event')
  }
})

test('oversized replies and input are bounded',async t=>{
  const big=JSON.stringify({markdown:'# x\n\n## 需求\n'+'字'.repeat(70_000)+'\n\n## 架构\ny\n\n## 验收\nz',
    acceptance:[{id:'TS-01',title:'t',detail:'d'}]})
  const {sim}=await started(t,fakeModel([big]))
  const r=await sim.generateSpec({title:SPEC_TITLE,requirements:SPEC_REQUIREMENTS})
  assert.equal(r.ok,false)
  assert.ok(r.reasons.some(x=>x.startsWith('SPEC_MARKDOWN')))
  const {sim:sim2}=await started(t,fakeModel([]))
  const badInput=await sim2.generateSpec({title:SPEC_TITLE,requirements:'x'.repeat(9000)})
  assert.equal(badInput.ok,false)
  assert.ok(badInput.reasons.includes('SPEC_INPUT_REQUIREMENTS'))
})

test('a port failure is recorded and retryable, and never fakes success',async t=>{
  const {sim}=await started(t,fakeModel([new Error('socket hang up'),specEnvelopeText()]))
  const first=await sim.generateSpec({title:SPEC_TITLE,requirements:SPEC_REQUIREMENTS})
  assert.equal(first.ok,false)
  assert.ok(first.reasons.includes('MODEL_PORT_ERROR'))
  assert.equal(sim.state().phase,'SPEC')
  const second=await sim.generateSpec({title:SPEC_TITLE,requirements:SPEC_REQUIREMENTS})
  assert.equal(second.ok,true,'a retry with a good reply passes')
  assert.equal(second.artifacts.responseId,'resp-fixture-2')
})

test('review re-validates the persisted artifacts and rejects tampering',async t=>{
  const {sim,runDir}=await fullSpec(t)
  const review=sim.reviewSpec()
  assert.equal(review.ok,true,review.reasons?.join(','))
  assert.equal(sim.state().phase,'BUILD')
  assert.ok(review.artifacts.checks.some(c=>c.name==='acceptance_digest_matches'&&c.ok))
  // Now tamper: rewrite the spec file after review passed; a fresh run must catch the drift.
  const sim2=createSimulationProject({model:fakeModel([specEnvelopeText()]),runDir:tmpRun(t,'tamper')})
  await sim2.generateSpec({title:SPEC_TITLE,requirements:SPEC_REQUIREMENTS})
  const specPath=join(sim2.state().runDir,'01-spec','spec.md')
  const original=readFileSync(specPath,'utf8')
  const {writeFileSync}=await import('node:fs')
  writeFileSync(specPath,original+'\n<!-- smuggled -->\n')
  const r2=sim2.reviewSpec()
  assert.equal(r2.ok,false,'digest drift must fail review')
  assert.ok(r2.reasons.includes('spec_digest_matches'))
  assert.equal(sim2.state().phase,'SPEC','failed review sends the run back to SPEC')
  assert.ok(existsSync(specPath))
})

test('phases cannot be skipped: order is enforced by the machine',async t=>{
  const {sim}=await started(t,fakeModel([specEnvelopeText()]))
  const early=sim.reviewSpec()
  assert.equal(early.ok,false)
  assert.ok(early.reasons.includes('PHASE_EXPECTED:REVIEW'))
  const earlyBuild=await sim.implement({files:{}})
  assert.equal(earlyBuild.ok,false)
  assert.ok(earlyBuild.reasons.includes('PHASE_EXPECTED:BUILD'))
})

async function fullSpec(t){
  const model=fakeModel([specEnvelopeText()])
  const {sim,runDir}=await started(t,model)
  const spec=await sim.generateSpec({title:SPEC_TITLE,requirements:SPEC_REQUIREMENTS})
  assert.equal(spec.ok,true,spec.reasons?.join(','))
  return {sim,runDir}
}
