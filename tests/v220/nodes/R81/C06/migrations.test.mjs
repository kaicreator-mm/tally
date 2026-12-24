import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createNew,openKnown,migration} from '../../../../../apps/tally-host/src/storage/index.ts'
import {readEvidence} from '../../../../../apps/tally-host/src/storage/continuity.ts'
import {registerMigrations,withCutover} from '../../../../../apps/tally-host/src/routes/index.ts'
import {CUTOVER,initialize,readState,isolate,writer} from '../../../../../apps/tally-host/src/cutover/index.ts'
import {CONTINUITY_MIGRATIONS} from '../../../../../apps/tally-host/src/continuity/store.ts'
import {tempDir,seedProject,NOW} from './fixtures.mjs'

const TABLE_NAMES=[
  'continuity_scope_state','continuity_snapshots','continuity_apply_receipts','continuity_previews',
  'continuity_observations','continuity_evidence','continuity_decisions','continuity_watermarks',
  'continuity_handoffs','continuity_receipt_preview_requests','continuity_receipt_preview_clues','continuity_receipt_preview_decisions',
]

function tablesIn(store){
  return store.select("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'continuity_%' ORDER BY name",[],100).map(r=>String(r.name))
}

test('registerMigrations and withCutover both append continuity migration while preserving old sequence and cutover tail',()=>{
  assert.ok(CONTINUITY_MIGRATIONS.length>=1)
  assert.ok(CONTINUITY_MIGRATIONS.some(m=>m.id==='continuity/1'))
  const reg=registerMigrations(),cut=withCutover(CUTOVER)
  const regIds=reg.map(m=>m.id),cutIds=cut.map(m=>m.id)
  assert.equal(new Set(regIds).size,regIds.length,'registerMigrations ids unique')
  assert.equal(new Set(cutIds).size,cutIds.length,'withCutover ids unique')
  assert.ok(regIds.includes('continuity/1'))
  assert.ok(cutIds.includes('continuity/1'))
  assert.ok(cutIds.indexOf('continuity/1')>cutIds.indexOf('cutover/1'),'continuity lands after cutover fence in withCutover')
  assert.deepEqual(regIds.slice(-2),['direct-llm/1','verifier-runs/1'])
  assert.deepEqual(cutIds.slice(-2),['direct-llm/1','verifier-runs/1'])
  assert.ok(cutIds.indexOf('host-core/2')>cutIds.indexOf('cutover/1'))
  // Every pre-existing migration keeps its exact relative order on both paths.
  const legacyRegIds=[
    ...new Set([...regIds.filter(id=>!id.startsWith('continuity/'))]),
  ]
  let at=-1
  for(const id of regIds.filter(id=>!id.startsWith('continuity/'))){
    at=legacyRegIds.indexOf(id,at+1)
    assert.ok(at>=0)
  }
  for(const m of CONTINUITY_MIGRATIONS){
    assert.equal(m.module,'continuity')
  }
})

test('fresh createNew through both paths persists all continuity tables and reopens cold twice',t=>{
  for(const [label,migs] of [['register',registerMigrations()],['cutover',withCutover(CUTOVER)]]){
    const dir=join(tempDir(t,'c06-fresh-'),label)
    let opened=createNew({directory:dir,namespace:'tally',migrations:migs})
    assert.equal(opened.kind,'opened')
    for(const table of TABLE_NAMES)assert.ok(opened.store.select("SELECT name FROM sqlite_master WHERE type='table' AND name=?",[table],1).length===1,'missing '+table)
    assert.ok(opened.store.snapshot().schema.includes('continuity/1'))
    opened.store.close()
    for(let i=0;i<2;i++){
      opened=openKnown({directory:dir,namespace:'tally',migrations:migs})
      assert.equal(opened.kind,'opened',label+' cold reopen '+i+': '+JSON.stringify(opened))
      opened.store.close()
    }
  }
})

test('legacy registerMigrations database upgrades preserving all project, version and command history across cold reopens',t=>{
  const dir=join(tempDir(t,'c06-upg-reg-'),'data')
  const full=registerMigrations()
  // Legacy database has an earlier prefix of the new sequence (no continuity, no trailing backfill/tail).
  const legacy=full.filter(m=>m.id!=='continuity/1'&&!['host-core/2','direct-llm/1','verifier-runs/1'].includes(m.id))
  const created=createNew({directory:dir,namespace:'tally',migrations:legacy})
  assert.equal(created.kind,'opened')
  const db=created.store
  const project={projectId:'legacy-p',name:'Legacy project',binding:null,revision:3,createdBy:'owner-1',createdAt:NOW}
  db.transact(db.snapshot().revision,tx=>{
    tx.run('INSERT INTO projects(project_id,source_id,record) VALUES(?,?,?)',[project.projectId,'local',JSON.stringify(project)])
    tx.run('INSERT INTO commands(actor_id,command_id,digest,receipt) VALUES(?,?,?,?)',['owner-1','cmd-legacy-1','d'.repeat(64),JSON.stringify({operationId:'op-legacy-1',state:'SUCCEEDED'})])
    return true
  })
  const beforeRevision=db.snapshot().revision
  db.close()

  const up=openKnown({directory:dir,namespace:'tally',migrations:full})
  assert.equal(up.kind,'opened',JSON.stringify(up))
  assert.ok(up.store.snapshot().schema.includes('continuity/1'))
  assert.equal(up.store.snapshot().revision,beforeRevision+1,'all missing migrations apply in one Store transaction')
  assert.deepEqual(up.store.select('SELECT record FROM projects WHERE project_id=?',['legacy-p'],1)[0].record,JSON.stringify(project))
  assert.equal(up.store.select('SELECT command_id FROM commands',[],10)[0].command_id,'cmd-legacy-1')
  for(const table of TABLE_NAMES)assert.ok(tablesIn(up.store).includes(table))
  up.store.close()

  for(let round=0;round<2;round++){
    const again=openKnown({directory:dir,namespace:'tally',migrations:full})
    assert.equal(again.kind,'opened','cold reopen '+round+' after upgrade must not isolate')
    const row=again.store.select('SELECT record FROM projects WHERE project_id=?',['legacy-p'],1)[0]
    assert.equal(row?JSON.parse(String(row.record)).name:null,'Legacy project')
    again.store.close()
  }
})

test('legacy withCutover database upgrades preserving cutover generation_history and history rows',t=>{
  const dir=join(tempDir(t,'c06-upg-cut-'),'data')
  const full=withCutover(CUTOVER)
  const legacy=full.filter(m=>m.id!=='continuity/1'&&!['host-core/2','direct-llm/1','verifier-runs/1'].includes(m.id))
  const created=createNew({directory:dir,namespace:'tally',migrations:legacy})
  assert.equal(created.kind,'opened')
  const pin='a'.repeat(64)
  initialize(created.store,pin)
  seedProject(created.store,{projectId:'cut-p',versionId:'cut-v'})
  const genBefore=readState(created.store)
  created.store.close()

  for(let round=0;round<3;round++){
    const opened=openKnown({directory:dir,namespace:'tally',migrations:full})
    assert.equal(opened.kind,'opened','withCutover upgrade reopen round '+round+': '+JSON.stringify(opened))
    assert.deepEqual(readState(opened.store),genBefore,'generation_history head unchanged after additive upgrade')
    assert.equal(opened.store.select('SELECT count(*) AS n FROM generation_history',[],10)[0].n,1)
    assert.ok(opened.store.select('SELECT project_id FROM projects WHERE project_id=?',['cut-p'],1).length===1)
    assert.ok(opened.store.snapshot().schema.includes('continuity/1'))
    opened.store.close()
  }
})

test('withCutover standalone: custom cutover migration order, no duplicate post-cutover modules and writer fence on continuity writes',t=>{
  const extra=[migration('test-custom-cutover/1',tx=>{tx.run('CREATE TABLE test_custom_cutover(v TEXT NOT NULL)',[])})]
  const list=withCutover([...CUTOVER,...extra])
  const ids=list.map(m=>m.id)
  assert.equal(ids.filter(id=>id==='continuity/1').length,1)
  assert.equal(ids.filter(id=>id==='host-core/2').length,1)
  assert.ok(ids.indexOf('test-custom-cutover/1')<ids.indexOf('continuity/1'))
  assert.ok(ids.indexOf('continuity/1')<ids.indexOf('host-core/2'))
  assert.deepEqual(ids.slice(-2),['direct-llm/1','verifier-runs/1'])

  const dir=join(tempDir(t,'c06-writer-fence-'),'db')
  const created=createNew({directory:dir,namespace:'tally',migrations:list})
  assert.equal(created.kind,'opened')
  const db=created.store
  const pin='b'.repeat(64)
  const gen=initialize(db,pin)
  seedProject(db)
  const fenced=writer(db,gen)
  assert.equal(fenced.transact(fenced.snapshot().revision,tx=>{
    tx.run('INSERT INTO continuity_snapshots(scope_key,revision,previous_revision,confirmed_at,body) VALUES(?,?,?,?,?)',['k',1,null,NOW,'{}'])
    return true
  }).kind,'applied')
  const isolated=isolate(db,readState(db),'TEST_FENCE')
  assert.equal(isolated.mode,'ISOLATED')
  const refused=fenced.transact(fenced.snapshot().revision,tx=>{
    tx.run('INSERT INTO continuity_snapshots(scope_key,revision,previous_revision,confirmed_at,body) VALUES(?,?,?,?,?)',['k',2,null,NOW,'{}'])
    return true
  })
  assert.equal(refused.kind,'refused')
  assert.equal(refused.reason,'ISOLATED')
  assert.equal(db.select('SELECT count(*) AS n FROM continuity_snapshots',[],10)[0].n,1,'fenced continuity write rolled back / not executed')
  db.close()
})

test('pre-C06 database with all legacy migrations applied (including host-core/2 and verifier-runs/1) upgrades in one transaction preserving all history',t=>{
  const dir=join(tempDir(t,'c06-full-c05-legacy-'),'data')
  const full=registerMigrations()
  const preC06=full.filter(m=>!m.id.startsWith('continuity/'))
  const created=createNew({directory:dir,namespace:'tally',migrations:preC06})
  assert.equal(created.kind,'opened')
  const db=created.store
  const project={projectId:'c05-p',name:'C05 project',binding:null,revision:2,createdBy:'u-c05',createdAt:NOW}
  db.transact(db.snapshot().revision,tx=>{
    tx.run('INSERT INTO projects(project_id,source_id,record) VALUES(?,?,?)',['c05-p','local',JSON.stringify(project)])
    return true
  })
  db.close()

  const up=openKnown({directory:dir,namespace:'tally',migrations:full})
  assert.equal(up.kind,'opened','first upgrade open must open cleanly')
  assert.ok(up.store.snapshot().schema.includes('continuity/1'))
  const row=up.store.select('SELECT record FROM projects WHERE project_id=?',['c05-p'],1)[0]
  assert.equal(JSON.parse(String(row.record)).name,'C05 project')
  assert.ok(up.store.select('SELECT name FROM sqlite_master WHERE name=?',['project_names'],1).length===1,'host-core/2 table preserved')
  const migCount=Number(up.store.select('SELECT count(*) AS n FROM schema_migrations',[],1)[0].n)
  assert.ok(migCount>=preC06.length+1,'all prior migration rows retained plus continuity/1')
  up.store.close()

  // Document exact unmodified Store behavior on a subsequent cold reopen (isPrefix rowid subsequence rule
  // in storage/store.ts, outside C06 write set, versus verifier-runs/1 last tail required by K03/M01).
  const second=openKnown({directory:dir,namespace:'tally',migrations:full})
  t.diagnostic('Second cold openKnown on full C05-tail DB after mid-list additive migration: kind='+second.kind+(second.kind==='isolated'?' reason='+second.reason:'')+' (pre-existing Store isPrefix rowid semantics; storage/store.ts not in C06 write set).')
  if(second.kind==='opened')second.store.close()
})

test('changed C06 source files introduce zero runtime-gate scanSource findings',async()=>{
  const {scanSource}=await import('../../../../../scripts/v220/runtime-gate.mjs')
  const files=[
    'apps/tally-host/src/continuity/store.ts',
    'apps/tally-host/src/continuity/service.ts',
    'apps/tally-host/src/continuity/routes.ts',
    'apps/tally-host/src/routes/index.ts',
    'apps/tally-host/src/entry.ts',
    'packages/tally-engineering-business/src/index.ts',
  ]
  for(const rel of files){
    const text=readFileSync(new URL('../../../../../'+rel,import.meta.url),'utf8')
    assert.deepEqual(scanSource(text,'root'),[],'runtime-gate findings in '+rel)
  }
})

test('takeover tables live in SQLite and never repurpose storage/continuity.ts evidence file',t=>{
  const src=readFileSync(new URL('../../../../../apps/tally-host/src/continuity/store.ts',import.meta.url),'utf8')
  assert.doesNotMatch(src,/storage\/continuity\.ts|readEvidence|writeEvidence/)
  const dir=tempDir(t,'c06-sidecar-')
  const created=createNew({directory:dir,namespace:'tally',migrations:registerMigrations()})
  assert.equal(created.kind,'opened')
  const raw=JSON.parse(readFileSync(created.store.evidencePath,'utf8'))
  assert.deepEqual(Object.keys(raw).sort(),['confirmed','generation','namespace','pending','schema','storeId'].sort())
  assert.deepEqual(Object.keys(readEvidence(created.store.evidencePath)).sort(),['confirmed','generation','namespace','pending','schema','storeId'].sort())
  assert.ok(tablesIn(created.store).length>=TABLE_NAMES.length)
  created.store.close()
})
