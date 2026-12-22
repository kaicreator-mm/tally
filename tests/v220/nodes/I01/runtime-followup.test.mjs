import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {registerMigrations,registerRoutes} from '../../../../apps/tally-host/src/routes/index.ts'
import {createNew} from '../../../../apps/tally-host/src/storage/index.ts'
import {validateFollowUp} from '../../../../apps/tally-web/src/features/v220/delivery/model.ts'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'

const reply=(scope,value)=>({scope,value})

function setup(t,services={}){
 const directory=mkdtempSync(join(tmpdir(),'tally-runtime-followup-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50})})
 const host=registerRoutes(store,{origin:ORIGIN,...services}),client=browser(host)
 const post=(path,body)=>client.send('POST','/api/v1/'+path,body)
 const get=(path,query)=>host.handle({method:'GET',path:'/api/v1/'+path,cookie:client.cookie,query})
 return {store,host,client,post,get}
}

async function login(client,prefix='f'){
 const session=await client.send('POST','/api/v1/session',{name:'alice',password:PASSWORD,firstRun:true})
 const actor=session.body.session.accountId
 const projectId=(await client.command('/api/v1/projects',{commandId:prefix+'p',scope:{kind:'GLOBAL'},action:'createProject',payload:{name:'Orders'}})).body.evidenceRefs[0]
 const versionId=(await client.command('/api/v1/projects/'+projectId+'/versions',{commandId:prefix+'v',
  scope:{kind:'PROJECT',projectId,versionId:null},action:'createVersion',payload:{canonicalVersion:'2.2'}})).body.evidenceRefs[0]
 return {actor,projectId,versionId}
}

const history=[
 {source:'release/rel-42',decision:'rollback',actor:'ops',time:'2026-12-22T09:00:00.000Z'},
 {source:'release/rel-43',decision:'switch',actor:'ops',time:'2026-12-22T10:00:00.000Z'}
]
const release={candidate:'candidate-1',tree:'tree',artifact:'artifact',report:'report',target:'prod',baseline:'v2.1',
 eligible:true,independent:true,staged:true,conflict:false,unknown:false,permit:null,effects:['switch']}

test('runtime history is real provider data and follow-up creates a version with goal+acceptance readback',async t=>{
 let projectId,versionId
 const observed=[]
 const {post,get,client}=setup(t,{runtime:scope=>{
  observed.push(scope)
  return reply(scope,{runtime:{live:'v2.2',checks:[{id:'api',healthy:true}]},history,release})
 }})
 const scoped=await login(client)
 projectId=scoped.projectId;versionId=scoped.versionId
 const scope={projectId,versionId,phase:'operations'}
 const runtime=await get('runtime',scope)
 assert.equal(runtime.status,200)
 assert.deepEqual(runtime.body.history,history)
 assert.deepEqual(observed,[{actor:scoped.actor,projectId,versionId,phase:'operations'}])
 // The delivery follow-up port uses the existing createVersion command and project-detail
 // goal+acceptance persistence, carrying the exact runtime source/decision in the goal.
 const row=runtime.body.history[0]
 const details=validateFollowUp(row,{canonicalVersion:'2.3-followup',goal:'restore checkout after rollback',acceptance:'orders and refunds readable'})
 const record=(await get('projects',{})).body.data.find(x=>x.projectId===projectId)
 assert.ok(record)
 const created=await client.command('/api/v1/projects/'+projectId+'/versions',{
  commandId:'followup-version',scope:{kind:'PROJECT',projectId,versionId:null},expectedRevision:record.revision,
  action:'createVersion',payload:{canonicalVersion:details.versionName}
 })
 assert.equal(created.status,202)
 const followUpVersion=created.body.evidenceRefs[0]
 assert.ok(followUpVersion)
 const persisted=await post('project-detail',{projectId,versionId:followUpVersion,content:details.goal,acceptance:details.acceptance})
 assert.equal(persisted.status,200,JSON.stringify(persisted.body))
 assert.deepEqual(persisted.body,{content:details.goal,acceptance:details.acceptance})
 const readback=await get('version-record',{projectId,versionId:followUpVersion})
 assert.equal(readback.status,200,JSON.stringify(readback.body))
 assert.equal(readback.body.projectId,projectId)
 assert.equal(readback.body.versionId,followUpVersion)
 assert.equal(readback.body.version,details.versionName)
 assert.equal(readback.body.goal,details.goal)
 assert.equal(readback.body.acceptance,details.acceptance)
 assert.ok(readback.body.goal.includes(row.source))
 assert.ok(readback.body.goal.includes(row.decision))
 assert.equal(readback.body.goal.includes(details.acceptance),false)
 // The project catalog lists the real version; no other version was touched.
 const versions=(await get('projects/'+projectId+'/versions',{})).body.data
 assert.deepEqual(versions.map(v=>v.canonicalVersion),['2.2',details.versionName])
 assert.equal((await get('version-record',{projectId,versionId})).body.goal,null)
})

test('follow-up validation refuses invalid input before any version is created',async t=>{
 const {get,client}=setup(t,{runtime:scope=>reply(scope,{runtime:{live:'v2.2',checks:[]},history,release})})
 const scoped=await login(client)
 assert.throws(()=>validateFollowUp(history[0],{canonicalVersion:'',goal:'fix',acceptance:'done'}),Error)
 assert.throws(()=>validateFollowUp(history[0],{canonicalVersion:'2.3',goal:'',acceptance:'done'}),Error)
 assert.throws(()=>validateFollowUp(history[0],{canonicalVersion:'2.3',goal:'fix',acceptance:''}),Error)
 const versions=(await get('projects/'+scoped.projectId+'/versions',{})).body.data
 assert.deepEqual(versions.map(v=>v.canonicalVersion),['2.2'])
})
