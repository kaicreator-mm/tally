// Shared helpers for the H03 tests. A store with the host, model and policy migrations registered by
// module; the H01 host in front of it for sessions and projects; the two H03 services routed before
// H01's table, as I01 will mount them; a loopback stand-in for an OpenAI-compatible service that
// counts every request it receives; and a scripted gateway for the tests that count probes without
// a network. Every store lives under the system temp directory.
//
//   mount()      the mounted host: `handle` answers the H03 routes, then H01's
//   compat()      a real HTTP service on 127.0.0.1 recording method, path and whether the credential
//                 was presented (never the credential itself)
//   setup()       mount + an owner, a member `alice` with write access, projects P and Q, one
//                 approved binding on 127.0.0.1:8001 and one approved CLI model
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {PASSWORD,ORIGIN,countingHasher,raw,browser,withoutTrace} from '../H01/fixtures.mjs'
export {PASSWORD,ORIGIN,countingHasher,raw,browser,withoutTrace} from '../H01/fixtures.mjs'

export const host=join(dirname(fileURLToPath(import.meta.url)),'../../../../apps/tally-host')
const at=file=>pathToFileURL(file).href
export const load=async name=>await import(at(join(host,'src',name)))
export const NOW='2026-12-20T09:00:00.000Z'
export const NAMESPACE='tally'
export const MODELS='/api/v1/models',LIST='/api/v1/projects'
// A credential only these tests and their gateway know. It matches none of the contract's secret patterns.
export const SECRET='h03-test-credential-5e1d8a'
export const CREDENTIAL='cred_local_1'
export const PORT=8001

// Every store a test opened, so that a test directory can be removed whether or not the test
// closed it: an open database file cannot be removed on Windows.
const live=new Set()
const track=store=>{live.add(store);return store}
export function scratch(){
  const directory=mkdtempSync(join(tmpdir(),'tally-h03-'))
  const remove=()=>{
    for(const store of live)if(store.path.startsWith(directory)){try{store.close()}catch{}live.delete(store)}
    rmSync(directory,{recursive:true,force:true,maxRetries:20,retryDelay:50})
  }
  return {directory,remove}
}
// The migrations of the host and of this task, each registered by the module that owns it.
export async function migrations(){
  const [{HOST_CORE},{MODELS:list},{MODEL_POLICY}]=await Promise.all(
    ['storage/index.ts','models/index.ts','model-policy/index.ts'].map(load))
  return [...HOST_CORE,...list,...MODEL_POLICY]
}
export async function openStore(directory,list){
  const {createNew}=await load('storage/index.ts')
  const result=createNew({directory,namespace:NAMESPACE,migrations:list??await migrations()})
  assert.equal(result.kind,'opened',JSON.stringify(result))
  return track(result.store)
}
export async function reopenStore(directory,list){
  const {openKnown}=await load('storage/index.ts')
  const result=openKnown({directory,namespace:NAMESPACE,migrations:list??await migrations()})
  if(result.kind==='opened')track(result.store)
  return result
}
// Rows as plain objects: the store answers objects without a prototype.
export const rows=(store,sql,...parameters)=>store.select(sql,parameters,100).map(row=>({ ...row }))

// A real loopback service speaking just enough of the `/v1` protocol for the fixed probes.
export async function compat(options={}){
  const hits=[]
  const json=(res,status,body)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(body))}
  const server=await new Promise(resolve=>{
    const s=createServer((req,res)=>{
      const chunks=[]
      req.on('data',c=>chunks.push(c))
      req.on('end',()=>{
        const text=Buffer.concat(chunks).toString('utf8'),authorization=req.headers.authorization
        const path=new URL(req.url,'http://tally').pathname
        hits.push({method:req.method,path,credential:authorization===`Bearer ${SECRET}`,presented:authorization!==undefined,
          body:text?JSON.parse(text):null})
        if(options.redirect){res.writeHead(302,{location:options.redirect});res.end();return}
        // A service that never answers: the probe has to give up on its own.
        if(options.hang)return
        const listed=(options.listed??['m1']).map(id=>({id,object:'model'}))
        if(path==='/v1/models'){
          if(authorization===undefined)return json(res,options.anonymous??200,{object:'list',data:listed})
          if(authorization!==`Bearer ${SECRET}`)return json(res,401,{error:'unauthorized'})
          return json(res,200,{object:'list',data:listed})
        }
        if(path==='/v1/chat/completions'){
          if(authorization!==`Bearer ${SECRET}`)return json(res,401,{error:'unauthorized'})
          const asked=hits.at(-1).body
          const message=asked?.tools&&!options.noTools?{role:'assistant',content:null,tool_calls:[{id:'call_1',type:'function',function:{name:'probe',arguments:'{}'}}]}
            :{role:'assistant',content:''}
          return json(res,options.generation??200,{id:'cmpl_1',object:'chat.completion',
            choices:[{index:0,message,finish_reason:asked?.tools?'tool_calls':'stop'}]})
        }
        json(res,404,{error:'not found'})
      })
    })
    s.listen(0,'127.0.0.1',()=>resolve(s))
  })
  const {port}=server.address()
  return {port,origin:`http://127.0.0.1:${port}`,hits,
    close:()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve)})}
}

// The mounted host. `options.gateway` replaces the scripted gateway (a real one in the network tests);
// `options.answer` scripts what the scripted gateway answers; `options.credentials` is the set of
// credential references the host holds.
export async function mount(options={}){
  const space=scratch()
  try{
    const store=await openStore(space.directory,options.migrations)
    const [storage,entry,session,modelsModule,policyModule,portsModule]=await Promise.all(
      ['storage/index.ts','entry.ts','session/index.ts','models/index.ts','model-policy/index.ts','ports/index.ts'].map(load))
    const records=[],counter={n:0},time={now:Date.parse(NOW)}
    const ports={ids:{next:()=>`id_${String(++counter.n).padStart(4,'0')}`},clock:{now:()=>new Date(time.now).toISOString()},
      log:{write:record=>{records.push(record)}}}
    const base={...ports,...storage.sqlitePorts(store)}
    const hasher=countingHasher()
    const host=entry.createHost(base,{origin:ORIGIN,hasher})
    const sessions=session.createSessions(base,{origin:ORIGIN,ttlSeconds:12*60*60,hasher})
    // Reference lookup is all the module is given: it may ask whether a credential exists, never for
    // its value. The value belongs to the gateway alone.
    const refs={known:new Set(options.credentials??[CREDENTIAL]),calls:[]}
    const credentials={has:async ref=>{refs.calls.push(['has',ref]);return refs.known.has(ref)}}
    const gate={calls:[],answer:options.answer??(probe=>probe.kind==='version'?{status:0,latencyMs:1,hint:null}:{status:200,latencyMs:1,
      hint:probe.kind==='model'?'MODEL_LISTED':probe.kind==='tools'?'TOOLS_OK':probe.kind==='generation'?'GENERATION_OK':null})}
    const gateway=options.gateway??{probe:async probe=>{gate.calls.push(probe);return gate.answer(probe)}}
    const models=modelsModule.createModels({store,...ports,sessions,gateway,credentials},options.modelOptions)
    const policy=policyModule.createModelPolicy({store,...ports,sessions,credentials})
    // The H03 routes sit in front of H01's table, each judged the way the composition root judges one.
    const routes=[...policy.routes,...models.routes],{Refusal,SourceUnavailable}=portsModule
    async function handle(request){
      for(const route of routes){
        if(route.method!==request.method)continue
        const matched=route.pattern.exec(request.path)
        if(!matched)continue
        // A path segment is percent-decoded once, as the composition root does before it calls a step.
        let arg=''
        if(matched[1]!==undefined){try{arg=decodeURIComponent(matched[1])}catch{arg=matched[1]}}
        const traceId=ports.ids.next(),ctx={request,traceId}
        let status=0,code,cause
        try{const reply=await route.run(ctx,arg);status=reply.status;return reply}
        catch(error){
          const refusal=error instanceof Refusal?error:error instanceof SourceUnavailable?new Refusal(503,'SOURCE_UNAVAILABLE',{retryable:true}):new Refusal(500,'INTERNAL')
          status=refusal.status;code=refusal.code
          if(!(error instanceof Refusal)&&!(error instanceof SourceUnavailable))cause=error instanceof Error?error.name:'unknown'
          const body={error:{code:refusal.code,traceId,retryable:refusal.retryable,actions:refusal.actions}}
          if(refusal.path!==undefined)body.error.path=refusal.path
          return {status,body}
        }finally{
          ports.log.write({traceId,method:request.method,path:request.path,status,...(code===undefined?{}:{code}),
            ...(ctx.actor===undefined?{}:{actor:ctx.actor}),...(cause===undefined?{}:{cause})})
        }
      }
      return host.handle(request)
    }
    // Move the clock. A session lives twelve hours, so a jump past that logs the clients in again.
    const advance=async ms=>{time.now+=ms
      if(ms<12*60*60*1000)return
      const owner=browser(state),alice=browser(state)
      ok(await owner.send('POST','/api/v1/session',{name:'owner',password:PASSWORD}),200)
      ok(await alice.send('POST','/api/v1/session',{name:'alice',password:'alice-pass-1'}),200)
      state.owner=owner;state.alice=alice}
    const state={space,directory:space.directory,store,handle,host,sessions,models,policy,gateway,gate,refs,credentials,records,time,advance,hasher}
    return state
  }catch(error){space.remove();throw error}
}


// A store whose next transaction lands, as a competing request would, and is then reported as a
// conflict: the state the decision read is no longer the state it must write to. The competing
// request is the same one unless `instead` writes something else in its place.
export function losingOnce(store,instead){
  const transact=store.transact
  let lost=false
  store.transact=(expected,work)=>{
    if(lost)return transact.call(store,expected,work)
    lost=true
    const outcome=transact.call(store,expected,instead??work)
    return outcome.kind==='applied'?{kind:'conflict',snapshot:outcome.snapshot}:outcome
  }
  return ()=>{store.transact=transact}
}

// Run a body with a loopback service, closed whether or not the body throws.
export async function withService(options,body){
  const service=await compat(options)
  try{return await body(service)}finally{await service.close()}
}

export const approve=(store,port,label='local')=>store.transact(store.snapshot().revision,
  tx=>tx.run('INSERT INTO model_bindings(host, port, label, approved_by, approved_at) VALUES (?,?,?,?,?)',['127.0.0.1',port,label,'id_owner',NOW]))
// The CLI models the host approved, each with the trusted executable that serves it.
export const approveCli=(store,model,executable='codex')=>store.transact(store.snapshot().revision,
  tx=>tx.run('INSERT INTO model_cli_models(model, executable, approved_by, approved_at) VALUES (?,?,?,?)',[model,executable,'id_owner',NOW]))
export const seedAccount=(store,hasher,{accountId,name,password,roles})=>store.transact(store.snapshot().revision,
  tx=>tx.run('INSERT INTO accounts(account_id, name, password_hash, roles, session_epoch, created_at) VALUES (?,?,?,?,?,?)',
    [accountId,name,hasher.hash(password),JSON.stringify(roles),0,NOW]))
export const grant=(store,projectId,accountId,access='write')=>store.transact(store.snapshot().revision,
  tx=>tx.run('INSERT INTO grants(project_id, account_id, access) VALUES (?,?,?)',[projectId,accountId,access]))
export const revoke=(store,projectId,accountId)=>store.transact(store.snapshot().revision,
  tx=>tx.run('DELETE FROM grants WHERE project_id = ? AND account_id = ?',[projectId,accountId]))

// A profile as a client proposes it: the contract's fields, without the identity the host assigns.
export const candidate=(extra={})=>({schemaVersion:1,source:'LOCAL_COMPAT',model:'m1',parameters:{temperature:0.2},inputLimit:8192,
  timeoutSec:60,credentialRef:CREDENTIAL,enabled:true,endpoint:{host:'127.0.0.1',port:PORT,path:'/v1'},...extra})
export const GLOBAL={kind:'GLOBAL'}
const projectScope=projectId=>({kind:'PROJECT',projectId,versionId:null})
const ok=(reply,status)=>{assert.equal(reply.status,status,JSON.stringify(reply.body));return reply}
export const checkCommand=(client,payload,commandId,extra={})=>client.command(MODELS+'/check',
  {commandId,action:'checkProfile',scope:GLOBAL,payload,...extra})
export const saveCommand=(client,payload,commandId,expectedRevision=0,extra={})=>
  client.command(MODELS,{commandId,action:'saveProfile',scope:GLOBAL,payload,expectedRevision,...extra})
export const policyPath=projectId=>`${LIST}/${projectId}/model-policy`
export const bindCommand=(client,projectId,payload,commandId,expectedRevision=0)=>client.command(policyPath(projectId),
  {commandId,action:'bindPolicy',scope:projectScope(projectId),payload,expectedRevision})

// First start with an owner, then the projects and the member of the H01 scenario.
export async function setup(options={}){
  const state=await mount(options)
  const owner=browser(state)
  ok(await owner.send('POST','/api/v1/session',{name:'owner',password:PASSWORD,firstRun:true}),200)
  approve(state.store,PORT)
  approveCli(state.store,'gpt-cli')
  const made={}
  for(const letter of ['P','Q'])
    made[letter]={projectId:ok(await owner.command(LIST,{commandId:`create-${letter}`,action:'createProject',scope:GLOBAL,
      payload:{name:letter}}),202).body.evidenceRefs[0]}
  seedAccount(state.store,state.hasher,{accountId:'id_alice',name:'alice',password:'alice-pass-1',roles:['member']})
  grant(state.store,made.P.projectId,'id_alice')
  grant(state.store,made.Q.projectId,'id_alice')
  const alice=browser(state)
  ok(await alice.send('POST','/api/v1/session',{name:'alice',password:'alice-pass-1'}),200)
  const ownerAccountId=(await owner.send('GET','/api/v1/session')).body.session.accountId
  // The same object throughout: a later clock jump replaces its clients in place.
  return Object.assign(state,{owner,alice,ownerAccountId,...made})
}

// Check then save, as the settings page does, and return the saved revision.
export async function checkedProfile(state,extra={},commandId='check-1',saveId='save-1',expectedRevision=0){
  const config=candidate(extra)
  const check=ok(await checkCommand(state.owner,{candidate:config},commandId),200).body.check
  assert.equal(check.passed,true,JSON.stringify(check))
  return ok(await saveCommand(state.owner,{candidate:config,checkId:check.checkId},saveId,expectedRevision),200).body.profile
}

// A snapshot of the resolution as comparable data, without the digest that depends on identifiers.
export const outcome=resolution=>resolution.ok?{ok:true,revision:resolution.value.profileRevision,
  port:resolution.value.endpoint?.port??null,model:resolution.value.model,policyRevision:resolution.value.policyRevision}
  :{ok:false,code:resolution.error.code,reason:resolution.error.reason,action:resolution.error.action}
