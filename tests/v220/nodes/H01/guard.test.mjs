// The order of a write is fixed by CORE §2: same-origin session, origin, anti-forgery, then the
// command's permission and target. Each step answers before the next one is looked at.
import test from 'node:test'
import assert from 'node:assert/strict'
import {ORIGIN,OTHER,PASSWORD,login,raw,setup} from './fixtures.mjs'

const write={method:'POST',path:'/api/v1/projects',body:{schemaVersion:1,commandId:'c1',scope:{kind:'GLOBAL'},
  expectedRevision:0,action:'createProject',payload:{name:'P'}}}

test('a write without a session is refused before its origin or body is looked at',async()=>{
  const {host,memory}=await setup()
  for(const origin of [ORIGIN,OTHER,undefined]) {
    const reply=await raw(host,{...write,origin})
    assert.equal(reply.status,401)
    assert.deepEqual([reply.body.error.code,reply.body.error.actions],['SESSION_REQUIRED',['setup']])
  }
  assert.equal(memory.rows.commands.size,0)
})

test('a write from another origin, or with none, is refused although the session is live',async()=>{
  const {host,memory}=await setup()
  const {client}=await login(host,'owner',PASSWORD,{firstRun:true})
  for(const origin of [OTHER,'null','http://127.0.0.1:4174','http://127.0.0.1:4173/',undefined]) {
    const reply=await client.send('POST','/api/v1/projects',write.body,{origin,csrf:client.csrf})
    assert.equal(reply.status,403,origin)
    assert.equal(reply.body.error.code,'ORIGIN_REFUSED')
  }
  assert.equal(memory.rows.commands.size,0)
})

test('a write without the anti-forgery token of the live session is refused',async()=>{
  const {host,memory}=await setup()
  const {client}=await login(host,'owner',PASSWORD,{firstRun:true})
  for(const csrf of [undefined,'',client.csrf+'x',client.csrf.slice(1)]) {
    const reply=await client.send('POST','/api/v1/projects',write.body,{csrf})
    assert.equal(reply.status,403,JSON.stringify(csrf))
    assert.equal(reply.body.error.code,'CSRF_REFUSED')
  }
  assert.equal(memory.rows.commands.size,0)
})

test('the anti-forgery token of a former login does not fit the current session',async()=>{
  const {host,memory}=await setup()
  const {client}=await login(host,'owner',PASSWORD,{firstRun:true})
  const former=client.csrf
  await client.send('POST','/api/v1/session',{name:'owner',password:PASSWORD})
  const reply=await client.send('POST','/api/v1/projects',write.body,{csrf:former})
  assert.equal(reply.status,403)
  assert.equal(reply.body.error.code,'CSRF_REFUSED')
  assert.equal(memory.rows.commands.size,0)
})

test('a login from another origin is refused before the password is read',async()=>{
  const {host,hasher,memory}=await setup()
  const {calls}=hasher
  for(const origin of [OTHER,'null',undefined]) {
    const reply=await raw(host,{method:'POST',path:'/api/v1/session',origin,body:{name:'owner',password:PASSWORD,firstRun:true}})
    assert.equal(reply.status,403,origin)
    assert.equal(reply.body.error.code,'ORIGIN_REFUSED')
  }
  assert.deepEqual(calls,{hash:1,verify:0})
  assert.equal(memory.rows.accounts.size,0)
})

test('logout is a write too: another origin cannot end the session',async()=>{
  const {host,memory}=await setup()
  const {client}=await login(host,'owner',PASSWORD,{firstRun:true})
  for(const override of [{origin:OTHER},{csrf:undefined}]) {
    const reply=await client.send('DELETE','/api/v1/session',undefined,override)
    assert.equal(reply.status,403)
  }
  assert.equal(memory.rows.sessions.size,1)
})

test('every refusal carries a trace, retryability and repair actions, and nothing else',async()=>{
  const {host}=await setup()
  const reply=await raw(host,{...write,origin:ORIGIN})
  assert.deepEqual(Object.keys(reply.body.error).sort(),['actions','code','retryable','traceId'])
  assert.equal(reply.body.error.retryable,false)
  const traces=new Set()
  for(let i=0;i<3;i++)traces.add((await raw(host,{...write,origin:ORIGIN})).body.error.traceId)
  assert.equal(traces.size,3)
  const {client}=await login(host,'owner',PASSWORD,{firstRun:true})
  const forbidden=await client.send('GET','/api/v1/projects/no-such-project/versions')
  assert.equal(forbidden.status,404)
  assert.deepEqual(forbidden.body.error.actions,[])
})

test('with session, origin and token in place the write reaches the command rules',async()=>{
  const {host}=await setup()
  const {client}=await login(host,'owner',PASSWORD,{firstRun:true})
  const reply=await client.send('POST','/api/v1/projects',write.body)
  assert.equal(reply.status,202,JSON.stringify(reply.body))
  assert.equal(reply.body.state,'SUCCEEDED')
})
