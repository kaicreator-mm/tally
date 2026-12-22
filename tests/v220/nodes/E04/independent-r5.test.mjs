import test from 'node:test'
import assert from 'node:assert/strict'
import {createChatProvider} from '../../../../apps/tally-host/src/chat-provider/index.ts'
import {createConversations,CONVERSATIONS} from '../../../../apps/tally-host/src/conversations/index.ts'
import {createNew} from '../../../../apps/tally-host/src/storage/index.ts'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

function setup(t){
  const directory=mkdtempSync(join(tmpdir(),'chat-'))
  const db=createNew({directory,namespace:'test',migrations:CONVERSATIONS}).store
  t.after(()=>{db.close();rmSync(directory,{recursive:true,force:true})})
  const key={projectId:'orders',versionId:'v1',phase:'testing',taskId:'Q2'}
  const chat=createConversations(db,{now:()=>1,access:()=>({revision:1,allowedFields:['method','note'],deleted:false,blocked:false,frozen:false,graphExists:false})})
  const ctx={who:'a',id:chat.getOrCreate('a',{kind:'TASK',key}).id}
  const append=(seq,text)=>chat.append('a',ctx.id,seq-1,{schemaVersion:1,clientMessageId:'m'+seq,event:{kind:'text',text}})
  const cmd=()=>{const x=chat.read('a',ctx.id);return {commandId:'c'+x.last,expectedCheckpoint:x.checkpoint,throughSeq:x.last,
    targetRevision:1,expectedRevision:x.revision,formPatch:{method:'test',note:'private note'}}}
  append(1,'prior scope')
  chat.complete('a',ctx.id,cmd())
  append(2,'check resume at 30 percent')
  const proof=[],calls=[],answers=[]
  const snap={source:'LOCAL_COMPAT',model:'small',profileId:'low',policyRevision:2,profileRevision:3,adapter:'local-compat',
    credentialRef:'opaque-secret',endpoint:{host:'127.0.0.1',port:8080,path:'/v1'},inputLimit:4096,timeoutSec:10,digest:'d'.repeat(64)}
  const ports={chat,policy:{resolveProfile:async()=>({ok:true,value:{...snap}})},
    permits:()=>({sendText:true,fields:{method:'string'},keepOutput:true,repairs:1}),
    tokenCount:s=>s.length,send:async(s,data,signal)=>{calls.push({model:s.model,data});return answers.shift()?.(data)},
    record:async r=>{proof.push(structuredClone(r))}}
  const ask=()=>({...ctx,cmd:cmd(),mode:'model'})
  return {ports,create:()=>createChatProvider(ports),chat,ask,calls,answers,proof,snap,append}
}
const draft=(data,formPatch={method:'retry'})=>({kind:'output',value:{intervalDigest:data.intervalDigest,formPatch}})
test('a non-string field cannot leave as a string-only grant',async t=>{
 const {create,ask,calls,answers}=setup(t)
 const q=ask();q.cmd.formPatch.method=true
 answers.push(d=>draft(d))
 await create().suggestForm(q)
 assert.ok(calls.every(({data})=>!Object.hasOwn(data.form,'method')||typeof data.form.method==='string'))
})
