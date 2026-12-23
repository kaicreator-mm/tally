import {digest} from '../../../../packages/tally-engineering-business/v220.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {quality,diagnose} from '../../../../apps/tally-host/src/quality/index.ts'
import {required,passing,failed,observations,CANDIDATE} from '../B03/fixtures.mjs'
const spec={id:'TS-04',task:'D2',input:'cancel after 600',expected:'no further writes'}
function fixture(){
 const f={required:required(),observations:passing(),cases:['TS-04'],checks:['unit','it'],actor:'qa',builder:'builder-1',independent:true}
 const q=quality([],()=>({...f,pipelines:ci(),proofs:[{id:spec.id,spec:digest(spec),actual:'stopped',
   evidence:'c'.repeat(64),observation:'rec-1',atom:'rows'}]}))

 const report=(ok=true)=>q.bindReport({id:spec.id,candidate:f.required.candidate,actual:ok?'stopped':'wrote 601',ok,
  evidence:'c'.repeat(64),trace:ok?[]:['revoke','write','read-denied']})
 const ci=()=>f.checks.map(name=>({name,...f.required.candidate,passed:true,pipeline:'run-'+name}))
 q.registerCase(spec)
 const accept=(pin=q.pin(),checks=ci())=>q.decideAcceptance(pin,checks,'verified')
 return {q,f,report,ci,accept}
}
test('J06 failing TS-04 preserves failed evidence through a full replacement and QA',()=>{
 const {q,f,report,accept}=fixture()
 f.observations=observations([failed('bad','export.snapshot',['rows'])])
 const r=report(false),old=q.pin()
 assert.equal(q.returnDefect(r.digest).task,'D2')
 assert.throws(()=>accept())
 f.observations=passing();report();assert.throws(()=>accept())
 const head={...CANDIDATE,commit:'e'.repeat(40),tree:'f'.repeat(40)}
 f.required=required({candidate:head})
 assert.throws(()=>accept());assert.throws(()=>report())
 for(const item of f.observations.held)Object.assign(item.binding,head)
 report();assert.throws(()=>accept(old))
 assert.equal(accept().decision,'ACCEPTED')
 assert.equal(q.history()[1].actual,'wrote 601')
})
test('an incomplete or stale CI set or builder approval cannot pass',()=>{
 const {f,report,accept,ci}=fixture()
 report()
 assert.throws(()=>accept(undefined,ci().slice(1)))
 assert.throws(()=>accept(undefined,ci().map(x=>({...x,commit:'a'}))))
 f.actor=f.builder;assert.throws(()=>accept())
})
test('diagnose the event ordering, otherwise retain uncertainty',()=>{
 assert.equal(diagnose(['revoke','write','read-denied']).cause,'WRITE_BEFORE_CHECK')
 assert.equal(diagnose(['revoke','read-cached-allow','write']).cause,'STALE_AUTH')
 assert.equal(diagnose(['write']).cause,'UNKNOWN')
})
test('TS-04 revoke at 600 with both competing failures, then enforce before row 601',()=>{
 function replay(mode){
  const trace=[],rows=[]
  let allowed=true
  for(let i=1;i<=1248;i++){
   if(i===601){allowed=false;trace.push('revoke')}
   if(i===601&&mode==='cached')trace.push('read-cached-allow')
   if(mode==='fixed'&&!allowed)break
   rows.push(i)
   if(!allowed){trace.push('write');if(mode==='late')trace.push('read-denied');break}
  }
  return [rows.length,diagnose(trace).cause]
 }
 assert.deepEqual(replay('late'),[601,'WRITE_BEFORE_CHECK'])
 assert.deepEqual(replay('cached'),[601,'STALE_AUTH'])
 assert.equal(replay('fixed')[0],600)
})
test('incomplete evidence stays on record, does not blame code and permits full verification',()=>{
 const {f,report,q,accept}=fixture()
 f.observations=observations([])
 const gap=report()
 assert.throws(()=>q.returnDefect(gap.digest))
 assert.equal(gap.disposition,'NEED_EVIDENCE')
 assert.equal(gap.matrix[0].state,'MISSING')
 f.observations=passing()
 assert.throws(()=>accept())
 report()
 assert.equal(accept().decision,'ACCEPTED')
 assert.equal(q.history()[1].passed,false)
})
test('neither tester nor approver can be an alias of the builder',()=>{
 const {f,report,accept}=fixture()
 report()
 f.actor=' BUILDER-1 '
 assert.throws(()=>accept(),/NOT_APPROVED/)
 for(const o of f.observations.held)o.by='BUILDER-1'
 assert.throws(()=>report(),/STALE/)
})

test('a candidate-wide PASS cannot vouch for an unrelated observation, outcome or pipeline',()=>{
 const {q,f,accept,ci,report}=fixture()
 for(const [actual,evidence] of [['wrote 601','c'],['stopped','0']]){
  const r=q.bindReport({id:spec.id,candidate:f.required.candidate,actual,ok:true,evidence:evidence.repeat(64),trace:[]})
  assert.equal(r.disposition,'NEED_EVIDENCE')
  assert.throws(()=>accept())
 }
 report()
 assert.throws(()=>accept(undefined,ci().map(r=>({...r,pipeline:'invented'}))),/CI/)
 assert.equal(accept().decision,'ACCEPTED')
})
