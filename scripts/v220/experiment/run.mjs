import {mkdirSync,writeFileSync,appendFileSync,readFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash,randomUUID} from 'node:crypto'
import {sources} from './fixtures.mjs'
import {cases} from './cases.mjs'
import {CandidateAgent,starter,sandbox,fixtureRunner} from './agent.mjs'
import {provider} from './provider.mjs'
import {EngineeringWorkflowElement,ProjectPlanElement,proposePhase,digest} from '../../../packages/tally-engineering-business/v220.ts'

const instruction='Implement candidate/patch as one standalone JavaScript ES module exporting a synchronous default function solve(input). No dependencies, I/O, Markdown or test harness. Put the entire source in deliverable.'
const architecture='One pure function. Input and output are JSON values. The host owns execution and compares exact JSON results. Do not mutate input.'
const limit=2048
function workflow(task){
 const args=new ProjectPlanElement({projectId:'experiment',versionId:'v1',requirements:[task.spec],revision:digest(task.spec)})
 const ref={kind:'report',refId:'design',label:'Architecture',origin:'host',mediaType:'application/json',digest:digest(architecture)}
 return proposePhase(...args.plan('implementation',[{kind:'architecture',verified:true,ref}])).actions[0]
}
export function summarize(rows,ids){
 if(rows.length!==2*ids.length||!ids.length||new Set(ids).size!==ids.length)throw Error('INCOMPLETE')
 const arms=['direct','tally']
 let wins=0,losses=0
 for(const id of ids){
  const pair=arms.map(arm=>{
   const matches=rows.filter(r=>r.id===id&&r.arm===arm)
   if(matches.length!==1)throw Error('MISSING_PAIR')
   return matches[0]
  })
  const [a,b]=pair
  if(a.contract!==b.contract||a.initial.tree!==b.initial.tree||a.model!==b.model)throw Error('UNPAIRED')
  if(!a.first&&b.first)wins++
  if(a.first&&!b.first)losses++
 }
 const out={pairs:ids.length,wins,losses,ties:ids.length-wins-losses,firstDelta:(wins-losses)/ids.length}
 for(const arm of arms){
  const group=rows.filter(r=>r.arm===arm)
  const mean=f=>group.reduce((s,x)=>s+Number(f(x)),0)/group.length
  out[arm]={first:mean(r=>r.first),final:mean(r=>r.final),meanRepair:mean(r=>r.attempts.length-1),
   meanInputTokens:mean(r=>r.input),meanOutputTokens:mean(r=>r.output),meanMs:mean(r=>r.ms),
   totalInputTokens:group.reduce((s,r)=>s+r.input,0),totalOutputTokens:group.reduce((s,r)=>s+r.output,0),
   failedChecksFirst:group.reduce((s,r)=>s+(r.attempts[0].commit?r.attempts[0].failed.length:0),0),
   invalidFirst:group.filter(r=>!r.attempts[0].commit).length}
 }
 return out
}
async function trial(root,task,id,arm,generate,run,log){
 const agent=new CandidateAgent(join(root,id+'-'+arm),run)
 const contract=digest(task)
 const row={id,arm,contract,initial:agent.initial,attempts:[],input:0,output:0,ms:0}
 const common={instruction,architecture,spec:task.spec,examples:task.examples,starter}
 const action=workflow(task)
 let previous,priorCode,priorPrompt,format
 for(let n=1;n<=2;n++){
  const attempt={n}
  const call=async prompt=>{
   attempt.prompt=digest(prompt)
   if(attempt.prompt===priorPrompt)throw Error('NO_PROGRESS')
   log({event:'dispatch',id,arm,n,prompt:attempt.prompt})
   const res=await generate(prompt)
   row.model=res.model
   row.input+=res.input;row.output+=res.output
   attempt.response=digest(res.content)
   attempt.input=res.input;attempt.output=res.output
   return res.content
  }
  const started=performance.now()
  let code
  const failure=previous?.commit?{candidate:previous.source,report:digest(previous),failed:previous.failed,
   observed:'Independent checks failed',reproduction:'Run the public examples and check boundary cases.'}:undefined
  if(arm==='direct'){
   const raw=await call(JSON.stringify({...common,response:'Return JSON { "deliverable": "source code" }',
    priorCode,failure,format}))
   try{code=JSON.parse(raw)?.deliverable}catch{}
  }else{
   const wf=new EngineeringWorkflowElement(call)
   const result=await wf.run({action,requirements:[task.spec],instruction:JSON.stringify(common),
    upstream:[architecture,...(priorCode?[priorCode]:[])],failure,previousInput:priorPrompt,
    ...(format?{correction:{previousInput:priorPrompt,report:digest(previous),diagnostic:format}}:{})})
   if(result.status==='UNKNOWN'||result.status==='REJECT')throw Error('WORKFLOW_INCOMPLETE')
   if(result.status==='COMPLETE')code=JSON.parse(result.value.content).deliverable
   else if(result.status==='ASK')attempt.stop='ASK'
   else format=result.reason.message
  }
  if(typeof code==='string'&&code.trim()&&code.length<=16384){
   Object.assign(attempt,agent.verify(code,task,n))
   priorCode=code
  }else{
   format=format??'INVALID_PROPOSAL'
   Object.assign(attempt,{passed:false,failed:[attempt.stop??format]})
  }
  attempt.ms=Math.round(performance.now()-started)
  row.ms+=attempt.ms
  row.attempts.push(attempt)
  log({event:'observation',id,arm,...attempt})
  if(attempt.passed||attempt.stop)break
  previous=attempt;priorPrompt=attempt.prompt
 }
 row.first=row.attempts[0].passed
 row.final=row.attempts.at(-1).passed
 return row
}
export async function experiment({root,config,generate,run,selected=cases}){
 mkdirSync(root,{mode:0o700})
 const save=(file,value)=>writeFileSync(join(root,file),JSON.stringify(value,null,2)+'\n',{flag:'wx'})
 const ids=selected.map(t=>t.id)
 const order=ids.map((id,i)=>({id,arms:(i+config.seed)%2?['tally','direct']:['direct','tally']}))
 const manifest={schema:1,run:randomUUID(),config,order,cases:digest(selected),starter:digest(starter),
  architecture:digest(architecture),maxCalls:4*ids.length,limit,versions:process.versions.node,
  files:['cases.mjs','agent.mjs','run.mjs','provider.mjs','verify.mjs','fixtures.mjs'].map(name=>[name,createHash('sha256').update(readFileSync(new URL(name,import.meta.url))).digest('hex')])}
 save('plan.json',manifest)
 const rows=[]
 let last=digest(manifest),actual
 const log=event=>{
  const entry={...event,previous:last}
  last=digest(entry)
  appendFileSync(join(root,'events.jsonl'),JSON.stringify({...entry,hash:last})+'\n')
 }
 try{
  const controlled=async prompt=>{
   const result=await generate(prompt)
   actual??=result.model
   if(actual!==result.model)throw Error('MODEL_CHANGED')
   return result
  }
  for(const {id,arms} of order)for(const arm of arms){
   const row=await trial(root,selected.find(t=>t.id===id),id,arm,controlled,run,log)
   rows.push(row)
   save(id+'-'+arm+'.json',row)
  }
  const report={mode:config.mode,model:actual,plan:digest(manifest),last,...summarize(rows,ids)}
  save('report.json',report)
  return report
 }catch{
  save('incomplete.json',{state:'INCOMPLETE',completed:rows.length,last})
  throw Error('INCOMPLETE: check provider, model consistency, sandbox and Git. Do not discard failed runs.')
 }
}
export function fixture(prompt){
 const p=JSON.parse(prompt)
 const code=sources[cases.find(t=>t.spec===(p.spec??p.requirements[0])).id]
 const answer={deliverable:p.failure||p.repair?code:starter}
 if(p.engineering){
  const ids=p.engineering.node.criteria
  Object.assign(answer,{questions:[],coverage:ids,risks:[],checks:ids.map(id=>({id,change:'stock',negativeTest:'reject overdraft',regressionTest:'accept positive'}))})
 }
 return {model:'fixture-only',content:JSON.stringify(answer),input:0,output:0}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [mode,path]=process.argv.slice(2)
 if(process.versions.node.split('.')[0]!=='24'||!path||!['fixture','live'].includes(mode))throw Error('usage: node scripts/v220/experiment/run.mjs fixture|live NEW_DIRECTORY')
 const root=resolve(path),e=process.env
 if(mode==='fixture'){
  console.log(await experiment({root,config:{mode,seed:0},generate:fixture,run:fixtureRunner}))
 }else{
  if(e.TALLY_R4_CONFIRM!=='24'||!['0','1'].includes(e.TALLY_R4_SEED))throw Error('EXPLICIT_BUDGET_AND_SEED_REQUIRED')
  const config={mode,model:e.TALLY_R4_MODEL,endpoint:e.TALLY_R4_URL,image:e.TALLY_R4_IMAGE,seed:Number(e.TALLY_R4_SEED)}
  const generate=provider({...config,key:e.TALLY_R4_KEY,limit})
  console.log(await experiment({root,config,generate,run:sandbox(config.image)}))
 }
}
