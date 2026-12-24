import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {digest} from '../../../packages/tally-engineering-business/v220.ts'

// Attribute a request once. A malformed reply to a repair remains a repair
// request; the next bounded protocol correction has its own bucket.
export function metrics(rows){
 const tokens={ask:0,draft:0,repair:0,correction:0}
 const calls={...tokens}
 let opportunities=0,retried=0,recovered=0,sameTree=0,changed=0,unsubmitted=0
 const timing={prepare:0,model:0,parse:0,git:0,verify:0}
 for(const row of rows){
  let last,correct=false,retry=false
  for(const key of Object.keys(timing))timing[key]+=row.time[key]
  for(const a of row.attempts){
   const kind=correct?'correction':a.code==='CLARIFICATION'?'ask':last&&!last.passed?'repair':'draft'
   tokens[kind]+=a.input+a.output
   calls[kind]++
   if(kind==='repair')retry=true
   if(last&&a.revision){
    if(a.revision.tree===last.tree)sameTree++
    else changed++
   }
   if(a.development)last=a.development
   correct=!['READY','CLARIFICATION'].includes(a.code)
  }
  if(row.attempts.some(a=>a.development&&!a.development.passed))opportunities++
  if(retry){retried++;if(row.passed)recovered++}
  if(!row.blind)unsubmitted++
 }
 assert.equal(Object.values(tokens).reduce((a,b)=>a+b,0),rows.reduce((s,r)=>s+r.input+r.output,0))
 return {tokens,calls,opportunities,retried,recovered,rate:retried?recovered/retried:null,
  sameTree,changed,unsubmitted,timing,duplicateStops:rows.filter(r=>r.status==='NO_PROGRESS'&&
   r.attempts.at(-1)?.code==='READY'&&!r.attempts.at(-1)?.revision).length}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const {rows,report,plan}=JSON.parse(readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,''))
 assert.equal(digest(rows),report.rows)
 assert.deepEqual(rows.map(r=>r.key),plan.jobs.map(j=>[j.id,j.round,j.arm].join('_')))
 console.log(JSON.stringify(Object.fromEntries(plan.arms.map(k=>[k,metrics(rows.filter(r=>r.arm===k))])),null,2))
}
