import assert from 'node:assert/strict'
import {createNew} from '../../../../apps/tally-host/src/storage/index.ts'
import {registerMigrations} from '../../../../apps/tally-host/src/routes/index.ts'
import {createConversations} from '../../../../apps/tally-host/src/conversations/index.ts'
import {createAttempts,createFileObjects} from '../../../../apps/tally-host/src/attempts/index.ts'
import {bindWorkflow} from '../../../../apps/tally-host/src/routes/workflow.ts'
import {projectWorkflows} from '../../../../apps/tally-host/src/routes/project.ts'
import {latestProof} from '../../../../apps/tally-host/src/routes/receipts.ts'
import {scratchHere} from '../H04/fixtures.mjs'
export function projectFixture(t,{existing,answer,runId,verifier,requirement,compactAgent}={}){
 const outcomes=[]
 const dir=scratchHere()
 const {store}=existing??createNew({directory:dir.directory,namespace:'project',migrations:registerMigrations()})
 t.after(()=>{if(!existing)store.close();dir.remove()})
 const scope=existing?.scope??{projectId:'books',versionId:'v1'}
 const archive=createAttempts({store,clock:{now:()=>new Date().toISOString()},log:{write(){}},
  projects:{access:async()=>'write',versions:async()=>[{versionId:scope.versionId,canonicalVersion:'v1'}],find:async()=>null},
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
