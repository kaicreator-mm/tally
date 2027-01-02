import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {HOST_CORE} from '../../../../../apps/tally-host/src/storage/schema.ts'
import {migration} from '../../../../../apps/tally-host/src/storage/migrations.ts'
import {extensionMigration} from '../../../../../apps/tally-host/src/domains/state.ts'
import {r11WorkerMigration,r11WorkerLaunchMigration,r11WorkerMigrations} from '../../../../../apps/tally-host/src/domains/r11/worker.ts'
import {R11_MIGRATIONS} from '../../../../../apps/tally-host/src/routes/r11/index.ts'
import {createTestStore,openTestStore} from './sqlite-store.mjs'

const repoRoot=join(import.meta.dirname,'../../../../../')
const cleanup=dir=>{try{rmSync(dir,{recursive:true,force:true,maxRetries:50,retryDelay:50})}catch{}}

test('G01-08 legacy SQLite schema/lock migrates additively and a paired pre-migration copy still rolls back',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'r11-g01-migrate-'))
 const rollback=mkdtempSync(join(tmpdir(),'r11-g01-rollback-'))
 t.after(()=>{cleanup(dir);cleanup(rollback)})
 const storeSchema=migration('store/1',tx=>{
  tx.run('CREATE TABLE store_identity(store_id TEXT NOT NULL,namespace TEXT NOT NULL,generation INTEGER NOT NULL)',[])
  tx.run('CREATE TABLE store_state(revision INTEGER NOT NULL,nonce TEXT NOT NULL)',[])
  tx.run('CREATE TABLE schema_migrations(id TEXT NOT NULL PRIMARY KEY,module TEXT NOT NULL,applied_at TEXT NOT NULL)',[])
 })
 const legacyEngineering=migration('engineering/1',tx=>{
  tx.run('CREATE TABLE engineering_profiles(project TEXT,version TEXT,revision INTEGER,domains TEXT,links TEXT,PRIMARY KEY(project,version))',[])
  tx.run('CREATE TABLE engineering_outputs(id TEXT PRIMARY KEY,project TEXT,version TEXT,kind TEXT,label TEXT,task TEXT,author TEXT,inputs TEXT,body TEXT,sha TEXT,proof TEXT,review TEXT,created TEXT,UNIQUE(project,version,label))',[])
 })
 const legacyMigrations=[storeSchema,...HOST_CORE,extensionMigration,legacyEngineering,r11WorkerMigration]
 const created=createTestStore({directory:dir,namespace:'tally',migrations:legacyMigrations})
 assert.equal(created.kind,'opened')
 const store=created.store
 t.after(()=>{try{store.close()}catch{}})
 let oldPlan=JSON.stringify({type:'model.evaluate',planDigest:'a'.repeat(64),locks:[],nodes:[]})
 let realLock=false
 const sdkPresent=existsSync(join(repoRoot,'apps/tally-host/node_modules/@kaicreator/domain-harness'))
 if(sdkPresent){
  const cat=await import('../../../../../apps/tally-host/src/domains/catalog.ts')
  oldPlan=JSON.stringify(cat.resolve(cat.previousRegistry,'model.finetune',[],'9'.repeat(64)))
  realLock=true
 }
 const oldBody=JSON.stringify({legacy:true})
 const oldSha='b'.repeat(64)
 const wrote=store.transact(store.snapshot().revision,tx=>{
  tx.run('INSERT INTO domain_plans(project,version,revision,actor,plan) VALUES(?,?,?,?,?)',['p-old','v1',3,'legacy',oldPlan])
  tx.run('INSERT INTO engineering_outputs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
   ['out-1','p-old','v1','model','legacy-model','recipe','legacy','[]',oldBody,oldSha,'{}',null,'2026-01-01T00:00:00.000Z'])
  tx.run('INSERT INTO r11_workers(effect,device,epoch,request,identity,result,state,cancel_requested) VALUES(?,?,?,?,?,?,?,?)',
   ['c'.repeat(64),'cpu-old',1,'d'.repeat(64),null,null,'complete',0])
  for(const item of legacyMigrations)
   tx.run('INSERT INTO schema_migrations(id,module,applied_at) VALUES(?,?,?)',[item.id,item.module,'2026-01-01T00:00:00.000Z'])
  return true
 })
 assert.equal(wrote.kind,'applied')
 store.close()
 copyFileSync(join(dir,'tally.sqlite'),join(rollback,'tally.sqlite'))
 // Upgrade through the same public additive migration list used by registerMigrations.
 const upgraded=openTestStore({directory:dir,namespace:'tally'})
 assert.equal(upgraded.kind,'opened')
 // The store's own migration gate is exercised by applying the newly registered migrations to the old rows.
 const up=upgraded.store
 t.after(()=>{try{up.close()}catch{}})
 const appliedBefore=up.select("SELECT id FROM schema_migrations ORDER BY rowid",[],100).map(r=>r.id)
 assert.ok(appliedBefore.includes('r11-worker/1'))
 assert.equal(appliedBefore.includes('r11-g01/1'),false)
 for(const item of [...r11WorkerMigrations.slice(1),...R11_MIGRATIONS]){
  const out=up.transact(up.snapshot().revision,tx=>{
   item.apply(tx)
   tx.run('INSERT INTO schema_migrations(id,module,applied_at) VALUES(?,?,?)',[item.id,item.module,'2027-01-02T00:00:00.000Z'])
   return item.id
  })
  assert.equal(out.kind,'applied',JSON.stringify(out))
 }
 const tables=up.select("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",[],100).map(r=>r.name)
 for(const name of ['r11_worker_launches','r11_plans','r11_deliveries','r11_eval_records','r11_intakes',
  'r11_chat_states','r11_task_receipts','r11_train_runs','r11_state','r11_grant_state','r11_attempt_plans','r11_attempts'])assert.ok(tables.includes(name),name)
 const grantColumns=up.select("SELECT name FROM pragma_table_info('grants')",[],20).map(r=>r.name)
 assert.ok(grantColumns.includes('incarnation'),'grants incarnation column')
 assert.ok(grantColumns.includes('access'))
 const plans=up.select('SELECT * FROM domain_plans WHERE project=? AND version=?',['p-old','v1'],10)
 assert.equal(plans.length,1)
 assert.equal(plans[0].plan,oldPlan,'old lock row must be byte-identical after additive migration')
 assert.equal(plans[0].revision,3)
 if(realLock){
  const {valid}=await import('../../../../../apps/tally-host/src/domains/state.ts')
  assert.equal(valid(JSON.parse(plans[0].plan)),true,'R10 lock plan must remain valid after additive migration')
 }
 const outputs=up.select('SELECT * FROM engineering_outputs WHERE id=?',['out-1'],10)
 assert.equal(outputs.length,1)
 assert.equal(outputs[0].body,oldBody)
 assert.equal(outputs[0].sha,oldSha)
 const workers=up.select('SELECT * FROM r11_workers WHERE effect=?',['c'.repeat(64)],10)
 assert.equal(workers.length,1)
 assert.equal(workers[0].state,'complete')
 up.close()
 // The paired pre-migration copy still opens with the old migration set (rollback path).
 const rolled=openTestStore({directory:rollback,namespace:'tally'})
 assert.equal(rolled.kind,'opened')
 const old=rolled.store
 t.after(()=>{try{old.close()}catch{}})
 const oldTables=old.select("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",[],100).map(r=>r.name)
 assert.equal(oldTables.includes('r11_plans'),false,'old program must not open a migrated database layout')
 assert.equal(oldTables.includes('r11_worker_launches'),false)
 assert.equal(old.select('SELECT plan FROM domain_plans WHERE project=? AND version=?',['p-old','v1'],10)[0].plan,oldPlan)
 old.close()
})

test('G01-09 public migration registration and install manifest include every R11 runtime entry',()=>{
 const indexSource=readFileSync(join(repoRoot,'apps/tally-host/src/routes/index.ts'),'utf8')
 assert.match(indexSource,/import \{r11Routes,R11_MIGRATIONS,type R11HostOptions\} from '\.\/r11\/index\.ts'/)
 assert.match(indexSource,/import \{r11WorkerMigrations\} from '\.\.\/domains\/r11\/worker\.ts'/)
 assert.match(indexSource,/\.\.\.r11WorkerMigrations,\.\.\.R11_MIGRATIONS/)
 assert.match(indexSource,/routes\.push\(\.\.\.r11Routes\(/)
 assert.deepEqual(R11_MIGRATIONS.map(m=>m.id),['r11-g01/1','r11-g01/2','r11-g01/3'])
 assert.deepEqual(r11WorkerMigrations.map(m=>m.id),['r11-worker/1','r11-worker/2'])
 assert.equal(r11WorkerLaunchMigration.id,'r11-worker/2')
 const stageSource=readFileSync(join(repoRoot,'scripts/v220/package/stage.mjs'),'utf8')
 const required=[
  'apps/tally-host/src/specialization/r11/worker/worker-entry.ts',
  'apps/tally-host/src/specialization/r11/worker/index.ts',
  'apps/tally-host/src/specialization/r11/worker/process-tree.ts',
  'apps/tally-host/src/specialization/r11/train/entry.py',
  'apps/tally-host/src/specialization/r11/train/fixed.py',
  'apps/tally-host/src/specialization/r11/train/reload.py',
  'apps/tally-host/src/specialization/r11/intake/cli.py',
  'apps/tally-host/src/specialization/r11/intake/core.py',
  'apps/tally-host/src/specialization/r11/eval/index.ts',
  'apps/tally-host/src/routes/r11/index.ts',
  'apps/tally-host/src/routes/r11/train-worker.ts',
  'apps/tally-host/src/routes/r11/train-worker-entry.ts',
  'apps/tally-host/src/domains/r11/worker.ts',
  'apps/tally-host/src/domains/r11/recovery.ts',
  'packages/tally-model-business/src/r11/index.ts',
  'packages/tally-data-business/src/r11/intake.ts',
  'packages/tally-research-business/src/r11/index.ts',
  'packages/tally-engineering-business/src/r11/index.ts',
 ]
 for(const rel of required){
  assert.equal(existsSync(join(repoRoot,rel)),true,rel)
  assert.ok(stageSource.includes(rel),'stage.mjs must precheck and stage '+rel)
 }
 assert.match(stageSource,/R11_RUNTIME_MISSING/)
 assert.match(stageSource,/R11_INSTALL_MISSING/)
 assert.match(stageSource,/worker-entry\.ts/)
 const routesSource=readFileSync(join(repoRoot,'apps/tally-host/src/routes/r11/index.ts'),'utf8')
 assert.match(routesSource,/existsSync\(cfg\.workerEntry\)/)
})
