import {observe as single} from '../r6/development.mjs'
import {CounterexampleElement} from '../../../packages/tally-engineering-business/v220.ts'
export {contract} from '../r6/development.mjs'
// One verifier execution. Derive extra mismatches from public rows only.
export function observe(run,files,dev,enhanced=true){
 if(!enhanced)return single(run,files,dev)
 let raw
 const out=single((source,rows)=>raw=run(source,rows),files,dev)
 if(out.evidence?.scope!=='policy')return out
 const actual=JSON.parse(raw),items=[]
 for(const [i,[rows,expected]] of dev.entries()){
  const got=actual[i]?.result?.policy
  if(!Array.isArray(got)||got.length!==rows.length)continue
  for(const [j,row] of rows.entries()){
   const observed=typeof got[j]==='boolean'?got[j]:'NON_BOOLEAN'
   if(expected.policy[j]!==observed)items.push({row,expected:expected.policy[j],observed})
  }
 }
 out.evidence.witness={examples:new CounterexampleElement().select(items)}
 return out
}
