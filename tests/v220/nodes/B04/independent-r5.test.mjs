import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ready,asking,KEEP,LOCAL} from '../B02/fixtures.mjs'
import {passing,required,load,failed} from '../B03/fixtures.mjs'
import {composeWorkflow,checkInput,renderInput,WorkflowStop} from '../../../../packages/tally-engineering-business/src/workflows/index.ts'
const criteria=await ready(),awaiting=await asking()
const source=criteria.criteria[0].proofs[0].ref
const piece=(id,produces,consumes=[])=>({id,goal:'修正导出 '+id,produces,consumes,inputs:[],
  executor:{mode:'agent',adapterId:'codex',profileRevision:2,capabilities:['edit'],writeSet:['src/'+id+'.ts']}})
const plan=(change={},intent={},c=criteria)=>composeWorkflow({
  revision:2,baseline:'1'.repeat(40),builder:'alice',reviewer:'bob',required:['snapshot','no-extra-files'],
  facts:{options:[KEEP,{...LOCAL,readOnlyTriggersWrite:true}]},factRefs:[source],
  readiness:{ready:true,verdict:{kind:'ready',readOnly:false}},steps:[piece('fix',['patch'])],...change},
  {kind:'fix',phase:'implementation',...intent},c)
const stops=(code,cb)=>assert.throws(cb,e=>e instanceof WorkflowStop&&e.code===code)
test('a reordered list of identical criteria provides no new fact for a retry',()=>{
  const lastAttempt=plan()[0].packet
  const c=structuredClone(criteria)
  c.criteria.reverse()
  stops('NO_PROGRESS',()=>plan({lastAttempt},{},c))
})
