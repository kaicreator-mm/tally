import test from 'node:test'
import assert from 'node:assert/strict'
import {auditClosure, assessRelease} from './audit.mjs'
import {expected} from './frozen.mjs'
import {digest} from '../../acceptance/v01.mjs'
const sha='a'.repeat(40),tree='b'.repeat(40)
function sample(){
  const tasks=expected.map(([id,number,githubId,blockedBy],i)=>{
    const head=String(1000+i).repeat(10)
    return {id,number,githubId,blockedBy,blocking:expected.filter(x=>x[3].includes(number)).map(x=>x[1]),
      completePages:true,state:'done',pr:100+i,head,tree,mergedInto:sha,merge:digest([id]).slice(0,40),
      actor:['V01','Z01'].includes(id)?'validator':'builder',
      reviewReceipt:digest([id,'review']),ownerApproval:digest([id,'approval']),integrationPath:digest([id,'merge']),
      reviewer:'other',review:'PASS',reviewHead:head,reviewTree:tree,rule:'F1+R1',
      ci:{sha:head,state:'success',context:'ci/woodpecker/pr/ci',url:'https://ci.kaicreator.com/repos/12/pipeline/'+(i+1)+'/1'},
      tests:{sha:head,passed:1,discovered:1,exitCode:0,skipped:0,failed:0},receipt:digest([id,'raw'])}
  })
  return {sha,tree,ads:'2c395c55569fe2edf3f4135f12d3d069e526d0b7',sdk:'0.11.11',repo:'kaicreator-mm/tally',target:'version/v2.2.0',tasks,unresolved:[],
    native:digest('native'),integration:digest('integration'),learning:digest('learning')}
}
test('wrong SHA, self-review, unmerged, old review, omitted page and wrong native edges block closure',()=>{
  for(const change of [{state:'planned'},{reviewer:'builder'},{merge:null},{reviewHead:sha},
    {completePages:false},{blocking:[]},{ci:{sha,state:'success'}},{tests:{discovered:0}}]){
    const data=sample()
    Object.assign(data.tasks[0],change)
    assert.equal(auditClosure(data).complete,false)
  }
})
test('exact identity set and both native directions prevail over aggregate counts',()=>{
  const data=sample()
  assert.equal(expected.length,48)
  assert.equal(expected.flatMap(x=>x[3]).length,120)
  assert.equal(auditClosure(data).complete,true)
  data.tasks[1]=data.tasks[0]
  assert.equal(auditClosure(data).complete,false)
  assert.equal(auditClosure({...data,tasks:[]}).complete,false)
})

import {register,arms,obligations} from '../../acceptance/v01.mjs'
function releaseFixture(){
  const index=sample()
  const plan={sha,tree,resources:'isolated runner',costUnit:'USD',
    operators:{human:'runner',direct:'runner',tally:'runner'},contract:'F1+R1',validator:'validator',agent:'A',tools:'kit',
    permissions:'local',budget:'10min',stop:'timeout',differences:'arm',minPairs:3,
    tasks:[{id:'demo',checks:['lint'],material:digest(1),criteria:digest(2)}]}
  const pin=register(plan)
  const products={linux:digest('linux'),win32:digest('windows')}
  const records=Object.keys(products).flatMap(platform=>obligations.map(item=>({
    sha,tree,platform,item,artifact:products[platform],status:'PASS',discovered:1,passed:1,
    failed:0,skipped:0,exitCode:0,environment:'fixture',run:'run',subject:item,contract:plan.contract,
    before:digest(['before',item]),after:digest(['after',item]),
    validator:plan.validator,source:'native-install',raw:digest([item,platform])})))
  const rows=arms.map((arm,i)=>({task:'demo',arm,plan:pin,actor:'runner',validator:'validator',
    request:'q'+i,attempt:'a'+i,input:digest(['input',i]),history:[digest([i,arm])],
    changedFiles:1,deliveryMs:null,recoveryMs:null,material:plan.tasks[0].material,criteria:plan.tasks[0].criteria,
    agent:i?'A':null,copy:'copy'+i,run:'run'+i,checks:['lint'],first:'FAIL',submitted:'PASS',final:'PASS',
    regressions:0,rework:1,interventions:1,falseAccepts:0,elapsedMs:300,userMs:100,costMicros:null,
    decision:'No effect',raw:digest([i,arm]),submittedSha:sha,submittedTree:tree,finalSha:sha,finalTree:tree}))
  const v01={plan,products,records,rows},report=digest(v01)
  const independentReview={report,index:digest(index),reviewer:'independent',status:'PASS',raw:digest('review')}
  const gates=Object.fromEntries(['U1','U2L','U2W','U3','U4','rollback','staging','critical','full','hidden']
    .map(key=>[key,{sha,tree,report,status:'PASS',raw:digest(key)}]))
  return {data:{index,v01,independentReview,gates},pin,indexPin:digest(index)}
}
test('complete evidence still confers no closure, approval or deployment',()=>{
  const {data,pin,indexPin}=releaseFixture()
  assert.equal(auditClosure(data.index).closure,'NOT_ISSUED')
  const r=assessRelease(data,pin,indexPin)
  assert.equal(r.complete,true)
  assert.equal(r.model.conclusion,'OBSERVATION_ONLY')
  assert.equal(r.approval,'NOT_CHECKED')
  assert.equal(r.release,'NOT_EXECUTED')
})
test('a disappeared obligation, re-used pin, unknown gate or overwritten negative blocks eligibility',()=>{
  const {data,pin,indexPin}=releaseFixture()
  const hold=(x,p=pin,i=indexPin)=>assert.equal(assessRelease(x,p,i).eligibility,'HOLD')
  hold(data,digest('other'))
  hold(data,pin,digest('other'))
  for(const edit of [x=>delete x.gates.critical,x=>x.gates.U1.status='UNKNOWN',
    x=>x.v01.rows[0].first='PASS',x=>x.v01.records.pop(),x=>x.index.tasks.pop(),
    x=>x.independentReview.reviewer=x.v01.plan.validator,x=>delete x.v01]){
    const x=structuredClone(data);edit(x);hold(x)
  }
})
test('a product builder cannot validate V01, even under a different PR',()=>{
  const data=sample()
  data.tasks.find(x=>x.id==='V01').actor='builder'
  assert.ok(auditClosure(data).problems.includes('V01/independence'))
})
test('wrong reverse edge, repeated evidence and absent owner approval cannot be signed off',()=>{
  for(const edit of [a=>a[1].blockedBy=[699],a=>a[0].receipt=a[1].receipt,a=>delete a[1].ownerApproval]){
    const data=sample();edit(data.tasks)
    assert.equal(auditClosure(data).complete,false)
  }
})
