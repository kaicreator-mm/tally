import test from 'node:test'
import assert from 'node:assert/strict'
import {installed} from '../../cutover/smoke.mjs'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {ready,KEEP} from '../B02/fixtures.mjs'

test('relocated production tree starts without a model, retains the project and refuses modified bytes',{timeout:45000},async()=>{
 const result=await installed()
 assert.equal(result.restored,true)
 assert.equal(result.driftRefused,true)
 assert.match(result.pin,/^[a-f0-9]{64}$/)
})

test('a relocated installation accepts trusted planning ports and never reads grants from HTTP',{timeout:45000},async t=>{
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'installed-ports-')))
 let current
 t.after(async()=>{try{await current?.stop()}finally{rmSync(dir,{recursive:true,force:true})}})
 const out=join(dir,'install'),location=join(dir,'data')
 const stage=fileURLToPath(new URL('../../../../scripts/v220/package/stage.mjs',import.meta.url))
 const built=spawnSync(process.execPath,[stage,out],{cwd:dir,encoding:'utf8',timeout:30000})
 assert.equal(built.status,0,built.stderr)
 const {pin}=JSON.parse(built.stdout.trim().split('\n').at(-1))
 const {startInstalled}=await import(pathToFileURL(join(out,'scripts/v220/package/start.mjs')).href)
 const probe=createServer().listen(0,'127.0.0.1')
 await once(probe,'listening')
 const port=String(probe.address().port)
 await new Promise(resolve=>probe.close(resolve))
 const options={mode:'init',location,port,pin}
 let calls=0
 await assert.rejects(startInstalled({...options,pin:'0'.repeat(64)},()=>{calls++;return {}}),/UNVERIFIED_PACKAGE/)
 assert.equal(calls,0)
 const criteria=await ready(),baseline='b'.repeat(40)
 let scope,actor,writes=0
 const provide=meta=>{
  assert.equal(meta.pin,pin)
  assert.equal(meta.generation,1)
  assert.equal(meta.origin,'http://127.0.0.1:'+port)
  calls++
  return {workflows:ctx=>{
   if(ctx.actor!==actor||ctx.projectId!==scope.projectId||ctx.versionId!==scope.versionId||ctx.phase!=='requirements')return null
   const facts={...ctx,head:baseline,repo:'team/orders',repoId:101,rights:['read','draft'],policyRevision:1,
    upstream:[],unresolved:[],active:[],later:[],qualified:false,mutationApproved:null}
   const policy={revision:1,baseline,builder:'builder',reviewer:'reviewer',required:['snapshot'],
    factRefs:[criteria.criteria[0].proofs[0].ref],facts:{options:[KEEP]},
    readiness:{ready:true,verdict:{kind:'ready',readOnly:false}},
    profiles:[{mode:'agent',adapterId:'codex',profileRevision:1,capabilities:['document'],writeSet:[]}]}
   const phase=()=>[{kind:'fix',goal:'restore snapshot',phase:ctx.phase,criteria},policy,[]]
   const source=()=>({documents:[],blueprints:[],proposals:proposePhase(...phase()).actions})
   return {phase,rules:()=>({exit:'PRD'}),planner:[()=>facts,source,{start(){writes++;throw Error('unexpected external write')}}]}
  }}
 }
 const server=await startInstalled(options,provide)
 current=server
 await assert.rejects(startInstalled({...options,mode:'open'},provide),{code:'EEXIST'})
 assert.equal(calls,1)
 const {proposePhase}=await import(pathToFileURL(join(out,'packages/tally-engineering-business/src/phase-plans/index.ts')).href)
 const api=server.origin+'/api/v1/'
 const session=await fetch(api+'session',{method:'POST',headers:{origin:server.origin,'content-type':'application/json'},
  body:JSON.stringify({name:'local',password:randomUUID(),firstRun:true})})
 assert.equal(session.status,200)
 const auth=(await session.json()).session
 actor=auth.accountId
 const headers={connection:'close',cookie:session.headers.get('set-cookie').split(';')[0],origin:server.origin,'content-type':'application/json','x-csrf-token':auth.csrfToken}
 const post=(path,body)=>fetch(api+path,{method:'POST',headers,body:JSON.stringify(body)})
 async function create(path,action,scope,payload){
  const r=await post(path,{schemaVersion:1,action,commandId:randomUUID(),expectedRevision:0,scope,payload})
  assert.equal(r.status,202)
  return (await r.json()).evidenceRefs[0]
 }
 const projectId=await create('projects','createProject',{kind:'GLOBAL'},{name:'Orders'})
 const versionId=await create('projects/'+projectId+'/versions','createVersion',{kind:'PROJECT',projectId,versionId:null},{canonicalVersion:'2.2'})
 scope={projectId,versionId,phase:'requirements'}
 criteria.target={projectId,versionId}
 const read=()=>fetch(api+'stage?'+new URLSearchParams(scope),{headers})
 const draft=await post('plan',{...scope,goal:'ignored',approved:true,actor:'owner'})
 assert.equal(draft.status,200)
 const p=await draft.json()
 const {taskId,...params}=p.graph.nodes[0].key
 const detail=await fetch(api+'tasks/'+encodeURIComponent(taskId)+'?'+new URLSearchParams(params),{headers})
 assert.equal(detail.status,200)
 assert.equal((await detail.json()).status,'DRAFT')
 assert.equal((await fetch(api+'tasks/missing?'+new URLSearchParams(params),{headers})).status,404)
 assert.equal((await post('threads',{kind:'TASK',key:p.graph.nodes[0].key})).status,200)
 assert.equal(p.author,actor)
 assert.match(p.graph.nodes[0].goal,/restore snapshot/)
 assert.equal(p.frozen,false)
 assert.equal((await post('publish',{...scope,action:'task',name:'PRD',digest:p.digest})).ok,false)
 assert.equal((await post('dispatch',{...scope,requestId:'forged',approved:true})).ok,false)
 assert.equal(writes,0)
 await Promise.all([server.stop(),server.stop()])
 const open={...options,mode:'open'}
 await assert.rejects(startInstalled(open,()=>({origin:'http://example.invalid'})),/INVALID_PORTS/)
 await assert.rejects(startInstalled(open,()=>({workflows:'untrusted'})),/INVALID_PORTS/)
 await assert.rejects(startInstalled(open,()=>({extend(){}})),/INVALID_PORTS/)
 await assert.rejects(startInstalled(open,()=>({profiles:{read(){}}})),/INVALID_PORTS/)
 await assert.rejects(startInstalled(open,()=>({evidence:{}})),/INVALID_PORTS/)
 current=await startInstalled(open,meta=>({...provide(meta),evidence:scope=>({scope,value:[]})}))
 const evidence=await fetch(api+'evidence?'+new URLSearchParams({...scope,phase:'testing'}),{headers})
 assert.deepEqual(await evidence.json(),{items:[]})
 assert.equal(calls,2)
 const restored=await (await read()).json()
 assert.equal(restored.digest,p.digest)
 assert.equal(restored.reviewed,false)
 assert.deepEqual(restored.gaps,['RUN_AUTHORITY'])
 await current.stop()
 current=await startInstalled(open)
 assert.equal((await (await read()).json()).kind,'local-only')
 assert.equal((await post('plan',{...scope,workflows:true})).status,503)
})
