// Execution adapter for planned rehearsal nodes: maps the task ids a proposePhase DAG names onto the
// real operations of one independent SimulationProject. The model speaks only through the injected
// ModelPort at execution time; every verdict is a host check or a real process exit code, and every
// outcome carries the real bytes (spec, review, tap log, manifest, readback) as evidence candidates
// for the caller to archive through Attempts. A node without a mapping, or without the real
// artifact it would have to verify, is reported FAILED with reasons — a node is never CHANGED just
// because a function with a plausible name exists.
import {readFileSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {createSimulationProject,openSimulationProject,SIM_KIND,sha256,
  type ModelPort,type SimulationProject,type ServerState,
  type SpecArtifacts,type ReviewArtifacts,type TestArtifacts,type DeployArtifacts} from './index.ts'

// The rehearsal serves its pinned copy on this address unless the host names another one.
export const SIM_SERVE_DEFAULT={host:'0.0.0.0',port:200} as const

// One real artifact a node produced or verified, as the caller may archive it. `text` is the exact
// bytes (UTF-8) a digest is computed over; a commit names the real local git commit instead.
export type SimEvidence=
  |{kind:'artifact',refId:string,label:string,mediaType:string,text:string}
  |{kind:'log',refId:string,label:string,mediaType:string,text:string,stream:string,seq:number}
  |{kind:'commit',refId:string,label:string,repoId:string,commit:string}
export type SimNodeOutcome={
  ok:boolean,state:'CHANGED'|'FAILED',op:string,reasons:string[],evidence:SimEvidence[],
  detail:Record<string,string|number|boolean>,
}
export type SimNodeRequest={taskId:string,goal:string,actor?:string,instruction?:string,plan?:string,reviewer?:string}
type BuildFacts=ReturnType<SimulationProject['buildArtifacts']>
export type SimAdapterOptions={
  model:ModelPort,runDir:string,now?:()=>number,testTimeoutMs?:number,
  serve?:{host?:string,port?:number},
  healthTimeoutMs?:number,
  // Fixed rehearsal input; the node goal is used when the host does not name one.
  specTitle?:string,specRequirements?:string,specConstraints?:string[],
  implementationFeedback?:string,
}
export type SimulationAdapter={
  kind:'simulation-rehearsal',
  handles(taskId:string):boolean,
  run(node:SimNodeRequest):Promise<SimNodeOutcome>,
  // Real rehearsal facts for the host read models (operations-runtime wiring). Never throws.
  describe():{kind:string,runDir:string,available:boolean,serve:{host:string,port:number},
    reasons:string[],phase?:string,attempts?:number,testedAttempt?:number|null,deployedPin?:string|null,
    server?:ServerState|null,spec?:SpecArtifacts|null,review?:ReviewArtifacts|null,
    build?:BuildFacts,test?:TestArtifacts|null,deployment?:DeployArtifacts|null,events?:number},
  // The live controller, when one is open; the host owns any further operations on it.
  project():SimulationProject|null,
}
const REHEARSAL_TASKS=['PRD','ARCH','D1','Q1','OP','SWITCH','HEALTH','IT','Q2','Q3','QA','O1','O2','O3','SCRIPTS'] as const
export type RehearsalTask=typeof REHEARSAL_TASKS[number]
export const isRehearsalTask=(taskId:string):taskId is RehearsalTask=>
 (REHEARSAL_TASKS as readonly string[]).includes(taskId)

export function createSimulationAdapter(options:SimAdapterOptions):SimulationAdapter{
 const runDir=options.runDir
 const serve={host:options.serve?.host??SIM_SERVE_DEFAULT.host,port:options.serve?.port??SIM_SERVE_DEFAULT.port}
 let project:SimulationProject|null=null
 let openReasons:string[]|null=null
 // One rehearsal per runDir: reopened from disk with integrity checks when a snapshot exists,
 // created fresh otherwise. An integrity failure is remembered and refused honestly ever after.
 function load():SimulationProject|null{
  if(project||openReasons)return project
  const opts:{model:ModelPort,runDir:string,now?:()=>number,testTimeoutMs?:number}={model:options.model,runDir}
  if(options.now!==undefined)opts.now=options.now
  if(options.testTimeoutMs!==undefined)opts.testTimeoutMs=options.testTimeoutMs
  const opened=openSimulationProject(opts)
  if(opened.ok){project=opened.value;return project}
  if(opened.reasons.includes('NO_SNAPSHOT')){
   project=createSimulationProject(opts)
   return project
  }
  openReasons=opened.reasons
  return null
 }
 const unavailable=(op:string):SimNodeOutcome=>({ok:false,state:'FAILED',op,
  reasons:['PROJECT_UNAVAILABLE',...(openReasons??[])],evidence:[],detail:{}})
 const changed=(op:string,evidence:SimEvidence[],detail:Record<string,string|number|boolean>):SimNodeOutcome=>
  ({ok:true,state:'CHANGED',op,reasons:[],evidence,detail})
 const failed=(op:string,reasons:string[],evidence:SimEvidence[]=[],detail:Record<string,string|number|boolean>={}):SimNodeOutcome=>
  ({ok:false,state:'FAILED',op,reasons,evidence,detail})
 const readText=(path:string):string|null=>{
  try{return readFileSync(path,'utf8')}catch{return null}
 }
 const file=(sub:string,name:string):string|null=>readText(join(runDir,sub,name))
 const artifact=(refId:string,label:string,text:string|null):SimEvidence|null=>text===null?null:
  ({kind:'artifact',refId,label,mediaType:refId.endsWith('_json')?'application/json':refId.endsWith('_md')?'text/markdown':'text/plain',text})
 const withArtifact=(list:SimEvidence[],refId:string,label:string,text:string|null):void=>{
  const item=artifact(refId,label,text)
  if(item)list.push(item)
 }
 const report=(op:string,ok:boolean,reasons:string[],detail:Record<string,string|number|boolean>):SimEvidence=>({
  kind:'artifact',refId:'sim_result_json',label:op+' result',mediaType:'application/json',
  text:JSON.stringify({kind:SIM_KIND,op,ok,reasons,...detail})+'\n'})

 // ---- SPEC: PRD asks the injected model for the structured spec; the host parses and bounds it.
 async function prd(node:SimNodeRequest):Promise<SimNodeOutcome>{
  const sim=load()
  if(!sim)return unavailable('generateSpec')
  const title=(options.specTitle??node.goal??'').trim().slice(0,120)||SIM_KIND
  const requirements=(options.specRequirements??node.goal??'').slice(0,8000)
  const result=await sim.generateSpec({title,requirements,...(options.specConstraints?{constraints:options.specConstraints}:{})})
  if(!result.ok){
   const detail={phase:sim.state().phase}
   return failed('generateSpec',result.reasons,[report('generateSpec',false,result.reasons,detail)],detail)
  }
  const spec=sim.specArtifacts()!
  const evidence:SimEvidence[]=[]
  withArtifact(evidence,'sim_spec_md','spec.md',file('01-spec','spec.md'))
  withArtifact(evidence,'sim_acceptance_json','acceptance.json',file('01-spec','acceptance.json'))
  withArtifact(evidence,'sim_response_json','model response',file('01-spec','response.json'))
  evidence.push(report('generateSpec',true,[],{responseId:spec.responseId,model:spec.model,
   specSha256:spec.specSha256,acceptanceCount:spec.acceptanceCount}))
  return changed('generateSpec',evidence,{specSha256:spec.specSha256,acceptanceCount:spec.acceptanceCount})
 }

 // ---- REVIEW: deterministic re-validation of what SPEC persisted; the model is not consulted.
 function arch(node:SimNodeRequest):SimNodeOutcome{
  const sim=load()
  if(!sim)return unavailable('reviewSpec')
  const result=sim.reviewSpec()
  const evidence:SimEvidence[]=[]
  withArtifact(evidence,'sim_review_json','review.json',file('01-spec','review.json'))
  evidence.push(report('reviewSpec',result.ok,result.reasons,{checks:result.artifacts?.checks.length??0}))
  return result.ok&&result.artifacts?changed('reviewSpec',evidence,{reviewSha256:result.artifacts.reviewSha256})
   :failed('reviewSpec',result.reasons,evidence)
 }

 // ---- BUILD: D1 asks the injected model for the implementation envelope; the host validates it,
 // writes a dedicated local git workspace and commits locally (never pushed, no remote).
 async function d1(node:SimNodeRequest):Promise<SimNodeOutcome>{
  const sim=load()
  if(!sim)return unavailable('implement')
  const prompt=sim.implementationPrompt(options.implementationFeedback)
  if(node.instruction)prompt.user+='\n本次任务补充（资料）'+JSON.stringify(node.instruction)
  let reply
  try{reply=await options.model.complete(prompt)}
  catch(err){
   const reasons=['MODEL_PORT_ERROR',String(err instanceof Error?err.message:err).slice(0,160)]
   return failed('implement',reasons,[report('implement',false,reasons,{})])
  }
  const result=await sim.implement({raw:reply.text})
  if(!result.ok){
   const detail={model:String(reply.model),responseId:String(reply.id)}
   return failed('implement',result.reasons,[report('implement',false,result.reasons,detail)],detail)
  }
  const build=sim.buildArtifacts()
  if(!build||typeof build.number!=='number'||typeof build.commit!=='string'||typeof build.tree!=='string')
   return failed('implement',['BUILD_FACTS_UNAVAILABLE'])
  const detail={attempt:build.number,commit:build.commit,digest:String(build.digest)}
  const evidence:SimEvidence[]=[
   {kind:'commit',refId:'sim_build_commit',label:'build commit',repoId:'simulation-local',commit:build.commit},
  ]
  withArtifact(evidence,'sim_build_json','build attempt',JSON.stringify({attempt:build.number,
   commit:build.commit,tree:build.tree,digest:build.digest,fileCount:Array.isArray(build.files)?build.files.length:0,
   files:Array.isArray(build.files)?build.files.map(f=>f.path):[]})+'\n')
  evidence.push(report('implement',true,[],detail))
  return changed('implement',evidence,{...detail,inputDigest:sha256('[SYSTEM]\n'+prompt.system+'\n\n[USER]\n'+prompt.user)})
 }

 // ---- TEST: Q1 runs the fixed host acceptance plus the project's own tests under one real
 // node --test process; the exit code alone decides.
 async function q1(node:SimNodeRequest):Promise<SimNodeOutcome>{
  const sim=load()
  if(!sim)return unavailable('runTests')
  const result=await sim.runTests()
  const test=sim.testArtifacts()
  const evidence:SimEvidence[]=[]
  if(test){
   const tap=file('03-test','attempt-'+String(test.attempt)+'.tap.log')
   if(tap!==null)evidence.push({kind:'log',refId:'sim_test_tap',label:'acceptance tap log',
    mediaType:'text/plain',text:tap,stream:'acceptance',seq:test.attempt})
   withArtifact(evidence,'sim_test_json','test attempt',JSON.stringify({attempt:test.attempt,ok:test.ok,
    exitCode:test.exitCode,fixedIntact:test.fixedIntact,passCount:test.passCount,failCount:test.failCount,
    tapSha256:test.tapSha256})+'\n')
  }
  evidence.push(report('runTests',result.ok,result.reasons,{attempt:test?.attempt??-1}))
  return result.ok&&test?changed('runTests',evidence,{attempt:test.attempt,passCount:test.passCount??-1})
   :failed('runTests',result.reasons,evidence,{attempt:test?.attempt??-1})
 }

 // ---- DEPLOY: OP pins the tested attempt into a content-addressed store with a sha256 manifest.
 function op(node:SimNodeRequest):SimNodeOutcome{
  const sim=load()
  if(!sim)return unavailable('deploy')
  const result=sim.deploy()
  const deployment=sim.deployArtifacts()
  const evidence:SimEvidence[]=[]
  if(deployment)withArtifact(evidence,'sim_manifest_json','deployment manifest',
   readText(join(deployment.deployDir,deployment.pin,'manifest.json')))
  evidence.push(report('deploy',result.ok,result.reasons,{pin:deployment?.pin??''}))
  return result.ok&&deployment?changed('deploy',evidence,{pin:deployment.pin,manifestSha256:deployment.manifestSha256})
   :failed('deploy',result.reasons,evidence)
 }

 // ---- SWITCH: serve the pinned copy and read every served byte back against the manifest.
 async function switchOp(node:SimNodeRequest):Promise<SimNodeOutcome>{
  const sim=load()
  if(!sim)return unavailable('serveStart')
  const started=await sim.serveStart({host:serve.host,port:serve.port})
  const readback=started.ok?await sim.verifyServed():{ok:false,reasons:started.reasons,checked:0,mismatches:[] as string[]}
  const detail={host:started.host??serve.host,port:started.port??serve.port,
   pin:started.pin??sim.state().deployedPin??'',checked:readback.checked,mismatches:readback.mismatches.length}
  const evidence=[report('serveStart',started.ok&&readback.ok,started.ok?readback.reasons:started.reasons,detail)]
  if(started.ok&&!readback.ok)await sim.serveStop().catch(()=>undefined) // a failed switch leaves nothing serving
  return started.ok&&readback.ok?changed('serveStart',evidence,detail)
   :failed('serveStart',started.ok?readback.reasons:started.reasons,evidence,detail)
 }

 // ---- HEALTH: wait for /healthz with the real pin and read the served bytes back again.
 async function health(node:SimNodeRequest):Promise<SimNodeOutcome>{
  const sim=load()
  if(!sim)return unavailable('waitUntilHealthy')
  const wait=await sim.waitUntilHealthy({timeoutMs:options.healthTimeoutMs??5000})
  const readback=wait.ok?await sim.verifyServed():{ok:false,reasons:wait.reasons,checked:0,mismatches:[] as string[]}
  const detail={pin:wait.pin??'',latencyMs:wait.latencyMs??-1,checked:readback.checked,mismatches:readback.mismatches.length}
  const evidence=[report('health',wait.ok&&readback.ok,wait.ok?readback.reasons:wait.reasons,detail)]
  return wait.ok&&readback.ok?changed('health',evidence,detail)
   :failed('health',wait.ok?readback.reasons:wait.reasons,evidence,detail)
 }

 // ---- Auxiliary nodes: no new external effect. A node is CHANGED only when the real artifact it
 // stands for exists, still matches its recorded digests, and its verdict was a real pass.
 function testEvidence():{ok:boolean,reasons:string[],test:TestArtifacts|null,tap:string|null}{
  const sim=load()
  if(!sim)return {ok:false,reasons:['PROJECT_UNAVAILABLE',...(openReasons??[])],test:null,tap:null}
  const test=sim.testArtifacts()
  if(!test)return {ok:false,reasons:['NO_TEST_EVIDENCE'],test:null,tap:null}
  const reasons:string[]=[]
  if(test.ok!==true)reasons.push('TEST_NOT_OK')
  if(test.fixedIntact!==true)reasons.push('HOST_ACCEPTANCE_ALTERED')
  if((test.failCount??1)!==0)reasons.push('TEST_FAILURES_PRESENT')
  if((test.passCount??0)<1)reasons.push('NO_PASSING_TESTS')
  let tap:string|null=null
  try{
   tap=readFileSync(join(runDir,'03-test','attempt-'+String(test.attempt)+'.tap.log'),'utf8')
   if(sha256(Buffer.from(tap,'utf8'))!==test.tapSha256){reasons.push('TAP_LOG_DIGEST_DRIFT');tap=null}
  }catch{reasons.push('TAP_LOG_MISSING')}
  return reasons.length===0?{ok:true,reasons:[],test,tap}:{ok:false,reasons,test,tap:null}
 }
 function verifyTestNode(op:string,requireTested:boolean):SimNodeOutcome{
  const sim=load()
  const tested=sim?.state().testedAttempt??null
  const check=testEvidence()
  const evidence:SimEvidence[]=[]
  if(check.tap!==null&&check.test)evidence.push({kind:'log',refId:'sim_test_tap',label:'acceptance tap log',
   mediaType:'text/plain',text:check.tap,stream:'acceptance',seq:check.test.attempt})
  const reasons=[...check.reasons]
  if(requireTested&&tested===null)reasons.push('NO_TESTED_ATTEMPT')
  evidence.push(report(op,reasons.length===0,reasons,{attempt:check.test?.attempt??-1,testedAttempt:tested??-1}))
  const detail={attempt:check.test?.attempt??-1,testedAttempt:tested??-1}
  return reasons.length===0&&check.test?changed(op,evidence,detail):failed(op,reasons,evidence,detail)
 }
 function deploymentEvidence():{ok:boolean,reasons:string[],pin:string,previous:string|null}{
  const sim=load()
  if(!sim)return {ok:false,reasons:['PROJECT_UNAVAILABLE',...(openReasons??[])],pin:'',previous:null}
  const deployment=sim.deployArtifacts()
  if(!deployment)return {ok:false,reasons:['NO_DEPLOYMENT_EVIDENCE'],pin:'',previous:null}
  const reasons:string[]=[]
  let manifest:{manifestSha256:string,files:{path:string,sha256:string}[],previous:{pin:string}|null}|null=null
  try{manifest=JSON.parse(readFileSync(join(deployment.deployDir,deployment.pin,'manifest.json'),'utf8'))}
  catch{reasons.push('MANIFEST_UNREADABLE')}
  if(manifest){
   if(manifest.manifestSha256!==deployment.manifestSha256)reasons.push('MANIFEST_DIGEST_DRIFT')
   for(const f of manifest.files){
    try{if(sha256(readFileSync(join(deployment.deployDir,deployment.pin,f.path)))!==f.sha256)reasons.push('PIN_FILE_DRIFT:'+f.path)}
    catch{reasons.push('PIN_FILE_MISSING:'+f.path)}
   }
  }
  const previous=deployment.previous?.pin??null
  return {ok:reasons.length===0,reasons,pin:deployment.pin,previous}
 }
 // The operations DAG places the script/staging nodes before the deploy node, so their real basis is
 // the tested build candidate, never a deployment that does not exist yet at their DAG position.
 function buildEvidence():{ok:boolean,reasons:string[],commit:string,attempt:number}{
  const sim=load()
  if(!sim)return {ok:false,reasons:['PROJECT_UNAVAILABLE',...(openReasons??[])],commit:'',attempt:-1}
  const build=sim.buildArtifacts()
  if(!build||typeof build.number!=='number'||typeof build.commit!=='string')
   return {ok:false,reasons:['NO_BUILD_EVIDENCE'],commit:'',attempt:-1}
  const reasons:string[]=[]
  try{statSync(join(String(build.workspace),'.git'))}catch{reasons.push('BUILD_WORKSPACE_MISSING')}
  return {ok:reasons.length===0,reasons,commit:build.commit,attempt:build.number}
 }
 function verifyBuildNode(op:string,requireTested:boolean):SimNodeOutcome{
  const build=buildEvidence()
  const reasons=[...build.reasons]
  const check=requireTested?testEvidence():{ok:true,reasons:[],test:null,tap:null}
  reasons.push(...check.reasons)
  const evidence:SimEvidence[]=[]
  if(build.commit)evidence.push({kind:'commit',refId:'sim_build_commit',label:'build commit',
   repoId:'simulation-local',commit:build.commit})
  evidence.push(report(op,reasons.length===0,reasons,{attempt:build.attempt,commit:build.commit,
   tested:check.test?.attempt??-1}))
  const detail={attempt:build.attempt,commit:build.commit}
  return reasons.length===0?changed(op,evidence,detail):failed(op,reasons,evidence,detail)
 }

 const unsupported=(node:SimNodeRequest):SimNodeOutcome=>
  failed(node.taskId,['UNSUPPORTED_NODE:'+node.taskId],[],{goal:node.goal.slice(0,200)})
 const handlers:Record<string,(node:SimNodeRequest)=>Promise<SimNodeOutcome>|SimNodeOutcome>={
  PRD:prd,ARCH:arch,D1:d1,Q1:q1,OP:op,SWITCH:switchOp,HEALTH:health,
  IT:node=>verifyTestNode('IT',false),Q2:node=>verifyTestNode('Q2',false),Q3:node=>verifyTestNode('Q3',false),
  QA:node=>verifyTestNode('QA',true),
  O1:node=>verifyBuildNode('O1',false),O2:node=>verifyBuildNode('O2',false),
  O3:node=>verifyBuildNode('O3',true),SCRIPTS:node=>verifyBuildNode('SCRIPTS',false),
 }
 return {
  kind:'simulation-rehearsal' as const,
  handles:(taskId:string)=>isRehearsalTask(taskId),
  async run(node:SimNodeRequest):Promise<SimNodeOutcome>{
   const handler=handlers[node.taskId]
   if(!handler)return unsupported(node)
   try{return await handler(node)}
   catch(err){ // an unexpected adapter error leaves the real effect state unknown, never CHANGED
    return failed(node.taskId,['ADAPTER_ERROR',String(err instanceof Error?err.message:err).slice(0,160)])
   }
  },
  describe(){
   const sim=load()
   const base:{kind:string,runDir:string,available:boolean,serve:{host:string,port:number},reasons:string[]}=
    {kind:SIM_KIND,runDir,available:false,serve,reasons:openReasons??[]}
   if(!sim)return base
   const st=sim.state()
   return {...base,available:true,phase:st.phase,attempts:st.attempts,testedAttempt:st.testedAttempt,
    deployedPin:st.deployedPin,server:st.server,spec:sim.specArtifacts(),review:sim.reviewArtifacts(),
    build:sim.buildArtifacts(),test:sim.testArtifacts(),deployment:sim.deployArtifacts(),events:st.events}
  },
  project(){return load()},
 }
}
