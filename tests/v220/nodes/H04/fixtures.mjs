// Shared helpers for the H04 tests. A store with the host and the claims migrations registered by
// module; two connections to one database, as two processes would hold; the ports of the host over
// them; a scripted GitHub API that paginates like the real one; and a race in which real processes
// contend for one resource over a file barrier. Every store lives under the system temp directory.
//
//   setup()        a store with the project P bound to the repository, its versions and two writers
//   githubScript() a GitHub port with in-memory data, recording every call
//   apiScript()    a transport that answers like the GitHub REST API, with real `Link` pages
//   startRace()    N real processes that claim at the same moment, over a barrier
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {withoutTrace,seedAccount,grant,revoke,load,reopenStore,rows,scratch} from '../H03/fixtures.mjs'
export {withoutTrace,seedAccount,grant,revoke,load,reopenStore,rows,scratch} from '../H03/fixtures.mjs'

export const worktree=join(dirname(fileURLToPath(import.meta.url)),'../../../..')
export const host=join(worktree,'apps/tally-host')
export const NOW='2026-12-21T10:00:00.000Z'
export const NAMESPACE='tally'
export const COMMIT='ab'.repeat(20),OTHER='cd'.repeat(20)
export const REPO='acme/widgets',REPO_ID='repo_widgets'
// A branch, as a task target names it: the real branch, never an alias of it.
export const BRANCH='task/A02'
export const key=(taskId='A02',extra={})=>({projectId:'id_p',versionId:'id_v1',phase:'implementation',taskId,...extra})
export const target=(extra={})=>({key:key(),native:{issue:684},head:{repoId:REPO_ID,ref:BRANCH,commit:COMMIT},writeSet:['apps/web/src/a.ts'],...extra})

// Every store a test opened, so that a test directory can be removed whether or not the test
// closed it: an open database file cannot be removed on Windows.
const live=new Set()
const track=store=>{live.add(store);return store}
// The migrations of the host and of this task, each registered by the module that owns it.
export async function migrations(){
  const [{HOST_CORE},{CLAIMS}]=await Promise.all(['storage/index.ts','claims/index.ts'].map(load))
  return [...HOST_CORE,...CLAIMS]
}
export function scratchHere(){
  const directory=mkdtempSync(join(tmpdir(),'tally-h04-'))
  const remove=()=>{
    for(const store of live)if(store.path.startsWith(directory)){try{store.close()}catch{}live.delete(store)}
    rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50})
  }
  return {directory,remove}
}
// A store opened by its first connection; `openAgain` is a second connection to the same database.
export async function openStore(directory,list){
  const {createNew,openKnown}=await load('storage/index.ts')
  const registered=list??await migrations()
  const first=createNew({directory,namespace:NAMESPACE,migrations:registered})
  assert.equal(first.kind,'opened',JSON.stringify(first))
  const second=openKnown({directory,namespace:NAMESPACE,migrations:registered})
  assert.equal(second.kind,'opened',JSON.stringify(second))
  return {store:track(first.store),other:track(second.store)}
}

// A GitHub port over in-memory data: `issues` by number, `blockedBy` and `blocking` by number,
// `heads` by ref. A page is always complete here; the adapter's own tests paginate for real.
export const OPEN={state:'open',stateReason:null},DONE={state:'closed',stateReason:'completed'}
export function githubScript(data={}){
  const calls=[]
  const issueOf=number=>({number,repo:data.repo??REPO,...OPEN,...data.issues?.[number]})
  const page=list=>Promise.resolve({ok:true,value:{items:list.map(issueOf),pages:1,perPage:100}})
  const fail=how=>how==='drop'
    ?{ok:false,reason:'PAGINATION_INCOMPLETE',status:502,retryable:true,pages:1}
    :{ok:false,reason:'NOT_FOUND',status:404,retryable:false}
  const side=kind=>async(repo,number)=>{
    calls.push([kind,repo,number])
    assert.equal(repo,data.repo??REPO,'the port is asked about the repository the project is bound to')
    const how=data.issues?.[number]?.[kind]
    return how?fail(how):page((data[kind]?.[number]??[]).filter(n=>!data.issues?.[n]?.hidden))
  }
  return {calls,
    issue:async(repo,number)=>{calls.push(['issue',repo,number])
      return data.issues?.[number]?.missing?fail('missing'):{ok:true,value:issueOf(number)}},
    blockedBy:side('blockedBy'),blocking:side('blocking'),
    head:async(repo,ref)=>{calls.push(['head',repo,ref]);return {ok:true,value:data.heads?.[ref]??COMMIT}}}
}

// An issue as the API writes it: `state_reason`, not the camel case of this task's own values.
const wire=(number,issue={},repo)=>{const {stateReason,hidden,missing,drop,blockedBy,blocking,repo:elsewhere,...rest}=issue
  return {...rest,number,state:rest.state??'open',state_reason:stateReason??null,repository_url:'https://api.github.com/repos/'+(elsewhere??repo??REPO)}}

// A transport answering like the GitHub REST API: lists are cut into pages of `per_page`, a page
// that is not the last says so in `Link`, and `drop` makes one request fail on the way.
export function apiScript(data={}){
  const calls=[]
  const transport=async pathAndQuery=>{
    calls.push(pathAndQuery)
    if(data.drop?.(pathAndQuery))throw new Error(data.errorMessage??'socket hang up')
    const [path,search]=pathAndQuery.split('?'),params=new URLSearchParams(search??'')
    const per=Number(params.get('per_page')??30),page=Number(params.get('page')??1)
    const json=(status,body,headers={})=>({status,headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)})
    const list=kind=>data[kind]?.[Number(path.match(/issues\/(\d+)/)[1])]??[]
    if(/\/dependencies\/(blocked_by|blocking)$/.test(path)){
      const kind=path.match(/dependencies\/(blocked_by|blocking)$/)[1]==='blocked_by'?'blockedBy':'blocking',all=list(kind)
      const pages=Math.max(1,Math.ceil(all.length/per)),next=page<pages&&!data.omitNext?.(path)
      // As the API names them: the next page when there is one, and with more than one page the
      // previous and the last; a single page is named by nothing.
      const named=[]
      for(const [number,rel] of [[page+1,'next'],[page-1,'prev'],[pages,'last']])
        if(rel==='next'?next:pages>1&&number>=1)named.push(`<https://api.github.com/repositories/1370136575/issues/${path.match(/issues\/(\d+)/)[1]}/dependencies/${path.endsWith('blocked_by')?'blocked_by':'blocking'}?per_page=${per}&page=${number}>; rel="${rel}"`)
      const link=named.join(', ')
      return json(200,all.slice((page-1)*per,page*per).map(number=>wire(number,data.issues?.[number],data.repo)),link?{link}:{})
    }
    const number=Number(path.match(/issues\/(\d+)$/)?.[1])
    if(number)return data.issues?.[number]?.missing?json(404,{message:'Not Found'}):json(200,{id:7132651787+number,...wire(number,data.issues?.[number],data.repo)})
    if(/^\/repos\/[^/]+\/[^/]+\/git\/ref\//.test(path)){
      const ref=path.slice(path.indexOf('/git/ref/')+'/git/ref/'.length)
      return data.heads?.[ref]===undefined?json(404,{message:'Not Found'}):json(200,{ref:'refs/'+ref,object:{sha:data.heads[ref],type:data.tagObject?'tag':'commit'}})
    }
    return json(404,{message:'Not Found'})
  }
  return {calls,transport}
}

// The owner identity a host process states, and a liveness probe over a set of live process ids.
export const ownerOf=(processId,extra={})=>({hostId:'test-host',processId,incarnationNonce:'n1',...extra})
export function livenessOf(alive){
  const probes=[]
  return {probes,probe:async owner=>{probes.push(owner);return owner.hostId!=='test-host'?'unknown':alive.has(owner.processId)?'alive':'dead'}}
}
// A probe that asks the operating system whether a process of this host still runs: what the race
// needs, since its holders are real processes. A process of another host cannot be checked here.
export function processLiveness(hostId='test-host'){
  return {probe:owner=>{
    if(owner.hostId!==hostId)return 'unknown'
    try{process.kill(owner.processId,0);return 'alive'}
    catch(error){return error.code==='ESRCH'?'dead':'unknown'}
  }}
}

// The ports of the host on a store: identifiers, a clock and a log of this test's own, and the
// accounts, projects, repositories and approved roots of H01 over the store of H02. A time of null
// is the real clock.
export async function portsOf(store,time={now:Date.parse(NOW)}){
  const [storage,claimsModule]=await Promise.all(['storage/index.ts','claims/index.ts'].map(load))
  const records=[],counter={n:0}
  // Identifiers are random, as they must be when more than one process writes one store.
  const ports={ids:{next:()=>`id_${randomBytes(8).toString('hex')}`},
    clock:time===null?{now:()=>new Date().toISOString()}:{now:()=>new Date(time.now).toISOString()},
    log:{write:record=>{records.push(record)}}}
  const base={...ports,...storage.sqlitePorts(store)}
  return {base,ports,storage,claimsModule,records,counter,time}
}
export async function mount(options={}){
  const space=scratchHere()
  try{
    const opened=await openStore(space.directory,options.migrations)
    const store=opened.store,{base,claimsModule,records,time}=await portsOf(store,options.realClock?null:undefined)
    const alive=options.alive??new Set([process.pid])
    const liveness=options.liveness??livenessOf(alive)
    const github=options.github??githubScript(options.data)
    // What the module asks of its host: the store, the ports, the repository, the native host of the
    // tasks, who this process is, and how a holder is checked. Nothing has a default here.
    const deps=owner=>({store,...base,github,owner,liveness})
    const claims=claimsModule.createClaims(deps(options.owner??ownerOf(process.pid)),options.claimOptions)
    // Another process of the same host over the same store: another owner, the same facts.
    const another=(owner,extra={})=>claimsModule.createClaims(deps(owner),{...(options.claimOptions??{}),...extra})
    return {space,directory:space.directory,store,other:opened.other,base,claims,another,github,records,time,liveness,alive}
  }catch(error){space.remove();throw error}
}

// The repository the host knows and its approved root, in the rows of H01.
export function seedRepository(store){
  store.transact(store.snapshot().revision,tx=>{
    tx.run('INSERT INTO repositories(repo_id, name) VALUES (?,?)',[REPO_ID,REPO])
    tx.run('INSERT INTO approved_roots(repo_id, root_ref, label) VALUES (?,?,?)',[REPO_ID,'widgets-main','widgets-main'])
  })
}
// The project P bound to the repository, its versions and who may write, in the rows as H01
// writes them: one project, 1.0.0 as `id_v1`, every further version in the same order.
export function seedProject(store,versions=['1.0.0']){
  const binding={repoId:REPO_ID,rootRef:'widgets-main',executor:'codex',environment:'local',revision:1,boundBy:'id_owner',boundAt:NOW}
  const versionId=canonical=>'id_v'+String(versions.indexOf(canonical)+1)
  seedRepository(store)
  store.transact(store.snapshot().revision,tx=>{
    tx.run('INSERT INTO projects(project_id, source_id, record) VALUES (?,?,?)',['id_p','local',
      JSON.stringify({projectId:'id_p',name:'P',binding,revision:1,createdBy:'id_owner',createdAt:NOW})])
    for(const canonical of versions)
      tx.run('INSERT INTO versions(project_id, canonical_version, version_id, record) VALUES (?,?,?,?)',['id_p',canonical,versionId(canonical),
        JSON.stringify({versionId:versionId(canonical),projectId:'id_p',canonicalVersion:canonical,revision:1,createdBy:'id_owner',createdAt:NOW})])
    tx.run("INSERT INTO grants(project_id, account_id, access) VALUES ('id_p','id_owner','write'),('id_p','id_alice','write')",[])
  })
  return versionId
}
// A store with the project, the owner and alice as writers, and the claim service of this process.
export async function setup(options={}){
  const s=await mount(options)
  seedProject(s.store,options.versions)
  return Object.assign(s,{ownerAccountId:'id_owner',projectId:'id_p',versionId:'id_v1',project:'id_p'})
}

// A task scope as a client states it, with the git facts of the target.
export const objectScope=(extra={})=>({kind:'OBJECT',projectId:'id_p',versionId:'id_v1',objectKind:'TASK',id:'A02',
  git:{repoId:REPO_ID,ref:BRANCH,commit:COMMIT,tree:'ef'.repeat(20)},...extra})
// An acquire request for the function interface.
export const request=(extra={})=>({commandId:'claim-1',requestId:'run_1',attemptNo:1,expectedRevision:0,...target(),...extra})
// What a claim answers, without identifiers that differ from run to run.
export const brief=ref=>({state:ref.state,held:ref.heldByCaller,readOnly:ref.readOnly,revision:ref.revision,generation:ref.generation,
  resources:ref.resources.length,commit:ref.head.commit})

// ---- the two-process race --------------------------------------------------------------------
// N real processes open the same store, each states ready, waits for `go`, then claims. The
// barrier is the file system, so the moment is the same for all of them; nothing is shared in
// memory. A child told to `hold` stays alive until `stop` appears, as a running builder would.
export async function startRace(count,options={}){
  const dir=mkdtempSync(join(tmpdir(),'tally-h04-race-'))
  const config=join(dir,'config.json')
  // The options of the claim service travel under their own name, as a host would pass them.
  const claimOptions={leaseMs:options.leaseMs,maxIssues:options.maxIssues}
  writeFileSync(config,JSON.stringify({...options,claimOptions,dir}))
  // The parent creates the store once and keeps a connection to read the rows back afterwards.
  mkdirSync(join(dir,'store'))
  const held=await openStore(join(dir,'store'))
  seedProject(held.store,options.versions)
  const children=[]
  const env={...process.env,TMP:tmpdir(),TEMP:tmpdir()}
  for(const name of ['GH_TOKEN','GITHUB_TOKEN','WOODPECKER_AGENT_SECRET'])delete env[name]
  for(let slot=0;slot<count;slot++)
    children.push(spawn(process.execPath,[join(dirname(fileURLToPath(import.meta.url)),'race-child.mjs'),config,String(slot)],
      {cwd:host,env,stdio:['ignore','pipe','pipe']}))
  const output=children.map(child=>{let text='';child.stdout.on('data',chunk=>{text+=chunk});child.stderr.on('data',chunk=>{text+=chunk});return ()=>text})
  const until=async(test,label,ms=30000)=>{
    const end=Date.now()+ms
    for(;;){
      const value=test()
      if(value)return value
      if(Date.now()>end)throw new Error('timed out waiting for '+label+'\n'+output.map(text=>text()).join('\n---\n'))
      await new Promise(resolve=>setTimeout(resolve,10))
    }
  }
  let next=count
  return {dir,children,output,store:held.store,reader:held.other,
    // Waits until every child states ready, then opens the barrier.
    go:async()=>{await until(()=>children.every((_,slot)=>existsSync(join(dir,`ready-${slot}`))),'readiness')
      writeFileSync(join(dir,'go'),'')},
    // One more process, after the barrier: it claims at once.
    late:async extra=>{
      const slot=next++,file=join(dir,`config-${slot}.json`)
      writeFileSync(file,JSON.stringify({...options,...extra,claimOptions,dir,hold:false}))
      const child=spawn(process.execPath,[join(dirname(fileURLToPath(import.meta.url)),'race-child.mjs'),file,String(slot)],
        {cwd:host,env,stdio:['ignore','pipe','pipe']})
      children[slot]=child
      const result=join(dir,`result-${slot}`)
      const answer=await until(()=>existsSync(result)?JSON.parse(readFileSync(result,'utf8')):null,'late result')
      return {...answer,slot}
    },
    results:()=>until(()=>{const found=children.map((_,slot)=>join(dir,`result-${slot}`)).filter(existsSync)
      return found.length===count?found.map(file=>JSON.parse(readFileSync(file,'utf8'))):null},'results'),
    stop:async()=>{writeFileSync(join(dir,'stop'),'');await until(()=>children.every(child=>child.exitCode!==null||child.signalCode!==null),'exit')},
    // Ends the holder without letting it release: a process that dies.
    kill:async slot=>{children[slot].kill();await until(()=>children[slot].exitCode!==null||children[slot].signalCode!==null,'death')},
    cleanup:()=>{for(const child of children)if(child.exitCode===null&&child.signalCode===null)child.kill()
      for(const store of live)if(store.path.startsWith(dir)){try{store.close()}catch{}live.delete(store)}
      rmSync(dir,{recursive:true,force:true,maxRetries:50,retryDelay:50})}}
}
