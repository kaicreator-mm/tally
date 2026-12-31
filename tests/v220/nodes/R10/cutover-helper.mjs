// Controlled fixture-only generation switch for the disposable R9.2 migration copy.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {realpathSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {verify} from '../../../../scripts/v220/package/integrity.mjs'
const [priorPath,priorPin,nextPath,nextPin,directory]=process.argv.slice(2)
assert.equal(process.argv.length,7)
async function load(path,pin){
 const root=realpathSync.native(path)
 verify(root,pin)
 const from=part=>import(pathToFileURL(join(root,part)).href)
 const cut=await from('apps/tally-host/src/cutover/index.ts')
 const {withCutover}=await from('apps/tally-host/src/routes/index.ts')
 const {openKnown}=await from('apps/tally-host/src/storage/index.ts')
 return {pin,cut,open:()=>{
  const result=openKnown({directory:realpathSync.native(directory),evidenceDirectory:realpathSync.native(directory)+'.continuity',
   namespace:'tally',migrations:withCutover(cut.CUTOVER)})
  assert.equal(result.kind,'opened',JSON.stringify(result))
  return result.store
 }}
}
const prior=await load(priorPath,priorPin),next=await load(nextPath,nextPin)
let db=prior.open()
let staged
try{
 const state=prior.cut.readState(db)
 assert.equal(state.mode,'ACTIVE')
 assert.equal(state.build,priorPin)
 const drained=prior.cut.drain(db,state,{source:state.build,generation:state.generation,independent:true,
  authority:'fixture-only',unresolved:[],writers:[],oldPermissions:[],
  intents:prior.cut.intents.map(([name,effect])=>({name,effect,receipt:'fixture-'+name}))})
 assert.equal(drained.mode,'DRAINED')
 staged=prior.cut.switchGeneration(db,drained,{source:state.build,generation:state.generation,build:nextPin,
  installed:nextPin,artifact:nextPin,rollback:state.build,restoreVerified:true,verified:true,u1:true,operation:randomUUID()})
 assert.equal(staged.mode,'VERIFYING')
}finally{db.close()}
db=next.open()
let active
try{
 assert.deepEqual(next.cut.readState(db),staged)
 active=next.cut.confirm(db,staged,{generation:staged.generation,operation:staged.operation,build:nextPin,
  observed:nextPin,writers:[staged.generation],read:true,write:true,restored:true})
 assert.equal(active.mode,'ACTIVE')
 assert.equal(active.build,nextPin)
}finally{db.close()}
console.log(JSON.stringify({cutover:'FIXTURE_ONLY',priorPin,nextPin,generation:active.generation,active:active.mode}))
