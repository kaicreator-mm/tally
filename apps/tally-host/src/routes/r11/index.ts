// R11-G01 Host wiring: one authorized route surface over B01 intake, C01 persistent worker,
// D01 fixed train/reload, E01 persisted evaluation vault and F01 persisted chat/task receipts.
// Host derives actor/grant from the session, owns every path and never trusts HTTP auth fields.
import {createHash} from 'node:crypto'
import {existsSync,lstatSync,readFileSync,realpathSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {dirname,isAbsolute,join,relative,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import type {SQLiteTransaction} from '@kaicreator/domain-harness'
import {migration,type Migration} from '../../storage/migrations.ts'
import type {Store} from '../../storage/store.ts'
import {Refusal} from '../../ports/index.ts'
import {canonical} from '../../../../../packages/tally-contracts/src/extensions.ts'
import type {Attempt} from '../../../../../packages/tally-contracts/src/extensions.ts'
import type {Step} from '../../entry.ts'
import {parseRunSpec,runEffect,sha256} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import type {RunSpec} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {importR11Intake,parseIntakeManifest} from '../../../../../packages/tally-data-business/src/r11/index.ts'
import {createFixedTrainingRequest,FIXED_CPU_CODE_DIGEST} from '../../../../../packages/tally-model-business/src/r11/index.ts'
import type {FixedTrainingRequest} from '../../../../../packages/tally-model-business/src/r11/index.ts'
import {freezeEvaluation,recomputeEvaluation,reevaluateEvaluation,reviewEvaluation} from '../../../../../packages/tally-research-business/src/r11/index.ts'
import {
 archiveDailySummary,continueCrossDay,createChatState,fillProposalFields,inspectR14Capability,
 listDailySummaries,listProjectProposals,revokeSourceRef,submitChatInput,withdrawSummary,confirmProposal,
} from '../../../../../packages/tally-engineering-business/src/r11/index.ts'
import type {AuthContext,ChatState,R14Bindings,TaskPort,VisibleTask} from '../../../../../packages/tally-engineering-business/src/r11/index.ts'
import {cancelObserved,executeOnce,nextAttempt,checkpointBinding,type WorkerPort} from '../../domains/state.ts'
import {confirmWorkerFailure} from '../../domains/r11/recovery.ts'
import {leaseOf,workerOf,workerTimeline} from '../../domains/r11/worker.ts'
import {createPersistentWorkerPort} from '../../specialization/r11/worker/index.ts'
import {createTrainWorkerPort,TRAIN_WORKER_ENTRY} from './train-worker.ts'

const defaultWorkerEntry=fileURLToPath(new URL('../../specialization/r11/worker/worker-entry.ts',import.meta.url))
const defaultTrainEntry=fileURLToPath(new URL('../../specialization/r11/train/entry.py',import.meta.url))
const defaultReloadEntry=fileURLToPath(new URL('../../specialization/r11/train/reload.py',import.meta.url))
// Every fixed R11 runtime entry that must exist in the installed package (same set staged by
// scripts/v220/package/stage.mjs). Missing any of them makes preflight/submit refuse 503 before
// any ledger row is recorded.
const FIXED_RUNTIME_ENTRIES:readonly string[]=[
 defaultWorkerEntry,
 fileURLToPath(new URL('../../specialization/r11/worker/index.ts',import.meta.url)),
 fileURLToPath(new URL('../../specialization/r11/worker/process-tree.ts',import.meta.url)),
 defaultTrainEntry,
 fileURLToPath(new URL('../../specialization/r11/train/fixed.py',import.meta.url)),
 defaultReloadEntry,
 fileURLToPath(new URL('../../specialization/r11/intake/cli.py',import.meta.url)),
 fileURLToPath(new URL('../../specialization/r11/intake/core.py',import.meta.url)),
 fileURLToPath(new URL('../../specialization/r11/eval/index.ts',import.meta.url)),
 fileURLToPath(import.meta.url),
 fileURLToPath(new URL('./train-worker.ts',import.meta.url)),
 TRAIN_WORKER_ENTRY,
 fileURLToPath(new URL('../../domains/r11/worker.ts',import.meta.url)),
 fileURLToPath(new URL('../../domains/r11/recovery.ts',import.meta.url)),
 fileURLToPath(new URL('../../../../../packages/tally-model-business/src/r11/index.ts',import.meta.url)),
 fileURLToPath(new URL('../../../../../packages/tally-data-business/src/r11/intake.ts',import.meta.url)),
 fileURLToPath(new URL('../../../../../packages/tally-research-business/src/r11/index.ts',import.meta.url)),
 fileURLToPath(new URL('../../../../../packages/tally-engineering-business/src/r11/index.ts',import.meta.url)),
]
const HEX=/^[a-f0-9]{64}$/
const ID=/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const SAFE_REL=/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/
const MANIFEST_PATH_KEYS=new Set(['file','dir','projectDir','reviewFile','admissionFile','fit_file'])
const forbiddenKeys=new Set(['auth','session','userId','actor','grantId','grantEpoch','workDir','python','workerEntry','entry','root'])
const READ_ONLY_ACTIONS=new Set(['preflight','evalReview','evalRecompute','evalReevaluate','reload','chatContinue','chatList'])
const sha=(value:unknown)=>createHash('sha256').update(canonical(value as never)).digest('hex')
function invalid(path?:string):never{throw new Refusal(422,'INVALID_INPUT',path?{path}:undefined)}
function conflict():never{throw new Refusal(409,'CONFLICT')}
function denied():never{throw new Refusal(403,'FORBIDDEN')}
function notFound():never{throw new Refusal(404,'NOT_FOUND')}
function text(value:unknown,path:string,max=4096){
 if(typeof value!=='string'||!value.trim()||value.length>max||value.includes('\0'))invalid(path)
 return value.trim()
}
function revisionInput(value:unknown){
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)invalid('revision')
 return value
}
function timeZoneOf(value:unknown){
 if(value===undefined)return undefined
 const zone=text(value,'timeZone',64)
 try{new Intl.DateTimeFormat('en-US',{timeZone:zone}).format()}catch{invalid('timeZone')}
 return zone
}
// Published r11-g01/1 stays unchanged for existing databases; new additive schema is r11-g01/2.
function migrationTables(tx:SQLiteTransaction){
 tx.run('CREATE TABLE r11_state(project TEXT NOT NULL,version TEXT NOT NULL,revision INTEGER NOT NULL,PRIMARY KEY(project,version))',[])
 tx.run('CREATE TABLE r11_grant_state(project TEXT NOT NULL,user_id TEXT NOT NULL,access TEXT NOT NULL,epoch INTEGER NOT NULL,active INTEGER NOT NULL,PRIMARY KEY(project,user_id))',[])
 tx.run('CREATE TABLE r11_plans(id TEXT PRIMARY KEY,project TEXT NOT NULL,version TEXT NOT NULL,kind TEXT NOT NULL,digest TEXT NOT NULL,'
  +'run_lock TEXT NOT NULL,device TEXT NOT NULL,state TEXT NOT NULL,task_id TEXT NOT NULL,effect TEXT,attempt INTEGER,checkpoint TEXT,'
  +'body TEXT NOT NULL,created_at INTEGER NOT NULL,created_by TEXT NOT NULL)',[])
 tx.run('CREATE TABLE r11_attempt_plans(effect TEXT PRIMARY KEY,plan_id TEXT NOT NULL)',[])
 tx.run('CREATE TABLE r11_deliveries(id TEXT PRIMARY KEY,project TEXT NOT NULL,version TEXT NOT NULL,plan_id TEXT NOT NULL,'
  +'effect TEXT NOT NULL UNIQUE,result_digest TEXT NOT NULL,body TEXT NOT NULL,actor TEXT NOT NULL,at INTEGER NOT NULL)',[])
 tx.run('CREATE TABLE r11_eval_records(record_digest TEXT PRIMARY KEY,project TEXT NOT NULL,version TEXT NOT NULL,'
  +'winner TEXT NOT NULL,body TEXT NOT NULL,actor TEXT NOT NULL,at INTEGER NOT NULL)',[])
 tx.run('CREATE TABLE r11_intakes(id TEXT PRIMARY KEY,project TEXT NOT NULL,version TEXT NOT NULL,digest TEXT NOT NULL,'
  +'status TEXT NOT NULL,body TEXT NOT NULL,actor TEXT NOT NULL,at INTEGER NOT NULL)',[])
 tx.run('CREATE TABLE r11_chat_states(user_id TEXT NOT NULL,project TEXT NOT NULL,version TEXT NOT NULL,grant_id TEXT NOT NULL,'
  +'grant_epoch INTEGER NOT NULL,state TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(user_id,project,version,grant_id,grant_epoch))',[])
 tx.run('CREATE TABLE r11_task_receipts(task_id TEXT PRIMARY KEY,idempotency_key TEXT NOT NULL UNIQUE,user_id TEXT NOT NULL,'
  +'project TEXT NOT NULL,version TEXT NOT NULL,body TEXT NOT NULL,created_at INTEGER NOT NULL)',[])
 tx.run('CREATE TABLE r11_train_runs(plan_id TEXT NOT NULL,run_id TEXT NOT NULL,project TEXT NOT NULL,version TEXT NOT NULL,'
  +'state TEXT NOT NULL,body TEXT NOT NULL,actor TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(plan_id,run_id))',[])
}
const attemptTableMigration=migration('r11-g01/2',tx=>{
 tx.run('CREATE TABLE r11_attempts(effect TEXT PRIMARY KEY,project TEXT NOT NULL,version TEXT NOT NULL,plan_id TEXT NOT NULL,'
  +'attempt INTEGER NOT NULL,body TEXT NOT NULL,created_at INTEGER NOT NULL)',[])
})
// Additive r11-g01/3: give every grants row a monotonic AUTOINCREMENT incarnation so a silent
// DELETE + immediate re-INSERT with identical access (no R11 request in between) is observable
// and refreshes the grant epoch, keeping old chat partitions from resurrecting. The published SDK
// Store rejects semicolons in prepared statements (single-statement contract), so a trigger-based
// harness is not usable here; the table rebuild is additive and copies every existing grant.
const grantLifecycleMigration=migration('r11-g01/3',tx=>{
 tx.run('ALTER TABLE r11_grant_state ADD COLUMN incarnation INTEGER NOT NULL DEFAULT 0',[])
 tx.run('ALTER TABLE grants RENAME TO r11_grants_legacy',[])
 tx.run('CREATE TABLE grants(project_id TEXT NOT NULL,account_id TEXT NOT NULL,access TEXT NOT NULL,'
  +'incarnation INTEGER PRIMARY KEY AUTOINCREMENT,UNIQUE(project_id,account_id))',[])
 tx.run('INSERT INTO grants(project_id,account_id,access) SELECT project_id,account_id,access FROM r11_grants_legacy',[])
 tx.run('DROP TABLE r11_grants_legacy',[])
})
export const R11_MIGRATIONS:readonly Migration[]=[migration('r11-g01/1',migrationTables),attemptTableMigration,grantLifecycleMigration]

export type R11HostOptions={
 dataRoot?:string,intakeRoot?:string,devices?:readonly string[],workerEntry?:string,
 trainEntry?:string,reloadEntry?:string,python?:string,now?:()=>number,
 inspectExternal?:()=>Promise<Array<{pid:number,birth:string}>>,r14?:R14Bindings|null
}
type Scope={project:string,version:string}
type Row={
 id:string,project:string,version:string,kind:string,digest:string,run_lock:string,device:string,state:string,
 task_id:string,effect:string|null,attempt:number|null,checkpoint:string|null,body:string,created_at:number,created_by:string
}
type AttemptRow={effect:string,project:string,version:string,device:string,request:string,state:string,receipt:string|null}
type StoredAttemptRow={effect:string,project:string,version:string,plan_id:string,attempt:number,body:string,created_at:number}
type PlanBody={kind:'cpu-fixture'|'fixed-train',runLock:string,taskId:string,steps?:number,checkpointAt?:number,
 holdAfterCheckpoint?:boolean,runSpec?:RunSpec,recipe?:Record<string,unknown>,fit?:Array<Record<string,unknown>>,
 dev?:Array<Record<string,unknown>>,retention?:Array<Record<string,unknown>>}
type ResolvedAttempt={plan:{row:Row,body:PlanBody},planId:string,attempt:Attempt,effect:string,attemptNo:number}

function config(store:Store,options:R11HostOptions){
 const dataRoot=resolve(options.dataRoot??join(dirname(store.path),'r11'))
 const intakeRoot=resolve(options.intakeRoot??join(dataRoot,'intake'))
 const devices=options.devices&&options.devices.length?[...options.devices]:['cpu-0']
 return {
  dataRoot,intakeRoot,devices,
  workerRoot:join(dataRoot,'workers'),
  workerEntry:options.workerEntry??defaultWorkerEntry,
  trainEntry:options.trainEntry??defaultTrainEntry,
  reloadEntry:options.reloadEntry??defaultReloadEntry,
  python:options.python??process.env.PYTHON??(process.platform==='win32'?'python':'python3'),
  now:options.now??Date.now,
  inspectExternal:options.inspectExternal,
  r14:options.r14??null,
 }
}
function runtimeEntries(cfg:ReturnType<typeof config>){
 return [...new Set([cfg.workerEntry,cfg.trainEntry,cfg.reloadEntry,...FIXED_RUNTIME_ENTRIES])]
}
function assertRuntimeEntries(cfg:ReturnType<typeof config>){
 for(const entry of runtimeEntries(cfg))if(!existsSync(entry))throw new Refusal(503,'SOURCE_UNAVAILABLE',{retryable:false})
}
function strictlyInside(root:string,target:string){
 const rel=relative(resolve(root),resolve(target))
 return rel!==''&&!rel.startsWith('..')&&!isAbsolute(rel)
}
function isSqliteConstraintError(error:unknown){
 const e=error as {code?:unknown,errcode?:unknown,errstr?:unknown,message?:unknown}|null
 const code=typeof e?.code==='string'?e.code:''
 const errcode=typeof e?.errcode==='number'?e.errcode:0
 const errstr=typeof e?.errstr==='string'?e.errstr:''
 const message=typeof e?.message==='string'?e.message:''
 return /SQLITE_CONSTRAINT/i.test(code)||/SQLITE_CONSTRAINT/i.test(errstr)||(errcode&0xff)===19||
  /UNIQUE constraint failed|PRIMARY KEY must be unique|CHECK constraint failed|FOREIGN KEY constraint failed/i.test(message)
}
const scopeLocks=new WeakMap<Store,Map<string,Promise<void>>>()
async function withScopeLock<T>(store:Store,scope:Scope,work:()=>Promise<T>|T):Promise<T>{
 let locks=scopeLocks.get(store)
 if(!locks){locks=new Map();scopeLocks.set(store,locks)}
 const key=scope.project+'\0'+scope.version
 const previous=locks.get(key)??Promise.resolve()
 let release!:()=>void
 const hold=new Promise<void>(resolveHold=>{release=resolveHold})
 const tail=previous.then(()=>hold)
 locks.set(key,tail)
 await previous
 try{return await work()}finally{
  release()
  if(locks.get(key)===tail)locks.delete(key)
 }
}
function writeTx<T>(db:Store,work:(tx:SQLiteTransaction)=>T):T{
 for(let retry=0;retry<16;retry++){
  const outcome=db.transact(db.snapshot().revision,work)
  if(outcome.kind==='applied')return outcome.value
  if(outcome.kind==='refused')conflict()
 }
 return conflict()
}
function revisionTx(tx:SQLiteTransaction,scope:Scope){
 return tx.get<{revision:number}>('SELECT revision FROM r11_state WHERE project=? AND version=?',[scope.project,scope.version])?.revision??0
}
function currentRevision(db:Store,scope:Scope){
 return db.select<{revision:number}>('SELECT revision FROM r11_state WHERE project=? AND version=?',[scope.project,scope.version],1)[0]?.revision??0
}
function bumpTx(tx:SQLiteTransaction,scope:Scope){
 const row=tx.get<{revision:number}>('SELECT revision FROM r11_state WHERE project=? AND version=?',[scope.project,scope.version])
 const next=(row?.revision??0)+1
 if(row)tx.run('UPDATE r11_state SET revision=? WHERE project=? AND version=?',[next,scope.project,scope.version])
 else tx.run('INSERT INTO r11_state(project,version,revision) VALUES(?,?,?)',[scope.project,scope.version,next])
 return next
}
function readable(db:Store,actor:string,scope:Scope){
 return db.select('SELECT 1 FROM versions v JOIN grants g ON v.project_id=g.project_id WHERE g.account_id=? AND v.project_id=? AND v.version_id=? AND g.access IN (\'read\',\'write\')',
  [actor,scope.project,scope.version],1).length>0
}
function checkInput(input:Record<string,unknown>){
 for(const key of Object.keys(input))if(forbiddenKeys.has(key))invalid(key)
}
function parseScope(scope:Record<string,unknown>):Scope{
 const project=scope.project,version=scope.version
 if(typeof project!=='string'||!project||typeof version!=='string'||!version)invalid()
 return {project,version}
}
function planView(row:Row,body:PlanBody){
 return {planId:row.id,kind:row.kind,digest:row.digest,runLock:row.run_lock,device:row.device,state:row.state,
  taskId:row.task_id,attempt:row.attempt??null,effect:row.effect??null,
  ...(body.kind==='cpu-fixture'?{steps:body.steps??1,...(body.checkpointAt!==undefined?{checkpointAt:body.checkpointAt}:{}),
   holdAfterCheckpoint:body.holdAfterCheckpoint===true}:{fit:body.fit?.length??0,dev:body.dev?.length??0,retention:body.retention?.length??0})}
}
function planRow(db:Store,scope:Scope,planId:string){
 const row=db.select<Row>('SELECT * FROM r11_plans WHERE id=? AND project=? AND version=?',[planId,scope.project,scope.version],1)[0]
 if(!row)return null
 return {row,body:JSON.parse(row.body) as PlanBody}
}
function attemptForKey(_db:Store,plan:{row:Row,body:PlanBody},attemptNo:number,checkpoint:string|null=plan.row.checkpoint??null):Attempt{
 if(plan.body.kind==='fixed-train'){
  const spec=plan.body.runSpec
  if(!spec)conflict()
  return {key:spec.key,graphRevision:spec.graphRevision,attempt:attemptNo,provider:'r11-fixed-train',
   build:plan.row.digest,device:plan.row.device,inputs:spec.sourceLock,checkpoint:null}
 }
 return {key:{projectId:plan.row.project,versionId:plan.row.version,phase:'implementation',taskId:plan.body.taskId} as unknown as Attempt['key'],
  graphRevision:1,attempt:attemptNo,provider:'r11-cpu-fixture',build:plan.row.digest,device:plan.row.device,
  inputs:plan.body.runLock,checkpoint}
}
function trainWorkDir(cfg:ReturnType<typeof config>,planId:string,attemptNo:number){
 const dir=resolve(cfg.dataRoot,'train',planId,'attempt-'+attemptNo)
 if(!isAbsolute(dir)||dir.includes('\0')||!strictlyInside(cfg.dataRoot,dir))conflict()
 return dir
}
function trainRequest(plan:{row:Row,body:PlanBody},workDir:string):FixedTrainingRequest{
 if(plan.body.kind!=='fixed-train'||!plan.body.runSpec)conflict()
 try{
  return createFixedTrainingRequest(plan.body.runSpec,plan.body.recipe as never,plan.body.fit as never,
   plan.body.dev as never,(plan.body.retention??[]) as never,{workDir})
 }catch(error){throw new Refusal(422,'INVALID_INPUT',{path:String(error instanceof Error?error.message:'request')})}
}
function withRuntimeGuard(port:WorkerPort,cfg:ReturnType<typeof config>):WorkerPort{
 const result:Record<string,unknown>={}
 Object.defineProperty(result,'lease',{get:()=>port.lease,enumerable:true})
 for(const key of ['submit','run','observe','identity','cancel','checkpoint','confirmExit'] as const){
  const fn=(port as unknown as Record<string,unknown>)[key]
  if(typeof fn==='function')result[key]=(...args:unknown[])=>(fn as (...a:unknown[])=>unknown).apply(port,args)
 }
 result.preflight=async(effect:string)=>{assertRuntimeEntries(cfg);if(port.preflight)await port.preflight(effect)}
 return result as unknown as WorkerPort
}
function createPortFor(db:Store,plan:{row:Row,body:PlanBody},attempt:Attempt,cfg:ReturnType<typeof config>,
 recheck:()=>Promise<unknown>,resumeFromEffect?:string):WorkerPort{
 if(plan.body.kind==='fixed-train'){
  if(!plan.body.runSpec)conflict()
  const workDir=trainWorkDir(cfg,plan.row.id,attempt.attempt)
  return createTrainWorkerPort(db,{
   attempt,runSpec:plan.body.runSpec,planId:plan.row.id,root:cfg.workerRoot,workDir,
   trainEntry:cfg.trainEntry,python:cfg.python,training:trainRequest(plan,workDir),
   now:cfg.now,authorize:recheck,checkRuntime:()=>assertRuntimeEntries(cfg),
   ...(cfg.inspectExternal?{inspectExternal:cfg.inspectExternal}:{}),
  })
 }
 const port=createPersistentWorkerPort(db,{
  attempt,runLock:plan.body.runLock,root:cfg.workerRoot,
  job:{steps:plan.body.steps??1,...(plan.body.checkpointAt!==undefined?{checkpointAt:plan.body.checkpointAt}:{}),
   ...(plan.body.holdAfterCheckpoint!==undefined?{holdAfterCheckpoint:plan.body.holdAfterCheckpoint}:{})},
  ...(resumeFromEffect?{resumeFromEffect}:{}),now:cfg.now,authorize:recheck,
  ...(cfg.inspectExternal?{inspectExternal:cfg.inspectExternal}:{}),
 })
 return withRuntimeGuard(port,cfg)
}
function checkpointFromDisk(cfg:ReturnType<typeof config>,effect:string,epoch:number){
 try{
  const file=join(cfg.workerRoot,effect,'checkpoint.json')
  if(!existsSync(file))return null
  const raw=JSON.parse(readFileSync(file,'utf8')) as Record<string,unknown>
  if(raw.schemaVersion!==1||raw.type!=='R11.CpuFixtureCheckpoint'||raw.effect!==effect||raw.leaseEpoch!==epoch||
     typeof raw.globalStep!=='number'||!Number.isSafeInteger(raw.globalStep)||raw.globalStep<1)return null
  return sha256({type:'R11.CpuFixtureCheckpoint',effect,leaseEpoch:epoch,globalStep:raw.globalStep})
 }catch{return null}
}
function registerCheckpoint(db:Store,cfg:ReturnType<typeof config>,port:WorkerPort,effect:string){
 const row=workerOf(db,effect)
 if(!row)return null
 const id=checkpointFromDisk(cfg,effect,row.epoch)
 if(!id)return null
 if(!port.checkpoint)return null
 return port.checkpoint(id)
}
function stateOfAttempt(db:Store,effect:string){
 return db.select<AttemptRow>('SELECT * FROM domain_attempts WHERE effect=?',[effect],1)[0]??null
}
async function observeAttempt(db:Store,plan:{row:Row,body:PlanBody},attempt:Attempt,cfg:ReturnType<typeof config>,
 recheck:()=>Promise<unknown>){
 const port=createPortFor(db,plan,attempt,cfg,recheck)
 const effect=runEffect(attempt)
 const before=stateOfAttempt(db,effect)
 let result:unknown
 try{
  const out=await executeOnce(db,attempt,port,recheck)
  if(out&&typeof out==='object'&&typeof (out as {sha256?:unknown}).sha256==='string'&&'value' in out)
   result={state:'complete',receipt:out}
  else result=out
 }catch(error){
  if(error instanceof Refusal&&error.status===409){
   const after=stateOfAttempt(db,effect)
   if(!after)throw error
   const state=after.state
   if(['failed','unknown'].includes(state))result={state}
   else if(after.state===before?.state)throw error
   else result={state}
  }else throw error
 }
 if(result&&typeof result==='object'&&(result as {state?:string}).state==='running'&&plan.body.kind==='cpu-fixture'){
  try{await registerCheckpoint(db,cfg,port,effect)}catch{}
 }
 return {result:result as {state:string,effect?:string,leaseEpoch?:number,receipt?:{sha256:string,value:unknown}},port,effect}
}
async function requireReadable(db:Store,actor:string,scope:Scope,recheck:()=>Promise<unknown>){
 if(!readable(db,actor,scope))denied()
 await recheck()
 if(!readable(db,actor,scope))denied()
}
function validateRelativePath(item:string,label:string){
 if(isAbsolute(item)||/^[A-Za-z]:/.test(item)||item.includes('\\')||item.includes('\0')||
    !SAFE_REL.test(item)||item.split('/').some(part=>part==='.'||part==='..'))invalid(label)
}
function validateManifestPaths(value:unknown,path='manifest'){
 if(Array.isArray(value)){value.forEach((item,i)=>validateManifestPaths(item,`${path}[${i}]`));return}
 if(!value||typeof value!=='object')return
 for(const [key,item] of Object.entries(value as Record<string,unknown>)){
  if(MANIFEST_PATH_KEYS.has(key)){
   if(typeof item==='string')validateRelativePath(item,`${path}.${key}`)
   else if(item!==undefined&&item!==null)invalid(`${path}.${key}`)
  }else validateManifestPaths(item,`${path}.${key}`)
 }
}
function insideDir(root:string,target:string){
 const rel=relative(resolve(root),resolve(target))
 return rel===''||(!rel.startsWith('..')&&!isAbsolute(rel))
}
function resolveContained(base:string,relPath:string,label:string){
 validateRelativePath(relPath,label)
 const target=resolve(base,relPath)
 if(!insideDir(base,target))invalid(label)
 return target
}
function assertRealInside(root:string,target:string,label:string){
 let real:string
 try{real=realpathSync.native(target)}catch(error){
  if((error as NodeJS.ErrnoException).code==='ENOENT')return
  invalid(label)
 }
 if(!insideDir(root,real))invalid(label)
}
function readAdmission(path:string,intakeRoot:string,label:string):Record<string,unknown>|null{
 assertRealInside(intakeRoot,path,label)
 let stat
 try{stat=lstatSync(path)}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return null;invalid(label)}
 if(!stat.isFile()&&!stat.isSymbolicLink())return null
 if(stat.size>4*1024*1024)invalid(label)
 let raw:string
 try{raw=readFileSync(path,'utf8')}catch{return null}
 let value:unknown
 try{value=JSON.parse(raw)}catch{return null}
 if(!value||typeof value!=='object'||Array.isArray(value))return null
 return value as Record<string,unknown>
}
function validateIntakeContainment(manifest:ReturnType<typeof parseIntakeManifest>,intakeRoot:string){
 const root=resolve(intakeRoot)
 const sources=(manifest as {sources?:unknown}).sources
 if(!Array.isArray(sources))return
 sources.forEach((sourceRaw,si)=>{
  const source=sourceRaw as Record<string,unknown>
  const projectDir=typeof source.projectDir==='string'?source.projectDir:null
  const sourceRoot=projectDir?resolveContained(root,projectDir,`manifest.sources[${si}].projectDir`):root
  if(projectDir)assertRealInside(root,sourceRoot,`manifest.sources[${si}].projectDir`)
  if(typeof source.reviewFile==='string'){
   const target=resolveContained(sourceRoot,source.reviewFile,`manifest.sources[${si}].reviewFile`)
   assertRealInside(root,target,`manifest.sources[${si}].reviewFile`)
  }
  const pools=Array.isArray(source.pools)?source.pools as unknown[]:[]
  pools.forEach((poolRaw,pi)=>{
   const pool=poolRaw as Record<string,unknown>
   const label=`manifest.sources[${si}].pools[${pi}]`
   if(pool.role==='SEALED_TEST')return
   if(typeof pool.reviewFile==='string'){
    const target=resolveContained(sourceRoot,pool.reviewFile,`${label}.reviewFile`)
    assertRealInside(root,target,`${label}.reviewFile`)
   }
   if(typeof pool.dir==='string'){
    const dirPath=resolveContained(sourceRoot,pool.dir,`${label}.dir`)
    assertRealInside(root,dirPath,`${label}.dir`)
    const admissionRel=typeof pool.admissionFile==='string'?pool.admissionFile:'admission.json'
    const admissionPath=resolveContained(dirPath,admissionRel,`${label}.admissionFile`)
    assertRealInside(root,admissionPath,`${label}.admissionFile`)
    if(typeof pool.file==='string')assertRealInside(root,resolveContained(dirPath,pool.file,`${label}.file`),`${label}.file`)
    const admission=readAdmission(admissionPath,root,`${label}.admissionFile`)
    if(admission){
     validateManifestPaths(admission,`${label}.admission`)
     if(typeof admission.fit_file==='string'&&admission.fit_file.length>0){
      const fitPath=resolveContained(dirPath,admission.fit_file,`${label}.admission.fit_file`)
      assertRealInside(root,fitPath,`${label}.admission.fit_file`)
     }
    }
   }else if(typeof pool.file==='string'){
    const target=resolveContained(sourceRoot,pool.file,`${label}.file`)
    assertRealInside(root,target,`${label}.file`)
   }
  })
 })
}
function syncGrantAllowed(db:Store,scope:Scope,actor:string,access:string,incarnation:number){
 const seen=db.select<{access:string,epoch:number,active:number,incarnation:number}>('SELECT access,epoch,active,incarnation FROM r11_grant_state WHERE project=? AND user_id=?',[scope.project,actor],1)[0]
 if(seen&&seen.access===access&&seen.active===1&&seen.incarnation===incarnation)return seen.epoch
 return writeTx(db,tx=>{
  const current=tx.get<{access:string,incarnation:number}>('SELECT access,incarnation FROM grants WHERE project_id=? AND account_id=?',[scope.project,actor])
  if(!current)return revisionTx(tx,scope)
  const row=tx.get<{access:string,epoch:number,active:number,incarnation:number}>('SELECT access,epoch,active,incarnation FROM r11_grant_state WHERE project=? AND user_id=?',[scope.project,actor])
  if(!row){
   tx.run('INSERT INTO r11_grant_state(project,user_id,access,epoch,active,incarnation) VALUES(?,?,?,?,?,?)',
    [scope.project,actor,current.access,1,1,current.incarnation])
   return 1
  }
  if(row.access!==current.access||row.active!==1||row.incarnation!==current.incarnation){
   const epoch=row.epoch+1
   tx.run('UPDATE r11_grant_state SET access=?,epoch=?,active=1,incarnation=? WHERE project=? AND user_id=?',
    [current.access,epoch,current.incarnation,scope.project,actor])
   return epoch
  }
  return row.epoch
 })
}
function syncGrantRevoked(db:Store,scope:Scope,actor:string){
 try{writeTx(db,tx=>{
  const row=tx.get<{active:number}>('SELECT active FROM r11_grant_state WHERE project=? AND user_id=?',[scope.project,actor])
  if(row&&row.active===1)tx.run('UPDATE r11_grant_state SET epoch=epoch+1,active=0 WHERE project=? AND user_id=?',[scope.project,actor])
 })}catch{}
}
function chatAuthOf(db:Store,actor:string,scope:Scope):AuthContext{
 const grant=db.select<{access:string}>('SELECT access FROM grants WHERE project_id=? AND account_id=?',[scope.project,actor],1)[0]
 if(!grant)denied()
 const epoch=db.select<{epoch:number}>('SELECT epoch FROM r11_grant_state WHERE project=? AND user_id=?',[scope.project,actor],1)[0]?.epoch??1
 const grantId=sha({type:'R11.Grant',project:scope.project,user:actor,access:grant.access,epoch})
 return {userId:actor,grantId,epoch,projectIds:[scope.project],versionId:scope.version}
}
function loadChat(db:Store,actor:string,scope:Scope,timeZone?:string){
 const auth=chatAuthOf(db,actor,scope)
 const row=db.select<{state:string}>('SELECT state FROM r11_chat_states WHERE user_id=? AND project=? AND version=? AND grant_id=? AND grant_epoch=?',
  [actor,scope.project,scope.version,auth.grantId,auth.epoch],1)[0]
 let state:ChatState=row?JSON.parse(row.state) as ChatState:createChatState({projectId:scope.project,versionId:scope.version,timeZone:timeZone??'UTC'})
 if(row&&timeZone&&state.timeZone!==timeZone)state={...state,timeZone}
 return {auth,state}
}
function chatSaveTx(db:Store,actor:string,scope:Scope,auth:AuthContext,state:ChatState,now:number,bump:boolean,
 extra?:(tx:SQLiteTransaction)=>void){
 return writeTx(db,tx=>{
  extra?.(tx)
  tx.run('INSERT INTO r11_chat_states(user_id,project,version,grant_id,grant_epoch,state,updated_at) VALUES(?,?,?,?,?,?,?) '
   +'ON CONFLICT(user_id,project,version,grant_id,grant_epoch) DO UPDATE SET state=excluded.state,updated_at=excluded.updated_at',
   [actor,scope.project,scope.version,auth.grantId,auth.epoch,JSON.stringify(state),now])
  return bump?bumpTx(tx,scope):revisionTx(tx,scope)
 })
}
function visibleTasksOf(db:Store,actor:string,scope:Scope):VisibleTask[]{
 return db.select<{task_id:string,body:string}>('SELECT task_id,body FROM r11_task_receipts WHERE user_id=? AND project=? AND version=? ORDER BY created_at',
  [actor,scope.project,scope.version],1000).map(row=>{
   const body=JSON.parse(row.body) as {phase?:string,status?:string,projectPhase?:string}
   return {id:row.task_id,revision:0,phase:body.phase??'waitingUser',status:body.status??body.phase??'waitingUser',
    allowedOps:['continue','read'],...(body.projectPhase?{projectPhase:body.projectPhase}:{})}
  })
}
function chatView(db:Store,actor:string,scope:Scope,cfg:ReturnType<typeof config>){
 const grant=db.select<{access:string}>('SELECT access FROM grants WHERE project_id=? AND account_id=?',[scope.project,actor],1)[0]
 const capability=inspectR14Capability(cfg.r14)
 if(!grant)return {completion:capability.completion,r14Connected:capability.connected,capability,proposals:[],summaries:[],tasks:[]}
 const {auth,state}=loadChat(db,actor,scope)
 const now=cfg.now()
 const proposals=listProjectProposals(state,{auth,now,projectId:scope.project})
 const listed=listDailySummaries(state,{auth,now,projectId:scope.project,r14:cfg.r14})
 const summaries=listed.ok?listed.summaries:[]
 return {completion:capability.completion,r14Connected:capability.connected,capability,proposals,summaries,
  tasks:state.tasks.filter(t=>t.userId===auth.userId&&t.grantId===auth.grantId&&t.grantEpoch===auth.epoch)}
}
function evalSideTable(side:Record<string,unknown>|undefined){
 const directions=Array.isArray(side?.directions)?side.directions as Array<Record<string,unknown>>:[]
 const pairs=Array.isArray(side?.pairs)?side.pairs as Array<Record<string,unknown>>:[]
 return directions.map(direction=>{
  const name=String(direction.direction)
  const pair=pairs.find(candidate=>candidate.direction===name)
  const rows=Array.isArray(pair?.rows)?pair.rows as Array<Record<string,unknown>>:[]
  const arm=(label:'baseline'|'candidate')=>{
   const qualities=rows.map(row=>{const found=row[label] as Record<string,unknown>|undefined
    return typeof found?.quality==='number'?found.quality:null}).filter((value):value is number=>value!==null)
   const cost=rows.reduce<{ms:number,mib:number}>((sum,row)=>{const found=row[label] as Record<string,unknown>|undefined
    return {ms:sum.ms+(typeof found?.ms==='number'?found.ms:0),mib:sum.mib+(typeof found?.mib==='number'?found.mib:0)}},{ms:0,mib:0})
   const info=direction[label] as Record<string,unknown>|undefined
   const failedSamples=Number(info?.failedSamples??0),totalSamples=Number(info?.totalSamples??0)
   return {meanQuality:qualities.length?qualities.reduce((a,b)=>a+b,0)/qualities.length:null,scoredSamples:qualities.length,
    failedSamples,totalSamples,failureRate:totalSamples?failedSamples/totalSamples:0,cost,
    outputDigest:info?.outputDigest??null,metricDigest:info?.metricDigest??null}
  }
  return {direction:name,sampleIds:direction.sampleIds,verdict:direction.verdict,baseline:arm('baseline'),candidate:arm('candidate'),
   budget:direction.budget,qualityDenominator:pair?.qualityDenominator??direction.totalSamples??null,
   meanScoredDelta:pair?.meanScoredDelta??null,failures:pair?.failures??null,pairFailureRate:pair?.failureRate??null,
   missing:pair?.missing??[],losses:pair?.losses??[]}
 })
}
function evaluationTableView(record:Record<string,unknown>){
 return {dev:evalSideTable(record.dev as Record<string,unknown>|undefined),
  retention:evalSideTable(record.retention as Record<string,unknown>|undefined)}
}
function projection(db:Store,actor:string,scope:Scope,cfg:ReturnType<typeof config>){
 const plans=db.select<Row>('SELECT * FROM r11_plans WHERE project=? AND version=? ORDER BY rowid DESC',[scope.project,scope.version],100)
  .map(row=>planView(row,JSON.parse(row.body) as PlanBody))
 const attempts=db.select<AttemptRow>('SELECT * FROM domain_attempts WHERE project=? AND version=? ORDER BY rowid DESC',[scope.project,scope.version],1000)
  .map(row=>{
   const worker=workerOf(db,row.effect),lease=leaseOf(db,row.device)
   const plan=db.select<{plan_id:string}>('SELECT plan_id FROM r11_attempts WHERE effect=? UNION SELECT plan_id FROM r11_attempt_plans WHERE effect=? LIMIT 1',[row.effect,row.effect],1)[0]
   const attemptRow=db.select<{attempt:number}>('SELECT attempt FROM r11_attempts WHERE effect=?',[row.effect],1)[0]
   const events=workerTimeline(db,row.effect)
   return {effect:row.effect,planId:plan?.plan_id??null,attempt:attemptRow?.attempt??null,state:row.state,device:row.device,
    workerState:worker?.state??null,epoch:worker?.epoch??null,leaseExpires:lease?.effect===row.effect?lease.expires:null,
    checkpoints:db.select<{id:string}>('SELECT id FROM r11_checkpoints WHERE effect=? ORDER BY global_step',[row.effect],100).map(x=>x.id),
    lastEvent:events.at(-1)??null}
  })
 const deliveryRows=db.select<{id:string,plan_id:string,effect:string,result_digest:string,body:string,actor:string,at:number}>(
  'SELECT id,plan_id,effect,result_digest,body,actor,at FROM r11_deliveries WHERE project=? AND version=? ORDER BY rowid DESC',
  [scope.project,scope.version],100)
 const deliveries=deliveryRows.map(row=>({deliveryId:row.id,planId:row.plan_id,effect:row.effect,resultDigest:row.result_digest,
  value:(JSON.parse(row.body) as {value:unknown}).value,deliveredAt:row.at,actor:row.actor}))
 const trainRows=db.select<{plan_id:string,effect:string,result_digest:string,body:string,at:number}>(
  "SELECT d.plan_id,d.effect,d.result_digest,d.body,d.at FROM r11_deliveries d JOIN r11_plans p ON p.id=d.plan_id "
  +"WHERE d.project=? AND d.version=? AND p.kind='fixed-train' ORDER BY d.rowid DESC",[scope.project,scope.version],100)
 const trains=trainRows.map(row=>{const body=JSON.parse(row.body) as {value?:Record<string,unknown>}
  return {runId:row.effect,planId:row.plan_id,state:'complete',resultDigest:row.result_digest,
   actualSteps:body.value?.actualSteps??null,at:row.at}})
 const evaluations=db.select<{record_digest:string,winner:string,body:string,at:number}>(
  'SELECT record_digest,winner,body,at FROM r11_eval_records WHERE project=? AND version=? ORDER BY rowid DESC',[scope.project,scope.version],100)
  .map(row=>{
   let review:Record<string,unknown>,table:Record<string,unknown>|null=null
   try{
    const record=JSON.parse(row.body) as Record<string,unknown>
    const outcome=reviewEvaluation(record)
    review={ok:outcome.ok,recompute:outcome.recompute,completeRecompute:outcome.completeRecompute,
     inputDigest:outcome.inputDigest,compare:outcome.compare,differences:outcome.differences}
    table=evaluationTableView(record)
   }catch{review={ok:false,recompute:'READ_ONLY',completeRecompute:false,inputDigest:null,compare:null,differences:['INVALID_RECORD']}}
   return {recordDigest:row.record_digest,winner:row.winner,createdAt:row.at,review,table}
  })
 const intakes=db.select<{id:string,digest:string,status:string,body:string,at:number}>(
  'SELECT id,digest,status,body,at FROM r11_intakes WHERE project=? AND version=? ORDER BY rowid DESC',[scope.project,scope.version],100)
  .map(row=>{const body=JSON.parse(row.body) as Record<string,unknown>;return {runId:row.id,digest:row.digest,status:row.status,
   sourceLock:body.sourceLock??null,trainingAuthorized:body.trainingAuthorized===true,counts:body.counts??null,at:row.at}})
 return {projectId:scope.project,versionId:scope.version,revision:currentRevision(db,scope),
  plan:plans[0]??null,plans,attempts,deliveries,evaluations,intakes,trains,
  chat:chatView(db,actor,scope,cfg),
  worker:{installed:existsSync(cfg.workerEntry),entry:'specialization/r11/worker/worker-entry.ts',devices:cfg.devices}}
}

function planAction(db:Store,actor:string,scope:Scope,scopeInput:Record<string,unknown>,cfg:ReturnType<typeof config>){
 const kind=text(scopeInput.kind,'kind')
 if(kind!=='cpu-fixture'&&kind!=='fixed-train')invalid('kind')
 const device=scopeInput.device===undefined?cfg.devices[0]!:text(scopeInput.device,'device',64)
 if(!cfg.devices.includes(device))invalid('device')
 let body:PlanBody
 let taskId:string,runLock:string,graphRevision=1
 if(kind==='cpu-fixture'){
  taskId=scopeInput.taskId===undefined?'cpu-fixture':text(scopeInput.taskId,'taskId',64)
  if(!ID.test(taskId))invalid('taskId')
  const rawRunLock=scopeInput.runLock
  if(typeof rawRunLock!=='string'||!HEX.test(rawRunLock))invalid('runLock')
  runLock=rawRunLock
  const steps=scopeInput.steps===undefined?1:Number(scopeInput.steps)
  if(!Number.isSafeInteger(steps)||steps<1||steps>64)invalid('steps')
  let checkpointAt:number|undefined
  if(scopeInput.checkpointAt!==undefined){checkpointAt=Number(scopeInput.checkpointAt)
   if(!Number.isSafeInteger(checkpointAt)||checkpointAt<1||checkpointAt>steps)invalid('checkpointAt')}
  let hold:boolean|undefined
  if(scopeInput.holdAfterCheckpoint!==undefined){const rawHold=scopeInput.holdAfterCheckpoint
   if(typeof rawHold!=='boolean')invalid('holdAfterCheckpoint')
   hold=rawHold}
  body={kind,runLock,taskId,steps,...(checkpointAt!==undefined?{checkpointAt}:{}),...(hold!==undefined?{holdAfterCheckpoint:hold}:{})}
  graphRevision=1
 }else{
  const parsed=parseRunSpec(scopeInput.runSpec)
  if(!parsed.ok)invalid('runSpec')
  const runSpec=parsed.value
  if(runSpec.key.projectId!==scope.project||runSpec.key.versionId!==scope.version)invalid('runSpec.key')
  if(runSpec.key.phase!=='implementation')invalid('runSpec.key.phase')
  taskId=runSpec.key.taskId
  if(!ID.test(taskId))invalid('runSpec.key.taskId')
  runLock=runSpec.runLock
  if(!scopeInput.recipe||typeof scopeInput.recipe!=='object'||Array.isArray(scopeInput.recipe))invalid('recipe')
  if(!Array.isArray(scopeInput.fit)||!scopeInput.fit.every(x=>x&&typeof x==='object'&&!Array.isArray(x)))invalid('fit')
  const devRaw=scopeInput.dev??[],retentionRaw=scopeInput.retention??[]
  if(!Array.isArray(devRaw)||!devRaw.every(x=>x&&typeof x==='object'&&!Array.isArray(x)))invalid('dev')
  if(!Array.isArray(retentionRaw)||!retentionRaw.every(x=>x&&typeof x==='object'&&!Array.isArray(x)))invalid('retention')
  const recipe=scopeInput.recipe as Record<string,unknown>
  const fit=scopeInput.fit as Array<Record<string,unknown>>
  const dev=devRaw as Array<Record<string,unknown>>
  const retention=retentionRaw as Array<Record<string,unknown>>
  try{
   createFixedTrainingRequest(runSpec,recipe as never,fit as never,dev as never,retention as never,
    {workDir:join(cfg.dataRoot,'train','validate')})
  }catch(error){
   throw new Refusal(422,'INVALID_INPUT',{path:String(error instanceof Error?error.message:'run')})
  }
  body={kind,runLock,taskId,runSpec,recipe,fit,dev,retention}
  graphRevision=runSpec.graphRevision
 }
 const planId=sha({type:'R11.Plan',project:scope.project,version:scope.version,device,body})
 const existing=db.select<Row>('SELECT * FROM r11_plans WHERE id=?',[planId],1)[0]
 if(existing)return {...planView(existing,body),revision:currentRevision(db,scope)}
 const now=cfg.now(),created=writeTx(db,tx=>{
  if(tx.get('SELECT id FROM r11_plans WHERE id=?',[planId]))conflict()
  tx.run('INSERT INTO r11_plans(id,project,version,kind,digest,run_lock,device,state,task_id,effect,attempt,checkpoint,body,created_at,created_by) '
   +'VALUES(?,?,?,?,?,?,?,?,?,NULL,NULL,NULL,?,?,?)',
   [planId,scope.project,scope.version,kind,planId,runLock,device,'planned',taskId,JSON.stringify(body),now,actor])
  return {revision:bumpTx(tx,scope),planId}
 })
 return {...planView({id:planId,project:scope.project,version:scope.version,kind,digest:planId,run_lock:runLock,
  device,state:'planned',task_id:taskId,effect:null,attempt:null,checkpoint:null,body:JSON.stringify(body),created_at:now,created_by:actor},body),
  revision:created.revision,graphRevision}
}
async function preflightChecks(db:Store,actor:string,scope:Scope,plan:{row:Row,body:PlanBody},cfg:ReturnType<typeof config>,device:string){
 if(!readable(db,actor,scope))denied()
 if(!cfg.devices.includes(device))invalid('device')
 if(plan.body.kind==='fixed-train'&&plan.body.runSpec?.codeDigest!==FIXED_CPU_CODE_DIGEST)invalid('runSpec.codeDigest')
 assertRuntimeEntries(cfg)
 const checks=['permission','device','runtime-entries','worker-entry','revision']
 let workDir: string|undefined
 if(plan.body.kind==='fixed-train'){
  workDir=trainWorkDir(cfg,plan.row.id,1)
  if(!isAbsolute(workDir)||!strictlyInside(cfg.dataRoot,workDir))conflict()
  checks.push('train-entry','work-dir')
 }
 if(cfg.inspectExternal){
  let found:unknown
  try{found=await cfg.inspectExternal()}catch{conflict()}
  if(!Array.isArray(found))conflict()
  if(found.length)conflict()
  checks.push('external')
 }
 return {ready:true,planId:plan.row.id,device,runLock:plan.body.runLock,worker:{installed:true,entry:'specialization/r11/worker/worker-entry.ts'},
  ...(workDir?{workDir}:{}) ,checks}
}
async function submitPlan(db:Store,actor:string,scope:Scope,plan:{row:Row,body:PlanBody},cfg:ReturnType<typeof config>,
 recheck:()=>Promise<unknown>,resume:boolean){
 const device=plan.row.device
 const previousEffect=plan.row.effect
 const previous=previousEffect?stateOfAttempt(db,previousEffect):null
 if(previous&&previous.state!=='failed'){
  const latest=resolveAttempt(db,scope,{planId:plan.row.id})
  if(!latest)notFound()
  await recheck()
  const watched=await observeAttempt(db,latest.plan,latest.attempt,cfg,recheck)
  return {revision:currentRevision(db,scope),planId:plan.row.id,effect:latest.effect,attempt:latest.attemptNo,
   state:watched.result.state,...(watched.result.leaseEpoch!==undefined?{leaseEpoch:watched.result.leaseEpoch}:{})}
 }
 let checkpoint:string|null=null
 let resumeFromEffect:string|undefined
 let checkpointId:string|undefined
 const baseKey=attemptForKey(db,plan,1,null)
 const attemptNo=nextAttempt(db,baseKey.key,baseKey.graphRevision)
 const base=attemptForKey(db,plan,attemptNo,null)
 if(resume&&previous?.state==='failed'){
  if(plan.body.kind!=='cpu-fixture')invalid('resume')
  const cp=db.select<{id:string,effect:string,epoch:number,global_step:number,binding:string}>(
   'SELECT * FROM r11_checkpoints WHERE effect=? ORDER BY global_step DESC LIMIT 1',[previous.effect],1)[0]
  if(!cp||cp.binding!==checkpointBinding(base))conflict()
  checkpoint=cp.id;resumeFromEffect=previous.effect;checkpointId=cp.id
 }
 const attempt:Attempt={...base,checkpoint}
 await recheck()
 await preflightChecks(db,actor,scope,plan,cfg,device)
 const port=createPortFor(db,plan,attempt,cfg,recheck,resumeFromEffect)
 return startSubmit(db,actor,scope,plan,attempt,port,cfg,recheck,checkpointId)
}
async function startSubmit(db:Store,actor:string,scope:Scope,plan:{row:Row,body:PlanBody},attempt:Attempt,
 port:WorkerPort,cfg:ReturnType<typeof config>,recheck:()=>Promise<unknown>,checkpointId?:string){
 const effect=runEffect(attempt)
 await recheck()
 // Confirm every R11 runtime entry again immediately before any ledger row is recorded.
 assertRuntimeEntries(cfg)
 if(cfg.inspectExternal){
  let found:unknown
  try{found=await cfg.inspectExternal()}catch{conflict()}
  if(!Array.isArray(found))conflict()
  if(found.length)conflict()
 }
 let outcome
 try{
  const out=await executeOnce(db,attempt,port,recheck)
  if(out&&typeof out==='object'&&typeof (out as {sha256?:unknown}).sha256==='string'&&'value' in out)outcome={state:'complete',receipt:out}
  else outcome=out
 }catch(error){
  if(error instanceof Refusal&&error.status===409){
   const row=stateOfAttempt(db,effect)
   if(!row)throw error
   if(row.request===sha(attempt)){
    // Another writer recorded this exact attempt; never launch twice or bump the revision.
    const worker=workerOf(db,effect)
    return {revision:currentRevision(db,scope),planId:plan.row.id,effect,attempt:attempt.attempt,state:row.state,
     device:attempt.device,...(worker?{leaseEpoch:worker.epoch}:{})}
   }
   throw error
  }
  if(isSqliteConstraintError(error)){
   const row=stateOfAttempt(db,effect)
   if(row&&row.request===sha(attempt)){
    const worker=workerOf(db,effect)
    return {revision:currentRevision(db,scope),planId:plan.row.id,effect,attempt:attempt.attempt,state:row.state,
     device:attempt.device,...(worker?{leaseEpoch:worker.epoch}:{})}
   }
   conflict()
  }
  throw error
 }
 if(outcome&&typeof outcome==='object'&&(outcome as {state?:string}).state==='running'&&plan.body.kind==='cpu-fixture'){
  try{await registerCheckpoint(db,cfg,port,effect)}catch{}
 }
 const revision=writeTx(db,tx=>{
  tx.run('INSERT OR REPLACE INTO r11_attempts(effect,project,version,plan_id,attempt,body,created_at) VALUES(?,?,?,?,?,?,?)',
   [effect,scope.project,scope.version,plan.row.id,attempt.attempt,JSON.stringify(attempt),cfg.now()])
  tx.run('INSERT OR REPLACE INTO r11_attempt_plans(effect,plan_id) VALUES(?,?)',[effect,plan.row.id])
  tx.run('UPDATE r11_plans SET state=?,effect=?,attempt=?,checkpoint=? WHERE id=?',['submitted',effect,attempt.attempt,checkpointId??null,plan.row.id])
  return bumpTx(tx,scope)
 })
 const view=outcome as {state:string,leaseEpoch?:number}
 return {revision,planId:plan.row.id,effect,attempt:attempt.attempt,state:view.state,device:attempt.device,
  ...(view.leaseEpoch!==undefined?{leaseEpoch:view.leaseEpoch}:{}),...(checkpointId?{checkpointId}:{})}
}
function resolveAttemptFromRequest(db:Store,scope:Scope,effect:string):ResolvedAttempt|null{
 const da=stateOfAttempt(db,effect)
 if(!da||da.project!==scope.project||da.version!==scope.version)return null
 const plans=db.select<Row>('SELECT * FROM r11_plans WHERE project=? AND version=?',[scope.project,scope.version],1000)
 const recordedCheckpoints=db.select<{id:string}>('SELECT DISTINCT id FROM r11_checkpoints ORDER BY rowid DESC LIMIT 256',[],256)
 for(const row of plans){
  const body=JSON.parse(row.body) as PlanBody
  // Legacy attempts may have used any checkpoint recorded before r11_attempts existed, not only
  // the plan's latest row.checkpoint.
  const checkpoints=body.kind==='cpu-fixture'
   ?[...new Set([row.checkpoint??null,null,...recordedCheckpoints.map(item=>item.id)])]
   :[null]
  for(let attemptNo=1;attemptNo<=32;attemptNo++)for(const checkpoint of checkpoints){
   const candidate=attemptForKey(db,{row,body},attemptNo,checkpoint)
   if(runEffect(candidate)===effect&&sha(candidate)===da.request)
    return {plan:{row,body},planId:row.id,attempt:candidate,effect,attemptNo}
  }
 }
 return null
}
function resolveAttempt(db:Store,scope:Scope,input:Record<string,unknown>):ResolvedAttempt|null{
 const effectInput=input.effect===undefined?null:text(input.effect,'effect',64)
 if(effectInput!==null&&!HEX.test(effectInput))invalid('effect')
 let attemptInput:number|null=null
 if(input.attempt!==undefined){
  attemptInput=Number(input.attempt)
  if(!Number.isSafeInteger(attemptInput)||attemptInput<1)invalid('attempt')
 }
 const planIdInput=input.planId===undefined?null:text(input.planId,'planId',64)
 if(effectInput){
  let stored=db.select<StoredAttemptRow>('SELECT * FROM r11_attempts WHERE effect=? AND project=? AND version=?',
   [effectInput,scope.project,scope.version],1)[0]
  if(!stored){
   const rebuilt=resolveAttemptFromRequest(db,scope,effectInput)
   if(!rebuilt)return null
   stored={effect:effectInput,project:scope.project,version:scope.version,plan_id:rebuilt.planId,
    attempt:rebuilt.attemptNo,body:JSON.stringify(rebuilt.attempt),created_at:0}
  }
  if(attemptInput!==null&&attemptInput!==stored.attempt)conflict()
  if(planIdInput!==null&&planIdInput!==stored.plan_id)conflict()
  const attempt=JSON.parse(stored.body) as Attempt
  if(runEffect(attempt)!==stored.effect)conflict()
  const plan=planRow(db,scope,stored.plan_id)
  if(!plan)notFound()
  return {plan,planId:stored.plan_id,attempt,effect:stored.effect,attemptNo:stored.attempt}
 }
 if(planIdInput!==null){
  const plan=planRow(db,scope,planIdInput)
  if(!plan||!plan.row.effect)notFound()
  const latest=db.select<StoredAttemptRow>('SELECT * FROM r11_attempts WHERE effect=? AND project=? AND version=?',
   [plan.row.effect,scope.project,scope.version],1)[0]
  const attemptNo=latest?.attempt??plan.row.attempt??null
  if(attemptInput!==null&&attemptNo!==attemptInput)conflict()
  return resolveAttempt(db,scope,{effect:plan.row.effect})
 }
 return null
}
function reloadRun(db:Store,scope:Scope,resolved:ResolvedAttempt,cfg:ReturnType<typeof config>){
 if(resolved.plan.body.kind!=='fixed-train'||!resolved.plan.body.runSpec)invalid('planId')
 if(!existsSync(cfg.reloadEntry))throw new Refusal(503,'SOURCE_UNAVAILABLE',{retryable:false})
 const attemptRow=stateOfAttempt(db,resolved.effect)
 if(!attemptRow||attemptRow.state!=='complete'||!attemptRow.receipt)conflict()
 let receipt:{sha256:string,value:unknown}
 try{receipt=JSON.parse(attemptRow.receipt) as {sha256:string,value:unknown}}catch{conflict()}
 if(sha256(receipt.value)!==receipt.sha256)conflict()
 const held=receipt.value as {state?:string,resultDigest?:string}|null
 if(!held||held.state!=='complete'||typeof held.resultDigest!=='string')conflict()
 const workDir=trainWorkDir(cfg,resolved.planId,resolved.attemptNo)
 const modelPath=join(workDir,'result.json')
 if(!existsSync(modelPath))conflict()
 const verifiedResult=()=>{
  let raw:string
  try{raw=readFileSync(modelPath,'utf8')}catch{conflict()}
  let parsed:unknown
  try{parsed=JSON.parse(raw)}catch{conflict()}
  if(sha256(parsed)!==held.resultDigest)conflict()
  return parsed
 }
 verifiedResult()
 const dev=resolved.plan.body.dev??[]
 const out=spawnSync(cfg.python,['-I','-B',cfg.reloadEntry],{encoding:'utf8',maxBuffer:64*1024*1024,timeout:120000,
  input:JSON.stringify({modelPath,dev}),env:{...process.env,PYTHONIOENCODING:'utf-8',PYTHONDONTWRITEBYTECODE:'1'}})
 if(out.error||out.status!==0)throw new Refusal(422,'INVALID_INPUT',{path:'reload'})
 // Re-bind after the independent process read the model file to close the swap window.
 verifiedResult()
 let result:Record<string,unknown>
 try{result=JSON.parse(out.stdout) as Record<string,unknown>}catch{throw new Refusal(422,'INVALID_INPUT',{path:'reload'})}
 return {scope:result.scope,score:result.score,translations:result.translations,modelDigest:result.modelDigest,
  base:result.base,tokenizer:result.tokenizer,adapter:result.adapter,planId:resolved.planId,effect:resolved.effect,
  attempt:resolved.attemptNo,revision:currentRevision(db,scope)}
}
function evaluateSeal(db:Store,actor:string,scope:Scope,input:unknown,now:number){
 let record:ReturnType<typeof freezeEvaluation>
 try{record=freezeEvaluation(input)}catch{invalid('input');throw Error('unreachable')}
 const body=JSON.stringify(record)
 const existing=db.select<{project:string,version:string,body:string}>('SELECT project,version,body FROM r11_eval_records WHERE record_digest=?',
  [record.recordDigest],1)[0]
 if(existing){
  if(existing.project!==scope.project||existing.version!==scope.version)conflict()
  return {recordDigest:record.recordDigest,winner:record.winner,differenceDigest:record.differenceDigest,
   revision:currentRevision(db,scope),idempotent:true}
 }
 const revision=writeTx(db,tx=>{
  tx.run('INSERT INTO r11_eval_records(record_digest,project,version,winner,body,actor,at) VALUES(?,?,?,?,?,?,?)',
   [record.recordDigest,scope.project,scope.version,record.winner,body,actor,now])
  return bumpTx(tx,scope)
 })
 return {revision,recordDigest:record.recordDigest,winner:record.winner,differenceDigest:record.differenceDigest,idempotent:false}
}
function evaluateReview(db:Store,scope:Scope,recordDigest:string){
 if(!HEX.test(recordDigest))invalid('recordDigest')
 const row=db.select<{body:string}>('SELECT body FROM r11_eval_records WHERE record_digest=? AND project=? AND version=?',
  [recordDigest,scope.project,scope.version],1)[0]
 if(!row)notFound()
 let record:Record<string,unknown>,outcome:ReturnType<typeof reviewEvaluation>
 try{record=JSON.parse(row.body) as Record<string,unknown>;outcome=reviewEvaluation(record)}catch{conflict()}
 return {recordDigest,...outcome,table:evaluationTableView(record)}
}
function evaluateRecompute(db:Store,scope:Scope,recordDigest:string,input:unknown){
 if(!HEX.test(recordDigest))invalid('recordDigest')
 const row=db.select<{body:string}>('SELECT body FROM r11_eval_records WHERE record_digest=? AND project=? AND version=?',
  [recordDigest,scope.project,scope.version],1)[0]
 if(!row)notFound()
 if(input===undefined||input===null)invalid('input')
 let outcome
 try{outcome=recomputeEvaluation(JSON.parse(row.body),input)}catch(error){
  if(error instanceof Error&&error.message==='INPUT_REQUIRED')invalid('input')
  throw error
 }
 return {recordDigest,...outcome}
}
function evaluateReevaluate(db:Store,scope:Scope,recordDigest:string,input:unknown){
 if(!HEX.test(recordDigest))invalid('recordDigest')
 const row=db.select<{body:string}>('SELECT body FROM r11_eval_records WHERE record_digest=? AND project=? AND version=?',
  [recordDigest,scope.project,scope.version],1)[0]
 if(!row)notFound()
 if(input===undefined||input===null)invalid('input')
 let outcome
 try{outcome=reevaluateEvaluation(JSON.parse(row.body),input)}catch(error){
  if(error instanceof Error&&/CANDIDATE_MISMATCH|INPUT_REQUIRED|UNKNOWN_RECORD/.test(error.message)){
   if(error.message==='INPUT_REQUIRED')invalid('input')
   conflict()
  }
  throw error
 }
 return {recordDigest,...outcome}
}
async function parseIntake(db:Store,actor:string,scope:Scope,input:Record<string,unknown>,cfg:ReturnType<typeof config>,recheck:()=>Promise<unknown>){
 await recheck()
 const raw=input.manifest
 if(!raw||typeof raw!=='object'||Array.isArray(raw))invalid('manifest')
 validateManifestPaths(raw)
 let manifest:ReturnType<typeof parseIntakeManifest>
 try{manifest=parseIntakeManifest(raw as Record<string,unknown>)}catch{invalid('manifest');throw Error('unreachable')}
 if(manifest.project!==scope.project||manifest.version!==scope.version)invalid('manifest.project')
 validateIntakeContainment(manifest,cfg.intakeRoot)
 const runId=sha({type:'R11.Intake',project:scope.project,version:scope.version,manifest})
 const existing=db.select<{digest:string,status:string,body:string}>('SELECT digest,status,body FROM r11_intakes WHERE id=? AND project=? AND version=?',
  [runId,scope.project,scope.version],1)[0]
 if(existing){
  const body=JSON.parse(existing.body) as Record<string,unknown>
  return {revision:currentRevision(db,scope),runId,digest:existing.digest,status:existing.status,idempotent:true,
   sourceLock:body.sourceLock??null,trainingAuthorized:body.trainingAuthorized===true,counts:body.counts??null,
   artifactPins:body.artifactPins??[],denominators:body.denominators??null}
 }
 const outputDir=join(cfg.intakeRoot,'published',runId)
 if(!strictlyInside(cfg.intakeRoot,outputDir)||outputDir.includes('\0'))invalid('manifest')
 return importR11Intake(manifest,{baseDir:cfg.intakeRoot,outputDir,stateFile:false,pythonExecutable:cfg.python}).then(async result=>{
  await recheck()
  const digest=result.sourceLock?sha(result.sourceLock):sha({status:result.status,counts:result.counts})
  const stored={runId,digest,status:result.status,freezeBlocked:result.freezeBlocked,trainingAuthorized:result.trainingAuthorized,
   sourceLock:result.sourceLock,counts:result.counts,denominators:result.denominators,
   artifactPins:result.artifactPins,terminologyPins:result.terminologyPins,
   readback:{published:result.readback.published,verified:result.readback.verified,rows:result.readback.rows,fitRows:result.readback.fitRows}}
  const revision=writeTx(db,tx=>{
   if(tx.get('SELECT id FROM r11_intakes WHERE id=?',[runId]))conflict()
   tx.run('INSERT INTO r11_intakes(id,project,version,digest,status,body,actor,at) VALUES(?,?,?,?,?,?,?,?)',
    [runId,scope.project,scope.version,digest,result.status,JSON.stringify(stored),actor,cfg.now()])
   return bumpTx(tx,scope)
  })
  return {revision,runId,digest,status:result.status,idempotent:false,sourceLock:result.sourceLock,
   trainingAuthorized:result.trainingAuthorized,counts:result.counts,artifactPins:result.artifactPins,
   denominators:result.denominators,freezeBlocked:result.freezeBlocked,readback:stored.readback}
 })
}

export async function r11Route(args:{store:Store,actor:string,scope:Scope,input:Record<string,unknown>,write:boolean,
 recheck:()=>Promise<unknown>,options?:R11HostOptions}){
 const {store,actor,recheck}=args
 const scope=parseScope(args.scope as unknown as Record<string,unknown>),cfg=config(store,args.options??{})
 const grantRow=store.select<{access:string,incarnation:number}>('SELECT access,incarnation FROM grants WHERE project_id=? AND account_id=?',[scope.project,actor],1)[0]
 if(!grantRow){syncGrantRevoked(store,scope,actor);denied()}
 syncGrantAllowed(store,scope,actor,grantRow.access,grantRow.incarnation)
 if(!args.write){
  await requireReadable(store,actor,scope,recheck)
  return projection(store,actor,scope,cfg)
 }
 checkInput(args.input)
 const rev=revisionInput(args.input.revision)
 if(!readable(store,actor,scope))denied()
 if(rev!==currentRevision(store,scope))conflict()
 const action=text(args.input.action,'action',64)
 const input=args.input,now=cfg.now()
 if(!READ_ONLY_ACTIONS.has(action)&&grantRow.access!=='write')denied()
 return withScopeLock(store,scope,async()=>{
 try{
 if(action==='plan'){
  if(!readable(store,actor,scope))denied()
  return planAction(store,actor,scope,input,cfg)
 }
 if(action==='preflight'){
  const planId=text(input.planId,'planId',64)
  const found=planRow(store,scope,planId)
  if(!found)notFound()
  const device=input.device===undefined?found.row.device:text(input.device,'device',64)
  const result=await preflightChecks(store,actor,scope,found,cfg,device)
  await recheck()
  return {revision:rev,...result}
 }
 if(action==='submit'){
  if(input.confirm!==true)invalid('confirm')
  const planId=text(input.planId,'planId',64)
  const found=planRow(store,scope,planId)
  if(!found)notFound()
  await recheck()
  return submitPlan(store,actor,scope,found,cfg,recheck,input.resume===true)
 }
 if(action==='train'){
  if(input.confirm!==true)invalid('confirm')
  const planId=text(input.planId,'planId',64)
  const found=planRow(store,scope,planId)
  if(!found)notFound()
  if(found.body.kind!=='fixed-train')invalid('kind')
  await recheck()
  return submitPlan(store,actor,scope,found,cfg,recheck,false)
 }
 if(action==='observe'){
  const found=resolveAttempt(store,scope,input)
  if(!found)notFound()
  await recheck()
  const watched=await observeAttempt(store,found.plan,found.attempt,cfg,recheck)
  await recheck()
  return {revision:currentRevision(store,scope),planId:found.planId,effect:found.effect,attempt:found.attemptNo,
   state:watched.result.state,...(watched.result.leaseEpoch!==undefined?{leaseEpoch:watched.result.leaseEpoch}:{}),
   ...(watched.result.receipt?{receipt:{sha256:watched.result.receipt.sha256,value:watched.result.receipt.value}}:{})}
 }
 if(action==='cancel'){
  const found=resolveAttempt(store,scope,input)
  if(!found)notFound()
  await recheck()
  const port=createPortFor(store,found.plan,found.attempt,cfg,recheck)
  try{await cancelObserved(store,found.attempt,port,recheck)}catch(error){
   if(error instanceof Refusal&&error.status===409)conflict()
   throw error
  }
  const revision=writeTx(store,tx=>bumpTx(tx,scope))
  return {revision,planId:found.planId,effect:found.effect,attempt:found.attemptNo,cancelled:true}
 }
 if(action==='recover'){
  const found=resolveAttempt(store,scope,input)
  if(!found)notFound()
  await recheck()
  const port=createPortFor(store,found.plan,found.attempt,cfg,recheck)
  const existing=stateOfAttempt(store,found.effect)
  if(!existing)return {revision:rev,planId:found.planId,effect:found.effect,attempt:found.attemptNo,state:'none',reconciled:false,nextAttempt:null}
  const beforeState=existing.state
  const beforeWorker=workerOf(store,found.effect)
  let watched
  try{watched=await observeAttempt(store,found.plan,found.attempt,cfg,recheck)}
  catch(error){if(error instanceof Refusal&&error.status===409)watched={result:{state:existing.state}};else throw error}
  let state=watched.result.state
  let reconciled=false
  if(state==='failed'||state==='unknown'){
   if(existsSync(cfg.workerEntry)){
    try{
     const confirmed=await confirmWorkerFailure(store,found.attempt,port,recheck)
     if(confirmed){reconciled=true;state='failed'}
    }catch{}
   }
   const row=stateOfAttempt(store,found.effect)
   if(row)state=row.state
  }
  const afterWorker=workerOf(store,found.effect)
  const changed=state!==beforeState||(reconciled&&beforeWorker?.state!=='failed'&&afterWorker?.state==='failed')
  const next=state==='failed'?nextAttempt(store,found.attempt.key,found.attempt.graphRevision):null
  const revision=changed?writeTx(store,tx=>bumpTx(tx,scope)):currentRevision(store,scope)
  return {revision,planId:found.planId,effect:found.effect,attempt:found.attemptNo,state,reconciled,
   ...(next!==null?{nextAttempt:next}:{}),...(watched.result.leaseEpoch!==undefined?{leaseEpoch:watched.result.leaseEpoch}:{})}
 }
 if(action==='deliver'){
  if(input.confirm!==true)invalid('confirm')
  const found=resolveAttempt(store,scope,input)
  if(!found)notFound()
  await recheck()
  if(!readable(store,actor,scope))denied()
  const effect=found.effect
  const attemptRow=stateOfAttempt(store,effect)
  if(!attemptRow||attemptRow.state!=='complete'||!attemptRow.receipt)conflict()
  let receipt:{sha256:string,value:unknown}
  try{receipt=JSON.parse(attemptRow.receipt) as {sha256:string,value:unknown}}catch{conflict()}
  if(!receipt||typeof receipt.sha256!=='string'||!HEX.test(receipt.sha256)||!('value' in receipt))conflict()
  if(sha256(receipt.value)!==receipt.sha256)conflict()
  await recheck()
  const existing=store.select<{id:string,result_digest:string}>('SELECT id,result_digest FROM r11_deliveries WHERE effect=? AND project=? AND version=?',
   [effect,scope.project,scope.version],1)[0]
  if(existing)return {revision:currentRevision(store,scope),planId:found.planId,effect,attempt:found.attemptNo,
   deliveryId:existing.id,resultDigest:existing.result_digest,value:receipt.value,idempotent:true}
  const deliveryId='dlv_'+sha256({effect,project:scope.project,version:scope.version}).slice(0,24)
  const revision=writeTx(store,tx=>{
   const prior=tx.get<{id:string}>('SELECT id FROM r11_deliveries WHERE effect=?',[effect])
   if(prior)return revisionTx(tx,scope)
   tx.run('INSERT INTO r11_deliveries(id,project,version,plan_id,effect,result_digest,body,actor,at) VALUES(?,?,?,?,?,?,?,?,?)',
    [deliveryId,scope.project,scope.version,found.planId,effect,receipt.sha256,JSON.stringify({value:receipt.value}),actor,now])
   tx.run("UPDATE r11_plans SET state='delivered' WHERE id=? AND effect=? AND state<>'delivered'",[found.planId,effect])
   return bumpTx(tx,scope)
  })
  return {revision,planId:found.planId,effect,attempt:found.attemptNo,deliveryId,resultDigest:receipt.sha256,
   value:receipt.value,idempotent:false}
 }
 if(action==='reload'){
  const found=resolveAttempt(store,scope,input)
  if(!found)notFound()
  await recheck()
  return reloadRun(store,scope,found,cfg)
 }
 if(action==='intake'){
  await recheck()
  return parseIntake(store,actor,scope,input,cfg,recheck)
 }
 if(action==='evalSeal'){
  await recheck()
  return evaluateSeal(store,actor,scope,input.input,now)
 }
 if(action==='evalReview'){
  await recheck()
  return {...evaluateReview(store,scope,text(input.recordDigest,'recordDigest',64)),revision:rev}
 }
 if(action==='evalRecompute'){
  await recheck()
  return {...evaluateRecompute(store,scope,text(input.recordDigest,'recordDigest',64),input.input),revision:rev}
 }
 if(action==='evalReevaluate'){
  await recheck()
  return {...evaluateReevaluate(store,scope,text(input.recordDigest,'recordDigest',64),input.input),revision:rev}
 }
 if(action.startsWith('chat')){
  await recheck()
  return chatAction(store,actor,scope,action,input,cfg,recheck,rev)
 }
 invalid('action')
 }catch(error){
  if(isSqliteConstraintError(error))conflict()
  throw error
 }
 })
}
async function chatAction(db:Store,actor:string,scope:Scope,action:string,input:Record<string,unknown>,cfg:ReturnType<typeof config>,
 recheck:()=>Promise<unknown>,rev:number){
 const tz=timeZoneOf(input.timeZone)
 const {auth,state}=loadChat(db,actor,scope,tz)
 const now=cfg.now()
 const visible=visibleTasksOf(db,actor,scope)
 if(action==='chatSend'){
  const messageId=text(input.messageId,'messageId',256)
  const body=text(input.text,'text',4096)
  const res=submitChatInput(state,{messageId,text:body,now,auth,r14:cfg.r14,visibleTasks:visible,
   ...(Number.isSafeInteger(input.ttlMs)?{ttlMs:input.ttlMs as number}:{})})
  if(!res.ok)return chatRefusal(res.code)
  if(res.code==='ALREADY_RECORDED')return {revision:rev,...res,state:undefined}
  const revision=chatSaveTx(db,actor,scope,auth,res.state,now,true)
  return {revision,...res,state:undefined}
 }
 if(action==='chatFill'){
  const proposalId=text(input.proposalId,'proposalId',128)
  const patch=(input.patch&&typeof input.patch==='object'&&!Array.isArray(input.patch)?input.patch:{}) as Record<string,unknown>
  const res=fillProposalFields(state,{proposalId,patch,now,auth,r14:cfg.r14,...(typeof input.requestId==='string'?{requestId:input.requestId}:{})})
  if(!res.ok)return chatRefusal(res.code)
  const revision=chatSaveTx(db,actor,scope,auth,res.state,now,true)
  return {revision,...res,state:undefined}
 }
 if(action==='chatConfirm'){
  const proposalId=text(input.proposalId,'proposalId',128)
  const pendingRef:{current:null|{taskId:string,key:string,receipt:Record<string,unknown>}}={current:null}
  const port:TaskPort={
   createOrGet(req){
    if(req.autoStart===true||req.trainingRequested===true)throw Error('AUTO_START_DENIED')
    const key=typeof req.idempotencyKey==='string'?req.idempotencyKey:''
    if(!key)throw Error('IDEMPOTENCY_KEY')
    const existing=db.select<{task_id:string,user_id:string,project:string,version:string}>('SELECT task_id,user_id,project,version FROM r11_task_receipts WHERE idempotency_key=?',[key],1)[0]
    if(existing){
     if(existing.user_id!==actor||existing.project!==scope.project||existing.version!==scope.version)throw Error('IDEMPOTENCY_SCOPE')
     return {taskId:existing.task_id}
    }
    const taskId=typeof req.taskId==='string'?req.taskId:''
    if(!taskId||!ID.test(taskId))throw Error('TASK_ID')
    const taskKey=req.taskKey as {projectId?:string,versionId?:string,phase?:string,taskId?:string}|undefined
    if(!taskKey||taskKey.projectId!==scope.project||taskKey.versionId!==scope.version||typeof taskKey.phase!=='string')throw Error('TASK_KEY')
    if(pendingRef.current&&pendingRef.current.key!==key)throw Error('TASK_PORT_REUSE')
    const receipt={taskId,taskKey,proposalId:typeof req.proposalId==='string'?req.proposalId:'',userId:actor,
     projectId:scope.project,versionId:scope.version,values:req.values??{},phase:taskKey.phase,initialStatus:'waitingUser',
     status:'waitingUser',action:'CREATE',openedAt:now,idempotencyKey:key,autoStart:false as const,grantId:auth.grantId,grantEpoch:auth.epoch}
    pendingRef.current={taskId,key,receipt}
    return {taskId}
   },
   openExisting(req){
    const targetId=typeof req.targetTaskId==='string'?req.targetTaskId:typeof req.taskId==='string'?req.taskId:''
    if(!targetId)throw Error('TASK_ID')
    const row=db.select<{task_id:string}>('SELECT task_id FROM r11_task_receipts WHERE task_id=? AND user_id=? AND project=? AND version=?',
     [targetId,actor,scope.project,scope.version],1)[0]
    if(!row)throw Error('TASK_NOT_FOUND')
    return {taskId:row.task_id}
   },
  }
  const res=await confirmProposal(state,{proposalId,now,auth,r14:cfg.r14,visibleTasks:visible,taskPort:port,
   ...(typeof input.confirmationId==='string'?{confirmationId:input.confirmationId}:{})})
  if(!res.ok)return chatRefusal(res.code)
  const changed=JSON.stringify(res.state)!==JSON.stringify(state)
  const committedPending=pendingRef.current
  const revision=chatSaveTx(db,actor,scope,auth,res.state,now,changed,tx=>{
   if(!committedPending)return
   const prior=tx.get<{task_id:string,user_id:string,project:string,version:string}>(
    'SELECT task_id,user_id,project,version FROM r11_task_receipts WHERE idempotency_key=?',[committedPending.key])
   if(prior){
    if(prior.user_id!==actor||prior.project!==scope.project||prior.version!==scope.version||prior.task_id!==committedPending.taskId)conflict()
    return
   }
   if(tx.get('SELECT task_id FROM r11_task_receipts WHERE task_id=?',[committedPending.taskId]))conflict()
   tx.run('INSERT INTO r11_task_receipts(task_id,idempotency_key,user_id,project,version,body,created_at) VALUES(?,?,?,?,?,?,?)',
    [committedPending.taskId,committedPending.key,actor,scope.project,scope.version,JSON.stringify(committedPending.receipt),now])
  })
  return {revision,ok:res.ok,code:res.code,taskId:res.taskId??null,taskKey:res.taskKey??null,created:res.created,
   openedExisting:res.openedExisting,duplicate:res.duplicate,completion:res.completion,r14Connected:res.r14Connected,
   dispatched:false,trainingTriggered:false,autoStart:false}
 }
 if(action==='chatArchive'){
  const res=archiveDailySummary(state,{now,auth,timeZone:tz??state.timeZone,
   r14:cfg.r14,...(Number.isSafeInteger(input.ttlMs)?{ttlMs:input.ttlMs as number}:{})})
  if(!res.ok)return chatRefusal(res.code)
  const revision=chatSaveTx(db,actor,scope,auth,res.state,now,true)
  return {revision,ok:true,summary:res.summary,completion:res.completion,r14Connected:res.r14Connected}
 }
 if(action==='chatWithdraw'){
  const res=withdrawSummary(state,{summaryId:text(input.summaryId,'summaryId',128),now,auth})
  if(!res.ok)return chatRefusal(res.code)
  const revision=chatSaveTx(db,actor,scope,auth,res.state,now,res.code!=='ALREADY_WITHDRAWN')
  return {revision,...res,state:undefined}
 }
 if(action==='chatRevoke'){
  const res=revokeSourceRef(state,{messageId:text(input.messageId,'messageId',256),now,auth})
  if(!res.ok)return chatRefusal(res.code)
  const revision=chatSaveTx(db,actor,scope,auth,res.state,now,true)
  return {revision,...res,state:undefined}
 }
 if(action==='chatContinue'){
  const res=continueCrossDay(state,{now,auth,r14:cfg.r14,
   ...(Number.isSafeInteger(input.lookbackDays)?{lookbackDays:input.lookbackDays as number}:{})})
  if(!res.ok)return chatRefusal(res.code)
  return {revision:rev,...res,state:undefined}
 }
 if(action==='chatList'){
  const listed=listDailySummaries(state,{now,auth,r14:cfg.r14,
   ...(typeof input.date==='string'?{date:input.date}:{})})
  if(!listed.ok)return chatRefusal(listed.code)
  return {revision:rev,...listed,state:undefined,proposals:listProjectProposals(state,{auth,now,projectId:scope.project})}
 }
 invalid('action')
}
function chatRefusal(code:string):never{
 if(typeof code==='string'&&code.startsWith('AUTH_'))denied()
 if(code==='PROPOSAL_NOT_FOUND'||code==='SUMMARY_NOT_FOUND'||code==='SOURCE_NOT_FOUND')notFound()
 if(['MESSAGE_CONFLICT','CROSS_GRANT_REARCHIVE'].includes(code))conflict()
 if(typeof code==='string'&&code.startsWith('TARGET_'))throw new Refusal(403,'FORBIDDEN')
 throw new Refusal(422,'INVALID_INPUT',{path:String(code)})
}

export function r11Routes(args:{store:Store,options?:R11HostOptions,sessions:any,projects:any}):Step[]{
 const pattern=/^\/api\/v1\/engineering\/r11$/
 const scopeOf=(value:Record<string,unknown>):Scope=>{
  const project=value.projectId,version=value.versionId
  if(typeof project!=='string'||!project||typeof version!=='string'||!version)invalid()
  return {project,version}
 }
 return [
  {method:'GET' as const,path:'/api/v1/engineering/r11',pattern,run:async(ctx:any)=>{
   const {account:{accountId:who}}=await args.sessions.live(ctx)
   const query=(ctx.request.query??{}) as Record<string,unknown>
   const scope=scopeOf(query)
   const role=await args.projects.access(scope.project,who)
   if(!role){syncGrantRevoked(args.store,scope,who);denied()}
   if(!(await args.projects.versions(scope.project)).some((v:any)=>v.versionId===scope.version))notFound()
   const recheck=async()=>{await args.sessions.live(ctx);if(!await args.projects.access(scope.project,who))denied()}
   const body=await r11Route({store:args.store,actor:who,scope,input:query,write:false,recheck,...(args.options?{options:args.options}:{})})
   return {status:200,body}
  }},
  {method:'POST' as const,path:'/api/v1/engineering/r11',pattern,run:async(ctx:any)=>{
   const {account:{accountId:who}}=await args.sessions.writer(ctx)
   const input=(ctx.request.body??{}) as Record<string,unknown>
   const scope=scopeOf(input)
   const role=await args.projects.access(scope.project,who)
   if(!role){syncGrantRevoked(args.store,scope,who);denied()}
   const action=typeof input.action==='string'?input.action:''
   const readOnly=READ_ONLY_ACTIONS.has(action)
   if(role!=='write'&&!readOnly)denied()
   if(!(await args.projects.versions(scope.project)).some((v:any)=>v.versionId===scope.version))notFound()
   const recheck=async()=>{
    const held=await args.sessions.writer(ctx)
    if(held.account.accountId!==who)denied()
    const current=await args.projects.access(scope.project,who)
    if(!current)denied()
    if(!readOnly&&current!=='write')denied()
   }
   const body=await r11Route({store:args.store,actor:who,scope,input,write:true,recheck,...(args.options?{options:args.options}:{})})
   return {status:200,body}
  }},
 ]
}
export type {R11HostOptions as R11Options}
