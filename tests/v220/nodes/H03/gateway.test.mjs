// The loopback gateway on a real HTTP service: what it sends, what it refuses to send, and what it
// lets back out. Only statuses, latencies and hints cross its boundary; the credential is injected
// here and nowhere else; a redirect is an answer, never a route to another host.
import test from 'node:test'
import assert from 'node:assert/strict'
import {CREDENTIAL,SECRET,compat,load} from './fixtures.mjs'

const gatewayOf=async(extra={},secret=SECRET)=>{
  const {createLoopbackGateway}=await load('models/gateway.ts')
  const asked=[]
  const source={has:async ref=>ref===CREDENTIAL,header:async ref=>{asked.push(ref);return ref===CREDENTIAL?`Bearer ${secret}`:null}}
  return {gateway:createLoopbackGateway(source,extra),asked}
}
const probe=(kind,port,extra={})=>({kind,binding:{host:'127.0.0.1',port,path:'/v1'},model:'m1',credentialRef:CREDENTIAL,cli:null,...extra})
// A port nothing listens on: one that just stopped listening.
const silentPort=async()=>{const s=await compat();const {port}=s;await s.close();return port}

test('reach, identity and model are three fixed requests to GET /v1/models of the approved binding; only a status, a latency and a hint come back',async()=>{
  const service=await compat()
  try{
    const {gateway}=await gatewayOf()
    const results=[]
    for(const kind of ['reach','identity','model'])results.push(await gateway.probe(probe(kind,service.port)))
    assert.deepEqual(service.hits.map(h=>[h.method,h.path,h.presented,h.body]),
      [['GET','/v1/models',false,null],['GET','/v1/models',true,null],['GET','/v1/models',true,null]])
    for(const result of results)assert.deepEqual(Object.keys(result).sort(),['hint','latencyMs','status'])
    assert.deepEqual(results.map(r=>[r.status,r.hint]),[[200,null],[200,null],[200,'MODEL_LISTED']])
    for(const result of results){assert.equal(typeof result.latencyMs,'number');assert.ok(result.latencyMs>=0)}
  }finally{await service.close()}
})

test('the credential reaches the service for identity, model, generation and tools and never for reach; no answer body or header leaves the gateway',async()=>{
  const service=await compat()
  try{
    const {gateway,asked}=await gatewayOf()
    const results=[]
    for(const kind of ['reach','identity','model','generation','tools'])results.push(await gateway.probe(probe(kind,service.port)))
    assert.deepEqual(service.hits.map(h=>h.credential),[false,true,true,true,true])
    assert.deepEqual(asked,[CREDENTIAL,CREDENTIAL,CREDENTIAL,CREDENTIAL],'the source is asked once per credential-carrying probe')
    assert.deepEqual(results.map(r=>[r.status,r.hint]),[[200,null],[200,null],[200,'MODEL_LISTED'],[200,'GENERATION_OK'],[200,'TOOLS_OK']])
    const text=JSON.stringify(results)
    assert.equal(text.includes(SECRET),false)
    assert.equal(text.includes('cmpl_1'),false,'the answer body stays inside the gateway')
  }finally{await service.close()}
})

test('generation and tools go out only when asked, and carry a fixed non-business body',async()=>{
  const service=await compat()
  try{
    const {gateway}=await gatewayOf()
    await gateway.probe(probe('reach',service.port))
    await gateway.probe(probe('identity',service.port))
    await gateway.probe(probe('model',service.port))
    assert.equal(service.hits.filter(h=>h.path==='/v1/chat/completions').length,0,'the default probes send no generation request')
    await gateway.probe(probe('generation',service.port))
    assert.deepEqual(service.hits.at(-1).body,{model:'m1',messages:[{role:'user',content:'ping'}],max_tokens:1,stream:false})
    await gateway.probe(probe('tools',service.port))
    const body=service.hits.at(-1).body
    assert.deepEqual(Object.keys(body).sort(),['max_tokens','messages','model','stream','tool_choice','tools'])
    assert.deepEqual([body.messages,body.max_tokens,body.stream,body.tool_choice],[[{role:'user',content:'ping'}],1,false,'auto'])
    assert.deepEqual(body.tools,[{type:'function',function:{name:'probe',description:'Fixed capability probe.',parameters:{type:'object',properties:{}}}}])
  }finally{await service.close()}
})

test('a redirect is answered, never followed: a 302 to another port leaves that port untouched',async()=>{
  const other=await compat()
  const service=await compat({redirect:`http://127.0.0.1:${other.port}/v1/models`})
  try{
    const {gateway}=await gatewayOf()
    const result=await gateway.probe(probe('identity',service.port))
    assert.deepEqual([result.status,result.hint],[302,'REDIRECT'])
    assert.deepEqual([service.hits.length,other.hits.length],[1,0])
  }finally{await service.close();await other.close()}
})

test('a substitute host in the Location is refused the same way',async()=>{
  for(const location of ['http://localhost:1/v1/models','http://example.com/v1/models','https://127.0.0.1/v1/models']){
    const service=await compat({redirect:location})
    try{
      const {gateway}=await gatewayOf()
      const result=await gateway.probe(probe('model',service.port))
      assert.deepEqual([result.status,result.hint],[302,'REDIRECT'],location)
      assert.equal(service.hits.length,1,location)
    }finally{await service.close()}
  }
})

test('the address is built from the approved binding alone: a host other than 127.0.0.1 or a path other than /v1 is refused before any request',async()=>{
  const service=await compat()
  try{
    const {gateway}=await gatewayOf()
    const refused=await gateway.probe(probe('identity',service.port,{binding:{host:'localhost',port:service.port,path:'/v1'}}))
    assert.deepEqual([refused.status,refused.hint],[null,'BINDING_REFUSED'])
    const path=await gateway.probe(probe('identity',service.port,{binding:{host:'127.0.0.1',port:service.port,path:'/admin'}}))
    assert.deepEqual([path.status,path.hint],[null,'BINDING_REFUSED'])
    assert.equal(service.hits.length,0)
    // A model name never becomes part of the address.
    const listed=await gateway.probe(probe('model',service.port,{model:'v1/../admin'}))
    assert.deepEqual([listed.status,listed.hint,service.hits.at(-1).path],[200,'MODEL_NOT_LISTED','/v1/models'])
  }finally{await service.close()}
})

test('a wrong credential is the service\'s 401 and nothing more',async()=>{
  const service=await compat()
  try{
    const {gateway}=await gatewayOf({},SECRET+'-wrong')
    const result=await gateway.probe(probe('identity',service.port))
    assert.deepEqual([result.status,result.hint,result.latencyMs>=0],[401,null,true])
  }finally{await service.close()}
})

test('a port nothing listens on is a null status with UNREACHABLE, not a throw',async()=>{
  const {gateway}=await gatewayOf()
  const result=await gateway.probe(probe('reach',await silentPort()))
  assert.deepEqual([result.status,result.hint],[null,'UNREACHABLE'])
  assert.equal(typeof result.latencyMs,'number')
})

test('a service that never answers is cut at the probe timeout',async()=>{
  const service=await compat({hang:true})
  try{
    const {gateway}=await gatewayOf({timeoutMs:300})
    const result=await gateway.probe(probe('identity',service.port))
    assert.deepEqual([result.status,result.hint],[null,'TIMEOUT'])
    assert.ok(result.latencyMs<5000)
  }finally{await service.close()}
})

test('a reference the host does not hold sends no credential and no request',async()=>{
  const service=await compat()
  try{
    const {gateway}=await gatewayOf()
    const result=await gateway.probe(probe('identity',service.port,{credentialRef:'cred_missing'}))
    assert.deepEqual([result.status,result.hint,service.hits.length],[null,'CREDENTIAL_UNAVAILABLE',0])
  }finally{await service.close()}
})

test('a CLI target needs the runner the host injects: without one the probe reports it, with one it reports what the runner saw',async()=>{
  const {gateway}=await gatewayOf()
  const target={kind:'version',cli:{executable:'codex',model:'m1'},credentialRef:null,binding:null}
  assert.deepEqual(await gateway.probe(target),{status:null,latencyMs:null,hint:'NO_CLI_GATEWAY'})
  const seen=[]
  const withRunner=await gatewayOf({cli:async ask=>{seen.push(ask);return {status:0,latencyMs:2,hint:null}}})
  assert.deepEqual(await withRunner.gateway.probe(target),{status:0,latencyMs:2,hint:null})
  assert.deepEqual(seen,[{executable:'codex',model:'m1'}])
})
