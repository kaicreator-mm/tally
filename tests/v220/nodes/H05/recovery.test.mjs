import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createOperations} from '../../../../apps/tally-host/src/operations/index.ts'

// Fault injection at the operation boundary. The independent SDK/OS U1 test is separate.
function boundary(){
  let runs=0,writes=0,advances=0
  const s={revision:1,runId:'run1',operationId:'op1',known:true,claim:true,enabled:true,qualified:true,
    handedOff:false,generation:3,receipt:'rec',acknowledged:false,priorPending:true}
  const check=(key,input)=>({key,input,slot:'push',subject:'owner'})
  const command=check('request',{tree:'abc'})
  const flow={start:async(k,input)=>{
    runs++
    if(k!==command.key||input.tree!==command.input.tree)throw Error('REQUEST_CONFLICT')
    return {id:s.runId,revision:s.revision,phase:'CREATED'}
  },inspect:()=>({id:s.runId,revision:s.revision,phase:writes?'RUNNING':'CREATED'}),
    observeOperation:async id=>s.known?{kind:'committed',operationId:id,receiptRef:s.receipt}:{kind:'unknown',operationId:id},
    resume:async()=>{
      advances++
      if(!writes){writes++;s.revision++;throw Error('response lost')}
      s.revision++
      return {id:s.runId,revision:s.revision,phase:'SUCCEEDED'}
    },
    readResult:()=>({run:{id:s.runId,phase:'SUCCEEDED',revision:s.revision},resultRevision:3,
      outcome:{status:'COMPLETE',value:{effect:'write'}}}),
    acknowledgeResult:()=>{s.acknowledged=true;return {id:s.runId,phase:'SUCCEEDED',revision:s.revision,delivery:'acknowledged'}}}
  const auth=()=>({owner:s.claim,authorized:s.claim,qualified:s.qualified,continuous:s.generation===3,minimumRevision:0,remaining:s.enabled?1:0,
      expectedKey:'request',slot:'push',subject:'owner',runId:s.runId,operationId:writes?s.operationId:null,
      delivered:s.handedOff?{revision:3,runId:s.runId}:null})
  return {command,s,open:()=>createOperations(flow,auth),counts:()=>({runs,writes,advances})}
}
test('lost response, read-only observation and exact receipt handoff',async()=>{
  const {s,open,counts,command}=boundary()
  const before=open()
  await before.start(command)
  assert.equal(counts().writes,0)
  await assert.rejects(()=>before.resume('run1',1))
  assert.equal(counts().writes,1)
  const after=open()
  assert.equal((await after.observeOperation('op1')).receiptRef,'rec')
  assert.equal(counts().advances,1)
  await assert.rejects(()=>after.resume('run1',1),/STALE/)
  await after.resume('run1',2)
  assert.equal(counts().writes,1)
  assert.equal(after.readResult('run1').resultRevision,3)
  assert.throws(()=>after.acknowledgeResult('run1',3),/HANDOFF/)
  s.handedOff=true
  assert.throws(()=>after.acknowledgeResult('run1',2),/STALE/)
  assert.equal(s.acknowledged,false)
  after.acknowledgeResult('run1',3)
  assert.equal(s.acknowledged,true)
  assert.equal(counts().writes,1)
})
test('unknown effects, mixed identities and rolled back state stay isolated',async()=>{
  const {s,open,counts,command}=boundary(),op=open()
  await op.start(command)
  await assert.rejects(()=>op.start({...command,input:{tree:'different'}}))
  await assert.rejects(()=>op.start({...command,slot:'publish'}))
  await assert.rejects(()=>op.resume('other',1))
  await assert.rejects(()=>op.resume('run1',1))
  s.known=false
  await assert.rejects(()=>op.resume('run1',2),/UNKNOWN/)
  await assert.rejects(()=>op.observeOperation('other'))
  s.known=true
  s.generation=2
  await assert.rejects(()=>op.resume('run1',2),/ISOLATED/)
  s.generation=3
  s.claim=false
  await assert.rejects(()=>op.resume('run1',2),/ISOLATED/)
  assert.equal(counts().advances,1)
})
test('default closed without U1 evidence and current execution budget',async()=>{
  const {s,open,command,counts}=boundary()
  s.qualified=false
  await assert.rejects(()=>open().start(command),/ISOLATED/)
  s.qualified=true
  s.enabled=false
  await assert.rejects(()=>open().start(command),/ISOLATED/)
  assert.equal(counts().runs,0)
})

test('the SDK can resume an interrupted RUNNING root only after original ID settlement',async()=>{
  const calls=[]
  const a={owner:true,authorized:true,qualified:true,continuous:true,minimumRevision:0,remaining:2,runId:'r',operationId:'old',
    expectedKey:'request',slot:'one',subject:'owner',delivered:null}
  let phase='RUNNING',readback='unknown',onRead=()=>{}
  const root={
    inspect:id=>({id,revision:7,phase}),
    observeOperation:async id=>{
      calls.push(['read',id]);onRead()
      return {kind:readback,operationId:id,receiptRef:'receipt'}
    },
    resume:async(id,rev)=>{calls.push(['resume',id,rev]);return {id,revision:rev+1,phase:'SUCCEEDED'}}
  }
  const op=createOperations(root,()=>a)
  await assert.rejects(()=>op.resume('r',7),/UNKNOWN_EFFECT/)
  readback='committed'
  assert.equal((await op.resume('r',7)).phase,'SUCCEEDED')
  assert.deepEqual(calls,[['read','old'],['read','old'],['resume','r',7]])
  calls.length=0
  for(phase of ['UNKNOWN','PAUSED','WAITING','SUCCEEDED','CREATED']){
    await assert.rejects(()=>op.resume('r',7),/UNSAFE_RESUME/)
  }
  assert.deepEqual(calls,[])
  phase='RECOVERING'
  onRead=()=>{a.subject='other'}
  await assert.rejects(()=>op.resume('r',7),/STALE/)
  assert.deepEqual(calls,[['read','old']])
  a.subject='owner'
  onRead=()=>{a.operationId='new'}
  await assert.rejects(()=>op.resume('r',7),/STALE/)
  assert.deepEqual(calls,[['read','old'],['read','old']])
})

test('stale or unbound original IDs cannot spend readback budget',async()=>{
  let calls=0
  const auth={owner:true,authorized:true,qualified:true,continuous:true,minimumRevision:1,remaining:2,runId:null,
    operationId:'old',expectedKey:'k',slot:'one',subject:'user',delivered:null}
  const op=createOperations({
    inspect:id=>({id,revision:3,phase:'RUNNING'}),
    observeOperation:async id=>{calls++;return {kind:'committed',operationId:id,receiptRef:'ok'}}
  },()=>auth)
  await assert.rejects(()=>op.observeOperation('old'),/WRONG_OPERATION/)
  auth.runId='r'
  auth.minimumRevision=4
  await assert.rejects(()=>op.observeOperation('old'),/ROLLBACK/)
  auth.minimumRevision=NaN
  await assert.rejects(()=>op.observeOperation('old'),/CONTINUITY_UNPROVEN/)
  assert.equal(calls,0)
})

test('handoff must remain scoped to the same lease across result retrieval',()=>{
  const a={owner:true,authorized:true,qualified:true,continuous:true,minimumRevision:2,remaining:2,runId:'r',
    operationId:'o',expectedKey:'k',slot:'push',subject:'builder',delivered:{runId:'r',revision:4}}
  const initial=structuredClone(a)
  const root={
    inspect:id=>({id,revision:4,phase:'SUCCEEDED'}),
    readResult:id=>{
      Object.assign(a,change)
      return {run:root.inspect(id),outcome:{status:'COMPLETE',value:9},resultRevision:4}
    },
    acknowledgeResult:()=>{acks++}
  }
  const op=createOperations(root,()=>a)
  let acks=0,change
  for(change of [{subject:'other'},{slot:'edit'},{expectedKey:'new'},{operationId:'other'}]){
    Object.assign(a,initial)
    assert.throws(()=>op.acknowledgeResult('r',4),/STALE/)
  }
  assert.equal(acks,0)
})
