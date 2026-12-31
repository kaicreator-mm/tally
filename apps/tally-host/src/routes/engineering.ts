import {register,report} from '../../../../packages/tally-research-business/src/study.ts'
import {coverage} from '../../../../packages/tally-translation-business/src/index.ts'
import {governed} from '../../../../packages/tally-data-business/src/extension.ts'
import {recordStep,generalSteps,generalCards,type Journal} from '../../../../packages/tally-engineering-business/src/general.ts'
import {upstream} from '../../../../packages/tally-software-business/src/extension.ts'
import {findOutputs,outputManifest} from '../elements/r108/port.mjs'
import {createHash,randomUUID} from 'node:crypto'
import {migration,type Store} from '../storage/index.ts'
import {Refusal,type Id} from '../ports/index.ts'
import {compose} from '../domains/official.ts'
import {context,registry,resolve,sha,suggest} from '../domains/catalog.ts'
import {active,dispatchActive,executeOnce,nextAttempt,lessons,locked,valid} from '../domains/state.ts'
import {parseManifestJSON,type Resolution,type ArtifactPin} from '../../../../packages/tally-contracts/src/extensions.ts'
import {waitingCycle,type Link,type Scope} from '../../../../packages/tally-engineering-business/src/domains.ts'
import {screened} from '../../../../packages/tally-data-business/src/index.ts'
import {fitInputs} from '../../../../packages/tally-model-business/src/index.ts'
import {compare} from '../../../../packages/tally-research-business/src/index.ts'
import {specialize} from '../elements/r8/port.mjs'
import type {TaskKey} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {latestProof} from './receipts.ts'

export const engineeringMigration=migration('engineering/1',tx=>{
 tx.run('CREATE TABLE engineering_profiles(project TEXT,version TEXT,revision INTEGER,domains TEXT,links TEXT,PRIMARY KEY(project,version))',[])
 tx.run('CREATE TABLE engineering_outputs(id TEXT PRIMARY KEY,project TEXT,version TEXT,kind TEXT,label TEXT,task TEXT,author TEXT,inputs TEXT,body TEXT,sha TEXT,proof TEXT,review TEXT,created TEXT,UNIQUE(project,version,label))',[])
})
type Row=Scope&{id:string,kind:string,label:string,task:string,author:string,inputs:string,body:string,sha:string,proof:string,review:string|null,created:string}
type Profile=Scope&{revision:number,domains:string,links:string}
const fail=(status=422):never=>{throw new Refusal(status,status===409?'CONFLICT':status===403?'FORBIDDEN':'INVALID_INPUT')}
function text(v:unknown,max=128){
 if(typeof v!=='string'||!v.trim()||v.length>max||v.includes('\0'))return fail()
 return v.trim()
}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
function batchProof(row:Row){
 const evidence=JSON.parse(row.proof).evidence
 const report=evidence?.screen
 if(!report?.batch||evidence.fitDigest!==row.sha||evidence.input!==report.batch.digest)return fail(409)
 const {batchReportDigest,...unsigned}=report
 if(batchReportDigest!==sha(unsigned)||!screened(report))return fail(409)
 return evidence
}
const parse=(p:Profile)=>({...p,links:JSON.parse(p.links) as Link[],domains:JSON.parse(p.domains) as string[]})
function profiles(db:Store){
 return db.select<Profile>('SELECT * FROM engineering_profiles',[],10000).map(parse)
}
const same=(a:Scope,b:Scope)=>a.project===b.project&&a.version===b.version
export function profile(db:Store,s:Scope){
 const row=db.select<Profile>('SELECT * FROM engineering_profiles WHERE project=? AND version=?',[s.project,s.version],1)[0]
 return row?parse(row):{...s,revision:0,domains:['engineering','software'],links:[] as Link[]}
}
export function waiting(db:Store,key:{projectId:string,versionId:string,taskId:string},actor?:string){
 const current=profile(db,{project:key.projectId,version:key.versionId})
 return current.links.some(l=>{
  if(l.task!==key.taskId)return false
  if(!l.id)return true
  if(actor)artifact(db,actor,l)
  return false
 })
}
// Only stable identities enter a prompt. Access to the source body stays with its own project.
export function businessContext(db:Store,actor:string,s:Scope,task:string){
 const config=profile(db,s)
 const selected=compose(config.domains)
 const inputs=config.links.filter(l=>l.task===task&&l.id).map(l=>{
  const r=artifact(db,actor,l)
  return {artifact:r.id,kind:r.kind,sha:r.sha}
 })
 const pin=locked(db,s)
 if(pin){
  if(!valid(pin)||pin.missing.length||inputsDigest(db,actor,config.links)!==pin.inputs)return fail(409)
  const node=pin.nodes.find(n=>n.id===task)
  const cards=pin.knowledge.filter(c=>node?.knowledge.includes(c.key)||c.key.includes('.experience.'))
  return [JSON.stringify({domains:selected.domains,plan:pin.planDigest,skill:node?.skill,
   advisory:cards,rules:selected.rules,inputs})]
 }
 if(!inputs.length&&config.domains.join(',')==='engineering,software')return []
 return [JSON.stringify({domains:selected.domains,rules:selected.rules,inputs})]
}
export function businessDigest(db:Store,actor:string,key:TaskKey){
 const s={project:key.projectId,version:key.versionId}
 const task=key.taskId
 const p=profile(db,s)
 const tasks=new Set([task,...upstream(task)])
 const links=p.links.filter(l=>tasks.has(l.task))
 if(links.some(l=>!l.id))return null
 const pins=links.map(l=>[l.task,l.project,l.version,l.kind,l.id,artifact(db,actor,l).sha])
 const plan=locked(db,s)
 if(plan){
  if(!valid(plan)||plan.missing.length||inputsDigest(db,actor,p.links)!==plan.inputs)return null
  return sha([p.domains,pins,plan.planDigest])
 }
 return hash(JSON.stringify([p.domains,pins]))
}
export function currentProof(db:Store,actor:string,key:TaskKey){
 const proof=latestProof(db,key)
 if(!proof)return null
 const binding=businessDigest(db,actor,key)
 if(!binding)return null
 // Legacy runs carry no input binding. Only the original default profile is compatible.
 return (proof.businessDigest??hash(JSON.stringify([['engineering','software'],[]])))===binding?proof:null
}
function readable(db:Store,actor:string,s:Scope){
 return !!db.select('SELECT 1 FROM versions v JOIN grants g ON v.project_id=g.project_id WHERE g.account_id=? AND v.project_id=? AND v.version_id=? AND g.access IN (\'read\',\'write\')',[actor,s.project,s.version],1).length
}
function artifact(db:Store,actor:string,l:Link){
 if(!readable(db,actor,l))return fail(403)
 const r=db.select<Row>('SELECT * FROM engineering_outputs WHERE id=? AND project=? AND version=? AND kind=? AND review IS NOT NULL',[l.id,l.project,l.version,l.kind],1)[0]
 if(!r||hash(r.body)!==r.sha)return fail(409)
 if(r.kind==='dataset'){
  const evidence=JSON.parse(r.proof).evidence
  const review=JSON.parse(r.review!)
  if(review.sha!==r.sha||!screened(evidence.screen))return fail(409)
  if(evidence.screen.batch){
   batchProof(r)
   if(review.proofDigest!==hash(r.proof))return fail(409)
  }else if(review.proofDigest&&(review.proofDigest!==hash(r.proof)||evidence.fitDigest!==r.sha))return fail(409)
 }
 for(const parent of JSON.parse(r.inputs) as Link[])artifact(db,actor,parent)
 return r
}
function outputInputs(db:Store,actor:string,row:Pick<Row,'inputs'>){
 for(const parent of JSON.parse(row.inputs) as Link[])artifact(db,actor,parent)
}
function outputAllowed(db:Store,actor:string,row:Pick<Row,'inputs'>){
 try{outputInputs(db,actor,row);return true}catch(error){
  if(error instanceof Refusal&&error.status===403)return false
  throw error
 }
}
function inputsDigest(db:Store,actor:string,links:Link[]){
 const refs=links.map(l=>{
  if(!l.id)return fail(409)
  const r=artifact(db,actor,l)
  if(!r.review||JSON.parse(r.review).sha!==r.sha)return fail(409)
  const fit=l.task==='recipe'
  if(fit&&(r.kind!=='dataset'||r.task!=='screen-fit'||!screened(JSON.parse(r.proof).evidence.screen)))return fail(409)
  const ref:ArtifactPin={project:l.project,version:l.version,id:l.id,kind:l.kind,sha:r.sha,
   schema:r.kind+'.v1',purpose:l.task,role:fit?'FIT':'REFERENCE',reviewDigest:sha(r.review)}
  return sha(ref)
 })
 return sha(refs.sort())
}
function preview(db:Store,actor:string,current:ReturnType<typeof profile>,type:string,facets:string[]){
 const inputs=inputsDigest(db,actor,current.links)
 try{
  const plan=resolve(registry,type,facets,inputs,lessons(db,current))
  if(current.links.some(l=>!plan.nodes.some(n=>n.id===l.task)&&!['report','milestone'].includes(l.task)))return fail(409)
  return plan
 }catch{return fail()}
}
export async function engineering(db:Store,actor:Id,scope:Scope,input:Record<string,unknown>,write:boolean,recheck:()=>Promise<unknown>){
 const {project,version}=scope
 const current=profile(db,scope)
 const state=compose(current.domains)
 const plan=locked(db,scope)
 const stale=!!plan&&!valid(plan)
 if(plan?.type==='data.dataset'&&governed(plan.locks)&&!stale){
  state.steps=plan.nodes.map(n=>n.id)
 }
 const cpu=plan?.locks.some(l=>l.id==='model'&&l.version==='0.2.0')
 if(cpu&&plan?.type.startsWith('model.')){
  state.steps=plan.nodes.map(n=>n.id).filter(id=>plan.type!=='model.evaluate'||id!=='recipe')
 }
 const study=plan?.locks.some(l=>l.id==='research'&&l.version==='0.2.0')
 const bilingual=plan?.domains.includes('translation')===true
 if(study&&!stale&&!plan?.type.startsWith('engineering.'))state.steps=plan!.nodes.map(n=>n.id)
 const general=plan?.type==='engineering.general'&&!stale&&plan.locks.some(l=>l.id==='engineering'&&l.version==='0.2.0')
 const journal:Journal=general?JSON.parse(db.select<{journal:string}>(
  'SELECT journal FROM general_history WHERE project=? AND version=? AND pin=? ORDER BY revision DESC LIMIT 1',
  [project,version,plan.planDigest],1)[0]?.journal??'{}'):{}
 let update:Journal|undefined
 const projectTypes=registry.packs.flatMap(p=>p.types.map(type=>({type,facets:p.facets,view:p.view})))
 if(!write){
  if(input.history==='plans'){
   return db.select<{revision:number,plan:string}>('SELECT revision,plan FROM domain_plans WHERE project=? AND version=? ORDER BY revision DESC LIMIT 50',[project,version],50)
    .map(r=>{const p=JSON.parse(r.plan) as Resolution|null;return {revision:r.revision,type:p?.type??null,digest:p?.planDigest??null,locks:p?.locks??[]}})
  }
  if(input.previewType!==undefined){
   const proposal=preview(db,actor,current,text(input.previewType),input.facets?text(input.facets).split(','):[])
   return {type:proposal.type,digest:proposal.planDigest,nodes:proposal.nodes,locks:proposal.locks,missing:proposal.missing,revision:current.revision}
  }
  if(input.goal!==undefined)return suggest(text(input.goal,2048))
  if(input.knowledge!==undefined){
   if(!plan||stale)return fail(409)
   return context(plan.knowledge,text(input.knowledge),true)
  }
  if(input.manifest!==undefined){
   if(input.search!==undefined)return fail()
   const row=db.select<Row>('SELECT * FROM engineering_outputs WHERE project=? AND version=? AND id=? AND review IS NOT NULL',
    [project,version,text(input.manifest)],1)[0]
   if(!row||row.sha!==input.sha||hash(row.body)!==row.sha)return fail(409)
   outputInputs(db,actor,row)
   const evidence=row.kind==='dataset'?JSON.parse(row.proof).evidence:null
   if(evidence?.screen?.batch){
    const review=JSON.parse(row.review!)
    if(review.sha!==row.sha||review.proofDigest!==hash(row.proof))return fail(409)
    batchProof(row)
   }
   return outputManifest(row)
  }
  if(input.search!==undefined){
   const term=text(input.search,256)
   if(/[\r\n]/.test(term)||Buffer.from(term).toString()!==term)return fail()
   const rows=db.select<Pick<Row,'project'|'version'|'id'|'kind'|'task'|'inputs'|'label'|'sha'>>(
    "SELECT o.project,o.version,o.id,o.kind,o.task,o.inputs,o.label,o.sha FROM engineering_outputs o JOIN grants g ON g.project_id=o.project WHERE g.account_id=? AND g.access IN ('read','write') AND o.review IS NOT NULL AND NOT(o.project=? AND o.version=?) ORDER BY o.rowid DESC LIMIT 1001",[actor,project,version],1001)
   return {...findOutputs(actor,rows.filter(r=>outputAllowed(db,actor,r)).slice(0,1000),term),limited:rows.length>1000}
  }
  const outputs=db.select<Row>('SELECT * FROM engineering_outputs WHERE project=? AND version=? ORDER BY rowid DESC',[project,version],1000)
  for(const row of outputs){
   if(hash(row.body)!==row.sha)return fail(409)
   outputInputs(db,actor,row)
  }
  const refs=profiles(db).filter(p=>p.links.some(l=>same(l,scope)&&l.id)&&readable(db,actor,p)).flatMap(p=>
    p.links.filter(l=>same(l,scope)&&l.id).map(l=>({project:p.project,version:p.version,task:l.task,id:l.id})))
  const catalog=db.select<Pick<Row,'project'|'version'|'id'|'kind'|'task'|'inputs'|'label'|'sha'>>(
   "SELECT o.project,o.version,o.id,o.kind,o.task,o.inputs,o.label,o.sha FROM engineering_outputs o JOIN grants g ON g.project_id=o.project WHERE g.account_id=? AND g.access IN ('read','write') AND o.review IS NOT NULL ORDER BY o.rowid DESC",[actor],10000)
   .filter(r=>outputAllowed(db,actor,r))
  const workflow=general?generalSteps.map((n,i)=>({
   id:n.id,phase:n.phase,title:generalCards[i]!.topic,hint:generalCards[i]!.procedure,
   ready:n.parents.every(p=>!!journal[p]),entry:journal[n.id]??null
  })):undefined
  return {...current,...state,outputs,refs,catalog,workflow,extension:{projectTypes,stale,
   plan:plan?{type:plan.type,digest:plan.planDigest,missing:plan.missing,locks:plan.locks,nodes:plan.nodes}:null}}
 }
 if(input.revision!==current.revision)return fail(409)
 const action=input.action
 let links=current.links,domains=current.domains
 let output:Row|undefined,review:string|undefined
 const names=['report','dataset','recipe','model','software','milestone']
 let nextPlan:Resolution|null|undefined
 let lesson:{domain:string,note:string,limit:string}|undefined,approve:string|undefined
 if(stale&&!['unpin','pin','restorePlan'].includes(String(action)))return fail(409)
 if(active(db,scope)&&action!=='produce')return fail(409)
 if(plan&&['link','unlink','configure'].includes(String(action)))return fail(409)
 if(plan&&(action==='produce'||action==='accept')&&(stale||plan.missing.length||inputsDigest(db,actor,links)!==plan.inputs))return fail(409)
 if(action==='recordStep'){
  if(!general||plan.missing.length||inputsDigest(db,actor,links)!==plan.inputs||input.digest!==plan.planDigest)return fail(409)
  const id=text(input.step)
  if(id==='verify'&&['run','recover','impact'].some(k=>journal[k]?.actor===actor))return fail(403)
  try{update=recordStep(journal,id,{note:text(input.note,2048),evidence:text(input.evidence,512),revision:current.revision+1,actor})}
  catch{return fail(422)}
 }else if(action==='pin'){
  if(input.confirm!==true||!Array.isArray(input.facets))return fail()
  nextPlan=preview(db,actor,current,text(input.type),input.facets)
  if(nextPlan.planDigest!==input.digest)return fail(409)
  domains=compose(nextPlan.domains).domains
 }else if(action==='restorePlan'){
  if(!Number.isSafeInteger(input.targetRevision)||input.confirm!==true)return fail()
  const row=db.select<{plan:string}>('SELECT plan FROM domain_plans WHERE project=? AND version=? AND revision=?',[project,version,Number(input.targetRevision)],1)[0]
  if(!row)return fail(409)
  nextPlan=JSON.parse(row.plan) as Resolution|null
  if(!nextPlan||!valid(nextPlan)||input.digest!==nextPlan.planDigest||inputsDigest(db,actor,links)!==nextPlan.inputs)return fail(409)
  domains=compose(nextPlan.domains).domains
 }else if(action==='unpin'){
  if(!plan||input.digest!==plan.planDigest||input.confirm!==true)return fail(409)
  nextPlan=null
 }else if(action==='lesson'){
  const domain=text(input.domain)
  if(!domains.includes(domain))return fail()
  lesson={domain,note:text(input.note,512),limit:text(input.limit,256)}
 }else if(action==='reviewLesson'){
  approve=text(input.id)
 }else if(action==='configure'){
  try{domains=compose(input.domains as string[]).domains}catch{return fail()}
 }else if(action==='link'){
  const next={project:text(input.source),version:text(input.sourceVersion),id:input.id===''?'':text(input.id),kind:text(input.kind),task:text(input.task)}
  if(!readable(db,actor,next))return fail(403)
  if(!names.includes(next.kind)||same(next,scope))return fail()
  if(next.id)artifact(db,actor,next)
  else if(waitingCycle(profiles(db),scope,next))return fail(409)
  if(links.some(l=>l.task===next.task&&l.id===next.id&&same(l,next)&&l.kind===next.kind))return fail(409)
  links=[...links.filter(l=>!(next.id&&!l.id&&same(l,next)&&l.kind===next.kind&&l.task===next.task)),next]
  if(links.length>100)return fail()
 }else if(action==='unlink'){
  const index=links.findIndex(l=>l.task===input.task&&l.id===input.id&&l.project===input.source&&l.version===input.sourceVersion&&l.kind===input.kind)
  if(index<0)return fail(409)
  links=links.filter((_,i)=>i!==index)
 }else if(action==='produce'){
  const task=text(input.task),label=text(input.label)
  if(!state.steps.includes(task)||!['report','milestone','screen-fit','recipe','model-ref','score-dev','register-study','compare','QA'].includes(task))return fail()
  if(general&&(!journal.retro||!['report','milestone'].includes(task)))return fail(409)
  const consumer=study&&task==='register-study'?'compare':task
  const required=links.filter(l=>l.task===consumer)
  if(required.some(l=>!l.id))return fail(409)
  const inputs=required.map(l=>artifact(db,actor,l))
  let body='',kind='report',evidence:unknown
  if(task==='QA'){
   const proof=(phase:'implementation'|'testing',taskId:string)=>currentProof(db,actor,{projectId:project as Id,versionId:version as Id,phase,taskId:taskId as Id})
   const qa=proof('testing','QA'),build=proof('implementation','D1')
   if(!qa||!build||qa.state!=='CHANGED'||build.state!=='CHANGED'||!qa.candidate||qa.candidate!==build.candidate||
      qa.actor===build.actor||qa.instruction!=='ACCEPT '+qa.candidate)return fail(409)
   for(const id of ['Q1','Q2','Q3']){
    const q=proof('testing',id)
    if(q?.state!=='CHANGED'||q.candidate!==qa.candidate||q.plan!==qa.plan)return fail(409)
   }
   kind='software';body=build.output;evidence={candidate:qa.candidate,reviewer:qa.actor,request:qa.requestId}
  }else{
   const raw=text(input.body,32768)
   evidence={input:hash(raw)}
   if(task==='report'||task==='milestone'){
    body=general?JSON.stringify({summary:raw,journal}):raw
    kind=task
   }
   else if(study&&plan&&(task==='compare'||task==='register-study')){
    const sources=inputs.map(x=>({id:x.id,sha:x.sha,project:x.project,version:x.version,kind:x.kind,task:x.task}))
    if(task==='register-study'){
     try{body=JSON.stringify({design:register(raw,bilingual),sources})}catch{return fail()}
    }else{
     const ref=text(input.registration)
     if(db.select("SELECT id FROM engineering_outputs WHERE project=? AND version=? AND task='compare' AND json_extract(proof,'$.evidence.stopped')=?",
      [project,version,ref],1).length)return fail(409)
     const prior=db.select<Row>("SELECT * FROM engineering_outputs WHERE project=? AND version=? AND id=? AND task='register-study' AND review IS NOT NULL",
      [project,version,ref],1)[0]
     const priorProof=prior&&JSON.parse(prior.proof),priorReview=prior&&JSON.parse(prior.review!)
     if(!prior||hash(prior.body)!==prior.sha||priorReview.sha!==prior.sha||priorReview.proofDigest!==hash(prior.proof)||
        priorProof.plan!==plan.planDigest||priorProof.evidence?.output!==prior.sha||sha(JSON.parse(prior.body).sources)!==sha(sources))return fail(409)
     try{body=JSON.stringify({...report(JSON.parse(prior.body).design,raw),sources,
      registration:{id:ref,sha:prior.sha,review:sha(prior.review)}})}catch{return fail()}
    }
    const result=JSON.parse(body)
    evidence={input:hash(raw),output:hash(body),sources,bilingual,stopped:result.status==='STOPPED'?result.registration.id:undefined}
   }
   else if(task==='compare'){
    try{body=JSON.stringify(compare(raw))}catch{return fail()}
   }else{
    const fit=fitInputs(inputs)
    if(task==='recipe'&&!fit.length)return fail(409)
    const batch=task==='screen-fit'&&governed(plan?.locks)
    const training=cpu&&task==='recipe'
    let payload=raw,resumeId:string|undefined
    if(training||task==='score-dev'){
     if(!plan||!cpu||inputs.length!==1)return fail(409)
     const source=inputs[0]!
     let spec
     try{spec=parseManifestJSON(raw) as Record<string,unknown>}catch{return fail()}
     if(training){
      if(!spec||spec.device!=='cpu'||!JSON.parse(source.proof).evidence.screen.batch)return fail(409)
      let checkpoint
      if(spec.resume!==undefined){
       resumeId=text(spec.resume)
       spec.resume=resumeId
       const prior=db.select<Row>("SELECT * FROM engineering_outputs WHERE project=? AND version=? AND id=? AND task='recipe' AND kind='recipe'",
        [project,version,resumeId],1)[0]
       if(!prior||hash(prior.body)!==prior.sha||JSON.parse(prior.proof).plan!==plan.planDigest)return fail(409)
       checkpoint=JSON.parse(prior.body)
       if(checkpoint.state!=='paused')return fail(409)
       if(db.select("SELECT id FROM engineering_outputs WHERE project=? AND version=? AND json_extract(proof,'$.evidence.resume')=?",[project,version,resumeId],1).length)return fail(409)
      }
      payload=JSON.stringify({spec,fit:source.body.split('\n').map(line=>JSON.parse(line)),inputs:plan.inputs,checkpoint})
     }else{
      if(source.kind!=='model'||source.task!=='recipe')return fail(409)
      if(spec&&Object.hasOwn(spec,'replay')){
       const parents=JSON.parse(source.inputs) as Link[]
       if(parents.length!==1||parents[0]!.kind!=='dataset')return fail(409)
       const fitSource=artifact(db,actor,parents[0]!)
       if(JSON.parse(source.proof).evidence.source!==fitSource.sha)return fail(409)
       payload=JSON.stringify({model:JSON.parse(source.body),fit:fitSource.body.split('\n').map(s=>JSON.parse(s)),replay:spec.replay})
      }else payload=JSON.stringify({dev:spec,model:JSON.parse(source.body)})
     }
    }
    const run=()=>specialize(training?'cpu-fit':batch?'screen-batch':task,payload)
     const key:TaskKey={projectId:project as Id,versionId:version as Id,phase:plan?.nodes.find(n=>n.id===task)?.phase??'implementation',taskId:task as Id}
     const result=plan?await executeOnce(db,{
       key,
       graphRevision:current.revision,attempt:nextAttempt(db,key,current.revision),provider:'local',build:plan.planDigest,device:'local.specialization.'+sha(scope),
       inputs:sha([label,raw,actor]),checkpoint:null
     },{
       lease:{device:'local.specialization.'+sha(scope),expires:Date.now()+30000},
       run:async()=>{try{return {state:'complete',receipt:await run()}}catch{return {state:'failed'}}},
       observe:async()=>({state:'unknown'}),identity:async()=>null,cancel:async()=>fail(409)
     },async()=>{
       await recheck()
       if(profile(db,scope).revision!==current.revision||inputsDigest(db,actor,links)!==plan.inputs)return fail(409)
     }) as Awaited<ReturnType<typeof run>>:await run().catch(()=>fail())
    evidence={input:hash(raw),worker:result.sha256}
    if(training||task==='score-dev'){
     body=JSON.stringify(result.value)
     kind=training?('adapter' in result.value?'model':'recipe'):'report'
     evidence={worker:result.sha256,input:hash(raw),source:inputs[0]!.sha,resume:training?resumeId:undefined}
    }else if(task==='screen-fit'){
     const {report,rows}=result.value
     kind=screened(report)?'dataset':'report'
     body=kind==='dataset'?rows.map(r=>JSON.stringify(r)).join('\n'):JSON.stringify(report)
     evidence={worker:result.sha256,screen:report,...(bilingual?{coverage:coverage(rows as {direction:string,group:string}[])}:{}),...(batch?{fitDigest:kind==='dataset'?hash(body):null,input:hash(raw)}:{})}
    }else if(task==='model-ref'){
     kind='model';body=JSON.stringify(result.value)
    }else{
     kind='recipe';body=JSON.stringify({...result.value,fit})
    }
   }
  }
  if(bilingual&&task==='recipe'&&kind==='model'){
   const direction=JSON.parse(inputs[0]!.body.split('\n')[0]!).direction
   evidence={...evidence as object,direction}
  }
  if(!body||body.length>262144)return fail()
  output={id:randomUUID(),project,version,kind,label,task,author:actor,inputs:JSON.stringify(required),body,sha:hash(body),
   proof:JSON.stringify({domains,evidence,journal:general?sha(journal):undefined,plan:plan?.planDigest}),review:null,created:new Date().toISOString()}
 }else if(action==='accept'){
  const row=db.select<Row>('SELECT * FROM engineering_outputs WHERE project=? AND version=? AND id=?',[project,version,text(input.id)],1)[0]
  if(!row||row.review||input.sha!==row.sha||hash(row.body)!==row.sha)return fail(409)
  if(row.kind==='recipe'&&row.task==='recipe'&&JSON.parse(row.body).state==='paused')return fail(409)
  if(general&&(!journal.retro||JSON.parse(row.proof).journal!==sha(journal)))return fail(409)
  if(JSON.parse(row.proof).plan!==plan?.planDigest||!state.steps.includes(row.task)||JSON.stringify(JSON.parse(row.proof).domains)!==JSON.stringify(domains))return fail(409)
  if(row.inputs!==JSON.stringify(links.filter(l=>l.task===(study&&row.task==='register-study'?'compare':row.task))))return fail(409)
  const batch=row.kind==='dataset'&&governed(plan?.locks)
  if(batch)batchProof(row)
  const sealed=batch||(study&&['register-study','compare'].includes(row.task))
  review=JSON.stringify({actor,proofDigest:sealed?hash(row.proof):undefined,reason:text(input.reason,2048),sha:row.sha,time:new Date().toISOString(),method:'manual'})
 }else return fail()
 await recheck()
 const revision=db.snapshot().revision
 if(profile(db,scope).revision!==current.revision)return fail(409)
 if(nextPlan&&inputsDigest(db,actor,links)!==nextPlan.inputs)return fail(409)
 if(nextPlan&&action==='pin'&&nextPlan.planDigest!==preview(db,actor,current,nextPlan.type,input.facets as string[]).planDigest)return fail(409)
 if(active(db,scope)||((update||nextPlan!==undefined||['configure','link','unlink'].includes(String(action)))&&dispatchActive(db,scope)))return fail(409)
 if(approve&&!db.select('SELECT id FROM domain_lessons WHERE project=? AND version=? AND id=? AND reviewer IS NULL AND author<>?',[project,version,approve,actor],1).length)return fail(403)
 if(action==='link'){
  const added=links.at(-1)!
  if(!readable(db,actor,added))return fail(403)
  if(added.id)artifact(db,actor,added)
 }
 if(review||output){
  const record=output??db.select<Row>('SELECT * FROM engineering_outputs WHERE id=?',[String(input.id)],1)[0]!
  for(const l of JSON.parse(record.inputs) as Link[])artifact(db,actor,l)
  if(record.task==='QA'){
   const qa=currentProof(db,actor,{projectId:project as Id,versionId:version as Id,phase:'testing',taskId:'QA' as Id})
   const e=JSON.parse(record.proof).evidence
   if(!qa?.businessDigest||qa.state!=='CHANGED'||qa.candidate!==e.candidate||qa.requestId!==e.request)return fail(409)
   for(const task of ['D1','IT','Q1','Q2','Q3']){
    const proof=currentProof(db,actor,{projectId:project as Id,versionId:version as Id,phase:['IT','D1'].includes(task)?'implementation':'testing',taskId:task as Id})
    if(!proof?.businessDigest||proof.state!=='CHANGED'||proof.candidate!==qa.candidate||
       (task.startsWith('Q')&&proof.plan!==qa.plan)||(task==='D1'&&hash(proof.output)!==record.sha))return fail(409)
   }
  }
 }
 if(output&&db.select('SELECT id FROM engineering_outputs WHERE project=? AND version=? AND label=?',[project,version,output.label],1).length)return fail(409)
 if(action==='link'&&links.some(l=>!l.id&&waitingCycle(profiles(db),scope,l)))return fail(409)
 const lessonId=randomUUID()
 const result=db.transact(revision,tx=>{
  if(update&&plan)tx.run('INSERT INTO general_history VALUES(?,?,?,?,?)',[project,version,plan.planDigest,current.revision+1,JSON.stringify(update)])
  if(nextPlan!==undefined)tx.run('INSERT INTO domain_plans VALUES(?,?,?,?,?)',[project,version,current.revision+1,actor,JSON.stringify(nextPlan)])
  if(lesson)tx.run('INSERT INTO domain_lessons VALUES(?,?,?,?,?,?,?,NULL)',[project,version,lessonId,lesson.domain,actor,lesson.note,lesson.limit])
  if(approve)tx.run('UPDATE domain_lessons SET reviewer=? WHERE id=?',[actor,approve])
  if(output)tx.run('INSERT INTO engineering_outputs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
   [output.id,project,version,output.kind,output.label,output.task,actor,output.inputs,output.body,output.sha,output.proof,null,output.created])
  if(review)tx.run('UPDATE engineering_outputs SET review=? WHERE id=? AND project=? AND version=? AND review IS NULL',[review,String(input.id),project,version])
  tx.run('INSERT OR REPLACE INTO engineering_profiles VALUES(?,?,?,?,?)',[project,version,current.revision+1,JSON.stringify(domains),JSON.stringify(links)])
 })
 if(result.kind!=='applied')return fail(409)
 return {revision:current.revision+1,id:lesson?lessonId:output?.id??null}
}
