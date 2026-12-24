import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createNew} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {tempDir,seedRegistry,seedProject,makeLocalGitRepo,ORIGIN} from './fixtures.mjs'

// Two separate OS Node processes over the same SQLite database and external continuity evidence file.
// Child 1 commits and exits immediately without store.close(); Child 2 reopens by known identity and
// verifies Snapshot, receipt and idempotent replay from durable storage only.
test('cross-process abrupt exit after commit recovers Snapshot and receipt on reopen and replay',t=>{
  const dir=tempDir(t,'c06-proc-')
  const dbDir=dir+'/db'
  const repo=makeLocalGitRepo(t)
  const migs=registerMigrations()
  const created=createNew({directory:dbDir,namespace:'tally',migrations:migs})
  assert.equal(created.kind,'opened')
  seedRegistry(created.store,{rootRef:'ws-main'})
  seedProject(created.store,{owner:'u-proc'})
  created.store.close()

  const env={...process.env,C06_DB_DIR:dbDir,C06_LOCAL_DIR:repo.dir,C06_ORIGIN:ORIGIN}

  const child1=`
    import {openKnown} from ${JSON.stringify(new URL('../../../../../apps/tally-host/src/storage/index.ts',import.meta.url).href)}
    import {registerMigrations} from ${JSON.stringify(new URL('../../../../../apps/tally-host/src/routes/index.ts',import.meta.url).href)}
    import {createLocalGitSource} from ${JSON.stringify(new URL('../../../../../apps/tally-host/src/continuity/sources/local-git.ts',import.meta.url).href)}
    import {createContinuityService} from ${JSON.stringify(new URL('../../../../../apps/tally-host/src/continuity/service.ts',import.meta.url).href)}
    const origin=process.env.C06_ORIGIN
    const opened=openKnown({directory:process.env.C06_DB_DIR,namespace:'tally',migrations:registerMigrations()})
    if(opened.kind!=='opened'){console.error('open failed',JSON.stringify(opened));process.exit(2)}
    const local=createLocalGitSource({workspacePath:()=>process.env.C06_LOCAL_DIR})
    const scope={projectId:'p1',versionId:'v1',repoId:'r1',ref:'main'}
    const service=createContinuityService({store:opened.store,projects:sqliteProjects(opened.store),local},{origin})
    function sqliteProjects(store){
      return {
        find:async id=>{const r=store.select('SELECT record FROM projects WHERE project_id=?',[id],1)[0];return r?JSON.parse(r.record):null},
        versions:async id=>store.select('SELECT record FROM versions WHERE project_id=?',[id],100).map(r=>JSON.parse(r.record)),
        access:async()=> 'write',
      }
    }
    const ctx={actor:'u-proc',request:{method:'POST',path:'/api/v1/continuity/apply',origin},traceId:'t-child-1'}
    const body={...scope,revision:0,local:{alias:'ws-main',read:true}}
    const p=await service.preview(ctx,body)
    const snap=await service.apply(ctx,{...scope,previewId:p.previewId,sourceDigest:p.sourceDigest,expectedRevision:p.expectedRevision,requestId:'proc-req-1',decisions:[]})
    process.stdout.write(JSON.stringify({snapshot:snap,applyBody:{...scope,previewId:p.previewId,sourceDigest:p.sourceDigest,expectedRevision:p.expectedRevision,requestId:'proc-req-1',decisions:[]}}))
    // Abrupt exit: do not run store.close() or any graceful shutdown hooks.
    process.exit(0)
  `
  const r1=spawnSync(process.execPath,['--input-type=module','-e',child1],{encoding:'utf8',env,timeout:60000})
  assert.equal(r1.status,0,'child 1 stderr: '+r1.stderr)
  const out1=JSON.parse(r1.stdout)

  const child2=`
    import {openKnown} from ${JSON.stringify(new URL('../../../../../apps/tally-host/src/storage/index.ts',import.meta.url).href)}
    import {registerMigrations} from ${JSON.stringify(new URL('../../../../../apps/tally-host/src/routes/index.ts',import.meta.url).href)}
    import {createLocalGitSource} from ${JSON.stringify(new URL('../../../../../apps/tally-host/src/continuity/sources/local-git.ts',import.meta.url).href)}
    import {createContinuityService} from ${JSON.stringify(new URL('../../../../../apps/tally-host/src/continuity/service.ts',import.meta.url).href)}
    const origin=process.env.C06_ORIGIN
    const opened=openKnown({directory:process.env.C06_DB_DIR,namespace:'tally',migrations:registerMigrations()})
    if(opened.kind!=='opened'){console.error('reopen isolated',JSON.stringify(opened));process.exit(3)}
    const store=opened.store
    const projects={
      find:async id=>{const r=store.select('SELECT record FROM projects WHERE project_id=?',[id],1)[0];return r?JSON.parse(r.record):null},
      versions:async id=>store.select('SELECT record FROM versions WHERE project_id=?',[id],100).map(r=>JSON.parse(r.record)),
      access:async()=> 'write',
    }
    const local=createLocalGitSource({workspacePath:()=>process.env.C06_LOCAL_DIR})
    const input=JSON.parse(process.env.C06_INPUT)
    const service=createContinuityService({store,projects,local},{origin})
    const ctx={actor:'u-proc',request:{method:'POST',path:'/api/v1/continuity/apply',origin},traceId:'t-child-2'}
    const state=await service.state({...ctx,request:{...ctx.request,method:'GET',path:'/api/v1/continuity/state'}},input.scope)
    const replay=await service.apply(ctx,input.applyBody)
    const receipt=await service.getApplyReceipt({...ctx,request:{...ctx.request,method:'GET'}},{projectId:'p1',versionId:'v1',requestId:'proc-req-1'})
    store.close()
    process.stdout.write(JSON.stringify({state,replay,receipt}))
  `
  const r2=spawnSync(process.execPath,['--input-type=module','-e',child2],{encoding:'utf8',env:{...env,C06_INPUT:JSON.stringify({scope:{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main'},applyBody:out1.applyBody})},timeout:60000})
  assert.equal(r2.status,0,'child 2 stderr: '+r2.stderr)
  const out2=JSON.parse(r2.stdout)
  assert.deepEqual(out2.state,out1.snapshot,'child 2 recovers exact committed Snapshot from child 1')
  assert.deepEqual(out2.replay,out1.snapshot,'idempotent replay in child 2 returns original committed Snapshot')
  assert.deepEqual(out2.receipt.snapshot,out1.snapshot,'receipt lookup in child 2 returns original Snapshot')
})
