// The intent as it may be stated: where it comes from is read first, and it carries no answer.
import test from 'node:test'
import assert from 'node:assert/strict'
import {EMPTY,EXPORT,LABEL,baseline,failure,load,ok,ref,refused} from './fixtures.mjs'

test('the kind of intent is read from where it comes from: a goal, a failure or a maintenance',async()=>{
  const {deriveCriteria}=await load()
  const goal={source:'goal',goal:'订单导出支持中断后恢复',target:{projectId:'orders',versionId:'V2'},
    about:['export.file'],excludes:[]}
  assert.equal(ok(deriveCriteria(goal,baseline(),EMPTY)).kind,'goal')
  const failed=ok(deriveCriteria(failure(),baseline(),EMPTY))
  assert.deepEqual([failed.kind,failed.origin],['failure',{kind:'failure',observed:failure().failure.observed}])
  const kept={source:'maintenance',goal:'修正导出按钮的文案',target:{projectId:'orders',versionId:'V1'},
    about:['export.label'],excludes:[],maintenance:{versionId:'V1',feedback:'按钮显示的是英文'}}
  const maintained=ok(deriveCriteria(kept,baseline({behaviours:[EXPORT,LABEL]}),EMPTY))
  assert.deepEqual([maintained.kind,maintained.origin],
    ['maintenance',{kind:'maintenance',versionId:'V1',feedback:'按钮显示的是英文'}])
  assert.equal(ok(deriveCriteria(goal,baseline(),EMPTY)).origin,null)
})

test('maintenance points at the version it maintains: another target, or none, is refused',async()=>{
  const {deriveCriteria}=await load()
  const kept={source:'maintenance',goal:'修正文案',target:{projectId:'orders',versionId:'V2'},about:['export.file'],
    excludes:[],maintenance:{versionId:'V1',feedback:'按钮显示的是英文'}}
  refused(deriveCriteria(kept,baseline(),EMPTY),'intent.target.versionId')
  refused(deriveCriteria({...kept,target:{projectId:'orders',versionId:null}},baseline(),EMPTY),'intent.target.versionId')
})

test('an intent carries no answer, no expectation and no approval: there is no field for them',async()=>{
  const {deriveCriteria}=await load()
  for(const field of ['decision','approval','expected','answers','readings'])
    refused(deriveCriteria({...failure(),[field]:{reading:'export.file/snapshot'}},baseline(),EMPTY),'intent')
  // A failure without what was observed, a target without its version, or a goal about nothing.
  const {failure:observed,...rest}=failure()
  refused(deriveCriteria({...rest,failure:{}},baseline(),EMPTY),'intent.failure')
  refused(deriveCriteria({...failure(),about:[]},baseline(),EMPTY),'intent.about')
  refused(deriveCriteria({...failure(),about:['export.file','export.file']},baseline(),EMPTY),'intent.about')
  refused(deriveCriteria({...failure(),target:{projectId:'orders'}},baseline(),EMPTY),'intent.target')
})

test('a stated verdict is refused wherever it sits',async()=>{
  const {deriveCriteria}=await load()
  refused(deriveCriteria({...failure(),failure:{observed:'导出中断',passed:true}},baseline(),EMPTY),'intent.failure.passed')
  const marked={...ref('export-job-7','job'),verifier:'me'}
  const held=baseline({facts:[{name:'snapshotRows',value:1248,citations:[{kind:'ref',ref:marked}]}]})
  refused(deriveCriteria(failure(),held,EMPTY),'baseline.facts.citations.ref.verifier')
})
