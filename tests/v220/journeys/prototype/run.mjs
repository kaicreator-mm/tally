#!/usr/bin/env node
// Installed-app JX acceptance runner. Each journey uses a disposable startInstalled instance with
// deterministic trusted test providers; all data is created through the public UI/API. The browser is
// the provided Playwright venv driving system Chrome. Evidence is written as JSON and logs per JX.
import {spawn} from 'node:child_process'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {isolatedEnv} from '../../support/isolated-env.mjs'
import {createProviders,createProviderState} from './providers.mjs'

const here=dirname(fileURLToPath(import.meta.url))
const worktree=resolve(here,'../../../..')
const DEFAULT_EVIDENCE=resolve(worktree,'../../_tmp/tally-jx/evidence/jx-results.json')
const DEFAULT_LOGS=resolve(worktree,'../../_tmp/tally-jx/logs')

function parseArgs(argv){
 const flags={},positional=[]
 for(let i=0;i<argv.length;i++){
  const a=argv[i]
  if(['--out','--pin','--evidence','--logs','--only'].includes(a)){flags[a.slice(2)]=argv[++i]}
  else if(a.startsWith('--'))throw Error('unknown flag '+a)
  else positional.push(a)
 }
 const out=flags.out??positional[0],pin=flags.pin??positional[1]
 if(!out||!pin)throw Error('usage: node tests/v220/journeys/prototype/run.mjs <OUT> <PIN> [--evidence <json>] [--logs <dir>] [--only JX01,JX07]')
 return {out:realpathSync.native(resolve(out)),pin,evidence:resolve(flags.evidence??process.env.JX_EVIDENCE??DEFAULT_EVIDENCE),
  logs:resolve(flags.logs??process.env.JX_LOGS??DEFAULT_LOGS),
  only:flags.only?flags.only.split(',').map(x=>x.trim()).filter(Boolean):null}
}

function pythonPath(){
 const wanted=process.env.PYTHON??(process.platform==='win32'?'python':'python3')
 return wanted.includes('/')||wanted.includes('\\')?(existsSync(wanted)?wanted:process.platform==='win32'?'python':'python3'):wanted
}
function chromePath(){
 const candidates=[process.env.CHROMIUM_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome'].filter(Boolean)
 for(const candidate of candidates)if(existsSync(candidate))return candidate
 throw Error('CHROMIUM_PATH not found; set it to a local Chromium executable')
}
async function freePort(){
 const server=createServer().listen(0,'127.0.0.1')
 await once(server,'listening')
 const port=String(server.address().port)
 await new Promise(r=>server.close(r))
 return port
}
const aggregate=substeps=>substeps.some(s=>s.status==='FAIL')?'FAIL'
 :substeps.some(s=>s.status==='ENV_BLOCKED')?'ENV_BLOCKED'
 :substeps.some(s=>s.status==='NOT_RUN')?'NOT_RUN'
 :substeps.length&&substeps.every(s=>s.status==='PASS')?'PASS':'NOT_RUN'
function countsOf(substeps){
 const out={PASS:0,FAIL:0,NOT_RUN:0,ENV_BLOCKED:0}
 for(const s of substeps)if(Object.hasOwn(out,s.status))out[s.status]++
 return out
}
function providerReadback(state){
 return {
  trustedTestFixture:true,productionQualified:false,generation:state.generation,
  settingsCalls:state.settingsCalls,specCalls:state.specCalls,evidenceCalls:state.evidenceCalls,
  runtimeCalls:state.runtimeCalls,inspectCalls:state.inspectCalls,patchCalls:state.patchCalls,
  modelErrors:state.modelErrors,unexpectedWrites:state.unexpectedWrites,
 }
}
function logText(lines){return lines.join('\n')+'\n'}
function writeLog(logsDir,id,content){
 mkdirSync(logsDir,{recursive:true})
 const path=join(logsDir,'jx-'+id+'.log')
 writeFileSync(path,content,'utf8')
 return path
}

function placeholderJourney(id,title,prototypeIds,substeps,blocker){
 const start=new Date().toISOString()
 return {id,title,status:aggregate(substeps),startedAt:start,durationMs:0,substeps,counts:countsOf(substeps),
  prototypeIds,mapping:null,blockers:[blocker],providers:null,log:null,notRun:true}
}

function mergeSubsteps(result){
 if(!result)return [{id:'runner.python_result',status:'FAIL',detail:'no result file written by browser journey'}]
 const list=Array.isArray(result.substeps)?[...result.substeps]:[]
 if(result.errors?.length&&!list.some(s=>s.status==='FAIL'))
  list.push({id:'runner.python_error',status:'FAIL',detail:String(result.errors[0].error??result.errors[0]).slice(0,800)})
 return list
}

async function runJourney(spec,{lib,out,pin,python,chrome,instanceRoot,logsDir}){
 const started=new Date().toISOString(),t0=Date.now()
 const dir=realpathSync.native(mkdtempSync(join(instanceRoot,spec.id.toLowerCase()+'-')))
 const coordFile=join(dir,'coord.json'),resultFile1=join(dir,'result-phase1.json'),stateFile=join(dir,'state.json')
 writeFileSync(coordFile,'{}','utf8')
 const state=createProviderState(coordFile)
 const {provide}=createProviders({state,lib})
 const port=await freePort()
 let app,logLines=[],substeps=[],providerSnapshots=[],pyData={}
 logLines.push(`# ${spec.id} ${spec.title}`)
 logLines.push(`started=${started} out=${out} pin=${pin} port=${port}`)
 const pyBase=(journey,extra={})=>({
  ...isolatedEnv(dir),
  CHROMIUM_PATH:chrome,PYTHON:python,JX_ORIGIN:app.origin,JX_JOURNEY:journey,
  JX_COORD_FILE:coordFile,JX_RESULT_FILE:resultFile1,JX_STATE_FILE:stateFile,
  JX_PASSWORD:'jx-owner-pass-2026',JX_NEW_PASSWORD:'jx-owner-pass-2026-new',
  ...extra,
 })
 const runPy=async(journey,resultFile,extra={})=>{
  const env=pyBase(journey,{JX_RESULT_FILE:resultFile,...extra})
  // Must stay asynchronous: the installed host HTTP server shares this Node event loop.
  const proc=await new Promise(resolve=>{
   const child=spawn(python,[join(here,'browser-journeys.py')],{env,cwd:dir,windowsHide:true})
   let stdout='',stderr='',timedOut=false
   const timer=setTimeout(()=>{timedOut=true;try{child.kill()}catch{}},240000)
   child.stdout.on('data',chunk=>{stdout+=chunk})
   child.stderr.on('data',chunk=>{stderr+=chunk})
   child.on('error',error=>{clearTimeout(timer);resolve({status:null,signal:null,stdout,stderr,error})})
   child.on('close',(status,signal)=>{clearTimeout(timer);resolve({status,signal,stdout,stderr,timedOut})})
  })
  logLines.push(`## browser ${journey} exit=${proc.status} signal=${proc.signal??''}${proc.timedOut?' TIMEOUT':''}`)
  if(proc.stdout)logLines.push(proc.stdout.trimEnd())
  if(proc.stderr)logLines.push('[stderr]\n'+proc.stderr.trimEnd())
  let parsed=null
  try{parsed=JSON.parse(readFileSync(resultFile,'utf8'))}catch{}
  if(!parsed&&proc.error)logLines.push('[spawn error] '+String(proc.error))
  return {proc,parsed}
 }
 try{
  app=await startInstalled({mode:'init',location:join(dir,'data'),port,pin},provide)
  logLines.push(`instance origin=${app.origin} generation=${app.generation} pin=${app.pin}`)
  if(spec.id==='JX08'){
   const phase1=await runPy('JX08_phase1',resultFile1)
   substeps.push(...mergeSubsteps(phase1.parsed))
   if(phase1.parsed?.data)Object.assign(pyData,phase1.parsed.data)
   providerSnapshots.push(providerReadback(state))
   // Cold restart: stop the owner, reopen the same data directory and pin.
   await app.stop();app=null
   const reopenPort=port
   app=await startInstalled({mode:'open',location:join(dir,'data'),port:reopenPort,pin},provide)
   logLines.push(`reopened origin=${app.origin} generation=${app.generation} pin=${app.pin}`)
   substeps.push({id:'JX08.cold_restart_open',status:'PASS',
    detail:'startInstalled open reopened the same data directory and pin after stop',
    data:{generation:app.generation,origin:app.origin}})
   const resultFile2=join(dir,'result-phase2.json')
   const phase2=await runPy('JX08_phase2',resultFile2)
   substeps.push(...mergeSubsteps(phase2.parsed))
   if(phase2.parsed?.data)Object.assign(pyData,phase2.parsed.data)
   providerSnapshots.push(providerReadback(state))
  }else{
   const r=await runPy(spec.id,resultFile1)
   substeps.push(...mergeSubsteps(r.parsed))
   if(r.parsed?.data)Object.assign(pyData,r.parsed.data)
  }
 }catch(error){
  substeps.push({id:'runner.setup',status:'FAIL',detail:String(error?.stack??error).slice(0,1200)})
  logLines.push('[runner error]\n'+String(error?.stack??error))
 }finally{
  try{if(app)await app.stop()}catch(e){logLines.push('[stop error] '+String(e))}
 }
 const status=aggregate(substeps)
 logLines.push('## providerReadback '+JSON.stringify(providerReadback(state)).slice(0,4000))
 const logPath=writeLog(logsDir,spec.id,logText(logLines))
 const entry={
  id:spec.id,title:spec.title,status,startedAt:started,durationMs:Date.now()-t0,
  substeps,counts:countsOf(substeps),prototypeIds:spec.prototypeIds,
  mapping:pyData.mapping??substeps.find(s=>s.id.endsWith('projects_and_versions')||s.id.endsWith('create_scope'))?.data?.map??null,
  observations:pyData,
  blockers:substeps.filter(s=>s.status==='FAIL'||s.status==='ENV_BLOCKED'||s.status==='NOT_RUN').map(s=>({id:s.id,status:s.status,detail:s.detail})),
  providers:{trustedTestFixture:true,productionQualified:false,snapshots:providerSnapshots.length?providerSnapshots:[providerReadback(state)]},
  log:logPath,
 }
 try{rmSync(dir,{recursive:true,force:true,maxRetries:60,retryDelay:50})}catch(e){entry.cleanupWarning=String(e)}
 return entry
}

const args=parseArgs(process.argv.slice(2))
if(!existsSync(join(args.out,'integrity.json')))throw Error('OUT has no integrity.json: '+args.out)
const outUrl=pathToFileURL(join(args.out,'packages/tally-engineering-business/src/phase-plans/index.ts')).href
const {proposePhase}=await import(outUrl)
const {applyPatch,graphDigest}=await import(pathToFileURL(join(args.out,'packages/tally-engineering-business/src/impact/index.ts')).href)
const {digest}=await import(pathToFileURL(join(args.out,'packages/tally-engineering-business/src/tasks/index.ts')).href)
const {startInstalled}=await import(pathToFileURL(join(args.out,'scripts/v220/package/start.mjs')).href)
const {ready,KEEP}=await import(pathToFileURL(join(here,'../../nodes/B02/fixtures.mjs')).href)
const criteria=await ready()
const lib={proposePhase,applyPatch,graphDigest,digest,criteria,KEEP}

const python=pythonPath(),chrome=chromePath()
mkdirSync(args.evidence.split(/[\\/]/).slice(0,-1).join('/'),{recursive:true})
mkdirSync(args.logs,{recursive:true})
const instanceRoot=realpathSync.native(mkdtempSync(join(tmpdir(),'tally-jx-')))
const specs=[
 {id:'JX01',title:'First-run project/version/acceptance, requirements chat+DAG, duplicate version, blueprint path and version record',
  prototypeIds:['login','projects','new-version','ATL-101..104 forms','chat','spec','version-record'],run:true},
 {id:'JX02',title:'Atlas v2.4.1 workbench filter, Q3 evidence/log/commit, incremental sessions and approval gate',prototypeIds:['ATL-101','Q3','D2','QA'],run:true},
 {id:'JX03',title:'Atlas v2.4.2 edit/reopen session, split/delete/cycle guards, parallel scheduling and three proposals',prototypeIds:['ATL-102','D2','D3','D1','IT'],run:true},
 {id:'JX04',title:'Atlas v2.4.3 SEC-204 return to D2, evidence propagation, preservation and re-verification',prototypeIds:['ATL-103','SEC-204','Q3','D2'],run:true},
 {id:'JX05',title:'Atlas v2.4.4 QA rejection/acceptance, operations unlock, release gates, isolate/recover/rollback',prototypeIds:['ATL-104','QA','O3','OP','O5'],run:true},
 {id:'JX06',title:'Post-release old Q3 revision, new execution/downstream recheck, immutable release, deleted-task history',prototypeIds:['ATL-101..104','Q3','releases'],run:true},
 {id:'JX07',title:'Relay serial list, 19-node Procurement DAG, independent SDK same-version/same-task isolation',prototypeIds:['RLY','RLY-101','PO','PO-101'],run:true},
 {id:'JX08',title:'401/revocation, double-click/idempotency, offline draft/reopen, settings replay and cold restart',prototypeIds:['login','401','settings','chat','restart'],run:true},
]
const placeholders={
 JX02:[
  ['JX02.workbench_linked_filter','workbench filter to Atlas testing four tasks: requires seeded Atlas plan/tasks through public UI/API; not yet scripted'],
  ['JX02.q3_first_failure_and_rerun','Q3 first failure and later 6/6 pass: attempts/logs are not writable through any public installed API (no POST attempts route); evidence provider rows can only show fixture evidence, not real attempts'],
  ['JX02.ts04_log_json_artifact_d2_commits','TS-04 log, JSON artifact and D2 multi-commit detail require attempts/resources records; no public installed API creates them'],
  ['JX02.two_incremental_rounds_same_session','two incremental chat completions and summary scope (partially reachable; not yet in initial runner)'],
  ['JX02.approval_single_target_no_auto_qa','approved target execution vs unapproved blocking: TASK completion in installed mode is NOTES_ONLY and no dispatch/executor API is exposed'],
 ],
 JX03:[
  ['JX03.manual_and_chat_edit_same_session','Editor workspace provider + chat task session: not yet scripted in initial runner'],
  ['JX03.split_delete_cycle_graph_unchanged','split requires guard specs not supplied by HTTP patches route; cycle rejection is reachable but not yet scripted'],
  ['JX03.parallel_auto_scheduling_integration','execution scheduling/integration requires dispatch/executor providers not exposed by public installed API'],
  ['JX03.three_proposals_last_only_approval_reset','three proposal rounds and approval reset not yet scripted in initial runner'],
 ],
 JX04:[
  ['JX04.sec204_return_to_d2','QA evidence return with SEC-204 reason not yet scripted; evidence/decideEvidence providers exist for a fixture'],
  ['JX04.preserve_graphs_tasks_sessions','graph/task/session preservation after return not yet scripted'],
  ['JX04.recheck_reintegrate_retest_new_qa','recheck/integration/retest requires execution attempts not writable through public installed API'],
 ],
 JX05:[
  ['JX05.qa_reject_supplement_retest_acceptance','QA evidence actions partially available via decideEvidence provider; not yet scripted'],
  ['JX05.release_gate_stale_or_incomplete','runtime release gate rendering/rejections reachable via runtime provider; not yet scripted'],
  ['JX05.isolated_ops_o3_op_o5_health_fail_recover_rollback','operations switch/recover/rollback require deployment provider and isolated target; not yet scripted'],
  ['JX05.followup_requirement','no public UI/API creates a follow-up requirement'],
 ],
 JX06:[
  ['JX06.old_q3_revision_new_execution_downstream','requires dispatch/executor attempts not writable through public installed API'],
  ['JX06.release_snapshot_active_artifact_unchanged','runtime release provider readback reachable; old release immutability across new task execution not yet scripted'],
  ['JX06.deleted_task_history_summary_only','deleted-task history/summary semantics not yet scripted'],
 ],
}
const journeys=[]
for(const spec of specs){
 if(args.only&&!args.only.includes(spec.id))continue
 if(!spec.run){
  const substeps=placeholders[spec.id].map(([id,reason])=>({id,status:'NOT_RUN',detail:reason}))
  const entry=placeholderJourney(spec.id,spec.title,spec.prototypeIds,substeps,
   'initial runner delivered JX01/JX07/JX08 first; JX02-JX06 remain explicit NOT_RUN rows pending public-API-safe fixtures')
  const logPath=writeLog(args.logs,spec.id,logText([`# ${spec.id} ${spec.title}`,
   'status=NOT_RUN (not implemented in this initial runner delivery)',
   ...substeps.map(s=>`[NOT_RUN] ${s.id}: ${s.detail}`)]))
  entry.log=logPath
  journeys.push(entry)
  process.stderr.write(`${spec.id}: NOT_RUN (placeholder)\n`)
  continue
 }
 process.stderr.write(`${spec.id}: running...\n`)
 const entry=await runJourney(spec,{lib,out:args.out,pin:args.pin,python,chrome,instanceRoot,logsDir:args.logs})
 journeys.push(entry)
 process.stderr.write(`${spec.id}: ${entry.status} (${entry.counts.PASS} pass, ${entry.counts.FAIL} fail, ${entry.counts.ENV_BLOCKED} blocked, ${entry.counts.NOT_RUN} not run)\n`)
}
try{rmSync(instanceRoot,{recursive:true,force:true,maxRetries:60,retryDelay:50})}catch{}
const allSub=journeys.flatMap(j=>j.substeps)
const evidence={
 schemaVersion:1,
 generatedAt:new Date().toISOString(),
 kind:'installed-jx-acceptance',
 out:args.out,pin:args.pin,platform:process.platform,arch:process.arch,node:process.version,
 browser:{driver:'python playwright',venvPython:python,chromiumPath:chrome,mode:'system Chrome'},
 qualification:{
  scope:'installed-app deterministic acceptance journeys using disposable startInstalled instances',
  providers:'trusted in-process test providers (phase planner/proposePatch/profiles/spec/evidence/runtime)',
  productionQualified:false,
  realExternalServices:false,
  databaseMutation:'none; state is created through public HTTP/UI only',
  existingInstancesTouched:'none; ports 4173/4174 not used',
 },
 runnableCommand:`node tests/v220/journeys/prototype/run.mjs "${args.out}" "${args.pin}" --evidence "${args.evidence}" --logs "${args.logs}"`,
 summary:{journeys:journeys.length,statuses:Object.fromEntries(['PASS','FAIL','ENV_BLOCKED','NOT_RUN'].map(s=>[s,journeys.filter(j=>j.status===s).length])),
  substeps:countsOf(allSub)},
 journeys,
}
writeFileSync(args.evidence,JSON.stringify(evidence,null,2)+'\n','utf8')
console.log(JSON.stringify({evidence:args.evidence,logs:args.logs,pin:args.pin,summary:evidence.summary,
 journeys:journeys.map(j=>({id:j.id,status:j.status,counts:j.counts,log:j.log}))}))
