import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createNew,openKnown} from '../../../../apps/tally-host/src/storage/index.ts'
import {registerMigrations} from '../../../../apps/tally-host/src/routes/index.ts'
import {CUTOVER,initialize,readState,drain,isolate,switchGeneration,revertGeneration,confirm,writer,history,intents} from '../../../../apps/tally-host/src/cutover/index.ts'
const old='a'.repeat(64),current='b'.repeat(64)
function setup(t){
 const directory=mkdtempSync(join(tmpdir(),'tally-cutover-'))
 const opts={directory,namespace:'switch',migrations:[...registerMigrations(),...CUTOVER]}
 let db=createNew(opts).store
 t.after(()=>{db.close();rmSync(directory,{recursive:true,force:true})})
 const first=initialize(db,old)
 return {db,first,restart:()=>{db.close();db=openKnown(opts).store;return db}}
}
function facts(s,patch={}){
 return {source:s.build,generation:s.generation,independent:true,unresolved:[],writers:[],oldPermissions:[],authority:'control',
  intents:intents.map(([name,effect])=>({name,effect,receipt:'readback-'+name})),...patch}
}
const next=(s,build)=>({source:s.build,generation:s.generation,build,installed:build,artifact:build,verified:true,
 rollback:s.build,restoreVerified:true,u1:true,operation:'switch-'+s.generation})
const observed=(s)=>({generation:s.generation,build:s.build,observed:s.build,operation:s.operation,writers:[s.generation],
 read:true,write:true,restored:true})
const probe=port=>port.transact(port.snapshot().revision,tx=>tx.get('SELECT 1 AS ping',[]))
test('all seventeen old effects are covered, missing, pending and duplicate facts fence writes',t=>{
 assert.equal(intents.length,17)
 assert.equal(new Set(intents.map(x=>x[1])).size,17)
 const {db,first}=setup(t),port=writer(db,first)
 assert.equal(probe(port).kind,'applied')
 const rows=facts(first).intents
 for(const patch of [{unresolved:['unknown']},{writers:[1]},{oldPermissions:['push']},{intents:rows.slice(1)},
  {intents:[...rows.slice(1),rows[1]]},{independent:false},{source:current},{intents:rows.map(x=>({...x,receipt:'same'}))}]){
  const s=drain(db,readState(db),facts(first,patch))
  assert.equal(s.mode,'ISOLATED')
  assert.equal(probe(port).kind,'refused')
  assert.throws(()=>switchGeneration(db,s,next(s,current)))
 }
})
test('durable interruption before and after takeover, old writer revoked even after rollback',t=>{
 const f=setup(t),drained=drain(f.db,f.first,facts(f.first))
 let db=f.restart()
 assert.deepEqual(readState(db),drained)
 const prior=writer(db,f.first)
 const staged=switchGeneration(db,drained,next(drained,current))
 assert.equal(staged.mode,'VERIFYING')
 assert.equal(probe(prior).kind,'refused')
 assert.throws(()=>switchGeneration(db,drained,next(drained,current)))
 db=f.restart()
 const s=readState(db)
 assert.deepEqual(s,staged)
 assert.equal(probe(writer(db,s)).kind,'refused')
 const live=confirm(db,s,observed(s)),second=writer(db,live)
 assert.equal(probe(second).kind,'applied')
 assert.equal(probe(writer(db,f.first)).kind,'refused')
 const stop=drain(db,live,facts(live))
 assert.throws(()=>revertGeneration(db,stop,next(stop,'c'.repeat(64))))
 const back=revertGeneration(db,stop,next(stop,old))
 const restored=confirm(db,back,observed(back))
 assert.deepEqual([restored.generation,restored.build],[3,old])
 assert.equal(probe(writer(db,restored)).kind,'applied')
 assert.equal(probe(writer(db,f.first)).kind,'refused')
 assert.equal(probe(second).kind,'refused')
 assert.deepEqual(history(db).map(s=>s.mode),['ACTIVE','DRAINED','VERIFYING','ACTIVE','DRAINED','VERIFYING','ACTIVE'])
})
test('bad installation or ambiguous readback never activates a writer',t=>{
 const {db,first}=setup(t),a=isolate(db,first,'response lost')
 assert.throws(()=>drain(db,first,facts(first)))
 const b=drain(db,a,facts(a))
 for(const patch of [{u1:false},{rollback:current},{artifact:old},{verified:false},{installed:old},{restoreVerified:false}]){
  assert.throws(()=>switchGeneration(db,b,{...next(b,current),...patch}))
 }
 const c=switchGeneration(db,b,next(b,current))
 const d=confirm(db,c,{...observed(c),writers:[1,2]})
 assert.equal(d.mode,'ISOLATED')
 assert.equal(probe(writer(db,c)).kind,'refused')
 assert.throws(()=>confirm(db,c,observed(c)))
})
test('a pending local external operation wins over reported clearance, even after restart',t=>{
 const source=setup(t)
 const saved=source.db.transact(source.db.snapshot().revision,tx=>tx.run('INSERT INTO candidate_actions VALUES(?,NULL)',['reserved']))
 assert.equal(saved.kind,'applied')
 const db=source.restart()
 const s=drain(db,source.first,facts(source.first))
 assert.deepEqual([s.mode,s.reason],['ISOLATED','LOCAL_UNRESOLVED'])
 assert.equal(probe(writer(db,source.first)).kind,'refused')
 assert.equal(db.select('SELECT receipt FROM candidate_actions',[],1)[0].receipt,null)
})
