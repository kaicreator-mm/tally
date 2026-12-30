import test from 'node:test'
import assert from 'node:assert/strict'
import {createNew} from '../../../../apps/tally-host/src/storage/index.ts'
import {registerMigrations} from '../../../../apps/tally-host/src/routes/index.ts'
import {createConversations} from '../../../../apps/tally-host/src/conversations/index.ts'
import {createAttempts,createFileObjects} from '../../../../apps/tally-host/src/attempts/index.ts'
import {bindWorkflow} from '../../../../apps/tally-host/src/routes/workflow.ts'
import {projectWorkflows} from '../../../../apps/tally-host/src/routes/project.ts'
import {latestProof} from '../../../../apps/tally-host/src/routes/receipts.ts'
import {scratchHere} from '../H04/fixtures.mjs'
import {EngineeringWorkflowElement,ProjectPlanElement,digest,proposePhase} from '../../../../packages/tally-engineering-business/v220.ts'

test('A/B intake changes plan and delivered inputs. Uncovered and ambiguous outputs cannot advance',async()=>{
 const make=requirement=>{
  const args=new ProjectPlanElement({projectId:'p',versionId:'v',requirements:[requirement],revision:digest(requirement)})
  return proposePhase(...args.plan('requirements',[])).actions[0]
 }
 const a=make('借书。禁止导出文件'),b=make('预约座位。禁止重复预约')
 assert.notEqual(a.digest,b.digest)
 const inputs=[]
 const wf=new EngineeringWorkflowElement(async input=>{
  inputs.push(input)
  return JSON.stringify({deliverable:'draft',coverage:inputs.length===1?[]:b.node.criteria,questions:inputs.length===1?[]:['which campus?'],risks:[]})
 })
 for(const [action,status] of [[a,'FAILED'],[b,'ASK']]){
  const q={action,requirements:[action.node.goal],instruction:'go',upstream:[]}
  assert.equal((await wf.run(q)).status,status)
  assert.equal((await wf.run({...q,previousInput:wf.prepare(q).inputDigest})).status,'REJECT')
 }
 assert.equal(inputs.length,2)
 assert.match(inputs[0],/禁止导出文件/)
 assert.doesNotMatch(inputs[1],/借书|orders-csv/)
})

function projectFixture(t,{answer,runId,verifier,requirement,compactAgent}={}){
 const outcomes=[]
 const dir=scratchHere()
 const {store}=createNew({directory:dir.directory,namespace:'project',migrations:registerMigrations()})
 t.after(()=>{store.close();dir.remove()})
 const scope={projectId:'books',versionId:'v1'}
 const archive=createAttempts({store,clock:{now:()=>new Date().toISOString()},log:{write(){}},
  projects:{access:async()=>'write',versions:async()=>[{versionId:'v1',canonicalVersion:'v1'}],find:async()=>null},
  objects:createFileObjects(dir.directory)})
 const chat=createConversations(store,{now:()=>1000,access:(_actor,target)=>({allowedFields:['goal'],revision:1,
  graphExists:false,blocked:false,deleted:false,frozen:false,notesOnly:target.kind==='DAG'})})
 let seq=0
 function complete(actor,target,text){
  const thread=chat.read(actor,chat.getOrCreate(actor,target).id)
  const n=++seq
  chat.append(actor,thread.id,thread.last,{schemaVersion:1,clientMessageId:'msg-'+n,event:{kind:'text',text}})
  return chat.complete(actor,thread.id,{commandId:'cmd-'+n,expectedRevision:thread.revision+1,
   expectedCheckpoint:thread.checkpoint,throughSeq:thread.last+1,formPatch:{},targetRevision:1})
 }
 const calls=[],checks=[]
 const llm={async complete({input}){
  const req=JSON.parse(input)
  calls.push(req)
  const custom=answer?.(req,calls.length)
  if(custom!==undefined)return {content:custom}
  return {content:JSON.stringify({deliverable:'candidate '+calls.length,coverage:req.engineering.node.criteria,
   checks:req.engineering.node.criteria.map(id=>({id,...Object.fromEntries(req.schema.fields.slice(1).map(f=>[f,'evidence '+f]))})),
   risks:[],questions:[],passed:true})}
 }}
 const provider=projectWorkflows(store,llm,async request=>{
  checks.push(request)
  if(verifier)return verifier(request)
  return {candidate:request.candidate,task:request.task,run:runId?.(request,checks.length)??'check-'+checks.length,
    summary:checks.length===1?'returned a file despite prohibition':'checked',
    passed:checks.length>1,failed:checks.length===1?['unexpected export']:[],reproduction:'return a book'}
 },compactAgent)
 const context=(phase,actor='alice')=>({...scope,phase,actor})
 assert.equal(provider(context('requirements')),null)
 complete('alice',{kind:'DAG',...scope,phase:'requirements'},requirement??'完成图书借阅。禁止导出文件')
 const stage=phase=>{
  const bind=actor=>{
   const ctx=context(phase,actor),services=provider(ctx)
   assert.ok(services,phase+' services')
   return {w:bindWorkflow(store,archive,ctx,services),services}
  }
  const {w,services}=bind('alice')
  const draft=w.propose()
  w.planner.draftGraph(draft.graph,services.rules())
  const other=bind('bob').w
  other.planner.review(w.planner.read().digest,'conditions checked')
  other.planner.approve(w.planner.read().digest,'approved scope')
  other.planner.freezeGraph(w.planner.read().digest)
  return async(taskId,expect='CHANGED',actor='alice',text='请执行')=>{
   const key={...scope,phase,taskId}
   const cp=complete(actor,{kind:'TASK',key},text)
   const active=bind(actor).w
   if(expect==='WAITING'){
    const status=active.preview(active.planner.read().graph,true)[taskId]
    assert.equal(status.ready,false)
    assert.deepEqual(status.gaps,['NO_PROGRESS'])
   }
   const result=await active.run(cp.request.requestId)
   outcomes.push(result)
   assert.equal(result.state,expect,taskId+' '+JSON.stringify(result))
   return latestProof(store,key)
  }
 }
 return {stage,complete,context,provider,store,archive,calls,checks,outcomes,scope}
}

test('project graph binds receipts across actual dispatch, retry, independent QA and operations',async t=>{
 const {stage,complete,context,provider,store,archive,calls,checks,outcomes,scope}=projectFixture(t)
 const req=stage('requirements')
 await req('PRD')
 assert.match(calls[0].requirements[0],/图书/)
 await stage('architecture')('ARCH')
 assert.ok(calls[1].upstream[0].includes('candidate 1'))
 const build=stage('implementation')
 const a=await build('D1')
 assert.equal(provider(context('testing')),null)
 await build('IT','FAILED')
 assert.equal(provider(context('testing')),null)
 const b=await build('D1')
 assert.notEqual(b.inputDigest,a.inputDigest)
 assert.equal(calls.at(-1).repair.previousCandidate,a.candidate)
 assert.match(JSON.stringify(calls.at(-1)),/unexpected export/)
 assert.doesNotMatch(b.output,/passed/)
 await build('IT')
 const qa=stage('testing')
 await qa('Q1')
 assert.equal(provider(context('operations')),null)
 await qa('Q2');await qa('Q3')
 await qa('QA','FAILED','alice','ACCEPT '+b.candidate)
 await qa('QA','FAILED','bob','ACCEPT '+a.candidate)
 assert.equal(provider(context('operations')),null)
 await qa('QA','CHANGED','bob','ACCEPT '+b.candidate)
 assert.deepEqual(outcomes.at(-1).reasons,[])
 assert.equal(outcomes.at(-1).reason,undefined)
 const [saved]=store.select('SELECT body FROM dispatch_requests WHERE id=?',[outcomes.at(-1).id],1)
 assert.equal(JSON.parse(saved.body).reason,null)
 assert.match(JSON.parse(saved.body).proof.businessDigest,/^[a-f0-9]{64}$/)
 assert.ok(provider(context('operations')))
 assert.equal(checks.length,4)
 const before=provider(context('testing','bob'))
 const pending=before.project.prepare({taskId:'QA',actor:'bob',reviewer:'bob',instruction:'ACCEPT '+b.candidate,
  goal:'recheck',plan:latestProof(store,{...scope,phase:'testing',taskId:'QA'}).plan})
 complete('alice',{kind:'DAG',...scope,phase:'requirements'},'新增到期提醒')
 const stale=await pending.execute('unused')
 assert.deepEqual(stale.reasons,['STALE_CONTEXT'])
 assert.equal(stale.ok,false)
 assert.equal(stale.detail.output,'')
 const ctx=context('requirements'),updated=provider(ctx)
 assert.equal(updated.project.stale,true)
 assert.equal(provider(context('architecture')),null)
 const w=bindWorkflow(store,archive,ctx,updated),old=w.planner.read()
 const replacement=w.planner.replaceStale(old.digest,w.propose().graph,updated.rules())
 assert.equal(replacement.frozen,false)
 assert.equal(replacement.review,null)
 assert.equal(replacement.graph.revision,2)
 assert.notEqual(replacement.digest,old.digest)
 assert.equal(provider(ctx).project.stale,false)
})

import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'
import {registerRoutes} from '../../../../apps/tally-host/src/routes/index.ts'
import {scryptHasher} from '../../../../apps/tally-host/src/session/index.ts'
test('installed route composition delivers the confirmed library contract to the direct provider exactly once',async t=>{
 const dir=scratchHere()
 const {store}=createNew({directory:dir.directory,namespace:'library',migrations:registerMigrations()})
 t.after(()=>{store.close();dir.remove()})
 const requests=[]
 const model='deepseek-flash'
 const directFetch=async(url,init)=>{
  const answer=data=>new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json'}})
  if(String(url).endsWith('/models'))return answer({object:'list',data:[{id:model,object:'model',owned_by:'deepseek'}]})
  const req=JSON.parse(JSON.parse(init.body).messages[0].content)
  requests.push(req)
  const coverage=req.engineering.node.criteria
  const content=JSON.stringify({coverage,deliverable:'借阅与归还',risks:[],questions:[],
    checks:coverage.map(id=>({id,precondition:'可借阅',action:'借阅',expected:'借出',counterexample:'不能重复借出'}))})
  return answer({id:'cmp-123',object:'chat.completion',created:1766500000,model,
   choices:[{index:0,message:{role:'assistant',content},finish_reason:'stop'}],
   usage:{prompt_tokens:5,completion_tokens:2,total_tokens:7}})
 }
 const host=registerRoutes(store,{origin:ORIGIN,projectMode:true,installedGeneration:1,directFetch,directEnv:{}})
 const owner=browser(host),reviewer=browser(host)
 const send=(client,path,body)=>client.send('POST','/api/v1/'+path,body)
 const post=async(path,body,client=owner)=>{
  const r=await send(client,path,body)
  assert.equal(r.status,200,path+' '+JSON.stringify(r.body))
  return r.body
 }
 await post('session',{name:'owner',password:PASSWORD,firstRun:true})
 const p='/api/v1/projects'
 const projectId=(await owner.command(p,{commandId:'p',scope:{kind:'GLOBAL'},action:'createProject',payload:{name:'Library'}})).body.evidenceRefs[0]
 const versionId=(await owner.command(p+'/'+projectId+'/versions',{commandId:'v',scope:{kind:'PROJECT',projectId,versionId:null},action:'createVersion',payload:{canonicalVersion:'1'}})).body.evidenceRefs[0]
 const scope={projectId,versionId,phase:'requirements'}
 // Isolated fixture only. The client cannot select the reviewer by submitting an actor ID.
 const passwordHash=scryptHasher().hash(PASSWORD)
 const seeded=store.transact(store.snapshot().revision,tx=>{
  tx.run('INSERT INTO accounts VALUES (?,?,?,?,?,?)',['reviewer','reviewer',passwordHash,'[]',0,new Date().toISOString()])
  tx.run('INSERT INTO grants VALUES (?,?,?)',[projectId,'reviewer','write'])
 })
 assert.equal(seeded.kind,'applied')
 await post('session',{name:'reviewer',password:PASSWORD},reviewer)
 const config={projectId,kind:'LLM',alias:'deepseek',url:'https://api.deepseek.com',model,revision:0,key:'sk-test-1234567890abcdef'}
 const checked=await post('check',config)
 await post('settings',{...config,checkId:checked.checkId})
 async function finish(target,text,commandId){
  const th=await post('threads',target)
  const path='threads/'+th.id
  const updated=await post(path+'/messages',{after:0,message:{schemaVersion:1,clientMessageId:commandId,event:{kind:'text',text}}})
  const done=await post(path+'/complete',{commandId,expectedRevision:updated.revision,expectedCheckpoint:0,throughSeq:1,formPatch:{},targetRevision:updated.targetRevision})
  return done.rounds[0]
 }
 await finish({kind:'DAG',...scope},'图书馆管理，借书和归还。禁止导出文件','brief')
 const draft=await post('plan',scope)
 assert.match(draft.graph.nodes[0].goal,/图书/)
 const request={...scope,digest:draft.digest,reason:'review against AC'}
 assert.notEqual((await send(owner,'review',{...request,action:'review',actor:'reviewer'})).status,200)
 for(const action of ['review','approve','freeze'])await post('review',{...request,action},reviewer)
 const key=draft.graph.nodes[0].key
 const cp=await finish({kind:'TASK',key},'增加借阅期限','task')
 const dispatch={...scope,action:'run',revision:1,key,requestId:cp.requestId}
 const r=await post('dispatch',dispatch)
 assert.equal(r.state,'CHANGED',JSON.stringify(r))
 await send(owner,'dispatch',dispatch)
 assert.equal(requests.length,1)
 assert.match(requests[0].instruction,/借阅期限/)
 assert.match(requests[0].requirements[0],/禁止导出/)
 assert.match(JSON.stringify(requests[0].upstream),/review against AC/)
 assert.doesNotMatch(JSON.stringify(requests[0]),/orders-csv|SIM-01|sk-test-/)
 assert.equal(latestProof(store,key).inputDigest,digest(JSON.stringify(requests[0])))
})

import {compare} from '../../../../scripts/v220/compare-generation.mjs'
test('paired measurement excludes unknown first outputs and refuses mismatched observations',()=>{
 const base={caseId:'one',initialTree:'head',contract:'AC',environment:'local',budget:'5min',model:'same',
  builder:'a',verifier:'b',cost:1,defects:0,humanMinutes:0,rework:1,final:true}
 const sample={cases:['one'],rows:[{...base,arm:'direct',first:null,receipt:'r1'},{...base,arm:'tally',first:true,receipt:'r2'}]}
 assert.equal(compare(sample).pairedFirst.delta,null)
 assert.equal(compare(sample).direct.unknown,1)
 sample.rows[0].first=false
 assert.equal(compare(sample).pairedFirst.wins,1)
 for(const patch of [{model:'other'},{builder:'B'},{receipt:'r2'},{contract:'other'}])
  assert.throws(()=>compare({...sample,rows:[{...sample.rows[0],...patch},sample.rows[1]]}))
 assert.throws(()=>compare({...sample,rows:sample.rows.slice(1)}))
})

test('one evidence-backed correction per unchanged instruction, including PRD, ARCH and Q1',async t=>{
 const seen=new Set()
 const {stage,calls,outcomes}=projectFixture(t,{answer(req){
  const task=req.engineering.node.key.taskId
  if(['PRD','ARCH','Q1'].includes(task)&&!seen.has(task)){
   seen.add(task)
   return 'malformed private response MUST_NOT_ECHO'
  }
 }})
 const correct=async(run,task)=>{
  const failed=await run(task,'FAILED')
  assert.equal(outcomes.at(-1).reason,'INVALID_PROPOSAL')
  const repaired=await run(task)
  const prompt=calls.at(-1)
  assert.equal(prompt.correction.diagnostic,'INVALID_JSON')
  assert.equal(prompt.correction.report,failed.report)
  assert.equal(prompt.correction.previousInput,failed.inputDigest)
  assert.doesNotMatch(JSON.stringify(prompt),/MUST_NOT_ECHO/)
  assert.notEqual(repaired.inputDigest,failed.inputDigest)
  const count=calls.length
  await run(task,'WAITING')
  assert.equal(outcomes.at(-1).reason,'NO_PROGRESS')
  assert.equal(calls.length,count)
 }
 await correct(stage('requirements'),'PRD')
 await correct(stage('architecture'),'ARCH')
 const build=stage('implementation')
 await build('D1');await build('IT','FAILED');await build('D1');await build('IT')
 await correct(stage('testing'),'Q1')
})

test('failed correction cannot mint its own retry budget, clarification needs human input',async t=>{
 const {stage,calls,outcomes}=projectFixture(t,{answer(req,n){
  if(n<=2)return JSON.stringify({questions:[],deliverable:'x',risks:[],coverage:req.engineering.node.criteria,
   checks:req.engineering.node.criteria.map(()=>({id:'wrong'}))})
  if(n===3)return JSON.stringify({questions:['Which campus?']})
 }})
 const run=stage('requirements')
 await run('PRD','FAILED');await run('PRD','FAILED')
 assert.equal(calls[1].correction.diagnostic,'MISSING_ARTIFACT')
 await run('PRD','WAITING')
 assert.equal(outcomes.at(-1).reason,'NO_PROGRESS')
 assert.equal(calls.length,2)
 await run('PRD','FAILED','alice','clarify scope')
 await run('PRD','WAITING','alice','clarify scope')
 assert.equal(calls.length,3)
 await run('PRD','CHANGED','alice','north campus')
 assert.equal(calls.at(-1).correction,undefined)
})

test('verification run identifiers cannot cross failed or superseded candidates, stages or historical receipts',async t=>{
 const ids=['it-failed','it-valid','it-failed','it-valid','q2-old','q2-new','q2-old','q3-new']
 const {stage,outcomes,store,context,provider}=projectFixture(t,{runId:(_,n)=>ids[n-1]})
 await stage('requirements')('PRD');await stage('architecture')('ARCH')
 const build=stage('implementation')
 await build('D1');await build('IT','FAILED');const b=await build('D1');await build('IT')
 // R1 rows only had proof.output. Remove the new marker to exercise an upgraded store.
 const oldId=outcomes.at(-1).id
 store.transact(store.snapshot().revision,tx=>{
  tx.run("UPDATE dispatch_requests SET body=json_remove(body,'$.verifierRun') WHERE id=?",[oldId])
 })
 const testStage=stage('testing')
 await testStage('Q1')
 for(const id of ids.slice(2,4)){
  await testStage('Q2','FAILED')
  assert.equal(outcomes.at(-1).reason,'VERIFIER_RUN_REUSED',id)
 }
 await testStage('Q2');await testStage('Q2','CHANGED','alice','again')
 await testStage('Q3','FAILED')
 assert.equal(outcomes.at(-1).reason,'VERIFIER_RUN_REUSED')
 assert.equal(provider(context('operations')),null)
 await testStage('Q3');await testStage('QA','CHANGED','bob','ACCEPT '+b.candidate)
 assert.ok(provider(context('operations')))
})

test('a malformed D1 repair retains the failed build and IT evidence for the correction',async t=>{
 let builds=0
 const {stage,calls}=projectFixture(t,{answer(req){
  if(req.engineering.node.key.taskId==='D1'&&++builds===2)return 'not JSON'
 }})
 await stage('requirements')('PRD');await stage('architecture')('ARCH')
 const run=stage('implementation')
 const original=await run('D1')
 await run('IT','FAILED')
 const bad=await run('D1','FAILED')
 const retry=await run('D1')
 assert.equal(calls.at(-1).repair?.previousCandidate,original.candidate)
 assert.equal(calls.at(-1).correction.report,bad.report)
 assert.deepEqual(calls.at(-1).repair.failed,['unexpected export'])
 assert.ok(calls.at(-1).upstream.includes(original.output))
 assert.notEqual(retry.candidate,original.candidate)
 await run('IT')
})

import {reconcileVerifierNoEffect} from '../../../../apps/tally-host/src/dispatch/verifier-runs.ts'
import {engineeringBlockCode} from '../../../../packages/tally-engineering-business/v220.ts'

test('malformed history and arbitrary exceptions cannot become public blocked codes',async t=>{
 const secret='sensitive diagnostic text from another component'
 assert.equal(engineeringBlockCode(Error(secret)),'INPUT_REJECTED')
 assert.equal(engineeringBlockCode(Error('NO_PROGRESS')),'INPUT_REJECTED')
 const {stage,scope,store,provider,context,complete,archive,calls}=projectFixture(t,{answer:()=>'{bad'})
 const req=stage('requirements')
 const prior=await req('PRD','FAILED')
 store.transact(store.snapshot().revision,tx=>{
  tx.run("UPDATE dispatch_requests SET body=json_set(body,'$.proof.output',?) WHERE id=?",[secret,prior.requestId])
 })
 const phase='requirements',key={...scope,phase,taskId:'PRD'},ctx=context(phase)
 const id=complete('alice',{kind:'TASK',key},'请执行').request.requestId
 const binding=bindWorkflow(store,archive,ctx,provider(ctx))
 const preview=binding.preview(binding.planner.read().graph,true)
 const response=await binding.run(id)
 assert.deepEqual(preview.PRD.gaps,['HISTORY_INVALID'])
 assert.equal(response.reason,'HISTORY_INVALID')
 assert.equal(JSON.stringify([response,preview]).includes(secret),false)
 assert.equal(calls.length,1)
})

test('UNKNOWN verifier cannot restart until independently confirmed no-effect and a new checkpoint',async t=>{
 const f=projectFixture(t,{runId:(_,n)=>{if(n===1)throw Error('fixture secret');return 'verified-run'}})
 const {stage,store,scope,context,provider,complete,archive,checks,outcomes}=f
 await stage('requirements')('PRD');await stage('architecture')('ARCH')
 const build=stage('implementation')
 await build('D1')
 await build('IT','UNKNOWN')
 const first=outcomes.at(-1)
 assert.equal(first.reason,'ADAPTER_ERROR')
 const task='IT',ctx=context('implementation'),key={...scope,phase:ctx.phase,taskId:task}
 const active=()=>bindWorkflow(store,archive,ctx,provider(ctx))
 const start=()=>complete('alice',{kind:'TASK',key},'new check').request.requestId
 const queued=start()
 const blocked=async reason=>{
  const w=active()
  assert.deepEqual(w.preview(w.planner.read().graph,true).IT.gaps,[reason])
  assert.equal((await w.run(queued)).reason,reason)
  assert.equal(checks.length,1)
 }
 await blocked('RECONCILE_REQUIRED')
 const receipt={...scope,task,requestId:first.id,attemptId:first.attemptId,
  reviewer:'bob',outcome:'NO_EFFECT',evidenceDigest:digest('independent audit record')}
 const confirm=record=>Object.isFrozen(record)&&record.evidenceDigest===receipt.evidenceDigest
 for(const override of [{attemptId:'wrong'},{versionId:'v2'},{reviewer:'alice'},{reviewer:'third'},{outcome:'PASS'},{task:'QA'}]){
  assert.equal(reconcileVerifierNoEffect(store,{...receipt,...override},confirm),'RECONCILIATION_REFUSED')
 }
 assert.equal(reconcileVerifierNoEffect(store,receipt,()=>false),'RECONCILIATION_REFUSED')
 await blocked('RECONCILE_REQUIRED')
 assert.equal(reconcileVerifierNoEffect(store,receipt,confirm),'RECONCILED_NO_EFFECT')
 assert.equal(reconcileVerifierNoEffect(store,receipt,confirm),'RECONCILIATION_REFUSED')
 await blocked('NEW_CHECKPOINT_REQUIRED')
 const [e]=store.select('SELECT original FROM verifier_no_effect WHERE request=?',[first.id],1)
 assert.equal(JSON.parse(e.original).state,'UNKNOWN')
 assert.equal(JSON.parse(e.original).reason,'ADAPTER_ERROR')
 assert.equal(provider(context('testing')),null)
 const fresh=start()
 assert.equal((await active().run(fresh)).state,'CHANGED')
 assert.equal((await active().run(fresh)).state,'CHANGED')
 assert.equal(checks.length,2)
 assert.ok(provider(context('testing')))
})

test('verifier revision conflicts retry the ledger alone and exhaustion keeps the run reserved',async t=>{
 let collisions=0
 const f=projectFixture(t,{runId:(_,n)=>{collisions=n===1?2:4;return 'verified-'+n}})
 const {store,stage,checks,outcomes}=f
 await stage('requirements')('PRD');await stage('architecture')('ARCH')
 const build=stage('implementation')
 await build('D1')
 const original=store.transact
 const wrapper=(rev,work)=>{
  if(collisions>0){collisions--;original(rev,()=>{})}
  return original(rev,work)
 }
 store.transact=wrapper
 try{
  await build('IT','FAILED')
  assert.equal(outcomes.at(-1).reason,'VERIFICATION_FAILED')
  assert.equal(checks.length,1)
  await build('D1');await build('IT','UNKNOWN')
  assert.equal(checks.length,2)
  assert.equal(outcomes.at(-1).reason,'LEDGER_BUSY')
  const row=store.select('SELECT body FROM dispatch_requests WHERE id=?',[outcomes.at(-1).id],1)[0]
  assert.equal(JSON.parse(row.body).verifierRun,'verified-2')
 }finally{store.transact=original}
})

import {fixtureCaseVerifier} from '../../../../scripts/v220/experiment/verify.mjs'
import {fixture} from '../../../../scripts/v220/experiment/run.mjs'
import {cases as experimentCases} from '../../../../scripts/v220/experiment/cases.mjs'
import {join as experimentPath} from 'node:path'
test('D1 commit, failed IT, repaired commit and independent verification runs bind to the approved candidate',async t=>{
 const dir=scratchHere()
 t.after(()=>dir.remove())
 const verifier=fixtureCaseVerifier({root:experimentPath(dir.directory,'runs'),projectId:'books',versionId:'v1',caseId:'stock'})
 const {stage,checks,provider,context}=projectFixture(t,{verifier,requirement:experimentCases[1].spec,
  answer:req=>req.engineering.node.key.taskId==='D1'?fixture(JSON.stringify(req)).content:undefined})
 await stage('requirements')('PRD');await stage('architecture')('ARCH')
 const build=stage('implementation')
 await build('D1')
 const first=JSON.parse((await build('IT','FAILED')).output)
 assert.ok(first.failed.length)
 await assert.rejects(verifier({...checks[0],proposal:'{}'}),/CANDIDATE_DRIFT/)
 const repaired=await build('D1')
 const it=JSON.parse((await build('IT')).output)
 assert.notEqual(JSON.parse(first.summary).tree,JSON.parse(it.summary).tree)
 const qa=stage('testing')
 await qa('Q1')
 const q2=JSON.parse((await qa('Q2')).output),q3=JSON.parse((await qa('Q3')).output)
 const reports=[it,q2,q3]
 assert.equal(new Set(reports.map(x=>x.run)).size,3)
 assert.equal(new Set(reports.map(x=>JSON.parse(x.summary).tree)).size,1)
 assert.ok(reports.every(x=>x.candidate===repaired.candidate))
 await qa('QA','CHANGED','bob','ACCEPT '+repaired.candidate)
 assert.ok(provider(context('operations')))
})

import {compactOptions} from '../../../../scripts/v220/r6/host.mjs'
import {bank as compactBank,paths as compactPaths} from '../../../../scripts/v220/r5/bank.mjs'
test('R6 compact D1, failed IT, scoped repair, QA and real Git receipt',async t=>{
 const dir=scratchHere()
 t.after(()=>dir.remove())
 const task=compactBank('pilot')[0]
 const opts=compactOptions({projectId:'books',versionId:'v1',caseId:task.id,mode:'fixture',root:experimentPath(dir.directory,'runs')})
 const requests=[]
 const {stage}=projectFixture(t,{compactAgent:opts.compactAgent,verifier:opts.verifyEngineering,requirement:task.spec,
  answer:req=>{
   if(!req.current)return
   requests.push(req)
   const files=req.repair?task.reference:task.initial
   return JSON.stringify(Object.fromEntries(Object.keys(req.output).map(k=>[k,files[compactPaths[k==='policy'?0:1]]])))
  }})
 await stage('requirements')('PRD')
 await stage('architecture')('ARCH')
 const build=stage('implementation')
 await build('D1')
 await build('IT','FAILED')
 await build('D1')
 assert.deepEqual(Object.keys(requests[1].output),['policy'])
 await build('IT','FAILED')
 const repaired=await build('D1')
 assert.deepEqual(Object.keys(requests[2].output),['service'])
 assert.ok(requests[1].repair.example)
 await build('IT')
 const qa=stage('testing')
 for(const task of ['Q1','Q2','Q3'])await qa(task)
 await qa('QA','CHANGED','bob','ACCEPT '+repaired.candidate)
})

import {semanticOptions} from '../../../../scripts/v220/r7/host.mjs'
import {bank as semanticBank,paths as semanticPaths} from '../../../../scripts/v220/r7/bank.mjs'
test('R7 semantic D1, failed IT, scoped repair, QA and real Git receipt',async t=>{
 const dir=scratchHere()
 t.after(()=>dir.remove())
 const task=semanticBank('pilot')[0]
 const opts=semanticOptions({projectId:'books',versionId:'v1',caseId:task.id,mode:'fixture',root:experimentPath(dir.directory,'runs')})
 const requests=[]
 const {stage}=projectFixture(t,{compactAgent:opts.compactAgent,verifier:opts.verifyEngineering,requirement:task.spec,
  answer:req=>{
   if(!req.current)return
   requests.push(req)
   const files=req.repair?task.reference:task.initial
   return JSON.stringify(Object.fromEntries(Object.keys(req.output).map(k=>[k,files[semanticPaths[k==='policy'?0:1]]])))
  }})
 await stage('requirements')('PRD')
 await stage('architecture')('ARCH')
 const build=stage('implementation')
 await build('D1')
 await build('IT','FAILED')
 await build('D1')
 assert.deepEqual(Object.keys(requests[1].output),['policy'])
 await build('IT','FAILED')
 const repaired=await build('D1')
 assert.deepEqual(Object.keys(requests[2].output),['service'])
 assert.equal(requests[0].semantic.mode,'boundaries')
 assert.equal(requests[1].semantic.plan.only,'policy')
 assert.equal(requests[1].repair.example[0].issue,'EXTRA_RESTRICTION')
 assert.equal(requests[2].semantic.plan.only,'service')
 await build('IT')
 const qa=stage('testing')
 for(const task of ['Q1','Q2','Q3'])await qa(task)
 await qa('QA','CHANGED','bob','ACCEPT '+repaired.candidate)
})
