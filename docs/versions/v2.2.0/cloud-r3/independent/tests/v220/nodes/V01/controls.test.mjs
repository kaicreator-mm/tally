import test from 'node:test'
import assert from 'node:assert/strict'
import {arms, register, compareArms, qualifyInstalled, obligations, digest} from '../../acceptance/v01.mjs'

const sha='a'.repeat(40),tree='b'.repeat(40)
const plan={sha,tree,resources:'isolated runner',costUnit:'USD',
    operators:{human:'runner',direct:'runner',tally:'runner'},contract:'F1+R1',validator:'reviewer',agent:'cli@1-model@2',tools:'kit@1',
  permissions:'sandbox/local',budget:'10 minutes per task',stop:'on exhaustion or completion',
  differences:'human vs same agent direct vs same agent with Tally',minPairs:2,
  tasks:[{id:'case-1',checks:['lint','test'],material:'e'.repeat(64),criteria:'f'.repeat(64)}]}
function fixture(){
  const pin=register(plan)
  const rows=arms.map((arm,i)=>({task:'case-1',arm,plan:pin,actor:'runner',validator:'reviewer',
    request:'q'+i,attempt:'a'+i,input:digest(['input',i]),history:[digest([i,arm])],
    changedFiles:1,deliveryMs:null,recoveryMs:null,material:plan.tasks[0].material,criteria:plan.tasks[0].criteria,
    agent:i?plan.agent:null,copy:'copy'+i,run:'run'+i,checks:['lint','test'],
    first:'FAIL',submitted:'PASS',final:'PASS',regressions:0,rework:1,interventions:1,falseAccepts:0,
    elapsedMs:300,userMs:100,costMicros:12,decision:'No change to the plan',
    raw:digest([i,arm]),submittedSha:sha,submittedTree:tree,finalSha:sha,finalTree:tree}))
  return {pin,rows}
}
test('a missing failure cannot drop the denominator or hide missing expenditure',()=>{
  const {pin,rows}=fixture()
  rows.pop()
  const r=compareArms(plan,pin,rows)
  assert.equal(r.arms.tally.total,1)
  assert.equal(r.arms.tally.final.missing,1)
  assert.equal(r.arms.tally.elapsedMs.total,null)
  assert.equal(r.complete,false)
})
test('a corrected first output remains a failure, matched costs never imply improvement',()=>{
  const {pin,rows}=fixture()
  const r=compareArms(plan,pin,rows)
  assert.equal(r.arms.direct.first.fail,1)
  assert.equal(r.arms.direct.submitted.pass,1)
  assert.equal(r.arms.direct.final.pass,1)
  assert.equal(r.paired.length,1)
  assert.equal(r.conclusion,'OBSERVATION_ONLY')
})
test('failed work is included, missing costs stay unknown and no pair is fabricated',()=>{
  const {pin,rows}=fixture()
  Object.assign(rows[1],{first:'NOT_OBSERVABLE',final:'FAIL',regressions:1,costMicros:null})
  const r=compareArms(plan,pin,rows)
  assert.equal(r.arms.direct.first.missing,1)
  assert.equal(r.arms.direct.final.fail,1)
  assert.equal(r.arms.direct.elapsedMs.total,300)
  assert.equal(r.arms.direct.costMicros.total,null)
  assert.equal(r.paired.length,0)
})
test('reject empty enrollment, changed stop, repeated arm, cross-copy leakage and self-review',()=>{
  const {pin,rows}=fixture()
  assert.throws(()=>register({...plan,tasks:[]}))
  assert.throws(()=>compareArms({...plan,stop:'later'},pin,rows))
  assert.throws(()=>compareArms(plan,pin,[...rows,rows[0]]))
  for(const change of [{copy:rows[0].copy},{actor:'reviewer'},{agent:'other'},{checks:[]},{raw:rows[0].raw}]){
    const bad=structuredClone(rows)
    Object.assign(bad[1],change)
    assert.throws(()=>compareArms(plan,pin,bad))
  }
})
test('the original checklist cannot shrink and a raw receipt cannot be silently overwritten',()=>{
  const {pin,rows}=fixture()
  rows[1].checks.pop()
  assert.throws(()=>compareArms(plan,pin,rows))
  assert.throws(()=>compareArms(plan,pin,[...rows,{...rows[1],first:'PASS'}]))
})
test('both native platforms, each required journey, each old effect and target are binding',()=>{
  const products={linux:'a'.repeat(64),win32:'b'.repeat(64)}
  const evidence=Object.keys(products).flatMap(platform=>obligations.map(item=>({
    sha,tree,platform,item,artifact:products[platform],status:'PASS',discovered:1,passed:1,
    failed:0,skipped:0,exitCode:0,environment:'fixture',run:'run',subject:item,contract:plan.contract,
    before:digest(['before',item]),after:digest(['after',item]),
    validator:plan.validator,source:'native-install',raw:digest([item,platform])})))
  assert.equal(qualifyInstalled(plan,products,evidence).complete,true)
  for(const change of [{source:'simulation'},{tree:sha},{status:'UNKNOWN'},{discovered:0},{validator:'runner'}]){
    const bad=structuredClone(evidence)
    Object.assign(bad[0],change)
    assert.equal(qualifyInstalled(plan,products,bad).complete,false)
  }
  assert.equal(qualifyInstalled(plan,products,evidence.slice(1)).complete,false)
  assert.equal(qualifyInstalled(plan,products,[...evidence,evidence[0]]).complete,false)
})
test('a lost regression, material drift or discarded final attempt is rejected',()=>{
  for(const change of [{final:'FAIL',regressions:0},{material:digest('drift')},{history:[]},{history:[digest('older')]}]){
    const {pin,rows}=fixture()
    Object.assign(rows[0],change)
    assert.throws(()=>compareArms(plan,pin,rows))
  }
})
test('changed rules and no platform observations leave all obligations outstanding',()=>{
  const {pin,rows}=fixture()
  assert.throws(()=>compareArms({...plan,contract:'F1'},pin,rows))
  const products={linux:digest('pin'),win32:digest('pin')}
  assert.equal(qualifyInstalled(plan,products,[]).missing.length,obligations.length*2)
})
test('a previous attempt cannot be counted in another arm',()=>{
  const {pin,rows}=fixture()
  rows[1].history.unshift(rows[0].raw)
  assert.throws(()=>compareArms(plan,pin,rows),/reused attempt/)
})
test('operator identity, resource budget and comparison costs are frozen before measurement',()=>{
  const {pin,rows}=fixture()
  rows[1].actor='substitute'
  assert.throws(()=>compareArms(plan,pin,rows),/unregistered/)
  for(const change of [{resources:'extra CPU'},{budget:'more'},{costUnit:'EUR'}]){
    assert.notEqual(register({...plan,...change}),pin)
  }
})
