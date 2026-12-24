import {isDeepStrictEqual as equal} from 'node:util'
import {digest,modules} from '../../../packages/tally-engineering-business/v220.ts'
import {verify} from '../r5/repository.mjs'
import {link} from '../r5/bank.mjs'

export const contract='Pure JavaScript ES modules. policy exports default (row)=>boolean; service starts exactly with '+link+
 ' followed by newline and exports default (rows)=>result using accept. No other imports, mutation or I/O. Row: n integer, active boolean, key/owner/state/tenant strings, consent optional boolean.'
// Only pass this function public development cases. Do not place untrusted output text in a prompt.
export function observe(run,files,dev){
 let raw
 const result=verify((f,inputs)=>{raw=run(f,inputs);return raw},files,dev,'dev')
 if(result.passed)return {result}
 const evidence={kind:'dev',candidateDigest:digest(files),run:result.run,failed:result.failed,
  verificationOutputDigest:result.verificationOutputDigest,suiteDigest:result.suiteDigest}
 const mismatch=(scope,witness)=>({result,evidence:{...evidence,scope,witness}})
 if(!files[modules[1]].startsWith(link))return mismatch('service',{error:'REQUIRED_IMPORT',line:link})
 let got
 try{got=JSON.parse(raw)}catch{}
 if(!Array.isArray(got)||got.length!==dev.length)return mismatch('both',{error:'NO_EXECUTABLE_OUTPUT',check:'Check ESM syntax, default exports, import and return values.'})
 for(const [i,[rows,expected]] of dev.entries()){
  const actual=got[i]?.result?.policy
  if(!Array.isArray(actual)||actual.length!==rows.length)return mismatch('both',{error:'INVALID_RESULT_SHAPE'})
  const j=expected.policy.findIndex((v,j)=>v!==actual[j])
  if(j>=0)return mismatch('policy',{row:rows[j],expected:expected.policy[j],
    observed:typeof actual[j]==='boolean'?actual[j]:'NON_BOOLEAN',check:'Recheck every condition. Do not add implicit filters.'})
 }
 for(const [i,[rows,expected]] of dev.entries()){
  const actual=got[i]?.result?.service
  if(!equal(actual,expected.service))return mismatch('service',{rows,expected:expected.service,
   observed:typeof actual==='number'||typeof actual==='boolean'?actual:{type:Array.isArray(actual)?'array':typeof actual,length:Array.isArray(actual)?actual.length:null},
   check:'Policy decisions matched. Verify aggregation, order and empty input.'})
 }
 return mismatch('both',{error:'EXTRANEOUS_OUTPUT'})
}
