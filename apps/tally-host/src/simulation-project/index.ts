// Independent simulation project module (order-CSV-export static web mini project, five stages).
// What the main session (i724) wires in:
//   1. ModelPort adapter — implement {complete(req)} on top of direct-llm and pass it here. This
//      module never reads env, keys, or the network; the adapter is the only channel to the model.
//   2. runDir — any host-chosen directory (temp or task workspace); all evidence files, the git
//      workspace attempts, the deployment pins, state.json and events.jsonl land there.
//   3. Evidence/specification/runtime/deployment mapping — every phase call appends a PhaseEvent
//      (append-only, with digests and reasons) and leaves artifact files under runDir/<nn>-<phase>/.
//      Map events + artifact records into the existing stores; nothing returns a fake success: ok is
//      computed by host checks or a real process exit code only, and every failure carries reasons.
//   4. Cold reopen — openSimulationProject({runDir,...}) restores phase/spec/review/attempts/lastTest/
//      testedAttempt/deployment from disk with integrity checks (spec digests, git commits, manifest
//      sha256 via markActive, tap log digest). The static server is never auto-restarted; the caller
//      calls serveStart() again and then waitUntilHealthy()/verifyServed().
// No routes, no start.mjs, no Web changes are needed by this module; the planner/dispatch adapter is
// deliberately left to the main session.
import {RepairContextElement} from '../../../../packages/tally-engineering-business/v220.ts'
import {mkdirSync,writeFileSync,readFileSync,mkdtempSync,renameSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {get} from 'node:http'
import {sha256,stableStringify,parseSpecEnvelope,parseImplEnvelope,SPEC_SECTIONS} from './envelopes.ts'
import {specPrompt,implementationPrompt,SIM_KIND} from './prompts.ts'
import {validateProjectFiles} from './files.ts'
import {writeAttemptWorkspace,gitCommitWorkspace,gitAvailable,verifyCommit} from './workspace.ts'
import {runAcceptance,fixedAcceptancePath,PROJECT_TEST_FILE,FIXED_TEST_NAMES} from './acceptance.ts'
import {createDeploymentStore,startStaticServer,waitHealthy,probeHealth,serveOnlyFiles} from './serve.ts'
import type {RunningServer} from './serve.ts'
import type {
  ModelPort,SimPhase,PhaseStatus,PhaseEvent,
  SpecArtifacts,ReviewArtifacts,ReviewCheck,AcceptanceItem,
  BuildArtifacts,TestArtifacts,DeployArtifacts,ServerState,Manifest,
} from './types.ts'

export * from './types.ts'
export {SIM_KIND,SPEC_SECTIONS,FIXED_TEST_NAMES,PROJECT_TEST_FILE,fixedAcceptancePath}
export {sha256,stableStringify,parseSpecEnvelope,parseImplEnvelope,validateProjectFiles,specPrompt,implementationPrompt}
export {gitAvailable,runAcceptance,createDeploymentStore,startStaticServer,waitHealthy,probeHealth,serveOnlyFiles}

export type CreateOptions={
  model:ModelPort
  runDir?:string
  now?:()=>number
  testTimeoutMs?:number
}
export type OpenOptions=CreateOptions&{runDir:string}
export type PhaseOutcome<T>=
  |{ok:true,phase:SimPhase,artifacts:T,reasons:[]}
  |{ok:false,phase:SimPhase,artifacts:T|null,reasons:string[]}
export type StartOutcome={ok:boolean,reasons:string[],host?:string,port?:number,pin?:string}
export type HealthOutcome={ok:boolean,reasons:string[],pin:string|null,latencyMs:number|null}
export type SimulationProject=ReturnType<typeof buildController>
type PhaseMeta={status:PhaseStatus,attempts:number}
type Attempt={number:number,workspace:string,commit:string,tree:string,digest:string,files:BuildArtifacts['files']}
// A test and the deployment must both consume the content recorded by the build.
function verifiedFiles(current:Attempt){
 if(sha256(stableStringify(current.files))!==current.digest||!verifyCommit(current.workspace,current.commit).ok)
  throw Error('BUILD_IDENTITY_DRIFT')
 return Object.fromEntries(current.files.map(f=>{
  const bytes=readFileSync(join(current.workspace,f.path))
  if(sha256(bytes)!==f.sha256||bytes.length!==f.bytes)throw Error('BUILD_CONTENT_DRIFT')
  return [f.path,bytes.toString('utf8')]
 }))
}
type Snapshot={
  kind:string,savedAt:number,phase:SimPhase,
  phases:Record<'SPEC'|'REVIEW'|'BUILD'|'TEST'|'DEPLOY',PhaseMeta>,
  testedAttempt:number|null,attempts:Attempt[],
  spec:SpecArtifacts|null,review:ReviewArtifacts|null,
  lastTest:TestArtifacts|null,deployment:DeployArtifacts|null,
}

// Create a fresh rehearsal. runDir defaults to a private temp directory.
export function createSimulationProject(options:CreateOptions):SimulationProject{
 const runDir=resolve(options.runDir??mkdtempSync(join(tmpdir(),'sim-orders-csv-')))
 for(const sub of ['01-spec','02-build','03-test','04-deploy','attempts'])mkdirSync(join(runDir,sub),{recursive:true})
 return buildController(options,runDir)
}
// Cold reopen from a runDir written earlier. Every restored fact is re-verified against the bytes on
// disk; anything that fails its digest/commit/manifest check refuses to restore. The server is left
// stopped by design: the caller starts it again and re-checks health.
export function openSimulationProject(options:OpenOptions):
  {ok:true,value:SimulationProject}|{ok:false,reasons:string[]}{
 const runDir=resolve(options.runDir)
 const reasons:string[]=[]
 if(!existsSync(join(runDir,'state.json')))return {ok:false,reasons:['NO_SNAPSHOT']}
 let snapshot:Snapshot
 try{snapshot=JSON.parse(readFileSync(join(runDir,'state.json'),'utf8')) as Snapshot}
 catch(err){return {ok:false,reasons:['SNAPSHOT_UNREADABLE:'+(err instanceof Error?err.message:'json')]}}
 if(snapshot.kind!==SIM_KIND)return {ok:false,reasons:['SNAPSHOT_KIND_MISMATCH']}
 if(!gitAvailable())return {ok:false,reasons:['GIT_UNAVAILABLE']}
 // SPEC integrity: the persisted markdown/acceptance must still match the recorded digests.
 if(snapshot.spec){
  try{
   const response=JSON.parse(readFileSync(join(runDir,'01-spec','response.json'),'utf8')) as
     {id:string,model:string,rawSha256:string,specSha256:string,acceptanceSha256:string}
   if(sha256(readFileSync(join(runDir,'01-spec','spec.md')))!==response.specSha256)reasons.push('SPEC_DIGEST_DRIFT')
   if(sha256(readFileSync(join(runDir,'01-spec','acceptance.json'),'utf8').replace(/\n$/,''))!==response.acceptanceSha256)
    reasons.push('ACCEPTANCE_DIGEST_DRIFT')
   snapshot.spec.responseId=response.id
   snapshot.spec.model=response.model
   snapshot.spec.files={spec:join(runDir,'01-spec','spec.md'),acceptance:join(runDir,'01-spec','acceptance.json'),
    response:join(runDir,'01-spec','response.json')}
  }catch(err){reasons.push('SPEC_ARTIFACTS_UNREADABLE:'+(err instanceof Error?err.message:'io'))}
 }
 // Attempts integrity: the committed attempt must still be the commit we recorded.
 for(const attempt of snapshot.attempts??[]){
  const verified=verifyCommit(attempt.workspace,attempt.commit)
  if(!verified.ok)reasons.push('ATTEMPT_COMMIT_DRIFT:'+String(attempt.number))
 }
 // TEST integrity: the TAP evidence on disk must match the recorded digest.
 if(snapshot.lastTest){
  try{
   const logPath=join(runDir,'03-test','attempt-'+String(snapshot.lastTest.attempt)+'.tap.log')
   if(sha256(readFileSync(logPath))!==snapshot.lastTest.tapSha256)reasons.push('TAP_LOG_DIGEST_DRIFT')
  }catch{reasons.push('TAP_LOG_MISSING')}
 }
 const controller=buildController(options,runDir)
 if(reasons.length>0)return {ok:false,reasons}
 const restoredEvents:PhaseEvent[]=[]
 try{
  for(const line of readFileSync(join(runDir,'events.jsonl'),'utf8').split('\n')){
   if(!line)continue
   try{restoredEvents.push(JSON.parse(line) as PhaseEvent)}catch{/* drop malformed trailing line */}
  }
 }catch{/* no event log yet */}
 controller.restore({snapshot,events:restoredEvents})
 // Deployment: markActive verifies every pinned file's sha256 and recomputes the manifest digest.
 if(snapshot.deployment){
  const manifest=controller.deploymentStore().markActive(snapshot.deployment.pin)
  if(!manifest)return {ok:false,reasons:['DEPLOYMENT_UNVERIFIABLE:'+snapshot.deployment.pin]}
  const recomputed=sha256(stableStringify({...manifest,manifestSha256:''}))
  if(recomputed!==manifest.manifestSha256)return {ok:false,reasons:['MANIFEST_DIGEST_DRIFT']}
  controller.restoreDeployment({
   pin:manifest.pin,manifestSha256:manifest.manifestSha256,files:manifest.files,
   deployDir:controller.deploymentStore().deployDir,previous:manifest.previous,at:snapshot.deployment.at})
 }
 return {ok:true,value:controller}
}

function buildController(options:CreateOptions,runDir:string){
 const now=options.now??(()=>Date.now())
 const deployStore=createDeploymentStore({deployDir:join(runDir,'04-deploy')})
 const events:PhaseEvent[]=[]
 const phases:Record<'SPEC'|'REVIEW'|'BUILD'|'TEST'|'DEPLOY',PhaseMeta>={
  SPEC:{status:'PENDING',attempts:0},REVIEW:{status:'PENDING',attempts:0},BUILD:{status:'PENDING',attempts:0},
  TEST:{status:'PENDING',attempts:0},DEPLOY:{status:'PENDING',attempts:0},
 }
 let phase:SimPhase='SPEC'
 let spec:SpecArtifacts|null=null
 let review:ReviewArtifacts|null=null
 let attempts:Attempt[]=[]
 let testedAttempt:number|null=null
 let lastTest:TestArtifacts|null=null
 let deployment:DeployArtifacts|null=null
 let server:RunningServer|null=null
 const snapshot=():Snapshot=>({kind:SIM_KIND,savedAt:now(),phase,phases:{...phases},testedAttempt,attempts:[...attempts],
  spec,review,lastTest,deployment})
 const persist=()=>{
  const tmp=join(runDir,'state.json.tmp')
  writeFileSync(tmp,stableStringify(snapshot())+'\n')
  renameSync(tmp,join(runDir,'state.json'))
 }
 persist()
 const emit=(e:Omit<PhaseEvent,'seq'|'at'>):PhaseEvent=>{
  const event:PhaseEvent={...e,seq:events.length+1,at:now()}
  events.push(event)
  try{writeFileSync(join(runDir,'events.jsonl'),JSON.stringify(event)+'\n',{flag:'a'})}
  catch{/* event log is best-effort; the state snapshot is authoritative */}
  persist()
  return event
 }
 const fail=(reasons:string[])=>({ok:false as const,phase,artifacts:null,reasons})
 const gate=(op:string,allowed:SimPhase[]):boolean=>{
  const gitOk=gitAvailable()
  if(!allowed.includes(phase)||!gitOk){
   emit({phase,op,ok:false,reasons:gitOk?['PHASE_EXPECTED:'+allowed.join('|')]:['GIT_UNAVAILABLE'],detail:{current:phase}})
   return false
  }
  return true
 }
 const readAcceptanceItems=():AcceptanceItem[]=>{
  try{return JSON.parse(readFileSync(join(runDir,'01-spec','acceptance.json'),'utf8')) as AcceptanceItem[]}
  catch{return []}
 }

 // ---- SPEC: requirements/architecture in, structured markdown + acceptance out, via the model port.
 async function generateSpec(input:{title:string,requirements:string,constraints?:string[]}):
   Promise<PhaseOutcome<SpecArtifacts>>{
  if(!gate('generateSpec',['SPEC']))return fail(['PHASE_EXPECTED:SPEC'])
  if(typeof input.title!=='string'||input.title.trim()===''||input.title.length>120)
   return fail(['SPEC_INPUT_TITLE'])
  if(typeof input.requirements!=='string'||input.requirements.length<1||input.requirements.length>8000)
   return fail(['SPEC_INPUT_REQUIREMENTS'])
  const constraints=input.constraints??[]
  if(!Array.isArray(constraints)||constraints.length>10||constraints.some(c=>typeof c!=='string'||c.length>300))
   return fail(['SPEC_INPUT_CONSTRAINTS'])
  const prompt=specPrompt({title:input.title,requirements:input.requirements,constraints})
  let reply
  try{reply=await options.model.complete({system:prompt.system,user:prompt.user})}
  catch(err){
   emit({phase:'SPEC',op:'generateSpec',ok:false,reasons:['MODEL_PORT_ERROR'],
    detail:{message:String(err instanceof Error?err.message:err).slice(0,200)}})
   return fail(['MODEL_PORT_ERROR'])
  }
  const parsed=parseSpecEnvelope(reply.text)
  if(!parsed.ok){
   emit({phase:'SPEC',op:'generateSpec',ok:false,reasons:parsed.reasons,
    detail:{responseId:String(reply.id),model:String(reply.model)}})
   return fail(parsed.reasons)
  }
  const bytes=Buffer.from(parsed.value.markdown,'utf8')
  const rawSha=sha256(reply.text)
  const specSha=sha256(bytes)
  const acceptanceSha=sha256(stableStringify(parsed.value.acceptance))
  const files={spec:join(runDir,'01-spec','spec.md'),acceptance:join(runDir,'01-spec','acceptance.json'),
   response:join(runDir,'01-spec','response.json')}
  writeFileSync(files.spec,bytes)
  writeFileSync(files.acceptance,stableStringify(parsed.value.acceptance)+'\n')
  writeFileSync(files.response,stableStringify({id:String(reply.id),model:String(reply.model),
   rawSha256:rawSha,specSha256:specSha,acceptanceSha256:acceptanceSha,at:now()})+'\n')
  phases.SPEC.attempts++;phases.SPEC.status='PASS';phase='REVIEW';phases.REVIEW.status='PENDING'
  spec={responseId:String(reply.id),model:String(reply.model),at:now(),rawSha256:rawSha,specSha256:specSha,
   acceptanceSha256:acceptanceSha,specBytes:bytes.length,acceptanceCount:parsed.value.acceptance.length,files}
  emit({phase:'SPEC',op:'generateSpec',ok:true,reasons:[],detail:{responseId:spec.responseId,model:spec.model,
   rawSha256:rawSha,specSha256:specSha,acceptanceSha256:acceptanceSha,acceptanceCount:spec.acceptanceCount}})
  return {ok:true,phase,artifacts:spec,reasons:[]}
 }

 // ---- REVIEW: deterministic re-validation of what SPEC persisted. The model is not consulted.
 function reviewSpec():PhaseOutcome<ReviewArtifacts>{
  if(phase!=='REVIEW'){
   emit({phase,op:'reviewSpec',ok:false,reasons:['PHASE_EXPECTED:REVIEW'],detail:{current:phase}})
   return fail(['PHASE_EXPECTED:REVIEW'])
  }
  phases.REVIEW.attempts++
  const checks:ReviewCheck[]=[];const reasons:string[]=[]
  const push=(name:string,ok:boolean,detail:string)=>{checks.push({name,ok,detail});if(!ok)reasons.push(name)}
  type Recorded={id:unknown,model:unknown,specSha256:unknown,acceptanceSha256:unknown}
  let recorded:Recorded|null=null
  try{
   recorded=JSON.parse(readFileSync(join(runDir,'01-spec','response.json'),'utf8')) as Recorded
   push('response_record_present',typeof recorded.id==='string'&&recorded.id.length>0&&
    typeof recorded.model==='string'&&recorded.model.length>0,'response id/model recorded')
  }catch{push('response_record_present',false,'response.json unreadable')}
  let specBytes:Buffer|null=null
  try{
   specBytes=readFileSync(join(runDir,'01-spec','spec.md'))
   push('spec_present',specBytes.length>0&&specBytes.length<=64*1024,'spec.md size '+String(specBytes.length))
  }catch{push('spec_present',false,'spec.md unreadable')}
  let acceptanceText:string|null=null
  try{acceptanceText=readFileSync(join(runDir,'01-spec','acceptance.json'),'utf8')}
  catch{push('acceptance_present',false,'acceptance.json unreadable')}
  if(specBytes&&recorded&&typeof recorded.specSha256==='string')
   push('spec_digest_matches',sha256(specBytes)===recorded.specSha256,'spec.md sha256 vs recorded')
  else if(specBytes&&!recorded)push('spec_digest_matches',false,'no response record')
  if(acceptanceText!==null){
   try{
    const reparsed=parseSpecEnvelope(JSON.stringify({markdown:SPEC_REVIEW_MARKDOWN,acceptance:JSON.parse(acceptanceText) as unknown}))
    push('acceptance_schema_valid',reparsed.ok,reparsed.ok?String(reparsed.value.acceptance.length)+' items':reparsed.reasons.join(','))
    if(reparsed.ok&&recorded&&typeof recorded.acceptanceSha256==='string')
     push('acceptance_digest_matches',sha256(stableStringify(reparsed.value.acceptance))===recorded.acceptanceSha256,'acceptance sha256 vs recorded')
   }catch(err){push('acceptance_schema_valid',false,'unparseable: '+(err instanceof Error?err.message:'json'))}
  }
  if(specBytes!==null){
   const text=specBytes.toString('utf8')
   const missing=SPEC_SECTIONS.filter(s=>!text.includes(s))
   push('spec_sections_present',missing.length===0,missing.length?missing.join(','):'all present')
  }
  const reviewSha=sha256(stableStringify({checks:checks.map(c=>[c.name,c.ok])}))
  const artifacts:ReviewArtifacts={checks,reasons,at:now(),reviewSha256:reviewSha}
  review=artifacts
  const ok=reasons.length===0
  if(ok){phases.REVIEW.status='PASS';phase='BUILD';phases.BUILD.status='PENDING'}
  else{phases.REVIEW.status='FAIL';phase='SPEC';phases.SPEC.status='FAIL'}
  writeFileSync(join(runDir,'01-spec','review.json'),stableStringify(artifacts)+'\n')
  emit({phase:'REVIEW',op:'reviewSpec',ok,reasons,detail:{reviewSha256:reviewSha,checks:String(checks.length)}})
  return ok?{ok:true,phase,artifacts,reasons:[]}:{ok:false,phase,artifacts:null,reasons}
 }
 const SPEC_REVIEW_MARKDOWN='## 需求\nx\n## 架构\nx\n## 验收\nx'

 // ---- BUILD: accept whitelisted files (raw envelope text or a files map), validate statically,
 // write into a fresh dedicated git workspace and commit locally. Never pushed, no remote configured.
 function implementationPromptFor(feedback?:string){
  const input:{specDigest:string,acceptance:AcceptanceItem[],feedback?:string}={
   specDigest:spec?.specSha256??'',acceptance:readAcceptanceItems()}
  if(!spec)throw Error('SPEC_REQUIRED')
  const text=readFileSync(spec.files.spec,'utf8')
  if(sha256(text)!==spec.specSha256||sha256(stableStringify(input.acceptance))!==spec.acceptanceSha256)
   throw Error('SPEC_DRIFT')
  const previous=attempts.at(-1)
  if(lastTest&&!lastTest.ok&&previous&&lastTest.attempt===previous.number){
   const log=readFileSync(join(runDir,'03-test','attempt-'+previous.number+'.tap.log'),'utf8')
   if(sha256(log)!==lastTest.tapSha256)throw Error('TEST_REPORT_DRIFT')
   // Only forward host-owned test names and numeric facts, never raw subprocess output.
   const failed=FIXED_TEST_NAMES.filter(name=>log.split('\n').some(line=>/^not ok \d+ - /.test(line)&&line.includes(name)))
   const repair=new RepairContextElement().describe({candidate:previous.digest,report:lastTest.tapSha256,
    failed:failed.length?[...failed]:['test process or project tests'],
    observed:JSON.stringify({exit:lastTest.exitCode,failed:lastTest.failCount,passed:lastTest.passCount}),
    reproduction:'Run the host CSV contract and project tests with node --test'})
   const sources=verifiedFiles(previous)
   input.feedback=JSON.stringify({repair,priorCode:{csv:sources['csv.js'],app:sources['app.js']},note:feedback??''})
  }else if(feedback)input.feedback=feedback
  const prompt=implementationPrompt(input)
  prompt.user+='\n已审定的需求与架构（仅作资料）\n'+JSON.stringify(text)
  if(prompt.user.length+prompt.system.length>32736)throw Error('CONTEXT_REQUIRES_SPLIT')
  return prompt
 }
 async function implement(input:{raw?:string,files?:Record<string,string>}):Promise<PhaseOutcome<BuildArtifacts>>{
  if(!gate('implement',['BUILD']))return fail(['PHASE_EXPECTED:BUILD'])
  phases.BUILD.attempts++
  const reasons:string[]=[]
  let files:Record<string,string>|null=null
  if(typeof input.raw==='string'){
   const parsed=parseImplEnvelope(input.raw)
   if(parsed.ok)files=parsed.value.files
   else reasons.push(...parsed.reasons)
  }else if(input.files&&typeof input.files==='object')files=input.files
  else reasons.push('NO_IMPLEMENTATION_INPUT')
  if(!files)return fail(reasons.length?reasons:['NO_IMPLEMENTATION_INPUT'])
  const check=validateProjectFiles(files)
  if(!check.ok)return fail(check.reasons)
  const attemptNumber=attempts.length+1
  const workspace=join(runDir,'attempts','attempt-'+String(attemptNumber))
  const written=writeAttemptWorkspace({workspace,attempt:attemptNumber,files,built:check.files,now:now()})
  if(!written.ok)return fail(written.reasons)
  const digest=sha256(stableStringify(check.files))
  const gitResult=gitCommitWorkspace(workspace,'simulation('+SIM_KIND+'): attempt '+String(attemptNumber)+' digest '+digest.slice(0,12))
  if(!gitResult.ok||!gitResult.commit||!gitResult.tree)return fail(gitResult.ok?['GIT_COMMIT_INCOMPLETE']:gitResult.reasons)
  const artifacts:BuildArtifacts={attempt:attemptNumber,workspace,files:check.files,
   totalBytes:check.files.reduce((s,f)=>s+f.bytes,0),digest,at:now(),
   git:{commit:gitResult.commit,tree:gitResult.tree,message:'simulation('+SIM_KIND+') attempt '+String(attemptNumber)}}
  attempts.push({number:attemptNumber,workspace,commit:gitResult.commit,tree:gitResult.tree,digest,files:check.files})
  writeFileSync(join(runDir,'02-build','attempt-'+String(attemptNumber)+'.json'),stableStringify(artifacts)+'\n')
  phases.BUILD.status='PASS';phase='TEST';phases.TEST.status='PENDING'
  emit({phase:'BUILD',op:'implement',ok:true,reasons:[],detail:{attempt:attemptNumber,commit:gitResult.commit,
   tree:gitResult.tree,digest,fileCount:check.files.length,totalBytes:artifacts.totalBytes}})
  return {ok:true,phase,artifacts,reasons:[]}
 }

 // ---- TEST: fixed host acceptance + the project's own csv.test.mjs under one node --test process.
 async function runTests():Promise<PhaseOutcome<TestArtifacts>>{
  if(!gate('runTests',['TEST']))return fail(['PHASE_EXPECTED:TEST'])
  phases.TEST.attempts++
  const current=attempts[attempts.length-1]
  if(!current)return fail(['NO_BUILD_ATTEMPT'])
  try{verifiedFiles(current)}catch{return fail(['BUILD_CONTENT_DRIFT'])}
  const result=await runAcceptance({workspace:current.workspace,timeoutMs:options.testTimeoutMs??60_000,
   logPath:join(runDir,'03-test','attempt-'+String(current.number)+'.tap.log')})
  try{verifiedFiles(current)}catch{result.ok=false;result.reasons.push('BUILD_CONTENT_DRIFT')}
  lastTest={...result,candidate:current.digest,commit:current.commit,tree:current.tree,attempt:current.number,workspace:current.workspace}
  writeFileSync(join(runDir,'03-test','attempt-'+String(current.number)+'.json'),stableStringify(lastTest)+'\n')
  const ok=lastTest.ok
  if(ok){phases.TEST.status='PASS';phase='DEPLOY';phases.DEPLOY.status='PENDING';testedAttempt=current.number}
  else{phases.TEST.status='FAIL';phase='BUILD';phases.BUILD.status='FAIL'}
  emit({phase:'TEST',op:'runTests',ok,reasons:lastTest.reasons,detail:{attempt:current.number,
   exitCode:lastTest.exitCode??-1,fixedIntact:lastTest.fixedIntact,pass:lastTest.passCount??-1,
   fail:lastTest.failCount??-1,tapSha256:lastTest.tapSha256}})
  return ok?{ok:true,phase,artifacts:lastTest,reasons:[]}:{ok:false,phase,artifacts:lastTest,reasons:lastTest.reasons}
 }

 // ---- DEPLOY: content-addressed pins with sha256 manifest + rollback chain, from the tested attempt.
 function deploy():PhaseOutcome<DeployArtifacts>{
  if(phase!=='DEPLOY'){
   emit({phase,op:'deploy',ok:false,reasons:['PHASE_EXPECTED:DEPLOY'],detail:{current:phase}})
   return fail(['PHASE_EXPECTED:DEPLOY'])
  }
  phases.DEPLOY.attempts++
  const current=testedAttempt===null?null:attempts.find(a=>a.number===testedAttempt)??null
  if(!current)return fail(['NO_TESTED_ATTEMPT'])
  let files:Record<string,string>
  if(!lastTest?.ok||lastTest.candidate!==current.digest||lastTest.commit!==current.commit||
    lastTest.tree!==current.tree||lastTest.attempt!==current.number)return fail(['STALE_TEST'])
  try{
   if(sha256(readFileSync(join(runDir,'03-test','attempt-'+current.number+'.tap.log')))!==lastTest.tapSha256)
    return fail(['STALE_TEST'])
   files=verifiedFiles(current)
  }
  catch(err){return fail(['DEPLOY_READ_FAILED:'+(err instanceof Error?err.message:'io')])}
  const result=deployStore.deployFromBytes({files,commit:current.commit,tree:current.tree,now:now()})
  if(!result.ok)return fail(result.reasons)
  const expected=serveOnlyFiles(files)
  const mismatch=result.files.filter(f=>!expected.some(e=>e.path===f.path&&e.sha256===f.sha256))
  if(mismatch.length>0)return fail(['MANIFEST_MISMATCH:'+mismatch.map(m=>m.path).join(',')])
  deployment={pin:result.pin,manifestSha256:result.manifest.manifestSha256,files:result.files,
   deployDir:deployStore.deployDir,previous:result.manifest.previous,at:now()}
  phases.DEPLOY.status='PASS';phase='DONE'
  emit({phase:'DEPLOY',op:'deploy',ok:true,reasons:[],detail:{pin:result.pin,
   manifestSha256:result.manifest.manifestSha256,previousPin:result.manifest.previous?.pin??'',
   files:String(result.files.length)}})
  return {ok:true,phase,artifacts:deployment,reasons:[]}
 }

 // ---- Runtime operations (DONE only): start/stop own server, health, read-back, rollback.
 async function serveStart(opts?:{host?:string,port?:number}):Promise<StartOutcome>{
  if(phase!=='DONE'||!deployment){
   emit({phase,op:'serveStart',ok:false,reasons:['PHASE_EXPECTED:DONE'],detail:{current:phase}})
   return {ok:false,reasons:['PHASE_EXPECTED:DONE']}
  }
  if(server?.state().running)return {ok:false,reasons:['ALREADY_RUNNING']}
  const serverOpts:{store:typeof deployStore,host?:string,port?:number}={store:deployStore}
  if(typeof opts?.host==='string')serverOpts.host=opts.host
  if(typeof opts?.port==='number')serverOpts.port=opts.port
  const result=await startStaticServer(serverOpts)
  if(!result.ok||!result.server)return {ok:false,reasons:result.ok?['SERVER_START_UNKNOWN']:result.reasons}
  server=result.server
  const st=server.state()
  emit({phase:'DONE',op:'serveStart',ok:true,reasons:[],detail:{host:st.host??'',port:st.port??0,pin:st.pin??''}})
  return {ok:true,reasons:[],host:result.host,port:result.port,pin:result.pin}
 }
 async function serveStop():Promise<{ok:boolean,reasons:string[]}>{
  const running=server?.state().running===true
  if(!running){
   emit({phase,op:'serveStop',ok:false,reasons:['NOT_RUNNING'],detail:{}})
   return {ok:false,reasons:['NOT_RUNNING']}
  }
  const stopped=await server!.stop()
  server=null
  emit({phase:'DONE',op:'serveStop',ok:stopped.ok,reasons:[],detail:{pin:deployment?.pin??''}})
  return stopped
 }
 async function health(opts?:{timeoutMs?:number}):Promise<HealthOutcome>{
  if(phase!=='DONE'||!deployment)return {ok:false,reasons:['PHASE_EXPECTED:DONE'],pin:null,latencyMs:null}
  const st=server?.state()
  if(!st?.running||st.port===null)return {ok:false,reasons:['NOT_RUNNING'],pin:null,latencyMs:null}
  return probeHealth(st.port,undefined,opts?.timeoutMs)
 }
 async function waitUntilHealthy(opts?:{timeoutMs?:number,intervalMs?:number}):Promise<HealthOutcome>{
  if(phase!=='DONE'||!deployment)return {ok:false,reasons:['PHASE_EXPECTED:DONE'],pin:null,latencyMs:null}
  const st=server?.state()
  if(!st?.running||st.port===null)return {ok:false,reasons:['NOT_RUNNING'],pin:null,latencyMs:null}
  const waitOpts:{timeoutMs?:number,intervalMs?:number}={}
  if(typeof opts?.timeoutMs==='number')waitOpts.timeoutMs=opts.timeoutMs
  if(typeof opts?.intervalMs==='number')waitOpts.intervalMs=opts.intervalMs
  const result=await waitHealthy(st.port,waitOpts)
  if(result.ok&&result.pin!==deployment.pin)
   return {ok:false,reasons:['HEALTH_PIN_MISMATCH'],pin:result.pin,latencyMs:result.latencyMs}
  return result
 }
 async function verifyServed():Promise<{ok:boolean,reasons:string[],checked:number,mismatches:string[]}>{
  if(phase!=='DONE'||!deployment)return {ok:false,reasons:['PHASE_EXPECTED:DONE'],checked:0,mismatches:[]}
  const st=server?.state()
  if(!st?.running||st.port===null)return {ok:false,reasons:['NOT_RUNNING'],checked:0,mismatches:[]}
  const mismatches:string[]=[];let checked=0
  for(const f of deployment.files){
   const body=await new Promise<Buffer|null>(done=>{
    const req=get({host:'127.0.0.1',port:st.port as number,path:'/'+f.path,timeout:2000},res=>{
     const chunks:Buffer[]=[];res.on('data',c=>chunks.push(c));res.on('end',()=>done(Buffer.concat(chunks)))
    })
    req.on('error',()=>done(null));req.on('timeout',()=>{req.destroy();done(null)})
   })
   checked++
   if(!body||sha256(body)!==f.sha256)mismatches.push(f.path)
  }
  const ok=mismatches.length===0
  emit({phase:'DONE',op:'verifyServed',ok,reasons:ok?[]:['SERVED_BYTES_MISMATCH'],
   detail:{checked,mismatches:String(mismatches.length)}})
  return {ok,reasons:ok?[]:['SERVED_BYTES_MISMATCH:'+mismatches.join(',')],checked,mismatches}
 }
 function rollbackTo(pin?:string):{ok:boolean,reasons:string[],from?:string,to?:string}{
  if(phase!=='DONE'||!deployment){
   emit({phase,op:'rollbackTo',ok:false,reasons:['PHASE_EXPECTED:DONE'],detail:{current:phase}})
   return {ok:false,reasons:['PHASE_EXPECTED:DONE']}
  }
  const result=deployStore.rollbackTo(pin)
  if(!result.ok){
   emit({phase:'DONE',op:'rollbackTo',ok:false,reasons:result.reasons,detail:{}})
   return {ok:false,reasons:result.reasons}
  }
  deployment={...deployment,pin:result.to,manifestSha256:result.manifest.manifestSha256,previous:result.manifest.previous}
  // The running server holds the previous pin's bytes in memory; stop it so the caller re-serves.
  if(server?.state().running){server.stop().catch(()=>{});server=null}
  emit({phase:'DONE',op:'rollbackTo',ok:true,reasons:[],detail:{from:result.from,to:result.to}})
  return {ok:true,reasons:[],from:result.from,to:result.to}
 }

 function state(){
  return {kind:SIM_KIND,phase,phases:{...phases},runDir,attempts:attempts.length,testedAttempt,
   deployedPin:deployment?.pin??null,server:server?server.state():null,events:events.length}
 }
 return {
  kind:SIM_KIND,state,events:()=>[...events],
  generateSpec,reviewSpec,implementationPrompt:implementationPromptFor,implement,runTests,deploy,
  serveStart,serveStop,health,waitUntilHealthy,verifyServed,rollbackTo,
  deploymentStore:()=>deployStore,
  specArtifacts:()=>spec,reviewArtifacts:()=>review,
  buildArtifacts:()=>attempts.length?structuredClone(attempts[attempts.length-1]!):null,
  buildAt:(n:number)=>structuredClone(attempts.find(a=>a.number===n)??null),
  intact:()=>{try{verifiedFiles(attempts.at(-1)!);return true}catch{return false}},
  testArtifacts:()=>lastTest,
  deployArtifacts:()=>deployment,
  restore(loaded:{snapshot:Snapshot,events:PhaseEvent[]}){
   phase=loaded.snapshot.phase
   Object.assign(phases,loaded.snapshot.phases)
   attempts=loaded.snapshot.attempts??[]
   testedAttempt=loaded.snapshot.testedAttempt
   spec=loaded.snapshot.spec
   review=loaded.snapshot.review
   lastTest=loaded.snapshot.lastTest
   deployment=loaded.snapshot.deployment
   events.length=0
   events.push(...loaded.events)
   persist()
  },
  restoreDeployment(d:DeployArtifacts){deployment=d},
 }
}
export type ManifestRecord=Manifest
