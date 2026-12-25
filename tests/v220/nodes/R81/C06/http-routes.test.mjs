import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {createNew,openKnown} from '../../../../../apps/tally-host/src/storage/index.ts'
import {registerRoutes,withCutover} from '../../../../../apps/tally-host/src/routes/index.ts'
import {serveWeb} from '../../../../../apps/tally-host/src/routes/http.ts'
import {CUTOVER,initialize,readState} from '../../../../../apps/tally-host/src/cutover/index.ts'
import {writer} from '../../../../../apps/tally-host/src/cutover/index.ts'
import {createFetchTransport} from '../../../../../apps/tally-host/src/adapters/github/transport.ts'
import {parseProposal,parseSnapshot,parseHandoff} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {unwrapHandoffValue,createHttpHandoffPorts} from '../../../../../apps/tally-web/src/features/v220/task-detail/handoff.ts'
import {unwrapReceiptPreview,createHttpReceiptPorts} from '../../../../../packages/tally-engineering-business/src/continuity/report.ts'
import {REPO,GH_H1,GH_T1,tempDir,freePort,makeLocalGitRepo,seedGitHubFake,serveGithubHttp,seedRegistry,taskKey,hex64} from './fixtures.mjs'

async function launchHost(t,{directory,migrations,mode='open',workspacePath,githubTransport}){
  const port=await freePort()
  const origin='http://127.0.0.1:'+port
  let db
  if(mode==='init'){
    const created=createNew({directory,namespace:'tally',migrations})
    assert.equal(created.kind,'opened')
    db=created.store
    initialize(db,'c'.repeat(64))
  }else{
    const opened=openKnown({directory,namespace:'tally',migrations})
    assert.equal(opened.kind,'opened',JSON.stringify(opened))
    db=opened.store
  }
  seedRegistry(db,{repoId:'r1',rootRef:'ws-main'})
  const gen=readState(db)
  const fenced=writer(db,gen)
  const host=registerRoutes(fenced,{origin,workspacePath,...(githubTransport?{githubTransport}:{})})
  const server=serveWeb(host)
  server.listen(Number(port),'127.0.0.1')
  await once(server,'listening')
  const stop=async()=>{try{await new Promise(r=>{server.close(()=>r());server.closeAllConnections?.()})}catch{};try{db.close()}catch{}}
  t.after(async()=>{await stop()})
  return {origin,host,server,db,stop}
}

async function loginHttp(origin,name='owner',firstRun=false){
  const r=await fetch(origin+'/api/v1/session',{
    method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify(firstRun?{name,password:'password-123',firstRun:true}:{name,password:'password-123'}),
  })
  assert.equal(r.status,200,await r.clone().text())
  const data=await r.json()
  const cookie=r.headers.get('set-cookie').split(';')[0]
  const csrf=data.session.csrfToken
  const authHeaders={cookie,origin,'x-csrf-token':csrf,'content-type':'application/json'}
  const fetchLike=async(url,init={})=>{
    const u=new URL(url,origin)
    const headers={...(init.headers??{}),cookie,origin}
    const res=await fetch(u.href,{method:init.method??'GET',headers,body:init.body})
    return {status:res.status,text:()=>res.text()}
  }
  return {cookie,csrf,accountId:data.session.accountId,authHeaders,fetchLike}
}

async function httpJson(url,init){
  const r=await fetch(url,init)
  const text=await r.text()
  let body=null
  try{body=text?JSON.parse(text):null}catch{body=text}
  return {status:r.status,body,raw:text}
}

test('registerRoutes mounts all C06 continuity endpoints with /api/v1 paths including C07 next',async t=>{
  const dir=tempDir(t,'c06-http-reg-')
  const {host}=await launchHost(t,{directory:dir,migrations:withCutover(CUTOVER),mode:'init',workspacePath:()=>null})
  const keys=host.routes.map(r=>r.method+' '+r.path)
  for(const expected of [
    'POST /api/v1/continuity/preview',
    'POST /api/v1/continuity/apply',
    'GET /api/v1/continuity/state',
    'POST /api/v1/continuity/handoff',
    'GET /api/v1/continuity/handoff',
    'POST /api/v1/continuity/receipt',
    'GET /api/v1/continuity/receipt',
    'POST /api/v1/continuity/restore',
    'GET /api/v1/continuity/apply',
  ])assert.ok(keys.includes(expected),'missing route '+expected+'; got '+keys.join(', '))
  assert.ok(keys.includes('POST /api/v1/continuity/next'),'POST /api/v1/continuity/next is mounted for C07')
})

test('real HTTP serveWeb + registerRoutes run session/CSRF, project bind, preview/apply/state/handoff/receipt/restore and receipt lookup',async t=>{
  const dir=tempDir(t,'c06-http-e2e-')
  const localRepo=makeLocalGitRepo(t)
  const fake=seedGitHubFake()
  const ghHttp=await serveGithubHttp(fake)
  t.after(()=>ghHttp.close())
  const workspacePath=(repoId,rootRef)=>repoId==='r1'&&rootRef==='ws-main'?localRepo.dir:null
  const githubTransport=createFetchTransport({baseUrl:ghHttp.origin,authorization:async()=>null})
  const location=dir+'/data'
  const app1=await launchHost(t,{directory:location,migrations:withCutover(CUTOVER),mode:'init',workspacePath,githubTransport})
  const origin=app1.origin
  const auth=await loginHttp(origin,'owner',true)
  const H=auth.authHeaders
  const post=(path,body,headers=H)=>httpJson(origin+'/api/v1/'+path,{method:'POST',headers,body:JSON.stringify(body)})
  const get=(path,headers=H)=>httpJson(origin+'/api/v1/'+path,{method:'GET',headers})

  // Negative auth / CSRF / origin checks over real HTTP before creating project.
  assert.equal((await get('continuity/state?projectId=p&versionId=v&repoId=r1&ref=main',{origin})).status,401)
  const projectBody={schemaVersion:1,action:'createProject',commandId:randomUUID(),expectedRevision:0,scope:{kind:'GLOBAL'},payload:{name:'Continuity HTTP Project'}}
  const createdP=await post('projects',projectBody)
  assert.equal(createdP.status,202,createdP.raw)
  const projectId=createdP.body.evidenceRefs[0]
  const createdV=await post(`projects/${projectId}/versions`,{schemaVersion:1,action:'createVersion',commandId:randomUUID(),expectedRevision:0,scope:{kind:'PROJECT',projectId,versionId:null},payload:{canonicalVersion:'v2.2.0'}})
  assert.equal(createdV.status,202,createdV.raw)
  const versionId=createdV.body.evidenceRefs[0]
  const bound=await post(`projects/${projectId}/bindings`,{
    schemaVersion:1,action:'bindProject',commandId:randomUUID(),expectedRevision:1,
    scope:{kind:'PROJECT',projectId,versionId:null},payload:{repoId:'r1',rootRef:'ws-main',executor:'local-codex',environment:'local'},
  })
  assert.equal(bound.status,202,bound.raw)

  const scope={projectId,versionId,repoId:'r1',ref:'main'}
  const tk=taskKey('T1','implementation',projectId,versionId)
  // Record a real task attempt row so existing TaskIndex finds the task for handoff resolution.
  const attempt={
    schemaVersion:1,attemptId:'att-c06-http-1',requestId:'req-c06-http-1',attemptNo:1,claim:'clm-c06-http-1',
    target:{kind:'TASK',key:tk},
    executor:{mode:'ci',adapterId:'local-ci',capabilities:['unit'],writeSet:['src/alpha.ts']},
    profileId:'prof-c06-1',profileRevision:1,policyRevision:1,inputDigest:hex64('attempt-input'),workspace:'ws-c06-1',
    startedAt:'2026-12-25T11:00:00.000Z',endedAt:'2026-12-25T11:05:00.000Z',exitCode:0,outputs:[],
  }
  app1.db.transact(app1.db.snapshot().revision,tx=>{
    tx.run('INSERT INTO attempts(attempt_id,request_id,attempt_no,subject,project_id,version_id,phase,task_id,finished,record,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [attempt.attemptId,attempt.requestId,attempt.attemptNo,auth.accountId,projectId,versionId,'implementation','T1',1,JSON.stringify(attempt),attempt.startedAt])
    return true
  })

  // Handoff via real Web client HTTP port against production route.
  const handoffPorts=createHttpHandoffPorts({fetchLike:auth.fetchLike,csrfToken:auth.csrf})
  const createdH=await handoffPorts.create({scope,taskKey:tk,revision:0,requestId:'ho-http-1',mode:'execute',lang:'zh-CN'})
  const unwrappedH=unwrapHandoffValue(createdH)
  assert.ok(unwrappedH.handoff,'Web handoff adapter unwraps Host response: '+JSON.stringify(createdH).slice(0,300))
  assert.equal(parseHandoff(unwrappedH.handoff).ok,true)
  const readBack=await handoffPorts.read({handoffId:unwrappedH.handoff.handoffId})
  assert.equal(unwrapHandoffValue(readBack).handoff?.handoffId,unwrappedH.handoff.handoffId)

  // Handoff requestId conflict preserved over HTTP.
  const hoConflict=await post('continuity/handoff',{scope,taskKey:tk,revision:0,requestId:'ho-http-1',mode:'review',lang:'zh-CN'})
  assert.equal(hoConflict.status,409)
  assert.ok(hoConflict.body?.error?.code,'Refusal body keeps standard error envelope')

  // Preview -> state unchanged -> apply -> state equals Snapshot.
  const prev=await post('continuity/preview',{...scope,revision:0,sources:[{kind:'githubRef',repository:REPO,ref:'main'},{kind:'issue',number:7,repository:REPO}],local:{alias:'ws-main',read:true}})
  assert.equal(prev.status,200,prev.raw)
  assert.equal(parseProposal(prev.body).ok,true,prev.raw.slice(0,300))
  const stateBefore=await get('continuity/state?'+new URLSearchParams({...scope}))
  assert.equal(stateBefore.status,200)
  assert.equal(stateBefore.body.initialized,false)

  const apply1=await post('continuity/apply',{...scope,previewId:prev.body.previewId,sourceDigest:prev.body.sourceDigest,expectedRevision:prev.body.expectedRevision,requestId:'apply-http-1',decisions:[]})
  assert.equal(apply1.status,200,apply1.raw)
  assert.equal(parseSnapshot(apply1.body).ok,true,apply1.raw.slice(0,300))
  assert.equal(apply1.body.revision,1)
  const stateAfter=await get('continuity/state?'+new URLSearchParams({...scope}))
  assert.deepEqual(stateAfter.body,apply1.body)

  // Concurrency over real HTTP: two parallel confirms of next revision with different requestIds.
  const prev2=await post('continuity/preview',{...scope,revision:1,local:{alias:'ws-main',read:true}})
  assert.equal(prev2.status,200)
  const pair=await Promise.all([
    post('continuity/apply',{...scope,previewId:prev2.body.previewId,sourceDigest:prev2.body.sourceDigest,expectedRevision:1,requestId:'http-concurrent-a',decisions:[]}),
    post('continuity/apply',{...scope,previewId:prev2.body.previewId,sourceDigest:prev2.body.sourceDigest,expectedRevision:1,requestId:'http-concurrent-b',decisions:[]}),
  ])
  assert.deepEqual(pair.map(x=>x.status).sort(),[200,409],'two concurrent HTTP confirms commit once: '+JSON.stringify(pair.map(x=>x.body)))

  // C05 receipt via Web client ports and clue list via GET continuity/receipt.
  const receiptPorts=createHttpReceiptPorts({fetchLike:auth.fetchLike,csrfToken:auth.csrf})
  const receiptRaw=await receiptPorts.submit({...scope,handoffId:unwrappedH.handoff.handoffId,text:'回交报告：部分完成，verify:unit FAIL',requestId:'rcpt-http-1'})
  const unwrappedR=unwrapReceiptPreview(receiptRaw)
  assert.ok(unwrappedR.proposal,'Web receipt adapter unwraps proposal from Host receipt route')
  const clues=await receiptPorts.listClues({...scope})
  assert.ok(Array.isArray(clues.clues),'GET continuity/receipt returns clue list for C05 client')

  // Apply C05 receipt preview with explicit human EXCLUDE decisions for any remaining conflicts.
  const applyReceipt=await post('continuity/apply',{
    ...scope,previewId:unwrappedR.proposal.previewId,sourceDigest:unwrappedR.proposal.sourceDigest,
    expectedRevision:unwrappedR.proposal.expectedRevision,requestId:'rcpt-apply-http-1',
    decisions:unwrappedR.proposal.conflicts.map(c=>({sourceId:String(c.sourceId),action:'EXCLUDE'})),
  })
  assert.equal(applyReceipt.status,200,applyReceipt.raw)
  const curRev=applyReceipt.body.revision
  assert.ok(curRev>=3)

  // Restore target revision 1 into a new version, never rewriting remote or history.
  const restored=await post('continuity/restore',{...scope,targetRevision:1,expectedRevision:curRev,requestId:'restore-http-1'})
  assert.equal(restored.status,200,restored.raw)
  assert.equal(restored.body.revision,curRev+1)
  assert.equal(restored.body.previousRevision,curRev)

  // Receipt lookup after commit ("提交后掉线可查回执").
  const receiptLookup=await get('continuity/apply?'+new URLSearchParams({projectId,versionId,requestId:'apply-http-1'}))
  assert.equal(receiptLookup.status,200,receiptLookup.raw)
  assert.equal(receiptLookup.body.snapshot.revision,1)
  assert.equal(receiptLookup.body.requestId,'apply-http-1')

  // Full HTTP Host restart on new port: persisted session cookie + Snapshot + receipt survive, same requestId replays original.
  await app1.stop()
  const app2=await launchHost(t,{directory:location,migrations:withCutover(CUTOVER),mode:'open',workspacePath,githubTransport})
  const stateRestart=await httpJson(app2.origin+'/api/v1/continuity/state?'+new URLSearchParams({...scope}),{headers:{cookie:auth.cookie}})
  assert.equal(stateRestart.status,200,stateRestart.raw)
  assert.equal(stateRestart.body.revision,restored.body.revision)
  assert.deepEqual(stateRestart.body,restored.body)
  const replayAfterRestart=await httpJson(app2.origin+'/api/v1/continuity/apply',{
    method:'POST',
    headers:{cookie:auth.cookie,origin:app2.origin,'x-csrf-token':auth.csrf,'content-type':'application/json'},
    body:JSON.stringify({...scope,previewId:prev.body.previewId,sourceDigest:prev.body.sourceDigest,expectedRevision:0,requestId:'apply-http-1',decisions:[]}),
  })
  assert.equal(replayAfterRestart.status,200,replayAfterRestart.raw)
  assert.deepEqual(replayAfterRestart.body,apply1.body,'original requestId receipt replays identically after process/HTTP restart and binding unchanged')

  assert.ok(ghHttp.paths.length>0,'github reads went over real loopback HTTP transport')
})
