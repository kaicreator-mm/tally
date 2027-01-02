import type {Attempt} from '../../../../../packages/tally-contracts/src/extensions.ts'
import {runEffect} from '../../../../../packages/tally-contracts/src/r11/run.ts'
import type {Store} from '../../storage/index.ts'
import {Refusal} from '../../ports/index.ts'
import {executeOnce,type WorkerPort} from '../state.ts'
import {markWorkerFailed} from './worker.ts'

// Recovery never allocates a new attempt: executeOnce reads the durable effect and observes first.
export function recoverWorker(db:Store,a:Attempt,port:WorkerPort,authorize:()=>Promise<unknown>){
 return executeOnce(db,a,port,authorize)
}

// Only an OS-confirmed exit may release the old device epoch and make nextAttempt advance.
export async function confirmWorkerFailure(db:Store,a:Attempt,port:WorkerPort){
 if(!port.confirmExit)throw new Refusal(409,'CONFLICT')
 const effect=runEffect(a)
 if(!await port.confirmExit(effect))return false
 return markWorkerFailed(db,effect,Date.now())
}
