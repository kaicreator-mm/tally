import {setup,candidate,checkCommand,saveCommand,bindCommand} from '../../../../tests/v220/nodes/H03/fixtures.mjs'
import {createChatProvider,localChatTransport} from '../../../../apps/tally-host/src/chat-provider/index.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
test('recheck after an async header lookup, before sending any bytes',async t=>{
const real=globalThis.fetch
t.after(()=>{globalThis.fetch=real})
const s=await setup()
try {
 const c=candidate(),who='id_alice',projectId=s.P.projectId
 const checked=(await checkCommand(s.owner,{candidate:c,probes:['generation']},'check-probe')).body.check
 const saved=await saveCommand(s.owner,{candidate:c,checkId:checked.checkId},'save-probe')
 assert.equal(checked.passed,true);assert.equal(saved.status,200)
 let unblock,notify
 const pending=new Promise(r=>unblock=r),entered=new Promise(r=>notify=r)
 const transport=localChatTransport(async()=>{notify();await pending;return 'fixture'})
 globalThis.fetch=async()=>{sent++;return Response.json({model:'m1',choices:[{finish_reason:'stop',message:{content:'{}'}}]})}
 let sent=0
 const chat={read:()=>({target:{kind:'TASK',key:{projectId,versionId:'v1',taskId:'D2',phase:'implementation'}}}),
 interval:()=>({fromExclusive:0,toInclusive:1,intervalDigest:'a'.repeat(64),items:[{message:{event:{kind:'text',text:'dummy'}}}],form:{}})}
 const provider=createChatProvider({chat,policy:s.policy,permits:()=>({fields:{},sendText:true,keepOutput:false,repairs:0}),record:async()=>{},tokenCount:()=>1,send:transport})
 const run=provider.suggestForm({who,id:'demo',mode:'model',cmd:{}})
 await entered
 const off=await bindCommand(s.owner,projectId,{mode:'OFF'},'force-off')
 assert.equal(off.status,202);assert.equal(sent,0)
 unblock()
 const ans=await run
 assert.equal(sent,0)
 assert.equal(ans.reason,'STALE')
}finally{s.space.remove()}
})
