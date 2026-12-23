import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {registerMigrations,registerRoutes} from '../../../../apps/tally-host/src/routes/index.ts'
import {createNew} from '../../../../apps/tally-host/src/storage/index.ts'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'

async function scenario(t,simulateProject){
 const directory=mkdtempSync(join(tmpdir(),'tally-sim-access-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true,maxRetries:30,retryDelay:30})})
 const host=registerRoutes(store,{origin:ORIGIN,installedGeneration:1,simulateProject,directEnv:{}}),client=browser(host)
 await client.send('POST','/api/v1/session',{name:'owner',password:PASSWORD,firstRun:true})
 const p='/api/v1/projects'
 const projectId=(await client.command(p,{commandId:'p',scope:{kind:'GLOBAL'},action:'createProject',payload:{name:'Orders'}})).body.evidenceRefs[0]
 const versionId=(await client.command(p+'/'+projectId+'/versions',{commandId:'v',scope:{kind:'PROJECT',projectId,versionId:null},action:'createVersion',payload:{canonicalVersion:'1'}})).body.evidenceRefs[0]
 const target={kind:'TASK',key:{projectId,versionId,phase:'requirements',taskId:'PRD'}}
 const thread=(await client.send('POST','/api/v1/threads',target)).body
 const path='/api/v1/threads/'+thread.id
 await client.send('POST',path+'/messages',{after:0,message:{schemaVersion:1,clientMessageId:'a',event:{kind:'text',text:'orders'}}})
 return client.send('POST',path+'/complete',{commandId:'done',expectedRevision:1,expectedCheckpoint:0,throughSeq:1,formPatch:{},targetRevision:1})
}

test('installed simulation composition issues a real task request instead of notes-only',async t=>{
 const done=await scenario(t,true)
 assert.equal(done.status,200)
 assert.equal(done.body.rounds[0].reason,'REQUESTED')
 assert.ok(done.body.rounds[0].requestId)
})

test('non-simulation installed composition preserves notes-only task behavior',async t=>{
 const done=await scenario(t,false)
 assert.equal(done.status,200)
 assert.equal(done.body.rounds[0].reason,'NOTES_ONLY')
})

test('simulation cold recovery routes to explicit resume with the same pin and reason checks',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tally-sim-recover-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true,maxRetries:30,retryDelay:30})})
 const pin='a'.repeat(64),calls=[]
 const unavailable=()=>{throw Error('generic operations recover must not be called')}
 const simulation={
  workflows:()=>null,specifications:()=>null,decideSpec:()=>null,evidence:()=>null,decideEvidence:()=>null,
  runtime:()=>null,switchOn:unavailable,observeHealth:unavailable,authorize:unavailable,stop:unavailable,
  inspect:(scope,operation)=>({scope,value:{effects:['preview-'+operation],digest:pin}}),
  deployment:()=>({pin,snapshot:{},port:{read:unavailable,send:unavailable,readback:unavailable}}),
  resume:async scope=>{calls.push(scope);return {ok:true,state:'SERVING',reasons:[],pin}},
 }
 const host=registerRoutes(store,{origin:ORIGIN,installedGeneration:1,simulation,directEnv:{}}),client=browser(host)
 await client.send('POST','/api/v1/session',{name:'owner',password:PASSWORD,firstRun:true})
 const projectId=(await client.command('/api/v1/projects',{commandId:'p',scope:{kind:'GLOBAL'},action:'createProject',payload:{name:'Orders'}})).body.evidenceRefs[0]
 const versionId=(await client.command('/api/v1/projects/'+projectId+'/versions',{commandId:'v',scope:{kind:'PROJECT',projectId,versionId:null},action:'createVersion',payload:{canonicalVersion:'1'}})).body.evidenceRefs[0]
 const rejected=await client.send('POST','/api/v1/recover',{projectId,versionId,phase:'operations',digest:pin,reason:''})
 assert.notEqual(rejected.status,200)
 assert.equal(calls.length,0)
 const done=await client.send('POST','/api/v1/recover',{projectId,versionId,phase:'operations',digest:pin,reason:'cold reopen'})
 assert.equal(done.status,200)
 assert.equal(done.body.state,'SERVING')
 assert.equal(calls.length,1)
 assert.equal(calls[0].projectId,projectId)
 assert.equal(calls[0].versionId,versionId)
 assert.equal(typeof calls[0].actor,'string')
})
