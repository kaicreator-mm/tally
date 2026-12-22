import test from 'node:test'
import assert from 'node:assert/strict'
import {createLoopbackGateway} from '../../../../apps/tally-host/src/models/gateway.ts'
import {judged} from '../../../../apps/tally-host/src/models/values.ts'

for(const [kind,body] of [['generation','not-json'],['tools',JSON.stringify({choices:[{message:{tool_calls:[null]}}]})]]){
  test(kind+' capability cannot be proven by HTTP 200 with malformed output',async()=>{
    const gateway=createLoopbackGateway({}, {fetch:async()=>new Response(body,{status:200})})
    const result=await gateway.probe({kind,cli:null,credentialRef:null,model:'m',binding:{host:'127.0.0.1',port:4001,path:'/v1'}})
    assert.equal(judged(kind,result).ok,false)
  })
}
