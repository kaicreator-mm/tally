import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {registerMigrations,registerRoutes} from '../../../../apps/tally-host/src/routes/index.ts'
import {createNew} from '../../../../apps/tally-host/src/storage/index.ts'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'

for(const mode of ['null','throws'])test('installed TASK stays notes-only when trusted workflow is absent: '+mode,async t=>{
 const directory=mkdtempSync(join(tmpdir(),'r91-access-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true})})
 const host=registerRoutes(store,{origin:ORIGIN,installedGeneration:1,workflows:()=>{
  if(mode==='throws')throw Error('SOURCE_UNAVAILABLE')
  return null
 }}),client=browser(host),base='/api/v1/'
 assert.equal((await client.send('POST',base+'session',{name:'owner',password:PASSWORD,firstRun:true})).status,200)
 const project=await client.command(base+'projects',{commandId:'project',action:'createProject',scope:{kind:'GLOBAL'},payload:{name:'Notes'}})
 const projectId=project.body.evidenceRefs[0]
 const version=await client.command(base+'projects/'+projectId+'/versions',{commandId:'version',action:'createVersion',
  scope:{kind:'PROJECT',projectId,versionId:null},payload:{canonicalVersion:'1.0.0'}})
 const versionId=version.body.evidenceRefs[0],key={projectId,versionId,phase:'implementation',taskId:'D1'}
 const opened=await client.send('POST',base+'threads',{kind:'TASK',key})
 assert.equal(opened.status,200,JSON.stringify(opened.body))
 const id=opened.body.id
 await client.send('POST',base+'threads/'+id+'/messages',{after:0,message:{schemaVersion:1,clientMessageId:'note',event:{kind:'text',text:'local note'}}})
 const complete=await client.send('POST',base+'threads/'+id+'/complete',{commandId:'complete',expectedRevision:1,expectedCheckpoint:0,
  throughSeq:1,formPatch:{},targetRevision:opened.body.targetRevision})
 assert.equal(complete.status,200,JSON.stringify(complete.body))
 assert.equal(complete.body.rounds[0].reason,'NOTES_ONLY')
 assert.equal(store.select('SELECT request FROM chat_outbox',[],1).length,0)
})
