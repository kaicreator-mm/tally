import {migration} from '../storage/index.ts'
import type {Store} from '../storage/index.ts'
import {digest} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'

// The names on the left are audit keys only, never module paths or commands.
export const intents=[
 ["inspectTaskReadiness","readiness-observation","claims.assess"],
 ["admitClaimedTask","claim-execution-admission","claims.acquireLease"],
 ["runLocalCodexAttempt","local-codex-attempt","agent-adapters.runCli"],
 ["joinReviewedCandidates","reviewer-candidate-join","verifier.sealCandidate"],
 ["reviewSingleCandidate","single-candidate-review","verifier.verifyIndependent"],
 ["publishReviewedCandidate","reviewed-candidate-publication","verifier.publishReviewed"],
 ["freezeProductIntake","product-intake-freeze","designs.decide.freeze"],
 ["admitProjectIntake","project-intake-admission","projects.bindProject"],
 ["persistMaintenanceDraft","maintenance-draft-persist","delivery.draftMaintenance"],
 ["freezeReviewedMaintenanceCandidate","maintenance-candidate-freeze","delivery.freezeMaintenance"],
 ["publishMaintenanceIssue","maintenance-issue-publication","delivery.publishMaintenance"],
 ["recordTaskLearningOutcome","task-learning-outcome","experience.recordExperience"],
 ["deliverQualifiedRelease","qualified-release-delivery","delivery.assessDelivery + operations-runtime.requestSwitch"],
 ["addNativeTaskDependency","native-task-dependency-write","planning.addDependency"],
 ["freezeVersionTaskDag","version-task-dag-freeze","planning.freezeGraph"],
 ["persistProductDraft312","product-review-draft-persist","designs.decide.revise"],
 ["freezeProductReview312","product-review-witness-freeze","designs.decide.review + approve + freeze"]
] as const
export const CUTOVER=[migration('cutover/1',tx=>{
 tx.run('CREATE TABLE generation_history(seq INTEGER PRIMARY KEY,body TEXT NOT NULL)',[])
 tx.run('CREATE UNIQUE INDEX generation_operations ON generation_history(json_extract(body,\'$.operation\')) WHERE json_extract(body,\'$.mode\')=\'VERIFYING\'',[])
})]
type State={seq:number,generation:number,build:string,previous:string|null,mode:'ACTIVE'|'ISOLATED'|'DRAINED'|'VERIFYING',
 operation:string,reason:string,proof:string}
type Inventory={source:string,generation:number,independent:boolean,unresolved:string[],writers:number[],oldPermissions:string[],
 authority:string,intents:{name:string,effect:string,receipt:string}[]}
type Ready={source:string,generation:number,build:string,installed:string,artifact:string,verified:boolean,rollback:string,
 restoreVerified:boolean,u1:boolean,operation:string}
type Observed={build:string,generation:number,observed:string,operation:string,writers:number[],read:boolean,write:boolean,restored:boolean}
const pin=(v:string)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const valid=(v:string)=>typeof v==='string'&&v.length<=512&&v.trim().length>0
const empty=(v:unknown[])=>Array.isArray(v)&&!v.length
const head='SELECT body FROM generation_history ORDER BY seq DESC LIMIT 1'
type Row={body:string}
export function readState(db:Store):State{
 const x=db.select<Row>(head,[],1)[0]
 if(!x)throw Error('UNINITIALIZED')
 return JSON.parse(x.body)
}
export function history(db:Store):State[]{
 return db.select<Row>('SELECT body FROM generation_history ORDER BY seq',[],10000).map(x=>JSON.parse(x.body))
}
function save(db:Store,old:State|null,next:State){
 const r=db.transact(db.snapshot().revision,tx=>{
  const held=tx.get<Row>(head,[])
  if((held?digest(JSON.parse(held.body)):null)!==(old?digest(old):null))throw Error('STALE')
  // Inspect the same snapshot the fence is committed on. An external "empty" report cannot
  // overrule a live lease, an unfinished process or an effect without a read-back receipt.
  if(old&&next.mode!=='ISOLATED'){
   const pending=tx.get<{blocked:number}>(`SELECT (
    EXISTS(SELECT 1 FROM claim_leases WHERE claim_id IS NOT NULL)
    OR EXISTS(SELECT 1 FROM candidate_actions WHERE receipt IS NULL)
    OR EXISTS(SELECT 1 FROM workspace_patches WHERE receipt IS NULL)
    OR EXISTS(SELECT 1 FROM publication_ops WHERE receipt IS NULL)
    OR EXISTS(SELECT 1 FROM switches WHERE result IS NULL)
    OR EXISTS(SELECT 1 FROM executor_runs WHERE COALESCE(json_extract(record,'$.state'),'')<>'EXITED')
    OR EXISTS(SELECT 1 FROM dispatch_requests d WHERE COALESCE(json_extract(d.body,'$.state'),'') NOT IN
       ('CHANGED','NO_CHANGE','INVALID_TREE','TIMEOUT','FAILED','REVISED') AND NOT (
        COALESCE(json_extract(d.body,'$.state'),'')='SUPERSEDED' AND EXISTS (
         SELECT 1 FROM dispatch_requests r JOIN dispatch_changes c ON c.id=r.id
         JOIN chat_outbox a ON a.request=d.id JOIN chat_outbox b ON b.request=r.id
         WHERE r.id=json_extract(d.body,'$.reason') AND json_extract(r.body,'$.state')='REVISED'
         AND a.thread=b.thread AND a.round<b.round
         AND json_extract(a.body,'$.request.kind')='applyPatch' AND json_extract(b.body,'$.request.kind')='applyPatch'
         AND json_extract(a.body,'$.targetRevision')=json_extract(b.body,'$.targetRevision')
         AND json_extract(d.body,'$.binding')=json_extract(r.body,'$.binding'))))
    OR EXISTS(SELECT 1 FROM chat_outbox o WHERE NOT EXISTS(SELECT 1 FROM dispatch_requests r WHERE r.id=o.request))
   ) AS blocked`,[])
   if(pending?.blocked!==0)next={...old,seq:old.seq+1,mode:'ISOLATED',reason:'LOCAL_UNRESOLVED',proof:next.proof}
  }
  tx.run('INSERT INTO generation_history VALUES(?,?)',[next.seq,JSON.stringify(next)])
 })
 if(r.kind!=='applied')throw Error('ISOLATED')
 const stored=readState(db)
 if(digest(stored)!==digest(next))throw Error('RECONCILE')
 return stored
}
// First start is allowed only on a brand-new, empty installation. A missing ledger is never repaired here.
export function initialize(db:Store,build:string){
 if(db.snapshot().revision!==0||!pin(build))throw Error('NOT_FRESH')
 return save(db,null,{seq:1,generation:1,build,previous:null,mode:'ACTIVE',operation:'initialize',reason:'new',proof:build})
}
export function isolate(db:Store,s:State,reason:string){
 return save(db,s,{...s,seq:s.seq+1,mode:'ISOLATED',reason,proof:digest([s.proof,reason])})
}
// Only a trusted controller supplies the externally observed inventory. No HTTP route accepts it.
export function drain(db:Store,s:State,inventory:Inventory){
 const x=inventory
 if(!x||x.source!==s.build||x.generation!==s.generation||x.independent!==true||!valid(x.authority)||!empty(x.unresolved)||
   !empty(x.writers)||!empty(x.oldPermissions)||!Array.isArray(x.intents)||x.intents.length!==intents.length||
   !intents.every(([name,effect])=>x.intents.some(r=>r?.name===name&&r.effect===effect&&valid(r.receipt)))||
   new Set(x.intents.map(r=>r.receipt)).size!==intents.length)return isolate(db,s,'INCOMPLETE_DRAIN')
 return save(db,s,{...s,seq:s.seq+1,mode:'DRAINED',reason:'readback',proof:digest(x)})
}
function prepare(db:Store,s:State,p:Ready,revert:boolean){
 if(s.mode!=='DRAINED'||s.build!==p.source||s.generation!==p.generation||!valid(p.operation)||!pin(p.build)||p.build===s.build||
   p.installed!==p.build||p.artifact!==p.build||p.u1!==true||p.verified!==true||p.restoreVerified!==true||p.rollback!==s.build||
   (revert&&p.build!==s.previous))throw Error('NOT_QUALIFIED')
 return save(db,s,{seq:s.seq+1,generation:s.generation+1,mode:'VERIFYING',build:p.build,previous:s.build,
  operation:p.operation,reason:revert?'rollback':'switch',proof:digest(p)})
}
export const switchGeneration=(db:Store,s:State,p:Ready)=>prepare(db,s,p,false)
export const revertGeneration=(db:Store,s:State,p:Ready)=>prepare(db,s,p,true)
export function confirm(db:Store,s:State,o:Observed){
 if(s.mode!=='VERIFYING')throw Error('STALE')
 if(!o||s.generation!==o.generation||s.build!==o.build||o.observed!==s.build||o.operation!==s.operation||
  !Array.isArray(o.writers)||o.writers.length!==1||o.writers[0]!==s.generation||o.read!==true||o.write!==true||o.restored!==true)
  return isolate(db,s,'UNCONFIRMED')
 return save(db,s,{...s,seq:s.seq+1,mode:'ACTIVE',proof:digest(o),reason:'confirmed'})
}
// The generation check and the business mutation share the same SDK transaction.
// An obsolete process keeps no authority when a previous build returns at a new generation.
export function writer(db:Store,pin:State):Store{
 const active=(s:State)=>s.mode==='ACTIVE'&&pin.mode==='ACTIVE'&&s.seq===pin.seq&&s.generation===pin.generation&&s.build===pin.build
 const fence=new Error('GENERATION_FENCED')
 return {...db,transact(expected,work){
  if(!active(readState(db))||work.constructor.name==='AsyncFunction')return {kind:'refused',reason:'ISOLATED'}
  try{
   return db.transact(expected,tx=>{
    const row=tx.get<Row>(head,[])
    if(!row||!active(JSON.parse(row.body)))throw fence
    return work(tx)
   })
  }catch(e){if(e===fence)return {kind:'refused',reason:'ISOLATED'};throw e}
 }}
}
