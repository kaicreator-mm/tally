import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {COMPONENTS,createComponents} from '../../../../apps/tally-host/src/components/index.ts'

function setup(){
  const sql=new DatabaseSync(':memory:')
  let revision=0
  const tx={run:(s,p)=>sql.prepare(s).run(...p),get:(s,p)=>sql.prepare(s).get(...p)}
  for(const m of COMPONENTS)m.apply(tx)
  const store={snapshot:()=>({revision,status:'writable'}),select:(s,p)=>sql.prepare(s).all(...p),
    transact:(expected,fn)=>{
      if(revision!==expected)return {kind:'conflict'}
      sql.exec('BEGIN IMMEDIATE')
      try{const value=fn(tx);sql.exec('COMMIT');revision++;return {kind:'applied',value}}
      catch(e){sql.exec('ROLLBACK');throw e}
    }}
  const scope={projectId:'orders',versionId:'2.2'}
  const release=(version,hex)=>({name:'csv',version,digest:hex.repeat(64),source:'catalog',runtimes:['node24'],dependencies:[]})
  const facts={...scope,runtime:'node24',allowedSources:['catalog'],access:'write',claim:'lease-1',revision:2,
    releases:[release('1.0.0','1'),release('1.1.0','2')],consumers:[{key:{...scope,phase:'implementation',taskId:'D2'},components:['csv']}]}
  const service=()=>createComponents(store,(subject,context)=>subject==='s'&&context.projectId===scope.projectId?facts:null)
  const ask={...scope,name:'csv',version:'1.0.0',expectedRevision:0}
  return {ask,scope,service,facts,release,sql}
}
test('list both versions, pure preview and exact CAS, historical read survives service restart',()=>{
  const {service,ask,scope}=setup(),a=service()
  assert.equal(a.listComponents('s',scope,'csv').length,2)
  const p=a.previewPin('s',ask)
  assert.equal(p.affected[0].taskId,'D2')
  assert.equal(a.readLock('s',scope),null)
  const first=a.lockComponent('s',ask,p.digest)
  assert.equal(first.revision,1)
  assert.throws(()=>a.lockComponent('s',ask,p.digest),/REVISION/)
  const update={...ask,version:'1.1.0',expectedRevision:1}
  const diff=a.previewPin('s',update)
  assert.equal(diff.previous,first.digest)
  assert.throws(()=>a.lockComponent('s',update,p.digest),/PREVIEW/)
  const next=a.lockComponent('s',update,diff.digest)
  assert.equal(next.pins[0].digest,'2'.repeat(64))
  assert.deepEqual(service().readLock('s',scope,1),first)
  assert.deepEqual(service().readLock('s',scope),next)
})
test('scope, source, compatibility and live lease rechecked',()=>{
  const {service,ask,facts}=setup(),a=service()
  assert.throws(()=>a.previewPin('s',{...ask,versionId:'other'}),/SCOPE/)
  assert.throws(()=>a.previewPin('other',ask),/SCOPE/)
  const p=a.previewPin('s',ask)
  facts.claim=null
  assert.throws(()=>a.lockComponent('s',ask,p.digest),/CLAIM/)
  facts.claim='lease-2'
  assert.throws(()=>a.lockComponent('s',ask,p.digest),/PREVIEW/)
  facts.runtime='node20'
  assert.throws(()=>a.previewPin('s',ask),/INCOMPATIBLE/)
  facts.runtime='node24'
  facts.allowedSources=[]
  assert.throws(()=>a.previewPin('s',ask),/SOURCE/)
  assert.equal(a.readLock('s',ask),null)
})
test('version reuse cannot conceal digest drift even after a later pin',()=>{
  const {service,ask,facts}=setup(),a=service()
  a.lockComponent('s',ask,a.previewPin('s',ask).digest)
  const b={...ask,version:'1.1.0',expectedRevision:1}
  a.lockComponent('s',b,a.previewPin('s',b).digest)
  facts.releases[0].digest='a'.repeat(64)
  assert.throws(()=>a.previewPin('s',{...ask,expectedRevision:2}),/DRIFT/)
  assert.equal(a.readLock('s',ask).revision,2)
})
test('dependency closure rejects missing, circular and conflicting versions',()=>{
  const {service,ask,facts,release}=setup(),a=service()
  facts.releases[0].dependencies=[{name:'base',version:'1.0.0'}]
  assert.throws(()=>a.previewPin('s',ask),/RESOLUTION/)
  const base={...release('1.0.0','3'),name:'base'}
  facts.releases.push(base)
  assert.equal(a.previewPin('s',ask).pins.length,2)
  base.dependencies=[{name:'csv',version:'1.0.0'}]
  assert.throws(()=>a.previewPin('s',ask),/CYCLE/)
  base.dependencies[0].version='1.1.0'
  assert.throws(()=>a.previewPin('s',ask),/CONFLICT/)
})
test('the impact record is atomic with the pin and readable after restart under the same scope',()=>{
  const {ask,scope,service,facts,sql}=setup(),a=service()
  const first=a.previewPin('s',ask)
  const lock=a.lockComponent('s',ask,first.digest)
  facts.consumers=[]
  const event=service().readImpact('s',scope,1)
  assert.deepEqual(event.affected,first.affected)
  assert.equal(event.lockDigest,lock.digest)
  assert.equal(event.previewDigest,first.digest)
  assert.equal(event.previous,null)
  assert.throws(()=>service().readImpact('other',scope,1),/SCOPE/)
  assert.throws(()=>service().readImpact('s',{...scope,versionId:'bad'},1),/SCOPE/)
  const change={...ask,version:'1.1.0',expectedRevision:1},next=a.previewPin('s',change)
  sql.exec("CREATE TRIGGER reject_impact BEFORE INSERT ON component_impacts BEGIN SELECT RAISE(ABORT,'blocked'); END;")
  assert.throws(()=>a.lockComponent('s',change,next.digest))
  assert.deepEqual(a.readLock('s',scope),lock)
  assert.equal(a.readImpact('s',scope,2),null)
  sql.exec('DROP TRIGGER reject_impact')
  a.lockComponent('s',change,next.digest)
  assert.equal(service().readImpact('s',scope,2).previous,lock.digest)
  sql.exec("UPDATE component_impacts SET record='{}' WHERE revision=1")
  assert.throws(()=>a.readImpact('s',scope,1),/CORRUPT/)
})
