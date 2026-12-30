import type {Store} from '../storage/index.ts'
import {targetKey,type TaskKey} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {StageProof} from '../../../../packages/tally-engineering-business/v220.ts'

// Every later attempt supersedes prior evidence, even while pending or failed.
export type RunProof=StageProof&{businessDigest?:string,baseInputDigest?:string,correctionUsed?:boolean,instruction:string,output:string,inputDigest:string,requestId:string}
export function latestProof(store:Store,key:TaskKey):RunProof|null{
 const row=store.select<{body:string}>(`SELECT r.body FROM dispatch_requests r
  JOIN chat_outbox o ON o.request=r.id JOIN chat_thread t ON t.id=o.thread
  WHERE t.target_key=? ORDER BY r.rowid DESC LIMIT 1`,[targetKey({kind:'TASK',key})],1)[0]
 if(!row)return null
 const data=JSON.parse(row.body)
 return data.proof?{...data.proof,state:data.state,requestId:data.id}:null
}

// Context for a corrective prompt only. Never use this historical build for stage exit.
export function lastBuildForRepair(store:Store,key:TaskKey,plan:string):RunProof|null{
 if(key.phase!=='implementation'||key.taskId!=='D1')return null
 const row=store.select<{body:string}>(`SELECT r.body FROM dispatch_requests r
  JOIN chat_outbox o ON o.request=r.id JOIN chat_thread t ON t.id=o.thread
  WHERE t.target_key=? AND json_extract(r.body,'$.state')='CHANGED'
   AND json_extract(r.body,'$.proof.plan')=? ORDER BY r.rowid DESC LIMIT 1`,
  [targetKey({kind:'TASK',key}),plan],1)[0]
 if(!row)return null
 const data=JSON.parse(row.body)
 return {...data.proof,state:data.state,requestId:data.id}
}

export {reserveVerifierRun} from '../dispatch/verifier-runs.ts'
