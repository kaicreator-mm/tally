// Reading a run back: the runs of a task with the counts of their own rows, never a count read
// out of another group; every group pages on its own; what a subject may not see is not found;
// the rows carry what was recorded and none of the content.
import test from 'node:test'
import assert from 'node:assert/strict'
import {artifact,attempt,bytesOf,a2,commit,contextEntry,digestOf,key,log,NOW,page,put,putContext,ref,refused,setup} from './fixtures.mjs'

const {parseRead}=await import('../../../../packages/tally-contracts/src/index.ts')
const att3=(extra={})=>attempt({attemptId:'att_3',attemptNo:3,claim:'claim_3',requestId:'run_3',startedAt:'2026-12-21T10:07:00.000Z',...extra})

test('the runs of a task are listed latest first, each with the counts of its own rows, in a Read the contract accepts',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    await s.service.recordAttempt('id_owner',a2())
    for(const [stream,seq,text] of [['stdout',1,'a'],['stdout',2,'b'],['stderr',1,'c']])await put(s,log(stream,seq,{}),text)
    await s.service.appendResource('id_owner',commit())
    await put(s,artifact('report_1'),'r')
    await put(s,artifact('file_1',{ref:ref('file','file_1',null,{label:'f'})}),'f')
    await put(s,artifact('diag_1',{kind:'diagnostic'}),'d')
    for(const name of ['a','b','c'])await putContext(s,'att_1',contextEntry(ref('text','ctx_'+name,null,{label:name})),name)
    await put(s,log('stdout',1,{attemptId:'att_2'}),'y')
    await put(s,log('stderr',1,{attemptId:'att_2'}),'z')
    const runs=await s.service.listAttempts('id_owner',key())
    assert.deepEqual(parseRead(runs),{ok:true,value:runs})
    assert.deepEqual(runs.data.map(item=>[item.attempt.attemptId,item.counts]),[['att_2',{logs:2,commits:0,artifacts:0,diagnostics:0,context:0}],
      ['att_1',{logs:3,commits:1,artifacts:2,diagnostics:1,context:3}]])
    assert.deepEqual([runs.scope,runs.revision,runs.observedAt,runs.allowedActions,runs.completeness,runs.nextCursor],
      [{kind:'OBJECT',projectId:'id_p',versionId:'id_v1',objectKind:'TASK',id:'A02'},s.store.snapshot().revision,NOW,[],{status:'complete'},undefined])
    assert.equal(JSON.stringify(runs).includes('stdout:1'),false,'the counts say how many, the groups say which')
  }finally{s.space.remove()}
})
test('runs page by their number, latest first; a cursor that is not one reads from the head; a page size out of range is refused',async()=>{
  const s=await setup()
  try{
    for(const run of [attempt(),a2(),att3()])await s.service.recordAttempt('id_owner',run)
    const first=await s.service.listAttempts('id_owner',key(),page({limit:2}))
    assert.deepEqual(first.data.map(item=>item.attempt.attemptNo),[3,2])
    assert.equal(typeof first.nextCursor,'string')
    const second=await s.service.listAttempts('id_owner',key(),page({limit:2,cursor:first.nextCursor}))
    assert.deepEqual([second.data.map(item=>item.attempt.attemptNo),second.nextCursor],[[1],undefined])
    const whole=await s.service.listAttempts('id_owner',key())
    assert.deepEqual([whole.data.length,whole.nextCursor],[3,undefined])
    assert.deepEqual((await s.service.listAttempts('id_owner',key(),page({limit:2,cursor:'not-a-cursor'}))).data.map(item=>item.attempt.attemptNo),[3,2])
    assert.equal((await s.service.listAttempts('id_owner',key(),page({limit:2,cursor:first.nextCursor.slice(0,-2)+'AA'}))).data.length,2)
    for(const limit of [0,201,'2',1.5])await refused(s.service.listAttempts('id_owner',key(),page({limit})),422,'INVALID_INPUT')
    // A page is a page: nothing else in it, and it is an object.
    for(const bad of [{limit:2,offset:3},5,'2',[]])await refused(s.service.listAttempts('id_owner',key(),bad),422,'INVALID_INPUT')
    // The cursor belongs to the task it was issued for.
    await s.service.recordAttempt('id_owner',attempt({attemptId:'att_o',requestId:'run_o',target:{kind:'TASK',key:key('A03')}}))
    const ofOther=await s.service.listAttempts('id_owner',key('A03'),page({limit:2,cursor:first.nextCursor}))
    assert.deepEqual(ofOther.data.map(item=>item.attempt.attemptId),['att_o'],'not an empty page after the number of another task')
    // A version the project does not have is not found for the listing either.
    await refused(s.service.listAttempts('id_owner',key('A02',{versionId:'id_v9'})),404,'NOT_FOUND')
    // A task key is a task key; a DAG run is not under a task.
    await refused(s.service.listAttempts('id_owner',{projectId:'id_p',versionId:'id_v1',phase:'implementation'}),422,'INVALID_INPUT')
    await s.service.recordAttempt('id_owner',attempt({attemptId:'att_d',requestId:'run_d',target:{kind:'DAG',projectId:'id_p',versionId:'id_v1',phase:'implementation'}}))
    assert.equal((await s.service.listAttempts('id_owner',key())).data.length,3)
  }finally{s.space.remove()}
})
test('every group of a run pages on its own: logs by stream and number, commits, artifacts with diagnostics, and context in the order they were appended',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    await put(s,log('stdout',2,{}),'2')
    await put(s,log('stdout',1,{}),'1')
    await put(s,log('stderr',1,{}),'e')
    const logs=await s.service.listResources('id_owner','att_1','logs')
    assert.deepEqual(logs.data.map(item=>[item.stream,item.seq,item.ref.digest]),[['stderr',1,digestOf(bytesOf('e'))],['stdout',1,digestOf(bytesOf('1'))],['stdout',2,digestOf(bytesOf('2'))]])
    assert.deepEqual([logs.scope,logs.completeness],[{kind:'OBJECT',projectId:'id_p',versionId:'id_v1',objectKind:'ATTEMPT',id:'att_1'},{status:'complete'}])
    const cut=await s.service.listResources('id_owner','att_1','logs',page({limit:2}))
    const rest=await s.service.listResources('id_owner','att_1','logs',page({limit:2,cursor:cut.nextCursor}))
    assert.deepEqual([cut.data.length,rest.data.length,rest.nextCursor,rest.data[0].seq],[2,1,undefined,2])
    // The cursor of one group is no cursor of another.
    await s.service.appendResource('id_owner',commit({commit:'b'.repeat(40)}))
    await s.service.appendResource('id_owner',commit())
    const commits=await s.service.listResources('id_owner','att_1','commits',page({limit:1,cursor:cut.nextCursor}))
    assert.deepEqual(commits.data.map(item=>item.commit),['b'.repeat(40)],'it reads from the head of the commits')
    await put(s,artifact('report_1'),'r')
    await put(s,artifact('diag_1',{kind:'diagnostic'}),'d')
    await put(s,artifact('file_1',{ref:ref('file','file_1',null,{label:'f'})}),'f')
    const artifacts=await s.service.listResources('id_owner','att_1','artifacts')
    assert.deepEqual(artifacts.data.map(item=>[item.kind,item.ref.refId]),[['artifact','report_1'],['diagnostic','diag_1'],['artifact','file_1']])
    await putContext(s,'att_1',contextEntry(ref('link','ctx_link',digestOf('x'),{mediaType:'text/uri-list'}),{url:'https://example.com/'}))
    await putContext(s,'att_1',contextEntry(ref('text','ctx_text',null,{label:'t'})),'t')
    const context=await s.service.listResources('id_owner','att_1','context')
    assert.deepEqual(context.data.map(item=>[item.kind,item.entry.ref.kind,item.entry.ref.refId,item.entry.url??null,item.size]),
      [['context','link','ctx_link','https://example.com/',null],['context','text','ctx_text',null,1]])
    // Logs read back with the bytes each declares; the context rows say where a file was and that history is history.
    await putContext(s,'att_1',contextEntry(ref('file','ctx_file',null,{label:'spec.md'}),{path:'docs/spec.md',historic:true}),'# spec')
    const contextHead=await s.service.listResources('id_owner','att_1','context',page({limit:2}))
    const [file]=(await s.service.listResources('id_owner','att_1','context',page({limit:2,cursor:contextHead.nextCursor}))).data
    assert.deepEqual([file.entry.path,file.entry.historic,file.inline,file.size],['docs/spec.md',true,true,6])
    // A cursor that is not one, in a group, reads from the head.
    assert.equal((await s.service.listResources('id_owner','att_1','commits',page({cursor:'zzz'}))).data.length,2)
    // The cursor of the artifacts is no cursor of the commits either, though both go by position.
    const cutArtifacts=await s.service.listResources('id_owner','att_1','artifacts',page({limit:1}))
    const wrongGroup=await s.service.listResources('id_owner','att_1','commits',page({limit:1,cursor:cutArtifacts.nextCursor}))
    assert.deepEqual(wrongGroup.data.map(item=>item.commit),['b'.repeat(40)],'the head of the commits, not the row after the artifact')
    // A cursor of another version of the wire is no cursor.
    const forged=Buffer.from(JSON.stringify({...JSON.parse(Buffer.from(cut.nextCursor,'base64url').toString('utf8')),v:2})).toString('base64url')
    assert.deepEqual((await s.service.listResources('id_owner','att_1','logs',page({limit:2,cursor:forged}))).data.length,2)
    assert.equal((await s.service.listResources('id_owner','att_1','logs',page({limit:2,cursor:forged}))).data[0].stream,'stderr')
  }finally{s.space.remove()}
})
test('what a subject may not see is not found for them: a reader reads the project they read, a stranger finds nothing',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    await put(s,log('stdout',1,{}),'x')
    await s.service.recordAttempt('id_owner',attempt({attemptId:'att_q',requestId:'run_q',target:{kind:'TASK',key:key('Q01',{projectId:'id_q',versionId:'id_w1'})}}))
    assert.equal((await s.service.listAttempts('id_alice',key())).data.length,1,'alice reads P')
    assert.equal((await s.service.listResources('id_alice','att_1','logs')).data.length,1)
    await refused(s.service.listAttempts('id_alice',key('Q01',{projectId:'id_q',versionId:'id_w1'})),404,'NOT_FOUND')
    await refused(s.service.listResources('id_alice','att_q','logs'),404,'NOT_FOUND')
    await refused(s.service.listAttempts('id_nobody',key()),404,'NOT_FOUND')
    await refused(s.service.listResources('id_nobody','att_1','logs'),404,'NOT_FOUND')
    await refused(s.service.listResources('id_owner','att_none','logs'),404,'NOT_FOUND')
    await refused(s.service.listResources('id_owner','att_1','outputs'),422,'INVALID_INPUT')
    await refused(s.service.listAttempts('id_owner',key({phase:'deploy'})),422,'INVALID_INPUT')
    // A version the project does not have is not found for the listing either.
    await refused(s.service.listAttempts('id_owner',key('A02',{versionId:'id_v9'})),404,'NOT_FOUND')
    await refused(s.service.listAttempts('id_alice',key('A02',{versionId:'id_v9'})),404,'NOT_FOUND')
  }finally{s.space.remove()}
})
test('a page holds fifty runs by default',async()=>{
  const s=await setup()
  try{
    for(let at=1;at<=55;at++)await s.service.recordAttempt('id_owner',attempt({attemptId:'att_'+at,attemptNo:at,requestId:'run_'+at}))
    const first=await s.service.listAttempts('id_owner',key())
    const rest=await s.service.listAttempts('id_owner',key(),page({cursor:first.nextCursor}))
    assert.deepEqual([first.data.length,rest.data.length,rest.nextCursor,first.data[0].attempt.attemptNo,rest.data[0].attempt.attemptNo],[50,5,undefined,55,5])
  }finally{s.space.remove()}
})
test('a task with no run is an empty whole page, and the rows carry what was recorded and none of the content',async()=>{
  const s=await setup()
  try{
    const none=await s.service.listAttempts('id_owner',key('A09'))
    assert.deepEqual([none.data.length,none.completeness,none.nextCursor,parseRead(none).ok],[0,{status:'complete'},undefined,true])
    await s.service.recordAttempt('id_owner',attempt())
    await put(s,log('stdout',7,{}),'the quick brown fox')
    const [row]=(await s.service.listResources('id_owner','att_1','logs')).data
    assert.deepEqual(Object.keys(row).sort(),['attemptId','createdAt','inline','kind','position','ref','schemaVersion','seq','size','stream'])
    assert.deepEqual([row.schemaVersion,row.attemptId,row.kind,row.stream,row.seq,row.size,row.position,row.inline,row.createdAt],
      [1,'att_1','log','stdout',7,19,1,true,NOW])
    assert.equal(JSON.stringify(row).includes('fox'),false)
    await s.service.appendResource('id_owner',commit())
    const [commitRow]=(await s.service.listResources('id_owner','att_1','commits')).data
    assert.equal(Object.hasOwn(commitRow,'ref'),false)
    assert.deepEqual(Object.keys(commitRow).sort(),['attemptId','commit','createdAt','kind','position','repoId','schemaVersion'])
  }finally{s.space.remove()}
})
