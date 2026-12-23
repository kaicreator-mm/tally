import {mkdirSync,writeFileSync,readFileSync,appendFileSync,existsSync,readdirSync,openSync,closeSync,unlinkSync,renameSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {QualityExperimentElement,digest} from '../../../packages/tally-engineering-business/v220.ts'
import {bank,paths} from './bank.mjs'
import {fixture,docker,Repository,verify} from './repository.mjs'
import {trajectory,keyOf,caps,forkCaps} from './trajectory.mjs'
import {analyze} from './analysis.mjs'

const [command,dir,stage,mode,source]=process.argv.slice(2)
assert.ok(dir&&['plan','run','replay','preflight','export'].includes(command),'study.mjs plan|run|replay|preflight|export DIR [pilot|ablation|formal|repair fixture|live [formalDir]]')
const root=resolve(dir),env=process.env
const read=p=>JSON.parse(readFileSync(p,'utf8'))
const save=(p,o)=>writeFileSync(p,JSON.stringify(o,null,2)+'\n',{flag:'wx',mode:0o600})
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex')
const here=fileURLToPath(new URL('.',import.meta.url))
const scripts=Object.fromEntries([...readdirSync(here).filter(x=>x.endsWith('.mjs')),'../experiment/agent.mjs',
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
function forks(path,mode){
 const {plan,rows,report}=loadRows(path)
 assert.ok(plan.stage==='formal'&&plan.mode===mode)
 const selected=new Map()
 for(const row of rows)if(row.arm==='A'&&!selected.has(row.id)){
  const receipt=row.attempts.find(a=>a.development)?.development
  if(receipt&&!receipt.passed)selected.set(row.id,{receipt,key:row.key,answerDigest:row.answerDigest})
 }
 return {selected,parent:digest(report)}
}
function createPlan(stage,mode,source,config){
 const live=mode==='live'
 assert.ok(live||mode==='fixture')
 const {model,actual,image,endpoint,seed}=config
 if(live){
  const url=new URL(endpoint)
  assert.ok(url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash&&model&&actual&&actual!=='FIXTURE'&&/^sha256:[0-9a-f]{64}$/.test(image))
 }
 const arms={pilot:['A','F'],ablation:[...'ABCDEF'],formal:['A','C','F'],repair:['plain','guided']}[stage]
 assert.ok(arms)
 const tasks=bank(stage==='repair'?'formal':stage)
 let ids=tasks.map(t=>t.id),parent=null
 if(stage==='repair'){
  const f=forks(source,mode)
  ids=[...f.selected.keys()];parent=f.parent
  const original=read(join(source,'plan.json'))
  for(const k of ['model','actual','image','endpoint','cases','scripts'])assert.deepEqual(original[k],({model,actual,image,endpoint,cases:digest(tasks),scripts})[k])
 }
 const jobs=ids.length?new QualityExperimentElement().schedule(ids,arms,stage==='formal'?3:1,seed):[]
 const budget=stage==='repair'?forkCaps:caps
 return {schema:5,stage,mode,source:source??null,parent,scripts,...config,node:process.versions.node,
  cases:digest(tasks),arms,jobs,budget,maxCalls:jobs.length*budget.calls,maxInput:jobs.length*budget.input,maxOutput:jobs.length*budget.output}
}
if(command==='plan'){
 const config=mode==='live'?{model:env.TALLY_R5_MODEL,actual:env.TALLY_R5_ACTUAL,image:env.TALLY_R5_IMAGE,endpoint:env.TALLY_R5_URL,seed:env.TALLY_R5_SEED||'tally-5'}:
 {model:'FIXTURE',actual:'FIXTURE',image:null,endpoint:null,seed:'tally-5'}
 const plan=createPlan(stage,mode,stage==='repair'?resolve(source):null,config)
 mkdirSync(root,{mode:0o700})
 save(planFile,plan)
 console.log({plan:digest(plan),jobs:plan.jobs.length,maxCalls:plan.maxCalls,maxInput:plan.maxInput,maxOutput:plan.maxOutput})
 process.exit(0)
}
const plan=read(planFile)
const {model,actual,image,endpoint,seed}=plan
assert.deepEqual(plan,createPlan(plan.stage,plan.mode,plan.source,{model,actual,image,endpoint,seed}))
const live=plan.mode==='live'
const tasks=bank(plan.stage==='repair'?'formal':plan.stage)
const cases=new Map(tasks.map(t=>[t.id,t]))
const locked=digest(plan)
if(live&&command==='run'){
 assert.equal(env.TALLY_R5_APPROVED_PLAN,locked,'PLAN_NOT_APPROVED')
 assert.ok(env.TALLY_R5_KEY&&env.TALLY_R5_URL===endpoint&&env.TALLY_R5_MODEL===model,'PROVIDER_CONFIG')
}
const isolated=live&&command!=='export'?docker(image):null
const runner=t=>isolated??fixture(t)
if(command==='preflight'){
 for(const t of tasks){
  const run=runner(t)
  const suite=[...t.dev,...t.hidden]
  assert.ok(verify(run,t.reference,suite,'check').passed,t.id)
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
  headers:{'Content-Type':'application/json',Authorization:'Bearer '+env.TALLY_R5_KEY},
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
 for(const r of rows)auditEvents(r)
 return {...analyze(plan,rows),rows:digest(rows),last,calls}
}
const parents=plan.source?forks(plan.source,plan.mode).selected:null
function parent(task){
 if(!parents)return
 const {key,receipt,answerDigest}=parents.get(task.id)
 const files=new Repository(join(plan.source,key),false).read(receipt)
 assert.equal(answerDigest,digest(task.answer))
 return {files,receipt,answer:task.answer}
}
if(command==='run'){
 assert.ok(!existsSync(reportFile),'ALREADY_COMPLETE')
 assert.equal(read(join(root,'preflight.json')).plan,locked)
 const lock=join(root,'writer.lock')
 closeSync(openSync(lock,'wx'))
 try{
  const rows=[]
  for(const job of plan.jobs){
   const key=keyOf(job),task=cases.get(job.id),file=join(root,key+'.json')
   if(completed.has(key)){
    const row=read(file)
    assert.equal(digest(row),completed.get(key))
    rows.push(row);continue
   }
   if(started.has(key)||existsSync(join(root,key)))throw Error('RECONCILE_UNCERTAIN_JOB')
   const row=await trajectory({root,task,job,generate:live?generate:null,run:runner(task),log,base:parent(task)})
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
  const {source,endpoint,...safe}=plan
  save(join(root,'summary.json'),{plan:safe,report,rows})
  process.exit(0)
 }
 let count=0
 for(const row of rows){
  const task=cases.get(row.id),repo=new Repository(join(root,row.key),false)
  const base=parent(task)
  assert.equal(row.forkOf,base?.receipt.run??null)
  assert.equal(row.contract,digest(task))
  assert.deepEqual(repo.read(row.initial),base?.files??task.initial)
  let previous=row.initial
  const run=runner(task)
  for(const a of row.attempts)if(a.revision){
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
   }
  }
  if(row.blind)assert.equal(row.blind.commit,previous.commit)
  for(const receipt of [...row.attempts.map(a=>a.development),row.blind,row.firstBlind?.run===row.blind?.run?null:row.firstBlind].filter(Boolean)){
   const suite=receipt.kind==='dev'?task.dev:task.hidden
   const got=verify(run,repo.read(receipt),suite,receipt.kind)
   for(const k of ['suiteDigest','verificationOutputDigest','passed','failed','violations'])assert.deepEqual(got[k],receipt[k])
   count++
  }
 }
 console.log('REPLAY_OK',plan.mode,count)
}
