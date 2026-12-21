import test from 'node:test'
import assert from 'node:assert/strict'
import {parseTaskKey,parseTarget,targetKey,parseRef,parseComplete,checkWindow,parsePatch} from '../../../../packages/tally-contracts/src/teams/index.ts'
const key={projectId:'P',versionId:'v1',phase:'testing',taskId:'D2'}
test('project, version, phase and kind separate conversations',()=>{
  const keys=new Set()
  for(const projectId of ['P','Q'])for(const phase of ['requirements','architecture','implementation','testing','operations']){
    const context={projectId,versionId:'v1',phase}
    for(const target of [{kind:'TASK',key:{...context,taskId:'D2'}},{kind:'DAG',...context}]){
      const copy=parseTarget(JSON.parse(JSON.stringify(target))).value
      assert.deepEqual(copy,target)
      keys.add(targetKey(copy))
    }
  }
  assert.equal(keys.size,20)
  for(const delta of [{versionId:''},{phase:'ops'},{passed:true}])assert.equal(parseTaskKey({...key,...delta}).ok,false)
})
test('incremental completion consumes (3,5] and keeps late messages for next time',()=>{
  const input={commandId:'c',expectedRevision:7,expectedCheckpoint:3,throughSeq:5,formPatch:{},targetRevision:3}
  assert.equal(parseComplete(input).ok,true)
  assert.equal(checkWindow(3,5,3,6).ok,true)
  for(const [a,b] of [[2,5],[3,3],[3,7],[4,5]])assert.equal(checkWindow(a,b,3,6).ok,false)
  for(const delta of [{throughSeq:3},{formPatch:{passed:true}},{authorized:true}])assert.equal(parseComplete({...input,...delta}).ok,false)
})
test('references carry handles, never local paths or tokens',()=>{
  const ref={kind:'file',refId:'r1',label:'报告',digest:'a'.repeat(64),mediaType:'text/plain',origin:'attempt-2'}
  for(const kind of ['text','file','link','report','diagram','source','package'])
    assert.deepEqual(parseRef({...ref,kind}).value,{...ref,kind})
  for(const diff of [{refId:'../x'},{origin:'https://user@host'},{path:'x'},{label:'Bearer sample'}])
    assert.equal(parseRef({...ref,...diff}).ok,false)
})
test('reject self edges, duplicates, cross phase updates and full replacements',()=>{
  const before={...key,taskId:'D1'}
  const patch={op:'setDependencies',key,dependsOn:[before]}
  assert.deepEqual(parsePatch(patch).value,patch)
  for(const dependsOn of [[key],[before,before],[{...before,phase:'operations'}],[{...before,projectId:'Q'}]])
    assert.equal(parsePatch({...patch,dependsOn}).ok,false)
  assert.equal(parsePatch({op:'replace',key}).ok,false)
})
