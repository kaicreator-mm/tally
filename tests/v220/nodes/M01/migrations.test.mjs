import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createNew,openKnown,migration} from '../../../../apps/tally-host/src/storage/index.ts'
import {withCutover} from '../../../../apps/tally-host/src/routes/index.ts'
import {CUTOVER} from '../../../../apps/tally-host/src/cutover/index.ts'

const table=name=>migration(name,tx=>tx.run('CREATE TABLE IF NOT EXISTS '+name.replaceAll('/','_')+'(value TEXT)',[]))
const options=(directory,migrations)=>({directory,namespace:'tally',migrations})

test('project-name uniqueness backfills after cutover and survives another cold reopen',t=>{
 const directory=mkdtempSync(join(tmpdir(),'tally-project-name-upgrade-'))
 t.after(()=>rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50}))
 const location=join(directory,'installed'),migrations=withCutover(CUTOVER)
 assert.ok(migrations.findIndex(item=>item.id==='host-core/2')>migrations.findIndex(item=>item.id==='cutover/1'))
 const previous=migrations.slice(0,migrations.findIndex(item=>item.id==='host-core/2'))
 const created=createNew(options(location,previous))
 assert.equal(created.kind,'opened')
 const inserted=created.store.transact(created.store.snapshot().revision,tx=>{
  tx.run('INSERT INTO projects(project_id,source_id,record) VALUES(?,?,?)',['legacy','local',JSON.stringify({name:' Ｌegacy '})])
 })
 assert.equal(inserted.kind,'applied')
 created.store.close()
 const upgraded=openKnown(options(location,migrations))
 assert.equal(upgraded.kind,'opened',JSON.stringify(upgraded))
 const names=upgraded.store.select('SELECT name_key,project_id FROM project_names',[],1)
  .map(row=>({name_key:row.name_key,project_id:row.project_id}))
 upgraded.store.close()
 const reopened=openKnown(options(location,migrations))
 assert.equal(reopened.kind,'opened',JSON.stringify(reopened))
 reopened.store.close()
 assert.deepEqual(names,[{name_key:'legacy',project_id:'legacy'}])
})

test('legacy normalized-name collisions isolate the upgrade without changing project rows',t=>{
 const directory=mkdtempSync(join(tmpdir(),'tally-project-name-collision-'))
 t.after(()=>rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50}))
 const location=join(directory,'installed'),migrations=withCutover(CUTOVER),previous=migrations.filter(item=>item.id!=='host-core/2')
 const created=createNew(options(location,previous))
 assert.equal(created.kind,'opened')
 const inserted=created.store.transact(created.store.snapshot().revision,tx=>{
  for(const [id,name] of [['one','P'],['two','Ｐ']])
   tx.run('INSERT INTO projects(project_id,source_id,record) VALUES(?,?,?)',[id,'local',JSON.stringify({name})])
 })
 assert.equal(inserted.kind,'applied')
 created.store.close()
 for(let attempt=0;attempt<2;attempt++){
  const refused=openKnown(options(location,migrations))
  assert.equal(refused.kind,'isolated')
  assert.equal(refused.reason,'PROJECT_NAME_CONFLICT')
  assert.equal(refused.snapshot.revision,1)
 }
 const original=openKnown(options(location,previous))
 assert.equal(original.kind,'opened',JSON.stringify(original))
 assert.equal(original.store.select('SELECT count(*) AS n FROM projects',[],1)[0].n,2)
 assert.equal(original.store.select("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='project_names'",[],1)[0].n,0)
 original.store.close()
})

test('ordered additive migrations open while unknown or reordered histories stay isolated',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tally-migration-sequence-'))
 t.after(()=>rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50}))
 const a=table('a/1'),b=table('b/1'),x=table('x/1'),z=table('z/1')
 const created=createNew(options(join(directory,'base'),[a,b]))
 assert.equal(created.kind,'opened')
 created.store.close()
 const upgraded=openKnown(options(join(directory,'base'),[a,x,b]))
 assert.equal(upgraded.kind,'opened',JSON.stringify(upgraded))
 assert.ok(upgraded.store.snapshot().schema.includes('x/1'))
 upgraded.store.close()
 const unknown=createNew(options(join(directory,'unknown'),[a,z,b]))
 assert.equal(unknown.kind,'opened')
 unknown.store.close()
 const refused=openKnown(options(join(directory,'unknown'),[a,b]))
 assert.equal(refused.kind,'isolated')
 assert.equal(refused.reason,'UNREGISTERED_MIGRATION')
 const reordered=openKnown(options(join(directory,'base'),[b,x,a]))
 assert.equal(reordered.kind,'isolated')
 assert.equal(reordered.reason,'UNREGISTERED_MIGRATION')
})

import {reserveVerifierRun,RUN_LOOKUP} from '../../../../apps/tally-host/src/dispatch/verifier-runs.ts'
test('R1 and R2 runs are indexed during upgrade, including duplicates, after two cold opens',t=>{
 const dir=mkdtempSync(join(tmpdir(),'tally-runs-upgrade-'))
 const migrations=withCutover(CUTOVER)
 assert.ok(migrations.some(item=>item.id==='verifier-runs/1'))
 const previous=options(dir,migrations.slice(0,migrations.findIndex(item=>item.id==='verifier-runs/1')))
 let db=createNew(previous).store
 t.after(()=>{db?.close();rmSync(dir,{recursive:true,force:true,maxRetries:50,retryDelay:50})})
 db.transact(db.snapshot().revision,tx=>{
  const put=(id,proof)=>tx.run('INSERT INTO dispatch_requests VALUES(?,?,?,?,?)',[id,id,id,1,JSON.stringify({id,rev:1,...proof})])
  for(const id of ['old','duplicate'])put(id,{state:'FAILED',proof:{task:'IT',output:JSON.stringify({run:' old '})}})
  put('incomplete',{state:'FAILED',proof:{task:'Q3',output:'bad json'}})
  put('pending',{state:'UNKNOWN',verifierRun:'reserved'})
  put('fresh',{state:'RESERVED'})
  put('another',{state:'RESERVED'})
 })
 db.close()
 for(let round=0;round<2;round++){
  const opened=openKnown(options(dir,migrations))
  assert.equal(opened.kind,'opened')
  db=opened.store
  db.transact(db.snapshot().revision,tx=>{
   const plan=tx.get('EXPLAIN QUERY PLAN '+RUN_LOOKUP,['absent'])
   assert.match(plan.detail,/SEARCH .*dispatch_verifier_run/)
  })
  for(const run of ['old',' reserved '])assert.equal(reserveVerifierRun(db,'fresh',run),'VERIFIER_RUN_REUSED')
  db.close()
 }
 db=openKnown(options(dir,migrations)).store
 const second=openKnown(options(dir,migrations)).store
 try{
  let attempts=0
  const competing={...db,transact(revision,work){
   if(!attempts++)assert.equal(reserveVerifierRun(second,'another','race'),null)
   return db.transact(revision,work)
  }}
  assert.equal(reserveVerifierRun(competing,'fresh','race'),'VERIFIER_RUN_REUSED')
  assert.equal(attempts,2)
  assert.equal(reserveVerifierRun(db,'fresh','new'),null)
  let refusals=0
  const isolated={...db,transact(){refusals++;return {kind:'refused',reason:'ISOLATED'}}}
  assert.equal(reserveVerifierRun(isolated,'fresh','no'),'LEDGER_REFUSED')
  assert.equal(refusals,1)
 }finally{second.close()}
})
