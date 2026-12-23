// The execution adapter: planned node ids map onto the real operations of one rehearsal project.
// The model answers through the injected port at execution time only; every CHANGED is backed by
// real bytes on disk (spec, review, tap log, manifest, served bytes), every unevidenced node fails
// with reasons, and a repeated node never repeats the model or the machine. Real Git, real
// node --test child processes and real node:http are used; the model is always the scripted fixture.
import test from 'node:test'
import assert from 'node:assert/strict'
import {appendFileSync,existsSync,readdirSync,readFileSync} from 'node:fs'
import {createServer} from 'node:net'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {get} from 'node:http'
import {join} from 'node:path'
import {createSimulationAdapter,SIM_SERVE_DEFAULT} from '../../../../apps/tally-host/src/simulation-project/adapter.ts'
import {fakeModel,specEnvelopeText,implEnvelopeText,validFiles,tmpRun,SPEC_REQUIREMENTS} from './fixtures.mjs'

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const GOAL=SPEC_REQUIREMENTS
async function freePort(){
  const server=createServer().listen(0,'127.0.0.1')
  await once(server,'listening')
  const port=server.address().port
  await new Promise(done=>server.close(done))
  return port
}
const httpGet=(port,path='/')=>new Promise((resolve,reject)=>{
  const req=get({host:'127.0.0.1',port,path,timeout:2000},res=>{
    const chunks=[];res.on('data',c=>chunks.push(c))
    res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(chunks).toString('utf8')}))
  })
  req.on('error',reject);req.on('timeout',()=>{req.destroy();reject(new Error('timeout'))})
})
// Runs one node after another through the adapter and returns every outcome by task id.
async function drive(adapter,ids,goal=GOAL){
  const outcomes={}
  for(const id of ids)outcomes[id]=await adapter.run({taskId:id,goal})
  return outcomes
}
const chainModel=()=>fakeModel([specEnvelopeText(),implEnvelopeText(validFiles())])

test('PRD turns the injected model reply into real spec artifacts, recorded as evidence bytes',async t=>{
  const model=chainModel(),runDir=tmpRun(t,'prd')
  const adapter=createSimulationAdapter({model,runDir})
  const prd=await adapter.run({taskId:'PRD',goal:GOAL})
  assert.equal(prd.ok,true,prd.reasons.join(','))
  assert.equal(prd.state,'CHANGED')
  // Exactly one model call, and the prompt is the host's own bounded rehearsal prompt.
  assert.equal(model.calls.length,1)
  assert.ok(model.calls[0].system.includes('无权判定'))
  assert.ok(model.calls[0].user.includes(GOAL.slice(0,20)))
  // The archived evidence text is exactly the bytes on disk.
  const specItem=prd.evidence.find(x=>x.refId==='sim_spec_md')
  assert.equal(sha(specItem.text),sha(readFileSync(join(runDir,'01-spec','spec.md'))))
  const acceptanceItem=prd.evidence.find(x=>x.refId==='sim_acceptance_json')
  assert.equal(sha(acceptanceItem.text),sha(readFileSync(join(runDir,'01-spec','acceptance.json'),'utf8')))
  const result=JSON.parse(prd.evidence.find(x=>x.refId==='sim_result_json').text)
  assert.equal(result.ok,true)
  assert.equal(adapter.describe().phase,'REVIEW')
  assert.equal(adapter.describe().serve.host,SIM_SERVE_DEFAULT.host)
  assert.equal(adapter.describe().serve.port,SIM_SERVE_DEFAULT.port)
})

test('out-of-order, unevidenced and unknown nodes fail with reasons, never as CHANGED',async t=>{
  const adapter=createSimulationAdapter({model:chainModel(),runDir:tmpRun(t,'order')})
  const early=await adapter.run({taskId:'ARCH',goal:GOAL})
  assert.equal(early.state,'FAILED')
  assert.ok(early.reasons.includes('PHASE_EXPECTED:REVIEW'))
  assert.equal(early.evidence.find(x=>x.refId==='sim_result_json').text.includes('"ok":false'),true)
  const noTest=await adapter.run({taskId:'IT',goal:GOAL})
  assert.equal(noTest.state,'FAILED')
  assert.ok(noTest.reasons.includes('NO_TEST_EVIDENCE'))
  const noBuild=await adapter.run({taskId:'O1',goal:GOAL})
  assert.equal(noBuild.state,'FAILED')
  assert.ok(noBuild.reasons.includes('NO_BUILD_EVIDENCE'))
  const unknown=await adapter.run({taskId:'X9',goal:GOAL})
  assert.equal(unknown.state,'FAILED')
  assert.equal(unknown.reasons[0],'UNSUPPORTED_NODE:X9')
  assert.equal(adapter.describe().phase,'SPEC','nothing above may advance the machine')
})

test('a model that answers with an invalid envelope fails D1 and never writes an attempt',async t=>{
  const model=fakeModel([specEnvelopeText(),JSON.stringify({files:{'evil.js':'delete everything'}}),
    implEnvelopeText(validFiles())])
  const runDir=tmpRun(t,'badimpl')
  const adapter=createSimulationAdapter({model,runDir})
  await drive(adapter,['PRD','ARCH'])
  const bad=await adapter.run({taskId:'D1',goal:GOAL})
  assert.equal(bad.state,'FAILED')
  assert.ok(bad.reasons.length>0,'the host validation reasons travel with the outcome')
  assert.equal(existsSync(join(runDir,'attempts','attempt-1')),false)
  // The machine stayed in BUILD, so a corrected model answer can still pass — with a real commit.
  const good=await adapter.run({taskId:'D1',goal:GOAL})
  assert.equal(good.state,'CHANGED',good.reasons.join(','))
  assert.equal(model.calls.length,3)
  const commit=good.evidence.find(x=>x.kind==='commit')
  assert.match(commit.commit,/^[0-9a-f]{40}$/,'the evidence names the real local git commit')
  assert.equal(existsSync(join(runDir,'attempts','attempt-1','.git')),true)
})

test('the full chain PRD..HEALTH is real end to end: test process, pinned manifest, served bytes',async t=>{
  const port=await freePort()
  const model=chainModel(),runDir=tmpRun(t,'chain')
  const adapter=createSimulationAdapter({model,runDir,serve:{host:'127.0.0.1',port},healthTimeoutMs:3000})
  const outcomes=await drive(adapter,['PRD','ARCH','D1','Q1','OP','SWITCH','HEALTH'])
  for(const [id,out] of Object.entries(outcomes))
    assert.equal(out.state,'CHANGED',id+' must change for the valid fixture: '+out.reasons.join(','))
  // The model spoke once for the spec and once for the implementation — never more.
  assert.equal(model.calls.length,2)
  assert.ok(model.calls[1].user.includes('验收条目'),'the implementation call carries the reviewed acceptance')
  // Q1 evidence: the real TAP log bytes of one real node --test process.
  const tap=outcomes.Q1.evidence.find(x=>x.kind==='log')
  assert.equal(tap.stream,'acceptance');assert.equal(tap.seq,1)
  assert.equal(sha(tap.text),sha(readFileSync(join(runDir,'03-test','attempt-1.tap.log'))))
  assert.ok(tap.text.includes('# pass'),'the TAP log is the real test output')
  // OP evidence: the pinned manifest on disk.
  const manifest=outcomes.OP.evidence.find(x=>x.refId==='sim_manifest_json')
  const parsed=JSON.parse(manifest.text)
  assert.match(parsed.pin,/^[0-9a-f]{16}$/)
  assert.ok(Array.isArray(parsed.files)&&parsed.files.length>0)
  assert.equal(adapter.describe().deployedPin,parsed.pin)
  // SWITCH evidence: the read-back verified every served byte against the manifest.
  assert.equal(outcomes.SWITCH.detail.checked,parsed.files.length)
  assert.equal(outcomes.SWITCH.detail.mismatches,0)
  // HEALTH left the rehearsal serving the pinned copy.
  const health=await httpGet(port,'/healthz')
  assert.equal(health.status,200)
  assert.equal(JSON.parse(health.body).pin,parsed.pin)
  await adapter.project().serveStop()
})

test('repeating a node repeats neither the model nor the machine, at the adapter layer too',async t=>{
  const port=await freePort()
  const model=chainModel(),runDir=tmpRun(t,'repeat')
  const adapter=createSimulationAdapter({model,runDir,serve:{host:'127.0.0.1',port}})
  await drive(adapter,['PRD','ARCH','D1'])
  assert.equal(model.calls.length,2)
  const againPrd=await adapter.run({taskId:'PRD',goal:GOAL})
  assert.equal(againPrd.state,'FAILED','a passed phase refuses to run again')
  assert.ok(againPrd.reasons.includes('PHASE_EXPECTED:SPEC'))
  assert.equal(model.calls.length,2,'no second spec call')
  const attemptsDir=join(runDir,'attempts')
  assert.deepEqual(readdirSync(attemptsDir).sort(),['attempt-1'])
  await drive(adapter,['Q1','OP','SWITCH'])
  const againSwitch=await adapter.run({taskId:'SWITCH',goal:GOAL})
  assert.equal(againSwitch.state,'FAILED','a running server is not silently restarted')
  assert.ok(againSwitch.reasons.includes('ALREADY_RUNNING'))
  assert.equal(model.calls.length,2,'no implementation call anywhere in the repeats')
  await adapter.project().serveStop()
})

test('auxiliary nodes pass only on verified real evidence and drift fails them',async t=>{
  const model=chainModel(),runDir=tmpRun(t,'aux')
  const adapter=createSimulationAdapter({model,runDir,serve:{host:'127.0.0.1',port:await freePort()}})
  await drive(adapter,['PRD','ARCH','D1','Q1','OP'])
  for(const id of ['IT','Q2','Q3','QA','O1','O2','O3','SCRIPTS']){
    const out=await adapter.run({taskId:id,goal:GOAL})
    assert.equal(out.state,'CHANGED',id+' must hold the verified real evidence: '+out.reasons.join(','))
  }
  assert.equal(model.calls.length,2,'auxiliary verification never consults the model')
  // Tamper with the TAP log on disk: the same nodes must now fail their digest check.
  appendFileSync(join(runDir,'03-test','attempt-1.tap.log'),'drift\n')
  for(const id of ['IT','Q2','QA']){
    const out=await adapter.run({taskId:id,goal:GOAL})
    assert.equal(out.state,'FAILED',id+' must notice the drifted evidence')
    assert.ok(out.reasons.includes('TAP_LOG_DIGEST_DRIFT'))
  }
  assert.equal(model.calls.length,2)
})

test('the rehearsal defaults to 0.0.0.0:200 and a drifted directory refuses to reopen',async t=>{
  assert.deepEqual(SIM_SERVE_DEFAULT,{host:'0.0.0.0',port:200})
  const model=chainModel(),runDir=tmpRun(t,'drift')
  const adapter=createSimulationAdapter({model,runDir,serve:{host:'127.0.0.1',port:await freePort()}})
  await drive(adapter,['PRD'])
  appendFileSync(join(runDir,'01-spec','spec.md'),'tampered bytes\n')
  const reopened=createSimulationAdapter({model:fakeModel([]),runDir})
  const out=await reopened.run({taskId:'ARCH',goal:GOAL})
  assert.equal(out.state,'FAILED')
  assert.ok(out.reasons.includes('PROJECT_UNAVAILABLE'))
  assert.ok(reopened.describe().reasons.includes('SPEC_DIGEST_DRIFT'))
  assert.equal(reopened.project(),null,'an unverifiable rehearsal never opens')
  assert.equal(model.calls.length,1,'the drifted reopen must not spend a model call')
})
