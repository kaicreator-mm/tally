import {metrics} from './metrics.mjs'
import assert from 'node:assert/strict'
import {digest} from '../../../packages/tally-engineering-business/v220.ts'
const sum=a=>a.reduce((n,x)=>n+x,0)
const mean=a=>a.length?sum(a)/a.length:null
const rate=(a,f)=>mean(a.map(x=>Number(f(x))))
const quantile=(a,p)=>[...a].sort((x,y)=>x-y)[Math.ceil(p*a.length)-1]
function compare(rows,first,second){
 const deltas=new Map()
 let wins=0,losses=0,ties=0
 const idx=new Map(rows.map(x=>[x.key,x]))
 for(const a of rows.filter(x=>x.arm===first)){
  const b=idx.get(a.id+'_'+a.round+'_'+second)
  assert.ok(b&&a.initial.tree===b.initial.tree&&a.contract===b.contract&&a.forkOf===b.forkOf,'UNPAIRED')
  const delta=Number(a.passed)-Number(b.passed)
  if(delta>0)wins++
  else if(delta<0)losses++
  else ties++
  const key=a.id.split('-').at(-1)
  if(!deltas.has(key))deltas.set(key,[])
  deltas.get(key).push(delta)
 }
 const clusters=[...deltas.values()].map(a=>({value:sum(a),n:a.length}))
 if(!clusters.length)return {status:'NOT_ESTIMABLE'}
 const delta=(wins-losses)/(wins+losses+ties)
 let seed=71
 const boot=Array.from({length:10000},()=>{
  let s=0,n=0
  for(let i=0;i<clusters.length;i++){
   const c=clusters[Math.floor(((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)*clusters.length)]
   s+=c.value;n+=c.n
  }
  return s/n
 })
 return {delta,wins,losses,ties,families:clusters.length,interval95:clusters.length<2?null:[quantile(boot,.025),quantile(boot,.975)]}
}
export function analyze(plan,rows){
 assert.deepEqual(rows.map(r=>r.key),plan.jobs.map(j=>[j.id,j.round,j.arm].join('_')))
 const runs=new Set(),stats={}
 for(const row of rows){
  assert.equal(row.key,[row.id,row.round,row.arm].join('_'))
  assert.equal(row.input,sum(row.attempts.map(a=>a.input)))
  assert.equal(row.output,sum(row.attempts.map(a=>a.output)))
  assert.ok(row.attempts.length<=plan.budget.calls&&row.input<=plan.budget.input&&row.output<=plan.budget.output,'CAP')
  assert.ok(row.attempts.every((a,i)=>a.n===i+1&&a.key===row.key&&a.output<=2048),'ATTEMPT_ORDER')
  if(row.firstBlind&&row.firstBlind.run===row.blind?.run)assert.deepEqual(row.firstBlind,row.blind)
  assert.ok(Number.isFinite(row.wallMs)&&row.wallMs>=row.elapsed,'INVALID_WALL_TIME')
  const first=row.attempts.find(a=>a.development)
  assert.equal(first?.revision.commit,row.firstBlind?.commit)
  const last=row.attempts.filter(a=>a.development).at(-1)
  assert.equal(row.passed,!!(row.blind?.passed&&last.development.passed))
  if(row.blind)assert.equal(row.blind.commit,last.revision.commit)
  for(const a of row.attempts)assert.equal(a.model,plan.actual)
  for(const receipt of [...row.attempts.map(a=>a.development),row.blind,row.firstBlind?.run===row.blind?.run?null:row.firstBlind].filter(Boolean)){
   assert.ok(receipt.run&&!runs.has(receipt.run),'REPLAYED_RUN')
   runs.add(receipt.run)
  }
 }
 for(const arm of plan.arms){
  const a=rows.filter(r=>r.arm===arm)
  if(!a.length)continue
  const successes=a.filter(x=>x.passed).length
  const input=sum(a.map(x=>x.input)),output=sum(a.map(x=>x.output))
  const attempts=a.flatMap(x=>x.attempts)
  stats[arm]={wallIncludingBlind:{mean:mean(a.map(r=>r.wallMs)),p95:quantile(a.map(r=>r.wallMs),.95)},
   accounting:metrics(a),n:a.length,successes,final:successes/a.length,
   firstDev:rate(a,r=>!!r.attempts.find(t=>t.development)?.development.passed),
   firstComplete:rate(a,r=>!!r.firstBlind),
   firstBlindPass:rate(a,r=>!!r.firstBlind?.passed),
   firstAttemptComplete:rate(a,r=>!!r.attempts[0]?.development),
   invalid:attempts.filter(t=>!['READY','CLARIFICATION'].includes(t.code)).length,
   repeatedQuestion:attempts.filter(t=>t.code==='ALREADY_ANSWERED').length,
   corrections:attempts.filter(t=>t.correctionOf).length,
   noProgress:a.filter(r=>r.status==='NO_PROGRESS').length,
   semanticRetries:a.filter(r=>r.attempts.some((t,i)=>i>0&&r.attempts.slice(0,i).some(p=>p.development&&!p.development.passed))).length,
   semanticWins:a.filter(r=>r.passed&&r.attempts.some(t=>t.development&&!t.development.passed)).length,asked:attempts.filter(t=>t.code==='CLARIFICATION').length,
   overAllowed:a.filter(r=>r.blind?.violations.length).length,
   input,output,calls:attempts.length,tokenPerSuccess:successes&&plan.mode==='live'?(input+output)/successes:null,
   msPerSuccess:successes?sum(a.map(x=>x.elapsed))/successes:null,
   median:quantile(a.map(x=>x.elapsed),.5),p95:quantile(a.map(x=>x.elapsed),.95)}
 }
 const contrasts={'H:G':compare(rows,'H','G')}
 if(plan.arms.includes('A')){
  contrasts['H:A']=compare(rows,'H','A')
  contrasts['G:A']=compare(rows,'G','A')
 }
 if(plan.arms.includes('B')){
  contrasts['H:B']=compare(rows,'H','B')
  contrasts['B:G']=compare(rows,'B','G')
 }
 const status=plan.mode==='fixture'?'NOT_LIVE':'EXPLORATORY'
 return {plan:digest(plan),status,stats,contrasts,uniqueRuns:runs.size,cash:'UNKNOWN',
   note:'Synthetic two-module tasks. Bootstrap clusters by policy family. Rounds share tasks. Cluster intervals are descriptive only.'}
}
