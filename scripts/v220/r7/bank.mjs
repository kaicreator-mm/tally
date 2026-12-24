// The scorer is handwritten independently of the constraint parser.
// Both public and held-out arrays are fixed before dispatch.
import {paths,link,start} from '../r5/bank.mjs'
import {digest} from '../../../packages/tally-engineering-business/v220.ts'
export {paths}
const cases=[
 ['reserve','n >= 3 AND n != 8',r=>r.n>=3&&r.n!==8,'sum n',a=>a.reduce((s,r)=>s+r.n,0)],
 ['permit','consent = true AND tenant != t2 OR owner = B AND state = open',
  r=>r.consent===true&&r.tenant!=='t2'||r.owner==='B'&&r.state==='open','count rows',a=>a.length],
 ['refund','n < 0 AND state = closed OR n = 0 AND active = false',
  r=>r.n<0&&r.state==='closed'||r.n===0&&!r.active,'sum absolute n',a=>a.reduce((s,r)=>s+Math.abs(r.n),0)],
 ['route','owner = C AND active = true OR tenant = t1 AND n > 2',
  r=>r.owner==='C'&&r.active||r.tenant==='t1'&&r.n>2,'count distinct owners',a=>new Set(a.map(r=>r.owner)).size],
 ['queue','state != draft AND n <= 4 AND key != X',
  r=>r.state!=='draft'&&r.n<=4&&r.key!=='X','last n or zero if empty',a=>a.at(-1)?.n??0],
 ['flag','consent != true',r=>r.consent!==true,'count distinct exact keys',a=>new Set(a.map(r=>r.key)).size],
 ['waive','active = true AND n >= 0',r=>r.active?r.n>=0:r.owner==='A'&&r.n===2,
  'first n or zero if empty',a=>a[0]?.n??0,'active = false AND owner = A AND n = 2'],
 ['renew','active = true AND state = open',r=>r.active?r.state==='open':r.tenant==='t2'&&r.consent===true,
  'count rows with n below zero',a=>a.filter(r=>r.n<0).length,'active = false AND tenant = t2 AND consent = true']
]
function sample(seed,length){
 let state=parseInt(digest(seed).slice(0,8),16)
 function pick(a){
  state=(Math.imul(1664525,state)+1013904223)>>>0
  return a[Math.floor(state/4294967296*a.length)]
 }
 return Array.from({length},()=>({n:pick([-4,-1,0,1,2,3,4,5,7,8,9]),owner:pick(['A','B','C']),
  key:pick(['','X','K','k',' X']),active:pick([true,false]),state:pick(['draft','open','closed']),
  tenant:pick(['t1','t2']),...pick([{consent:true},{consent:false},{}])}))
}
export function bank(stage){
 if(!['pilot','ablation'].includes(stage))throw Error('INVALID_STAGE')
 return cases.map(([name,rule,accept,label,reduce,extra],family)=>{
  const id=name+'-'+family
  const question=extra?'What is the additional exception for inactive accounts?':''
  const answer=extra?'Also accept iff '+extra+'.':''
  const spec='Accept iff '+rule+'. '+(extra?'Ask for the additional inactive account exception before coding. ':'')+
   'AND precedes OR. A missing consent differs from both booleans. No implicit filters. Filter via policy in input order and return '+label+'.'
  const reference={[paths[0]]:'export default '+accept.toString(),
   [paths[1]]:link+'\nexport default rows=>('+reduce+')(rows.filter(accept))'}
  const make=rows=>[rows,{policy:rows.map(accept),service:reduce(rows.filter(accept))}]
  const suite=(label,sizes)=>sizes.map((n,i)=>make(sample([id,label,i],n)))
  return {id,family,spec,answer,question,initial:start,reference,dev:suite('dev',[0,4,24,48]),
   hidden:suite('heldout',Array.from({length:12},(_,i)=>24+i))}
 })
}
