// The client's transport: same-origin reads and writes, a failure kept exactly as the contract shapes it
// and nothing more, a body that is not the contract's never shown as a message, a host that cannot be
// reached told apart from a host that refused.
import test from 'node:test'
import assert from 'node:assert/strict'
import {clientModule} from './fixtures.mjs'

const reply=(status,text)=>({status,text:async()=>text})

test('a read goes to the API path with the session cookie and returns the parsed JSON',async()=>{
  const {createHttp}=await clientModule('http')
  const calls=[]
  const http=createHttp(async(url,init)=>{calls.push([url,init]);return reply(200,'{"a":1}')})
  assert.deepEqual(await http.read('/session'),{ok:true,value:{a:1}})
  const [url,init]=calls[0]
  assert.deepEqual([url,init.method,init.credentials,init.body],[ '/api/v1/session','GET','same-origin',undefined])
})

test('a write sends JSON and the anti-forgery token in its header, and nothing else',async()=>{
  const {createHttp}=await clientModule('http')
  const calls=[]
  const http=createHttp(async(url,init)=>{calls.push([url,init]);return reply(200,'{"closed":true}')})
  assert.deepEqual(await http.write('/session',{name:'alice',password:'pw'},undefined,'POST'),{ok:true,value:{closed:true}})
  const [url,init]=calls[0]
  assert.deepEqual([url,init.method,init.headers['content-type'],init.headers['x-csrf-token'],init.body],
    ['/api/v1/session','POST','application/json',undefined,'{"name":"alice","password":"pw"}'])
  assert.deepEqual(Object.keys(init.headers).sort(),['content-type'])
  await http.write('/session',undefined,'csrf-1','DELETE')
  const signOut=calls[1][1]
  assert.deepEqual([signOut.method,signOut.headers['x-csrf-token'],signOut.body],['DELETE','csrf-1',undefined])
})

test('a failure keeps its code, trace, retryability and repair actions, and drops anything else',async()=>{
  const {createHttp}=await clientModule('http')
  const http=createHttp(async()=>reply(401,'{"error":{"code":"SESSION_REQUIRED","traceId":"trace-9","retryable":false,"actions":["login"],"path":"name","note":"dropped"}}'))
  assert.deepEqual(await http.read('/projects'),{ok:false,failure:{kind:'http',status:401,code:'SESSION_REQUIRED',
    traceId:'trace-9',retryable:false,actions:['login'],path:'name'}})
})

test('a body that is not the contract\'s is a bad reply, never a server message',async()=>{
  const {createHttp}=await clientModule('http')
  for(const [status,text] of [[403,'<h1>forbidden: token abc</h1>'],[404,'{"error":"NOT_FOUND"}'],[404,'{"error":{"code":1}}'],
    [409,'{"error":{"code":"REVISION_CONFLICT"}}'],[200,'not json'],[200,'[1,2]'],[200,'null'],[202,'"accepted"']]){
    const result=await createHttp(async()=>reply(status,text)).read('/projects')
    assert.deepEqual(result,{ok:false,failure:{kind:'bad-reply',code:'BAD_REPLY'}},status+' '+text)
  }
})

test('a host that cannot be reached is offline and retryable, whatever the network error says',async()=>{
  const {createHttp}=await clientModule('http')
  for(const answer of [async()=>{throw new Error('fetch failed: cookie tally_session=secret-token-value')},
    async()=>reply(502,'<html>bad gateway</html>'),async()=>reply(503,''),async()=>reply(504,'timeout')]){
    const result=await createHttp(answer).read('/projects')
    assert.deepEqual(result,{ok:false,failure:{kind:'offline',code:'OFFLINE',retryable:true,actions:['retry']}})
  }
})

test('a refusal of the contract that says retry is kept as a refusal that can be retried',async()=>{
  const {createHttp}=await clientModule('http')
  const http=createHttp(async()=>reply(503,'{"error":{"code":"SOURCE_UNAVAILABLE","traceId":"trace-2","retryable":true,"actions":["retry"]}}'))
  assert.deepEqual(await http.read('/projects'),{ok:false,failure:{kind:'http',status:503,code:'SOURCE_UNAVAILABLE',
    traceId:'trace-2',retryable:true,actions:['retry']}})
})

test('a path outside the API, one that climbs out of it, or one with a fragment is not requested',async()=>{
  const {createHttp}=await clientModule('http')
  const http=createHttp(async()=>reply(200,'{}'))
  for(const path of ['/../secrets','/projects/../../etc','//evil.example/x','/session#fragment','session','https://evil.example/session'])
    assert.deepEqual(await http.read(path),{ok:false,failure:{kind:'bad-reply',code:'BAD_PATH'}},path)
  assert.deepEqual(await http.read('/tasks?projectId=p&versionId=v'),{ok:true,value:{}})
})
