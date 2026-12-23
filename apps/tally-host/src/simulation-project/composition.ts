// The simulation composition: one call that wires the independent rehearsal project into the host's
// existing read models and authorities, per (projectId, versionId), with a persistent runDir under
// runRoot. Everything here reads real bytes: the criteria draft is derived from the host's fixed
// acceptance contract (the pinned orders-csv host tests), the planner's upstream artifact refs are
// digests of the real spec/review/build/tap files, evidence rows come from real `node --test` exit
// codes, the operations Facts come from the real manifest/tap/commit/tree, and CI success comes only
// from a real passing test run. SWITCH and HEALTH never bypass the operations engine: the adapter's
// DAG nodes and the public switch/health wrappers both go through operations.requestSwitch/readback
// and observeHealth, and a switch is authorized only when the ledger proves the frozen plan's OP
// node was dispatched CHANGED. The model speaks only through the injected channel (direct LLM in
// production, an injected ModelPort in tests) and only while a node actually executes. No route,
// start.mjs or Web change lives here; the main session binds the returned providers.
import {spawnSync} from 'node:child_process'
import {latestProof} from '../routes/receipts.ts'
import {StageExitElement} from '../../../../packages/tally-engineering-business/v220.ts'
import {runAcceptance} from './acceptance.ts'
import {readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {createSimulationAdapter} from './adapter.ts'
import type {SimEvidence,SimNodeOutcome,SimulationAdapter} from './adapter.ts'
import {SIM_KIND,probeHealth,sha256} from './index.ts'
import type {SimulationProject} from './index.ts'
import type {ModelPort,TestArtifacts,DeployArtifacts,SpecArtifacts} from './types.ts'
import {FIXED_TEST_NAMES,fixedAcceptancePath} from './acceptance.ts'
import {verifyCommit} from './workspace.ts'
import {operations,stagingKey} from '../operations-runtime/index.ts'
import type {Store} from '../storage/index.ts'
import type {Attempts} from '../attempts/index.ts'
import type {Id} from '../ports/index.ts'
import {createPlanner} from '../planning/index.ts'
import type {Facts as PlanFacts,Sources} from '../planning/index.ts'
import {proposePhase} from '../../../../packages/tally-engineering-business/v220.ts'
import {deriveCriteria} from '../../../../packages/tally-engineering-business/v220.ts'
import type {CriteriaDraft} from '../../../../packages/tally-engineering-business/v220.ts'
import {DIMENSIONS} from '../../../../packages/tally-engineering-business/v220.ts'
import {digest} from '../../../../packages/tally-engineering-business/v220.ts'
import {targetKey} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {Phase,Ref} from '../../../../packages/tally-contracts/src/teams/index.ts'

// The one fixed rehearsal target: the order CSV export static page. The goals of every planned node
// are derived from this by proposePhase; the spec phase uses the same fixed contract.
export const SIM_GOAL='交付订单 CSV 导出静态页(独立演练)'
export const SIM_REQUIREMENTS='做一个纯本地静态网页:左侧粘贴订单 JSON 数组,点击按钮生成符合 RFC 4180 的 CSV 文本并可复制、下载;下载文件必须保留 BOM 和 CRLF。'
const SIM_CONSTRAINTS=['纯本地静态页面:无网络、无构建步骤、无远程资源']
const RIGHTS=['read','draft','review','approve','freeze','publish','revise','requestReview','bind']
const SERVE_DEFAULT={host:'127.0.0.1',port:0} as const
// The host-owned acceptance contract, one behaviour per fixed test. The expected result is what the
// pinned host test observes; the approval ref is the digest of the real pinned acceptance file.
const FIXED_EXPECTED:Record<string,string>={
 'SIM-01 BOM':'输出以 BOM (U+FEFF) 开头',
 'SIM-02 CRLF':'行结束符为 CRLF 且最后一行以 CRLF 结尾',
 'SIM-03 comma':'含英文逗号的字段整格用双引号包裹',
 'SIM-04 quote doubling':'字段内双引号按 RFC 4180 翻倍转义',
 'SIM-05 embedded newline':'含换行的字段整格用双引号包裹并保留换行',
 'SIM-06 full rows and columns':'每行列数与表头一致,缺失字段输出空字符串',
 'SIM-07 empty input':'空数组输入仅返回 BOM',
 'SIM-08 numbers':'数字按 String(value) 输出,不做本地化格式化',
 'SIM-09 browser download bytes':'浏览器下载直接使用原始 CSV 字符串并保留 BOM 与 CRLF',
}
const slug=(name:string)=>'acc-'+name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')
const asId=(s:string):Id=>s as Id

// The operations engine's own command shapes, derived so this file cannot drift from them.
type OpsPort=Parameters<typeof operations>[1]
type OpsCommand=Parameters<OpsPort['send']>[0]
type OpsFacts=ReturnType<OpsPort['read']>
type SimPlan=NonNullable<ReturnType<ReturnType<typeof createPlanner>['read']>>
type PlannerFacts=Parameters<typeof createPlanner>[1]
type PlannerSources=Parameters<typeof createPlanner>[2]
type PlannerPort=Parameters<typeof createPlanner>[3]
// The exact proposePhase input tuple, and what a build attempt really carries once it exists
// (the git commit/tree of the attempt workspace, verified again from disk before use).
type PhaseArgs=Parameters<typeof proposePhase>
type NarrowBuild={number:number,workspace:string,commit:string,tree:string,digest:string,
  files:{path:string,sha256:string,bytes:number}[]}
function narrowBuild(raw:ReturnType<SimulationProject['buildArtifacts']>):NarrowBuild|null{
 if(!raw||typeof raw.number!=='number'||typeof raw.workspace!=='string'||typeof raw.commit!=='string'||
   typeof raw.tree!=='string'||typeof raw.digest!=='string'||!Array.isArray(raw.files))return null
 return {number:raw.number,workspace:raw.workspace,commit:raw.commit,tree:raw.tree,digest:raw.digest,
  files:raw.files.map(f=>({path:String(f.path),sha256:String(f.sha256),bytes:Number(f.bytes)}))}
}

export type SimulationDirectLlm={complete(input:{projectId:string,phase:string,input:string}):
  Promise<{id:string,model:string,content:string}>}
export type SimulationCompositionOptions={
  store:Store
  attempts:Attempts
  // The host's direct LLM provider; the only model channel in production. Either this or `model`
  // must be present. `complete` is called only while a node executes, never at composition time.
  directLlm?:SimulationDirectLlm
  // Test seam: a ModelPort stands in for the direct provider. Never both a fake and a real one.
  model?:ModelPort
  runRoot:string
  serve?:{host?:string,port?:number}
  now?:()=>number
  testTimeoutMs?:number
  healthTimeoutMs?:number
  // The minimum real observation window (seconds) HEALTH must soak before it may report HEALTHY.
  windowSec?:number
  approvalTtlMs?:number
}
export type SimScope={projectId:string,versionId:string}
export type SimActorScope=SimScope&{actor:string}
export type OpsResult={ok:boolean,state:string,reasons:string[],pin?:string,actual?:string,
  checks?:Record<string,boolean>,elapsed?:number}
export type DesignState={revision:number,reviewed:boolean,frozen:boolean,published:boolean,bound:boolean}
type Entry={
  projectId:string,versionId:string,runDir:string,
  repo:string,repoId:number,baseline:string,target:string,
  adapter:SimulationAdapter,dag:SimulationAdapter,
  currentPhase:string,modelCalls:number,
  approval:null|{pin:string,owner:string,expires:number},
  design:DesignState,qa:Map<string,string>,
}
type Staging={facts:OpsFacts,pin:string,snapshot:{target:string,pin:string,commit:string,tree:string,
  artifact:string,report:string},testOk:boolean,compatible:boolean}

const errText=(err:unknown)=>String(err instanceof Error?err.message:err).slice(0,160)
const sleep=(ms:number)=>new Promise(done=>setTimeout(done,ms))
// The rehearsal never publishes to an external forge. The planner's publication port is a loud
// refusal, so a stray publish attempt cannot silently succeed or hang.
const PUBLICATION_REFUSED=async()=>{throw Error('SIM_PUBLICATION_REFUSED')}
const publicationPort={github:{blocking:PUBLICATION_REFUSED,blockedBy:PUBLICATION_REFUSED},
  list:PUBLICATION_REFUSED,start:PUBLICATION_REFUSED}

export function createSimulationComposition(options:SimulationCompositionOptions){
 const store=options.store
 const attempts=options.attempts
 const runRoot=resolve(options.runRoot)
 const serve={host:options.serve?.host??SERVE_DEFAULT.host,port:options.serve?.port??SERVE_DEFAULT.port}
 const now=options.now??(()=>Date.now())
 const testTimeoutMs=options.testTimeoutMs??60_000
 const healthTimeoutMs=options.healthTimeoutMs??5000
 const windowSec=options.windowSec??1
 const approvalTtlMs=options.approvalTtlMs??60_000
 if(!options.directLlm&&!options.model)throw Error('NO_MODEL_CHANNEL')
 if(options.directLlm&&options.model)throw Error('TWO_MODEL_CHANNELS')
 const runs=new Map<string,Entry>()
 const criteria=new Map<string,CriteriaDraft>()
 const keyOf=(projectId:string,versionId:string)=>JSON.stringify([projectId,versionId])
 const safe=(name:string)=>name.replace(/[^A-Za-z0-9._-]+/g,'_').slice(0,64)||'scope'

 function entryOf(projectId:string,versionId:string):Entry{
  const key=keyOf(projectId,versionId)
  const held=runs.get(key)
  if(held)return held
  const runDir=join(runRoot,safe(projectId),safe(versionId))
  const repo='simulation/'+safe(projectId)
  const id=digest([SIM_KIND,projectId,versionId])
  const entry:Entry={
   projectId,versionId,runDir,
   repo,repoId:1001+(parseInt(id.slice(0,6),16)%8000),
   baseline:id.slice(0,40),target:repo+'/'+safe(versionId),
   adapter:null as unknown as SimulationAdapter,dag:null as unknown as SimulationAdapter,
   currentPhase:'requirements',modelCalls:0,
   approval:null,design:{revision:1,reviewed:false,frozen:false,published:false,bound:false},
   qa:new Map(),
  }
  // One rehearsal per runDir: reopened from disk with integrity checks, created fresh otherwise.
  // The model port here is the only channel; nothing calls it before a node executes, and every
  // call is counted no matter which channel stands behind it.
  const channel:ModelPort=options.model??{complete:async req=>{
   const direct=options.directLlm!
   const reply=await direct.complete({projectId,phase:entry.currentPhase,
    input:'[SYSTEM]\n'+req.system+'\n\n[USER]\n'+req.user})
   return {id:reply.id,model:reply.model,text:reply.content}
  }}
  const port:ModelPort={complete:async req=>{
   entry.modelCalls++
   return channel.complete(req)
  }}
  const base=createSimulationAdapter({model:port,runDir,
   ...(options.now?{now:{} as typeof options.now}:{}),testTimeoutMs,healthTimeoutMs,
   serve,specTitle:'订单 CSV 导出静态页',specRequirements:SIM_REQUIREMENTS,specConstraints:SIM_CONSTRAINTS})
  entry.adapter=base
  entry.dag=withOperations(entry,base)
  runs.set(key,entry)
  return entry
 }
 const entryMaybe=(projectId:string,versionId:string):Entry|null=>runs.get(keyOf(projectId,versionId))??null
 const projectOf=(entry:Entry):SimulationProject|null=>entry.adapter.project()

 // ---- criteria from the host's fixed acceptance contract (never a test fixture) ---------------
 function acceptanceRef():Ref{
  const bytes=readFileSync(fixedAcceptancePath())
  return {kind:'file',refId:asId('sim-host-acceptance'),label:asId('宿主固定验收(订单 CSV)'),
   digest:sha256(bytes),mediaType:asId('text/plain'),origin:asId('tally-host')}
 }
 function criteriaFor(projectId:string,versionId:string):CriteriaDraft|null{
  const key=keyOf(projectId,versionId)
  const held=criteria.get(key)
  if(held)return held
  const ref=acceptanceRef()
  const behaviours=FIXED_TEST_NAMES.map(name=>({
   id:slug(name),premise:'订单 CSV 导出静态页已交付且宿主验收进程真实运行',
   action:'运行宿主固定验收 '+name,expected:FIXED_EXPECTED[name]??'该固定验收观察通过',
   forbidden:'测试未运行、被跳过或自评通过;输出违反 CSV 契约',
   citations:[] as [],approval:{versionId,ref},
  }))
  const baseline={revision:0,behaviours,readings:[],rules:[],decisions:[],facts:[]}
  const intent={source:'goal' as const,goal:SIM_GOAL,target:{projectId,versionId},
   about:behaviours.map(b=>b.id),excludes:[] as string[]}
  let draft:CriteriaDraft|null=null
  try{
   const result=deriveCriteria(intent,baseline,{hits:[],counterexamples:[],complete:true})
   if(result.ok&&result.value.status==='ready'&&result.value.scheduled)draft=result.value
  }catch{/* an unusable contract yields no criteria; the caller answers honestly */}
  if(draft)criteria.set(key,draft)
  return draft
 }
 // The host's single weighed option for the rehearsal shape (local static copy, own port).
 function rehearsalOption(ref:Ref){
  const citation={kind:'ref' as const,ref}
  return {
   id:'sim-static-copy',kind:'local' as const,
   boundary:'独立 runDir 内的内容寻址副本与本进程静态服务器',
   callers:[{repoId:'simulation-local',path:'site/index.html'}],
   readOnlyTriggersWrite:false,
   semantics:DIMENSIONS.map(dimension=>({dimension,compatible:'YES' as const,citations:[citation]})),
   costs:{
    maintenance:{estimate:'低:一次性演练,runDir 可整目录删除',citations:[citation]},
    compatibility:{estimate:'无:独立 runDir 与端口,不触主工作区',citations:[citation]},
   },
   falsifiable:['/healthz 报告的 pin 与部署清单 manifest 不一致时,读取即失败'],
  }
 }

 // ---- real upstream artifact refs (spec/build/test) -------------------------------------------
 const readBytes=(path:string):Buffer|null=>{try{return readFileSync(path)}catch{return null}}
 const refOf=(refId:string,label:string,bytes:Buffer,mediaType:string):Ref=>
  ({kind:'file',refId:asId(refId),label:asId(label),digest:sha256(bytes),
   mediaType:asId(mediaType),origin:asId('simulation')})
 // Read immutable plan identities directly. Reading an exit must not recursively plan another phase.
 function proofFor(entry:Entry,phase:Phase,task:string){
  return latestProof(store,{projectId:asId(entry.projectId),versionId:asId(entry.versionId),phase,taskId:asId(task)})
 }
 function identity(b:NarrowBuild){return digest([b.digest,b.number,b.commit,b.tree])}
 function prior(entry:Entry,phase:Phase,tasks:string[],build:NarrowBuild){
  const scope=digest([entry.repoId,entry.projectId,entry.versionId,phase])
  const row=store.select<{record:string}>('SELECT record FROM plan_events WHERE scope=? ORDER BY seq DESC LIMIT 1',[scope],1)[0]
  const p:SimPlan|null=row?JSON.parse(row.record):null
  if(!p?.frozen||!p.review||!p.approval)return false
  const rows=tasks.flatMap(task=>proofFor(entry,phase,task)??[])
  return new StageExitElement(identity(build)).accepts(rows,tasks,p.digest)
 }
 function accepted(entry:Entry,build:NarrowBuild){
  const builder=proofFor(entry,'implementation','D1'),qa=proofFor(entry,'testing','QA')
  return !!builder&&!!qa&&new StageExitElement(identity(build)).independent(builder.actor,qa.actor)&&
   prior(entry,'implementation',['D1','IT'],build)&&prior(entry,'testing',['Q1','Q2','Q3','QA'],build)&&
   entry.qa.get(String(build.number))!=='returned'
 }
 function upstreamFor(entry:Entry,phase:string):
   {kind:string,verified:boolean,ref:Ref}[]|null{
  const sim=projectOf(entry)
  if(phase==='requirements')return []
  if(phase==='architecture'){
   const spec=sim?.specArtifacts()
   if(!spec)return null
   const bytes=readBytes(spec.files.spec)
   if(!bytes||sha256(bytes)!==spec.specSha256)return null // drifted: nothing to plan against
   return [{kind:'product',verified:true,ref:refOf('sim-spec-md','rehearsal spec.md',bytes,'text/markdown')}]
  }
  if(phase==='implementation'){
   const review=sim?.reviewArtifacts()
   if(!review||review.reasons.length!==0)return null
   const bytes=readBytes(join(entry.runDir,'01-spec','review.json'))
   if(!bytes)return null
   return [{kind:'architecture',verified:true,ref:refOf('sim-review-json','rehearsal review.json',bytes,'application/json')}]
  }
  if(phase==='testing'){
   const build=narrowBuild(sim?.buildArtifacts()??null)
   if(!build||!sim?.intact()||!prior(entry,'implementation',['D1','IT'],build))return null
   const bytes=readBytes(join(entry.runDir,'02-build','attempt-'+String(build.number)+'.json'))
   if(!bytes)return null
   return [{kind:'runnable',verified:true,ref:refOf('sim-build-json','rehearsal build attempt',bytes,'application/json')}]
  }
  if(phase==='operations'){
   const test=sim?.testArtifacts()
   const build=narrowBuild(sim?.buildArtifacts()??null)
   if(!test||!build||!accepted(entry,build)||test.candidate!==build.digest||!testOk(entry,test))return null
   const bytes=readBytes(join(entry.runDir,'03-test','attempt-'+String(test.attempt)+'.tap.log'))
   if(!bytes||sha256(bytes)!==test.tapSha256)return null
   return [{kind:'accepted',verified:true,ref:refOf('sim-test-tap','rehearsal acceptance tap log',bytes,'text/plain')}]
  }
  return null
 }
 function rulesFor(phase:string){
  return phase==='requirements'?{exit:'PRD'}:phase==='architecture'?{exit:'ARCH'}
   :phase==='testing'?{exit:'QA'}:phase==='operations'?{exit:'HEALTH',cutover:'SWITCH',health:['HEALTH']}
   :{exit:'IT'}
 }
 // The complete proposePhase inputs for one phase, built from live real artifacts; null answers
 // honestly that this phase has no verified basis to plan against yet.
 function phaseArgs(c:{projectId:string,versionId:string,phase:string}):PhaseArgs|null{
  const entry=entryOf(c.projectId,c.versionId)
  entry.currentPhase=c.phase
  const draft=criteriaFor(c.projectId,c.versionId)
  if(!draft)return null
  const upstream=upstreamFor(entry,c.phase)
  if(upstream===null)return null
  const modules=c.phase==='implementation'?['apps/app']:c.phase==='operations'?['scripts/deploy','scripts/rollback']:[]
  const writeSet=[...new Set([...modules,'scripts/deploy','scripts/rollback'])]
  const policy={
   revision:1,baseline:entry.baseline,builder:'simulation-builder',reviewer:'simulation-reviewer',
   required:['snapshot'],factRefs:[acceptanceRef()],facts:{options:[rehearsalOption(acceptanceRef())]},
   readiness:{ready:true,verdict:{kind:'ready',readOnly:false}},
   profiles:[
    {mode:'agent' as const,adapterId:asId('simulation'),profileRevision:1,
     capabilities:['document','design','code','unit','test-plan','scripts'].map(asId),writeSet},
    {mode:'ci' as const,adapterId:asId('simulation-runner'),
     capabilities:['integration','startup','system','acceptance','staging','cutover','health'].map(asId),writeSet:[]},
    {mode:'human' as const,adapterId:asId('simulation-human'),
     capabilities:['review','approve'].map(asId),writeSet:[]},
   ],
  }
  const target={kind:'fix' as const,phase:c.phase as Phase,goal:SIM_GOAL,
   criteria:{...draft,target:{projectId:c.projectId,versionId:c.versionId}},
   ...(c.phase==='implementation'||c.phase==='operations'?{modules}:{})}
  return [target,policy,upstream]
 }
 // The persisted plan for one scope, read through the real planner (rights and repository gated).
 function planOf(entry:Entry,phase:string):SimPlan|null{
  const args=phaseArgs({projectId:entry.projectId,versionId:entry.versionId,phase})
  if(!args)return null
  const plan=proposePhase(...args)
  const context=():PlanFacts=>({actor:'simulation-composition',projectId:entry.projectId,
   versionId:entry.versionId,phase:phase as Phase,head:entry.baseline,repo:entry.repo,
   repoId:entry.repoId,rights:RIGHTS,policyRevision:1,upstream:args[2].map(a=>a.ref.digest),
   unresolved:[],active:[],later:[],qualified:false,mutationApproved:null})
  const sources=():Sources=>({documents:[],blueprints:[],proposals:plan.actions})
  try{
   return createPlanner(store,context,sources,publicationPort).read()
  }catch{return null}
 }
 // The ledger proof that the frozen operations plan's OP node was dispatched CHANGED.
 function opChangedIds(entry:Entry):string[]{
  const key=targetKey({kind:'TASK',key:{projectId:asId(entry.projectId),versionId:asId(entry.versionId),
   phase:'operations' as Phase,taskId:asId('OP')}})
  const rows=store.select<{id:string}>(
   `SELECT o.request AS id FROM chat_thread t JOIN chat_outbox o ON o.thread=t.id AND o.round=t.round
    WHERE t.target_key=? AND t.last=t.checkpoint`,[key],100)
  const out:string[]=[]
  for(const row of rows){
   const raw=store.select<{body:string}>('SELECT body FROM dispatch_requests WHERE id=?',[row.id],1)[0]
   if(raw){
    try{if(JSON.parse(raw.body).state==='CHANGED')out.push(row.id)}catch{/* unreadable rows prove nothing */}
   }
  }
  return out
 }

 // ---- staging facts from real bytes ------------------------------------------------------------
 function manifestOf(entry:Entry,dep:DeployArtifacts,pin:string):
   {manifestSha256:string,files:{path:string,sha256:string}[]}|null{
  try{
   const manifest=JSON.parse(readFileSync(join(dep.deployDir,pin,'manifest.json'),'utf8')) as
    {manifestSha256:string,files:{path:string,sha256:string}[]}
   for(const f of manifest.files){
    if(sha256(readFileSync(join(dep.deployDir,pin,f.path)))!==f.sha256)return null
   }
   return manifest
  }catch{return null}
 }
 function testOk(entry:Entry,test:TestArtifacts):boolean{
  if(test.fixedSha256Before!==acceptanceRef().digest||test.fixedSha256After!==test.fixedSha256Before||
    !Array.isArray(test.fixedNamesFound)||!FIXED_TEST_NAMES.every(name=>test.fixedNamesFound.includes(name)))return false
  if(test.ok!==true||test.exitCode!==0||test.fixedIntact!==true||(test.failCount??1)!==0)return false
  const bytes=readBytes(join(entry.runDir,'03-test','attempt-'+String(test.attempt)+'.tap.log'))
  return bytes!==null&&sha256(bytes)===test.tapSha256
 }
 function staging(entry:Entry):Staging|null{
  const sim=projectOf(entry)
  if(!sim)return null
  const build=narrowBuild(sim.buildArtifacts())
  const test=sim.testArtifacts() as TestArtifacts|null
  const dep=sim.deployArtifacts() as DeployArtifacts|null
  if(!build||!test||!dep)return null
  const okTest=accepted(entry,build)&&testOk(entry,test)&&test.candidate===build.digest&&test.attempt===build.number&&
    test.commit===build.commit&&test.tree===build.tree
  const manifest=manifestOf(entry,dep,dep.pin)
  const compatible=manifest!==null&&manifest.manifestSha256===dep.manifestSha256
  const previous=dep.previous?.pin??null
  const rollbackVerified=previous!==null
   ?manifestOf(entry,dep,previous)!==null
   :verifyCommit(build.workspace,build.commit).ok
  const script=build.files.find(f=>f.path==='csv.test.mjs')?.sha256??''
  const stage={
   repoId:entry.repo,commit:build.commit,tree:build.tree,target:entry.target,
   artifact:dep.manifestSha256,baseline:build.digest,report:test.tapSha256,script,
   rollback:previous??('workspace/'+build.tree),
   checks:['unit','acceptance'],probes:['healthz','served'],window:windowSec,
  }
  const pin=stagingKey(stage)
  const ci=[{name:'unit'},{name:'acceptance'}].map(item=>({repoId:entry.repo,commit:build.commit,
   pipeline:'simulation-local',name:item.name,state:okTest?'success':'failed'}))
  const approval=entry.approval!==null&&entry.approval.pin===pin&&entry.approval.expires>now()
   ?{pin,action:'switch' as const,owner:entry.approval.owner,expires:entry.approval.expires}
   :null
  const serverRunning=sim.state().server?.running===true
  const facts:OpsFacts={stage,approval,now:now(),release:sim.state().phase==='DONE'&&okTest&&compatible,
   ci,staged:pin,compatible,rollbackReady:rollbackVerified,isolated:!serverRunning}
  return {facts,pin,snapshot:{target:entry.target,pin,commit:build.commit,tree:build.tree,
   artifact:dep.manifestSha256,report:test.tapSha256},testOk:okTest,compatible}
 }
 function deploymentBinding(entry:Entry){
  const staged=staging(entry)
  if(!staged)return null
  const port:OpsPort={
   read:()=>staging(entry)?.facts??staged.facts,
   send:async(cmd:OpsCommand)=>{
    const sim=projectOf(entry)
    if(!sim)throw Error('PROJECT_UNAVAILABLE')
    const started=await sim.serveStart({host:serve.host,port:serve.port})
    if(!started.ok)throw Error('SERVE_REFUSED:'+started.reasons.join(','))
   },
   readback:async(cmd:OpsCommand)=>{
    const sim=projectOf(entry)
    if(!sim)return null
    const st=sim.state().server
    if(!st?.running||st.port===null)return null
    const wait=await sim.waitUntilHealthy({timeoutMs:healthTimeoutMs})
    if(!wait.ok||wait.pin!==st.pin)return null
    const served=await sim.verifyServed()
    if(!served.ok){await sim.serveStop().catch(()=>undefined);return null}
    // Every served byte was compared with the pin manifest above: what is actually served is the
    // artifact the command names, and the observation says so.
    return {...cmd,actual:cmd.desired}
   },
  }
  return {port,pin:staged.pin,snapshot:staged.snapshot}
 }

 // ---- SWITCH/HEALTH through the operations engine (never a direct serveStart bypass) -----------
 const outcome=(op:string,ok:boolean,reasons:string[],detail:Record<string,string|number|boolean>,
   evidence:SimEvidence[]=[]):SimNodeOutcome=>({ok,state:ok?'CHANGED':'FAILED',op,reasons,evidence,detail})
 const report=(op:string,ok:boolean,reasons:string[],detail:Record<string,string|number|boolean>):SimEvidence=>
  ({kind:'artifact',refId:'sim_ops_json',label:op+' operations result',
   mediaType:'application/json',
   text:JSON.stringify({kind:SIM_KIND,op,ok,reasons,...detail})+'\n'})
 function authorizeChecks(entry:Entry,staged:Staging):string[]|null{
  const plan=planOf(entry,'operations')
  const frozen=!!(plan&&plan.frozen===true&&plan.review&&plan.approval)
  const opChanged=opChangedIds(entry).length>0
  if(!staged.testOk)return ['NOT_ACCEPTED']
  if(!frozen||!opChanged){
   return ['SWITCH_NOT_AUTHORIZED',...(frozen?[]:['PLAN_NOT_FROZEN']),...(opChanged?[]:['OP_NOT_CHANGED'])]
  }
  return null
 }
 async function switchOnce(actor:string,entry:Entry):Promise<OpsResult>{
  const binding=deploymentBinding(entry)
  if(!binding)return {ok:false,state:'REFUSED',reasons:['NO_DEPLOYMENT_EVIDENCE']}
  const staged=staging(entry)
  if(staged===null)return {ok:false,state:'REFUSED',reasons:['NO_STAGING_FACTS']}
  const refused=authorizeChecks(entry,staged)
  if(refused!==null)return {ok:false,state:'REFUSED',reasons:refused,pin:binding.pin}
  entry.approval={pin:binding.pin,owner:actor,expires:now()+approvalTtlMs}
  const engine=operations(store,binding.port)
  try{
   const result=await engine.requestSwitch(binding.pin)
   return {ok:result.state==='OBSERVED',state:result.state,
    reasons:result.state==='OBSERVED'?[]:[result.state],pin:binding.pin,
    ...(result.actual!==undefined?{actual:result.actual}:{})}
  }catch(err){
   return {ok:false,state:'REFUSED',reasons:['SWITCH_REFUSED',errText(err)],pin:binding.pin}
  }
 }
 async function healthOnce(entry:Entry):Promise<OpsResult>{
  const binding=deploymentBinding(entry)
  if(!binding)return {ok:false,state:'ISOLATE',reasons:['NO_DEPLOYMENT_EVIDENCE']}
  const sim=projectOf(entry)
  const st=sim?.state().server
  if(!sim||!st?.running||st.port===null)return {ok:false,state:'ISOLATE',reasons:['NOT_RUNNING'],pin:binding.pin}
  const started=now()
  const wait=await sim.waitUntilHealthy({timeoutMs:healthTimeoutMs})
  const served=wait.ok?await sim.verifyServed():{ok:false}
  // A real soak: report HEALTHY only after the observation window actually elapsed.
  const remain=windowSec*1000-(now()-started)
  if(remain>0)await sleep(remain)
  const elapsed=(now()-started)/1000
  const checks={healthz:wait.ok===true,served:served.ok===true}
  try{
   const state=operations(store,binding.port).observeHealth(binding.pin,{elapsed,checks})
   return {ok:state==='HEALTHY',state,reasons:state==='HEALTHY'?[]:['OBSERVATION_INCOMPLETE'],
    pin:binding.pin,checks,elapsed}
  }catch(err){
   return {ok:false,state:'ISOLATE',reasons:['HEALTH_REFUSED',errText(err)],pin:binding.pin,checks,elapsed}
  }
 }
 // The DAG executor sees SWITCH/HEALTH wrapped: identical authorization, the same engine, the same
 // journal. Every other node passes through to the real adapter untouched.
 function withOperations(entry:Entry,base:SimulationAdapter):SimulationAdapter{
  const dagSwitch=async():Promise<SimNodeOutcome>=>{
   const result=await switchOnce('simulation-composition',entry)
   const evidence=[report('serveStart',result.ok,result.reasons,
    {pin:result.pin??'',state:result.state,actual:result.actual??''})]
   return outcome('serveStart',result.ok,result.reasons,
    {pin:result.pin??'',state:result.state},evidence)
  }
  const dagHealth=async():Promise<SimNodeOutcome>=>{
   const result=await healthOnce(entry)
   const evidence=[report('health',result.ok,result.reasons,
    {pin:result.pin??'',state:result.state,elapsed:result.elapsed??-1,
     healthz:result.checks?.healthz===true,served:result.checks?.served===true})]
   return outcome('waitUntilHealthy',result.ok,result.reasons,
    {pin:result.pin??'',state:result.state},evidence)
  }
  return {
   kind:base.kind,
   handles:(taskId:string)=>base.handles(taskId),
   async run(node){
    const task=node.taskId,sim=base.project()
    const before=narrowBuild(sim?.buildArtifacts()??null)
    const reject=(reason:string)=>outcome(task,false,[reason],{},[])
    if(task==='SWITCH')return dagSwitch()
    if(task==='HEALTH')return dagHealth()
    if(task==='IT'||task==='Q2'||task==='Q3'||task==='QA'){
     if(!before||!sim?.intact())return reject('BUILD_CONTENT_DRIFT')
     const candidate=identity(before)
     let proof=''
     if(task==='IT'){
      // Integration starts before system testing. Validate linkage and syntax without granting
      // the generated application any deployment permissions.
      const html=readFileSync(join(before.workspace,'index.html'),'utf8')
      if(!html.includes('app.js')||!['csv.js','app.js','csv.test.mjs'].every(f=>
        spawnSync(process.execPath,['--check',join(before.workspace,f)],{timeout:10000}).status===0))
       return reject('INTEGRATION_FAILED')
      proof=digest([candidate,'module-load-check',before.files])
     }else{
      const test=sim.testArtifacts()
      if(!test||test.candidate!==before.digest||!testOk(entry,test)||!prior(entry,'testing',['Q1'],before))
       return reject('NO_CURRENT_TEST')
      if(task==='QA'){
       const builder=proofFor(entry,'implementation','D1')
       if(!builder||!node.actor||node.actor!==node.reviewer||
        !new StageExitElement(candidate).independent(builder.actor,node.actor)||
        !prior(entry,'testing',['Q2','Q3'],before)||node.instruction!=='ACCEPT '+before.digest)
        return reject('INDEPENDENT_QA_REQUIRED')
       proof=digest([node.actor,candidate,node.instruction,test.tapSha256,
        proofFor(entry,'testing','Q2')?.report,proofFor(entry,'testing','Q3')?.report])
      }else{
       const result=await runAcceptance({workspace:before.workspace,hostOnly:task==='Q3',timeoutMs:testTimeoutMs,
        logPath:join(entry.runDir,'03-test',task+'-'+before.number+'.tap.log')})
       if(!result.ok||!sim.intact())return reject('RECHECK_FAILED')
       proof=result.tapSha256
      }
     }
     const detail={candidate,proof}
     return outcome(task,true,[],detail,[report(task,true,[],detail)])
    }
    if(task==='OP'&&(!before||!accepted(entry,before)||!sim?.intact()))return reject('NOT_ACCEPTED')
    const result=await base.run(node)
    const build=narrowBuild(sim?.buildArtifacts()??null)
    if(build)result.detail.candidate=identity(build)
    return result
   },
   describe:()=>base.describe(),
   project:()=>base.project(),
  }
 }

 // ---- the providers the main session binds -----------------------------------------------------
 function workflows(c:{actor:string,projectId:string,versionId:string,phase:string}){
  const args=phaseArgs(c)
  if(!args)return null
  const entry=entryOf(c.projectId,c.versionId)
  const plan=proposePhase(...args)
  const rules=rulesFor(c.phase)
  const facts=():PlanFacts=>({actor:c.actor,projectId:c.projectId,versionId:c.versionId,
   phase:c.phase as Phase,head:entry.baseline,repo:entry.repo,repoId:entry.repoId,rights:RIGHTS,
   policyRevision:1,upstream:args[2].map(a=>a.ref.digest),unresolved:[],active:[],later:[],
   qualified:false,mutationApproved:null})
  const sources=():Sources=>({documents:[],blueprints:[],proposals:plan.actions})
  const planner:[PlannerFacts,PlannerSources,PlannerPort]=[facts,sources,publicationPort]
  return {
   phase:()=>args,
   rules:()=>rules,
   planner,
   simulate:{adapter:entry.dag},
  }
 }
 function designOf(entry:Entry){
  const sim=projectOf(entry)
  const spec=sim?.specArtifacts() as SpecArtifacts|null
  const review=sim?.reviewArtifacts()
  const path='01-spec/spec.md'
  const content=spec?readBytes(spec.files.spec):null
  const hash=content?sha256(content):''
  const doc=content?[{path,hash,approved:true,
   review:entry.design.reviewed&&!!review&&review.reasons.length===0?hash:null,
   content:content.toString('utf8'),sources:[acceptanceRef().digest],tasks:['PRD'],
   counterexamples:[] as string[]}]:[]
  return {scope:entry.repo+'/'+safe(entry.versionId),revision:String(entry.design.revision),
   selected:content?[path]:[],list:doc,frozen:entry.design.frozen}
 }
 async function specifications(scope:{actor:string,projectId:string,versionId:string,phase:string}){
  const entry=entryOf(scope.projectId,scope.versionId)
  return {scope,value:designOf(entry)}
 }
 async function decideSpec(scope:{actor:string,projectId:string,versionId:string,phase:string},
   command:{action:string,revision:string,pins:{path:string,hash:string}[]},_fence:unknown){
  const entry=entryOf(scope.projectId,scope.versionId)
  const served=designOf(entry)
  if(command.revision!==served.revision)return {scope,value:false}
  const sim=projectOf(entry)
  const review=sim?.reviewArtifacts()
  const d=entry.design
  if(command.action==='review'){
   if(!review||review.reasons.length!==0)return {scope,value:false} // only the real review counts
   d.reviewed=true
  }else if(command.action==='freeze'){
   if(!d.reviewed||d.frozen)return {scope,value:false}
   d.frozen=true
  }else if(command.action==='publish'){
   if(!d.frozen||d.published)return {scope,value:false}
   d.published=true
  }else if(command.action==='bind'){
   if(!d.frozen||d.bound)return {scope,value:false}
   d.bound=true
  }else return {scope,value:false}
  d.revision+=1
  return {scope,value:true}
 }
 type EvidenceRow={caseId:string,task:string,expected:string,actual:string,state:string,
   report:string,candidate:string,qa:string}
 function evidenceRows(entry:Entry):{attempt:number,row:EvidenceRow}[]{
  const sim=projectOf(entry)
  const rows:{attempt:number,row:EvidenceRow}[]=[]
  if(!sim)return rows
  for(let attempt=1;attempt<=(sim.state().attempts??0);attempt++){
   const bytes=readBytes(join(entry.runDir,'03-test','attempt-'+String(attempt)+'.json'))
   if(!bytes)continue
   let j:Record<string,unknown>
   try{j=JSON.parse(bytes.toString('utf8')) as Record<string,unknown>}catch{continue}
   const build=sim.buildAt(attempt)
   const passed=!!build&&j.attempt===attempt&&j.candidate===build.digest&&j.commit===build.commit&&
    j.tree===build.tree&&testOk(entry,j as TestArtifacts)
   rows.push({
    attempt,
    row:{
     caseId:'SIM-acceptance-'+String(attempt),task:'Q1',
     expected:'node --test 退出码 0,9 项固定验收全部执行且未被改动',
     actual:'exitCode='+String(j.exitCode)+' pass='+String(j.passCount)+' fail='+String(j.failCount)+
      ' fixedIntact='+String(j.fixedIntact),
     state:passed?'passed':'failed',
     report:String(j.tapSha256??''),
     candidate:build===null?'':build.digest,
     qa:build&&accepted(entry,build)?'accepted':entry.qa.get(String(attempt))??'pending',
    },
   })
  }
  return rows
 }
 async function evidence(scope:{actor:string,projectId:string,versionId:string,phase:string}){
  const entry=entryOf(scope.projectId,scope.versionId)
  return {scope,value:evidenceRows(entry).map(r=>r.row)}
 }
 async function decideEvidence(scope:{actor:string,projectId:string,versionId:string,phase:string},
   command:{row:Record<string,string>,action:string,reason:string},_fence:unknown){
  const entry=entryOf(scope.projectId,scope.versionId)
  const rows=evidenceRows(entry)
  const match=rows.find(r=>digest(r.row)===digest(command.row))
  if(match===undefined)return {scope,value:false}
  if(command.action==='return'){entry.qa.set(String(match.attempt),'returned');return {scope,value:true}}
  if(command.action==='requestAcceptance'){
   if(match.row.state!=='passed')return {scope,value:false} // a failed run is never acceptance-requested
   entry.qa.set(String(match.attempt),'acceptance-requested')
   return {scope,value:true}
  }
  return {scope,value:false}
 }
 async function runtime(scope:{actor:string,projectId:string,versionId:string,phase:string}){
  const entry=entryMaybe(scope.projectId,scope.versionId)??entryOf(scope.projectId,scope.versionId)
  const sim=projectOf(entry)
  const st=sim?.state()
  const build=sim?narrowBuild(sim.buildArtifacts()):null
  const test=sim?.testArtifacts() as TestArtifacts|null
  const dep=sim?.deployArtifacts() as DeployArtifacts|null
  const staged=staging(entry)
  const server=st?.server
  const healthz=server!==null&&server?.running===true&&typeof server.port==='number'
   ?await probeHealth(server.port,undefined,1000):{ok:false as boolean}
  const target=store.select<{result:string|null}>(
   'SELECT result FROM switches WHERE json_extract(command,\'$.target\')=? ORDER BY rowid DESC LIMIT 5',
   [entry.target],5)
  const effects=target.map(r=>r.result===null?'pending':'observed')
  const historyRows=(sim===null?[]:sim.events().slice(-20).map(e=>({source:'simulation',
   decision:e.op+(e.ok?':ok':':failed:'+(e.reasons[0]??'')),actor:'simulation',
   time:new Date(e.at).toISOString()})))
  const live=server?.running===true&&typeof server.port==='number'
   ?(server.pin??'')+'@'+String(server.port):'phase:'+(st===undefined?'SPEC':st.phase)
  return {scope,value:{
   runtime:{live,checks:[{id:'healthz',healthy:healthz.ok===true}]},
   history:historyRows,
   release:{
    candidate:dep===null?null:dep.pin,
    tree:build===null?'':build.tree,artifact:dep===null?'':dep.manifestSha256,
    report:staged!==null&&staged.testOk&&test!==null?test.tapSha256:'',
    target:entry.target,baseline:build===null?'':build.digest,
    eligible:staged!==null&&staged.testOk&&staged.compatible&&st!==undefined&&st.phase==='DONE',
    independent:!!build&&accepted(entry,build),
    staged:staged!==null&&staged.compatible,
    conflict:effects.includes('pending'),
    unknown:test===null||dep===null||staged===null||!staged.compatible,
    permit:null,effects,
   },
  }}
 }
 function deployment(actor:string,scope:SimScope){
  const entry=entryMaybe(scope.projectId,scope.versionId)
  if(entry===undefined||entry===null)return null
  return deploymentBinding(entry)
 }
 async function authorize(actor:string,scope:SimActorScope):Promise<OpsResult&{expires?:number}>{
  const entry=entryOf(scope.projectId,scope.versionId)
  const binding=deploymentBinding(entry)
  if(!binding)return {ok:false,state:'REFUSED',reasons:['NO_DEPLOYMENT_EVIDENCE']}
  const staged=staging(entry)
  if(staged===null)return {ok:false,state:'REFUSED',reasons:['NO_STAGING_FACTS']}
  const refused=authorizeChecks(entry,staged)
  if(refused!==null)return {ok:false,state:'REFUSED',reasons:refused,pin:binding.pin}
  const expires=now()+approvalTtlMs
  entry.approval={pin:binding.pin,owner:actor,expires}
  return {ok:true,state:'AUTHORIZED',reasons:[],pin:binding.pin,expires}
 }
 const stop=async(scope?:SimScope)=>{
  const targets=scope
   ?[entryMaybe(scope.projectId,scope.versionId)??entryOf(scope.projectId,scope.versionId)]
   :[...runs.values()]
  const stopped:string[]=[],reasons:string[]=[]
  for(const entry of targets){
   const sim=projectOf(entry)
   if(!sim)continue
   if(sim.state().server?.running===true){
    const result=await sim.serveStop()
    if(result.ok)stopped.push(entry.target)
    else reasons.push(...result.reasons.map(r=>entry.target+':'+r))
   }
  }
  return {ok:reasons.length===0,stopped,reasons}
 }
 const resume=async(scope:SimActorScope):Promise<OpsResult&{host?:string,port?:number}>=>{
  const entry=entryOf(scope.projectId,scope.versionId)
  const sim=projectOf(entry)
  if(!sim)return {ok:false,state:'REFUSED',reasons:['PROJECT_UNAVAILABLE']}
  const dep=sim.deployArtifacts()
  if(!dep)return {ok:false,state:'REFUSED',reasons:['NOT_DEPLOYED']}
  if(sim.state().server?.running===true)
   return {ok:false,state:'REFUSED',reasons:['ALREADY_RUNNING'],pin:dep.pin}
  const started=await sim.serveStart({host:serve.host,port:serve.port})
  if(!started.ok)return {ok:false,state:'REFUSED',reasons:started.reasons,pin:dep.pin}
  const wait=await sim.waitUntilHealthy({timeoutMs:healthTimeoutMs})
  const served=wait.ok?await sim.verifyServed():{ok:false as boolean,reasons:wait.reasons}
  return {ok:wait.ok===true&&served.ok===true,state:wait.ok&&served.ok?'SERVING':'DEGRADED',
   reasons:wait.ok?(served.ok?[]:served.reasons):wait.reasons,pin:dep.pin,
   ...(started.host!==undefined?{host:started.host}:{}),
   ...(started.port!==undefined?{port:started.port}:{})}
 }
 const describe=(scope?:SimScope)=>{
  const entries=scope
   ?[entryMaybe(scope.projectId,scope.versionId)??entryOf(scope.projectId,scope.versionId)]
   :[...runs.values()]
  return entries.map(entry=>({...entry.adapter.describe(),projectId:entry.projectId,
   versionId:entry.versionId,modelCalls:entry.modelCalls,
   approval:entry.approval!==null&&entry.approval.expires>now()?entry.approval.owner:null}))
 }
 // Read-only recovery preview for the generic runtime inspector. No server is started and no ledger
 // is written until the browser submits the same operation pin and a non-empty reason.
 const inspect=(scope:SimActorScope&{phase:string},operation:'recover'|'rollback')=>{
  const entry=entryOf(scope.projectId,scope.versionId)
  const binding=deploymentBinding(entry),dep=projectOf(entry)?.deployArtifacts()
  if(!binding||!dep)throw Error('NO_DEPLOYMENT_EVIDENCE')
  const effects=operation==='recover'
   ?['Resume pinned deployment '+dep.pin+' on '+serve.host+':'+String(serve.port),
    'Read /healthz and verify '+String(dep.files.length)+' served files against the manifest']
   :['Use the operations runtime rollback gate from '+dep.pin,
    'Rollback target: '+(dep.previous?.pin??'verified workspace baseline')]
  return {scope,value:{effects,digest:binding.pin}}
 }
 return {
  kind:'simulation-composition' as const,
  workflows,specifications,decideSpec,evidence,decideEvidence,runtime,deployment,authorize,inspect,
  switchOn:(actor:string,scope:SimActorScope)=>switchOnce(actor,entryOf(scope.projectId,scope.versionId)),
  observeHealth:(scope:SimActorScope)=>healthOnce(entryOf(scope.projectId,scope.versionId)),
  stop,resume,describe,
  adapter:(scope:SimScope)=>entryOf(scope.projectId,scope.versionId).dag,
  baseAdapter:(scope:SimScope)=>entryOf(scope.projectId,scope.versionId).adapter,
 }
}
export type SimulationComposition=ReturnType<typeof createSimulationComposition>
