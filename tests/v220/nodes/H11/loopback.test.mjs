// A real local transport to a synthetic account. No GitHub session, OAuth tokens or CI credentials.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {createBindings} from '../../../../apps/tally-host/src/integrations/index.ts'

test('controlled account round trip, cancellation, expiry, repository and connector identity',async t=>{
  const calls=[]
  let counter=0,now=10,repoId='12',state='pending'
  const server=createServer((req,res)=>{
    calls.push(req.url)
    assert.equal(req.socket.remoteAddress,'127.0.0.1')
    assert.equal(req.headers.authorization,undefined)
    const identity={account:'fixture',repoId,credentialRef:'local-ref',revision:1,expires:now+100}
    const challenge=()=>({handle:'local-'+(++counter),userCode:'test-only',verificationUri:'https://github.com/login/device',expires:now+10})
    res.writeHead(200,{'content-type':'application/json'})
    res.end(JSON.stringify(req.url==='/issue'?challenge():req.url==='/poll'&&state==='pending'?null:identity))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.closeAllConnections();server.close()})
  const request=async name=>(await fetch('http://127.0.0.1:'+server.address().port+'/'+name,
    {redirect:'error',signal:AbortSignal.timeout(3000)})).json()
  const revoked=new Set()
  const service=createBindings({now:()=>now,lookup:(subject,project,provider)=>({
    subject,project,account:'fixture',repoId:'12',connection:provider,revision:1,expires:2000}),
    device:{begin:()=>request('issue'),poll:h=>{assert(!revoked.has(h));return request('poll')},revoke:h=>revoked.add(h)},
    integrations:{github:()=>request('github'),woodpecker:()=>request('woodpecker')}})
  const open=()=>service.beginDeviceAuth('me','project')
  const a=await open()
  assert.equal((await service.poll('me',a.id)).status,'pending')
  service.cancel('me',a.id)
  await assert.rejects(service.poll('me',a.id),/EXPIRED/)
  const b=await open()
  now+=11
  await assert.rejects(service.poll('me',b.id),/EXPIRED/)
  assert.equal(revoked.size,2)
  state='confirmed'
  const c=await open()
  const verified=await service.poll('me',c.id)
  assert.equal(verified.status,'bound')
  assert.doesNotMatch(JSON.stringify(verified),/local-ref|test-only|handle/)
  now+=101
  assert.throws(()=>service.readIdentity('me','project','github',1),/STALE/)
  const next=await open()
  assert.equal((await service.poll('me',next.id)).status,'bound')
  for(const provider of ['github','woodpecker']){
    const result=await service.probeBinding('me','project',provider)
    assert.equal(result.repoId,'12')
    assert.equal(service.readIdentity('me','project',provider,1).account,'fixture')
    repoId='13'
    await assert.rejects(service.probeBinding('me','project',provider),/IDENTITY/)
    assert.throws(()=>service.readIdentity('me','project',provider,1),/STALE/)
    repoId='12'
  }
  assert.deepEqual(calls,['/issue','/poll','/issue','/issue','/poll','/issue','/poll','/github','/github','/woodpecker','/woodpecker'])
})
