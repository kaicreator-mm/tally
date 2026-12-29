import {engineeringMigration} from '../../../../apps/tally-host/src/routes/engineering.ts'
// The simulation composition: the five rehearsal stages (spec, review, build, test, deploy) driven
// end to end through the composition's own workflows providers, then the operations chain switched
// through the real operations engine on an arbitrary free port. Real planner, real conversations,
// real dispatch ledger, real Attempts evidence, real git workspaces, one real `node --test` run and
// one real node:http server; only the model is the scripted fixture. The negatives are the point:
// no switch without the OP dispatch the ledger proves, no deployment after a real test failure, no
// implicit restart after a cold reopen.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {openStore,scratchHere} from '../H04/fixtures.mjs'
import {createConversations,CONVERSATIONS} from '../../../../apps/tally-host/src/conversations/index.ts'
import {DISPATCH} from '../../../../apps/tally-host/src/dispatch/index.ts'
import {PLANNING} from '../../../../apps/tally-host/src/planning/index.ts'
import {ATTEMPTS,createAttempts,createFileObjects} from '../../../../apps/tally-host/src/attempts/index.ts'
import {OPERATIONS_RUNTIME} from '../../../../apps/tally-host/src/operations-runtime/index.ts'
import {bindWorkflow} from '../../../../apps/tally-host/src/routes/workflow.ts'
import {targetKey} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {createSimulationComposition} from '../../../../apps/tally-host/src/simulation-project/composition.ts'
import {fakeModel,specEnvelopeText,implEnvelopeText,validFiles} from './fixtures.mjs'

const MIGRATIONS=[...CONVERSATIONS,...PLANNING,...DISPATCH,engineeringMigration,...ATTEMPTS,...OPERATIONS_RUNTIME]

// A scripted scenario: one store, one archive, one composition over a runDir under the scratch
// directory, and a conversations service able to mint one REQUESTED checkpoint per planned task.
async function scenario(t,{replies,versionId='v1'}={}){
  const dir=scratchHere();t.after(dir.remove)
  const {store}=await openStore(dir.directory,MIGRATIONS)
  const archive=createAttempts({store,clock:{now:()=>new Date().toISOString()},log:{write(){}},
    projects:{access:async()=>'write',versions:async()=>[{versionId,canonicalVersion:'v1'}],
      find:async()=>null},
    objects:createFileObjects(dir.directory)})
  const composition=createSimulationComposition({store,attempts:archive,
    runRoot:join(dir.directory,'runs'),serve:{host:'127.0.0.1',port:0},
    model:fakeModel(replies??[]),healthTimeoutMs:3000,windowSec:1,approvalTtlMs:60000})
  const scope={projectId:'orders',versionId}
  const revision={value:null}
  const chat=createConversations(store,{now:()=>1000,access:()=>({allowedFields:[],revision:revision.value,
    graphExists:true,blocked:false,deleted:false,frozen:false,notesOnly:false})})
  const makeRequest=(node,taskId,targetRevision)=>{
    const actor=taskId==='QA'?'bob':'alice'
    const fresh=chat.read(actor,chat.getOrCreate(actor,{kind:'TASK',key:node.key}).id)
    const through=fresh.last+1
    revision.value=targetRevision
    chat.append(actor,fresh.id,fresh.last,{schemaVersion:1,clientMessageId:'line-'+taskId+'-'+through,
      event:{kind:'text',text:taskId==='QA'?'ACCEPT '+describe().build.digest:'run '+taskId}})
    const c=chat.complete(actor,fresh.id,{commandId:'done-'+taskId+'-'+through,
      expectedRevision:fresh.revision+1,expectedCheckpoint:fresh.checkpoint,throughSeq:through,
      formPatch:{},targetRevision:revision.value})
    revision.value=targetRevision
    return c.request.requestId
  }
  // One frozen plan per phase, reused across calls: draft through the composition's own providers,
  // an independent reviewer freezes it, and each named node runs once through the simulate branch.
  const stage=phase=>{
    const ctx={actor:'alice',projectId:'orders',versionId,phase}
    const services=composition.workflows(ctx)
    assert.ok(services,phase+' must provide workflow services from real artifacts')
    const owner=bindWorkflow(store,archive,ctx,services)
    let plan=owner.planner.read()
    if(!plan){
      const draft=owner.propose()
      assert.ok(draft.graph,phase+' must propose a graph from proposePhase')
      owner.planner.draftGraph(draft.graph,services.rules())
      const other=composition.workflows({...ctx,actor:'bob'})
      const reviewer=bindWorkflow(store,archive,{...ctx,actor:'bob'},other)
      reviewer.planner.review(owner.planner.read().digest,'independent simulation review')
      reviewer.planner.approve(owner.planner.read().digest,'approved for simulation')
      reviewer.planner.freezeGraph(owner.planner.read().digest)
      plan=owner.planner.read()
    }
    assert.equal(plan.frozen,true,phase+' plan frozen')
    const graph=plan.graph
    const mint=taskId=>{
      const node=graph.nodes.find(n=>n.key.taskId===taskId)
      assert.ok(node,'planned node '+taskId)
      return makeRequest(node,taskId,graph.revision)
    }
    const runId=async(taskId,id,expect='CHANGED')=>{
      const reviewer={...ctx,actor:'bob'}
      const runner=taskId==='QA'?bindWorkflow(store,archive,reviewer,composition.workflows(reviewer)):owner
      const out=await runner.run(id)
      assert.equal(out.state,expect,
        taskId+' expected '+expect+' got '+out.state+': '+(out.reasons??[]).join(','))
      return out
    }
    const runTask=async(taskId,expect='CHANGED')=>runId(taskId,mint(taskId),expect)
    const run=async(tasks,expectations={})=>{
      const results={},requests={}
      for(const taskId of tasks){
        const id=mint(taskId)
        requests[taskId]=id
        results[taskId]=(await runId(taskId,id,expectations[taskId]??'CHANGED')).state
      }
      return {results,requests}
    }
    return {plan,graph,preview:()=>owner.simulate.preview(),mint,runId,runTask,run}
  }
  const describe=()=>composition.describe(scope)[0]
  const stopServer=async()=>await composition.stop(scope)
  return {dir,store,archive,composition,chat,stage,describe,stopServer,scope}
}
const switchRows=(store,pin)=>store.select('SELECT action,result FROM switches WHERE pin=?',[pin],3)
const allSwitches=store=>store.select('SELECT pin,action FROM switches',[],10)
const lastHealth=(store,pin)=>store.select(
  'SELECT state FROM health_log WHERE pin=? ORDER BY seq DESC LIMIT 1',[pin],1)[0]?.state
const FIVE=[['requirements',['PRD']],['architecture',['ARCH']],
  ['implementation',['D1','IT']],['testing',['Q1','Q2','Q3','QA']]]

test('five rehearsal stages and the operations chain run through the composition to a free port',
async t=>{
  const s=await scenario(t,{replies:[specEnvelopeText(),implEnvelopeText(validFiles())]})
  const {composition,describe}=s
  // Requirements: PRD spends the first model call; the spec lands in the persistent runDir.
  await s.stage('requirements').run(['PRD'])
  assert.equal(describe().phase,'REVIEW')
  assert.equal(describe().modelCalls,1)
  assert.match(describe().runDir,/runs[\\/]+orders[\\/]+v1$/,'runDir is stable per projectId/versionId')
  // Architecture: deterministic review, no model involvement.
  await s.stage('architecture').run(['ARCH'])
  assert.equal(describe().phase,'BUILD')
  assert.equal(describe().modelCalls,1)
  // D1 spends the second model call. IT verifies the actual built modules.
  await s.stage('implementation').run(['D1','IT'])
  assert.equal(describe().phase,'TEST')
  assert.equal(describe().modelCalls,2)
  // Testing: one real `node --test` process decides Q1; the verify nodes read the same evidence.
  await s.stage('testing').run(['Q1','Q2','Q3','QA'])
  assert.equal(describe().phase,'DEPLOY')
  assert.equal(describe().test.ok,true)
  assert.equal(describe().test.exitCode,0)
  assert.equal(describe().testedAttempt,1)
  assert.ok((describe().test.passCount??0)>=1)
  // Operations: O1/O2 verify the real build, O3 the tested one, OP pins it, SWITCH serves through
  // the operations engine, HEALTH observes through it.
  await s.stage('operations').run(['O1','O2','O3','OP','SWITCH','HEALTH'])
  assert.equal(describe().phase,'DONE')
  const pin=describe().deployedPin
  assert.match(pin,/^[0-9a-f]{16}$/)
  const manifest=JSON.parse(readFileSync(join(describe().runDir,'04-deploy',pin,'manifest.json'),'utf8'))
  assert.equal(manifest.pin,pin)
  // The deployment binding the routes would consume: the operations staging pin (a stable digest of
  // the real staging facts), and the snapshot the switch route compares against.
  const binding=composition.deployment('alice',s.scope)
  const opsPin=binding.pin
  assert.match(opsPin,/^[0-9a-f]{64}$/)
  assert.equal(binding.snapshot.pin,opsPin)
  assert.equal(binding.snapshot.commit,describe().build.commit)
  assert.equal(binding.snapshot.tree,describe().build.tree)
  // The switch is journalled by the engine, never a silent serveStart: one OBSERVED row whose
  // readback actual equals the desired artifact digest.
  const rows=switchRows(s.store,opsPin)
  assert.equal(rows.length,1)
  assert.equal(rows[0].action,'switch')
  const seen=JSON.parse(rows[0].result)
  assert.equal(seen.actual,seen.desired)
  assert.equal(seen.desired,describe().deployment.manifestSha256)
  // The rehearsal serves on the bound ephemeral port: any free LAN port, never the pinned 200.
  const server=describe().server
  assert.equal(server.running,true)
  assert.ok(Number.isInteger(server.port)&&server.port>0&&server.port!==200,'free port, got '+server.port)
  assert.equal(server.pin,pin)
  // HEALTH reported through observeHealth: the journal holds a real HEALTHY row for the pin.
  assert.equal(lastHealth(s.store,opsPin),'HEALTHY')
  // The runtime read model reports the real live state.
  const report=await composition.runtime({actor:'alice',...s.scope,phase:'operations'})
  assert.equal(report.value.runtime.checks[0].healthy,true)
  assert.equal(report.value.release.eligible,true)
  assert.equal(report.value.release.staged,true)
  assert.equal(report.value.release.independent,true)
  assert.equal(report.value.release.candidate,pin)
  assert.ok(report.value.runtime.live.includes(pin))
  // The model spoke exactly twice in the whole journey, and only while nodes executed.
  assert.equal(describe().modelCalls,2)
  // Specifications are the real spec bytes; a review decision exists only after the real review.
  const design=await composition.specifications({actor:'alice',...s.scope,phase:'requirements'})
  assert.match(design.value.list[0].content,/## 需求/)
  assert.equal(design.value.list[0].review,null)
  await s.stopServer()
})

test('without an OP dispatch there is no switch: the ledger is the only authority',async t=>{
  const s=await scenario(t,{replies:[specEnvelopeText(),implEnvelopeText(validFiles())]})
  const {composition,describe}=s
  for(const [phase,tasks,expectations] of [
    ...FIVE.map(([p,ts])=>[p,ts,{}]),
    ['operations',['O1','O2','O3'],{}],
  ])await s.stage(phase).run(tasks,expectations)
  // The plan gates the chain: with the requests minted but unrun, OP is ready while the whole
  // switch chain after it waits for a terminal OP dispatch.
  const ops=s.stage('operations')
  const opRequest=ops.mint('OP'),switchRequest=ops.mint('SWITCH'),healthRequest=ops.mint('HEALTH')
  const gaps=ops.preview()
  assert.equal(gaps.OP.ready,true)
  assert.equal(gaps.OP.requestId,opRequest)
  assert.deepEqual(gaps.SWITCH.gaps,['DEPENDENCIES'])
  assert.deepEqual(gaps.HEALTH.gaps,['DEPENDENCIES'])
  // No deployment exists, so the public switch refuses before anything is authorized or served.
  const refused=await composition.switchOn('alice',s.scope)
  assert.equal(refused.ok,false)
  assert.equal(refused.state,'REFUSED')
  assert.deepEqual(allSwitches(s.store),[])
  assert.notEqual(describe().server?.running,true)
  // After a real OP dispatch the pin exists — and still the ledger decides: a row that says
  // otherwise revokes the authority even though the deployment is right there.
  await ops.runId('OP',opRequest)
  assert.equal(describe().phase,'DONE')
  const pin=describe().deployedPin
  assert.match(pin,/^[0-9a-f]{16}$/)
  const opsPin=composition.deployment('alice',s.scope).pin
  const row=()=>s.store.select(
    "SELECT o.request AS id,o.body AS body FROM chat_thread t JOIN chat_outbox o ON o.thread=t.id AND o.round=t.round "+
    "WHERE t.target_key=? AND t.last=t.checkpoint",
    [targetKey({kind:'TASK',key:{projectId:'orders',versionId:'v1',phase:'operations',taskId:'OP'}})],10)
  // flip the recorded OP state without touching anything else
  const flip=async state=>{
    const current=row()[0]
    assert.ok(current,'the OP request row exists')
    s.store.transact(s.store.snapshot().revision,tx=>tx.run(
      'UPDATE dispatch_requests SET body=json_set(body,\'$.state\',?) WHERE id=?',[state,current.id]))
  }
  await flip('FAILED')
  const unauthorized=await composition.switchOn('alice',s.scope)
  assert.equal(unauthorized.ok,false)
  assert.ok(unauthorized.reasons.includes('OP_NOT_CHANGED'),unauthorized.reasons.join(','))
  assert.deepEqual(allSwitches(s.store),[])
  assert.notEqual(describe().server?.running,true,'no server behind a refused authorization')
  // Restore the true ledger state: the same call now goes through the engine and is observed.
  await flip('CHANGED')
  const ok=await composition.switchOn('alice',s.scope)
  assert.equal(ok.ok,true,ok.reasons.join(','))
  assert.equal(ok.state,'OBSERVED')
  assert.equal(ok.pin,opsPin)
  assert.equal(switchRows(s.store,opsPin)[0].action,'switch')
  assert.equal(describe().server.running,true)
  assert.equal(ok.actual.length,64,'the readback names the served artifact digest')
  // HEALTH observes through the engine only after the real wait and a real byte comparison.
  const health=await composition.observeHealth(s.scope)
  assert.equal(health.ok,true)
  assert.equal(health.state,'HEALTHY')
  assert.equal(lastHealth(s.store,opsPin),'HEALTHY')
  await s.stopServer()
})

test('a real test failure leaves no deployment and no operations plan',async t=>{
  const broken=String.raw`export function ordersToCsv(rows){return 'not,a,real,export\r\n'}`
  const s=await scenario(t,{replies:[specEnvelopeText(),implEnvelopeText(validFiles({'csv.js':broken}))]})
  const {composition,describe}=s
  for(const [phase,tasks,expectations] of [
    ...FIVE.map(([p,ts])=>[p,p==='testing'?['Q1']:ts,p==='testing'?{Q1:'FAILED'}:{}]),
  ])await s.stage(phase).run(tasks,expectations)
  // Q1 runs the real process; the exit code alone decides, and it decides against.
  const test=describe().test
  assert.equal(test.ok,false)
  assert.notEqual(test.exitCode,0)
  assert.equal(test.fixedIntact,true,'the host acceptance file survived the run')
  assert.equal(describe().phase,'BUILD','a failed TEST sends the rehearsal back to BUILD')
  // The operations phase cannot even be planned: no verified accepted artifact exists.
  assert.equal(composition.workflows({actor:'alice',...s.scope,phase:'operations'}),null)
  // The adapter refuses the deploy node for the same reason, with reasons rather than a fake pass.
  const op=await composition.adapter(s.scope).run({taskId:'OP',goal:'deploy'})
  assert.equal(op.state,'FAILED')
  assert.ok(op.reasons.includes('NOT_ACCEPTED'),op.reasons.join(','))
  // No deployment binding, no pin, and the runtime read model says so honestly.
  assert.equal(describe().deployedPin,null)
  assert.equal(composition.deployment('alice',s.scope),null)
  const report=await composition.runtime({actor:'alice',...s.scope,phase:'operations'})
  assert.equal(report.value.release.eligible,false)
  assert.equal(report.value.release.staged,false)
  assert.equal(report.value.release.unknown,true)
  // Evidence rows carry the real exit code, and a failed row is never acceptance-requested.
  const rows=await composition.evidence({actor:'alice',...s.scope,phase:'testing'})
  assert.equal(rows.value.length,1)
  assert.equal(rows.value[0].state,'failed')
  assert.match(rows.value[0].actual,/exitCode=(?!0\b)/)
  const failed=rows.value[0]
  const refuse=await composition.decideEvidence({actor:'alice',...s.scope,phase:'testing'},
    {row:failed,action:'requestAcceptance',reason:'accept the failed run'})
  assert.equal(refuse.value,false,'a failed run is never acceptance-requested')
  const returned=await composition.decideEvidence({actor:'alice',...s.scope,phase:'testing'},
    {row:failed,action:'return',reason:'back to build'})
  assert.equal(returned.value,true)
  const after=await composition.evidence({actor:'alice',...s.scope,phase:'testing'})
  assert.equal(after.value[0].qa,'returned')
})

test('a cold reopen restores the deployed rehearsal without restarting it; resume is explicit',
async t=>{
  const s=await scenario(t,{replies:[specEnvelopeText(),implEnvelopeText(validFiles())]})
  const {composition,describe}=s
  for(const [phase,tasks,expectations] of [
    ...FIVE.map(([p,ts])=>[p,ts,{}]),
    ['operations',['O1','O2','O3','OP'],{}],
  ])await s.stage(phase).run(tasks,expectations)
  const pin=describe().deployedPin
  // Explicit stop of the composition's own server (nothing is serving yet: an honest no-op).
  const stopped=await composition.stop(s.scope)
  assert.equal(stopped.ok,true)
  assert.equal(stopped.stopped.length,0)
  // Cold reopen: a second composition over the same runRoot restores every fact from disk.
  const reopened=createSimulationComposition({store:s.store,attempts:s.archive,
    runRoot:join(s.dir.directory,'runs'),serve:{host:'127.0.0.1',port:0},model:fakeModel([]),
    healthTimeoutMs:3000,windowSec:1})
  const cold=reopened.describe(s.scope)[0]
  assert.equal(cold.available,true)
  assert.equal(cold.phase,'DONE')
  assert.equal(cold.deployedPin,pin)
  assert.equal(cold.attempts,1)
  assert.equal(cold.testedAttempt,1)
  assert.notEqual(cold.server?.running,true,'a cold open never auto-starts the server')
  assert.equal(cold.modelCalls,0,'the restored rehearsal spends no model call')
  // The runtime read model tells the truth while nothing is served.
  const down=await reopened.runtime({actor:'alice',...s.scope,phase:'operations'})
  assert.equal(down.value.runtime.checks[0].healthy,false)
  const preview=reopened.inspect({actor:'alice',...s.scope,phase:'operations'},'recover')
  assert.equal(preview.value.digest,reopened.deployment('alice',s.scope).pin)
  assert.ok(preview.value.effects.some(x=>x.includes(pin)))
  assert.notEqual(reopened.describe(s.scope)[0].server?.running,true,'inspection has no side effects')
  // Resume is the explicit door back: one server, a fresh free port, the same pin.
  const up=await reopened.resume({actor:'alice',...s.scope})
  assert.equal(up.ok,true,up.reasons.join(','))
  assert.ok(Number.isInteger(up.port)&&up.port>0&&up.port!==200,'fresh free port, got '+up.port)
  assert.equal(up.pin,pin)
  const live=await reopened.runtime({actor:'alice',...s.scope,phase:'operations'})
  assert.equal(live.value.runtime.checks[0].healthy,true)
  assert.ok(live.value.runtime.live.includes(String(up.port)))
  // A second resume refuses instead of silently restarting or double-binding.
  const again=await reopened.resume({actor:'alice',...s.scope})
  assert.equal(again.ok,false)
  assert.deepEqual(again.reasons,['ALREADY_RUNNING'])
  // A scope with no deployment has nothing to resume.
  const other=await reopened.resume({actor:'alice',projectId:'orders',versionId:'v2'})
  assert.equal(other.ok,false)
  assert.ok(other.reasons.includes('NOT_DEPLOYED'))
  await reopened.stop()
  // Tampered pins refuse to restore at all: the cold open is verified, not trusted.
  const manifestPath=join(describe().runDir,'04-deploy',pin,'index.html')
  const bytes=readFileSync(manifestPath,'utf8')
  writeFileSync(manifestPath,bytes+'<!-- tampered -->\n')
  const hardened=createSimulationComposition({store:s.store,attempts:s.archive,
    runRoot:join(s.dir.directory,'runs'),serve:{host:'127.0.0.1',port:0},model:fakeModel([])})
  const refused=hardened.describe(s.scope)[0]
  assert.equal(refused.available,false)
  assert.ok(refused.reasons.some(r=>r.startsWith('DEPLOYMENT_UNVERIFIABLE')),refused.reasons.join(','))
})

test('neither missing IT nor Q1 alone nor an edited workspace unlocks a deployment',async t=>{
 const s=await scenario(t,{replies:[specEnvelopeText(),implEnvelopeText(validFiles())]})
 const ready=phase=>s.composition.workflows({actor:'alice',...s.scope,phase})
 await s.stage('requirements').run(['PRD'])
 await s.stage('architecture').run(['ARCH'])
 const impl=s.stage('implementation')
 await impl.run(['D1'])
 assert.equal(ready('testing'),null)
 await impl.run(['IT'])
 const qa=s.stage('testing')
 await qa.run(['Q1'])
 assert.equal(ready('operations'),null)
 const status=async()=>(await s.composition.runtime({...s.scope,actor:'alice',phase:'operations'})).value.release
 assert.equal((await status()).independent,false)
 await qa.run(['Q2','Q3'])
 assert.equal(ready('operations'),null)
 await qa.run(['QA'])
 const ops=s.stage('operations')
 await ops.run(['O1','O2','O3'])
 const file=join(s.describe().build.workspace,'styles.css')
 writeFileSync(file,readFileSync(file,'utf8')+'\n/* untested edit */\n')
 await ops.run(['OP'],{OP:'FAILED'})
 assert.equal((await status()).eligible,false)
 assert.equal(s.describe().deployedPin,null)
})

test('retry receives actual failed checks and keeps first evidence attached to first candidate',async t=>{
 const calls=[]
 const broken="export function ordersToCsv(rows){return 'wrong'}"
 const s=await scenario(t,{replies:[specEnvelopeText(),q=>{calls.push(q);return implEnvelopeText(validFiles({'csv.js':broken}))},
  q=>{calls.push(q);return implEnvelopeText(validFiles())}]})
 await s.stage('requirements').run(['PRD'])
 await s.stage('architecture').run(['ARCH'])
 const impl=s.stage('implementation')
 await impl.run(['D1','IT'])
 const qa=s.stage('testing')
 await qa.run(['Q1'],{Q1:'FAILED'})
 const b=s.describe().build
 await impl.run(['D1'])
 assert.notDeepEqual(calls[0],calls[1])
 assert.match(calls[1].user,/SIM-01 BOM/)
 assert.ok(calls[1].user.includes(b.digest))
 assert.ok(calls[1].user.includes(s.describe().test.tapSha256))
 const rows=(await s.composition.evidence({actor:'alice',...s.scope,phase:'testing'})).value
 assert.equal(rows[0].candidate,b.digest)
 assert.notEqual(rows[0].candidate,s.describe().build.digest)
 assert.equal(rows[0].state,'failed')
 assert.equal(s.composition.workflows({actor:'alice',...s.scope,phase:'testing'}),null)
})
