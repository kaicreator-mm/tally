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

test('project graph binds receipts across actual dispatch, retry, independent QA and operations',async t=>{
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
  return {content:JSON.stringify({deliverable:'candidate '+calls.length,coverage:req.engineering.node.criteria,
   checks:req.engineering.node.criteria.map(id=>({id,...Object.fromEntries(req.schema.fields.slice(1).map(f=>[f,'evidence '+f]))})),
   risks:[],questions:[],passed:true})}
 }}
 const provider=projectWorkflows(store,llm,async request=>{
  checks.push(request)
  return {candidate:request.candidate,task:request.task,run:'check-'+checks.length,
    summary:checks.length===1?'returned a file despite prohibition':'checked',
    passed:checks.length>1,failed:checks.length===1?['unexpected export']:[],reproduction:'return a book'}
 })
 const context=(phase,actor='alice')=>({...scope,phase,actor})
 assert.equal(provider(context('requirements')),null)
 complete('alice',{kind:'DAG',...scope,phase:'requirements'},'完成图书借阅。禁止导出文件')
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
   const result=await active.run(cp.request.requestId)
   assert.equal(result.state,expect,taskId+' '+JSON.stringify(result))
   return latestProof(store,key)
  }
 }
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
 assert.ok(provider(context('operations')))
 assert.equal(checks.length,4)
 complete('alice',{kind:'DAG',...scope,phase:'requirements'},'新增到期提醒')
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
