import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {scryptHasher} from '../../../../apps/tally-host/src/session/index.ts'
import {locked} from '../../../../apps/tally-host/src/domains/state.ts'
import {registerMigrations,registerRoutes} from '../../../../apps/tally-host/src/routes/index.ts'
import {createNew,openKnown} from '../../../../apps/tally-host/src/storage/index.ts'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'

const base='/api/v1/'
const generalIds=['objective','scope','feasibility','options','breakdown','resources','run','recover','impact','verify','delivery','retro']

function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'r10-general-recovery-'))
 let {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true})})
 let host=registerRoutes(store,{origin:ORIGIN}),client=browser(host)
 const check=(r,status=200)=>{assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
 const login=async(who,first=false)=>check(await who.send('POST',base+'session',{name:first?'owner':who===client?'owner':'reviewer',password:PASSWORD,...(first?{firstRun:true}:{})}))
 const make=async name=>{
  const projectId=check(await client.command(base+'projects',{commandId:'create-'+name,action:'createProject',scope:{kind:'GLOBAL'},payload:{name}}),202).evidenceRefs[0]
  const versionId=check(await client.command(base+'projects/'+projectId+'/versions',{commandId:'version-'+name,action:'createVersion',scope:{kind:'PROJECT',projectId,versionId:null},payload:{canonicalVersion:'v1'}}),202).evidenceRefs[0]
  return {projectId,versionId}
 }
 const read=async scope=>check(await host.handle({method:'GET',path:base+'engineering',query:scope,cookie:client.cookie,origin:ORIGIN}))
 const post=async(scope,action,args={},status=200,who=client)=>check(await who.send('POST',base+'engineering',{
  ...scope,revision:(await read(scope)).revision,action,...args}),status)
 const reopen=async()=>{
  store.close();({store}=openKnown({directory,namespace:'tally',migrations:registerMigrations()}))
  host=registerRoutes(store,{origin:ORIGIN});client=browser(host)
  await login(client)
 }
 return {check,login,make,read,post,reopen,get store(){return store},get host(){return host},get client(){return client}}
}

test('general independent branches survive restart, invalidation and fixed delivery references',async t=>{
 const f=fixture(t)
 await f.login(f.client,true)
 const a=await f.make('General-recovery')
 let reviewer=browser(f.host),outsider=browser(f.host)
 const seeded=f.store.transact(f.store.snapshot().revision,tx=>{
  const hash=scryptHasher().hash(PASSWORD),now=new Date().toISOString()
  tx.run('INSERT INTO accounts VALUES(?,?,?,?,?,?)',['reviewer','reviewer',hash,'[]',0,now])
  tx.run('INSERT INTO accounts VALUES(?,?,?,?,?,?)',['outsider','outsider',hash,'[]',0,now])
  tx.run('INSERT INTO grants VALUES(?,?,?)',[a.projectId,'reviewer','write'])
 })
 assert.equal(seeded.kind,'applied')
 f.check(await reviewer.send('POST',base+'session',{name:'reviewer',password:PASSWORD}))
 f.check(await outsider.send('POST',base+'session',{name:'outsider',password:PASSWORD}))
 const plan=await f.read({...a,previewType:'engineering.general'})
 assert.deepEqual(plan.nodes.map(n=>n.id),generalIds)
 const pinned=await f.post(a,'pin',{type:'engineering.general',facets:[],digest:plan.digest,confirm:true})
 const record=async(step,status=200,who=f.client,note='choice A\nchoice B')=>f.check(await who.send('POST',base+'engineering',{
  ...a,revision:(await f.read(a)).revision,action:'recordStep',digest:plan.digest,step,note,evidence:'artifact#123'}),status)
 const dispatchCount=()=>f.store.select('SELECT count(*) AS n FROM dispatch_requests',[],1)[0].n
 const before=dispatchCount()
 await record('objective',422,f.client,'')
 await record('objective');await record('scope')
 let workflow=(await f.read(a)).workflow
 assert.equal(workflow.find(n=>n.id==='feasibility').ready,true)
 assert.equal(workflow.find(n=>n.id==='options').ready,true)
 assert.equal(workflow.find(n=>n.id==='breakdown').ready,false)
 await record('options')
 workflow=(await f.read(a)).workflow
 assert.equal(workflow.find(n=>n.id==='feasibility').entry,null)
 assert.equal(workflow.find(n=>n.id==='breakdown').ready,false)
 await record('feasibility')
 assert.equal((await f.read(a)).workflow.find(n=>n.id==='breakdown').ready,true)

 await f.reopen()
 reviewer=browser(f.host);outsider=browser(f.host)
 f.check(await reviewer.send('POST',base+'session',{name:'reviewer',password:PASSWORD}))
 f.check(await outsider.send('POST',base+'session',{name:'outsider',password:PASSWORD}))
 workflow=(await f.read(a)).workflow
 assert.ok(workflow.find(n=>n.id==='options').entry)
 assert.ok(workflow.find(n=>n.id==='feasibility').entry)
 for(const id of ['breakdown','resources','run','recover','impact'])await record(id)
 await record('verify',403)
 await record('verify',403,outsider)
 await record('verify',200,reviewer)
 for(const id of ['delivery','retro'])await record(id)
 assert.equal(dispatchCount(),before)

 const delivered=await f.post(a,'produce',{task:'report',label:'delivered-before-change',body:'accepted snapshot'})
 let row=(await f.read(a)).outputs.find(o=>o.id===delivered.id)
 await f.post(a,'accept',{id:row.id,sha:row.sha,reason:'independent verification complete'})
 const acceptedBody=row.body
 const stale=await f.post(a,'produce',{task:'report',label:'stale-candidate',body:'must not be accepted'})
 await record('options',200,f.client,'choice C\nchoice D')
 workflow=(await f.read(a)).workflow
 assert.ok(workflow.find(n=>n.id==='feasibility').entry)
 assert.equal(workflow.find(n=>n.id==='breakdown').entry,null)
 assert.equal(workflow.find(n=>n.id==='verify').entry,null)
 row=(await f.read(a)).outputs.find(o=>o.id===delivered.id)
 assert.ok(row.review)
 assert.equal(row.body,acceptedBody)
 const staleRow=(await f.read(a)).outputs.find(o=>o.id===stale.id)
 await f.post(a,'accept',{id:staleRow.id,sha:staleRow.sha,reason:'stale'},409)
 await f.post(a,'produce',{task:'milestone',label:'not-ready',body:'blocked'},409)
 for(const node of workflow.filter(n=>!n.entry))await record(node.id,200,node.id==='verify'?reviewer:f.client)
 const milestone=await f.post(a,'produce',{task:'milestone',label:'fixed-milestone',body:'milestone evidence'})
 row=(await f.read(a)).outputs.find(o=>o.id===milestone.id)
 await f.post(a,'accept',{id:row.id,sha:row.sha,reason:'verified milestone'})
 const manifest=f.check(await f.host.handle({method:'GET',path:base+'engineering',query:{...a,manifest:row.id,sha:row.sha},cookie:f.client.cookie,origin:ORIGIN}))
 assert.equal(manifest.manifest.files[0].sha256,row.sha)

 const consumer=await f.make('Fixed-consumer')
 await f.post(consumer,'link',{source:a.projectId,sourceVersion:a.versionId,kind:'milestone',id:row.id,task:'report'})
 f.check(await f.client.command(base+'projects/'+a.projectId+'/versions',{commandId:'general-source-v2',expectedRevision:1,action:'createVersion',scope:{kind:'PROJECT',projectId:a.projectId,versionId:null},payload:{canonicalVersion:'v2'}}),202)
 const linked=(await f.read(consumer)).links[0]
 assert.equal(linked.project,a.projectId)
 assert.equal(linked.version,a.versionId)
 assert.equal(linked.id,row.id)

 await f.post(a,'unpin',{digest:plan.digest,confirm:true})
 await f.post(a,'restorePlan',{targetRevision:pinned.revision,digest:plan.digest,confirm:true})
 assert.ok((await f.read(a)).workflow.every(n=>n.entry))
 await f.reopen()
 assert.equal(locked(f.store,{project:a.projectId,version:a.versionId}).planDigest,plan.digest)
 assert.ok((await f.read(a)).workflow.every(n=>n.entry))
 assert.ok(f.store.select('SELECT journal FROM general_history',[],1000).length>=generalIds.length)
 assert.equal(dispatchCount(),before)
})

test('software 0.1.0 Host lock is read-only until explicit 0.2.0 confirmation',async t=>{
 const f=fixture(t)
 await f.login(f.client,true)
 const a=await f.make('Software-legacy-lock')
 const old=JSON.parse(readFileSync(new URL('legacy-plan.json',import.meta.url)))
 const seeded=f.store.transact(f.store.snapshot().revision,tx=>{
  tx.run('INSERT INTO domain_plans VALUES(?,?,?,?,?)',[a.projectId,a.versionId,1,'owner',JSON.stringify(old)])
  tx.run('INSERT OR REPLACE INTO engineering_profiles VALUES(?,?,?,?,?)',[a.projectId,a.versionId,1,JSON.stringify(old.domains),'[]'])
 })
 assert.equal(seeded.kind,'applied')
 let current=await f.read(a)
 assert.equal(current.extension.stale,false)
 assert.equal(current.extension.plan.digest,old.planDigest)
 assert.equal(current.extension.plan.nodes.find(n=>n.id==='IT').phase,'testing')
 assert.equal(locked(f.store,{project:a.projectId,version:a.versionId}).planDigest,old.planDigest)
 const next=await f.read({...a,previewType:'software.development'})
 assert.notEqual(next.digest,old.planDigest)
 assert.deepEqual(next.nodes.map(n=>n.id),['PRD','ARCH','D1','IT','Q1','Q2','Q3','QA'])
 assert.equal(next.nodes.find(n=>n.id==='IT').phase,'implementation')
 assert.equal(next.nodes.some(n=>generalIds.includes(n.id)),false)
 await f.post(a,'pin',{type:'software.development',facets:[],digest:old.planDigest,confirm:true},409)
 await f.post(a,'pin',{type:'software.development',facets:[],digest:next.digest},422)
 assert.equal((await f.read(a)).extension.plan.digest,old.planDigest)
 await f.post(a,'pin',{type:'software.development',facets:[],digest:next.digest,confirm:true})
 current=await f.read(a)
 assert.equal(current.extension.plan.digest,next.digest)
 assert.equal(current.extension.plan.nodes.find(n=>n.id==='IT').phase,'implementation')
 const history=f.check(await f.host.handle({method:'GET',path:base+'engineering',query:{...a,history:'plans'},cookie:f.client.cookie,origin:ORIGIN})).items
 assert.ok(history.some(p=>p.digest===old.planDigest))
 assert.ok(history.some(p=>p.digest===next.digest))
})
