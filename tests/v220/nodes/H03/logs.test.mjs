// No key leaves the host. A real credential goes to a real loopback service through the gateway,
// and everything the host keeps — log records, replies, stored rows, snapshots — is searched for it.
// The module itself is given reference lookup alone: the value belongs to the gateway.
import test from 'node:test'
import assert from 'node:assert/strict'
import {CREDENTIAL,SECRET,approve,bindCommand,checkCommand,load,rows,saveCommand,setup,withService} from './fixtures.mjs'

const on=port=>({schemaVersion:1,source:'LOCAL_COMPAT',model:'m1',parameters:{temperature:0.2},inputLimit:8192,timeoutSec:60,
  credentialRef:CREDENTIAL,enabled:true,endpoint:{host:'127.0.0.1',port,path:'/v1'}})
const TABLES=['model_bindings','model_cli_models','model_profiles','model_checks','model_policies','commands']

test('no log record, reply, stored row or snapshot carries the credential, a header or a request body; the module is given reference lookup alone',async()=>{
  await withService({},async service=>{
    const {createLoopbackGateway}=await load('models/gateway.ts')
    const asked=[]
    const source={has:async ref=>ref===CREDENTIAL,header:async ref=>{asked.push(ref);return ref===CREDENTIAL?`Bearer ${SECRET}`:null}}
    const s=await setup({gateway:createLoopbackGateway(source)})
    try{
      approve(s.store,service.port)
      const replies=[]
      replies.push(await checkCommand(s.owner,{candidate:on(service.port),probes:['generation','tools']},'c1'))
      const check=replies[0].body.check
      replies.push(await saveCommand(s.owner,{candidate:on(service.port),checkId:check.checkId},'s1'))
      replies.push(await saveCommand(s.owner,{candidate:on(9001),checkId:check.checkId},'s-refused'))
      replies.push(await checkCommand(s.alice,{candidate:on(service.port)},'c-member'))
      replies.push(await bindCommand(s.owner,s.P.projectId,{mode:'OFF'},'off'))
      const resolution=await s.policy.resolveProfile(s.ownerAccountId,s.Q.projectId,{generation:true,tools:true})
      assert.deepEqual(replies.map(reply=>reply.status),[200,200,422,403,202])
      assert.equal(resolution.ok,true)
      assert.equal(service.hits.length,5,'the probes really went out: five requests, four of them carrying the credential')
      assert.equal(service.hits.filter(hit=>hit.credential).length,4)
      // Only the gateway ever asked for the value: once per credential-carrying probe.
      assert.deepEqual(asked,[CREDENTIAL,CREDENTIAL,CREDENTIAL,CREDENTIAL])
      assert.deepEqual(Object.keys(s.credentials),['has'],'what the module was given')
      assert.equal(s.refs.calls.every(([operation])=>operation==='has'),true)
      // Everything the host wrote or answered, searched for the credential and for anything that could carry one.
      const stored=TABLES.map(table=>rows(s.store,`SELECT * FROM ${table}`)),failures=replies.map(reply=>reply.body.error??{})
      const kept=[s.records,stored,replies.map(reply=>reply.body),resolution]
      const text=JSON.stringify(kept)
      assert.equal(text.includes(SECRET),false,'the credential itself')
      assert.equal(/authorization|\bBearer\b|set-cookie|csrf/i.test(JSON.stringify([s.records,stored,failures])),false,
        'a header name, a cookie or a token in a log record, a stored row or a failure')
      // A log record states what was asked and how it was answered: a header, a cookie or a body never reaches it.
      for(const record of s.records)
        for(const key of Object.keys(record))
          assert.equal(/cookie|token|password|header|body|parameters|messages|credential(?!Ref)/i.test(key),false,JSON.stringify(record))
      // The reference is kept: an opaque name, and nothing readable in it.
      assert.equal(text.includes(CREDENTIAL),true)
    }finally{s.space.remove()}
  })
})

test('an unexpected failure inside a handler is logged by its kind alone, never by its message',async()=>{
  const s=await setup()
  try{
    s.gate.answer=async()=>{throw new Error('the service said: '+SECRET)}
    const reply=await checkCommand(s.owner,{candidate:on(8001)},'c1')
    assert.deepEqual([reply.status,reply.body.error.code],[500,'INTERNAL'])
    const record=s.records.find(r=>r.status===500)
    assert.deepEqual([record.code,record.cause],['INTERNAL','Error'])
    assert.equal(JSON.stringify(s.records).includes(SECRET),false)
    assert.equal(JSON.stringify(reply.body).includes(SECRET),false)
  }finally{s.space.remove()}
})
