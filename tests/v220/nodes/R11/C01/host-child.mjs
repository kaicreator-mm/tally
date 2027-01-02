import {open,runLock,auth} from './helpers.mjs'
import {createPersistentWorkerPort} from '../../../../../apps/tally-host/src/specialization/r11/worker/index.ts'
import {executeOnce} from '../../../../../apps/tally-host/src/domains/state.ts'

const [directory,root,raw]=process.argv.slice(2)
const store=open(directory),a=JSON.parse(raw)
const port=createPersistentWorkerPort(store,{attempt:a,runLock,root,job:{steps:1},inspectExternal:async()=>[]})
const submit=port.submit.bind(port)
port.submit=async effect=>{
 await submit(effect)
 // Tell the parent the durable Worker launch and Host ledger write are complete, then keep the
 // Host awaiting the lost submit response until the parent kills it.
 process.stdout.write('SUBMIT_DURABLE\n')
 await new Promise(()=>{setInterval(()=>{},60000)})
}
console.log('HOST_READY')
await executeOnce(store,a,port,auth)
