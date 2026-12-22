import test from 'node:test'
import assert from 'node:assert/strict'
import {createTaskIndex} from '../../../../apps/tally-host/src/task-index/service.ts'
import {loadTasks,initial,change,taskHref,requestPath} from '../../../../apps/tally-web/src/features/v220/workbench/index.ts'
const versions=['one','two'].map(versionId=>({versionId,canonicalVersion:versionId==='one'?'2.2.0':'2.3.0'}))
const catalog=['P','Q'].map(projectId=>({projectId,name:projectId,versions}))
const key=(projectId='P',versionId='one')=>({projectId,versionId,phase:'implementation',taskId:'D2'})
const keys=[key(),key('Q'),key('P','two'),key('private')]
const tasks=keys.map((k,i)=>({target:{kind:'TASK',key:k},requestId:'r'+i}))
const time='2026-12-21T02:30:00.000Z'
const run=(no,startedAt)=>({...tasks[0],attemptId:'run'+no,attemptNo:no,startedAt,endedAt:startedAt,exitCode:0})
const host=createTaskIndex({projects:{sources:async()=>['local'],listBySource:async()=>catalog,access:async()=>'read',versions:async()=>versions},
  store:{snapshot:()=>({revision:5})},clock:{now:()=>time},log:{write(){}},
  runs:{requests:async()=>({items:tasks,gap:null}),attempts:async()=>({items:[run(1,'2026-12-19T17:30:00.000Z'),run(2,time)],gap:null})}
},{timeZone:'Asia/Yangon',pageSize:2})
const read=async path=>({ok:true,value:await host.scanTasks('reader',Object.fromEntries(new URL(path,'http://localhost').searchParams))})
test('real H07 pagination by full key, display names and time at local midnight',async()=>{
  const first=await loadTasks(read,initial(),catalog)
  assert.equal(first.data.length,2)
  assert.ok(first.nextCursor)
  const last=await loadTasks(read,{...initial(),cursor:first.nextCursor},catalog)
  const all=[...first.data,...last.data]
  assert.equal(new Set(all.map(row=>taskHref(row.key))).size,3)
  assert.equal(all.some(row=>row.key.projectId==='private'),false)
  for(const row of all)assert.deepEqual((await host.readTask('reader',row.key)).key,row.key)
  const date={...initial(),projectId:'P',versionId:'one',status:'SUCCEEDED',phase:'implementation',from:'2026-12-20',until:'2026-12-20'}
  const hits=await loadTasks(read,date,catalog)
  assert.equal(hits.data.length,1)
  assert.equal(hits.data[0].startedAt,time)
  assert.equal(hits.data[0].attempts,2)
  assert.ok(requestPath(date).includes('until=2026-12-20'))
})
test('changing project drops version, cursor and focus even for equal version ids',()=>{
  const previous={...initial(),projectId:'P',versionId:'one',cursor:'old',focus:'D2',scroll:690,back:['']}
  assert.deepEqual(change(previous,'projectId','Q'),{...initial(),projectId:'Q'})
  assert.notEqual(taskHref(key()),taskHref(key('Q')))
  assert.notEqual(taskHref(key()),taskHref(key('P','two')))
  assert.throws(()=>taskHref({...key(),taskId:''}))
})
test('reject malformed or wrong-scope pages, preserve partial and offline',async()=>{
  const first=await read('/tasks')
  const get=(changes)=>async()=>({ok:true,value:{...first.value,...changes}})
  const part=await loadTasks(get({completeness:{status:'partial',gaps:['runs']}}),initial(),catalog)
  assert.equal(part.completeness.status,'partial')
  await assert.rejects(()=>loadTasks(get({}),{...initial(),projectId:'Q'},catalog))
  await assert.rejects(()=>loadTasks(get({}),initial(),[]))
  await assert.rejects(()=>loadTasks(get({data:[{key:key()}]}),initial(),catalog))
  await assert.rejects(()=>loadTasks(async()=>({ok:false,failure:{kind:'offline'}}),initial(),catalog),/OFFLINE/)
})
test('task rows accept optional real name and waitingReason, and reject mistyped metadata',async()=>{
  const row={key:key(),projectName:'P',canonicalVersion:'2.2.0',status:'REQUESTED',startedAt:null,completedAt:null,
    updatedAt:null,attempts:0,name:'Build orders',waitingReason:'REVIEW'}
  const page=(data)=>({ok:true,value:{data,scope:{kind:'VISIBLE_SET'},revision:1,observedAt:time,
    completeness:{status:'complete'},allowedActions:[]}})
  const loaded=await loadTasks(async()=>page([row]),initial(),catalog)
  assert.deepEqual([loaded.data[0].name,loaded.data[0].waitingReason],['Build orders','REVIEW'])
  for(const bad of [{name:5},{waitingReason:null},{name:{}},{waitingReason:['REVIEW']}])
    await assert.rejects(()=>loadTasks(async()=>page([{...row,...bad}]),initial(),catalog),/BAD_ROW/,JSON.stringify(bad))
})
