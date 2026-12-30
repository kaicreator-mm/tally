import test from 'node:test'
import assert from 'node:assert/strict'
import {loadTasks,initial,completedAtFor} from './index.ts'
import {createContinuityClient} from '../continuity/client.ts'

const key={projectId:'p',versionId:'v',phase:'implementation',taskId:'D1'}
const row={key,projectName:'P',canonicalVersion:'1.0.0',status:'CANCELLED',startedAt:'2026-12-30T00:00:00.000Z',completedAt:null,updatedAt:'2026-12-30T00:01:00.000Z',attempts:1} as const
const meta={revision:1,observedAt:'2026-12-30T00:02:00.000Z',completeness:{status:'complete' as const},allowedActions:[]}

test('workbench and continuity accept a cancelled task without inventing completion',async()=>{
 const page=await loadTasks(async()=>({ok:true,value:{data:[row],scope:{kind:'VISIBLE_SET' as const},...meta}}),initial(),
  [{projectId:'p',name:'P',versions:[{versionId:'v',canonicalVersion:'1.0.0'}]}])
 assert.equal(page.data[0].status,'CANCELLED')
 assert.equal(completedAtFor(page.data[0]),null)
 const client=createContinuityClient({http:{read:async()=>({ok:true,value:{data:[row],scope:{kind:'PROJECT' as const,projectId:'p',versionId:'v'},...meta}}),
  write:async()=>{throw Error('unexpected write')}}})
 const tasks=await client.readTasks({projectId:'p',versionId:'v'})
 assert.deepEqual(tasks,[{key,status:'CANCELLED',startedAt:row.startedAt,completedAt:null,attempts:1}])
})
