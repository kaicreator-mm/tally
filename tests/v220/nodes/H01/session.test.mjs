import test from 'node:test'
import assert from 'node:assert/strict'
import {Memory,ORIGIN,PASSWORD,load,loadPassword,loadPorts,login,raw,setup} from './fixtures.mjs'

const path='/api/v1/session'

test('a fresh host offers setup only, and setup needs no network and no model',async()=>{
  const {host,memory}=await setup()
  memory.calls.length=0
  const anonymous=await raw(host,{method:'GET',path})
  assert.equal(anonymous.status,401)
  assert.deepEqual(anonymous.body.error.actions,['setup'])
  const first=await raw(host,{method:'POST',path,origin:ORIGIN,body:{name:'owner',password:PASSWORD,firstRun:true}})
  assert.equal(first.status,200,JSON.stringify(first.body))
  assert.deepEqual([first.body.session.name,first.body.session.roles],['owner',['owner']])
  assert.equal(memory.rows.accounts.size,1)
  // Both requests touched the account, session, clock, id and log ports and no other: the host has
  // no model or network port to wait for.
  assert.deepEqual([...new Set(memory.calls.map(call=>call.split('.')[0]))].sort(),['accounts','clock','ids','log','sessions'])
})

test('the first-run claim closes once an account exists',async()=>{
  const {host,memory}=await setup()
  assert.equal((await login(host,'owner',PASSWORD,{firstRun:true})).reply.status,200)
  const again=await login(host,'mallory','another-pass-1',{firstRun:true})
  assert.equal(again.reply.status,403)
  assert.deepEqual([again.reply.body.error.code,again.reply.body.error.actions],['FIRST_RUN_CLOSED',['login']])
  assert.deepEqual([...memory.rows.accounts.values()].map(account=>account.name),['owner'])
  assert.equal(memory.rows.sessions.size,1,'the refused claim opens no session')
  // The account that exists still logs in as before.
  assert.equal((await login(host,'owner',PASSWORD)).reply.status,200)
})

test('an unknown account and a wrong password get the same answer at the same cost',async()=>{
  const {host,hasher}=await setup()
  const unknown=await login(host,'nobody','whatever-pass')
  const wrong=await login(host,'owner','not-the-password')
  assert.deepEqual(unknown.reply.body.error,{code:'AUTH_FAILED',traceId:unknown.reply.body.error.traceId,
    retryable:false,actions:['login']})
  for(const {reply} of [unknown,wrong]) {
    assert.equal(reply.status,401)
    assert.deepEqual(Object.keys(reply.body).sort(),['error'])
    assert.equal(reply.headers,undefined,'no cookie is set on a failure')
  }
  assert.equal(wrong.reply.body.error.code,'AUTH_FAILED')
  assert.equal(hasher.calls.verify,2,'the unknown account costs one password proof as well')
})

test('a weak first password and a malformed login body are invalid input',async()=>{
  const {host,memory}=await setup()
  const cases=[
    [{name:'owner',password:'short',firstRun:true},'password'],
    [{name:'owner',password:' padded-pass-1 ',firstRun:true},'password'],
    [{name:'bad name!',password:PASSWORD,firstRun:true},'name'],
    [{name:'owner',password:PASSWORD,firstRun:'yes'},'firstRun'],
    [{name:'owner',password:PASSWORD,firstRun:true,role:'owner'},'$'],
    [{name:'owner'},'$'],
    [['owner'],'$'],
  ]
  for(const [body,at] of cases) {
    const reply=await raw(host,{method:'POST',path,origin:ORIGIN,body})
    assert.equal(reply.status,422,JSON.stringify(body))
    assert.deepEqual([reply.body.error.code,reply.body.error.path],['INVALID_INPUT',at],JSON.stringify(body))
  }
  assert.equal(memory.rows.accounts.size,0)
})

test('a login rotates the cookie secret and the anti-forgery token, and retires the previous pair',async()=>{
  const {host,memory}=await setup()
  const {client}=await login(host,'owner',PASSWORD,{firstRun:true})
  const oldCookie=client.cookie,oldCsrf=client.csrf
  const sessionId=(await client.send('GET',path)).body.session.sessionId
  const rotated=await client.send('POST',path,{name:'owner',password:PASSWORD})
  assert.equal(rotated.status,200)
  const {cookie,csrf}=client
  assert.notEqual(cookie,oldCookie)
  assert.notEqual(csrf,oldCsrf)
  assert.notEqual(rotated.body.session.sessionId,sessionId)
  assert.equal(memory.rows.sessions.size,1)
  // The old secret is dead on the server, and the old token does not fit the new session.
  assert.equal((await raw(host,{method:'GET',path,cookie:oldCookie})).status,401)
  const replayed=await client.send('POST','/api/v1/projects',{},{cookie,csrf:oldCsrf})
  assert.equal(replayed.status,403)
  assert.equal(replayed.body.error.code,'CSRF_REFUSED')
})

test('the session cookie is HttpOnly, SameSite=Strict and scoped to the API path',async()=>{
  const {host}=await setup()
  const {reply}=await login(host,'owner',PASSWORD,{firstRun:true})
  const set=[reply.headers['set-cookie']].flat()
  assert.equal(set.length,1)
  const [pair,...attributes]=set[0].split(';').map(part=>part.trim())
  const secret=pair.slice('tally_session='.length)
  assert.match(pair,/^tally_session=[A-Za-z0-9_-]{43}$/)
  assert.deepEqual(attributes.sort(),['HttpOnly','Max-Age=43200','Path=/api/v1','SameSite=Strict'])
  assert.equal(reply.body.session.csrfToken.length,43)
  assert.notEqual(reply.body.session.csrfToken,secret)
  assert.equal(JSON.stringify(reply.body).includes(secret),false,'the cookie secret is never in a body')
})

test('logout ends the session on the server, not only in the browser',async()=>{
  const {host,memory}=await setup()
  const {client}=await login(host,'owner',PASSWORD,{firstRun:true})
  const cookie=client.cookie
  const closed=await client.send('DELETE',path)
  assert.equal(closed.status,200)
  assert.match([...closed.headers['set-cookie']].flat()[0],/Max-Age=0/)
  assert.equal(client.cookie,undefined)
  assert.equal(memory.rows.sessions.size,0)
  assert.equal((await raw(host,{method:'GET',path,cookie})).status,401)
})

test('a session dies with the epoch of its account, which a password change raises',async()=>{
  const {host,memory}=await setup()
  const {client}=await login(host,'owner',PASSWORD,{firstRun:true})
  for(const account of memory.rows.accounts.values())account.sessionEpoch+=1
  const reply=await client.send('GET',path)
  assert.equal(reply.status,401)
  assert.equal(memory.rows.sessions.size,0,'a dead session is removed, not answered')
})

test('a session expires at its stated instant and is not revived',async()=>{
  const {host,memory}=await setup()
  const {client}=await login(host,'owner',PASSWORD,{firstRun:true})
  memory.now='2026-12-20T20:59:59.999Z'
  assert.equal((await client.send('GET',path)).status,200)
  memory.now='2026-12-20T21:00:00.000Z'
  assert.equal((await client.send('GET',path)).status,401)
  memory.now='2026-12-20T09:00:00.000Z'
  assert.equal((await client.send('GET',path)).status,401)
  assert.equal(memory.rows.sessions.size,0)
})

test('GET /session returns the live subject and the token the next write must echo',async()=>{
  const {host}=await setup()
  const {client}=await login(host,'owner',PASSWORD,{firstRun:true})
  const reply=await client.send('GET',path)
  assert.equal(reply.status,200)
  assert.equal(reply.headers,undefined,'a read sets no cookie')
  assert.deepEqual(Object.keys(reply.body.session).sort(),['accountId','csrfToken','expiresAt','name','roles','sessionId'])
  assert.equal(reply.body.session.expiresAt,'2026-12-20T21:00:00.000Z')
  assert.equal(reply.body.session.csrfToken,client.csrf)
})

test('the default password proof is scrypt with a random salt and refuses a tampered cost',async()=>{
  const {scryptHasher}=await loadPassword()
  const hasher=scryptHasher()
  const first=hasher.hash('secret-1'),second=hasher.hash('secret-1')
  assert.notEqual(first,second)
  assert.match(first,/^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{86}$/)
  assert.equal(hasher.verify('secret-1',first),true)
  assert.equal(hasher.verify('secret-2',first),false)
  assert.equal(hasher.verify('secret-1','not-a-proof'),false)
  assert.equal(hasher.verify('secret-1','scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA'),false)
  // A cost far above the default is not obeyed: a stored proof does not get to choose the work.
  const [,...parts]=first.split('$')
  assert.equal(hasher.verify('secret-1',['scrypt','1073741824',...parts].join('$')),false)
})

test('a host refuses an origin it cannot state exactly',async()=>{
  const {createHost}=await load()
  const memory=new Memory(await loadPorts())
  for(const origin of ['127.0.0.1:4173','http://127.0.0.1:4173/','http://127.0.0.1:4173/app','ftp://127.0.0.1','']) {
    assert.throws(()=>createHost(memory.ports(),{origin}),/origin/,origin)
  }
})
