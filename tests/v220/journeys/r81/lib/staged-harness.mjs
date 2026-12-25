// R8.1 C12 (#780) staged Host harness: drives ONLY real stage.mjs output (pin-verified) and staged start.mjs.
// Controlled/mock staging is never used. Seeding writes run only while the staged Host is stopped.
import {spawn} from 'node:child_process'
import {existsSync,lstatSync,writeFileSync,mkdirSync,realpathSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
import {REPO_ROOT,freePort,runProcess,cleanChildEnv,loginHttp,httpCall,authedClient} from './common.mjs'

const stagedCache=new Map()
export async function stagedApis(out){
  if(stagedCache.has(out))return stagedCache.get(out)
  const load=rel=>import(pathToFileURL(join(out,rel)).href)
  const [start,integrity,routes,cutover,storage,v220,password]=await Promise.all([
    load('scripts/v220/package/start.mjs'),
    load('scripts/v220/package/integrity.mjs'),
    load('apps/tally-host/src/routes/index.ts'),
    load('apps/tally-host/src/cutover/index.ts'),
    load('apps/tally-host/src/storage/index.ts'),
    load('packages/tally-engineering-business/v220.ts'),
    load('apps/tally-host/src/session/password.ts'),
  ])
  const apis={start,integrity,routes,cutover,storage,v220,password}
  stagedCache.set(out,apis)
  return apis
}

export function stageProduction(repoRoot,out,logDir){
  mkdirSync(logDir,{recursive:true})
  const t0=Date.now()
  const r=runProcess(process.execPath,[join(repoRoot,'scripts/v220/package/stage.mjs'),out],{
    cwd:repoRoot,timeoutMs:240000,env:cleanChildEnv(),
  })
  writeFileSync(join(logDir,'stage.stdout.log'),r.stdout,'utf8')
  writeFileSync(join(logDir,'stage.stderr.log'),r.stderr,'utf8')
  let info=null
  try{const last=r.stdout.trim().split(/\r?\n/).at(-1);info=JSON.parse(last)}catch{}
  const realDirs={}
  if(info&&existsSync(out)){
    for(const name of ['@kaicreator/domain-harness','@photostructure/sqlite','node-addon-api','node-gyp-build','yaml']){
      const p=join(out,'node_modules',...name.split('/'))
      const st=lstatSync(p)
      realDirs[name]={isDirectory:st.isDirectory(),isSymlink:st.isSymbolicLink(),realDirectory:st.isDirectory()&&!st.isSymbolicLink()}
    }
  }
  const result={command:r.command,exitCode:r.status,signal:r.signal,durationMs:Date.now()-t0,out,pin:info?.pin||null,files:info?.files||0,platform:info?.platform||null,arch:info?.arch||null,realDirs}
  if(r.status!==0||!result.pin)throw new Error('ACTUAL_STAGE_FAILED exit='+r.status+' stderr='+r.stderr.slice(-600))
  for(const [name,v] of Object.entries(realDirs))if(!v.realDirectory)throw new Error('STAGE_PACKAGE_NOT_REAL_DIRECTORY '+name)
  return result
}

export async function openStagedStore(out,dataDir){
  const a=await stagedApis(out)
  const migrations=a.routes.withCutover(a.cutover.CUTOVER)
  const res=a.storage.openKnown({directory:dataDir,evidenceDirectory:dataDir+'.continuity',namespace:'tally',migrations})
  if(res.kind!=='opened')throw new Error('STAGED_OPEN_KNOWN_FAILED '+JSON.stringify(res))
  return {store:res.store,apis:a}
}

// Must only be called while no staged Host process is running on dataDir.
export async function withStoppedStore(out,dataDir,fn){
  const {store,apis}=await openStagedStore(out,dataDir)
  try{return await fn(store,apis)}finally{store.close()}
}

export function seedRepositoriesAndRoots(store,entries){
  return store.transact(store.snapshot().revision,tx=>{
    for(const e of entries){
      tx.run('INSERT INTO repositories(repo_id,name) VALUES(?,?) ON CONFLICT(repo_id) DO UPDATE SET name=excluded.name',[e.repoId,e.name])
      for(const root of e.roots||[]){
        tx.run('INSERT INTO approved_roots(repo_id,root_ref,label) VALUES(?,?,?) ON CONFLICT(repo_id,root_ref) DO UPDATE SET label=excluded.label',[e.repoId,root.rootRef,root.label||root.rootRef])
      }
    }
    return true
  })
}

export function seedAccountsWithGrants(store,apis,accounts){
  const hasher=apis.password.scryptHasher()
  return store.transact(store.snapshot().revision,tx=>{
    for(const a of accounts){
      const hash=hasher.hash(a.password)
      tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(account_id) DO NOTHING',
        [a.accountId,a.name,hash,JSON.stringify(a.roles||[]),0,new Date().toISOString()])
      for(const g of a.grants||[]){
        tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?) ON CONFLICT(project_id,account_id) DO UPDATE SET access=excluded.access',[g.projectId,a.accountId,g.access])
      }
    }
    return true
  })
}

export function buildPlanGraph({projectId,versionId,phase='implementation',tasks,repoIdNum=101,digest}){
  const graph={
    projectId,versionId,phase,revision:1,policyRevision:1,upstreamDigests:[],
    nodes:tasks.map(t=>{
      const ph=t.phase||phase
      return {
        key:{projectId,versionId,phase:ph,taskId:t.taskId},rev:t.rev??1,goal:t.goal||t.title||t.taskId,
        dependsOn:(t.dependsOn||[]).map(d=>({projectId,versionId,phase:(typeof d==='object'&&d.phase)||ph,taskId:typeof d==='string'?d:d.taskId})),
        inputs:[],expected:t.expected||['out-'+t.taskId],criteria:t.criteria||[],
        executor:{mode:t.mode||'agent',adapterId:'codex',profileRevision:1,capabilities:t.capabilities||['code'],writeSet:t.writeSet||[]},
      }
    }),
  }
  const scopeKey=digest([repoIdNum,projectId,versionId,phase])
  const record={seq:1,graph,rules:{exit:'IT'},digest:digest(graph),context:digest(graph),inputs:digest(graph),author:'c12-seed',review:null,approval:null,frozen:false,impact:null}
  return {scopeKey,record,graph}
}

export function seedPlanGraphs(store,digest,graphs){
  return store.transact(store.snapshot().revision,tx=>{
    for(const g of graphs){
      tx.run('INSERT INTO plan_events(scope,seq,record) VALUES(?,?,?) ON CONFLICT(scope,seq) DO UPDATE SET record=excluded.record',[g.scopeKey,1,JSON.stringify(g.record)])
    }
    return true
  })
}

export function makeWorkflowsProvider({projectId,versionId,headSha,repo='local-workspace/c12-sample',repoIdNum=101,phases=['implementation']}){
  return c=>{
    if(!projectId||c.projectId!==projectId||(versionId&&c.versionId!==versionId)||!phases.includes(c.phase))return null
    const facts=()=>({
      ...c,head:headSha&&/^[a-f0-9]{40}$/i.test(headSha)?headSha:'1'.repeat(40),repo,repoId:repoIdNum,rights:['read','draft'],
      policyRevision:1,upstream:[],unresolved:[],active:[],later:[],qualified:false,mutationApproved:null,
    })
    return {phase:c.phase,rules:()=>({exit:'IT'}),planner:[facts,()=>({documents:[],proposals:[],blueprints:[]}),{}]}
  }
}

export async function startStagedInProcess({out,pin,mode,location,port,provide}){
  const a=await stagedApis(out)
  const p=port!==undefined?String(port):String(await freePort())
  const provideFn=provide===undefined?undefined:(typeof provide==='function'?provide:()=>provide)
  const app=await a.start.startInstalled({mode,location,port:p,pin},provideFn)
  let stopped=false
  return {
    origin:app.origin,port:Number(p),pin:app.pin,generation:app.generation,raw:app,
    stop:async()=>{if(stopped)return;stopped=true;await app.stop()},
  }
}

export async function startStagedChild({out,pin,mode,dataDir,port,cwd,extraEnv={}}){
  const p=port!==undefined?Number(port):await freePort()
  const entry=join(out,'scripts/v220/package/start.mjs')
  const work=cwd||dirname(dataDir)
  const child=spawn(process.execPath,[entry,mode,dataDir,String(p),pin],{
    cwd:work,env:cleanChildEnv(extraEnv),stdio:['pipe','pipe','pipe'],windowsHide:true,shell:false,
  })
  child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8')
  let stderrTail=''
  const extraLines=[]
  let firstLineResolve,firstLineReject
  const firstLine=new Promise((res,rej)=>{firstLineResolve=res;firstLineReject=rej})
  let buffer=''
  child.stderr.on('data',c=>{stderrTail=(stderrTail+c).slice(-6000)})
  child.stdout.on('data',c=>{
    buffer+=c
    let idx
    while((idx=buffer.indexOf('\n'))>=0){
      const line=buffer.slice(0,idx).trim();buffer=buffer.slice(idx+1)
      if(!line)continue
      extraLines.push(line)
      if(!firstLine.done){firstLine.done=true;firstLineResolve(line)}
    }
  })
  child.on('exit',(code,signal)=>{if(!firstLine.done){firstLine.done=true;firstLineReject(new Error('STAGED_CHILD_EXIT_BEFORE_READY code='+code+' sig='+signal+' stderr='+stderrTail))}})
  const timer=new Promise((_,rej)=>setTimeout(()=>rej(new Error('STAGED_CHILD_READY_TIMEOUT stderr='+stderrTail)),60000))
  const line=await Promise.race([firstLine,timer])
  let ready
  try{ready=JSON.parse(line)}catch{throw new Error('STAGED_CHILD_BAD_READY_JSON '+line)}
  let exited=null
  const exitPromise=new Promise(res=>child.on('exit',(code,signal)=>{exited={code,signal};res(exited)}))
  const handle={
    pid:child.pid,origin:ready.origin,port:p,pin:ready.pin,generation:ready.generation,ready,extraLines,
    child,exited:()=>exited,exitPromise,
    stop:async()=>{
      if(exited)return exited
      child.stdin.end()
      const timeout=new Promise(res=>setTimeout(()=>res('TIMEOUT'),12000))
      const r=await Promise.race([exitPromise.then(()=>'EXIT'),timeout])
      if(r==='TIMEOUT'){child.kill('SIGKILL');await exitPromise}
      return exited
    },
    kill:async()=>{
      if(exited)return exited
      child.kill('SIGKILL')
      await exitPromise
      return exited
    },
  }
  return handle
}

export async function createProjectVersionBound(client,{projectName,canonicalVersion='v2.2.0',repoId,rootRef}){
  const p=await client.post('/api/v1/projects',{schemaVersion:1,action:'createProject',commandId:randomUUID(),expectedRevision:0,scope:{kind:'GLOBAL'},payload:{name:projectName}})
  if(p.status!==202&&p.status!==200)throw new Error('CREATE_PROJECT_FAILED '+p.status+' '+JSON.stringify(p.body).slice(0,300))
  const projectId=p.body.evidenceRefs[0]
  const v=await client.post(`/api/v1/projects/${projectId}/versions`,{schemaVersion:1,action:'createVersion',commandId:randomUUID(),expectedRevision:0,scope:{kind:'PROJECT',projectId,versionId:null},payload:{canonicalVersion}})
  if(v.status!==202&&v.status!==200)throw new Error('CREATE_VERSION_FAILED '+v.status+' '+JSON.stringify(v.body).slice(0,300))
  const versionId=v.body.evidenceRefs[0]
  let bindingStatus=null,bindingBody=null
  if(repoId&&rootRef){
    const b=await client.post(`/api/v1/projects/${projectId}/bindings`,{schemaVersion:1,action:'bindProject',commandId:randomUUID(),expectedRevision:1,scope:{kind:'PROJECT',projectId,versionId:null},payload:{repoId,rootRef,executor:'local-codex',environment:'local'}})
    bindingStatus=b.status;bindingBody=b.body
    if(b.status!==202&&b.status!==200)throw new Error('BIND_FAILED '+b.status+' '+JSON.stringify(b.body).slice(0,300))
  }
  return {projectId,versionId,bindingStatus,bindingBody}
}

export async function stateQuery(client,scope){
  const qs=new URLSearchParams({projectId:scope.projectId,versionId:scope.versionId,...(scope.repoId?{repoId:scope.repoId}:{}),...(scope.ref?{ref:scope.ref}:{})})
  return client.get('/api/v1/continuity/state?'+qs.toString())
}

export async function applyProposal(client,scope,proposal,requestId,decisions=[]){
  const p=proposal.proposal?proposal.proposal:proposal
  const expected=proposal.expectedRevision!==undefined?proposal.expectedRevision:p.expectedRevision
  return client.post('/api/v1/continuity/apply',{
    projectId:scope.projectId,versionId:scope.versionId,repoId:scope.repoId,ref:scope.ref,
    ...(proposal.scope?.taskKey?{taskKey:proposal.scope.taskKey}:{}),
    previewId:p.previewId,sourceDigest:p.sourceDigest,expectedRevision:expected,requestId,decisions,
  })
}

export function tableCounts(store,tables){
  const out={}
  for(const t of tables){
    try{out[t]=store.select(`SELECT COUNT(*) AS n FROM ${t}`,[],1)[0].n}catch{out[t]=null}
  }
  return out
}

export {loginHttp,httpCall,authedClient,realpathSync}

export function makeMultiWorkflowsProvider(entries,{repo='local-workspace/multi',repoIdNum=101}={}){
  const map=new Map(entries.map(e=>[e.projectId+'\0'+e.versionId,e]))
  return c=>{
    const e=map.get(c.projectId+'\0'+c.versionId)
    if(!e)return null
    const phases=e.phases||['implementation']
    if(!phases.includes(c.phase))return null
    const facts=()=>({
      ...c,head:e.headSha&&/^[a-f0-9]{40}$/i.test(e.headSha)?e.headSha:'1'.repeat(40),repo:e.repo||repo,repoId:repoIdNum,rights:['read','draft'],
      policyRevision:1,upstream:[],unresolved:[],active:[],later:[],qualified:false,mutationApproved:null,
    })
    return {phase:c.phase,rules:()=>({exit:'IT'}),planner:[facts,()=>({documents:[],proposals:[],blueprints:[]}),{}]}
  }
}
