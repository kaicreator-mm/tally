// One process of a race. The parent opened the store; each process opens its own connection to
// it, states that it is ready, waits for the barrier, then claims exactly as a builder would. Its
// answer is written to a file: a result that exists outside any process's memory. The clock is the
// real one and a holder is checked against the operating system, as in a running host.
// usage: node race-child.mjs <config.json> <slot>
import {existsSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

const [configFile,slot]=process.argv.slice(2)
const config=JSON.parse(readFileSync(configFile,'utf8'))
const fixtures=await import('./fixtures.mjs')
const {target,migrations,githubScript,ownerOf,processLiveness}=fixtures

// The parent polls for existence. Publish only a closed, complete JSON file.
function publish(value){
  const result=join(config.dir,`result-${slot}`)
  const pending=result+'.pending'
  writeFileSync(pending,JSON.stringify(value),{flag:'wx',mode:0o600})
  renameSync(pending,result)
}

const directory=join(config.dir,'store')
const {openKnown}=await fixtures.load('storage/index.ts')
const opened=openKnown({directory,namespace:'tally',migrations:await migrations()})
if(opened.kind!=='opened'){publish({fatal:String(opened.kind),reason:opened.reason});process.exit(3)}
const store=opened.store

const {createClaims}=await fixtures.load('claims/index.ts')
const {base}=await fixtures.portsOf(store,null)
const claims=createClaims({store,...base,github:githubScript(config.data??{}),owner:ownerOf(process.pid),liveness:processLiveness()},
  config.claimOptions??{})

writeFileSync(join(config.dir,`ready-${slot}`),'')
// The barrier: no process claims before every process is ready.
const deadline=Date.now()+30000
while(!existsSync(join(config.dir,'go'))){
  if(Date.now()>deadline){publish({fatal:'no go'});process.exit(4)}
  await new Promise(resolve=>setTimeout(resolve,5))
}

const subject=config.subjects?.[Number(slot)]??config.subject??'id_owner'
const request={commandId:`claim-${slot}`,requestId:config.sameRequest?'run_1':`run_${slot}`,attemptNo:1,
  expectedRevision:config.expectedRevision??0,...target(config.target??{})}
let won=false,answer
try{
  const ref=await claims.acquireLease(subject,request)
  won=ref.heldByCaller
  answer={pid:process.pid,slot:Number(slot),ok:true,claimId:ref.claimId,
    held:ref.heldByCaller,state:ref.state,revision:ref.revision,generation:ref.generation,owner:ref.owner}
}catch(error){
  answer={pid:process.pid,slot:Number(slot),ok:false,
    status:error.status??null,code:error.code??String(error.message)}
}
publish(answer)
// A holder told to hold stays alive, as a running builder would, until `stop` appears.
if(config.hold&&won||config.holdSlot===Number(slot)){
  const until=Date.now()+60000
  while(!existsSync(join(config.dir,'stop'))&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,10))
}
store.close()
