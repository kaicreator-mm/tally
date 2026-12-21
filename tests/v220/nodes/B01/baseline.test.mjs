// The requirement record refuses what could not be told apart later.
import test from 'node:test'
import assert from 'node:assert/strict'
import {EMPTY,EXPORT,READINGS,baseline,failure,load,ok,refused} from './fixtures.mjs'

const decided=(reading,readings={})=>({reading,decidedOn:{facts:{},readings,behaviour:'a'.repeat(64)}})

test('two statements, two readings or two decisions under one name are refused',async()=>{
  const {deriveCriteria}=await load()
  refused(deriveCriteria(failure(),baseline({behaviours:[EXPORT,EXPORT]}),EMPTY),'baseline.behaviours')
  refused(deriveCriteria(failure(),baseline({readings:[READINGS[0],READINGS[0]]}),EMPTY),'baseline.readings')
  refused(deriveCriteria(failure(),baseline({decisions:[decided('export.file/snapshot'),decided('export.file/snapshot')]}),
    EMPTY),'baseline.decisions')
  refused(deriveCriteria(failure(),baseline({facts:[...baseline().facts,{name:'snapshotRows',value:1,citations:[{kind:'ref',
    ref:{kind:'text',refId:'t1',label:'t',digest:'f'.repeat(64),mediaType:'text/plain',origin:'o'}}]}]}),EMPTY),'baseline.facts')
})

test('a reading, a decision and a fact each say what they belong to or come from',async()=>{
  const {deriveCriteria}=await load()
  const stray=baseline({readings:[{...READINGS[0],behaviour:'nobody.stated'}]})
  refused(deriveCriteria(failure(),stray,EMPTY),'baseline.readings[0].behaviour')
  refused(deriveCriteria(failure(),baseline({decisions:[decided('export.file/nowhere')]}),EMPTY),'baseline.decisions[0].reading')
  const unsourced=baseline({facts:[{name:'snapshotRows',value:1248,citations:[]}]})
  refused(deriveCriteria(failure(),unsourced,EMPTY),'baseline.facts[0].citations')
  const unreadable=baseline({readings:[{...READINGS[0],citations:[]}]})
  refused(deriveCriteria(failure(),unreadable,EMPTY),'baseline.readings[0].citations')
})

test('a decision records digests of what it was made on, and an approval names its version and document',async()=>{
  const {deriveCriteria}=await load()
  const words=decided('export.file/snapshot',{'export.file/snapshot':'not a digest'})
  refused(deriveCriteria(failure(),baseline({decisions:[words]}),EMPTY),'baseline.decisions[0].decidedOn.readings.export.file/snapshot')
  const noVersion={...EXPORT,approval:{ref:EXPORT.approval.ref}}
  refused(deriveCriteria(failure(),baseline({behaviours:[noVersion]}),EMPTY),'baseline.behaviours[0].approval')
  const unknown={...EXPORT,approved:true}
  refused(deriveCriteria(failure(),baseline({behaviours:[unknown]}),EMPTY),'baseline.behaviours[0]')
  // An approval is not kept apart from a draft by a word: the draft says so itself.
  const draft=ok(deriveCriteria(failure(),baseline({behaviours:[{...EXPORT,approval:undefined}]}),EMPTY))
  assert.deepEqual(draft.behaviours.map(behaviour=>[behaviour.change,behaviour.standing]),[['added','draft']])
})
