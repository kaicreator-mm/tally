// The session API as the shell reads it: the host's answer is taken whole and strictly; a missing
// session names its repair; a refused login is one answer whether the account is unknown or the
// password wrong; the first account is claimed only while the host is empty.
import test from 'node:test'
import assert from 'node:assert/strict'
import {clientModule,failed,fakeHttp,ok,session} from './fixtures.mjs'

test('the session is read strictly: id, account, name, roles, anti-forgery token and expiry',async()=>{
  const {createSession}=await clientModule('session')
  const http=fakeHttp()
  http.on('GET','/session',ok({session:session()}))
  assert.deepEqual(await createSession(http).read(),{ok:true,value:session()})
  for(const broken of [{},{session:{}},{session:{...session(),csrfToken:undefined}},{session:{...session(),roles:'owner'}},
    {session:{...session(),extra:1}},{session:session(),more:true},{sessions:{session:session()}}]){
    http.on('GET','/session',ok(broken))
    assert.deepEqual(await createSession(http).read(),{ok:false,failure:{kind:'bad-reply',code:'BAD_REPLY'}},JSON.stringify(broken))
  }
})

test('a missing session names its repair: setup on an empty host, login otherwise, nothing else',async()=>{
  const {entryOf}=await clientModule('session')
  assert.deepEqual([entryOf(failed(401,'SESSION_REQUIRED',{actions:['setup']}).failure),entryOf(failed(401,'SESSION_REQUIRED',{actions:['login']}).failure),
    entryOf(failed(401,'SESSION_REQUIRED').failure),entryOf(failed(401,'AUTH_FAILED',{actions:['setup','login']}).failure),
    entryOf(failed(403,'ORIGIN_REFUSED').failure),entryOf(failed(401,'SESSION_REQUIRED',{actions:['SETUP']}).failure)],
    ['setup','login',null,'login',null,null])
})

test('a refused login is passed on as the one answer the host gives, with its repair',async()=>{
  const {createSession}=await clientModule('session')
  const http=fakeHttp()
  http.on('POST','/session',failed(401,'AUTH_FAILED',{actions:['login']}))
  assert.deepEqual(await createSession(http).login({name:'nobody',password:'x'}),failed(401,'AUTH_FAILED',{actions:['login']}))
  http.on('POST','/session',failed(401,'AUTH_FAILED',{actions:['login']}))
  assert.deepEqual(await createSession(http).login({name:'alice',password:'wrong'}),failed(401,'AUTH_FAILED',{actions:['login']}))
})

test('the first account is claimed only when asked: the request carries firstRun then, and only then',async()=>{
  const {createSession}=await clientModule('session')
  const http=fakeHttp()
  http.on('POST','/session',ok({session:session('owner')}))
  assert.equal((await createSession(http).login({name:'alice',password:'pw'})).ok,true)
  http.on('POST','/session',ok({session:session('owner')}))
  assert.equal((await createSession(http).login({name:'alice',password:'long-enough',firstRun:true})).ok,true)
  assert.deepEqual(http.calls.map(call=>call[2]),[{name:'alice',password:'pw'},{name:'alice',password:'long-enough',firstRun:true}])
})

test('an input that is not a login is refused before anything is sent',async()=>{
  const {createSession}=await clientModule('session')
  const http=fakeHttp()
  const api=createSession(http)
  // The first account needs a password of eight characters or more; seven is refused like the rest.
  for(const input of [{name:'',password:'x'},{name:'alice'},{name:'alice',password:' x'},{name:'a b',password:'x'},null,{name:'alice',password:'x',firstRun:'yes'},
    {name:'alice',password:'sevench',firstRun:true}])
    assert.deepEqual(await api.login(input),{ok:false,failure:{kind:'bad-reply',code:'BAD_INPUT'}},JSON.stringify(input))
  assert.deepEqual(http.calls,[])
})

test('signing out expects the host to say the session is closed',async()=>{
  const {createSession}=await clientModule('session')
  const http=fakeHttp()
  http.on('DELETE','/session',ok({closed:true}))
  assert.deepEqual(await createSession(http).logout('csrf-1'),{ok:true,value:{closed:true}})
  http.on('DELETE','/session',ok({}))
  assert.deepEqual(await createSession(http).logout('csrf-1'),{ok:false,failure:{kind:'bad-reply',code:'BAD_REPLY'}})
  assert.deepEqual(http.calls.map(call=>[call[0],call[3]]),[['DELETE','csrf-1'],['DELETE','csrf-1']])
})
