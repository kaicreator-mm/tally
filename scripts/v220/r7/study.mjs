import {mkdirSync,writeFileSync,readFileSync,appendFileSync,existsSync,readdirSync,openSync,closeSync,unlinkSync,renameSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {QualityExperimentElement,digest} from '../../../packages/tally-engineering-business/v220.ts'
import {bank,paths} from './bank.mjs'
import {fixture,docker,Repository,verify} from '../r5/repository.mjs'
import {trajectory,keyOf,caps,prepareCompact} from './trajectory.mjs'
import {observe} from './development.mjs'
import {analyze} from './analysis.mjs'

const [command,dir,stage,mode,source]=process.argv.slice(2)
assert.ok(dir&&['plan','run','replay','preflight','export'].includes(command),'study.mjs plan|run|replay|preflight|export DIR [pilot|ablation fixture|live]')
const root=resolve(dir),env=process.env
const read=p=>JSON.parse(readFileSync(p,'utf8'))
const save=(p,o)=>writeFileSync(p,JSON.stringify(o,null,2)+'\n',{flag:'wx',mode:0o600})
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex')
const here=fileURLToPath(new URL('.',import.meta.url))
const scripts=Object.fromEntries([...readdirSync(here).filter(x=>x.endsWith('.mjs')),'../experiment/agent.mjs','../r6/development.mjs',
 '../../../packages/tally-engineering-business/src/semantic.ts','../r5/bank.mjs','../r5/repository.mjs','../r5/trajectory.mjs',
 '../../../packages/tally-engineering-business/src/compact-agent.ts',
 '../../../apps/tally-host/src/routes/engineering-agent.ts','../../../packages/tally-engineering-business/src/quality-run.ts',
 '../../../packages/tally-engineering-business/src/engineering.ts'].sort().map(x=>[x,hash(join(here,x))]))
const planFile=join(root,'plan.json')
const reportFile=join(root,'report.json')
const journal=join(root,'events.jsonl')
function loadRows(path){
 const plan=read(join(path,'plan.json')),report=read(join(path,'report.json'))
 const rows=plan.jobs.map(j=>read(join(path,keyOf(j)+'.json')))
 assert.equal(report.plan,digest(plan))
 assert.equal(report.rows,digest(rows))
 return {plan,report,rows}
}
function createPlan(stage,mode,source,config){
 const live=mode==='live'
 assert.ok(live||mode==='fixture')
 const {model,actual,image,endpoint,seed}=config
 if(live){
  assert.equal(seed,'tally-7')
  assert.equal(endpoint,'https://api.deepseek.com/chat/completions')
  assert.ok(model==='deepseek-chat'&&actual==='deepseek-flash')
  const url=new URL(endpoint)
  assert.ok(url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash&&model&&actual&&actual!=='FIXTURE'&&/^sha256:[0-9a-f]{64}$/.test(image))
 }
 assert.ok(['pilot','ablation'].includes(stage))
 assert.equal(source,null)
 const arms=stage==='pilot'?['A','G','H']:['G','B','H'],tasks=bank(stage)
 const jobs=new QualityExperimentElement().schedule(tasks.map(t=>t.id),arms,2,seed)
 const budget=caps
 return {schema:7,stage,mode,source,parent:null,scripts,...config,node:process.versions.node,
  cases:digest(tasks),arms,jobs,budget,maxCalls:jobs.length*budget.calls,maxInput:jobs.length*budget.input,maxOutput:jobs.length*budget.output}
}
if(command==='plan'){
 assert.ok(!source&&['pilot','ablation'].includes(stage))
 const config=mode==='live'?{model:env.TALLY_R7_MODEL,actual:env.TALLY_R7_ACTUAL,image:env.TALLY_R7_IMAGE,endpoint:env.TALLY_R7_URL,seed:env.TALLY_R7_SEED||'tally-7'}:
 {model:'FIXTURE',actual:'FIXTURE',image:null,endpoint:null,seed:'tally-7'}
 const plan=createPlan(stage,mode,null,config)
 mkdirSync(root,{mode:0o700})
 save(planFile,plan)
 console.log({plan:digest(plan),jobs:plan.jobs.length,maxCalls:plan.maxCalls,maxInput:plan.maxInput,maxOutput:plan.maxOutput})
 process.exit(0)
}
const plan=read(planFile)
const {model,actual,image,endpoint,seed}=plan
assert.deepEqual(plan,createPlan(plan.stage,plan.mode,plan.source,{model,actual,image,endpoint,seed}))
const live=plan.mode==='live'
const tasks=bank(plan.stage)
const cases=new Map(tasks.map(t=>[t.id,t]))
const locked=digest(plan)
if(live&&command==='run'){
 assert.equal(env.TALLY_R7_APPROVED_PLAN,locked,'PLAN_NOT_APPROVED')
 assert.ok(env.TALLY_R7_KEY&&env.TALLY_R7_URL===endpoint&&env.TALLY_R7_MODEL===model&&
   env.TALLY_R7_ACTUAL===actual&&env.TALLY_R7_IMAGE===image&&env.TALLY_R7_SEED===seed,'PROVIDER_CONFIG')
}
const isolated=live&&command!=='export'?docker(image):null
const runner=t=>isolated??((files,inputs)=>{
 const mix={...t.reference,[paths[0]]:t.initial[paths[0]]}
 return fixture(digest(files)===digest(mix)?{...t,reference:mix}:t)(files,inputs)
})
if(command==='preflight'){
 for(const t of tasks){
  const run=runner(t)
  const suite=[...t.dev,...t.hidden]
  assert.ok(verify(run,t.reference,suite,'check').passed,t.id)
  assert.ok(!verify(run,t.initial,t.dev,'check').passed,t.id)
  assert.ok(!verify(run,t.initial,t.hidden,'check').passed,t.id)
 }
 save(join(root,'preflight.json'),{plan:locked,count:tasks.length,mode:plan.mode})
 console.log('PREFLIGHT_OK',tasks.length)
 process.exit(0)
}
let last=locked,calls=0
const completed=new Map(),started=new Set(),events=new Map()
function auditEvents(row){
 const records=events.get(row.key)
 const expected=[]
 for(const a of row.attempts){
  const {code,revision,development,...response}=a
  const {input,output,model,responseDigest,finish,cache,requestId,...dispatch}=response
  expected.push({type:'dispatch',...dispatch},{type:'received',...response})
  if(development)expected.push({type:'development',key:row.key,n:a.n,receipt:development})
 }
 expected.push({type:'lock',key:row.key,commit:row.blind?.commit??null,status:row.status},
  {type:'complete',key:row.key,row:digest(row)})
 assert.deepEqual(records,expected,'ROW_EVENT_MISMATCH')
}
function fold(event){
 const {previous,...data}=event
 if(!events.has(event.key))events.set(event.key,[])
 events.get(event.key).push(data)
 if(event.type==='dispatch'){
  assert.ok(event.n>0&&event.n<=plan.budget.calls,'TRAJECTORY_CAP')
  started.add(event.key)
  assert.ok(++calls<=plan.maxCalls)
 }
 if(event.type==='complete'){
  assert.ok(!completed.has(event.key))
  completed.set(event.key,event.row)
 }
}
if(existsSync(journal)){
 for(const line of readFileSync(journal,'utf8').trim().split('\n')){
  const {hash,...event}=JSON.parse(line)
  assert.ok(event.previous===last&&hash===digest(event),'EVENT_CHAIN')
  last=hash;fold(event)
 }
}
function log(data){
 const event={...data,previous:last}
 fold(event)
 last=digest(event)
 appendFileSync(journal,JSON.stringify({...event,hash:last})+'\n',{flush:true,mode:0o600})
}
async function generate(prompt){
 const res=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(90000),
  headers:{'Content-Type':'application/json',Authorization:'Bearer '+env.TALLY_R7_KEY},
  body:JSON.stringify({model,temperature:0,max_tokens:2048,messages:[{role:'user',content:prompt}]})})
 if(!res.ok)throw Error('HTTP_'+res.status)
 const data=await res.json()
 const usage=data.usage,choice=data.choices?.[0]
 const out={content:choice?.message?.content,model:data.model,input:usage?.prompt_tokens,output:usage?.completion_tokens,
  requestId:data.id??null,finish:choice?.finish_reason??null,cache:usage?.prompt_cache_hit_tokens??null}
 if(out.model!==actual||typeof out.content!=='string'||![out.input,out.output].every(n=>Number.isSafeInteger(n)&&n>=0)){
  log({type:'unconfirmed',response:digest(data),actual:out.model??null,usage:usage??null})
  throw Error('PROVIDER_OR_ROUTE_DRIFT')
 }
 return out
}
function summarize(rows){
 assert.equal(calls,rows.reduce((s,r)=>s+r.attempts.length,0))
 assert.equal(completed.size,rows.length)
 assert.equal(events.size,rows.length)
 for(const r of rows)auditEvents(r)
 return {...analyze(plan,rows),rows:digest(rows),last,calls}
}
if(command==='run'){
 assert.ok(!existsSync(reportFile),'ALREADY_COMPLETE')
 assert.deepEqual(read(join(root,'preflight.json')),{plan:locked,count:tasks.length,mode:plan.mode})
 const lock=join(root,'writer.lock')
 closeSync(openSync(lock,'wx'))
 try{
  assert.ok(!existsSync(journal)&&!existsSync(reportFile),'NO_SECOND_RUN')
  const rows=[]
  for(const job of plan.jobs){
   const key=keyOf(job),task=cases.get(job.id),file=join(root,key+'.json')
   if(started.has(key)||existsSync(join(root,key)))throw Error('RECONCILE_UNCERTAIN_JOB')
   const startedAt=performance.now()
   const row=await trajectory({root,task,job,generate:live?generate:null,run:runner(task),log,base:null})
   row.wallMs=performance.now()-startedAt
   save(file,row);log({type:'complete',key,row:digest(row)})
   rows.push(row)
   console.log(key,rows.length,'/',plan.jobs.length)
  }
  const report=summarize(rows)
  save(reportFile+'.tmp',report);renameSync(reportFile+'.tmp',reportFile)
  console.log(report.status,report.calls)
 }finally{unlinkSync(lock)}
}else{
 const {report,rows}=loadRows(root)
 assert.deepEqual(summarize(rows),report)
 if(command==='export'){
  assert.deepEqual(read(join(root,'replayed.json')),{plan:locked,rows:report.rows,last,count:report.uniqueRuns})
  const {source,endpoint,...safe}=plan
  save(join(root,'summary.json'),{plan:safe,report,rows})
  process.exit(0)
 }
 let count=0
 for(const row of rows){
  const task=cases.get(row.id),repo=new Repository(join(root,row.key),false)
  assert.equal(row.forkOf,null)
  assert.equal(row.contract,digest(task))
  assert.deepEqual(repo.read(row.initial),task.initial)
  let previous=row.initial
  const run=runner(task)
  let failure=null,answer='',correction
  const job={id:row.id,round:row.round,arm:row.arm}
  for(const a of row.attempts){
   assert.equal(a.prior,previous.commit)
   if(row.arm!=='A'){
    const {prepared}=prepareCompact(task,row.arm,repo.read(previous),answer,correction,failure??undefined,
     async()=>{throw Error('REPLAY_DISPATCH')})
    assert.equal(a.buildInputDigest,prepared.inputDigest,'REPLAY_PROMPT_DRIFT')
    assert.equal(a.taskInputDigest,digest([job,a.n,previous.tree,a.step,prepared.inputDigest]))
    assert.equal(a.correctionOf,correction??null)
    assert.equal(a.clarified,!!answer)
    if(a.code==='CLARIFICATION')answer=task.answer
    correction=['READY','CLARIFICATION'].includes(a.code)?undefined:a.code
    assert.equal(a.repairOf,failure?.run??null)
    assert.equal(a.diagnosis,failure?digest(failure):null)
    assert.equal(a.step,failure?.scope??'both')
   }
   if(!a.revision){assert.ok(!a.development);continue}
   assert.equal(a.revision.parent,previous.commit)
   const files=repo.read(a.revision)
   if(a.step!=='both'){
    const protectedPath=paths[a.step==='policy'?1:0]
    assert.equal(files[protectedPath],repo.read(previous)[protectedPath])
   }
   previous=a.revision
   if(a.development){
    assert.equal(a.development.buildInputDigest,a.buildInputDigest)
    assert.equal(a.development.taskInputDigest,a.taskInputDigest)
    assert.equal(a.development.commit,previous.commit)
    assert.equal(a.development.candidateDigest,previous.candidateDigest)
    if(row.arm!=='A'&&!a.development.passed){
     const replay=observe(run,files,task.dev,row.arm==='H')
     assert.ok(replay.evidence)
     failure={...replay.evidence,run:a.development.run}
    }
   }
  }
  if(row.blind)assert.equal(row.blind.commit,previous.commit)
  for(const b of [row.firstBlind,row.blind].filter(Boolean)){
   const a=row.attempts.find(x=>x.revision?.commit===b.commit)
   assert.ok(a?.development&&b.kind==='blind'&&a.taskInputDigest===b.taskInputDigest&&a.buildInputDigest===b.buildInputDigest)
  }
  for(const receipt of [...row.attempts.map(a=>a.development),row.blind,row.firstBlind?.run===row.blind?.run?null:row.firstBlind].filter(Boolean)){
   const suite=receipt.kind==='dev'?task.dev:task.hidden
   const got=verify(run,repo.read(receipt),suite,receipt.kind)
   for(const k of ['suiteDigest','verificationOutputDigest','passed','failed','violations'])assert.deepEqual(got[k],receipt[k])
   count++
  }
 }
 assert.equal(count,report.uniqueRuns)
 const replay={plan:locked,rows:report.rows,last,count}
 const path=join(root,'replayed.json')
 if(existsSync(path))assert.deepEqual(read(path),replay)
 else save(path,replay)
 console.log('REPLAY_OK',plan.mode,count)
}
