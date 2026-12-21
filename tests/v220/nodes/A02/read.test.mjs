import test from 'node:test'
import assert from 'node:assert/strict'
import * as c from '../../../../packages/tally-contracts/src/index.ts'
const at='2026-12-20T10:00:00Z'
const visible={kind:'VISIBLE_SET'}
const projects={data:[{projectId:'P'},{projectId:'Q'}],scope:visible,revision:3,observedAt:at,completeness:{status:'complete'},allowedActions:[]}
const path=read=>{const r=c.parseRead(read);assert.equal(r.ok,false);return r.error.path}

test('entry points exist before their behaviour is judged',()=>{
  for(const name of ['parseRead','parseCommand','parseReceipt','parseEvidenceKey','parseProfile','parsePhase','parseTaskKey',
    'receiptOutcome','permits','ACTIONS','RECEIPT_STATES','PHASES'])assert.ok(name in c,name+' is exported')
})
test('a visible-set read of the projects the subject may see is legal',()=>{
  const r=c.parseRead(projects)
  assert.deepEqual([r.ok,r.value.scope,r.value.data,r.value.completeness],[true,visible,[{projectId:'P'},{projectId:'Q'}],{status:'complete'}])
})
test('a partial read names its gaps and cannot look complete',()=>{
  const r=c.parseRead({...projects,completeness:{status:'partial',gaps:['github']},nextCursor:'k2'})
  assert.deepEqual([r.ok,r.value.completeness,r.value.nextCursor],[true,{status:'partial',gaps:['github']},'k2'])
  assert.equal(path({...projects,completeness:{status:'partial',gaps:[]}}),'completeness.gaps')
  assert.equal(path({...projects,completeness:{status:'partial'}}),'completeness')
  assert.equal(path({...projects,completeness:{status:'complete',gaps:[]}}),'completeness')
  assert.equal(path({...projects,completeness:{status:'maybe'}}),'completeness.status')
})
test('a read carries no hidden count and offers no write to a set',()=>{
  assert.equal(path({...projects,total:2}),'$')
  assert.equal(path({...projects,hidden:1}),'$')
  assert.equal(path({...projects,allowedActions:['createVersion']}),'allowedActions')
  assert.equal(path({...projects,allowedActions:['claim']}),'allowedActions')
  const session={...projects,scope:{kind:'GLOBAL'},data:[{userId:'u'}],allowedActions:['createProject','saveProfile']}
  assert.equal(c.parseRead(session).ok,true)
  assert.equal(path({...session,allowedActions:['claim']}),'allowedActions')
  const task={kind:'OBJECT',projectId:'P',versionId:'v1',objectKind:'TASK',id:'T1'}
  assert.equal(c.parseRead({...projects,scope:task,allowedActions:['claim','pause']}).ok,true)
  assert.equal(path({...projects,scope:task,allowedActions:['freezeGraph']}),'allowedActions')
})
test('revision, instant, cursor and items are validated one field at a time',()=>{
  assert.equal(path({...projects,revision:-1}),'revision')
  assert.equal(path({...projects,revision:1.5}),'revision')
  assert.equal(path({...projects,observedAt:'2026-12-20T10:00:00'}),'observedAt')
  assert.equal(path({...projects,observedAt:'2026-12-20T10:00:00+08:00'}),'observedAt')
  assert.equal(path({...projects,observedAt:'2026-02-30T10:00:00Z'}),'observedAt')
  assert.equal(path({...projects,nextCursor:' '}),'nextCursor')
  assert.equal(path({...projects,data:{projectId:'P'}}),'data')
  const item=v=>{if(typeof v.projectId!=='string')throw Error('projectId');return v.projectId}
  const keyed=c.parseRead(projects,item)
  assert.deepEqual([keyed.ok,keyed.value.data],[true,['P','Q']])
  assert.equal(c.parseRead({...projects,data:[{projectId:'P'},{projectId:null}]},item).ok,false)
})
