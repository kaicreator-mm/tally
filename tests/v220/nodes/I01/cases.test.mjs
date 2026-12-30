import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {registerMigrations,registerRoutes,serveWeb} from '../../../../apps/tally-host/src/routes/index.ts'
import {createNew,openKnown} from '../../../../apps/tally-host/src/storage/index.ts'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'
import {scryptHasher} from '../../../../apps/tally-host/src/session/index.ts'
function setup(t){
 const directory=mkdtempSync(join(tmpdir(),'tally-integration-'))
 const options={directory,namespace:'tally',migrations:registerMigrations()}
 const result=createNew(options);assert.equal(result.kind,'opened')
 let store=result.store
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true})})
 const mount=()=>registerRoutes(store,{origin:ORIGIN})
 return {host:mount(),store:()=>store,reopen:()=>{store.close();store=openKnown(options).store;return mount()}}
}
test('real HTTP first login and no-model host, unauthenticated requests stay denied',async t=>{
 const {host}=setup(t),server=serveWeb(host)
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close())
 const base='http://127.0.0.1:'+server.address().port+'/api/v1'
 const res=await fetch(base+'/session',{method:'POST',headers:{origin:ORIGIN,'content-type':'application/json'},
  body:JSON.stringify({name:'owner',password:PASSWORD,firstRun:true})})
 assert.equal(res.status,200)
 assert.equal((await fetch(base+'/tasks')).status,401)
 const cookie=res.headers.get('set-cookie').split(';')[0]
 const tasks=await fetch(base+'/tasks',{headers:{cookie}})
 assert.equal(tasks.status,200)
 assert.deepEqual((await tasks.json()).data,[])
 assert.equal((await fetch(base+'/threads',{method:'POST',headers:{cookie,origin:ORIGIN,'content-type':'application/json'},body:'{}'})).status,403)
})
test('projects, tasks and two-phase chat use a real store and survive a cold reopen',async t=>{
 const {host,reopen}=setup(t)
 const client=browser(host)
 const login=await client.send('POST','/api/v1/session',{name:'alice',password:PASSWORD,firstRun:true})
 assert.equal(login.status,200)
 const list='/api/v1/projects'
 const create=await client.command(list,{commandId:'one',scope:{kind:'GLOBAL'},action:'createProject',payload:{name:'Orders'}})
 assert.equal(create.status,202)
 const p=(await client.send('GET',list)).body.data[0]
 const versions=list+'/'+p.projectId+'/versions'
 await client.command(versions,{commandId:'two',scope:{kind:'PROJECT',projectId:p.projectId,versionId:null},expectedRevision:0,action:'createVersion',payload:{canonicalVersion:'2.2'}})
 const v=(await client.send('GET',versions)).body.data[0]
 const key={projectId:p.projectId,versionId:v.versionId,phase:'implementation',taskId:'D2'}
 const call=(name,body)=>client.send('POST','/api/v1/'+name,body)
 const metadata={projectId:p.projectId,versionId:v.versionId,content:'Export 1248 orders'}
 assert.equal((await call('project-detail',metadata)).status,200)
 assert.equal((await call('project-detail',{...metadata,content:'other'})).status,409)
 assert.equal((await call('publish',{...key,action:'task'})).status,503)
 assert.equal((await call('dispatch',{...key,projectId:'other'})).status,403)
 const open=await call('threads',{kind:'TASK',key})
 assert.equal(open.status,200)
 const id=open.body.id
 const msg={schemaVersion:1,clientMessageId:'a',event:{kind:'text',text:'restore export'}}
 assert.equal((await call('threads/'+id+'/messages',{after:0,message:msg})).status,200)
 const cmd={commandId:'finish',expectedRevision:1,expectedCheckpoint:0,throughSeq:1,formPatch:{},targetRevision:open.body.targetRevision}
 const end=await call('threads/'+id+'/complete',cmd)
 assert.equal(end.status,200);assert.equal(end.body.rounds[0].reason,'APPROVAL')
 assert.equal((await call('threads/'+id+'/complete',cmd)).body.rounds.length,1)
 assert.equal((await call('threads',{kind:'TASK',key:{...key,projectId:'elsewhere'}})).status,403)
 const rows=await client.send('GET','/api/v1/tasks')
 assert.deepEqual(rows.body.data.map(x=>x.key),[key])
 const reopened=reopen()
 const restored=await reopened.handle({path:'/api/v1/threads',method:'GET',cookie:client.cookie})
 assert.equal(restored.body.items[0].rounds.length,1)
 assert.equal(restored.body.items[0].messages[0].text,'restore export')
 assert.equal((await reopened.handle({path:'/api/v1/threads',method:'GET'})).status,401)
})
test('installed reads distinguish unavailable services from empty evidence and keep actor preferences',async t=>{
 const {host,reopen}=setup(t),client=browser(host)
 await client.send('POST','/api/v1/session',{name:'owner',password:PASSWORD,firstRun:true})
 const list='/api/v1/projects'
 const projectId=(await client.command(list,{commandId:'p',scope:{kind:'GLOBAL'},action:'createProject',payload:{name:'Orders'}})).body.evidenceRefs[0]
 const versionId=(await client.command(list+'/'+projectId+'/versions',{commandId:'v',scope:{kind:'PROJECT',projectId,versionId:null},action:'createVersion',payload:{canonicalVersion:'2.2'}})).body.evidenceRefs[0]
 const scope={projectId,versionId},goal='restore rows'
 const post=(path,body)=>client.send('POST','/api/v1/'+path,body)
 const get=(path,query)=>host.handle({method:'GET',path:'/api/v1/'+path,cookie:client.cookie,query})
 assert.equal((await post('project-detail',{...scope,content:'x'.repeat(4097)})).status,422)
 assert.equal((await post('project-detail',{...scope,content:goal})).status,200)
 const target={kind:'DAG',...scope,phase:'requirements'},thread=(await post('threads',target)).body
 const path='threads/'+thread.id
 await post(path+'/messages',{after:0,message:{schemaVersion:1,clientMessageId:'a',event:{kind:'text',text:goal}}})
 const done=await post(path+'/complete',{commandId:'done',expectedRevision:1,expectedCheckpoint:0,throughSeq:1,formPatch:{},targetRevision:thread.targetRevision})
 assert.equal(done.body.rounds[0].reason,'NOTES_ONLY')
 for(const page of ['stage','specifications','runtime','components','evidence']){
  const phase=page==='runtime'?'operations':page==='evidence'?'testing':'requirements'
  const x=await get(page,{...scope,phase})
  assert.equal(x.status,200)
  assert.equal(x.body.kind,'local-only')
  assert.equal(x.body.goal,goal)
  if(page==='stage')assert.equal(x.body.rounds,1)
  assert.equal((await get(page,{...scope,projectId:'elsewhere',phase})).status,403)
 }
 // The direct LLM provider is the host's own, so settings reads as a profile list — empty until a
 // first save — and stays project-scoped like every other read.
 const settings=await get('settings',{...scope,phase:'requirements'})
 assert.equal(settings.status,200)
 assert.deepEqual(settings.body.items,[])
 assert.equal((await get('settings',{...scope,projectId:'elsewhere',phase:'requirements'})).status,403)
 assert.equal((await get('stage',{...scope,phase:'unknown'})).status,422)
 assert.equal((await get('stage',{...scope,versionId:'other',phase:'operations'})).status,404)
 assert.equal((await post('dispatch',scope)).status,503)
 const prefs={language:'en',background:'dark',agentConcurrency:5}
 assert.equal((await post('account/preferences',prefs)).status,200)
 assert.equal((await post('account/preferences',{...prefs,language:['en']})).status,422)
 for(const bad of [0,7,2.5,'5'])
  assert.equal((await post('account/preferences',{...prefs,agentConcurrency:bad})).status,422)
 // An older caller without agentConcurrency keeps the stored value and language/background.
 assert.deepEqual((await post('account/preferences',{language:'zh-CN',background:'light'})).body,
  {language:'zh-CN',background:'light',agentConcurrency:5})
 assert.deepEqual((await post('account/preferences',prefs)).body,prefs)
 const next=reopen()
 assert.deepEqual({... (await next.handle({method:'GET',path:'/api/v1/account/preferences',cookie:client.cookie})).body},prefs)
 assert.equal((await next.handle({method:'GET',path:'/api/v1/account/preferences'})).status,401)
})

test('account preferences stay isolated across actors and a cold reopen',async t=>{
 const {host,reopen,store}=setup(t),owner=browser(host)
 assert.equal((await owner.send('POST','/api/v1/session',{name:'owner',password:PASSWORD,firstRun:true})).status,200)
 const db=store()
 db.transact(db.snapshot().revision,tx=>{
  tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?)',
   ['acct-reader','reader',scryptHasher().hash(PASSWORD),'[]',0,new Date().toISOString()])
  return true
 })
 const reader=browser(host)
 assert.equal((await reader.send('POST','/api/v1/session',{name:'reader',password:PASSWORD})).status,200)
 const save=(client,value)=>client.send('POST','/api/v1/account/preferences',value)
 const read=client=>client.send('GET','/api/v1/account/preferences')
 const ownerPrefs={language:'en',background:'dark',agentConcurrency:5}
 const readerPrefs={language:'zh-CN',background:'light',agentConcurrency:2}
 assert.equal((await save(owner,ownerPrefs)).status,200)
 assert.deepEqual((await read(reader)).body,{language:null,background:'system',agentConcurrency:3})
 assert.equal((await save(reader,readerPrefs)).status,200)
 assert.deepEqual((await read(owner)).body,ownerPrefs)
 assert.deepEqual((await read(reader)).body,readerPrefs)
 const next=reopen()
 assert.deepEqual((await next.handle({method:'GET',path:'/api/v1/account/preferences',cookie:owner.cookie})).body,ownerPrefs)
 assert.deepEqual((await next.handle({method:'GET',path:'/api/v1/account/preferences',cookie:reader.cookie})).body,readerPrefs)
})
