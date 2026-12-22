import test from 'node:test'
import assert from 'node:assert/strict'
import {quality} from '../../../../apps/tally-host/src/quality/index.ts'
import {required,passing} from '../B03/fixtures.mjs'
test('a change of acceptance authority between the two reads must not sign with the stale independent actor',()=>{
 const f={required:required(),observations:passing(),cases:['TS-04'],checks:['unit'],actor:'qa',builder:'builder-1',independent:true}
 let drift=false,reads=0
 const q=quality([],()=>drift&&++reads>=2?{...f,actor:f.builder,independent:false}:f)
 q.registerCase({id:'TS-04',task:'D2',input:'cancel',expected:'no writes'})
 q.bindReport({id:'TS-04',candidate:f.required.candidate,actual:'no writes',ok:true,evidence:'e'.repeat(64),trace:[]})
 const pin=q.pin()
 drift=true
 const ci=[{name:'unit',...f.required.candidate,passed:true,pipeline:'run-unit'}]
 assert.throws(()=>q.decideAcceptance(pin,ci,'verified'))
})
