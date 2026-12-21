import {test} from 'node:test'
import assert from 'node:assert/strict'
import {applyPatch,impact,reviewInputs,graphDigest,validateFlow} from '../../../../packages/tally-engineering-business/src/impact/index.ts'
const context={projectId:'Atlas',versionId:'2.2',phase:'implementation'}
const k=taskId=>({...context,taskId})
const n=(id,...parents)=>({key:k(id),goal:id,rev:1,dependsOn:parents.map(k),inputs:[],criteria:['snapshot'],expected:['artifact-'+id],
  executor:{mode:'agent',adapterId:'codex',profileRevision:1,capabilities:['edit'],writeSet:['src/'+id]}})
const graph={...context,revision:4,policyRevision:3,upstreamDigests:['a'.repeat(64)],nodes:[
  n('D2'),n('D3'),n('D4'),n('D5','D2'),n('IT','D5','D3','D4')]}
const rules={expectedRevision:4,baseDigest:graphDigest(graph),exit:'IT',unresolvedEffects:[],later:['testing','operations']}
const change=(patch,opts={})=>applyPatch(graph,patch,{...rules,...opts})
const edit={op:'reviseGoal',key:k('D2'),goal:'恢复前重新核对授权'}
const invalid=(pattern,patch,extra={})=>assert.throws(()=>change(patch,extra),pattern)
test('J04 only the changed branch loses its evidence, old graph remains byte-stable',()=>{
  const old=JSON.stringify(graph)
  const result=change(edit)
  assert.deepEqual(result.rerun,['D2','D5','IT'])
  assert.deepEqual(result.retained,['D3','D4'])
  assert.equal(result.next.revision,5)
  assert.equal(result.next.nodes[0].rev,2)
  assert.equal(result.review.length,2)
  assert.ok(result.review.every(x=>x.status==='NEEDS_REVIEW'&&!x.approval&&!x.dispatch))
  assert.equal(JSON.stringify(graph),old)
})
test('delete a middle step inherits direct parents, reruns successor, preserves branch',()=>{
  const r=change({op:'remove',key:k('D5')})
  assert.deepEqual(r.removed,['D5'])
  assert.deepEqual(r.rerun,['IT'])
  assert.deepEqual(r.next.nodes.at(-1).dependsOn.map(x=>x.taskId).sort(),['D2','D3','D4'])
  assert.deepEqual(r.retained,['D2','D3','D4'])
})
test('reject invalid patches atomically',()=>{
  invalid(/CYCLE|INVALID_GRAPH/,{op:'setDependencies',key:k('D2'),dependsOn:[k('IT')]})
  invalid(/EXIT/,{op:'remove',key:k('IT')})
  invalid(/STALE/,edit,{expectedRevision:3})
  invalid(/STALE/,edit,{baseDigest:'0'.repeat(64)})
  invalid(/UNRESOLVED/,edit,{unresolvedEffects:['queued']})
  invalid(/SCOPE/,{...edit,key:{...k('D2'),versionId:'2.1'}})
  invalid(/UNKNOWN/,{...edit,key:k('x')})
  invalid(/ORPHAN/,{op:'setDependencies',key:k('IT'),dependsOn:[k('D5')]})
  invalid(/CONFLICT/,[edit],{active:['D5']})
  assert.equal(graph.revision,4)
})
test('add and attach atomically, split without increasing write grants',()=>{
  const r=change([{op:'addTask',key:k('D8'),goal:'inspect',dependsOn:[k('D5')]},
    {op:'setDependencies',key:k('IT'),dependsOn:[k('D8'),k('D3'),k('D4')]}],{specs:[n('D8','D5')]})
  assert.deepEqual(r.added,['D8'])
  const split={op:'splitTask',key:k('D2'),children:[{taskId:'sub',goal:'save'}]}
  invalid(/WRITE_SCOPE/,split,{specs:[n('sub')]})
  const child=n('sub')
  child.executor.writeSet=['src/D2/io']
  const splitResult=change(split,{specs:[child]})
  assert.deepEqual(splitResult.next.nodes.find(x=>x.key.taskId==='D2').dependsOn,[k('sub')])
  assert.deepEqual(splitResult.children,[{parent:'D2',child:'sub'}])
  invalid(/CHILD/, [split,{op:'setDependencies',key:k('D2'),dependsOn:[]}],{specs:[child]})
})
test('presentation changes keep evidence, input changes invalidate it',()=>{
  const reorder=change({op:'reorder',key:k('D4'),before:k('D3')})
  assert.deepEqual(reorder.rerun,[])
  assert.deepEqual(reorder.review,[])
  invalid(/ORDER/,{op:'reorder',key:k('IT'),before:k('D2')})
  const ref={kind:'source',refId:'part',label:'lib',digest:'e'.repeat(64),mediaType:'text/plain',origin:'registry'}
  const r=change({op:'reviewInputs',key:k('D2'),inputs:[ref],reason:'version change'})
  assert.deepEqual(r.rerun,['D2','D5','IT'])
  const alias=structuredClone(r.next)
  alias.nodes[0].inputs[0].label='改名'
  assert.deepEqual(impact(r.next,alias).rerun,[])
  assert.equal(impact(graph,{...graph,policyRevision:10}).rerun.length,5)
})
test('path overlaps only allowed on ordered tasks',()=>{
  const copy=structuredClone(graph)
  copy.nodes[1].executor.writeSet=['SRC/D2/nested']
  assert.throws(()=>validateFlow(copy,rules),/WRITE_CONFLICT/)
  copy.nodes[1].dependsOn=[k('D2')]
  assert.doesNotThrow(()=>validateFlow(copy,rules))
})
test('review exact upstream revisions one phase at a time, never reinstate approval',()=>{
  const r=change(edit)
  const next=r.review[0]
  const evidence={...next,reason:'checked changed scope',reviewer:'external',digest:r.digest}
  assert.throws(()=>reviewInputs(r.review,{...evidence,digest:rules.baseDigest}),/STALE/)
  assert.throws(()=>reviewInputs(r.review,{...evidence,phase:'operations'}),/ORDER/)
  const ok=reviewInputs(r.review,evidence)
  assert.equal(ok[0].status,'REVIEWED')
  assert.equal(ok[0].approval,null)
  assert.equal(ok[0].dispatch,false)
  assert.equal(ok[1].status,'NEEDS_REVIEW')
  assert.throws(()=>reviewInputs(ok,evidence),/ORDER/)
})
test('all preparation precedes cutover, only health follows',()=>{
  const ops=structuredClone(graph)
  ops.phase='operations'
  for(const node of ops.nodes){
    node.key.phase='operations'
    for(const parent of node.dependsOn)parent.phase='operations'
  }
  const guard={exit:'IT',cutover:'D5',health:['IT']}
  assert.throws(()=>validateFlow(ops,guard),/CUTOVER_ORDER/)
  ops.nodes[3].dependsOn=ops.nodes.slice(0,3).map(n=>n.key)
  assert.doesNotThrow(()=>validateFlow(ops,guard))
  assert.throws(()=>validateFlow(ops,{exit:'IT'}),/CUTOVER/)
  assert.doesNotThrow(()=>validateFlow(ops,{exit:'IT',scriptsOnly:true}))
  assert.throws(()=>validateFlow(ops,{...guard,scriptsOnly:true}),/BAD_CUTOVER/)
})
test('input review cannot carry approval over a scope change',()=>{
  const r=change(edit)
  assert.throws(()=>reviewInputs(r.review,{...r.review[0],versionId:'other',reason:'ok',reviewer:'x'}),/STALE/)
})
