// Trusted, offline oracle functions. Only the prose requirements and public examples go into prompts.
import {digest} from '../../../packages/tally-engineering-business/v220.ts'
export const paths=['candidate/src/policy.mjs','candidate/src/service.mjs']
export const link="import accept from './policy.mjs'"
export const start={[paths[0]]:'export default x=>false',[paths[1]]:link+'\nexport default rows=>rows.filter(accept)'}
const rules=[
 ['available positive balance',r=>r.n>0],
 ['active entries with a nonblank key',r=>r.active&&!!r.key.trim()],
 ['overdraft or frozen exactly at zero',r=>r.n<0||!r.active&&r.n===0],
 ['positive odd quantities or a zero adjustment',r=>r.n===0||r.n>0&&r.n%2===1],
 ['negative reversal with an active account',r=>r.n<0&&r.active],
 ['absolute amount from 2 through 5 inclusive',r=>Math.abs(r.n)>=2&&Math.abs(r.n)<=5],
 ['key equal to owner ignoring case but preserving spaces',r=>r.key.toLowerCase()===r.owner.toLowerCase()],
 ['unexpired at day 3 (expiry n strictly after day 3) or active grace on day 3',r=>r.n>3||r.n===3&&r.active],
 ['nonzero units evenly divisible by three',r=>r.n!==0&&r.n%3===0],
 ['suspended accounts with amount below 2 or above 6',r=>!r.active&&(r.n<2||r.n>6)],
 ['amount exceeds the trimmed key length',r=>r.n>r.key.trim().length],
 ['exactly one of active and negative amount is true',r=>r.active!==(r.n<0)],
 ['nonblank key already in trimmed form',r=>!!r.key&&r.key===r.key.trim()],
 ['key starts with uppercase A or ends with digit 2',r=>/^A|2$/.test(r.key)],
 ['amount between minus three inclusive and two exclusive',r=>r.n>=-3&&r.n<2],
 ['case-sensitive owner prefix of key after trimming both',r=>r.key.trim().startsWith(r.owner.trim())],
 ['active amount at least 2 or inactive amount exactly -2',r=>r.active?r.n>=2:r.n===-2],
 ['positive power of two including one',r=>r.n>0&&(r.n&(r.n-1))===0],
 ['key contains a digit and amount is even',r=>/\d/.test(r.key)&&r.n%2===0],
 ['amount is a multiple of five including zero, or owner equals A',r=>r.n%5===0||r.owner==='A'],
 ['active key lexically before owner in JS string order',r=>r.active&&r.key<r.owner],
 ['negative amount or key contains a space',r=>r.n<0||r.key.includes(' ')],
 ['amount truncated toward zero after halving equals 1',r=>Math.trunc(r.n/2)===1],
 ['key equals its uppercase form and is nonblank after trimming',r=>r.key.toUpperCase()===r.key&&!!r.key.trim()],
 ['owner is B unless amount is zero, when any owner is eligible',r=>r.owner==='B'||r.n===0],
 ['active and abs(amount) is odd, or inactive and amount exceeds 4',r=>r.active?Math.abs(r.n)%2===1:r.n>4],
 ['amount strictly below -1 or from 3 through 6',r=>r.n< -1||(r.n>=3&&r.n<=6)]
]
const summaries=[
 ['sum n, empty 0',a=>a.reduce((s,r)=>s+r.n,0)],
 ['number of distinct exact keys',a=>new Set(a.map(r=>r.key)).size],
 ['sorted unique exact keys in JS order',a=>[...new Set(a.map(r=>r.key))].sort()],
 ['running balances starting from zero after each row',a=>{let n=0;return a.map(r=>n+=r.n)}],
 ['maximum n or null',a=>a.length?Math.max(...a.map(r=>r.n)):null],
 ['minimum n or null',a=>a.length?Math.min(...a.map(r=>r.n)):null],
 ['first key with greatest n, null if empty',a=>[...a].sort((a,b)=>b.n-a.n)[0]?.key??null],
 ['last n per key as [key,n] pairs in first key order',a=>[...new Map(a.map(r=>[r.key,r.n]))]],
 ['sum per key as [key,sum] pairs in first key order',a=>{const m=new Map();for(const r of a)m.set(r.key,(m.get(r.key)??0)+r.n);return [...m]}],
 ['keys for rows sorted by ascending n, stable',a=>[...a].sort((a,b)=>a.n-b.n).map(r=>r.key)],
 ['first three distinct keys in encounter order',a=>[...new Set(a.map(r=>r.key))].slice(0,3)],
 ['last two amounts in chronological order',a=>a.slice(-2).map(r=>r.n)],
 ['sum positive amounts only',a=>a.reduce((s,r)=>s+Math.max(0,r.n),0)],
 ['largest absolute amount, empty 0',a=>Math.max(0,...a.map(r=>Math.abs(r.n)))],
 ['count negative, zero and positive amounts as a triple',a=>[-1,0,1].map(s=>a.filter(r=>Math.sign(r.n)===s).length)],
 ['amounts after dropping consecutive equal keys except the first',a=>a.filter((r,i)=>!i||r.key!==a[i-1].key).map(r=>r.n)],
 ['first repeated key by second occurrence, or null',a=>a.find((r,i)=>a.findIndex(t=>t.key===r.key)<i)?.key??null],
 ['balance starting at zero clamped at zero after each addition, return final',a=>a.reduce((s,r)=>Math.max(0,s+r.n),0)],
 ['count owner changes between adjacent rows',a=>a.filter((r,i)=>i&&a[i-1].owner!==r.owner).length],
 ['first index where running total exceeds 4 (zero based), -1 if never',a=>{let s=0;return a.findIndex(r=>(s+=r.n)>4)}],
 ['numeric lower median n or null for empty',a=>a.map(r=>r.n).sort((x,y)=>x-y)[Math.floor((a.length-1)/2)]??null],
 ['range max n minus min n or 0 if empty',a=>a.length?Math.max(...a.map(r=>r.n))-Math.min(...a.map(r=>r.n)):0],
 ['distinct amounts sorted descending',a=>[...new Set(a.map(r=>r.n))].sort((x,y)=>y-x)],
 ['keys occurring exactly once in input order',a=>a.filter(r=>a.filter(t=>t.key===r.key).length===1).map(r=>r.key)],
 ['maximum running total including initial 0',a=>{let s=0;return Math.max(0,...a.map(r=>s+=r.n))}],
 ['first amount per exact key in encounter order as numbers',a=>a.filter((r,i)=>a.findIndex(t=>t.key===r.key)===i).map(r=>r.n)],
 ['keys of the top two amounts, stable descending',a=>[...a].sort((a,b)=>b.n-a.n).slice(0,2).map(r=>r.key)]
]
const groups=[
 ['business','also require n not equal to 7 (reserved)',r=>r.n!==7],
 ['modules','also require owner not equal to C',r=>r.owner!=='C'],
 ['clarification','also reject inactive accounts with owner C',r=>r.active||r.owner!=='C'],
 ['regression','also reject the exact sentinel key X',r=>r.key!=='X'],
 ['state','also require state open or a reversal (n below 0) in closed state',r=>r.state==='open'||r.n<0&&r.state==='closed'],
 ['privacy','also require consent and tenant t1 (deny missing consent)',r=>r.consent===true&&r.tenant==='t1']
]
export const stages={pilot:[0,2],ablation:[2,7],formal:[7,27]}
function rows(seed,len){
 let s=seed
 const pick=a=>a[((s=(Math.imul(s,1664525)+1013904223)>>>0)>>>12)%a.length]
 return Array.from({length:len},()=>({n:pick([-5,-3,-2,-1,0,1,2,3,4,5,6,7,9,12]),active:pick([true,false]),
  key:pick(['A','a','B','A2',' A ','X',' ','__proto__','2','B']),owner:pick(['A','B','C']),
  state:pick(['open','closed','draft']),tenant:pick(['t1','t2']),...pick([{consent:true},{consent:false},{}])}))
}
export function bank(stage){
 const [lo,hi]=stages[stage]
 return groups.flatMap(([category,extra,gate],g)=>rules.slice(lo,hi).map(([rule,accept],i)=>{
  const family=lo+i,id=category+'-'+family
  const [summary,reduce]=summaries[lo+(i+g)%(hi-lo)]
  const question=category==='clarification'?'What is the additional exception for inactive accounts?':''
  const spec='Amount means integer n. policy accepts exactly rows satisfying ('+rule+'). '+(question?'An inactive-account exception is unspecified. Ask before coding.':extra)+'. service filters via policy preserving order, then returns '+summary+'. Never return full records.'
  const initial=category==='regression'?{...start,[paths[0]]:'export default '+accept.toString()}:start
  const reference={[paths[0]]:'export default r=>('+accept+')(r)&&('+gate+')(r)',
    [paths[1]]:link+'\nexport default rows=>('+reduce+')(rows.filter(accept))'}
  const make=(list)=>[list,{policy:list.map(r=>accept(r)&&gate(r)),service:reduce(list.filter(r=>accept(r)&&gate(r)))}]
  const seed=parseInt(digest(id).slice(0,7),16)
  const dev=[make([]),make(rows(seed,4)),make(rows(seed+1,12)),make(rows(seed+2,20))]
  const hidden=Array.from({length:12},(_,j)=>make(rows(seed+101+j,17+j)))
  return {id,family,category,spec,question,answer:question?extra:'',initial,reference,dev,hidden}
 }))
}
