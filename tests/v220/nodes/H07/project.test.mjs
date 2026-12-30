// The projection, as pure functions over the facts: runs and requests of one task are merged by
// TaskKey into one row; the row shows the current run; a task hits a time filter when the actual
// start or end of any of its runs falls in the half-open interval; rows are ordered by updatedAt
// and the full key; nothing outside the visible catalog becomes a row.
import test from 'node:test'
import assert from 'node:assert/strict'
import {D0,D1,attempt,finished,key,load,request} from './fixtures.mjs'

const {rowOf,runsOf,projectFacts,selectRows,compareRows,rowKey}=await load('task-index/rows.ts')
const {TASK_STATUSES}=await load('task-index/rows.ts')
const P={projectId:'id_p',name:'P',access:'write',versions:[{versionId:'id_v1',canonicalVersion:'1.0.0'},{versionId:'id_v2',canonicalVersion:'2.0.0'}]}
const Q={projectId:'id_q',name:'Q',access:'read',versions:[{versionId:'id_w1',canonicalVersion:'1.0.0'}]}
const NONE={from:null,until:null},DAY={from:D0,until:D1}
const at=(minutes)=>new Date(Date.parse(D0)+minutes*60000).toISOString()
const K=key()
const names=(rows)=>rows.map(row=>[row.key.projectId,row.key.versionId,row.key.phase,row.key.taskId].join('/'))

test('a task with several runs is one row, and the row shows the current run',async()=>{
  const facts={requests:[request(K,'run_1'),request(K,'run_2')],attempts:[finished(K,{attemptId:'a1',requestId:'run_1',startedAt:D0,endedAt:at(10)}),
    finished(K,{attemptId:'a2',requestId:'run_2',attemptNo:2,startedAt:D1,endedAt:new Date(Date.parse(D1)+5*60000).toISOString()})]}
  assert.deepEqual(rowOf(K,P,facts),{key:K,projectName:'P',canonicalVersion:'1.0.0',status:'SUCCEEDED',startedAt:D1,
    completedAt:new Date(Date.parse(D1)+5*60000).toISOString(),updatedAt:new Date(Date.parse(D1)+5*60000).toISOString(),attempts:2})
  // Every run, in the order they were attempted, with what the contract states about each.
  assert.deepEqual(runsOf(facts),[{attemptId:'a1',attemptNo:1,startedAt:D0,endedAt:at(10),exitCode:0},
    {attemptId:'a2',attemptNo:2,startedAt:D1,endedAt:new Date(Date.parse(D1)+5*60000).toISOString(),exitCode:0}])
  // The same run record read twice is one run, and the records in any order are the runs in theirs.
  assert.deepEqual(runsOf({requests:[],attempts:[...facts.attempts,facts.attempts[0]]}).map(run=>run.attemptId),['a1','a2'])
  assert.deepEqual(runsOf({requests:[],attempts:[...facts.attempts].reverse()}).map(run=>run.attemptId),['a1','a2'])
})
test('the update time is the latest time of any run, not only of the run in force',async()=>{
  const earlier={requests:[],attempts:[finished(K,{attemptId:'a1',startedAt:at(5),endedAt:at(50)}),finished(K,{attemptId:'a2',requestId:'run_2',attemptNo:2,startedAt:at(10),endedAt:at(20)})]}
  assert.deepEqual([rowOf(K,P,earlier).status,rowOf(K,P,earlier).startedAt,rowOf(K,P,earlier).completedAt,rowOf(K,P,earlier).updatedAt],
    ['SUCCEEDED',at(10),at(20),at(50)])
  // The run in force is still running: its start is its time, and the end of the earlier run is later.
  const running={requests:[],attempts:[finished(K,{attemptId:'a1',startedAt:at(5),endedAt:at(50)}),attempt(K,{attemptId:'a2',requestId:'run_2',attemptNo:2,startedAt:at(10)})]}
  assert.deepEqual([rowOf(K,P,running).status,rowOf(K,P,running).updatedAt],['RUNNING',at(50)])
})
test('the current run is the one that started last; a run in force outranks one that finished before it',async()=>{
  const running={requests:[],attempts:[finished(K,{attemptId:'a1',startedAt:D0,endedAt:at(10)}),attempt(K,{attemptId:'a2',attemptNo:2,startedAt:D1})]}
  assert.deepEqual([running.attempts.length,rowOf(K,P,running).status,rowOf(K,P,running).startedAt,rowOf(K,P,running).completedAt,
    rowOf(K,P,running).updatedAt],[2,'RUNNING',D1,null,D1])
  // Started last, although its number is the lower one: the clock decides, the number only breaks a tie.
  const lateFirst={requests:[],attempts:[attempt(K,{attemptId:'a2',attemptNo:2,startedAt:D0}),finished(K,{attemptId:'a1',attemptNo:1,startedAt:D1,endedAt:D1})]}
  assert.equal(rowOf(K,P,lateFirst).status,'SUCCEEDED')
  const tie={requests:[],attempts:[attempt(K,{attemptId:'a9',attemptNo:9,startedAt:D0}),finished(K,{attemptId:'a1',attemptNo:1,startedAt:D0,endedAt:D0})]}
  assert.equal(rowOf(K,P,tie).status,'RUNNING')
  // Two runs of one request are two runs.
  const twice={requests:[request(K,'run_1')],attempts:[finished(K,{attemptId:'a1',requestId:'run_1'}),finished(K,{attemptId:'a2',requestId:'run_1',attemptNo:2,startedAt:D1,endedAt:D1})]}
  assert.equal(rowOf(K,P,twice).attempts,2)
})
test('progress is a status: succeeded only when the current run ended with code 0; a failed end is no completion; a task only asked for has no time',async()=>{
  const failed={requests:[],attempts:[attempt(K,{startedAt:D0,endedAt:at(10),exitCode:3})]}
  assert.deepEqual([rowOf(K,P,failed).status,rowOf(K,P,failed).startedAt,rowOf(K,P,failed).completedAt,rowOf(K,P,failed).updatedAt],
    ['FAILED',D0,null,at(10)])
  const asked={requests:[request(K,'run_1'),request(K,'run_2')],attempts:[]}
  // Unexecuted is not given a time.
  assert.deepEqual(rowOf(K,P,asked),{key:K,projectName:'P',canonicalVersion:'1.0.0',status:'REQUESTED',startedAt:null,completedAt:null,
    updatedAt:null,attempts:0})
  const cancelled={requests:[],attempts:[attempt(K,{startedAt:D0,endedAt:at(10),exitCode:0,cancelled:true})]}
  assert.deepEqual([rowOf(K,P,cancelled).status,rowOf(K,P,cancelled).completedAt],['CANCELLED',null])
  assert.deepEqual([...TASK_STATUSES],['CANCELLED','FAILED','REQUESTED','RUNNING','SUCCEEDED'])
})
test('a run hits a time filter when its actual start or its end falls in the half-open interval: the first instant is in, the last is out',async()=>{
  const one=(extra)=>({requests:[],attempts:[attempt(K,extra)]})
  const hit=(facts,interval)=>selectRows([rowOf(K,P,facts)],()=>facts,{},interval).length
  // Local midnight starts the day; the next midnight is the next day.
  assert.equal(hit(one({startedAt:D0}),DAY),1)
  assert.equal(hit(one({startedAt:D1}),DAY),0)
  assert.equal(hit(one({startedAt:new Date(Date.parse(D0)-1).toISOString(),endedAt:D0}),DAY),1)
  assert.equal(hit(one({startedAt:new Date(Date.parse(D0)-1).toISOString(),endedAt:D1}),DAY),0)
  assert.equal(hit(one({startedAt:new Date(Date.parse(D0)-1).toISOString()}),DAY),0,'a run still in force that began the day before has no time in the day')
  assert.equal(hit(one({startedAt:D1}),{from:D1,until:null}),1)
  assert.equal(hit(one({startedAt:D0}),{from:null,until:D0}),0)
  // Empty time: with no bound every task hits, a task only asked for included.
  assert.deepEqual([hit({requests:[request(K,'run_1')],attempts:[]},NONE),hit({requests:[request(K,'run_1')],attempts:[]},DAY),hit(one({startedAt:D0}),NONE)],[1,0,1])
  // A task nobody asked for and nobody ran is not a row at all: the facts make the rows, nothing else does.
  assert.deepEqual(projectFacts({requests:[],attempts:[]},[P]).rows,[])
})
test('the day query hits a task once however many of its runs fall in the day, and the row still shows the current run',async()=>{
  const facts={requests:[request(K,'run_1'),request(K,'run_2')],attempts:[finished(K,{attemptId:'a1',requestId:'run_1',startedAt:D0,endedAt:at(10)}),
    attempt(K,{attemptId:'a2',requestId:'run_2',attemptNo:2,startedAt:D1})]}
  const page=selectRows([rowOf(K,P,facts)],()=>facts,{},DAY)
  assert.equal(page.length,1)
  assert.deepEqual([page[0].status,page[0].startedAt],['RUNNING',D1],'the row is the task now, not the run that matched')
  // The next day hits it again, by the second run; a day after both runs does not.
  assert.equal(selectRows([rowOf(K,P,facts)],()=>facts,{},{from:D1,until:'2026-12-21T16:00:00.000Z'}).length,1)
  assert.equal(selectRows([rowOf(K,P,facts)],()=>facts,{},{from:'2026-12-21T16:00:00.000Z',until:null}).length,0)
})
test('rows are ordered by updatedAt descending and then by the full key: equal times keep a stable order, and a task with no time comes last',async()=>{
  const keys=[key('A02'),key('A01'),key('A01',{versionId:'id_v2'}),key('A01',{projectId:'id_q',versionId:'id_w1'}),key('B01'),key('A03',{phase:'testing'})]
  const same=keys.map(k=>rowOf(k,k.projectId==='id_p'?P:Q,{requests:[],attempts:[finished(k,{startedAt:D0,endedAt:D0})]}))
  const later=rowOf(key('Z01'),P,{requests:[],attempts:[finished(key('Z01'),{startedAt:D1,endedAt:D1})]})
  const never=rowOf(key('N01'),P,{requests:[request(key('N01'),'run_n')],attempts:[]})
  const rows=[...same,later,never]
  const sorted=[...rows].sort(compareRows)
  assert.deepEqual(names(sorted),['id_p/id_v1/implementation/Z01','id_p/id_v1/implementation/A01','id_p/id_v1/implementation/A02',
    'id_p/id_v1/implementation/B01','id_p/id_v1/testing/A03','id_p/id_v2/implementation/A01','id_q/id_w1/implementation/A01',
    'id_p/id_v1/implementation/N01'])
  // Sorting the same rows again, from any order, gives the same page: nothing is lost or repeated between pages.
  assert.deepEqual(names([...rows].reverse().sort(compareRows)),names(sorted))
  assert.equal(new Set(rows.map(rowKey)).size,rows.length)
})
test('a fact outside the visible catalog is not a row and names nothing; a version that does not belong to its project is a gap',async()=>{
  const hidden=key('H01',{projectId:'id_x',versionId:'id_x1'})
  const dangling=key('D01',{versionId:'id_v9'})
  const facts={requests:[request(K,'run_1'),request(hidden,'run_h'),request(key('Q01',{projectId:'id_q',versionId:'id_w1'}),'run_q')],
    attempts:[finished(K),finished(dangling,{startedAt:D1,endedAt:D1})]}
  const seen=projectFacts(facts,[P,Q])
  // Sorted as every page is: the run that ended last comes first, a task only asked for comes last.
  assert.deepEqual([names(seen.rows),seen.gaps],[['id_p/id_v1/implementation/A02','id_q/id_w1/implementation/Q01'],['version:id_v9']])
  // For a subject that sees P alone, the same facts say nothing of Q, not even that Q exists.
  const mine=projectFacts(facts,[P])
  assert.deepEqual([names(mine.rows),mine.gaps],[['id_p/id_v1/implementation/A02'],['version:id_v9']])
  // A request for a graph is not a task row.
  const graph={requests:[{...request(K,'run_g'),target:{kind:'DAG',projectId:'id_p',versionId:'id_v1',phase:'implementation'}}],attempts:[]}
  assert.deepEqual(projectFacts(graph,[P]).rows,[])
})
test('project, version, phase and status filter the rows; with no filter every row is selected',async()=>{
  const a=key('A01'),b=key('B01',{phase:'testing'}),c=key('C01',{versionId:'id_v2'})
  const facts={requests:[request(a,'run_a'),request(b,'run_b')],attempts:[finished(a,{startedAt:D0,endedAt:D0}),attempt(b,{startedAt:D1}),finished(c,{startedAt:D1,endedAt:D1,exitCode:1})]}
  const {rows}=projectFacts(facts,[P])
  const pick=(query)=>names(selectRows(rows,()=>facts,query,NONE))
  assert.deepEqual(pick({}),['id_p/id_v1/testing/B01','id_p/id_v2/implementation/C01','id_p/id_v1/implementation/A01'])
  assert.deepEqual(pick({versionId:'id_v2'}),['id_p/id_v2/implementation/C01'])
  assert.deepEqual(pick({projectId:'id_q'}),[])
  assert.deepEqual(pick({phase:'testing'}),['id_p/id_v1/testing/B01'])
  assert.deepEqual(pick({status:'RUNNING'}),['id_p/id_v1/testing/B01'])
  assert.deepEqual(pick({status:'FAILED'}),['id_p/id_v2/implementation/C01'])
  assert.deepEqual(pick({status:'SUCCEEDED'}),['id_p/id_v1/implementation/A01'])
  // The rows handed over in any order come back in page order.
  assert.deepEqual(names(selectRows([...rows].reverse(),()=>facts,{},NONE)),pick({}))
})
test('the projection is pure: the same facts give the same rows, and the facts are left as they were',async()=>{
  const facts={requests:[request(K,'run_1')],attempts:[finished(K),attempt(K,{attemptId:'a2',attemptNo:2,startedAt:D1})]}
  const before=structuredClone(facts)
  const first=projectFacts(facts,[P,Q]),second=projectFacts(structuredClone(facts),[Q,P])
  assert.deepEqual(first.rows,second.rows)
  assert.deepEqual(facts,before)
  assert.equal(JSON.stringify(first).includes('outputs'),false,'the rows carry what a list shows, not a run record')
})
