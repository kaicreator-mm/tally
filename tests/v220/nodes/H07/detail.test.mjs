// The detail of one task: it needs the whole key and the same visibility as the list; every run is
// named in order with its end, the end of a failed one included; a run source that cannot be read
// is refused as unavailable, never shown as a task without runs.
import test from 'node:test'
import assert from 'node:assert/strict'
import {D0,D1,ZONE,ask,attempt,finished,key,request,setup} from './fixtures.mjs'

const refused=async(promise,status,code)=>{
  try{await promise}catch(error){assert.deepEqual([error.status,error.code],[status,code],error.stack);return error}
  assert.fail('refused was expected: '+code)
}
const K=key()
const at=(minutes)=>new Date(Date.parse(D0)+minutes*60000).toISOString()

test('the detail is the row of the task and every run in order, with the end of a failed one and the run in force',async()=>{
  const askedKey=key('A03'),other=key('B01')
  // Another task of the same version was asked for and run too: none of it is this task's detail.
  const facts={requests:[request(K,'run_1'),request(K,'run_2'),request(K,'run_3'),request(askedKey,'run_n'),request(other,'run_b')],attempts:[
    finished(other,{attemptId:'b1',requestId:'run_b'}),
    attempt(K,{attemptId:'a1',requestId:'run_1',startedAt:D0,endedAt:at(10),exitCode:3}),
    finished(K,{attemptId:'a2',requestId:'run_2',attemptNo:2,startedAt:at(20),endedAt:at(30)}),
    attempt(K,{attemptId:'a3',requestId:'run_3',attemptNo:3,startedAt:D1})]}
  const s=await setup({data:facts,timeZone:ZONE})
  try{
    const detail=await s.index.readTask('id_owner',K)
    assert.deepEqual(detail,{key:K,projectName:'P',canonicalVersion:'1.0.0',status:'RUNNING',startedAt:D1,completedAt:null,updatedAt:D1,attempts:3,
      current:{attemptId:'a3',attemptNo:3,startedAt:D1,endedAt:null,exitCode:null},
      runs:[{attemptId:'a1',attemptNo:1,startedAt:D0,endedAt:at(10),exitCode:3},{attemptId:'a2',attemptNo:2,startedAt:at(20),endedAt:at(30),exitCode:0},
        {attemptId:'a3',attemptNo:3,startedAt:D1,endedAt:null,exitCode:null}],gaps:[]})
    // The failed end is in the detail and in no list row.
    const row=(await s.index.scanTasks('id_owner',ask())).data.find(item=>item.key.taskId==='A02')
    assert.deepEqual([row.completedAt,JSON.stringify(row).includes(at(10))],[null,false])
    // A task only asked for: no run, no time.
    const asked=await s.index.readTask('id_owner',askedKey)
    assert.deepEqual([asked.status,asked.current,asked.runs,asked.startedAt],['REQUESTED',null,[],null])
    // Every read is logged by what it answered, never by which task it was.
    assert.deepEqual(s.records.filter(item=>item.event==='task.read'),[{event:'task.read',actor:'id_owner',runs:3,gaps:[]},
      {event:'task.read',actor:'id_owner',runs:0,gaps:[]}])
    assert.equal(JSON.stringify(s.records).includes('A02'),false)
  }finally{s.space.remove()}
})
test('reading a task needs the whole key and the same visibility as the list: an invisible one is not found, a key that is not a key is invalid input',async()=>{
  const dangling=key('D01',{versionId:'id_v9'})
  const s=await setup({data:{requests:[request(K,'run_1'),request(dangling,'run_d')],attempts:[finished(K),finished(dangling,{attemptId:'d1',requestId:'run_d',startedAt:D1,endedAt:D1})]},timeZone:ZONE})
  try{
    assert.equal((await s.index.readTask('id_owner',K)).key.taskId,'A02')
    // What the contract judges a key: whole, four fields, no control character in an identifier.
    for(const bad of [{...K,phase:'deploy'},{projectId:K.projectId,versionId:K.versionId,phase:K.phase},key('A02',{projectId:''}),
      {...K,extra:1},key('A02',{taskId:'A0\n2'}),null,[K]]){
      const error=await refused(s.index.readTask('id_owner',bad),422,'INVALID_INPUT')
      assert.equal(typeof error.path,'string')
    }
    // Alice sees P: she reads A02 and finds nothing of Q, of another version, or of a task nobody ran.
    assert.equal((await s.index.readTask('id_alice',K)).key.taskId,'A02')
    // An identifier the contract accepts but no task has is a task that is not there.
    await refused(s.index.readTask('id_owner',{...K,taskId:' A02'}),404,'NOT_FOUND')
    await refused(s.index.readTask('id_alice',key('C01',{projectId:'id_q',versionId:'id_w1'})),404,'NOT_FOUND')
    await refused(s.index.readTask('id_owner',key('A02',{versionId:'id_w1'})),404,'NOT_FOUND')
    await refused(s.index.readTask('id_owner',key('A02',{versionId:'id_v9'})),404,'NOT_FOUND')
    await refused(s.index.readTask('id_owner',key('A09')),404,'NOT_FOUND')
    // A task of a version that is not its project's was asked for and run: still not found, the version is not the project's.
    await refused(s.index.readTask('id_owner',dangling),404,'NOT_FOUND')
    await refused(s.index.readTask('id_nobody',K),404,'NOT_FOUND')
  }finally{s.space.remove()}
})
test('when a run source cannot be read the detail is refused as unavailable and retryable, never shown as a task without runs',async()=>{
  const down=await setup({data:{down:'attempts',requests:[request(K,'run_1')],attempts:[finished(K)]},timeZone:ZONE})
  try{
    const error=await refused(down.index.readTask('id_owner',K),503,'SOURCE_UNAVAILABLE')
    assert.deepEqual([error.retryable,error.actions],[true,['retry']])
  }finally{down.space.remove()}
  const silent=await setup({data:{down:'requests',requests:[request(K,'run_1')],attempts:[finished(K)]},timeZone:ZONE})
  try{
    // Runs are whole: the detail stands, with a gap for the requests that could not be read.
    const detail=await silent.index.readTask('id_owner',K)
    assert.deepEqual([detail.runs.length,detail.gaps],[1,['runs:requests']])
  }finally{silent.space.remove()}
})
