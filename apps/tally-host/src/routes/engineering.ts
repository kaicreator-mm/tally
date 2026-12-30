import {findOutputs,outputManifest} from '../elements/r108/port.mjs'
import {createHash,randomUUID} from 'node:crypto'
import {migration,type Store} from '../storage/index.ts'
import {Refusal,type Id} from '../ports/index.ts'
import {compose,waitingCycle,type Link,type Scope} from '../../../../packages/tally-engineering-business/src/domains.ts'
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
 if(!inputs.length&&config.domains.join(',')==='engineering,software')return []
 return [JSON.stringify({domains:selected.domains,rules:selected.rules,inputs})]
}
// A later stage consumes earlier stages. Q2 and Q3 are siblings.
const ancestors:Record<string,string[]>={
 PRD:[],ARCH:['PRD'],D1:['PRD','ARCH'],IT:['PRD','ARCH','D1'],
 Q1:['PRD','ARCH','D1','IT'],Q2:['PRD','ARCH','D1','IT','Q1'],
 Q3:['PRD','ARCH','D1','IT','Q1'],QA:['PRD','ARCH','D1','IT','Q1','Q2','Q3']
}
export function businessDigest(db:Store,actor:string,key:TaskKey){
 const s={project:key.projectId,version:key.versionId}
 const task=key.taskId
 const p=profile(db,s)
 const tasks=new Set([task,...(Object.hasOwn(ancestors,task)?ancestors[task]!:[])])
 const links=p.links.filter(l=>tasks.has(l.task))
 if(links.some(l=>!l.id))return null
 const pins=links.map(l=>[l.task,l.project,l.version,l.kind,l.id,artifact(db,actor,l).sha])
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
 return r
}
export async function engineering(db:Store,actor:Id,scope:Scope,input:Record<string,unknown>,write:boolean,recheck:()=>Promise<unknown>){
 const {project,version}=scope
 const current=profile(db,scope)
 const state=compose(current.domains)
 if(!write){
  if(input.manifest!==undefined){
   if(input.search!==undefined)return fail()
   const row=db.select<Row>('SELECT * FROM engineering_outputs WHERE project=? AND version=? AND id=? AND review IS NOT NULL',
    [project,version,text(input.manifest)],1)[0]
   if(!row||row.sha!==input.sha||hash(row.body)!==row.sha)return fail(409)
   return outputManifest(row)
  }
  if(input.search!==undefined){
   const term=text(input.search,256)
   if(/[\r\n]/.test(term)||Buffer.from(term).toString()!==term)return fail()
   const rows=db.select<Pick<Row,'project'|'version'|'id'|'kind'|'label'|'sha'>>(
    "SELECT o.project,o.version,o.id,o.kind,o.label,o.sha FROM engineering_outputs o JOIN grants g ON g.project_id=o.project WHERE g.account_id=? AND g.access IN ('read','write') AND o.review IS NOT NULL AND NOT(o.project=? AND o.version=?) ORDER BY o.rowid DESC LIMIT 1001",[actor,project,version],1001)
   return {...findOutputs(actor,rows.slice(0,1000),term),limited:rows.length>1000}
  }
  const outputs=db.select<Row>('SELECT * FROM engineering_outputs WHERE project=? AND version=? ORDER BY rowid DESC',[project,version],1000)
  const refs=profiles(db).filter(p=>p.links.some(l=>same(l,scope)&&l.id)&&readable(db,actor,p)).flatMap(p=>
    p.links.filter(l=>same(l,scope)&&l.id).map(l=>({project:p.project,version:p.version,task:l.task,id:l.id})))
  const catalog=db.select<Pick<Row,'project'|'version'|'id'|'kind'|'label'|'sha'>>(
   "SELECT o.project,o.version,o.id,o.kind,o.label,o.sha FROM engineering_outputs o JOIN grants g ON g.project_id=o.project WHERE g.account_id=? AND g.access IN ('read','write') AND o.review IS NOT NULL ORDER BY o.rowid DESC",[actor],10000)
  return {...current,...state,outputs,refs,catalog}
 }
 if(input.revision!==current.revision)return fail(409)
 const action=input.action
 let links=current.links,domains=current.domains
 let output:Row|undefined,review:string|undefined
 const names=['report','dataset','recipe','model','software','milestone']
 if(action==='configure'){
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
  if(!state.steps.includes(task)||!['report','milestone','screen-fit','recipe','model-ref','compare','QA'].includes(task))return fail()
  const required=links.filter(l=>l.task===task)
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
   if(task==='report'||task==='milestone'){body=raw;kind=task}
   else if(task==='compare'){
    try{body=JSON.stringify(compare(raw))}catch{return fail()}
   }else{
    const fit=fitInputs(inputs)
    if(task==='recipe'&&!fit.length)return fail(409)
    const result=await specialize(task,raw).catch(()=>fail())
    evidence={input:hash(raw),worker:result.sha256}
    if(task==='screen-fit'){
     const {report,rows}=result.value
     kind=screened(report)?'dataset':'report'
     body=kind==='dataset'?rows.map(r=>JSON.stringify(r)).join('\n'):JSON.stringify(report)
     evidence={worker:result.sha256,screen:report}
    }else if(task==='model-ref'){
     kind='model';body=JSON.stringify(result.value)
    }else{
     kind='recipe';body=JSON.stringify({...result.value,fit})
    }
   }
  }
  if(!body||body.length>262144)return fail()
  output={id:randomUUID(),project,version,kind,label,task,author:actor,inputs:JSON.stringify(required),body,sha:hash(body),
   proof:JSON.stringify({domains,evidence}),review:null,created:new Date().toISOString()}
 }else if(action==='accept'){
  const row=db.select<Row>('SELECT * FROM engineering_outputs WHERE project=? AND version=? AND id=?',[project,version,text(input.id)],1)[0]
  if(!row||row.review||input.sha!==row.sha||hash(row.body)!==row.sha)return fail(409)
  if(!state.steps.includes(row.task)||JSON.stringify(JSON.parse(row.proof).domains)!==JSON.stringify(domains))return fail(409)
  if(row.inputs!==JSON.stringify(links.filter(l=>l.task===row.task)))return fail(409)
  review=JSON.stringify({actor,reason:text(input.reason,2048),sha:row.sha,time:new Date().toISOString(),method:'manual'})
 }else return fail()
 await recheck()
 const revision=db.snapshot().revision
 if(profile(db,scope).revision!==current.revision)return fail(409)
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
 const result=db.transact(revision,tx=>{
  if(output)tx.run('INSERT INTO engineering_outputs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
   [output.id,project,version,output.kind,output.label,output.task,actor,output.inputs,output.body,output.sha,output.proof,null,output.created])
  if(review)tx.run('UPDATE engineering_outputs SET review=? WHERE id=? AND project=? AND version=? AND review IS NULL',[review,String(input.id),project,version])
  tx.run('INSERT OR REPLACE INTO engineering_profiles VALUES(?,?,?,?,?)',[project,version,current.revision+1,JSON.stringify(domains),JSON.stringify(links)])
 })
 if(result.kind!=='applied')return fail(409)
 return {revision:current.revision+1,id:output?.id??null}
}
