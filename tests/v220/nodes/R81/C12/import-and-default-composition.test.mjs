// R8.1 C12 (#780) RED-first regressions for coordinator-authorized minimal acceptance fixes:
// A) Shell #/project-import route registration + formal Host read-only inventory HTTP endpoint
//    (POST /api/v1/continuity/inventory) using trusted approvedRoots + workspacePath + session/origin gates.
// B) Default registerRoutes continuity composition passes the SAME Store/sessions/projects into feedback
//    and nextPorts so feedback survives cold Store/server restart and default next reads passive lease facts.
import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'

import {PAGES,parseLocation,formatLocation} from '../../../../../apps/tally-web/src/shell/route-port.ts'
import {registerRoutes,withCutover} from '../../../../../apps/tally-host/src/routes/index.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {CUTOVER,initialize,writer,readState} from '../../../../../apps/tally-host/src/cutover/index.ts'
import {createNew,openKnown,sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {createClaims} from '../../../../../apps/tally-host/src/claims/index.ts'
import {createGithub} from '../../../../../apps/tally-host/src/adapters/github/index.ts'
import {createFakeGithub} from '../C02/fake-api.mjs'
import {makeLocalGitRepo,tempDir,seedGitHubFake,freePort} from '../C06/fixtures.mjs'

const BUILD='c'.repeat(64)
const REPO_NAME='acme/widgets'

async function launchHost({directory,mode,workspacePath}){
  const migrations=withCutover(CUTOVER)
  let db
  if(mode==='init'){
    const res=createNew({directory,namespace:'tally',migrations})
    assert.equal(res.kind,'opened',JSON.stringify(res))
    db=res.store
    initialize(db,BUILD)
  }else{
    const res=openKnown({directory,namespace:'tally',migrations})
    assert.equal(res.kind,'opened',JSON.stringify(res))
    db=res.store
  }
  const port=Number(await freePort())
  const origin='http://127.0.0.1:'+port
  const host=registerRoutes(writer(db,readState(db)),{origin,workspacePath,githubTransport:seedGitHubFake().transport?undefined:undefined})
  const server=serveWeb(host)
  server.listen(port,'127.0.0.1')
  await once(server,'listening')
  let stopped=false
  return {
    origin,db,port,host,
    stop:async()=>{
      if(stopped)return
      stopped=true
      try{await new Promise(r=>{server.close(()=>r());server.closeAllConnections?.()})}catch{}
      try{db.close()}catch{}
    },
  }
}

async function api(origin,method,path,opts={}){
  const headers={origin,connection:'close',...(opts.headers||{})}
  if(opts.cookie)headers.cookie=opts.cookie
  if(opts.csrf)headers['x-csrf-token']=opts.csrf
  if(opts.body!==undefined){headers['content-type']='application/json'}
  const r=await fetch(origin+path,{method,headers,...(opts.body!==undefined?{body:JSON.stringify(opts.body)}:{}),signal:AbortSignal.timeout(20000)})
  const raw=await r.text()
  let json=null;try{json=raw?JSON.parse(raw):null}catch{json=raw}
  return {status:r.status,body:json,raw,headers:r.headers}
}

async function setupProject(app,localRepo){
  const scopeKeySeed=localRepo.dir
  // Seed registry rows in Store (trusted composition registry, not HTTP body path).
  app.db.transact(app.db.snapshot().revision,tx=>{
    tx.run('INSERT INTO repositories(repo_id,name) VALUES(?,?) ON CONFLICT(repo_id) DO UPDATE SET name=excluded.name',['r1',REPO_NAME])
    tx.run('INSERT INTO approved_roots(repo_id,root_ref,label) VALUES(?,?,?) ON CONFLICT(repo_id,root_ref) DO UPDATE SET label=excluded.label',['r1','ws-main','ws-main'])
    tx.run('INSERT INTO approved_roots(repo_id,root_ref,label) VALUES(?,?,?) ON CONFLICT(repo_id,root_ref) DO UPDATE SET label=excluded.label',['r1','ws-approved-empty','approved empty'])
    return true
  })
  const l=await api(app.origin,'POST','/api/v1/session',{body:{name:'owner-c12',password:'password-123',firstRun:true}})
  assert.equal(l.status,200)
  const cookie=l.headers.get('set-cookie').split(';')[0],csrf=l.body.session.csrfToken
  const H={cookie,csrf}
  const p=await api(app.origin,'POST','/api/v1/projects',{...H,body:{schemaVersion:1,action:'createProject',commandId:randomUUID(),expectedRevision:0,scope:{kind:'GLOBAL'},payload:{name:'Import and Composition Project'}}})
  assert.equal(p.status,202,p.raw)
  const projectId=p.body.evidenceRefs[0]
  const v=await api(app.origin,'POST',`/api/v1/projects/${projectId}/versions`,{...H,body:{schemaVersion:1,action:'createVersion',commandId:randomUUID(),expectedRevision:0,scope:{kind:'PROJECT',projectId,versionId:null},payload:{canonicalVersion:'v2.2.0'}}})
  assert.equal(v.status,202)
  const versionId=v.body.evidenceRefs[0]
  const b=await api(app.origin,'POST',`/api/v1/projects/${projectId}/bindings`,{...H,body:{schemaVersion:1,action:'bindProject',commandId:randomUUID(),expectedRevision:1,scope:{kind:'PROJECT',projectId,versionId:null},payload:{repoId:'r1',rootRef:'ws-main',executor:'local-codex',environment:'local'}}})
  assert.equal(b.status,202,b.raw)
  void scopeKeySeed
  return {projectId,versionId,repoId:'r1',ref:'main',cookie,csrf,accountId:l.body.session.accountId}
}

test('A1 shell route-port registers project-import and parses/formats project import location (RED before Fix A)',()=>{
  assert.ok(PAGES.includes('project-import'),'route-port.ts PAGES must include project-import')
  const r=parseLocation('#/project-import?projectId=p1&versionId=v1')
  assert.equal(r.page,'project-import')
  assert.equal(r.projectId,'p1')
  assert.equal(r.versionId,'v1')
  assert.ok(formatLocation({page:'project-import',projectId:'p1',versionId:'v1'}).startsWith('#/project-import'))
})

test('A2 formal Host inventory route: trusted workspace only, auth/origin/scope enforced, read-only, no local path leak (RED before Fix A)',async t=>{
  const localRepo=makeLocalGitRepo(t)
  writeFileSync(join(localRepo.dir,'package.json'),JSON.stringify({name:'fixture-local',scripts:{test:'node --test'}})+'\n')
  const work=tempDir(t,'c12-inv-host-')
  const workspacePath=(rid,rr)=>rid==='r1'&&rr==='ws-main'?localRepo.dir:null
  const app=await launchHost({directory:join(work,'db'),mode:'init',workspacePath})
  t.after(()=>app.stop())
  const proj=await setupProject(app,localRepo)
  const scope={projectId:proj.projectId,versionId:proj.versionId,repoId:'r1',ref:'main'}

  const res=await api(app.origin,'POST','/api/v1/continuity/inventory',{cookie:proj.cookie,csrf:proj.csrf,body:{...scope,rootRef:'ws-main'}})
  assert.equal(res.status,200,'POST /continuity/inventory expected 200, got '+res.status+' '+res.raw.slice(0,200))
  assert.ok(res.body.inventory&&Array.isArray(res.body.inventory.docs),'inventory.docs present')
  assert.ok(res.body.inventory.docs.some(d=>d.path==='README.md'),'README inventory doc discovered')
  assert.ok(Array.isArray(res.body.inventory.buildEntries)&&Array.isArray(res.body.inventory.testEntries),'build/test entries arrays')
  assert.ok(res.body.inventory.ads&&typeof res.body.inventory.ads.present==='boolean','ads capability reported')
  assert.ok(Array.isArray(res.body.candidates),'candidates list present')
  assert.equal(res.body.hasAds,false,'fixture repo has no ADS')
  assert.ok(!res.raw.includes(localRepo.dir),'response must never leak absolute local workspace path')
  assert.equal(res.body.bindingState,'BOUND')

  // Unapproved rootRef alias refused (never touches arbitrary directory).
  const badRoot=await api(app.origin,'POST','/api/v1/continuity/inventory',{cookie:proj.cookie,csrf:proj.csrf,body:{...scope,rootRef:'not-approved-root'}})
  assert.equal(badRoot.status,422)
  assert.equal(badRoot.body.error.code,'ROOT_NOT_APPROVED')
  // Path-like rootRef rejected (no arbitrary filesystem path accepted).
  const pathRoot=await api(app.origin,'POST','/api/v1/continuity/inventory',{cookie:proj.cookie,csrf:proj.csrf,body:{...scope,rootRef:'C:/Windows'}})
  assert.equal(pathRoot.status,422)
  // Cross-repo scope refused on bound project.
  const cross=await api(app.origin,'POST','/api/v1/continuity/inventory',{cookie:proj.cookie,csrf:proj.csrf,body:{...scope,repoId:'other-repo',rootRef:'ws-main'}})
  assert.ok(cross.status===422)
  // Untrusted Origin refused.
  const badOrigin=await api(app.origin,'POST','/api/v1/continuity/inventory',{headers:{origin:'http://evil.invalid'},cookie:proj.cookie,csrf:proj.csrf,body:scope})
  assert.equal(badOrigin.status,403)
  // Anonymous refused (401/403).
  const anon=await api(app.origin,'POST','/api/v1/continuity/inventory',{body:scope})
  assert.ok(anon.status===401||anon.status===403,'anonymous inventory must be refused, got '+anon.status)
})

test('B1 default registerRoutes feedback persists across real Store close/reopen and fresh registerRoutes (RED before Fix B)',async t=>{
  const work=tempDir(t,'c12-fb-default-')
  const dir=join(work,'db')
  const workspacePath=()=>null
  let app=await launchHost({directory:dir,mode:'init',workspacePath})
  const proj=await setupProject(app,makeLocalGitRepo(t))

  const scope={projectId:proj.projectId,versionId:proj.versionId,repoId:'r1',ref:'main'}
  const postFb=async(cookie,csrf,ev)=>api(app.origin,'POST','/api/v1/continuity/feedback',{cookie,csrf,body:{...scope,outcome:ev.outcome,evidenceId:ev.evidenceId,reason:ev.reason}})
  for(const [i,outcome] of ['success','failure','correction'].entries()){
    const r=await postFb(proj.cookie,proj.csrf,{outcome,evidenceId:'ev-default-fb-'+i,reason:'默认组合反馈持久化测试 '+i})
    assert.equal(r.status,200,'feedback POST failed: '+r.status+' '+r.raw.slice(0,200))
  }
  const sum1=await api(app.origin,'GET',`/api/v1/continuity/feedback?projectId=${proj.projectId}&versionId=${proj.versionId}&repoId=r1&ref=main`,{cookie:proj.cookie})
  assert.equal(sum1.status,200)
  assert.equal(sum1.body.total,3)
  await app.stop()

  // Reopen Store and mount a brand-new default registerRoutes composition (fresh WeakMap if memory-backed).
  app=await launchHost({directory:dir,mode:'open',workspacePath})
  t.after(()=>app.stop())
  const sum2=await api(app.origin,'GET',`/api/v1/continuity/feedback?projectId=${proj.projectId}&versionId=${proj.versionId}&repoId=r1&ref=main`,{cookie:proj.cookie})
  assert.equal(sum2.status,200)
  assert.equal(sum2.body.total,3,'default composition feedback must survive Store close/reopen via Store port, got total='+sum2.body?.total)
})

test('B2 default registerRoutes next reads passive lease facts from the same Store (RED before Fix B)',async t=>{
  const localRepo=makeLocalGitRepo(t)
  const work=tempDir(t,'c12-next-default-')
  const app=await launchHost({directory:join(work,'db'),mode:'init',workspacePath:()=>localRepo.dir})
  t.after(()=>app.stop())
  const proj=await setupProject(app,localRepo)
  const scope={projectId:proj.projectId,versionId:proj.versionId,repoId:'r1',ref:'main'}
  const l=await api(app.origin,'POST','/api/v1/continuity/preview',{cookie:proj.cookie,csrf:proj.csrf,body:{...scope,github:false,local:{alias:'ws-main',read:true},revision:0}})
  assert.equal(l.status,200,l.raw.slice(0,200))
  const p=l.body
  const ap=await api(app.origin,'POST','/api/v1/continuity/apply',{cookie:proj.cookie,csrf:proj.csrf,body:{...scope,previewId:p.previewId,sourceDigest:p.sourceDigest,expectedRevision:p.expectedRevision,requestId:'c12-def-next-seed',decisions:[]}})
  assert.equal(ap.status,200,ap.raw.slice(0,200))

  // Acquire a REAL active claim lease via claims service on the same Store.
  const fake=seedGitHubFake()
  const claims=createClaims({
    store:app.db,clock:{now:()=>new Date().toISOString()},ids:{next:()=>randomUUID()},log:{write:()=>{}},
    projects:sqlitePorts(app.db).projects,repositories:sqlitePorts(app.db).repositories,
    github:createGithub(fake.transport),owner:{hostId:'host-def-next',processId:44001,incarnationNonce:'nonce-def'},liveness:{probe:async()=>'alive'},
  })
  const tk={projectId:proj.projectId,versionId:proj.versionId,phase:'implementation',taskId:'T_LEASED_C12'}
  const req={commandId:randomUUID(),requestId:randomUUID(),attemptNo:1,expectedRevision:0,key:tk,native:null,head:{repoId:'r1',ref:'main',commit:fake.state.refs['heads/main']},writeSet:['src/leased-by-c12.ts']}
  // Seed attempt-like known head? assessReadiness may need claim readiness facts — if not ready, insert lease rows directly via Store transact? Prefer real acquireLease; fallback direct claims/claim_leases rows matching schema if readiness refuses.
  const ready=await claims.assessReadiness(proj.accountId,req)
  let leased=false
  if(ready.ready){
    req.expectedRevision=ready.verdict.revision
    const lease=await claims.acquireLease(proj.accountId,req)
    leased=lease?.state==='HELD'
  }
  assert.equal(leased,true,'precondition: real active lease acquired on Store (writeSet path src/leased-by-c12.ts): '+JSON.stringify(ready).slice(0,250))

  const nx=await api(app.origin,'POST','/api/v1/continuity/next',{cookie:proj.cookie,csrf:proj.csrf,body:{projectId:proj.projectId,versionId:proj.versionId,intent:{kind:'continue_next'},lang:'zh'}})
  assert.equal(nx.status,200,nx.raw.slice(0,200))
  assert.equal(nx.body.readOnly,true)
  assert.equal(nx.body.dispatched,false)
  assert.equal(nx.body.executed,false)
  assert.ok(nx.body.schedule,'next must include schedule summary from Store passive facts')
  assert.ok(nx.body.schedule.leases.active>=1,'default next must read passive active leases from same Store (expected >=1, got '+nx.body.schedule.leases.active+')')
})
