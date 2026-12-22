// Two trusted local packages, one disposable database. No operator path, endpoint or real migration inputs.
// The inventory, U1 and independent control responses are deliberately synthetic test fixtures.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {realpathSync,cpSync,mkdirSync,renameSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {verify} from '../../../scripts/v220/package/integrity.mjs'
const [priorPath,priorPin,nextPath,nextPin]=process.argv.slice(2)
assert.equal(process.argv.length,6,'expected prior-dir prior-pin next-dir next-pin')
assert.notEqual(priorPin,nextPin)
async function load(path,pin){
 const root=realpathSync.native(path)
 verify(root,pin)
 const from=part=>import(pathToFileURL(join(root,part)).href)
 const {startInstalled,separateContinuity=false}=await from('scripts/v220/package/start.mjs')
 const cut=await from('apps/tally-host/src/cutover/index.ts')
 const {withCutover,registerMigrations}=await from('apps/tally-host/src/routes/index.ts')
 const {openKnown}=await from('apps/tally-host/src/storage/index.ts')
 function open(directory){
  const result=openKnown({directory,evidenceDirectory:separateContinuity?directory+'.continuity':directory,namespace:'tally',
   migrations:withCutover?withCutover(cut.CUTOVER):[...registerMigrations(),...cut.CUTOVER]})
  assert.equal(result.kind,'opened',JSON.stringify(result))
  return result.store
 }
 return {separateContinuity,pin,cut,open,startInstalled,check:()=>verify(root,pin)}
}
const prior=await load(priorPath,priorPin),next=await load(nextPath,nextPin)
const dir=realpathSync.native(mkdtempSync(join(tmpdir(),'tally-two-packages-'))),location=join(dir,'db')
const listener=createServer().listen(0,'127.0.0.1')
await once(listener,'listening')
const port=String(listener.address().port)
await new Promise(resolve=>listener.close(resolve))
const states=[],projects=[]
let auth,app,fences=0
async function launch(pkg,mode='open'){
 try{app=await pkg.startInstalled({mode,location,port,pin:pkg.pin})}
 catch(error){
  // The legacy package reports its migration incompatibility before it learned the FENCED label.
  // Preserve that raw reason while asserting the same old-writer isolation boundary.
  if(pkg===prior&&String(error).includes('UNREGISTERED_MIGRATION'))throw Error('FENCED: legacy UNREGISTERED_MIGRATION')
  throw error
 }
 assert.equal(app.pin,pkg.pin)
}
async function refuse(pkg){
 await assert.rejects(launch(pkg),/FENCED/)
 fences++
}
async function throughHttp(pkg,generation){
 await launch(pkg,generation===1?'init':'open')
 assert.equal(app.generation,generation)
 const base=app.origin+'/api/v1/',headers={origin:app.origin,connection:'close','content-type':'application/json'}
 const post=(path,body)=>fetch(base+path,{method:'POST',headers,body:JSON.stringify(body)})
 if(!auth){
  const r=await post('session',{name:'local',password:randomUUID(),firstRun:true})
  assert.equal(r.status,200)
  auth={cookie:r.headers.get('set-cookie').split(';')[0],'x-csrf-token':(await r.json()).session.csrfToken}
 }
 Object.assign(headers,auth)
 async function check(){
  const r=await fetch(base+'projects',{headers})
  assert.equal(r.status,200)
  assert.deepEqual((await r.json()).data.map(p=>p.name).sort(),projects)
 }
 await check()
 const name='generation-'+generation
 const r=await post('projects',{schemaVersion:1,commandId:randomUUID(),expectedRevision:0,action:'createProject',
  scope:{kind:'GLOBAL'},payload:{name}})
 assert.equal(r.status,202)
 projects.push(name)
 await check()
 await app.stop();app=null
}
function inspect(pkg,directory,fn){
 const db=pkg.open(directory)
 try{return fn(db,pkg.cut,pkg.cut.readState(db))}finally{db.close()}
}
function checkStale(db,cut){
 for(const old of states){
  let called=false
  const result=cut.writer(db,old).transact(db.snapshot().revision,()=>{called=true})
  assert.equal(result.kind,'refused')
  assert.equal(called,false)
 }
}
async function change(from,to,rollback){
 const snapshot=join(dir,'restore-'+projects.length)
 cpSync(location,snapshot,{recursive:true,errorOnExist:true,force:false})
 if(from.separateContinuity)cpSync(location+'.continuity',snapshot+'.continuity',{recursive:true})
 const live=inspect(from,snapshot,(db,cut,s)=>{
  assert.equal(s.mode,'ACTIVE')
  assert.equal(db.select('SELECT * FROM projects',[],10).length,projects.length)
  return s
 })
 states.push(live)
 from.check();to.check()
 const staged=inspect(from,location,(db,cut,s)=>{
  assert.deepEqual(s,live)
  assert.equal(cut.intents.length,17)
  const drained=cut.drain(db,s,{source:s.build,generation:s.generation,independent:true,authority:'fixture-only',
   unresolved:[],writers:[],oldPermissions:[],intents:cut.intents.map(([name,effect])=>({name,effect,receipt:'fixture-'+name}))})
  assert.equal(drained.mode,'DRAINED')
  checkStale(db,cut)
  const transition=rollback?cut.revertGeneration:cut.switchGeneration
  return transition(db,drained,{source:s.build,generation:s.generation,build:to.pin,installed:to.pin,artifact:to.pin,
   rollback:s.build,restoreVerified:true,verified:true,u1:true,operation:randomUUID()})
 })
 assert.equal(staged.mode,'VERIFYING')
 await refuse(from)
 // The controller has just verified the live revision. Offline test only. Move its
 // witness exactly once, never allowing two writable copies of the same identity.
 if(from.separateContinuity!==to.separateContinuity){
  const path=pkg=>join(pkg.separateContinuity?location+'.continuity':location,'tally.continuity.json')
  if(to.separateContinuity)mkdirSync(location+'.continuity',{recursive:true,mode:0o700})
  renameSync(path(from),path(to))
 }
 await refuse(to)
 inspect(to,location,(db,cut,s)=>{
  assert.deepEqual(s,staged)
  const active=cut.confirm(db,s,{generation:s.generation,operation:s.operation,build:to.pin,observed:to.pin,
   writers:[s.generation],read:true,write:true,restored:true})
  assert.equal(active.mode,'ACTIVE')
  checkStale(db,cut)
 })
 if(from.separateContinuity===to.separateContinuity)await refuse(from)
 else {
  await assert.rejects(launch(from),/CONTINUITY_UNPROVEN|EVIDENCE_MISSING|MISSING_EVIDENCE/)
  fences++
 }
}
try{
 await throughHttp(prior,1)
 await change(prior,next,false)
 await throughHttp(next,2)
 await change(next,prior,true)
 await throughHttp(prior,3)
 const generations=inspect(prior,location,(db,cut,s)=>{
  checkStale(db,cut)
  const log=cut.history(db)
  assert.equal(s.build,prior.pin)
  assert.deepEqual(log.map(x=>x.mode),['ACTIVE','DRAINED','VERIFYING','ACTIVE','DRAINED','VERIFYING','ACTIVE'])
  return log.filter(x=>x.mode==='ACTIVE').map(x=>x.generation)
 })
 assert.deepEqual(generations,[1,2,3])
 assert.equal(fences,6)
 console.log(JSON.stringify({test:'isolated-two-package',priorPin,nextPin,generations,fences,projects:projects.length,
  inventory:'fixture',independentControl:'fixture',productionQualified:false}))
}finally{
 await app?.stop()
 rmSync(dir,{recursive:true,force:true})
}
