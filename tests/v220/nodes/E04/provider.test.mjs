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
test('first invalid answer remains visible after a bounded repair, draft never executes',async t=>{
  const {create,ask,calls,proof,answers,chat}=setup(t)
  answers.push(d=>draft(d,{authorized:true}),d=>draft(d))
  const q=ask(),res=await create().suggestForm(q)
  assert.equal(res.state,'suggestion')
  assert.deepEqual(res.form,{method:'retry',note:'private note'})
  assert.deepEqual(proof.map(p=>p.status),['INVALID','VALID'])
  assert.deepEqual(proof.map(p=>p.order),[1,2])
  assert.notEqual(proof[0].outputDigest,proof[1].outputDigest)
  assert.equal(proof[1].previous,proof[0].outputDigest)
  assert.equal(proof[0].task.taskId,'Q2')
  assert.doesNotMatch(JSON.stringify([proof,calls]),/opaque-secret|private note|prior scope|authorized/)
  assert.equal(chat.history(q.who,q.id).length,1)
})
test('only new interval enters the prompt, two explicit profiles, summaries bound to input',async t=>{
  const {create,ask,calls,answers,proof,snap,chat}=setup(t),q=ask(),p=create()
  answers.push(d=>draft(d),d=>({kind:'output',value:{intervalDigest:d.intervalDigest,text:'resume at 30 percent'}}))
  await p.suggestForm(q)
  Object.assign(snap,{model:'large',profileRevision:4,digest:'b'.repeat(64)})
  const res=await p.summarizeInterval(q)
  assert.deepEqual(proof.map(v=>[v.source.model,v.source.profileRevision]),[['small',3],['large',4]])
  assert.match(JSON.stringify(calls),/check resume/)
  assert.doesNotMatch(JSON.stringify(calls),/prior scope|private note/)
  assert.equal(chat.complete(q.who,q.id,q.cmd,res.proposal).summary.text,'resume at 30 percent')
})
test('refusal, truncation, no observation, gateway failure and manual editing are distinct',async t=>{
  const {create,ask,calls,answers,ports,proof}=setup(t)
  answers.push(()=>({kind:'refusal'}),()=>({kind:'truncated'}),()=>null,()=>{throw Error('opaque-secret')})
  for(const expected of ['REFUSAL','TRUNCATED','NO_OUTPUT','UNAVAILABLE']){
    const result=await create().suggestForm(ask())
    assert.equal(result.reason,expected)
    assert.equal(result.form.method,'test')
  }
  ports.policy.resolveProfile=async()=>({ok:false,error:{code:'MODEL_UNAVAILABLE'}})
  assert.equal((await create().suggestForm(ask())).reason,'NO_MODEL')
  const manual=await create().summarizeInterval({...ask(),mode:'manual'})
  assert.match(manual.proposal.text,/check resume/)
  assert.equal(proof.at(-1).status,'MANUAL')
  assert.equal(calls.length,4)
  assert.doesNotMatch(JSON.stringify(proof),/opaque-secret/)
})
test('field types, HTML, privileged suggestions, changed approval and oversized input fail closed',async t=>{
  const {create,ask,answers,ports,calls,snap,proof}=setup(t)
  ports.permits=()=>({sendText:true,fields:{method:'string'},keepOutput:false,repairs:0})
  for(const bad of [{method:'<script>x</script>'},{extra:'yes'},{method:2},{passed:true}]){
    answers.push(d=>draft(d,bad))
    assert.equal((await create().suggestForm(ask())).reason,'INVALID')
    assert.equal(proof.at(-1).outputDigest,null)
  }
  answers.push(d=>{snap.profileRevision++;snap.digest='c'.repeat(64);return draft(d)})
  assert.equal((await create().suggestForm(ask())).reason,'STALE')
  snap.inputLimit=2
  assert.equal((await create().suggestForm(ask())).reason,'CONTEXT_INSUFFICIENT')
  ports.permits=()=>({sendText:false,fields:{},keepOutput:false,repairs:0})
  assert.equal((await create().suggestForm(ask())).reason,'PROTECTED')
  assert.equal(calls.length,5)
})
test('real local HTTP transport is pinned, redirects are not followed and no credentials enter the audit',async t=>{
  const {createServer}=await import('node:http')
  const {localChatTransport}=await import('../../../../apps/tally-host/src/chat-provider/index.ts')
  const {ports,snap,ask,create,proof}=setup(t)
  let count=0,redirect=false
  const server=createServer(async(req,res)=>{
    count++
    if(redirect){res.writeHead(307,{location:'/other'});res.end();return}
    assert.equal(req.url,'/v1/chat/completions')
    assert.equal(req.headers.authorization,'test-credential')
    let body=''
    for await(const part of req)body+=part
    assert.doesNotMatch(body,/private note|prior scope|opaque-secret/)
    const payload=JSON.parse(body),data=JSON.parse(payload.messages[1].content)
    res.end(JSON.stringify({model:payload.model,choices:[{finish_reason:'stop',message:{content:JSON.stringify(draft(data).value)}}]}))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.closeAllConnections();server.close()})
  snap.endpoint.port=server.address().port
  ports.send=localChatTransport(async()=> 'test-credential')
  assert.equal((await create().suggestForm(ask())).state,'suggestion')
  redirect=true
  assert.equal((await create().suggestForm(ask())).reason,'UNAVAILABLE')
  assert.equal(count,2)
  assert.doesNotMatch(JSON.stringify(proof),/test-credential|opaque-secret|private note/)
})
