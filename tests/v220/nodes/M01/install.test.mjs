import test from 'node:test'
import assert from 'node:assert/strict'
import {installed} from '../../cutover/smoke.mjs'
import {randomUUID,createHash} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,cpSync,renameSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {ready,KEEP} from '../B02/fixtures.mjs'
import {stageNativeFromRepo} from '../../support/staged-native.mjs'

const nativeSource=stageNativeFromRepo()

test('relocated production tree starts without a model, retains the project and refuses modified bytes',{timeout:90000},async t=>{
 t.diagnostic('nativeSource=staged-child-process')
 const result=await installed()
 assert.equal(result.restored,true)
 assert.equal(result.driftRefused,true)
 assert.match(result.pin,/^[a-f0-9]{64}$/)
})

test('a relocated installation accepts trusted planning ports and never reads grants from HTTP',{timeout:90000},async t=>{
 t.diagnostic('nativeSource='+nativeSource.source+'; '+nativeSource.reason)
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'installed-ports-')))
 let current
 t.after(async()=>{try{await current?.stop()}finally{rmSync(dir,{recursive:true,force:true,maxRetries:50,retryDelay:50})}})
 const out=join(dir,'install'),location=join(dir,'data')
 const stage=fileURLToPath(new URL('../../../../scripts/v220/package/stage.mjs',import.meta.url))
 const built=spawnSync(process.execPath,[stage,out],{cwd:dir,encoding:'utf8',timeout:60000})
 assert.equal(built.status,0,built.stderr)
 const {pin}=JSON.parse(built.stdout.trim().split('\n').at(-1))
 const {startInstalled}=await import(pathToFileURL(join(out,'scripts/v220/package/start.mjs')).href)
 const probe=createServer().listen(0,'127.0.0.1')
 await once(probe,'listening')
 const port=String(probe.address().port)
 await new Promise(resolve=>probe.close(resolve))
 const options={mode:'init',location,port,pin}
 let calls=0
 await assert.rejects(startInstalled({...options,pin:'0'.repeat(64)},()=>{calls++;return {}}),/UNVERIFIED_PACKAGE/)
 assert.equal(calls,0)
 const criteria=await ready(),baseline='b'.repeat(40)
 let scope,actor,writes=0
 const provide=meta=>{
  assert.equal(meta.pin,pin)
  assert.equal(meta.generation,1)
  assert.equal(meta.origin,'http://127.0.0.1:'+port)
  calls++
  return {workflows:ctx=>{
   if(ctx.actor!==actor||ctx.projectId!==scope.projectId||ctx.versionId!==scope.versionId||ctx.phase!=='requirements')return null
   const facts={...ctx,head:baseline,repo:'team/orders',repoId:101,rights:['read','draft'],policyRevision:1,
    upstream:[],unresolved:[],active:[],later:[],qualified:false,mutationApproved:null}
   const policy={revision:1,baseline,builder:'builder',reviewer:'reviewer',required:['snapshot'],
    factRefs:[criteria.criteria[0].proofs[0].ref],facts:{options:[KEEP]},
    readiness:{ready:true,verdict:{kind:'ready',readOnly:false}},
    profiles:[{mode:'agent',adapterId:'codex',profileRevision:1,capabilities:['document'],writeSet:[]}]}
   const phase=()=>[{kind:'fix',goal:'restore snapshot',phase:ctx.phase,criteria},policy,[]]
   const source=()=>({documents:[],blueprints:[],proposals:proposePhase(...phase()).actions})
   return {phase,rules:()=>({exit:'PRD'}),planner:[()=>facts,source,{start(){writes++;throw Error('unexpected external write')}}]}
  }}
 }
 // A wrong pin must not leave an R2 database with a partially upgraded schema.
 const load=path=>import(pathToFileURL(join(out,'apps/tally-host/src',path)))
 const {createNew,openKnown}=await load('storage/index.ts')
 const {withCutover}=await load('routes/index.ts')
 const {initialize,CUTOVER}=await load('cutover/index.ts')
 const legacy=join(dir,'legacy'),installedMigrations=withCutover(CUTOVER)
 const legacyOptions={namespace:'tally',directory:legacy,evidenceDirectory:legacy+'.continuity',
  migrations:installedMigrations.slice(0,installedMigrations.findIndex(item=>item.id==='verifier-runs/1'))}
 const old=createNew(legacyOptions).store
 initialize(old,'1'.repeat(64))
 old.close()
 await assert.rejects(startInstalled({...options,mode:'open',location:legacy}),/FENCED/)
 const untouched=openKnown(legacyOptions)
 assert.equal(untouched.kind,'opened')
 untouched.store.close()
 const server=await startInstalled(options,provide)
 assert.equal(server.reconcileVerifierNoEffect,undefined)
 current=server
 await assert.rejects(startInstalled({...options,mode:'open'},provide),{code:'EEXIST'})
 assert.equal(calls,1)
 const apiCheck=spawnSync(process.execPath,['--input-type=module','-e',`
  import {EngineeringWorkflowElement} from '@kaicreator/tally-engineering-business/v220'
  import {WorkflowElement} from '@kaicreator/domain-harness'
  if(!(EngineeringWorkflowElement.prototype instanceof WorkflowElement))throw Error('ABI')
 `],{cwd:join(out,'packages/tally-engineering-business'),encoding:'utf8'})
 assert.equal(apiCheck.status,0,apiCheck.stderr)
 const {proposePhase}=await import(pathToFileURL(join(out,'packages/tally-engineering-business/v220.ts')).href)
 const api=server.origin+'/api/v1/'
 const session=await fetch(api+'session',{method:'POST',headers:{origin:server.origin,'content-type':'application/json'},
  body:JSON.stringify({name:'local',password:randomUUID(),firstRun:true})})
 assert.equal(session.status,200)
 const auth=(await session.json()).session
 actor=auth.accountId
 const headers={connection:'close',cookie:session.headers.get('set-cookie').split(';')[0],origin:server.origin,'content-type':'application/json','x-csrf-token':auth.csrfToken}
 const post=(path,body)=>fetch(api+path,{method:'POST',headers,body:JSON.stringify(body)})
 async function create(path,action,scope,payload){
  const r=await post(path,{schemaVersion:1,action,commandId:randomUUID(),expectedRevision:0,scope,payload})
  assert.equal(r.status,202)
  return (await r.json()).evidenceRefs[0]
 }
 const projectId=await create('projects','createProject',{kind:'GLOBAL'},{name:'Orders'})
 const versionId=await create('projects/'+projectId+'/versions','createVersion',{kind:'PROJECT',projectId,versionId:null},{canonicalVersion:'2.2'})
 scope={projectId,versionId,phase:'requirements'}
 criteria.target={projectId,versionId}
 const read=()=>fetch(api+'stage?'+new URLSearchParams(scope),{headers})
 const draft=await post('plan',{...scope,goal:'ignored',approved:true,actor:'owner'})
 assert.equal(draft.status,200)
 const p=await draft.json()
 const {taskId,...params}=p.graph.nodes[0].key
 const detail=await fetch(api+'tasks/'+encodeURIComponent(taskId)+'?'+new URLSearchParams(params),{headers})
 assert.equal(detail.status,200)
 const task=await detail.json()
 assert.equal(task.status,'DRAFT')
 assert.deepEqual(task.planning,{revision:p.graph.revision,digest:p.digest,dependsOn:p.graph.nodes[0].dependsOn,reviewed:false,approved:false,frozen:false})
 assert.equal((await fetch(api+'tasks/missing?'+new URLSearchParams(params),{headers})).status,404)
 assert.equal((await post('threads',{kind:'TASK',key:p.graph.nodes[0].key})).status,200)
 assert.equal(p.author,actor)
 assert.match(p.graph.nodes[0].goal,/restore snapshot/)
 assert.equal(p.frozen,false)
 assert.equal((await post('publish',{...scope,action:'task',name:'PRD',digest:p.digest})).ok,false)
 assert.equal((await post('dispatch',{...scope,requestId:'forged',approved:true})).ok,false)
 assert.equal(writes,0)
 await Promise.all([server.stop(),server.stop()])
 const open={...options,mode:'open'}
 await assert.rejects(startInstalled(open,()=>({origin:'http://example.invalid'})),/INVALID_PORTS/)
 await assert.rejects(startInstalled(open,()=>({workflows:'untrusted'})),/INVALID_PORTS/)
 await assert.rejects(startInstalled(open,()=>({extend(){}})),/INVALID_PORTS/)
 await assert.rejects(startInstalled(open,()=>({profiles:{read(){}}})),/INVALID_PORTS/)
 await assert.rejects(startInstalled(open,()=>({evidence:{}})),/INVALID_PORTS/)
 await assert.rejects(startInstalled(open,()=>({cli:'relative/tool'})),/INVALID_PORTS/)
 await assert.rejects(startInstalled(open,()=>({cli:{unknown:'/absolute/tool'}})),/INVALID_PORTS/)
 // Exercise the actual relocated entrypoint, including rejection and lock release.
 const {compactOptions}=await import('../../../../scripts/v220/r6/host.mjs')
 const compact=compactOptions({...scope,caseId:'business-0',root:join(dir,'runs'),mode:'fixture'})
 const {semanticOptions}=await import('../../../../scripts/v220/r7/host.mjs')
 const semantic=semanticOptions({...scope,caseId:'reserve-0',root:join(dir,'r7'),mode:'fixture'})
 current=await startInstalled(open,()=>semantic)
 assert.equal((await fetch('http://127.0.0.1:'+port+'/')).status,200)
 await current.stop()
 await assert.rejects(startInstalled(open,()=>({...semantic,compactAgent:{...semantic.compactAgent,semantic:'on'}})),/INVALID_PORTS/)
 const agent=compact.compactAgent
 const startCompact=()=>startInstalled(open,()=>compact)
 current=await startCompact()
 assert.equal((await fetch('http://127.0.0.1:'+port+'/')).status,200)
 await current.stop()
 for(const bad of [
  {compactAgent:agent}, {...compact,workflows(){}}, {...compact,profiles:{read(){},probe(){},save(){}}},
  {...compact,verifyEngineering:true}, {...compact,compactAgent:null},
  ...[{projectId:''},{versionId:42},{extra:true},{initial:{...agent.initial,evidence:{}}},
      {initial:{...agent.initial,files:{...agent.initial.files,'../extra':'bad'}}},
      {initial:{...agent.initial,examples:[()=>{}]}}].map(change=>({...compact,compactAgent:{...agent,...change}}))
 ])await assert.rejects(startInstalled(open,()=>bad),/INVALID_PORTS/)
 await assert.rejects(startInstalled(open,()=>({...compact,get compactAgent(){throw Error('getter invoked')}})),/INVALID_PORTS/)
 current=await startCompact()
 await current.stop()
 current=await startInstalled(open,meta=>({...provide(meta),evidence:scope=>({scope,value:[]})}))
 const evidence=await fetch(api+'evidence?'+new URLSearchParams({...scope,phase:'testing'}),{headers})
 assert.deepEqual(await evidence.json(),{items:[]})
 assert.equal(calls,2)
 const restored=await (await read()).json()
 assert.equal(restored.digest,p.digest)
 assert.equal(restored.reviewed,false)
 assert.deepEqual(restored.gaps,['RUN_AUTHORITY'])
 await current.stop()
 current=await startInstalled(open,()=>({verifyEngineering:async()=>{},confirmVerifierNoEffect:()=>false}))
 assert.equal(typeof current.reconcileVerifierNoEffect,'function')
 assert.equal(current.reconcileVerifierNoEffect({}),'RECONCILIATION_REFUSED')
 await current.stop()
 current=await startInstalled(open,()=>({}))
 assert.equal((await (await read()).json()).kind,'local-only')
 assert.equal((await post('plan',{...scope,workflows:true})).status,503)
})

test('installed open refuses a full data-directory restore to an earlier revision',{timeout:90000},async t=>{
  t.diagnostic('nativeSource='+nativeSource.source+'; '+nativeSource.reason)
  const temp=realpathSync(mkdtempSync(join(tmpdir(),'install-rewind-')))
  const out=join(temp,'out'),location=join(temp,'data'),backup=join(temp,'copy')
  let app
  t.after(async()=>{try{await app?.stop()}finally{rmSync(temp,{recursive:true,force:true,maxRetries:50,retryDelay:50})}})
  const stage=fileURLToPath(new URL('../../../../scripts/v220/package/stage.mjs',import.meta.url))
  const built=spawnSync(process.execPath,[stage,out],{cwd:temp,encoding:'utf8',timeout:60000})
  assert.equal(built.status,0,built.stderr)
  const {pin}=JSON.parse(built.stdout.trim().split('\n').at(-1))
  const {startInstalled}=await import(pathToFileURL(join(out,'scripts/v220/package/start.mjs')).href)
  const listener=createServer().listen(0,'127.0.0.1')
  await once(listener,'listening')
  const port=String(listener.address().port)
  await new Promise(resolve=>listener.close(resolve))
  async function launch(mode){app=await startInstalled({mode,location,port,pin})}
  await launch('init')
  await app.stop()
  cpSync(location,backup,{recursive:true})
  await launch('open')
  const response=await fetch(app.origin+'/api/v1/session',{method:'POST',
    headers:{origin:app.origin,connection:'close','content-type':'application/json'},
    body:JSON.stringify({name:'fixture',password:randomUUID(),firstRun:true})})
  assert.equal(response.status,200)
  await app.stop()
  renameSync(location,join(temp,'current'))
  renameSync(backup,location)
  await assert.rejects(launch('open'))
})

test('isolation blocks installed profile, repository and design writes before side effects',{timeout:90000},async t=>{
 t.diagnostic('nativeSource='+nativeSource.source+'; '+nativeSource.reason)
const dir=mkdtempSync(join(tmpdir(),'tally-review-ig-')),location=join(dir,'db')
const listener=createServer().listen(0,'127.0.0.1')
await once(listener,'listening')
const port=String(listener.address().port)
await new Promise(resolve=>listener.close(resolve))
const content='orders',path='orders.md',hash=createHash('sha256').update(content).digest('hex')
const doc={path,hash,content,review:hash,approved:true,sources:['source'],tasks:['A1'],counterexamples:[]}
const view={scope:'Orders',revision:'1',list:[doc],selected:[path],frozen:true}
const out=join(dir,'install')
const stage=fileURLToPath(new URL('../../../../scripts/v220/package/stage.mjs',import.meta.url))
const built=spawnSync(process.execPath,[stage,out],{cwd:dir,encoding:'utf8',timeout:60000})
assert.equal(built.status,0,built.stderr)
const {pin}=JSON.parse(built.stdout.trim().split('\n').at(-1))
const load=path=>import(pathToFileURL(join(out,path)).href)
const {startInstalled}=await load('scripts/v220/package/start.mjs')
const cut=await load('apps/tally-host/src/cutover/index.ts')
 const {withCutover}=await load('apps/tally-host/src/routes/index.ts')
const {openKnown}=await load('apps/tally-host/src/storage/index.ts')
const events=[]
let db,app,config
try{
 const provide=()=>({
  bindRepository:scope=>{events.push('bind');return {scope,value:true}},
  profiles:{read:scope=>({scope,value:[config]}),probe:scope=>({scope,value:true}),save:(scope,x)=>{events.push('save');config={...x,revision:x.revision+1};return {scope,value:true}}},
  specifications:scope=>({scope,value:view}),decideSpec:(scope,cmd)=>{events.push(cmd.action);return {scope,value:true}}
 })
 app=await startInstalled({mode:'init',location,port,pin},provide)
 const base=app.origin+'/api/v1/',headers={origin:app.origin,connection:'close','content-type':'application/json'}
 const post=(path,body)=>fetch(base+path,{method:'POST',headers,body:JSON.stringify(body)})
 const r=await post('session',{name:'local',password:randomUUID(),firstRun:true})
 assert.equal(r.status,200)
 Object.assign(headers,{cookie:r.headers.get('set-cookie').split(';')[0],'x-csrf-token':(await r.json()).session.csrfToken})
 async function create(path,action,scope,payload){
  const r=await post(path,{schemaVersion:1,action,commandId:randomUUID(),expectedRevision:0,scope,payload})
  assert.equal(r.status,202)
  return (await r.json()).evidenceRefs[0]
 }
 const projectId=await create('projects','createProject',{kind:'GLOBAL'},{name:'Orders'})
 const versionId=await create('projects/'+projectId+'/versions','createVersion',{kind:'PROJECT',projectId,versionId:null},{canonicalVersion:'2.2'})
 config={projectId,kind:'Agent',address:'model.example',alias:'local',port:443,credential:'host',revision:1,policy:'PIN'}
 const checked=await (await post('check',config)).json()
 assert.equal(checked.passed,true)
 db=openKnown({directory:location,evidenceDirectory:location+'.continuity',namespace:'tally',migrations:withCutover(cut.CUTOVER)}).store
 const before=cut.readState(db)
 const mode=cut.drain(db,before,{source:pin,generation:before.generation,independent:true,writers:[1]}).mode
 const local=(await post('project-detail',{projectId,versionId,content:'local'})).status
 const save=(await post('settings',{...config,checkId:checked.checkId})).status
 const bind=(await post('settings',{projectId,action:'bind',repository:'local/fixture'})).status
 const publish=(await post('spec-action',{projectId,versionId,phase:'architecture',action:'publish',revision:view.revision,pins:[{path,hash}]})).status
 assert.equal(mode,'ISOLATED')
 assert.deepEqual(events,[])
 assert.deepEqual([local,save,bind,publish],[409,409,409,409])
 assert.equal(cut.readState(db).mode,'ISOLATED')
}finally{db?.close();await app?.stop();rmSync(dir,{recursive:true,force:true,maxRetries:50,retryDelay:50})}
})

test('concurrent staging produces identical independent packages and removes private bundles',{timeout:120000},async t=>{
 const {execFile}=await import('node:child_process')
 const {promisify}=await import('node:util')
 const {readdirSync}=await import('node:fs')
 const {verify}=await import('../../../../scripts/v220/package/integrity.mjs')
 const root=realpathSync.native(mkdtempSync(join(tmpdir(),'tally-parallel-')))
 t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:100}))
 const stage=fileURLToPath(new URL('../../../../scripts/v220/package/stage.mjs',import.meta.url))
 const pack=async name=>{
  const dir=join(root,name)
  const {stdout}=await promisify(execFile)(process.execPath,[stage,dir],{cwd:root,timeout:90000})
  const record=JSON.parse(stdout.trim().split('\n').at(-1))
  verify(dir,record.pin)
  return record
 }
 const results=await Promise.allSettled(['a','b'].map(pack))
 for(const item of results)if(item.status==='rejected')throw item.reason
 assert.deepEqual(results[0].value,results[1].value)
 assert.deepEqual(readdirSync(root).sort(),['a','b'])
 await assert.rejects(pack('a'),e=>e.stderr.includes('EEXIST'))
 assert.deepEqual(readdirSync(root).sort(),['a','b'])
 verify(join(root,'a'),results[0].value.pin)
})
