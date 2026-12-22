import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createNew} from '../../../../apps/tally-host/src/storage/index.ts'
import {CONVERSATIONS,createConversations} from '../../../../apps/tally-host/src/conversations/index.ts'
test('a revoked row at the head of the outbox must not hide later permitted rows',t=>{
 const directory=mkdtempSync(join(tmpdir(),'review-h09-'))
 const {store}=createNew({directory,namespace:'tally',migrations:CONVERSATIONS})
 t.after(()=>{store.close();rmSync(directory,{force:true,recursive:true})})
 let revoked=false
 const s=createConversations(store,{now:()=>1,access:(actor,t)=>revoked&&t.key.projectId==='one'?null:
 {revision:1,allowedFields:[],deleted:false,blocked:false,frozen:false,graphExists:false}})
 for(const projectId of ['one','two']){
  const {id}=s.getOrCreate('alice',{kind:'TASK',key:{projectId,versionId:'v2',phase:'implementation',taskId:'D2'}})
  s.append('alice',id,0,{schemaVersion:1,clientMessageId:'m1',event:{kind:'text',text:'fixture'}})
  s.complete('alice',id,{commandId:projectId,expectedRevision:1,expectedCheckpoint:0,throughSeq:1,formPatch:{},targetRevision:1})
 }
 revoked=true
 assert.equal(s.pending('alice',0,2).length,1)
 assert.deepEqual(s.pending('alice',0,1).map(c=>c.request.target.key.projectId),['two'])
})
