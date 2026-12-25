// R8.1 C12 (#780) shared staged journey context for J01–J14.
// Staged Host runs staged start.mjs startInstalled from actual stage.mjs output (pin verified).
// Loopback HTTP GitHub server serves fake transport and is explicitly labelled simulated transport.
import {createServer} from 'node:http'
import {once} from 'node:events'
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {REPO_ROOT,sha256,git,authedClient,loginHttp,writeJson,writeText} from './common.mjs'
import {
  withStoppedStore,seedRepositoriesAndRoots,seedAccountsWithGrants,seedPlanGraphs,buildPlanGraph,
  makeMultiWorkflowsProvider,startStagedInProcess,createProjectVersionBound,applyProposal,
} from './staged-harness.mjs'

const SEP='|'
const k2=(a,b)=>a+SEP+b
export const wsKey=(rid,rr)=>k2(rid,rr)
export const pvKey=(pid,vid)=>k2(pid,vid)

export function makeGitRepo(parent,name,files){
  const dir=join(parent,name)
  mkdirSync(dir,{recursive:true})
  git(dir,['init','-b','main'])
  git(dir,['config','user.name','C12 Fixture'])
  git(dir,['config','user.email','c12@fixture.example'])
  for(const [rel,content] of Object.entries(files)){
    mkdirSync(join(dir,...rel.split('/').slice(0,-1)),{recursive:true})
    writeFileSync(join(dir,...rel.split('/')),content)
  }
  git(dir,['add','.'])
  git(dir,['commit','-m','feat: initial fixture commit'])
  return {dir,head:()=>git(dir,['rev-parse','HEAD']),tree:()=>git(dir,['rev-parse','HEAD^{tree}'])}
}

export async function startLoopbackGithub(fake){
  const calls=[]
  const server=createServer(async(req,res)=>{
    const u=new URL(req.url||'/','http://127.0.0.1')
    calls.push({method:req.method||'GET',path:u.pathname+u.search})
    try{
      const ans=await fake.transport(u.pathname+u.search)
      res.writeHead(ans.status,{'content-type':'application/json',...(ans.headers||{})})
      res.end(ans.body)
    }catch{
      res.writeHead(500,{'content-type':'application/json'})
      res.end(JSON.stringify({message:'loopback fake error'}))
    }
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  return {
    origin,calls,server,
    resetCalls(){calls.length=0},
    nonGetCalls(){return calls.filter(c=>c.method!=='GET')},
    close:()=>new Promise(r=>server.close(()=>r())),
  }
}

export function makeEvidenceWriter(evidenceDir,extraSecrets=[]){
  const rel=(name)=>'evidence/'+name.replaceAll('\\','/')
  return {
    dir:evidenceDir,rel,
    json(name,data){writeJson(join(evidenceDir,...name.split('/')),data,extraSecrets);return rel(name)},
    text(name,txt){writeText(join(evidenceDir,...name.split('/')),txt,extraSecrets);return rel(name)},
  }
}

export async function buildJContext({out,pin,workDir,evidenceDir,seedFake}){
  const ctxWork=join(workDir,'j-context')
  mkdirSync(ctxWork,{recursive:true})
  const gitRoot=join(ctxWork,'repos')
  mkdirSync(gitRoot,{recursive:true})

  const gitA=makeGitRepo(gitRoot,'git-a',{'src/a.ts':'export const a = 1\n','src/a2.ts':'export const a2 = 2\n','docs/guide.md':'# Guide\n'})
  const gitB=makeGitRepo(gitRoot,'git-b',{'src/b-only.ts':'export const bOnly = 1\n','README.md':'# Repo B marker B_ONLY_REPO\n'})
  const gitDirty=makeGitRepo(gitRoot,'git-dirty',{'src/d.ts':'export const d = 1\n'})
  writeFileSync(join(gitDirty.dir,'src/d.ts'),'export const d = 2 // uncommitted dirty change\n')
  writeFileSync(join(gitDirty.dir,'untracked.txt'),'untracked content\n')
  const gitSameA=makeGitRepo(gitRoot,'git-same-a',{'src/same.ts':'export const tag = "SAME_A_MARK"\n','README.md':'# Same Name Repo A\n','package.json':'{"name":"same-a","scripts":{"build":"node -e 1","test":"node --test"}}\n'})
  const gitSameB=makeGitRepo(gitRoot,'git-same-b',{'src/other.ts':'export const tag = "SAME_B_MARK"\n'})

  const fake=seedFake
  fake.state.refs['heads/main']=gitA.head()
  fake.state.refs['heads/dev']=gitA.head()
  if(!fake.state.commits[gitA.head()])fake.addCommit(gitA.head(),gitA.tree(),'A local commit',[], '2026-12-25T08:00:00Z')
  const gh=await startLoopbackGithub(fake)

  const dataDir=join(ctxWork,'data')
  let h=await startStagedInProcess({out,pin,mode:'init',location:dataDir})
  await h.stop()

  const repoDefs=[
    {repoId:'r1',name:'acme/widgets',roots:[{rootRef:'ws-main',label:'ws-main'},{rootRef:'ws-dirty',label:'ws-dirty'}]},
    {repoId:'r2',name:'acme/other',roots:[{rootRef:'ws-r2',label:'ws-r2'}]},
    {repoId:'r-same-a',name:'acme/same-name',roots:[{rootRef:'ws-same-a',label:'ws-same-a'}]},
    {repoId:'r-same-b',name:'acme/same-name',roots:[{rootRef:'ws-same-b',label:'ws-same-b'}]},
  ]
  await withStoppedStore(out,dataDir,store=>{seedRepositoriesAndRoots(store,repoDefs)})

  const workspaceMap=new Map([
    [wsKey('r1','ws-main'),gitA.dir],
    [wsKey('r1','ws-dirty'),gitDirty.dir],
    [wsKey('r2','ws-r2'),gitB.dir],
    [wsKey('r-same-a','ws-same-a'),gitSameA.dir],
    [wsKey('r-same-b','ws-same-b'),gitSameB.dir],
  ])
  const workspacePath=(rid,rr)=>workspaceMap.get(wsKey(rid,rr))||null
  const {createFetchTransport}=await import(pathToFileURL(join(REPO_ROOT,'apps/tally-host/src/adapters/github/transport.ts')).href)
  const ghTransport=createFetchTransport({baseUrl:gh.origin,timeoutMs:10000,authorization:async()=>null})
  const liveEvidence={items:[]}
  const projectMeta=new Map()

  const makeProvide=()=>{
    const entries=[...projectMeta.values()].map(e=>({projectId:e.projectId,versionId:e.versionId,headSha:gitA.head(),repo:'acme/widgets'}))
    return {
      githubTransport:ghTransport,
      workspacePath,
      workflows:makeMultiWorkflowsProvider(entries,{repo:'acme/widgets',repoIdNum:101}),
      continuityEvidence:async()=>liveEvidence.items,
    }
  }

  h=await startStagedInProcess({out,pin,mode:'open',location:dataDir,provide:makeProvide()})
  const loginAlice=await loginHttp(h.origin,'alice','password-123',true)
  let owner=authedClient({origin:h.origin,cookie:loginAlice.cookie,csrf:loginAlice.csrf})
  const mkProj=async(name,repoId,rootRef,versions=['v2.2.0'])=>{
    const r=await createProjectVersionBound(owner,{projectName:name,canonicalVersion:versions[0],repoId,rootRef})
    const outObj={projectId:r.projectId,versionId:r.versionId,repoId,ref:'main',extraVersions:[]}
    for(const cv of versions.slice(1)){
      const list=await owner.get('/api/v1/projects')
      const row=(list.body?.data||[]).find(x=>x.projectId===outObj.projectId)
      const v=await owner.post(`/api/v1/projects/${outObj.projectId}/versions`,{schemaVersion:1,action:'createVersion',commandId:randomUUID(),expectedRevision:row?.revision??1,scope:{kind:'PROJECT',projectId:outObj.projectId,versionId:null},payload:{canonicalVersion:cv}})
      if(v.status===202||v.status===200)outObj.extraVersions.push(v.body.evidenceRefs[0])
    }
    return outObj
  }
  const PA=await mkProj('J Project Alpha','r1','ws-main',['v2.2.0','v2.2.1'])
  const PB=await mkProj('J Project Beta','r2','ws-r2')
  const PC=await mkProj('J Project Gamma Uninit','r1','ws-main')
  const PSameA=await mkProj('J Same Repo Name Scope A','r-same-a','ws-same-a')
  const PSameB=await mkProj('J Same Repo Name Scope B','r-same-b','ws-same-b')
  const PRo=await mkProj('J ReadOnly Project','r1','ws-main')
  await h.stop()

  const metaEntries=[
    {projectId:PA.projectId,versionId:PA.versionId,tasks:[{taskId:'T_A_ONLY',goal:'Alpha task T_A_ONLY',criteria:['c-a1'],writeSet:['src/a.ts']},{taskId:'T_A_TWO',goal:'Alpha task T_A_TWO',criteria:['c-a2'],writeSet:['src/a2.ts']}]},
    {projectId:PB.projectId,versionId:PB.versionId,tasks:[{taskId:'T_B_ONLY',goal:'Beta only task T_B_ONLY',criteria:['c-b1'],writeSet:['src/b-only.ts']}]},
    {projectId:PC.projectId,versionId:PC.versionId,tasks:[{taskId:'T_C_ITEM',goal:'Gamma C task',criteria:['c-c1'],writeSet:['src/c.ts']}]},
    {projectId:PSameA.projectId,versionId:PSameA.versionId,tasks:[{taskId:'T_SAME_A',goal:'Same A',criteria:['c-sa'],writeSet:['src/same.ts']}]},
    {projectId:PSameB.projectId,versionId:PSameB.versionId,tasks:[{taskId:'T_SAME_B',goal:'Same B',criteria:['c-sb'],writeSet:['src/other.ts']}]},
    {projectId:PRo.projectId,versionId:PRo.versionId,tasks:[{taskId:'T_RO_ITEM',goal:'ReadOnly item',criteria:['c-ro'],writeSet:['src/a.ts']}]},
  ]
  for(const e of metaEntries)projectMeta.set(pvKey(e.projectId,e.versionId),e)

  const bobAccountId='acct-bob-c12',eveAccountId='acct-eve-c12'
  await withStoppedStore(out,dataDir,(store,a)=>{
    seedPlanGraphs(store,a.v220.digest,metaEntries.map(e=>buildPlanGraph({projectId:e.projectId,versionId:e.versionId,tasks:e.tasks,repoIdNum:101,digest:a.v220.digest})))
    seedAccountsWithGrants(store,a,[
      {accountId:bobAccountId,name:'bob',password:'password-123',roles:[],grants:[{projectId:PB.projectId,access:'read'},{projectId:PC.projectId,access:'write'}]},
      {accountId:eveAccountId,name:'eve',password:'password-123',roles:[],grants:[]},
    ])
  })

  const clients={owner:null,bob:null,eve:null}
  const refreshClients=async()=>{
    clients.owner=await freshClient(h.origin,'alice','password-123')
    clients.bob=await freshClient(h.origin,'bob','password-123')
    clients.eve=await freshClient(h.origin,'eve','password-123')
  }
  h=await startStagedInProcess({out,pin,mode:'open',location:dataDir,provide:makeProvide()})
  await refreshClients()

  const ctx={
    out,pin,dataDir,workDir:ctxWork,evidenceDir,
    gitA,gitB,gitDirty,gitSameA,gitSameB,
    fake,gh,ghTransport,workspaceMap,workspacePath,liveEvidence,makeProvide,
    get h(){return h},
    get owner(){return clients.owner},
    get bob(){return clients.bob},
    get eve(){return clients.eve},
    aliceAccountId:loginAlice.accountId,bobAccountId,eveAccountId,
    projects:{PA,PB,PC,PSameA,PSameB,PRo},
    metaEntries,
    projectMeta,
    refreshClients,
    async restartInProcess(){
      const oldPort=h.port
      await h.stop()
      h=await startStagedInProcess({out,pin,mode:'open',location:dataDir,provide:makeProvide()})
      await refreshClients()
      return {oldPort,newPort:h.port,origin:h.origin}
    },
    async seedStoreWhileStopped(fn){
      await h.stop();h=null
      let ret
      try{ret=await withStoppedStore(out,dataDir,fn)}finally{
        h=await startStagedInProcess({out,pin,mode:'open',location:dataDir,provide:makeProvide()})
        await refreshClients()
      }
      return {ret,origin:h.origin}
    },
    async stop(){if(h){await h.stop();h=null}},
    async startAgain(){if(!h){h=await startStagedInProcess({out,pin,mode:'open',location:dataDir,provide:makeProvide()});await refreshClients()}return h},
    async close(){
      try{if(h)await h.stop()}catch{}
      await gh.close()
    },
  }
  return ctx
}

async function freshClient(origin,name,password){
  const l=await loginHttp(origin,name,password,false)
  if(l.status!==200)throw new Error('login failed for '+name+' status '+l.status+' '+JSON.stringify(l.body))
  return authedClient({origin,cookie:l.cookie,csrf:l.csrf,accountId:l.accountId})
}

export function seedAttemptSql(store,{projectId,versionId,taskId,accountId,exitCode=0,attemptNo=1}){
  const sN=Math.min(9,Math.max(0,attemptNo))
  const startedAt=`2026-12-25T09:0${sN}:00.000Z`
  const endedAt=exitCode===null?null:`2026-12-25T09:0${sN}:30.000Z`
  const attempt={
    schemaVersion:1,attemptId:`att-c12-${projectId}-${taskId}-${attemptNo}`,requestId:`req-c12-${projectId}-${taskId}-${attemptNo}`,attemptNo,
    claim:`clm-c12-${projectId}-${taskId}-${attemptNo}`,
    target:{kind:'TASK',key:{projectId,versionId,phase:'implementation',taskId}},
    executor:{mode:'ci',adapterId:'local-ci',capabilities:['unit'],writeSet:['src/'+taskId+'.ts']},
    profileId:'prof-c12',profileRevision:1,policyRevision:1,inputDigest:sha256('in-'+taskId),workspace:'ws-c12',
    startedAt,endedAt,exitCode,outputs:[],
  }
  store.transact(store.snapshot().revision,tx=>{
    tx.run('INSERT INTO attempts(attempt_id,request_id,attempt_no,subject,project_id,version_id,phase,task_id,finished,record,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [attempt.attemptId,attempt.requestId,attemptNo,accountId,projectId,versionId,'implementation',taskId,exitCode===null?0:1,JSON.stringify(attempt),startedAt])
    return true
  })
}

export async function applyHttpPreview(client,scope,previewInput,requestId){
  const pv=await client.post('/api/v1/continuity/preview',{...scope,...previewInput})
  if(pv.status!==200)throw new Error('HTTP preview failed '+pv.status+' '+pv.raw.slice(0,400))
  const conflicts=pv.body.conflicts||[]
  const decisions=conflicts.map(c=>({sourceId:String(c.sourceId),action:'EXCLUDE',reason:'exclude conflict in C12 test setup'}))
  const ap=await applyProposal(client,scope,pv.body,requestId,decisions)
  if(ap.status!==200)throw new Error('HTTP apply failed '+ap.status+' '+ap.raw.slice(0,400))
  return {proposal:pv.body,snapshot:ap.body}
}
