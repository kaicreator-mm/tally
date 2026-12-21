import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {previewConstraints,resolveBlueprint,planFactoryTasks} from '../../../../packages/tally-engineering-business/src/blueprint/index.ts'
const hash=v=>createHash('sha256').update(v).digest('hex')
const scope={projectId:'orders',versionId:'v1'}
function sample(){
  const bodies=new Map()
  const entry=(id,kind,depends=[])=>{
    const path=kind+'/'+id+'.md'
    bodies.set(path,Buffer.from('constraint '+id))
    return {id,kind,depends,revision:1,path,digest:hash(bodies.get(path)),sourceRefs:['spec@rev1'],reviewRef:'approval-'+id}
  }
  const m={...scope,id:'export',revision:1,entries:[entry('orders','DKE'),entry('resume','SAP',['orders']),
    entry('ui','DIS',['resume']),entry('rule','ECP',['resume']),entry('unrelated','DKE')]}
  const selection={...scope,taskId:'D1',ids:['ui','rule'],read:path=>bodies.get(path),reviews:[]}
  const approve=()=>{
    selection.reviews=previewConstraints(m,selection).map(x=>({ref:x.reviewRef,digest:x.binding,reviewer:'reviewer',
      status:'approved',supplement:x.id==='rule'?'check revoked access':''}))
  }
  approve()
  return {m,selection,bodies,approve}
}
test('only explicit constraints, with verifiable transitive source identities',()=>{
  const {m,selection,bodies}=sample()
  const active=resolveBlueprint(m,selection)
  assert.deepEqual(active.map(x=>x.id),['ui','rule'])
  assert.deepEqual(active[0].sources.map(x=>x.id),['orders','resume'])
  assert.equal(active[1].supplement,'check revoked access')
  bodies.delete('DKE/unrelated.md')
  assert.deepEqual(resolveBlueprint(m,selection),active)
  assert.throws(()=>resolveBlueprint(m,{...selection,taskId:'another'}),/APPROVAL/)
  assert.throws(()=>resolveBlueprint(m,{...selection,projectId:'elsewhere'}),/SCOPE/)
  assert.throws(()=>resolveBlueprint(m,{...selection,reviews:[]}),/APPROVAL/)
})
test('updated content requires fresh review, an unrelated constraint remains valid',()=>{
  const {m,selection,bodies,approve}=sample()
  const before=resolveBlueprint(m,selection)
  bodies.set('DIS/ui.md',Buffer.from('new text'))
  assert.throws(()=>resolveBlueprint(m,selection),/DIGEST/)
  m.entries[2].digest=hash(bodies.get('DIS/ui.md'))
  m.entries[2].revision++
  m.revision++
  assert.throws(()=>resolveBlueprint(m,selection),/APPROVAL/)
  approve()
  const after=resolveBlueprint(m,selection)
  assert.notEqual(before[0].binding,after[0].binding)
  assert.equal(before[1].binding,after[1].binding)
  bodies.delete('DKE/orders.md')
  assert.throws(()=>resolveBlueprint(m,selection),/MISSING_FILE/)
})
test('invalid source chains, paths, cyclic references and ambiguous reviews are denied',()=>{
  for(const [key,val] of [['depends',['missing']],['path','../outside'],['depends',['orders']],['depends',['ui']]]){
    const {m,selection}=sample()
    m.entries[2][key]=val
    assert.throws(()=>resolveBlueprint(m,selection))
  }
  const {m,selection}=sample()
  selection.reviews.push(selection.reviews[0])
  assert.throws(()=>resolveBlueprint(m,selection),/APPROVAL/)
})
test('build per module, no automatic edges from knowledge, no implicit activation',()=>{
  const {m,selection,approve}=sample()
  const pieces=['domain-forge','domain-forge','domain-ux','domain-simulator'].map((tool,i)=>{
    selection.taskId='D'+(i+1)
    approve()
    return {tool,selection:{...selection},path:'src/part'+i,mode:i===2?'agent_with_mcp':'agent',
      consumes:i===3?['fragment0']:[],produces:['fragment'+i]}
  })
  const project={...scope,domainApp:true,allowedRoots:['src'],tools:['domain-forge','domain-ux','domain-simulator']}
  assert.deepEqual(planFactoryTasks({...project,domainApp:false},m,pieces),[])
  const tasks=planFactoryTasks(project,m,pieces)
  assert.deepEqual(tasks.map(t=>t.dependsOn),[[],[],[],['D1']])
  assert.equal(tasks[2].mode,'agent_with_mcp')
  assert.ok(tasks.every(t=>t.constraints.length===2))
  assert.throws(()=>planFactoryTasks(project,m,[{...pieces[0],path:'src-other/evil'}]),/SCOPE/)
  assert.throws(()=>planFactoryTasks(project,m,[{...pieces[0],consumes:['orders']}]),/ARTIFACT/)
  assert.throws(()=>planFactoryTasks(project,m,[pieces[0],{...pieces[1],path:'src/part0/x'}]),/CONFLICT/)
})
