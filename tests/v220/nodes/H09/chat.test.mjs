import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createNew,openKnown} from '../../../../apps/tally-host/src/storage/index.ts'
import {CONVERSATIONS,createConversations} from '../../../../apps/tally-host/src/conversations/index.ts'

const key={projectId:'orders',versionId:'v2',phase:'implementation',taskId:'D2'}
const task={kind:'TASK',key},dag={kind:'DAG',projectId:key.projectId,versionId:key.versionId,phase:key.phase}
const text=(n,s)=>({schemaVersion:1,clientMessageId:'m'+n,event:{kind:'text',text:s}})
const form=(n,formPatch)=>({schemaVersion:1,clientMessageId:'m'+n,event:{kind:'form',formPatch}})
const finish=(x,commandId,formPatch={})=>({commandId,expectedRevision:x.revision,expectedCheckpoint:x.checkpoint,throughSeq:x.last,formPatch,targetRevision:1})
function fixture(t){
  const directory=mkdtempSync(join(tmpdir(),'tally-chat-')),opts={directory,namespace:'tally',migrations:CONVERSATIONS}
  const policy={revision:1,allowedFields:['format','rows'],deleted:false,blocked:false,frozen:false,graphExists:false}
  let enabled=true,db=createNew(opts).store,time=1000
  const access=(s,target)=>enabled&&['alice','bob'].includes(s)?{...policy}:null
  const service=()=>createConversations(db,{access,now:()=>++time})
  t.after(()=>{db.close();rmSync(directory,{force:true,recursive:true})})
  return {policy,service,off:()=>{enabled=false},db,reopen:()=>{db.close();db=openKnown(opts).store;return service()}}
}

test('J03 concurrent windows, response loss, disjoint summaries and durable outbox',t=>{
  const {service,reopen}=fixture(t),a=service(),b=service(),x=a.getOrCreate('alice',task),id=x.id
  assert.equal(b.getOrCreate('alice',task).id,id)
  assert.notEqual(a.getOrCreate('bob',task).id,id)
  assert.throws(()=>b.read('bob',id),/DENIED/)
  a.append('alice',id,0,text(1,'export'))
  b.append('alice',id,0,text(1,'export'))
  assert.throws(()=>a.append('alice',id,0,text(1,'changed')),/CONFLICT/)
  assert.throws(()=>b.append('alice',id,0,text(2,'second')),/CONFLICT/)
  a.append('alice',id,1,form(2,{format:'csv'}))
  a.append('alice',id,2,text(3,'ten rows'))
  const cmd=finish(a.read('alice',id),'once',{rows:10}),one=a.complete('alice',id,cmd)
  assert.equal(one.state,'REQUESTED')
  assert.deepEqual(b.complete('alice',id,cmd),one)
  assert.throws(()=>b.complete('alice',id,{...cmd,formPatch:{rows:11}}),/CONFLICT/)
  assert.throws(()=>b.complete('alice',id,{...cmd,commandId:'duplicate'}),/CONFLICT/)
  const later=reopen()
  assert.deepEqual(later.complete('alice',id,cmd),one)
  later.append('alice',id,3,text(4,'retry only'))
  later.append('alice',id,4,form(5,{rows:2}))
  const two=later.complete('alice',id,finish(later.read('alice',id),'again'))
  assert.deepEqual([one,two].map(x=>[x.summary.fromExclusive,x.summary.toInclusive]),[[0,3],[3,5]])
  assert.doesNotMatch(two.summary.text,/export|csv|ten rows/)
  assert.notEqual(two.summary.requestId,one.summary.requestId)
  assert.deepEqual(two.form,{rows:2})
  assert.equal(later.messages('alice',id,3).length,2)
  assert.equal(later.pending('alice').length,2)
  assert.equal(later.history('alice',id).length,2)
  assert.throws(()=>later.complete('alice',id,finish(later.read('alice',id),'empty')))
  assert.equal(later.pending('alice').length,2)
})
test('rolled back checkpoint leaves the draft intact, deletion never resurrects it',t=>{
  const {db,service,policy}=fixture(t),s=service(),{id}=s.getOrCreate('alice',task)
  s.append('alice',id,0,text(1,'keep me'))
  const cmd=finish(s.read('alice',id),'same')
  const fail=createConversations({...db,transact:(rev,work)=>db.transact(rev,tx=>work({...tx,run(sql,args){
    const result=tx.run(sql,args)
    if(sql.startsWith('INSERT INTO chat_outbox'))throw Error('injected after insert')
    return result
  }}))},{access:()=>policy,now:()=>100})
  assert.throws(()=>fail.complete('alice',id,cmd),/injected after insert/)
  assert.equal(s.pending('alice').length,0)
  assert.equal(s.history('alice',id).length,0)
  assert.equal(s.read('alice',id).checkpoint,0)
  assert.equal(s.messages('alice',id)[0].message.event.text,'keep me')
  policy.deleted=true
  assert.equal(s.complete('alice',id,cmd).state,'NOT_EXECUTED')
  assert.equal(s.pending('alice').length,0)
  assert.throws(()=>s.getOrCreate('bob',task),/DELETED/)
})
test('DAG generation once, patches must match scope, historical versions require approval',t=>{
  const {service,policy}=fixture(t),s=service(),{id}=s.getOrCreate('alice',dag)
  s.append('alice',id,0,text(1,'start'))
  assert.equal(s.complete('alice',id,finish(s.read('alice',id),'generate')).request.kind,'generateGraph')
  s.append('alice',id,1,text(2,'revise'))
  const cmd=finish(s.read('alice',id),'edit')
  const patch={op:'reviseGoal',key,goal:'allow retry'}
  assert.throws(()=>s.complete('alice',id,cmd),/PATCH/)
  assert.throws(()=>s.complete('alice',id,cmd,{patch:{...patch,key:{...key,versionId:'v1'}}}),/PATCH/)
  policy.graphExists=true; policy.frozen=true
  const edited=s.complete('alice',id,cmd,{patch})
  assert.equal(edited.state,'WAITING')
  assert.equal(edited.request.kind,'applyPatch')
  assert.equal(s.pending('alice')[1].reason,'APPROVAL')
})
test('only current allowed form keys, visible targets, valid interval and authoritative revision',t=>{
  const {service,policy,off}=fixture(t),s=service(),{id}=s.getOrCreate('alice',task)
  for(const patch of [{forbidden:true},{token:'private'},{passed:true},{rows:{}}])
    assert.throws(()=>s.append('alice',id,0,form(1,patch)))
  s.append('alice',id,0,text(1,'first'))
  const cmd=finish(s.read('alice',id),'go')
  assert.throws(()=>s.complete('alice',id,{...cmd,throughSeq:10}))
  policy.revision=2
  assert.throws(()=>s.complete('alice',id,cmd),/CONFLICT/)
  policy.revision=1
  s.append('alice',id,1,text(2,'next'))
  assert.throws(()=>s.complete('alice',id,cmd),/CONFLICT/)
  assert.equal(s.history('alice',id).length,0)
  const page=s.list('alice',{taskId:'D2',versionId:'v2',projectId:'orders',since:20,until:5000})
  assert.equal(page.items[0].id,id)
  assert.equal(s.list('alice',{versionId:'v1'}).items.length,0)
  off()
  assert.equal(s.list('alice',{}).items.length,0)
  assert.throws(()=>s.messages('alice',id),/DENIED/)
})
test('notes-only rounds cover disjoint intervals without leaving an unexecutable operation',t=>{
 const {service,policy}=fixture(t),s=service(),{id}=s.getOrCreate('alice',dag)
 Object.assign(policy,{notesOnly:true,frozen:true,blocked:true})
 for(const [start,end] of [[0,3],[3,5]]){
  for(let i=start;i<end;i++)s.append('alice',id,i,text(i+1,'line '+i))
  const cmd=finish(s.read('alice',id),'notes'+end)
  const row=s.complete('alice',id,cmd)
  assert.deepEqual([row.summary.fromExclusive,row.summary.toInclusive,row.reason,row.request],[start,end,'NOTES_ONLY',null])
  assert.deepEqual(s.complete('alice',id,cmd),row)
 }
 assert.equal(s.history('alice',id,0,10).length,2)
 assert.equal(s.pending('alice').length,0)
})

test('long window retains tail in display and entire input for execution',t=>{
 const s=fixture(t).service(),{id}=s.getOrCreate('alice',task)
 s.append('alice',id,0,text(1,'a'.repeat(7999)))
 s.append('alice',id,1,text(2,'DO_NOT_DELETE_RECORDS'))
 const c=s.complete('alice',id,finish(s.read('alice',id),'long',{rows:42}))
 assert.ok(c.summary.text.includes('DO_NOT_DELETE_RECORDS'))
 assert.ok(c.executionText.includes('a'.repeat(7999)+' · DO_NOT_DELETE_RECORDS'))
 assert.equal(s.pending('alice')[0].executionText,c.executionText)
})
