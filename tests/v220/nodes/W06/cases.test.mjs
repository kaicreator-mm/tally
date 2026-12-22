import test from 'node:test'
import assert from 'node:assert/strict'
import {history,completion,sessionTitle,syncDraftContext} from '../../../../apps/tally-web/src/features/v220/conversations/index.ts'
const v={id:'a',subject:'alice',projectId:'p',versionId:'v',taskId:'D2',updated:12,last:3,checkpoint:1,revision:3,targetRevision:1}
test('one conversation is scoped by subject, filters and time',()=>{
 assert.deepEqual(history([v,{...v,subject:'bob'}],'alice',{from:12,taskId:'D2'}),[v])
 for(const f of [{to:11},{projectId:'q'},{versionId:'other'},{taskId:'D3'}])assert.equal(history([v],'alice',f).length,0)
})
test('no empty round, exact boundary and target revision',()=>{
 assert.throws(()=>completion({...v,last:1},'x'))
 assert.deepEqual(completion(v,'x'),{commandId:'x',expectedCheckpoint:1,throughSeq:3,targetRevision:1,expectedRevision:3,formPatch:{}})
})
test('session titles and text search use real names, with identifiers as fallback',()=>{
 const named={...v,phase:'testing',projectName:'Orders',canonicalVersion:'2.2.0',taskName:'Build orders'}
 assert.equal(sessionTitle(named),'Orders / 2.2.0 / testing / D2 · Build orders')
 assert.equal(sessionTitle({...v,projectId:'p',projectName:''}),'p / v / DAG / D2')
 assert.deepEqual(history([named,{...named,id:'b',taskId:'Q3',taskName:'Audit'}],'alice',{taskId:'build orders'}).map(x=>x.id),['a'])
 assert.equal(history([named],'alice',{taskId:'orders'}).length,1)
 assert.equal(history([named],'alice',{taskId:'2.2.0'}).length,1)
 assert.equal(history([named],'bob',{taskId:'orders'}).length,0)
})
test('context change sync keeps matching draft values, prunes removed fields and leaves text alone',()=>{
 const draft={text:'unsent',form:{goal:'mine',gone:'x'},context:{targetRevision:1,fields:['goal','gone']}}
 const synced=syncDraftContext(draft,{targetRevision:2,fields:[{name:'goal'},{name:'format'}]})
 assert.equal(synced.updated,true)
 assert.deepEqual(synced.pruned,['gone'])
 assert.deepEqual(synced.draft.form,{goal:'mine'})
 assert.equal(synced.draft.text,'unsent')
 assert.deepEqual(synced.draft.context,{targetRevision:2,fields:['goal','format']})
 assert.equal(syncDraftContext(synced.draft,{targetRevision:2,fields:[{name:'goal'},{name:'format'}]}).updated,false)
})
