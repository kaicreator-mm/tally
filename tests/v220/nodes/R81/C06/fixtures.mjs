import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,realpathSync,mkdirSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createServer} from 'node:http'
import {createServer as createNetServer} from 'node:net'
import {once} from 'node:events'
import {randomUUID,createHash} from 'node:crypto'
import {createNew,openKnown,sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {createSessions} from '../../../../../apps/tally-host/src/session/index.ts'
import {asId} from '../../../../../apps/tally-host/src/ports/index.ts'
import {createFakeGithub,issueObj,prObj,commentObj,sha,reply} from '../C02/fake-api.mjs'

export const REPO='acme/widgets'
export const ORIGIN='http://127.0.0.1:4179'
export const NOW='2026-12-25T12:00:00.000Z'
export const GH_H1=sha('c06-gh-head-1')
export const GH_T1=sha('c06-gh-tree-1')
export const GH_H2=sha('c06-gh-head-2')
export const GH_T2=sha('c06-gh-tree-2')
export const hex64=label=>createHash('sha256').update(String(label)).digest('hex')

export const fastHasher={
  hash:s=>'fast-hash:'+s,
  verify:(s,stored)=>stored==='fast-hash:'+s,
}

export function tempDir(t,prefix='c06-'){
  const dir=realpathSync(mkdtempSync(join(tmpdir(),prefix)))
  t.after(()=>{try{rmSync(dir,{recursive:true,force:true,maxRetries:2,retryDelay:50})}catch{}})
  return dir
}

export function openTempStore(t,{migrations,directory,namespace='tally'}={}){
  const dir=directory??tempDir(t,'c06-store-')
  const res=createNew({directory:dir,namespace,migrations})
  assert.equal(res.kind,'opened',JSON.stringify(res))
  t.after(()=>{try{res.store.close()}catch{}})
  return {store:res.store,directory:dir}
}

export async function freePort(){
  const s=createNetServer()
  s.listen(0,'127.0.0.1')
  await once(s,'listening')
  const port=s.address().port
  await new Promise(r=>s.close(r))
  return String(port)
}

export function git(cwd,args){
  const r=spawnSync('git',args,{cwd,encoding:'utf8',shell:false,windowsHide:true,env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0'}})
  assert.equal(r.status,0,'git '+args.join(' ')+' failed: '+r.stderr)
  return r.stdout.trim()
}

export function makeLocalGitRepo(t){
  const dir=tempDir(t,'c06-git-')
  git(dir,['init','-b','main'])
  git(dir,['config','user.name','C06 Fixture'])
  git(dir,['config','user.email','c06@example.test'])
  mkdirSync(join(dir,'src'),{recursive:true})
  writeFileSync(join(dir,'src','alpha.ts'),'export const alpha = 1\n')
  writeFileSync(join(dir,'README.md'),'# Local continuity fixture\n')
  git(dir,['add','src/alpha.ts','README.md'])
  git(dir,['commit','-m','feat: alpha base'])
  const state={
    dir,
    head:()=>git(dir,['rev-parse','HEAD']),
    tree:()=>git(dir,['rev-parse','HEAD^{tree}']),
    advance(path='src/alpha.ts',content='export const alpha = 2\n'){
      writeFileSync(join(dir,path),content)
      git(dir,['add',path])
      git(dir,['commit','-m','feat: advance alpha'])
      return state.head()
    },
  }
  return state
}

export function seedGitHubFake(overrides={}){
  const fake=createFakeGithub({
    refs:{'heads/main':GH_H1,...(overrides.refs??{})},
    issues:[issueObj(7,{title:'Alpha readiness work',body:'implements alpha task',updated_at:'2026-12-24T10:00:00Z'}),...(overrides.issues??[])],
    pulls:[prObj(11,{title:'Alpha PR',headSha:GH_H1,baseSha:GH_H1,updated_at:'2026-12-24T10:00:00Z'}),...(overrides.pulls??[])],
    comments:[commentObj(501,7,{updated_at:'2026-12-24T10:00:00Z'}),...(overrides.comments??[])],
  })
  fake.addCommit(GH_H1,GH_T1,'feat: base alpha',[], '2026-12-20T10:00:00Z')
  fake.addCommit(GH_H2,GH_T2,'feat: move head', [GH_H1], '2026-12-25T11:00:00Z')
  fake.state.compare[`${GH_H1}...${GH_H2}`]=reply({
    status:'ahead',ahead_by:1,behind_by:0,merge_base_commit:{sha:GH_H1},
    commits:[{sha:GH_H2,commit:{message:'feat: move head',tree:{sha:GH_T2},committer:{date:'2026-12-25T11:00:00Z'},author:{date:'2026-12-25T11:00:00Z'}},parents:[{sha:GH_H1}]}],
    files:[{filename:'src/alpha.ts',status:'modified'}],total_commits:1,
  })
  return fake
}

// Real loopback HTTP server in front of the GitHub REST fixture. Tests using createFetchTransport
// against this origin exercise real HTTP requests/responses, never an in-process mock method call.
export async function serveGithubHttp(fake){
  const paths=[]
  const server=createServer(async(req,res)=>{
    const u=new URL(req.url??'/','http://127.0.0.1')
    paths.push(u.pathname+u.search)
    try{
      const ans=await fake.transport(u.pathname+u.search)
      res.writeHead(ans.status,{'content-type':'application/json',...ans.headers})
      res.end(ans.body)
    }catch{
      res.writeHead(500,{'content-type':'application/json'})
      res.end(JSON.stringify({message:'fixture error'}))
    }
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return {
    origin:'http://127.0.0.1:'+server.address().port,
    paths,
    close:()=>new Promise(resolve=>server.close(()=>resolve())),
  }
}

export function seedRegistry(store,{repoId='r1',repoName=REPO,rootRef='ws-main',rootLabel='ws-main'}={}){
  const out=store.transact(store.snapshot().revision,tx=>{
    tx.run('INSERT INTO repositories(repo_id,name) VALUES(?,?) ON CONFLICT(repo_id) DO UPDATE SET name=excluded.name',[repoId,repoName])
    tx.run('INSERT INTO approved_roots(repo_id,root_ref,label) VALUES(?,?,?) ON CONFLICT(repo_id,root_ref) DO UPDATE SET label=excluded.label',[repoId,rootRef,rootLabel])
    return true
  })
  assert.equal(out.kind,'applied')
}

export function seedProject(store,{projectId='p1',versionId='v1',repoId='r1',rootRef='ws-main',owner='u1',grants={}}={}){
  const now=NOW
  const project={
    projectId,name:'Project '+projectId,binding:rootRef===null?null:{repoId,rootRef,executor:'local-codex',environment:'local',revision:1,boundBy:owner,boundAt:now},
    revision:1,createdBy:owner,createdAt:now,
  }
  const version={versionId,projectId,canonicalVersion:'v2.2.0',revision:1,createdBy:owner,createdAt:now}
  const out=store.transact(store.snapshot().revision,tx=>{
    tx.run('INSERT INTO projects(project_id,source_id,record) VALUES(?,?,?)',[projectId,'local',JSON.stringify(project)])
    tx.run('INSERT INTO versions(project_id,canonical_version,version_id,record) VALUES(?,?,?,?)',[projectId,version.canonicalVersion,versionId,JSON.stringify(version)])
    tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?) ON CONFLICT(project_id,account_id) DO UPDATE SET access=excluded.access',[projectId,owner,'write'])
    for(const [aid,role] of Object.entries(grants))if(aid!==owner)tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?) ON CONFLICT(project_id,account_id) DO UPDATE SET access=excluded.access',[projectId,aid,role])
    return true
  })
  assert.equal(out.kind,'applied')
  return project
}

export function rebindProject(store,projectId,{repoId,rootRef,revisionBump=1}={}){
  const row=store.select('SELECT record FROM projects WHERE project_id=?',[projectId],1)[0]
  const old=JSON.parse(row.record)
  const binding=old.binding===null?null:{
    ...old.binding,
    ...(repoId!==undefined?{repoId}:{}),
    ...(rootRef!==undefined?{rootRef}:{}),
    revision:(old.binding?.revision??0)+revisionBump,
    boundAt:new Date(Date.parse(old.binding?.boundAt??NOW)+revisionBump*1000).toISOString(),
  }
  const next={...old,binding,revision:old.revision+1}
  const out=store.transact(store.snapshot().revision,tx=>{
    tx.run('UPDATE projects SET record=? WHERE project_id=?',[JSON.stringify(next),projectId])
    return true
  })
  assert.equal(out.kind,'applied')
  return next
}

export function makeRealSessions(store,clockNow=()=>NOW){
  const ports=sqlitePorts(store)
  const runtime={clock:{now:clockNow},ids:{next:()=>asId(randomUUID())},log:{write:()=>{}}}
  const sessions=createSessions({...runtime,accounts:ports.accounts,sessions:ports.sessions},{origin:ORIGIN,ttlSeconds:3600,hasher:fastHasher})
  async function login(name='alice',firstRun=false){
    const body=firstRun?{name,password:'password-123',firstRun:true}:{name,password:'password-123'}
    if(!firstRun&&!ports.accounts.byName(name)){
      // Insert additional fixture account with the real account row shape.
      const acc={accountId:asId('acct-'+name),name,passwordHash:fastHasher.hash('password-123'),roles:[],sessionEpoch:0,createdAt:clockNow()}
      store.transact(store.snapshot().revision,tx=>{
        tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES(?,?,?,?,?,?)',[acc.accountId,acc.name,acc.passwordHash,'[]',0,acc.createdAt])
        return true
      })
    }
    const reply=await sessions.open({request:{method:'POST',path:'/api/v1/session',origin:ORIGIN,body},traceId:asId(randomUUID())})
    const cookie=reply.headers['set-cookie'][0].split(';')[0]
    return {cookie,csrf:reply.body.session.csrfToken,accountId:reply.body.session.accountId,session:reply.body.session}
  }
  const ctxFor=(s,{method='POST',path='/api/v1/continuity/preview',origin=ORIGIN,csrf=s?.csrf,body,query}={})=>({
    request:{method,path,...(origin===undefined?{}:{origin}),...(s?.cookie?{cookie:s.cookie}:{}),...(csrf===undefined?{}:{csrf}),...(body===undefined?{}:{body}),...(query===undefined?{}:{query})},
    traceId:asId(randomUUID()),
  })
  return {sessions,ports,login,ctxFor}
}

export const taskKey=(taskId='T1',phase='implementation',projectId='p1',versionId='v1')=>({projectId,versionId,phase,taskId})

export function taskSpecs(){
  return [
    {taskKey:taskKey('T1'),title:'Implement alpha module',goal:'Implement alpha module',criteria:['verify:unit'],writeSet:['src/alpha.ts'],issue:7},
    {taskKey:taskKey('T2'),title:'Verify beta flow',goal:'Verify beta flow',criteria:['verify:unit'],writeSet:['src/beta.ts'],issue:8},
  ]
}
