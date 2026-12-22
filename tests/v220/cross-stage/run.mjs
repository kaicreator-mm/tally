import {execFileSync,spawnSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,realpathSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {fileURLToPath,pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {isDeepStrictEqual} from 'node:util'
import {createNew} from '../../../apps/tally-host/src/storage/index.ts'
import {registerRoutes,registerMigrations,serveWeb} from '../../../apps/tally-host/src/routes/index.ts'
import {inspectPackage} from '../../../apps/tally-host/src/adapters/delivery/index.ts'
import {diagnose} from '../../../apps/tally-host/src/quality/index.ts'
import {compare,option,ready,KEEP,searchFor} from '../nodes/B02/fixtures.mjs'
import {childEnv} from '../../../scripts/v220/verify-env.mjs'
const root=fileURLToPath(new URL('../../../',import.meta.url))
export const journeys=Object.freeze({
 J01:['W01/late-response','W03/query','H07/project','H07/detail'],
 J02:['K01/import','K02/sources','B02/knowledge','B02/exclude','B01/criteria','B09/blueprint','W09/cases'],
 J03:['H09/chat','H10/dispatch','W06/cases','W08/cases'],
 J04:['B07/impact','H10/dispatch','H06/planning','W04/cases'],
 J05:['E01/isolation','E01/native','E05/cases','H04/resources','H08/append','W07/cases'],
 J06:['B03/matching','B03/vectors','D01/quality','E02/independent','W05/cases'],
 J07:['D02/cases','B06/delivery','E04/provider'],
 J08:['I01/plans','H03/decision','H03/policy','B04/workflow','H04/decide']
})
// Source coverage only. Never issue a release or an independent verdict from this function.
export function assess(target,observations){
 const latest=new Map()
 if(!/^[a-f0-9]{40}$/.test(target.candidate)||!target.deployment||!target.key?.taskId)return 'HOLD'
 for(const x of observations){
  if(!Object.hasOwn(journeys,x.journey)||!Number.isSafeInteger(x.seq)||x.seq<=(latest.get(x.journey)?.seq??0))return 'HOLD'
  if(!isDeepStrictEqual(x.key,target.key)||x.candidate!==target.candidate||x.deployment!==target.deployment)return 'HOLD'
  latest.set(x.journey,x)
 }
 return Object.keys(journeys).every(id=>latest.get(id)?.status==='PASS')?'COVERED':'HOLD'
}
function repository(dir,id){
 const cwd=join(dir,'repo'),other=join(dir,'work')
 mkdirSync(cwd)
 const git=(...args)=>execFileSync('git',args,{cwd,encoding:'utf8',env:{
  PATH:process.env.PATH,HOME:dir,SystemRoot:process.env.SystemRoot,GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0',
  GIT_AUTHOR_NAME:'Local fixture',GIT_AUTHOR_EMAIL:'test@example.invalid',
  GIT_COMMITTER_NAME:'Local fixture',GIT_COMMITTER_EMAIL:'test@example.invalid'}}).trim()
 git('init','-q','--template=','-b','baseline')
 const path='orders.txt'
 writeFileSync(join(cwd,path),id+'\n')
 git('add',path);git('commit','-qm','isolated '+id)
 const head=()=>git('rev-parse','HEAD'),tree=()=>git('rev-parse','HEAD^{tree}')
 git('worktree','add','--detach','-q',other,head())
 assert.equal(git('status','--porcelain'),'')
 assert.equal(git('remote'),'')
 return {head,tree,git,path,cwd,other}
}
async function exercise(journey){
 const dir=realpathSync.native(mkdtempSync(join(tmpdir(),'tally-'+journey+'-')))
 let store,server
 try{
  const repo=repository(dir,journey),before=repo.head(),baseTree=repo.tree()
  const directory=join(dir,'database');mkdirSync(directory)
  const result=createNew({directory,namespace:'journey',migrations:registerMigrations()})
  assert.equal(result.kind,'opened');store=result.store
  let allowed=null
  let mounted
  server=serveWeb({handle:q=>mounted.handle(q)})
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  mounted=registerRoutes(store,{origin,workspace:(_actor,key)=>{
   if(!isDeepStrictEqual(allowed,key))return null
   return {path:repo.path,authority:()=>({key,claim:'fixture-'+journey,isolated:true,exclusive:true,baseTree,root:repo.other,writes:[repo.path]})}
  }})
  const headers={origin,'content-type':'application/json'}
  const call=async(path,body,status=200)=>{
   const res=await fetch(origin+'/api/v1/'+path,{method:body?'POST':'GET',headers,body:JSON.stringify(body)})
   assert.equal(res.status,status,path)
   const data=await res.json()
   if(path==='session'){
    headers.cookie=res.headers.get('set-cookie').split(';')[0]
    headers['x-csrf-token']=data.session.csrfToken
   }
   return data
  }
  await call('session',{firstRun:true,name:'test',password:randomUUID()})
  const command=async(path,action,payload,projectId)=>(await call(path,{schemaVersion:1,commandId:randomUUID(),action,payload,
   expectedRevision:0,scope:projectId?{kind:'PROJECT',projectId,versionId:null}:{kind:'GLOBAL'}},202)).evidenceRefs[0]
  const projectId=await command('projects','createProject',{name:journey})
  const versionId=await command('projects/'+projectId+'/versions','createVersion',{canonicalVersion:'v2.2.0'},projectId)
  const key={projectId,versionId,phase:'implementation',taskId:'D2'}
  allowed=key
  const t=await call('threads',{kind:'TASK',key})
  await call('threads',{kind:'TASK',key:{...key,projectId:'wrong'}},403)
  const target='threads/'+t.id
  let write=await call(target+'/messages',{after:0,message:{schemaVersion:1,clientMessageId:randomUUID(),event:{kind:'text',text:journey+' '+before}}})
  if(journey==='J03')for(const i of [2,3]){
   write=await call(target+'/messages',{after:i-1,message:{schemaVersion:1,clientMessageId:randomUUID(),event:{kind:'text',text:'m'+i}}})
  }
  const complete={commandId:randomUUID(),expectedRevision:write.revision,expectedCheckpoint:0,throughSeq:write.last,formPatch:{},targetRevision:t.targetRevision}
  const finish=async()=>(await call(target+'/complete',complete)).rounds[0]
  const [first,second]=[await finish(),await finish()]
  assert.equal(first.requestId,second.requestId);assert.equal(first.reason,'APPROVAL')
  const history=(await call(target)).rounds.length,observations=[]
  if(journey==='J01'){
   const b=await command('projects','createProject',{name:'other'})
   const bv=await command('projects/'+b+'/versions','createVersion',{canonicalVersion:'v2.2.0'},b)
   assert.notEqual(bv,versionId)
   const second=await call('threads',{kind:'TASK',key:{...key,projectId:b,versionId:bv}})
   assert.notEqual(t.id,second.id)
   const filtered=await call('tasks?'+new URLSearchParams({projectId:b,versionId:bv}))
   assert.deepEqual(filtered.data,[])
   observations.push('second-project-same-version-D2')
  }
  if(journey==='J02'){
   const criteria=await ready()
   const options=[KEEP,option({id:'local',kind:'local',costs:{maintenance:{estimate:'中',citations:[{kind:'key',key:'P36-EXPORT'}]}}})]
   const decide=async search=>(await compare(criteria,{options,search})).status
   const hit=await searchFor({terms:['export'],surfaces:['keys']})
   const irrelevant=await searchFor({keys:['P36-NOWHERE'],surfaces:['keys']})
   const choices=[await decide(undefined),await decide(irrelevant),await decide(hit)]
   assert.deepEqual(choices,['UNKNOWN','UNKNOWN','TRADEOFF'])
   observations.push({choices,search:hit.hits.filter(h=>h.key==='P36-EXPORT').map(h=>h.id)})
   // Test workload. The policy/criteria derivation is exercised separately below.
   const rows=Array.from({length:1248},(_,k)=>k+1)
   const original=rows.slice()
   rows.push(...Array.from({length:36},(_,i)=>1249+i))
   for(const [name,expected] of [['snapshot',original],['latest',rows]]){
    const out=join(dir,name+'.csv')
    const body=[...original.slice(0,600),...expected.slice(600)]
    writeFileSync(out,body.join('\n'),{flag:'wx'})
    assert.deepEqual(readFileSync(out,'utf8').split('\n').map(Number),expected)
    assert.equal(new Set(body).size,expected.length)
    observations.push({name,count:body.length,sha256:createHash('sha256').update(readFileSync(out)).digest('hex')})
   }
  }
  if(journey==='J03'){
   observations.push(first.requestId)
   for(let i=4;i<=5;i++){
    const next=await call(target+'/messages',{after:i-1,message:{schemaVersion:1,clientMessageId:randomUUID(),event:{kind:'text',text:'m'+i}}})
    if(i===5){
     const c={...complete,commandId:randomUUID(),throughSeq:i,expectedRevision:next.revision,expectedCheckpoint:i-2}
     const saved=await call(target+'/complete',c)
     await call(target+'/complete',{...c,commandId:randomUUID()},409)
     assert.equal((await call(target+'/complete',c)).rounds.length,saved.rounds.length)
     observations.push(saved.rounds.at(-1).requestId)
    }
   }
   assert.equal(new Set(observations).size,2)
   assert.deepEqual((await call(target)).rounds.map(x=>[x.fromExclusive,x.toInclusive]),[[0,3],[3,5]])
  }
  if(journey==='J04'||journey==='J06'||journey==='J07'){
   for(const path of ['publish','dispatch','switch','rollback']){
    await call(path,{...key,candidate:before},503)
    observations.push({path,state:'UNAVAILABLE'})
   }
  }
  assert.deepEqual((await call('tasks')).data.map(r=>r.key),[key])
  if(journey==='J06'){
   for(const mode of ['cached','late','corrected']){
    const trace=[],rows=[],file=join(dir,mode+'.csv')
    for(let i=1;i<=1248;i++){
     if(i>600){
      trace.push('revoke')
      if(mode==='corrected'){trace.push('read-denied');break}
      if(mode==='cached')trace.push('read-cached-allow')
     }
     rows.push(i)
     if(i>600){trace.push('write');if(mode==='late')trace.push('read-denied');break}
    }
    writeFileSync(file,rows.join('\n'),{flag:'wx'})
    const actual=readFileSync(file,'utf8').split('\n').length
    assert.equal(actual,mode==='corrected'?600:601)
    const {cause,next}=diagnose(trace)
    assert.equal(cause,mode==='cached'?'STALE_AUTH':mode==='late'?'WRITE_BEFORE_CHECK':'UNKNOWN')
    observations.push({mode,trace,actual,cause,next})
   }
  }
  if(journey==='J07'){
   const artifact=join(dir,'candidate.tar')
   repo.git('archive','--format=tar','--output='+artifact,before)
   const candidate=readFileSync(artifact),pin=inspectPackage(candidate)
   assert.equal(inspectPackage(readFileSync(artifact)),pin)
   const changed=Buffer.from(candidate);changed[changed.length-1]^=1
   assert.notEqual(inspectPackage(changed),pin)
   observations.push({kind:'git-archive',candidate:before,bytes:candidate.length,pin})
  }
  const getFile=()=>call('workspace?'+new URLSearchParams(key))
  const original=await getFile()
  assert.equal(original.baseTree,baseTree)
  const proposed={...key,key,body:{key,command:randomUUID(),reason:journey,text:journey+' changed\n',path:repo.path,baseTree,expectedBlob:original.blob}}
  await call('patches',{...proposed,body:{...proposed.body,baseTree:'f'.repeat(40)}},409)
  if(journey==='J05'||journey==='J08'){
   const receipt=await call('patches',proposed)
   assert.ok(receipt.requestId)
   assert.equal((await getFile()).text,proposed.body.text)
   assert.equal(readFileSync(join(repo.cwd,repo.path),'utf8'),original.text)
   assert.equal(repo.git('-C',repo.other,'diff','--name-only'),repo.path)
   assert.deepEqual(await call('patches',proposed),receipt)
   await call('patches',{...proposed,body:{...proposed.body,text:'reused'}},409)
   const repeated=await call(target)
   assert.equal(repeated.rounds.at(-1).requestId,receipt.requestId)
   assert.equal(repeated.rounds.filter(x=>x.requestId===receipt.requestId).length,1)
   const run=store.select('SELECT body FROM chat_outbox WHERE request=?',[receipt.requestId],1)
   assert.deepEqual(JSON.parse(run[0].body).request.target,{kind:'TASK',key})
   await call(target+'/messages',{after:repeated.last,message:{schemaVersion:1,clientMessageId:randomUUID(),event:{kind:'text',text:'pending'}}})
   const changed=await getFile()
   await call('patches',{...proposed,body:{...proposed.body,command:randomUUID(),expectedBlob:changed.blob,text:'must not replace'}},409)
   assert.equal((await getFile()).blob,changed.blob)
  }
  assert.equal(repo.git('status','--porcelain'),'')
  assert.equal(repo.head(),before)
  return {journey,key,before,observations,after:repo.head(),baseTree,checkpoint:first.requestId,replayed:second.requestId,history,
   messageState:first.reason,subject:'http-sqlite-git',status:'PASS',liveAcceptance:'NOT_RUN'}
 }finally{
  if(server?.listening)await new Promise(done=>server.close(done))
  store?.close()
  rmSync(dir,{force:true,recursive:true})
 }
}
function replay(journey,id){
 const relative='tests/v220/nodes/'+id+'.test.mjs',file=join(root,relative)
 const run=spawnSync(process.execPath,['scripts/v220/probe.mjs',file],{cwd:root,env:childEnv(),stdio:['ignore','ignore','pipe','pipe'],
  encoding:'utf8',timeout:28000,maxBuffer:1024*1024})
 if(run.status!==0)throw Error(journey+' '+relative+' '+(run.error?.code??run.status)+' '+run.stderr?.slice(-300))
 const x=JSON.parse(run.output[3])
 assert.equal(x.reason,'PASS');assert.equal(x.skipped+x.failed,0);assert.ok(x.passed>0&&x.discovered===x.passed)
 return {journey,subject:relative,sourceDigest:createHash('sha256').update(readFileSync(file)).digest('hex'),
  tests:x.discovered,passed:x.passed,status:'PASS',liveAcceptance:'NOT_RUN'}
}
export async function runJourney(journey){
 if(!Object.hasOwn(journeys,journey))throw Error('UNKNOWN_JOURNEY')
 return [await exercise(journey),...journeys[journey].map(id=>replay(journey,id))]
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const requested=process.argv.slice(2)
 for(const id of requested.length?requested:Object.keys(journeys)){
  try{for(const row of await runJourney(id))console.log(JSON.stringify(row))}
  catch(error){console.error(id,error.message);process.exitCode=1}
 }
}
