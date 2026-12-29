import {createHash,randomUUID} from 'node:crypto'
import {migration,type Store} from '../storage/index.ts'
import {Refusal,type Id} from '../ports/index.ts'
import {compose,waitingCycle,type Link,type Scope} from '../../../../packages/tally-engineering-business/src/domains.ts'
import {screened} from '../../../../packages/tally-data-business/src/index.ts'
import {fitInputs} from '../../../../packages/tally-model-business/src/index.ts'
import {compare} from '../../../../packages/tally-research-business/src/index.ts'
import {specialize} from '../elements/r8/port.mjs'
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
function profile(db:Store,s:Scope){
 const row=db.select<Profile>('SELECT * FROM engineering_profiles WHERE project=? AND version=?',[s.project,s.version],1)[0]
 return row?parse(row):{...s,revision:0,domains:['engineering','software'],links:[] as Link[]}
}
export function waiting(db:Store,key:{projectId:string,versionId:string,taskId:string}){
 return profile(db,{project:key.projectId,version:key.versionId}).links.some(l=>l.task===key.taskId&&!l.id)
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
 const names=['report','dataset','recipe','software']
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
  if(!state.steps.includes(task)||!['report','screen-fit','recipe','compare','QA'].includes(task))return fail()
  const required=links.filter(l=>l.task===task)
  if(required.some(l=>!l.id))return fail(409)
  const inputs=required.map(l=>artifact(db,actor,l))
  let body='',kind='report',evidence:unknown
  if(task==='QA'){
   const proof=(phase:'implementation'|'testing',taskId:string)=>latestProof(db,{projectId:project as Id,versionId:version as Id,phase,taskId:taskId as Id})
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
   if(task==='report')body=raw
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
  if(row.inputs!==JSON.stringify(links.filter(l=>l.task===row.task)))return fail(409)
  review=JSON.stringify({actor,reason:text(input.reason,2048),sha:row.sha,time:new Date().toISOString(),method:'manual'})
 }else return fail()
 await recheck()
 const revision=db.snapshot().revision
 if(profile(db,scope).revision!==current.revision)return fail(409)
 for(const l of links)if(!readable(db,actor,l))return fail(403)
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
