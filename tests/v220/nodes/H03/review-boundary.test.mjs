import test from 'node:test'
import assert from 'node:assert/strict'
import {createLoopbackGateway} from '../../../../apps/tally-host/src/models/gateway.ts'
import {judged} from '../../../../apps/tally-host/src/models/values.ts'
const call={id:'call_1',type:'function',function:{name:'probe',arguments:'{}'}}
for(const message of [{role:'user',tool_calls:[call]},{role:'assistant',tool_calls:[null,call]}]){
  test('a malformed '+message.role+' message cannot prove tool capability',async()=>{
    const gateway=createLoopbackGateway({}, {fetch:async()=>Response.json({choices:[{message}]})})
    const result=await gateway.probe({kind:'tools',cli:null,credentialRef:null,model:'m',binding:{host:'127.0.0.1',port:4001,path:'/v1'}})
    assert.equal(judged('tools',result).ok,false)
  })
}
