// R8.1 C06 composition-root verification under CONTROLLED TEST STAGING.
// Coordinator decision: stage.mjs's own RUNTIME_GATE and pnpm dependency layout results are recorded
// separately (outside this test command) as FAIL / ENV_BLOCKED with raw logs. The staging below is
// explicitly labelled controlled test staging and is NEVER reported as "actual installation entry PASS".
// It replicates stage.mjs's file layout with fresh inodes + integrity.json pin so the unmodified staged
// start.mjs integrity, cutover, Store and HTTP routes all execute for real; plus real staged start.mjs
// CLI child processes that load the staged native addon directly without module-resolution hooks.
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {
  copyFileSync,mkdirSync,mkdtempSync,rmSync,readFileSync,readdirSync,realpathSync,writeFileSync,existsSync,constants,lstatSync,
} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname,sep} from 'node:path'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {createFetchTransport} from '../../../../../apps/tally-host/src/adapters/github/transport.ts'
import {REPO,tempDir,makeLocalGitRepo,seedGitHubFake,serveGithubHttp,freePort} from './fixtures.mjs'

const repoRoot=fileURLToPath(new URL('../../../../../',import.meta.url))
const lifecycleFiles=['start.mjs','integrity.mjs','local-host.mjs','start-local.ps1','status-local.ps1','stop-local.ps1','restart-local.ps1']

function copyFreshDir(from,to,filter=()=>true){
  const realFrom=realpathSync(from)
  mkdirSync(to,{recursive:true})
  for(const name of readdirSync(realFrom)){
    const src=join(realFrom,name),dst=join(to,name)
    const st=lstatSync(src)
    if(st.isDirectory())copyFreshDir(src,dst,filter)
    else if(st.isFile()&&filter(src)){
      mkdirSync(dirname(dst),{recursive:true})
      copyFileSync(src,dst,constants.COPYFILE_EXCL)
    }
  }
}

function copyProductionClosure(out){
  const nmRoot=join(repoRoot,'apps/tally-host/node_modules')
  const pnpmDir=join(nmRoot,'.pnpm')
  const index=new Map()
  const addCandidate=(pkgDir,name)=>{
    const pj=join(pkgDir,'package.json')
    if(!existsSync(pj))return
    try{
      const j=JSON.parse(readFileSync(pj,'utf8'))
      if(j.name===name&&!index.has(name))index.set(name,realpathSync(pkgDir))
    }catch{}
  }
  if(existsSync(pnpmDir)){
    for(const entry of readdirSync(pnpmDir)){
      const sub=join(pnpmDir,entry,'node_modules')
      if(!existsSync(sub))continue
      for(const n1 of readdirSync(sub)){
        const d1=join(sub,n1)
        if(!lstatSync(d1).isDirectory()&&!lstatSync(d1).isSymbolicLink())continue
        if(n1.startsWith('@')){
          for(const n2 of readdirSync(d1))addCandidate(join(d1,n2),n1+'/'+n2)
        }else addCandidate(d1,n1)
      }
    }
  }
  const basenameOf=p=>p.split(/[\\/]/).at(-1)
  const lookupDep=(fromRoot,name)=>{
    let cur=fromRoot
    for(let i=0;i<20;i++){
      for(const cand of [join(cur,'node_modules',...name.split('/')),...(basenameOf(cur)==='node_modules'?[join(cur,...name.split('/'))]:[])]){
        const pj=join(cand,'package.json')
        if(existsSync(pj)){try{const j=JSON.parse(readFileSync(pj,'utf8'));if(j.name===name)return realpathSync(cand)}catch{}}
      }
      const up=dirname(cur)
      if(up===cur)break
      cur=up
    }
    return index.get(name)
  }
  const queue=[['@kaicreator/domain-harness',null]]
  const done=new Set()
  while(queue.length){
    const [name,fromRoot]=queue.shift()
    if(done.has(name))continue
    done.add(name)
    const root=lookupDep(fromRoot??nmRoot,name)
    if(!root)continue
    copyFreshDir(root,join(out,'node_modules',...name.split('/')))
    const manifest=JSON.parse(readFileSync(join(root,'package.json'),'utf8'))
    for(const dep of Object.keys({...(manifest.dependencies??{}),...(manifest.optionalDependencies??{})}))
      if(!done.has(dep))queue.push([dep,root])
  }
  // Verify sqlite native addon binary exists inside staged closure.
  const stack=[join(out,'node_modules')],found=[]
  while(stack.length){
    const dir=stack.pop()
    for(const n of readdirSync(dir)){
      const f=join(dir,n)
      if(lstatSync(f).isDirectory())stack.push(f)
      else if(n.endsWith('.node'))found.push(f)
    }
  }
  assert.ok(found.length>0,'staged native .node binary present inside staged node_modules')
}

async function buildControlledStage(){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'c06-controlled-stage-')))
  const out=join(root,'install'),webTmp=join(root,'web-build')
  const {buildWeb}=await import(pathToFileURL(join(repoRoot,'scripts/v220/package/build.mjs')).href)
  await buildWeb(webTmp)
  copyFreshDir(webTmp,join(out,'web'),src=>/\.(html|css|js|svg)$/.test(src))

  const simulationAcceptance=join(repoRoot,'apps/tally-host/src/simulation-project/host-acceptance/orders-csv.test.mjs')
  for(const pkg of ['apps/tally-host','packages/tally-engineering-business','packages/tally-contracts','packages/tally-software-business','packages/tally-data-business','packages/tally-model-business','packages/tally-research-business']){
    const srcRoot=join(repoRoot,pkg,'src'),dstRoot=join(out,pkg,'src')
    copyFreshDir(srcRoot,dstRoot,src=>{
      if(src===simulationAcceptance)return true
      if(src.startsWith(join(repoRoot,'apps/tally-host/src/elements/r8')+sep)&&src.endsWith('.mjs'))return true
      if(src.startsWith(join(repoRoot,'apps/tally-host/src/specialization')+sep)&&src.endsWith('.py'))return true
      if(src===join(repoRoot,'apps/tally-host/src/integrations/r7/agent/candidate.mjs'))return true
      if(src.startsWith(join(repoRoot,'apps/tally-host/src/elements/r4')+sep)&&/\.(mjs|json|md)$/.test(src))return true
      if(src.endsWith('.test.ts'))return false
      if(src.endsWith('.ts'))return true
      const norm=src.replaceAll('\\','/')
      return norm.includes('/packages/tally-engineering-business/src/knowledge/import/sources/')&&/\.(json|tsv)$/.test(src)
    })
  }
  copyFileSync(join(repoRoot,'packages/tally-engineering-business/v220.ts'),join(out,'packages/tally-engineering-business/v220.ts'))
  writeFileSync(join(out,'packages/tally-engineering-business/package.json'),JSON.stringify({
    name:'@kaicreator/tally-engineering-business',private:true,type:'module',
    exports:{'.':'./v220.ts','./v220':'./v220.ts','./knowledge/import':'./src/knowledge/import/index.ts'},
  }))
  copyProductionClosure(out)

  const codeDir=join(out,'scripts/v220/package')
  mkdirSync(codeDir,{recursive:true})
  for(const name of lifecycleFiles)copyFileSync(join(repoRoot,'scripts/v220/package',name),join(codeDir,name))
  writeFileSync(join(out,'package.json'),JSON.stringify({name:'tally-v220-local',version:'2.2.0',type:'module',private:true,engines:{node:'24.x'}}))
  const integrity=await import(pathToFileURL(join(codeDir,'integrity.mjs')).href)
  const data=integrity.inventory(out)
  const pin=integrity.hash(data)
  writeFileSync(join(out,'integrity.json'),data,{flag:'wx'})
  integrity.verify(out,pin)
  return {root,out,pin}
}

let stagePromise=null
function controlledStage(t){
  if(!stagePromise)stagePromise=buildControlledStage()
  return stagePromise
}

async function startStaged({out,pin,mode,location,port,provide}){
  const {startInstalled}=await import(pathToFileURL(join(out,'scripts/v220/package/start.mjs')).href)
  return startInstalled({mode,location,port,pin},provide)
}

test('controlled test staging: integrity pin enforced and unmodified stage.mjs gate status verified separately',{timeout:180000},async t=>{
  const s=await controlledStage(t)
  // Tamper check on staged tree is still enforced by unmodified integrity.mjs verify().
  const marker=join(s.out,'web','index.html')
  const original=readFileSync(marker)
  writeFileSync(marker,'tampered')
  const {verify}=await import(pathToFileURL(join(s.out,'scripts/v220/package/integrity.mjs')).href)
  assert.throws(()=>verify(s.out,s.pin),/UNVERIFIED_PACKAGE/)
  writeFileSync(marker,original)
  assert.doesNotThrow(()=>verify(s.out,s.pin))
  t.diagnostic('Controlled test staging integrity OK (this is NOT a stage.mjs PASS claim).')
})

test('controlled test staging: startInstalled composition root with real ports, restart, CSRF, binding and offline capability reporting',{timeout:180000},async t=>{
  const s=await controlledStage(t)
  const work=realpathSync(mkdtempSync(join(tmpdir(),'c06-ctrl-run-')))
  const location=join(work,'data')
  const port=await freePort()
  const localRepo=makeLocalGitRepo(t)
  const fake=seedGitHubFake()
  const ghHttp=await serveGithubHttp(fake)
  t.after(()=>ghHttp.close())

  const workspacePath=(repoId,rootRef)=>repoId==='r1'&&rootRef==='ws-main'?localRepo.dir:null
  const provide=()=>({
    workspacePath,
    githubTransport:createFetchTransport({baseUrl:ghHttp.origin,authorization:async()=>null}),
  })

  let app=await startStaged({out:s.out,pin:s.pin,mode:'init',location,port:String(port),provide})
  await app.stop()

  const stagedLoad=rel=>import(pathToFileURL(join(s.out,'apps/tally-host/src',rel)).href)
  const {openKnown}=await stagedLoad('storage/index.ts')
  const {withCutover}=await stagedLoad('routes/index.ts')
  const {CUTOVER,readState}=await stagedLoad('cutover/index.ts')
  const migs=withCutover(CUTOVER)
  assert.ok(migs.some(m=>m.id==='continuity/1'))
  const opened=openKnown({directory:location,evidenceDirectory:location+'.continuity',namespace:'tally',migrations:migs})
  assert.equal(opened.kind,'opened',JSON.stringify(opened))
  opened.store.transact(opened.store.snapshot().revision,tx=>{
    tx.run('INSERT INTO repositories(repo_id,name) VALUES(?,?)',['r1',REPO])
    tx.run('INSERT INTO approved_roots(repo_id,root_ref,label) VALUES(?,?,?)',['r1','ws-main','ws-main'])
    return true
  })
  assert.equal(readState(opened.store).mode,'ACTIVE')
  opened.store.close()

  app=await startStaged({out:s.out,pin:s.pin,mode:'open',location,port:String(port),provide})
  let closed=false
  const stopApp=async()=>{if(closed)return;closed=true;await app.stop()}
  t.after(async()=>{await stopApp();rmSync(work,{recursive:true,force:true})})
  const origin=app.origin
  let cookie='',csrf=''
  const headers=(extra={})=>({origin,'content-type':'application/json','connection':'close',...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...extra})
  const call=async(method,path,body,extraHeaders)=>{
    try{
      const r=await fetch(origin+'/api/v1/'+path,{method,headers:extraHeaders??headers(),...(body!==undefined?{body:JSON.stringify(body)}:{})})
      const text=await r.text()
      let json=null;try{json=text?JSON.parse(text):null}catch{json=text}
      return {status:r.status,body:json,raw:text}
    }catch(e){
      throw new Error('HTTP call failed '+method+' '+path+' origin='+origin+' cause='+String(e?.cause?.message??e?.cause??e),{cause:e})
    }
  }

  const login=await fetch(origin+'/api/v1/session',{method:'POST',headers:{origin,'content-type':'application/json','connection':'close'},body:JSON.stringify({name:'installed',password:'password-123',firstRun:true})})
  assert.equal(login.status,200)
  cookie=login.headers.get('set-cookie').split(';')[0]
  csrf=(await login.json()).session.csrfToken

  const pRes=await call('POST','projects',{schemaVersion:1,action:'createProject',commandId:crypto.randomUUID(),expectedRevision:0,scope:{kind:'GLOBAL'},payload:{name:'Controlled Continuity'}})
  assert.equal(pRes.status,202,pRes.raw)
  const projectId=pRes.body.evidenceRefs[0]
  const vRes=await call('POST',`projects/${projectId}/versions`,{schemaVersion:1,action:'createVersion',commandId:crypto.randomUUID(),expectedRevision:0,scope:{kind:'PROJECT',projectId,versionId:null},payload:{canonicalVersion:'v2.2.0'}})
  assert.equal(vRes.status,202,vRes.raw)
  const versionId=vRes.body.evidenceRefs[0]
  const bRes=await call('POST',`projects/${projectId}/bindings`,{schemaVersion:1,action:'bindProject',commandId:crypto.randomUUID(),expectedRevision:1,scope:{kind:'PROJECT',projectId,versionId:null},payload:{repoId:'r1',rootRef:'ws-main',executor:'local-codex',environment:'local'}})
  assert.equal(bRes.status,202,bRes.raw)
  const scope={projectId,versionId,repoId:'r1',ref:'main'}

  const preview=await call('POST','continuity/preview',{...scope,revision:0,sources:[{kind:'githubRef',repository:REPO,ref:'main'}],local:{alias:'ws-main',read:true}})
  assert.equal(preview.status,200,preview.raw)
  assert.ok(preview.body.previewId&&preview.body.sourceDigest)

  const noCsrf=await call('POST','continuity/apply',{...scope,previewId:preview.body.previewId,sourceDigest:preview.body.sourceDigest,expectedRevision:0,requestId:'no-csrf',decisions:[]},headers({'x-csrf-token':''}))
  assert.equal(noCsrf.status,403)

  const apply1=await call('POST','continuity/apply',{...scope,previewId:preview.body.previewId,sourceDigest:preview.body.sourceDigest,expectedRevision:0,requestId:'installed-apply-1',decisions:[]})
  assert.equal(apply1.status,200,apply1.raw)
  assert.equal(apply1.body.revision,1)

  // Graceful stop + open restart of controlled staged Host.
  closed=true
  await app.stop()
  closed=false
  app=await startStaged({out:s.out,pin:s.pin,mode:'open',location,port:String(port),provide})
  const state1=await call('GET','continuity/state?'+new URLSearchParams(scope))
  assert.equal(state1.status,200,state1.raw)
  assert.deepEqual(state1.body,apply1.body)
  const replay=await call('POST','continuity/apply',{...scope,previewId:preview.body.previewId,sourceDigest:preview.body.sourceDigest,expectedRevision:0,requestId:'installed-apply-1',decisions:[]})
  assert.equal(replay.status,200,replay.raw)
  assert.deepEqual(replay.body,apply1.body)
  const receipt=await call('GET','continuity/apply?'+new URLSearchParams({projectId,versionId,requestId:'installed-apply-1'}))
  assert.equal(receipt.status,200)
  assert.deepEqual(receipt.body.snapshot,apply1.body)

  // Explicit capability boundary errors: unapproved alias refused before filesystem access, unknown task handoff 404.
  const badAlias=await call('POST','continuity/preview',{...scope,revision:1,local:{alias:'not-approved-root',read:true}})
  assert.equal(badAlias.status,422,badAlias.raw)
  assert.equal(badAlias.body?.error?.code,'ROOT_NOT_APPROVED')
  const missingTask=await call('POST','continuity/handoff',{scope,taskKey:{projectId,versionId,phase:'implementation',taskId:'NO_SUCH_TASK'},revision:1,requestId:'ho-missing-task',mode:'execute'})
  assert.equal(missingTask.status,404,missingTask.raw)

  // Offline GitHub after prior snapshot: diagnostics explicit, unverified offline apply refused, Snapshot preserved.
  await ghHttp.close()
  const offlinePreview=await call('POST','continuity/preview',{...scope,revision:1,sources:[{kind:'githubRef',repository:REPO,ref:'main'}]})
  assert.ok(offlinePreview.status===200||offlinePreview.status===422,offlinePreview.raw)
  if(offlinePreview.status===200){
    assert.ok(offlinePreview.body.gaps.length>0,'offline source gap reported in Proposal gaps')
    const offlineApply=await call('POST','continuity/apply',{...scope,previewId:offlinePreview.body.previewId,sourceDigest:offlinePreview.body.sourceDigest,expectedRevision:1,requestId:'offline-apply',decisions:[]})
    assert.ok(offlineApply.status===503||offlineApply.status===409,'unverified offline source apply refused: '+offlineApply.raw)
  }
  const afterOffline=await call('GET','continuity/state?'+new URLSearchParams(scope))
  assert.deepEqual(afterOffline.body,apply1.body,'offline refusal never overwrote confirmed Snapshot')
})

test('controlled test staging: staged start.mjs CLI child process loads staged native addon and survives real process restart',{timeout:120000},async t=>{
  const s=await controlledStage(t)
  // Stage is built in a separate test above or shared promise; make sure build finished and this test's cwd is outside repo.
  const work=tempDir(t,'c06-cli-stage-')
  const location=join(work,'data')
  const entry=join(s.out,'scripts/v220/package/start.mjs')
  const pin=s.pin
  let child=null
  t.after(async()=>{await forceStopChild()})

  async function launch(mode,port){
    child=spawn(process.execPath,[entry,mode,location,String(port),pin],{
      cwd:work,env:{...process.env},stdio:['pipe','pipe','pipe'],windowsHide:true,
    })
    const current=child
    let stderrTail=''
    current.stderr.setEncoding('utf8')
    current.stderr.on('data',c=>{stderrTail=(stderrTail+c).slice(-4000)})
    const lines=createInterface({input:current.stdout})
    const ready=await Promise.race([
      lines[Symbol.asyncIterator]().next(),
      new Promise((_,rej)=>setTimeout(()=>rej(new Error('CLI_READY_TIMEOUT '+stderrTail)),60000)),
    ])
    lines.close()
    assert.ok(ready.value,'staged CLI exited before ready: '+stderrTail)
    const parsed=JSON.parse(ready.value)
    assert.equal(parsed.pin,pin)
    return parsed.origin
  }
  async function forceStopChild(){
    if(!child)return
    const current=child
    child=null
    if(current.exitCode!==null||current.signalCode!==null)return
    const exited=once(current,'exit')
    try{current.stdin.end()}catch{}
    await Promise.race([
      exited,
      new Promise(resolve=>setTimeout(()=>{try{current.kill('SIGKILL')}catch{};resolve(null)},8000)),
    ])
  }
  async function stopChild(){
    if(!child)return
    const current=child
    child=null
    const exited=once(current,'exit')
    current.stdin.end()
    const timer=setTimeout(()=>{try{current.kill('SIGKILL')}catch{}},10000)
    const [code]=await exited
    clearTimeout(timer)
    assert.equal(code,0,'staged CLI graceful exit code '+code)
  }

  const port1=Number(await freePort())
  const origin1=await launch('init',port1)
  const base1=origin1+'/api/v1/'
  const login1=await fetch(base1+'session',{method:'POST',headers:{origin:origin1,'content-type':'application/json'},body:JSON.stringify({name:'cliuser',password:'password-123',firstRun:true})})
  assert.equal(login1.status,200)
  const cookie=login1.headers.get('set-cookie').split(';')[0],csrf=(await login1.json()).session.csrfToken
  const H={origin:origin1,cookie,'x-csrf-token':csrf,'content-type':'application/json'}
  const post1=async(p,b)=>{const r=await fetch(base1+p,{method:'POST',headers:H,body:JSON.stringify(b)});return {status:r.status,body:await r.json()}}

  // Create project/version via real staged HTTP routes, then preview+apply receipt material that needs no external network.
  const pRes=await post1('projects',{schemaVersion:1,action:'createProject',commandId:crypto.randomUUID(),expectedRevision:0,scope:{kind:'GLOBAL'},payload:{name:'CLI Continuity'}})
  assert.equal(pRes.status,202,JSON.stringify(pRes.body))
  const projectId=pRes.body.evidenceRefs[0]
  const vRes=await post1(`projects/${projectId}/versions`,{schemaVersion:1,action:'createVersion',commandId:crypto.randomUUID(),expectedRevision:0,scope:{kind:'PROJECT',projectId,versionId:null},payload:{canonicalVersion:'v2.2.0'}})
  assert.equal(vRes.status,202,JSON.stringify(vRes.body))
  const versionId=vRes.body.evidenceRefs[0]
  // Bind repository row directly is unavailable over HTTP for repositories; apply a receipt preview with explicit
  // binding requirement verified when unbound (409 BINDING_REQUIRED), proving staged Store/continuity wiring is live.
  const shaH='1'.repeat(40),shaT='2'.repeat(40)
  const rcpt=await post1('continuity/receipt',{projectId,versionId,repoId:'r1',ref:'main',requestId:'cli-rcpt-1',receipt:{sourceSha:shaH,treeSha:shaT,checks:[]}})
  assert.ok([200,422].includes(rcpt.status),'receipt endpoint responded: '+JSON.stringify(rcpt.body).slice(0,200))
  if(rcpt.status===200){
    const p=rcpt.body.proposal
    const ap=await post1('continuity/apply',{projectId,versionId,repoId:'r1',ref:'main',previewId:p.previewId,sourceDigest:p.sourceDigest,expectedRevision:p.expectedRevision,requestId:'cli-unbound-apply',decisions:p.conflicts.map(c=>({sourceId:String(c.sourceId),action:'EXCLUDE'}))})
    assert.equal(ap.status,409,'unbound project apply refused explicitly via staged route: '+JSON.stringify(ap.body))
    assert.match(ap.body.error.code,/BINDING/)
  }
  // State route returns explicit uninitialized status on staged CLI Host, survives restart on another port.
  const st1=await fetch(base1+'continuity/state?'+new URLSearchParams({projectId,versionId,repoId:'r1',ref:'main'}),{headers:{cookie}})
  assert.equal(st1.status,200,await st1.clone().text())
  const before=await st1.json()
  assert.equal(before.initialized,false)

  await stopChild()
  const port2=Number(await freePort())
  const origin2=await launch('open',port2)
  const st2=await fetch(origin2+'/api/v1/continuity/state?'+new URLSearchParams({projectId,versionId,repoId:'r1',ref:'main'}),{headers:{cookie}})
  assert.equal(st2.status,200)
  assert.deepEqual(await st2.json(),before,'staged start.mjs CLI state survives real process exit and reopen')
  await stopChild()
  t.diagnostic('Staged CLI child processes loaded staged native addon from controlled staged tree and reopened cleanly.')
})
