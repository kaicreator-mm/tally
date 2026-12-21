import test from 'node:test'
import assert from 'node:assert/strict'
import {history,completion} from '../../../../apps/tally-web/src/features/v220/conversations/index.ts'
const v={id:'a',subject:'alice',projectId:'p',versionId:'v',taskId:'D2',updated:12,last:3,checkpoint:1,revision:3,targetRevision:1}
test('one conversation is scoped by subject, filters and time',()=>{
 assert.deepEqual(history([v,{...v,subject:'bob'}],'alice',{from:12,taskId:'D2'}),[v])
 for(const f of [{to:11},{projectId:'q'},{versionId:'other'},{taskId:'D3'}])assert.equal(history([v],'alice',f).length,0)
})
test('no empty round, exact boundary and target revision',()=>{
 assert.throws(()=>completion({...v,last:1},'x'))
 assert.deepEqual(completion(v,'x'),{commandId:'x',expectedCheckpoint:1,throughSeq:3,targetRevision:1,expectedRevision:3,formPatch:{}})
})
