// Paired analysis only. Observations must come from an independent test operator.
// This is neither a source of acceptance receipts nor a live model runner.
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {strict as assert} from 'node:assert'

const fraction=(n,d)=>d?n/d:null
const text=v=>typeof v==='string'&&v.trim().length>0
export function compare({cases,rows}){
 assert.ok(Array.isArray(cases)&&cases.length&&cases.every(text)&&new Set(cases).size===cases.length,'registered cases required')
 const groups={direct:[],tally:[]}
 const used=new Set()
 for(const item of rows){
  assert.ok(cases.includes(item.caseId)&&Object.hasOwn(groups,item.arm),'unregistered observation')
  assert.ok([item.model,item.environment,item.initialTree,item.budget,item.contract,item.verifier,item.builder,item.receipt].every(text))
  assert.notEqual(item.verifier.trim().toLowerCase(),item.builder.trim().toLowerCase(),'no self review')
  assert.ok(!used.has(item.receipt),'reused receipt')
  used.add(item.receipt)
  assert.ok([true,false,null].includes(item.first)&&typeof item.final==='boolean')
  assert.ok([item.rework,item.defects].every(n=>Number.isSafeInteger(n)&&n>=0))
  assert.ok([item.cost,item.humanMinutes].every(n=>Number.isFinite(n)&&n>=0))
  groups[item.arm].push(item)
 }
 let wins=0,losses=0,comparable=0
 for(const id of cases){
  const [a,b]=Object.values(groups).map(g=>{
   const matches=g.filter(r=>r.caseId===id)
   assert.equal(matches.length,1,'missing or duplicate observation: '+id)
   return matches[0]
  })
  for(const f of ['model','environment','initialTree','budget','contract'])assert.equal(a[f],b[f],'different '+f)
  if(a.first!==null&&b.first!==null){
   comparable++
   if(a.first&&!b.first)losses++
   if(!a.first&&b.first)wins++
  }
 }
 function summarize(group){
  const n=group.length,observed=group.filter(x=>x.first!==null)
  const mean=k=>group.reduce((s,x)=>s+x[k],0)/n
  return {n,observable:observed.length/n,unknown:n-observed.length,
   firstAmongObserved:fraction(observed.filter(x=>x.first).length,observed.length),
   final:group.filter(x=>x.final).length/n,meanRework:mean('rework'),meanDefects:mean('defects'),
   meanCost:mean('cost'),meanHumanMinutes:mean('humanMinutes')}
 }
 return {direct:summarize(groups.direct),tally:summarize(groups.tally),
  pairedFirst:{comparable,wins,losses,delta:fraction(wins-losses,comparable)}}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const dataset=JSON.parse(readFileSync(process.argv[2],'utf8'))
 console.log(JSON.stringify(compare(dataset),null,2))
}
