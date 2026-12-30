// Installed production Web/Host with a real external model and synthetic GitHub data only.
import assert from 'node:assert/strict'
import {execFileSync,spawn,spawnSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {freePort,seedRegistry,seedProject,seedGitHubFake,GH_H1,REPO,taskKey,hex64} from '../R81/C06/fixtures.mjs'

assert(process.env.DEEPSEEK_API_KEY,'BLOCKED_DEEPSEEK_API_KEY_REQUIRED')
const childMode=process.argv[2]==='--child'
assert(childMode?process.argv.length===7:process.argv.length===2,'Unsupported test option')
if(childMode){
 const [,root,dest,location,pin]=process.argv.slice(2)
 const load=path=>import(pathToFileURL(join(dest,path)).href)
 const [{startInstalled},{openKnown},{withCutover},{CUTOVER}]=await Promise.all([
  load('scripts/v220/package/start.mjs'),load('apps/tally-host/src/storage/index.ts'),
  load('apps/tally-host/src/routes/index.ts'),load('apps/tally-host/src/cutover/index.ts')])
 const migrations=withCutover(CUTOVER),open=()=>openKnown({directory:location,evidenceDirectory:location+'.continuity',namespace:'tally',migrations})
 const model=process.env.TALLY_TEST_MODEL||'deepseek-flash',external=seedGitHubFake(),password=randomUUID()
 let app
 const start=async mode=>startInstalled({mode,location,pin,port:await freePort()},()=>({githubTransport:external.transport}))
 const stop=async()=>{if(app)await app.stop();app=null}
 try{
  app=await start('init')
  let origin=app.origin,headers={origin,'content-type':'application/json'}
  let session=await fetch(origin+'/api/v1/session',{method:'POST',headers,body:JSON.stringify({name:'owner',password,firstRun:true})})
  assert.equal(session.status,200)
  const owner=(await session.json()).session.accountId
  await stop()
  const seeded=open();assert.equal(seeded.kind,'opened')
  const store=seeded.store
  seedRegistry(store);seedProject(store,{owner})
  const a={schemaVersion:1,attemptId:'att-installed-chat',requestId:'req-installed-chat',attemptNo:1,claim:'clm-installed-chat',
   target:{kind:'TASK',key:taskKey()},executor:{mode:'ci',adapterId:'local-ci',capabilities:['unit'],writeSet:['src/a.ts']},
   profileId:'prof-installed-chat',profileRevision:1,policyRevision:1,inputDigest:hex64('installed-chat'),workspace:'ws-installed-chat',
   startedAt:'2026-12-25T11:00:00.000Z',endedAt:'2026-12-25T11:05:00.000Z',exitCode:1,outputs:[]}
  assert.equal(store.transact(store.snapshot().revision,tx=>tx.run(
   'INSERT INTO attempts(attempt_id,request_id,attempt_no,subject,project_id,version_id,phase,task_id,finished,record,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
   [a.attemptId,a.requestId,1,owner,'p1','v1','implementation','T1',1,JSON.stringify(a),a.startedAt])).kind,'applied')
  store.close()
  app=await start('open');origin=app.origin;headers={origin,'content-type':'application/json'}
  session=await fetch(origin+'/api/v1/session',{method:'POST',headers,body:JSON.stringify({name:'owner',password})})
  assert.equal(session.status,200)
  headers.cookie=session.headers.get('set-cookie').split(';')[0]
  headers['x-csrf-token']=(await session.json()).session.csrfToken
  async function post(path,data){
   const r=await fetch(origin+'/api/v1/'+path,{method:'POST',headers,body:JSON.stringify(data)})
   const body=await r.json();assert(r.ok,path+' '+r.status+' '+body.error?.code)
   return body
  }
  const scope={projectId:'p1',versionId:'v1',repoId:'r1',ref:'main'}
  const cfg={projectId:'@services',kind:'LLM',alias:'deepseek',url:'https://api.deepseek.com',model,revision:0}
  const probe=await post('shared/check',cfg);assert(probe.passed,'BLOCKED_MODEL_PROBE')
  await post('shared/services',{...cfg,checkId:probe.checkId})
  const prev=await post('continuity/preview',{...scope,revision:0,sources:[{kind:'githubRef',repository:REPO,ref:'main'}]})
  await post('continuity/apply',{...scope,previewId:prev.previewId,sourceDigest:prev.sourceDigest,expectedRevision:prev.expectedRevision,requestId:'apply-installed-chat',decisions:[]})
  const child=spawn(process.env.R91_PYTHON||(process.platform==='win32'?'python':'python3'),
   [fileURLToPath(new URL('chat.py',import.meta.url)),origin,GH_H1],
   {env:Object.fromEntries(Object.entries(process.env).filter(([k])=>k.toUpperCase()!=='DEEPSEEK_API_KEY')),stdio:['pipe','inherit','inherit']})
  child.stdin.end(password)
  const exit=await new Promise(resolve=>child.once('exit',resolve))
  assert.equal(exit,0)
  await stop()
  const reopened=open();assert.equal(reopened.kind,'opened')
  const records=reopened.store.select('SELECT record FROM handoff_dialog ORDER BY rev',[],4).map(r=>JSON.parse(r.record))
  reopened.store.close()
  assert.deepEqual(records.map(r=>[r.revision,r.confirmed]),[[1,false],[2,false],[3,true]])
  assert(records[0].evidence.issues.length>0)
  assert.deepEqual(records[2].evidence.issues,[])
  assert.deepEqual(records[2].evidence.keys,[taskKey()])
  const receipt={result:'PASS',model:'LIVE_MODEL',github:'FIXTURE_GITHUB',installed:true,revisions:[1,2,3],confirmed:true,followUpRecovered:true}
  console.log('R91_INSTALLED_LIVE_CHAT_PASS',JSON.stringify(receipt))
  if(process.env.TALLY_CHAT_EVIDENCE)writeFileSync(process.env.TALLY_CHAT_EVIDENCE,JSON.stringify(receipt,null,2)+'\n',{mode:0o600})
 }finally{await stop()}
}else{
 const root=mkdtempSync(join(realpathSync(tmpdir()),'r91-installed-chat-'))
 try{
  const dest=join(root,'install'),location=join(root,'db')
  const result=execFileSync(process.execPath,['scripts/v220/package/stage.mjs',dest],{encoding:'utf8'})
  const {pin}=JSON.parse(result.trim().split('\n').at(-1))
  const run=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--child',root,dest,location,pin],{stdio:'inherit',timeout:600000})
  if(run.error)throw run.error
  assert.equal(run.status,0,'installed live chat child failed')
 }finally{rmSync(root,{recursive:true,force:true,maxRetries:50,retryDelay:100})}
}
