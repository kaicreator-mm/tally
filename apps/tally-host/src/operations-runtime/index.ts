import {migration} from '../storage/index.ts'
import type {Store} from '../storage/index.ts'
import {digest,requireFact as check,valid} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'
export const OPERATIONS_RUNTIME=[migration('operations-runtime/1',tx=>{
 tx.run('CREATE TABLE switches(pin TEXT NOT NULL,action TEXT NOT NULL,command TEXT NOT NULL,result TEXT,PRIMARY KEY(pin,action))',[])
 tx.run('CREATE TABLE health_log(seq INTEGER PRIMARY KEY,pin TEXT NOT NULL,report TEXT NOT NULL,state TEXT NOT NULL)',[])
})]
type Stage={repoId:string,commit:string,tree:string,target:string,artifact:string,baseline:string,report:string,script:string,
 rollback:string,checks:string[],probes:string[],window:number}
type Action='switch'|'recover'|'rollback'
type Command={pin:string,action:Action,desired:string,reason:string,target:string}
type CI={repoId:string,commit:string,pipeline:string,name:string,state:string}
type Facts={stage:Stage,approval:null|{pin:string,action:Action,owner:string,expires:number},now:number,release:boolean,
 ci:CI[],staged:string,compatible:boolean,rollbackReady:boolean,isolated:boolean}
type Observation=Command&{actual:string}
type Port={read:()=>Facts,send:(cmd:Command)=>void|Promise<void>,readback:(cmd:Command)=>Observation|null|Promise<Observation|null>}
export const stagingKey=(stage:Stage)=>digest(stage)
export function verifyStaging(pin:string,f:Facts){
 const s=f.stage
 check(stagingKey(s)===pin&&f.staged===pin&&f.compatible===true&&f.rollbackReady===true&&
  [s.target,s.repoId,s.baseline,s.rollback].every(valid)&&[s.artifact,s.script,s.report].every(v=>/^[a-f0-9]{64}$/.test(v))&&
  [s.commit,s.tree].every(v=>/^[a-f0-9]{40}$/.test(v))&&Number.isSafeInteger(s.window)&&s.window>0&&
  s.probes.length&&s.probes.every(valid)&&s.checks.length&&s.checks.every(name=>{
   const rows=f.ci.filter(x=>x.name===name)
   return rows.length===1&&rows[0]?.repoId===s.repoId&&rows[0].commit===s.commit&&rows[0].state==='success'&&valid(rows[0].pipeline)
  }),'STAGING')
 return s
}
export function operations(db:Store,port:Port){
 function get(pin:string,action:Action){
  return db.select<{command:string,result:string|null}>('SELECT command,result FROM switches WHERE pin=? AND action=?',[pin,action],1)[0]
 }
 function health(pin:string){
  return db.select<{state:string}>('SELECT state FROM health_log WHERE pin=? ORDER BY seq DESC LIMIT 1',[pin],1)[0]?.state
 }
 async function issue(pin:string,action:Action,reason:string){
  const revision=db.snapshot().revision
  const facts=structuredClone(port.read()),s=facts.stage
  const old=get(pin,action)
  // Only the journal can supply a previous command. A newer staging pin
  // may observe that exact effect on the same target, never send it again.
  check(valid(reason)&&(old||pin===stagingKey(s)),'DRIFT')
  const command:Command=old?JSON.parse(old.command):
   {pin,action,reason,desired:action==='rollback'?s.rollback:s.artifact,target:s.target}
  if(old)check(command.pin===pin&&command.action===action&&command.reason===reason&&command.target===s.target,'REUSED')
  else{
   verifyStaging(pin,facts)
   const a=facts.approval
   check(a&&a.pin===pin&&a.action===action&&valid(a.owner)&&a.expires>facts.now&&facts.release===true,'AUTHORITY')
   if(action!=='switch'){
    check(get(pin,'switch')?.result&&facts.isolated===true&&health(pin)==='ISOLATE','ISOLATE_FIRST')
    check(!get(pin,action==='rollback'?'recover':'rollback'),'CONFLICT')
   }
   const saved=db.transact(revision,tx=>{
    const pending=tx.get("SELECT pin FROM switches WHERE result IS NULL AND json_extract(command,'$.target')=? LIMIT 1",[command.target])
    if(pending)return false
    tx.run('INSERT INTO switches VALUES(?,?,?,NULL)',[pin,action,JSON.stringify(command)])
    return true
   })
   check(saved.kind==='applied'&&saved.value,'CONFLICT')
   const latest=port.read()
   verifyStaging(pin,latest)
   check(digest(latest.approval)===digest(a)&&latest.now<a.expires&&latest.release===true&&
     (action==='switch'||latest.isolated===true),'REVOKED')
   try{await port.send({...command})}catch{/* Read the target once. No replay. */}
  }
  const r=await port.readback({...command})
  if(!r)return {state:'UNKNOWN',pin,action}
  const {actual,...seen}=r
  check(actual===command.desired&&digest(seen)===digest(command)&&port.read().stage.target===command.target,'READBACK')
  if(!old?.result){
   const stored=db.transact(db.snapshot().revision,tx=>tx.run('UPDATE switches SET result=? WHERE pin=? AND action=? AND result IS NULL',[JSON.stringify(r),pin,action]))
   check(stored.kind==='applied'&&digest(JSON.parse(get(pin,action)!.result!))===digest(r),'CONFLICT')
  }
  return {state:'OBSERVED',pin,action,actual}
 }
 function observeHealth(pin:string,report:{elapsed:number,checks:Record<string,boolean>}){
  const revision=db.snapshot().revision,s=port.read().stage
  check(stagingKey(s)===pin&&get(pin,'switch')?.result,'UNKNOWN')
  const repair=get(pin,'rollback')??get(pin,'recover')
  const state=(!repair||repair.result)&&Number.isFinite(report.elapsed)&&report.elapsed>=s.window&&
   s.probes.length&&s.probes.every(k=>Object.hasOwn(report.checks,k)&&report.checks[k]===true)?'HEALTHY':'ISOLATE'
  const saved=db.transact(revision,tx=>{
   const last=tx.get<{pin:string}>("SELECT pin FROM switches WHERE json_extract(command,'$.target')=? ORDER BY rowid DESC LIMIT 1",[s.target])
   const pending=tx.get("SELECT pin FROM switches WHERE result IS NULL AND json_extract(command,'$.target')=? LIMIT 1",[s.target])
   check(last?.pin===pin&&!pending,'UNKNOWN')
   tx.run('INSERT INTO health_log(pin,report,state) VALUES(?,?,?)',[pin,JSON.stringify(report),state])
  })
  check(saved.kind==='applied','CONFLICT')
  return state
 }
 function reconcile(pin:string,action:Action){
  const row=get(pin,action)
  check(row,'UNKNOWN')
  return issue(pin,action,JSON.parse(row.command).reason)
 }
 return {reconcile,requestSwitch:(pin:string)=>issue(pin,'switch','authorized'),observeHealth,
  recover:(pin:string,reason:string)=>issue(pin,'recover',reason),rollback:(pin:string,reason:string)=>issue(pin,'rollback',reason)}
}
