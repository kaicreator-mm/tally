import type {Attempt} from '../../../../../packages/tally-contracts/src/extensions.ts'
import {runEffect} from '../../../../../packages/tally-contracts/src/r11/run.ts'
import type {Store} from '../../storage/store.ts'
import {Refusal} from '../../ports/index.ts'
import {executeOnce,type WorkerPort} from '../state.ts'
import {markAttemptFailedWithoutWorker,markWorkerFailed,workerOf} from './worker.ts'

// Recovery never allocates a new attempt: executeOnce reads the durable effect and observes first.
export function recoverWorker(db:Store,a:Attempt,port:WorkerPort,authorize:()=>Promise<unknown>){
 return executeOnce(db,a,port,authorize)
}

// Only an OS-confirmed exit or a confirmed non-launch may release the old device epoch and make
// nextAttempt advance. Authorization is rechecked around the reconciliation observation.
export async function confirmWorkerFailure(db:Store,a:Attempt,port:WorkerPort,authorize:()=>Promise<unknown>=async()=>{}){
 if(!port.confirmExit)throw new Refusal(409,'CONFLICT')
 await authorize()
 const effect=runEffect(a)
 if(!workerOf(db,effect)){
  await authorize()
  return markAttemptFailedWithoutWorker(db,effect,Date.now(),{reason:'NO_WORKER_ROW'})
 }
 const confirmed=await port.confirmExit(effect)
 if(!confirmed)return false
 await authorize()
 return markWorkerFailed(db,effect,Date.now(),{reconciled:true})
}
