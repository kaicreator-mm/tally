import type {Store} from '../storage/index.ts'
import {targetKey,type TaskKey} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {StageProof} from '../../../../packages/tally-engineering-business/v220.ts'

// Every later attempt supersedes prior evidence, even while pending or failed.
export type RunProof=StageProof&{instruction:string,output:string,inputDigest:string,requestId:string}
export function latestProof(store:Store,key:TaskKey):RunProof|null{
 const row=store.select<{body:string}>(`SELECT r.body FROM dispatch_requests r
  JOIN chat_outbox o ON o.request=r.id JOIN chat_thread t ON t.id=o.thread
  WHERE t.target_key=? ORDER BY r.rowid DESC LIMIT 1`,[targetKey({kind:'TASK',key})],1)[0]
 if(!row)return null
 const data=JSON.parse(row.body)
 return data.proof?{...data.proof,state:data.state,requestId:data.id}:null
}
