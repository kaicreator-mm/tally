// The redirect case on a real loopback: the host talks to an OpenAI-compatible stand-in over real
// HTTP through the real gateway. A service that tries to move the host to another port or another
// host is refused; the substitute receives nothing. The stand-ins count every request, so the
// request counts here are the ones that actually left the host.
import test from 'node:test'
import assert from 'node:assert/strict'
import {withoutTrace} from '../H01/fixtures.mjs'
import {CREDENTIAL,MODELS,SECRET,approve,bindCommand,candidate,checkCommand,checkedProfile,load,outcome,saveCommand,setup,withService} from './fixtures.mjs'

const realGateway=async(secret=SECRET)=>{
  const {createLoopbackGateway}=await load('models/gateway.ts')
  return createLoopbackGateway({has:async ref=>ref===CREDENTIAL,header:async ref=>ref===CREDENTIAL?`Bearer ${secret}`:null})
}
const on=port=>candidate({endpoint:{host:'127.0.0.1',port,path:'/v1'}})
const ok=(reply,status)=>{assert.equal(reply.status,status,JSON.stringify(reply.body));return reply}
const mounted=async(options,gateway)=>{const s=await setup({gateway});approve(s.store,options.service.port);return s}
const REDIRECTS=['http://127.0.0.1:1/v1/models','http://localhost:1/v1/models','http://example.com/v1/models','https://127.0.0.1/v1/models']

test('a service that redirects to another port is refused: that port receives nothing, the check fails with REDIRECT, and nothing is saved on it',async()=>{
  await withService({},async other=>await withService({redirect:`http://127.0.0.1:${other.port}/v1/models`},async service=>{
    const s=await mounted({service},await realGateway())
    try{
      const config=on(service.port)
      const check=ok(await checkCommand(s.owner,{candidate:config},'check-1'),200).body.check
      assert.equal(check.passed,false)
      assert.deepEqual(check.probes.map(p=>[p.kind,p.status,p.hint,p.ok]),
        [['reach',302,'REDIRECT',false],['identity',302,'REDIRECT',false],['model',302,'REDIRECT',false]])
      assert.deepEqual([service.hits.length,other.hits.length],[3,0],'the redirecting service was asked three times, its target never')
      const save=await saveCommand(s.owner,{candidate:config,checkId:check.checkId},'save-1')
      assert.deepEqual([save.status,save.body.error.code],[422,'CHECK_FAILED'])
      assert.deepEqual(ok(await s.owner.send('GET',MODELS),200).body.data,[])
      assert.equal(JSON.stringify(s.records).includes(SECRET),false)
    }finally{s.space.remove()}
  }))
})

test('a substitute host or scheme in the Location is refused the same way',async()=>{
  for(const location of REDIRECTS.slice(1)){
    await withService({redirect:location},async service=>{
      const s=await mounted({service},await realGateway())
      try{
        const check=ok(await checkCommand(s.owner,{candidate:on(service.port)},'check-1'),200).body.check
        assert.deepEqual([check.passed,check.probes.every(p=>p.hint==='REDIRECT'),service.hits.length],[false,true,3],location)
      }finally{s.space.remove()}
    })
  }
})

test('a credential the service does not accept fails identity and model; reachability alone does not pass a check',async()=>{
  await withService({},async service=>{
    const s=await mounted({service},await realGateway(SECRET+'-wrong'))
    try{
      const check=ok(await checkCommand(s.owner,{candidate:on(service.port)},'check-1'),200).body.check
      assert.deepEqual(check.probes.map(p=>[p.kind,p.status,p.ok]),[['reach',200,true],['identity',401,false],['model',401,false]])
      assert.equal(check.passed,false)
      assert.equal((await saveCommand(s.owner,{candidate:on(service.port),checkId:check.checkId},'save-1')).status,422)
    }finally{s.space.remove()}
  })
})

test('a model the service does not list fails the check, and so does a tools probe answered without calling the tool',async()=>{
    await withService({listed:['other-model']},async service=>{
      const s=await mounted({service},await realGateway())
      try{
        const config=on(service.port)
        const check=ok(await checkCommand(s.owner,{candidate:config},'check-1'),200).body.check
        assert.deepEqual([check.passed,check.probes.map(p=>[p.kind,p.status,p.hint,p.ok])],
          [false,[['reach',200,null,true],['identity',200,null,true],['model',200,'MODEL_NOT_LISTED',false]]])
        assert.equal((await saveCommand(s.owner,{candidate:config,checkId:check.checkId},'save-1')).body.error.code,'CHECK_FAILED')
      }finally{s.space.remove()}
    })
    await withService({noTools:true},async service=>{
      const s=await mounted({service},await realGateway())
      try{
        const config=on(service.port)
        const check=ok(await checkCommand(s.owner,{candidate:config,probes:['tools']},'check-1'),200).body.check
        assert.deepEqual([check.passed,check.probes.at(-1)],[false,{kind:'tools',status:200,latencyMs:check.probes.at(-1).latencyMs,hint:'TOOLS_UNUSED',ok:false}])
      }finally{s.space.remove()}
    })
  })

test('actual request counts: a default check makes exactly three requests, all GET /v1/models; a check that asks for generation and tools makes five; saving and resolving make none',async()=>{
  await withService({},async service=>{
    const s=await mounted({service},await realGateway())
    try{
      const config=on(service.port)
      const first=ok(await checkCommand(s.owner,{candidate:config},'check-1'),200).body.check
      assert.equal(first.passed,true,JSON.stringify(first))
      assert.deepEqual(service.hits.map(h=>[h.method,h.path]),[['GET','/v1/models'],['GET','/v1/models'],['GET','/v1/models']])
      // Generation is not sent by default: asking for it is a separate, explicit command.
      const full=ok(await checkCommand(s.owner,{candidate:config,probes:['generation','tools']},'check-2'),200).body.check
      assert.equal(full.passed,true,JSON.stringify(full))
      // The second check asks the three fixed probes again, and the two real ones besides.
      assert.deepEqual(service.hits.slice(3).map(h=>[h.method,h.path]),[['GET','/v1/models'],['GET','/v1/models'],['GET','/v1/models'],
        ['POST','/v1/chat/completions'],['POST','/v1/chat/completions']])
      assert.deepEqual(service.hits[6].body.messages,[{role:'user',content:'ping'}],'the generation probe carries a fixed line, no repository content')
      // The revision is saved on the check that verified generation and tools.
      ok(await saveCommand(s.owner,{candidate:config,checkId:full.checkId},'save-1'),200)
      assert.equal((await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)).ok,true)
      assert.equal((await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId,{generation:true,tools:true})).ok,true)
      assert.equal(service.hits.length,8,'neither the save nor a resolution opens a connection')
    }finally{s.space.remove()}
  })
})

test('an unapproved port is refused by the host before the gateway is reached, although something listens there',async()=>{
  await withService({},async service=>{
    const s=await setup({gateway:await realGateway()})
    try{
      const reply=await checkCommand(s.owner,{candidate:on(service.port)},'check-1')
      assert.deepEqual([withoutTrace(reply).status,reply.body.error.code,service.hits.length],[422,'BINDING_NOT_APPROVED',0])
    }finally{s.space.remove()}
  })
})

test('project OFF resolves without a single request, and an inherited profile resolves without one too',async()=>{
  await withService({},async service=>{
    const s=await mounted({service},await realGateway())
    try{
      await checkedProfile(s,on(service.port),'c1','s1')
      const afterCheck=service.hits.length
      assert.equal(afterCheck,3,'only the check talked to the service')
      ok(await bindCommand(s.owner,s.P.projectId,{mode:'OFF'},'off-P'),202)
      assert.deepEqual(outcome(await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)),
        {ok:false,code:'MODEL_UNAVAILABLE',reason:'PROJECT_OFF',action:'bindPolicy'})
      // The other project inherits a profile whose default check did not ask generation for anything.
      assert.equal((await s.policy.resolveProfile(s.ownerAccountId,s.Q.projectId)).ok,true)
      assert.equal(service.hits.length,afterCheck,'a resolution opens no connection, whether the project is OFF or inherits')
    }finally{s.space.remove()}
  })
})
