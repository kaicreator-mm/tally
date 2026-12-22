import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {registerMigrations,registerRoutes} from '../../../../apps/tally-host/src/routes/index.ts'
import {createNew} from '../../../../apps/tally-host/src/storage/index.ts'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'

function setup(t){
 const directory=mkdtempSync(join(tmpdir(),'tally-acceptance-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50})})
 const host=registerRoutes(store,{origin:ORIGIN}),client=browser(host)
 const post=(path,body)=>client.send('POST','/api/v1/'+path,body)
 const get=(path,query)=>host.handle({method:'GET',path:'/api/v1/'+path,cookie:client.cookie,query})
 return {store,host,client,post,get}
}

async function loginScope(client,prefix='c'){
 await client.send('POST','/api/v1/session',{name:'alice',password:PASSWORD,firstRun:true})
 const projectId=(await client.command('/api/v1/projects',{commandId:prefix+'p',scope:{kind:'GLOBAL'},action:'createProject',
  payload:{name:'Orders'}})).body.evidenceRefs[0]
 const versionId=(await client.command('/api/v1/projects/'+projectId+'/versions',{commandId:prefix+'v',
  scope:{kind:'PROJECT',projectId,versionId:null},action:'createVersion',payload:{canonicalVersion:'2.2'}})).body.evidenceRefs[0]
 return {projectId,versionId}
}

test('project-detail saves goal and acceptance separately, reads them back and rejects conflicts',async t=>{
 const {post,get,client}=setup(t)
 const {projectId,versionId}=await loginScope(client)
 const scope={projectId,versionId},goal='restore rows',acceptance='all rows restored'
 // Invalid criteria are refused before anything is stored.
 for(const bad of ['', '   ', 'x'.repeat(4097), 5, null, {}])
  assert.equal((await post('project-detail',{...scope,content:goal,acceptance:bad})).status,422,String(bad))
 assert.equal((await post('project-detail',{projectId,content:'org/repo',acceptance:'not a version'})).status,422)
 const before=(await get('project-detail',{projectId})).body.items
 assert.deepEqual(before,[])
 const created=await post('project-detail',{...scope,content:goal,acceptance})
 assert.equal(created.status,200)
 assert.deepEqual(created.body,{content:goal,acceptance})
 // The goal stays exactly the goal; acceptance is its own field and row.
 const row=(await get('project-detail',{projectId})).body.items.find(item=>item.version===versionId)
 assert.deepEqual(row,{version:versionId,content:goal,acceptance})
 assert.equal(row.content,goal)
 assert.equal(row.content.includes(acceptance),false)
 // Replaying the same pair is idempotent; changing either half is a conflict and leaves the store unchanged.
 assert.equal((await post('project-detail',{...scope,content:goal,acceptance})).status,200)
 assert.equal((await post('project-detail',{...scope,content:goal,acceptance:'other acceptance'})).status,409)
 assert.equal((await post('project-detail',{...scope,content:'other goal',acceptance})).status,409)
 assert.deepEqual((await get('project-detail',{projectId})).body.items.find(item=>item.version===versionId),
  {version:versionId,content:goal,acceptance})
 // A second version may keep a legacy content-only detail, then read back with null acceptance.
 const version2=(await client.command('/api/v1/projects/'+projectId+'/versions',{commandId:'v2',expectedRevision:1,
  scope:{kind:'PROJECT',projectId,versionId:null},action:'createVersion',payload:{canonicalVersion:'2.3'}})).body.evidenceRefs[0]
 assert.equal((await post('project-detail',{projectId,versionId:version2,content:'legacy goal'})).status,200)
 const legacy=(await get('project-detail',{projectId})).body.items.find(item=>item.version===version2)
 assert.deepEqual(legacy,{version:version2,content:'legacy goal',acceptance:null})
 // A failed content change with acceptance rolls back atomically: no acceptance is written.
 assert.equal((await post('project-detail',{projectId,versionId:version2,content:'changed goal',acceptance:'new acceptance'})).status,409)
 assert.deepEqual((await get('project-detail',{projectId})).body.items.find(item=>item.version===version2),
  {version:version2,content:'legacy goal',acceptance:null})
 // Same content can backfill acceptance on an old record without losing its goal.
 assert.equal((await post('project-detail',{projectId,versionId:version2,content:'legacy goal',acceptance:'backfilled'})).status,200)
 assert.deepEqual((await get('project-detail',{projectId})).body.items.find(item=>item.version===version2),
  {version:version2,content:'legacy goal',acceptance:'backfilled'})
 // The 4096-character boundary is accepted; one more is refused.
 const version3=(await client.command('/api/v1/projects/'+projectId+'/versions',{commandId:'v3',expectedRevision:2,
  scope:{kind:'PROJECT',projectId,versionId:null},action:'createVersion',payload:{canonicalVersion:'2.4'}})).body.evidenceRefs[0]
 assert.equal((await post('project-detail',{projectId,versionId:version3,content:'max',acceptance:'a'.repeat(4096)})).status,200)
 const row3=(await get('project-detail',{projectId})).body.items.find(item=>item.version===version3)
 assert.equal(row3.acceptance.length,4096)
})

test('version-record exposes acceptance and returns null for old records',async t=>{
 const {post,get,client}=setup(t)
 const {projectId,versionId}=await loginScope(client,'r')
 const goal='restore snapshot',acceptance='all rows restored exactly'
 assert.equal((await post('project-detail',{projectId,versionId,content:goal,acceptance})).status,200)
 const record=(await get('version-record',{projectId,versionId})).body
 assert.equal(record.goal,goal)
 assert.equal(record.acceptance,acceptance)
 assert.equal(record.goal.includes(acceptance),false)
 // An old record with no acceptance row still reads and reports null.
 const version2=(await client.command('/api/v1/projects/'+projectId+'/versions',{commandId:'rv2',expectedRevision:1,
  scope:{kind:'PROJECT',projectId,versionId:null},action:'createVersion',payload:{canonicalVersion:'2.3'}})).body.evidenceRefs[0]
 assert.equal((await post('project-detail',{projectId,versionId:version2,content:'legacy goal'})).status,200)
 const legacy=(await get('version-record',{projectId,versionId:version2})).body
 assert.equal(legacy.goal,'legacy goal')
 assert.equal(legacy.acceptance,null)
})

test('version acceptance migration preserves existing project_detail rows and adds its own table',()=>{
 const migrations=registerMigrations()
 const goal=migrations.find(item=>item.id==='project-detail/1')
 const acceptance=migrations.find(item=>item.id==='version-acceptance/1')
 assert.ok(goal&&acceptance)
 assert.ok(migrations.indexOf(goal)<migrations.indexOf(acceptance))
 const sql=new DatabaseSync(':memory:')
 const tx={run:(s,p)=>sql.prepare(s).run(...p),get:(s,p)=>sql.prepare(s).get(...p)}
 goal.apply(tx)
 tx.run('INSERT INTO project_detail VALUES(?,?,?)',['p','v','old goal'])
 acceptance.apply(tx)
 assert.deepEqual({...tx.get('SELECT * FROM project_detail WHERE project=? AND version=?',['p','v'])},
  {project:'p',version:'v',content:'old goal'})
 assert.equal(tx.get('SELECT count(*) AS n FROM version_acceptance',[]).n,0)
 tx.run('INSERT INTO version_acceptance VALUES(?,?,?)',['p','v','old acceptance'])
 assert.equal(tx.get('SELECT acceptance FROM version_acceptance WHERE project=? AND version=?',['p','v']).acceptance,'old acceptance')
})
