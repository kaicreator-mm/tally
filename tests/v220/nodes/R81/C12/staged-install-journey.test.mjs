// R8.1 C12 (#780) offline staged-install journey tests over REAL stage.mjs output only.
// Never uses controlled/mock staging. Uses local temp Git and loopback/receipt sources only (no external GitHub network).
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync,spawn} from 'node:child_process'
import {mkdtempSync,realpathSync,existsSync,lstatSync,cpSync,writeFileSync,rmSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {randomUUID} from 'node:crypto'

import {startStagedChild,withStoppedStore,seedRepositoriesAndRoots,startStagedInProcess,createProjectVersionBound,applyProposal,stateQuery} from '../../../journeys/r81/lib/staged-harness.mjs'
import {makeGitRepo,seedAttemptSql} from '../../../journeys/r81/lib/j-context.mjs'
import {runCliAsync,McpStdioClient,parseMcpToolResult} from '../../../journeys/r81/lib/mcp-client.mjs'

const repoRoot=fileURLToPath(new URL('../../../../../',import.meta.url))
const CHROME=process.env.CHROMIUM_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'
const sha256=async(buf)=>(await import('node:crypto')).createHash('sha256').update(buf).digest('hex')

let stagePromise=null
function actualStage(){
  if(stagePromise)return stagePromise
  stagePromise=(async()=>{
    const parent=realpathSync(mkdtempSync(join(realpathSync(tmpdir()),'c12-actual-stage-')))
    const out=join(parent,'install')
    const r=spawnSync(process.execPath,[join(repoRoot,'scripts/v220/package/stage.mjs'),out],{cwd:repoRoot,encoding:'utf8',timeout:240000,windowsHide:true})
    assert.equal(r.status,0,'actual stage.mjs must PASS, stderr='+r.stderr.slice(-600))
    const info=JSON.parse(r.stdout.trim().split(/\r?\n/).at(-1))
    assert.ok(info.pin&&info.files>0)
    for(const name of ['@kaicreator/domain-harness','@photostructure/sqlite','node-addon-api','node-gyp-build','yaml']){
      const st=lstatSync(join(out,'node_modules',...name.split('/')))
      assert.ok(st.isDirectory()&&!st.isSymbolicLink(),name+' must be REAL_DIRECTORY in staged OUT')
    }
    return {out,pin:info.pin,files:info.files,rootParent:parent}
  })()
  return stagePromise
}

test('actual stage.mjs PASS and staged start.mjs CLI child init/open/reopen + integrity drift refusal',async t=>{
  const s=await actualStage(t)
  assert.ok(existsSync(join(s.out,'web','index.html')))
  const dataDir=join(s.rootParent,'cli-data')
  const c1=await startStagedChild({out:s.out,pin:s.pin,mode:'init',dataDir})
  const web=await fetch(c1.origin+'/app/')
  assert.equal(web.status,200)
  assert.match(await web.text(),/\/app\/assets\//)
  const login=await fetch(c1.origin+'/api/v1/session',{method:'POST',headers:{origin:c1.origin,'content-type':'application/json'},body:JSON.stringify({name:'stageuser',password:'password-123',firstRun:true})})
  assert.equal(login.status,200)
  const cookie=login.headers.get('set-cookie').split(';')[0],csrf=(await login.json()).session.csrfToken
  const p=await fetch(c1.origin+'/api/v1/projects',{method:'POST',headers:{origin:c1.origin,cookie,'x-csrf-token':csrf,'content-type':'application/json'},body:JSON.stringify({schemaVersion:1,action:'createProject',commandId:randomUUID(),expectedRevision:0,scope:{kind:'GLOBAL'},payload:{name:'Actual Stage Project'}})})
  assert.equal(p.status,202)
  const ex1=await c1.stop()
  assert.equal(ex1.code,0)

  const c2=await startStagedChild({out:s.out,pin:s.pin,mode:'open',dataDir})
  try{
    const back=await fetch(c2.origin+'/api/v1/projects',{headers:{cookie}})
    assert.equal(back.status,200)
    const names=(await back.json()).data.map(x=>x.name)
    assert.deepEqual(names,['Actual Stage Project'])
  }finally{
    const ex2=await c2.stop()
    assert.equal(ex2.code,0)
  }

  // Copy only staged runtime files to tamper? Copy whole staged tree to test tamper refusal via unmodified start.mjs.
  const tamperOut=join(s.rootParent,'tamper-out')
  cpSync(s.out,tamperOut,{recursive:true})
  writeFileSync(join(tamperOut,'web','index.html'),'tampered')
  const bad=spawnSync(process.execPath,[join(tamperOut,'scripts/v220/package/start.mjs'),'open',dataDir,'43991',s.pin],{encoding:'utf8',timeout:60000,windowsHide:true})
  assert.notEqual(bad.status,0)
  assert.match(bad.stderr+bad.stdout,/UNVERIFIED_PACKAGE/)
})

test('unmodified tests/v220/journeys/browser.py passes in real Chrome against staged start.mjs child Host',async t=>{
  const s=await actualStage(t)
  const dataDir=join(realpathSync(mkdtempSync(join(realpathSync(tmpdir()),'c12-browser-host-'))),'data')
  const child=await startStagedChild({out:s.out,pin:s.pin,mode:'init',dataDir,cwd:dirname(dataDir)})
  try{
    const r=spawnSync('python',['-B',join(repoRoot,'tests/v220/journeys/browser.py')],{
      cwd:repoRoot,encoding:'utf8',timeout:180000,windowsHide:true,
      env:{...process.env,PYTHONIOENCODING:'utf-8',CHROMIUM_PATH:CHROME,TALLY_EMPTY_TEST_ORIGIN:child.origin},
    })
    assert.equal(r.status,0,'browser.py exit=' + r.status + '\n' + r.stdout.slice(-1200) + '\n' + r.stderr.slice(-1200))
    assert.match(r.stdout,/FIRST_RUN_PROJECT_VERSION_CHAT_REOPEN_OK/)
    assert.match(r.stdout,/PROJECT_INTAKE_DRAFT_OK/)
  }finally{
    const ex=await child.stop()
    assert.equal(ex.code,0)
  }
})

test('CLI subprocess and MCP stdio parity with Web HTTP and read-only MCP on staged Host (local git only, offline)',async t=>{
  const s=await actualStage(t)
  const work=realpathSync(mkdtempSync(join(realpathSync(tmpdir()),'c12-cli-mcp-')))
  const localGit=makeGitRepo(work,'local-worktree',{'src/local.ts':'export const localValue = 7\n'})
  const dataDir=join(work,'data')
  let h=await startStagedInProcess({out:s.out,pin:s.pin,mode:'init',location:dataDir})
  await h.stop()
  await withStoppedStore(s.out,dataDir,store=>{
    seedRepositoriesAndRoots(store,[{repoId:'r1',name:'local-staged-only',roots:[{rootRef:'ws-local',label:'ws-local'}]}])
  })
  const provide={workspacePath:()=>localGit.dir}
  h=await startStagedInProcess({out:s.out,pin:s.pin,mode:'open',location:dataDir,provide})
  const origin=h.origin
  try{
    const login=await fetch(origin+'/api/v1/session',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({name:'climcp',password:'password-123',firstRun:true})})
    assert.equal(login.status,200)
    const cookie=login.headers.get('set-cookie').split(';')[0],csrf=(await login.json()).session.csrfToken
    const auth={cookie,'x-csrf-token':csrf,origin,'content-type':'application/json','connection':'close'}
    const call=async(m,p,b)=>{const r=await fetch(origin+'/api/v1/'+p,{method:m,headers:auth,...(b!==undefined?{body:JSON.stringify(b)}:{})});return {status:r.status,body:await r.json()}}
    const httpFull=async(m,fullPath,b)=>{const r=await fetch(origin+fullPath,{method:m,headers:auth,...(b!==undefined?{body:JSON.stringify(b)}:{})});return {status:r.status,body:await r.json()}}
    const pvRes=await call('POST','projects',{schemaVersion:1,action:'createProject',commandId:randomUUID(),expectedRevision:0,scope:{kind:'GLOBAL'},payload:{name:'CLI MCP Staged'}})
    assert.equal(pvRes.status,202,'createProject failed '+JSON.stringify(pvRes.body))
    const projectId=pvRes.body.evidenceRefs[0]
    const vRes=await call('POST',`projects/${projectId}/versions`,{schemaVersion:1,action:'createVersion',commandId:randomUUID(),expectedRevision:0,scope:{kind:'PROJECT',projectId,versionId:null},payload:{canonicalVersion:'v2.2.0'}})
    assert.equal(vRes.status,202,'createVersion failed '+JSON.stringify(vRes.body))
    const versionId=vRes.body.evidenceRefs[0]
    const bRes=await call('POST',`projects/${projectId}/bindings`,{schemaVersion:1,action:'bindProject',commandId:randomUUID(),expectedRevision:1,scope:{kind:'PROJECT',projectId,versionId:null},payload:{repoId:'r1',rootRef:'ws-local',executor:'local-codex',environment:'local'}})
    assert.equal(bRes.status,202,'bind failed '+JSON.stringify(bRes.body))
    const scope={projectId,versionId,repoId:'r1',ref:'main'}
    const prev=await call('POST','continuity/preview',{...scope,github:false,local:{alias:'ws-local',read:true},revision:0})
    assert.equal(prev.status,200,JSON.stringify(prev.body).slice(0,300)+' list='+JSON.stringify(await (await fetch(origin+'/api/v1/projects',{headers:auth})).json())+' scope='+JSON.stringify(scope))
    const ap=await applyProposal({post:(p,b)=>httpFull('POST',p,b)},scope,prev.body,'c12-node-cli-apply-1',[])
    assert.equal(ap.status,200,JSON.stringify(ap.body).slice(0,300))

    // CLI child processes with credentials only in env.
    const env={TALLY_HOST_URL:origin,TALLY_SESSION_COOKIE:cookie,TALLY_CSRF_TOKEN:csrf}
    const stCli=await runCliAsync(['status','--project-id',projectId,'--version-id',versionId,'--repo-id','r1','--ref','main'],env)
    assert.equal(stCli.exitCode,0,'CLI status failed: '+stCli.stderr+stCli.stdout.slice(0,200))
    const stHttp=await call('GET','continuity/state?'+new URLSearchParams(scope))
    assert.deepEqual(stCli.json,stHttp.body)

    const pvCli=await runCliAsync(['preview','--project-id',projectId,'--version-id',versionId,'--repo-id','r1','--ref','main','--local-alias','ws-local','--github','false'],env)
    assert.equal(pvCli.exitCode,0,'CLI preview local failed: '+pvCli.stdout.slice(0,200)+' '+pvCli.stderr.slice(0,200))
    assert.ok(pvCli.json.previewId)
    const stAfterCli=await call('GET','continuity/state?'+new URLSearchParams(scope))
    assert.equal(stAfterCli.body.revision,ap.body.revision,'CLI preview must not apply')

    // MCP stdio child.
    const mcp=new McpStdioClient({url:origin,env:{TALLY_SESSION_COOKIE:cookie,TALLY_CSRF_TOKEN:csrf}})
    try{
      const init=await mcp.request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'c12-node-test',version:'1'}})
      assert.equal(init.result.protocolVersion,'2025-06-18')
      mcp.notify('notifications/initialized')
      const tl=await mcp.request('tools/list',{})
      assert.deepEqual((tl.result.tools||[]).map(x=>x.name).sort(),['handoff','next','status'])
      const mst=parseMcpToolResult(await mcp.request('tools/call',{name:'status',arguments:{projectId,versionId,repoId:'r1',ref:'main'}}))
      assert.equal(mst.isError,false)
      assert.deepEqual(mst.parsed,stHttp.body)
      const bad=await mcp.request('tools/call',{name:'dispatch',arguments:{}})
      assert.equal(bad.error.code,-32602)
      const ping=await mcp.request('ping',{})
      assert.deepEqual(ping.result,{})
      assert.equal(mcp.nonJsonLines.length,0)
    }finally{
      const ex=await mcp.close()
      assert.equal(ex?.code,0,'MCP stdio child clean exit on stdin EOF, got '+JSON.stringify(ex)+' stderr='+mcp.stderr.slice(-200))
    }

    // Cross-user isolation: second account without grant gets 404 and cannot write.
    await h.stop();h=null
    await withStoppedStore(s.out,dataDir,(store,a)=>{
      a.password.scryptHasher()
      const hash=a.password.scryptHasher().hash('password-123')
      store.transact(store.snapshot().revision,tx=>{
        tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(account_id) DO NOTHING',['u-outsider','outsider',hash,'[]',0,new Date().toISOString()])
        return true
      })
    })
    h=await startStagedInProcess({out:s.out,pin:s.pin,mode:'open',location:dataDir,provide})
    // Re-bind owner auth to the restarted Host origin (new port/origin check, fresh session cookie and CSRF token).
    const relog=await fetch(h.origin+'/api/v1/session',{method:'POST',headers:{origin:h.origin,'content-type':'application/json'},body:JSON.stringify({name:'climcp',password:'password-123'})})
    assert.equal(relog.status,200,'owner relogin after restart failed: '+relog.status)
    const newCookie=relog.headers.get('set-cookie').split(';')[0],newCsrf=(await relog.json()).session.csrfToken
    const auth2={cookie:newCookie,'x-csrf-token':newCsrf,origin:h.origin,'content-type':'application/json','connection':'close'}
    const ol=await fetch(h.origin+'/api/v1/session',{method:'POST',headers:{origin:h.origin,'content-type':'application/json'},body:JSON.stringify({name:'outsider',password:'password-123'})})
    assert.equal(ol.status,200)
    const oCookie=ol.headers.get('set-cookie').split(';')[0]
    const oState=await fetch(h.origin+'/api/v1/continuity/state?'+new URLSearchParams(scope),{headers:{cookie:oCookie}})
    assert.equal(oState.status,404)
    const oList=await fetch(h.origin+'/api/v1/projects',{headers:{cookie:oCookie}})
    assert.equal((await oList.json()).data.length,0)

    // Restore new revision preserves prior apply receipt.
    const pv2=await fetch(h.origin+'/api/v1/continuity/preview',{method:'POST',headers:auth2,body:JSON.stringify({...scope,github:false,local:{alias:'ws-local',read:true},revision:ap.body.revision})})
    const p2=await pv2.json()
    assert.equal(pv2.status,200,'post-restart preview failed: '+JSON.stringify(p2).slice(0,300))
    const ap2=await fetch(h.origin+'/api/v1/continuity/apply',{method:'POST',headers:auth2,body:JSON.stringify({...scope,previewId:p2.previewId,sourceDigest:p2.sourceDigest,expectedRevision:p2.expectedRevision,requestId:'c12-node-apply-2',decisions:[]})})
    assert.equal(ap2.status,200,'post-restart apply failed: '+(await ap2.clone().text()).slice(0,300))
    const restore=await fetch(h.origin+'/api/v1/continuity/restore',{method:'POST',headers:auth2,body:JSON.stringify({...scope,targetRevision:1,expectedRevision:2,requestId:'c12-node-restore-1'})})
    assert.equal(restore.status,200,await restore.clone().text())
    const rBody=await restore.json()
    assert.equal(rBody.revision,3)
    assert.equal(rBody.previousRevision,2)
    const oldRcpt=await fetch(h.origin+'/api/v1/continuity/apply?'+new URLSearchParams({projectId,versionId,requestId:'c12-node-cli-apply-1'}),{headers:auth2})
    assert.equal(oldRcpt.status,200)
    assert.equal((await oldRcpt.json()).snapshot.revision,1)
  }finally{
    await h?.stop()
  }
})
