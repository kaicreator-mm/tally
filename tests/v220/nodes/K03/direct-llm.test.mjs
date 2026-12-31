import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,readdirSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {registerMigrations,withCutover,registerRoutes} from '../../../../apps/tally-host/src/routes/index.ts'
import {createNew,openKnown} from '../../../../apps/tally-host/src/storage/index.ts'
import {createDirectLlm} from '../../../../apps/tally-host/src/direct-llm/index.ts'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'

process.setMaxListeners(50)
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..')

const KEY='sk-test-1234567890abcdef',ENV_KEY='sk-envkey-1234567890ab',SECRET_ERROR='TOPSECRET-ERROR-DETAIL'
const BASE='https://api.deepseek.com'
const MODELS_BODY={object:'list',data:[{id:'deepseek-flash',object:'model',owned_by:'deepseek'},
 {id:'deepseek-v4-pro',object:'model',owned_by:'deepseek'}]}
const completion=(model='deepseek-flash',content='hello world')=>({id:'cmp-123',object:'chat.completion',created:1766500000,
 model,choices:[{index:0,message:{role:'assistant',content},finish_reason:'stop'}],
 usage:{prompt_tokens:5,completion_tokens:2,total_tokens:7}})

// A provider stand-in on loopback: it records the calls, never touches the network and answers the
// two documented endpoints. It can be told to fail so error handling can be judged.
function mockFetch(state){
 return async (url,init)=>{
  state.calls.push({url:String(url),method:init?.method,authorization:init?.headers?.authorization,
   body:typeof init?.body==='string'?init.body:null})
  const u=String(url)
  if(u.endsWith('/models')){
   if(state.modelsStatus===500)return new Response(SECRET_ERROR,{status:500})
   if(state.modelsGarbage)return new Response('{"object":"list",data:[', {status:200,headers:{'content-type':'application/json'}})
   return new Response(JSON.stringify(state.models??MODELS_BODY),{status:200,headers:{'content-type':'application/json'}})
  }
  if(u.endsWith('/chat/completions')){
   if(state.chatStatus===500)return new Response(SECRET_ERROR,{status:500})
   if(state.chatWrong)return new Response(JSON.stringify({...completion(model=>'deepseek-v4-pro')}),{status:200})
   return new Response(JSON.stringify(completion()),{status:200,headers:{'content-type':'application/json'}})
  }
  return new Response('not found',{status:404})
 }
}

async function setup(t,{log,cutover=false}={}){
 const directory=mkdtempSync(join(tmpdir(),'tally-direct-llm-'))
 const migrations=cutover?withCutover([]):registerMigrations()
 const {store}=createNew({directory,namespace:'tally',migrations})
 t.after(()=>{try{store.close()}catch{/* a test may have closed it for the reopen case */}})
 const state={calls:[],modelsStatus:0,modelsGarbage:false,chatStatus:0,chatWrong:false,models:null}
 const rows=[]
 // The environment is fixed so a host-side DEEPSEEK_API_KEY cannot leak into the assertions.
 const host=registerRoutes(store,{origin:ORIGIN,directEnv:{},...(log?{log:r=>{rows.push(r)}}:{}),
  directFetch:mockFetch(state)})
 const client=browser(host)
 const post=(path,body)=>client.send('POST','/api/v1/'+path,body)
 const get=(path,query)=>host.handle({method:'GET',path:'/api/v1/'+path,cookie:client.cookie,query})
 const actor=(await post('session',{name:'alice',password:PASSWORD,firstRun:true})).body.session.accountId
 const p='/api/v1/projects'
 const projectId=(await client.command(p,{commandId:'p',scope:{kind:'GLOBAL'},action:'createProject',payload:{name:'Orders'}})).body.evidenceRefs[0]
 const config={projectId,kind:'LLM',alias:'deepseek',url:BASE,model:'deepseek-flash',revision:0}
 return {store,directory,host,client,post,get,projectId,config,state,logRows:rows,directLlm:host.directLlm}
}

// Every byte that left the host or reached its store, for the leak assertions.
function exposed(setupState,key){
 const {host,directory,logRows}=setupState
 const parts=[JSON.stringify(host.routes),JSON.stringify(logRows)]
 const scan=path=>{
  for(const entry of readdirSync(path,{withFileTypes:true})){
   const full=join(path,entry.name)
   if(entry.isDirectory()){if(entry.name!=='secrets')scan(full);continue}
   parts.push(readFileSync(full,'latin1'))
  }
 }
 scan(directory)
 return parts.join('\n').includes(key)
}

test('first save from the revision-0 draft stores name, url, model, availability and receipt, never the key',async t=>{
 const s=await setup(t,{log:true})
 t.after(()=>rmSync(s.directory,{recursive:true,force:true,maxRetries:10,retryDelay:20}))
 const {post,get,config,projectId,store}=s
 assert.deepEqual((await get('settings',{projectId})).body.items,[])
 const proof=(await post('check',{...config,key:KEY})).body
 assert.equal(proof.passed,true)
 assert.ok(proof.checkId&&typeof proof.checkId==='string')
 assert.equal(JSON.stringify(proof).includes(KEY),false)
 // The probe really called the provider's model list with the bearer key.
 const modelCall=s.state.calls.find(c=>c.url===BASE+'/models')
 assert.equal(modelCall.authorization,'Bearer '+KEY)
 const saved=await post('settings',{...config,key:KEY,checkId:proof.checkId})
 assert.equal(saved.status,200)
 const row=saved.body
 assert.deepEqual(row,{projectId,kind:'LLM',alias:'deepseek',url:BASE,model:'deepseek-flash',
  revision:1,hasKey:true,keySource:'user'})
 assert.equal(JSON.stringify(row).includes(KEY),false)
 // The receipt of the bound check is a stored fact; it carries no key material either.
 const receipt=JSON.parse(store.select('SELECT "check" AS receipt FROM direct_llm WHERE project=?',
  [projectId],1)[0].receipt)
 assert.equal(receipt.id,proof.checkId)
 assert.ok(Number.isSafeInteger(receipt.expires)&&receipt.expires>Date.now())
 assert.equal(typeof receipt.digest,'string')
 // Readback states availability, never a value.
 const readback=(await get('settings',{projectId})).body.items
 assert.deepEqual(readback,[{projectId,kind:'LLM',alias:'deepseek',url:BASE,model:'deepseek-flash',
  revision:1,hasKey:true,keySource:'user'}])
 // The receipt and the store record carry no key material anywhere.
 assert.equal(exposed(s,KEY),false)
 // The secret file lives in its own directory of the data directory.
 const secretsDir=join(s.directory,'secrets')
 assert.ok(existsSync(join(secretsDir,`direct-llm-${projectId}.json`)))
 const stored=JSON.parse(readFileSync(join(secretsDir,`direct-llm-${projectId}.json`),'utf8'))
 assert.deepEqual(stored,{key:KEY})
 // An empty key preserves what is stored; the fresh probe uses the stored key.
 const next=(await post('check',{...config,revision:1})).body
 assert.equal(next.passed,true)
 const bump=await post('settings',{...config,revision:1,checkId:next.checkId})
 assert.equal(bump.status,200)
 assert.equal(bump.body.revision,2)
 assert.deepEqual([bump.body.hasKey,bump.body.keySource],[true,'user'])
 assert.equal(exposed(s,KEY),false)
})

test('the URL is judged before any byte leaves: scheme, host, credentials, query, hash, port',async t=>{
 const s=await setup(t)
 t.after(()=>rmSync(s.directory,{recursive:true,force:true,maxRetries:10,retryDelay:20}))
 const {post,config}=s
 for(const url of ['http://api.deepseek.com','https://user:pass@api.deepseek.com',
   'https://api.deepseek.com/x?y=1','https://api.deepseek.com/models#z','https://api.deepseek.com:8443',
   'https://api.deepseek.com/deep/x','not a url']){
  const reply=await post('check',{...config,url})
  assert.notEqual(reply.status,200,url)
 }
 // A structurally fine host the provider does not serve is refused by the probe, never dialed.
 const denied=await post('check',{...config,url:'https://other.example'})
 assert.equal(denied.status,200)
 assert.equal(denied.body.passed,false)
 assert.equal(s.state.calls.some(c=>String(c.url).includes('other.example')),false)
 assert.equal((await post('check',{...config,url:BASE+'/v1',key:KEY})).body.passed,true)
})

test('the model must be on the live list and the answer must be the documented shape',async t=>{
 const s=await setup(t)
 t.after(()=>rmSync(s.directory,{recursive:true,force:true,maxRetries:10,retryDelay:20}))
 const {post,config}=s
 s.state.models={object:'list',data:[{id:'deepseek-v4-pro',object:'model',owned_by:'deepseek'}]}
 const miss=await post('check',{...config,key:KEY})
 assert.equal(miss.body.passed,false)
 assert.equal(miss.body.checkId,'')
 s.state.models={object:'list',data:[{id:'deepseek-flash',object:'wrong',owned_by:'deepseek'}]}
 assert.equal((await post('check',{...config,key:KEY})).body.passed,false)
 s.state.models=MODELS_BODY
 assert.equal((await post('check',{...config,model:'deepseek-v4-pro',key:KEY})).body.passed,true)
 assert.equal((await post('check',{...config,model:'deepseek-chat',key:KEY})).body.passed,false)
})

test('a provider failure answers as a refused probe; its body never reaches a response or a log',async t=>{
 const s=await setup(t,{log:true})
 t.after(()=>rmSync(s.directory,{recursive:true,force:true,maxRetries:10,retryDelay:20}))
 const {post,config}=s
 s.state.modelsStatus=500
 const failed=await post('check',{...config,key:KEY})
 assert.equal(failed.body.passed,false)
 s.state.modelsGarbage=true
 assert.equal((await post('check',{...config,key:KEY})).body.passed,false)
 // No key, no probe: the check is refused without inventing a pass.
 assert.equal((await post('check',{...config})).body.passed,false)
 assert.equal(JSON.stringify(failed.body).includes(SECRET_ERROR),false)
 assert.equal(exposed(s,SECRET_ERROR),false)
})

test('revocation is explicit, immediate and leaves the configuration editable',async t=>{
 const s=await setup(t,{log:true})
 t.after(()=>rmSync(s.directory,{recursive:true,force:true,maxRetries:10,retryDelay:20}))
 const {post,get,config,projectId,directLlm}=s
 const proof=(await post('check',{...config,key:KEY})).body
 await post('settings',{...config,key:KEY,checkId:proof.checkId})
 // The removal wish rides with its own check, like any other field of the save.
 const off=(await post('check',{...config,revision:1,removeKey:true})).body
 const removed=await post('settings',{...config,revision:1,removeKey:true,checkId:off.checkId})
 assert.equal(removed.status,200)
 assert.deepEqual([removed.body.hasKey,removed.body.keySource],[false,null])
 assert.equal(existsSync(join(s.directory,'secrets',`direct-llm-${projectId}.json`)),false)
 const readback=(await get('settings',{projectId})).body.items[0]
 assert.deepEqual([readback.hasKey,readback.keySource],[false,null])
 await assert.rejects(()=>directLlm.complete({projectId,phase:'requirements',input:'hi'}),
  error=>error.code==='SOURCE_UNAVAILABLE')
 // Removing again is the same as removing once.
 const again=(await post('check',{...config,revision:2,key:KEY})).body
 assert.equal(again.passed,true)
 const second=await post('settings',{...config,revision:2,key:KEY,checkId:again.checkId})
 assert.equal(second.body.hasKey,true)
 const off2=(await post('check',{...config,revision:3,removeKey:true})).body
 const removed2=await post('settings',{...config,revision:3,removeKey:true,checkId:off2.checkId})
 assert.deepEqual([removed2.body.hasKey,removed2.body.keySource],[false,null])
})

test('the direct provider answers generation with the real id, model, content and a stable digest',async t=>{
 const s=await setup(t)
 t.after(()=>rmSync(s.directory,{recursive:true,force:true,maxRetries:10,retryDelay:20}))
 const {post,config,projectId,directLlm}=s
 const proof=(await post('check',{...config,key:KEY})).body
 await post('settings',{...config,key:KEY,checkId:proof.checkId})
 const reply=await directLlm.complete({projectId,phase:'requirements',input:'summarize the goal'})
 assert.deepEqual(s.state.calls.at(-1),{url:BASE+'/chat/completions',method:'POST',authorization:'Bearer '+KEY,
  body:JSON.stringify({model:'deepseek-flash',messages:[{role:'user',content:'summarize the goal'}]})})
 assert.equal(reply.id,'cmp-123')
 assert.equal(reply.model,'deepseek-flash')
 assert.equal(reply.content,'hello world')
 const expected=reply.digest
 assert.equal(typeof expected,'string')
 const again=await directLlm.complete({projectId,phase:'requirements',input:'summarize the goal'})
 assert.equal(again.digest,expected)
 const other=await directLlm.complete({projectId,phase:'architecture',input:'summarize the goal'})
 assert.notEqual(other.digest,expected)
 // A substituted model, a wrong finish reason and a changed id are refused as schema failures.
 s.state.chatWrong=true
 await assert.rejects(()=>directLlm.complete({projectId,phase:'requirements',input:'x'}),error=>error.code==='SOURCE_UNAVAILABLE')
 s.state.chatStatus=500
 await assert.rejects(()=>directLlm.complete({projectId,phase:'requirements',input:'x'}),error=>error.code==='SOURCE_UNAVAILABLE')
 assert.equal(exposed(s,SECRET_ERROR),false)
 for(const bad of [{projectId:'../elsewhere'},{phase:''},{input:'   '}])
  await assert.rejects(()=>directLlm.complete({...bad,input:bad.input??'x',phase:bad.phase??'requirements',projectId:bad.projectId??projectId}),
   error=>[404,422].includes(error.status??0))
})

test('the environment key is availability only and yields to a stored key',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tally-direct-llm-env-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>store.close())
 t.after(()=>rmSync(directory,{recursive:true,force:true,maxRetries:10,retryDelay:20}))
 const state={calls:[]}
 const env={DEEPSEEK_API_KEY:ENV_KEY}
 const provider=createDirectLlm({store,dataDir:directory,env,hosts:['api.deepseek.com','127.0.0.1'],
  fetch:mockFetch(state)})
 const scope=Object.freeze({actor:'a',projectId:'p1'})
 const row=provider.profile('p1')
 assert.deepEqual([row.hasKey,row.keySource],[true,'environment'])
 const probe=await provider.profiles.probe(scope,{url:BASE,model:'deepseek-flash'})
 assert.equal(probe.value,true)
 assert.equal(state.calls[0].authorization,'Bearer '+ENV_KEY)
 // A saved user key takes precedence; removing it falls back to the environment.
 await provider.profiles.save(scope,{projectId:'p1',alias:'ds',url:BASE,model:'deepseek-flash',revision:0},null,{key:KEY})
 const after=provider.profile('p1')
 assert.deepEqual([after.hasKey,after.keySource],[true,'user'])
 assert.equal(JSON.stringify(after).includes(KEY),false)
 provider.profiles.save(scope,{projectId:'p1',alias:'ds',url:BASE,model:'deepseek-flash',revision:1},null,{removeKey:true})
 const fallback=provider.profile('p1')
 assert.deepEqual([fallback.hasKey,fallback.keySource],[true,'environment'])
})

test('a refused save never touches the key',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tally-direct-llm-stale-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>store.close())
 t.after(()=>rmSync(directory,{recursive:true,force:true,maxRetries:10,retryDelay:20}))
 const provider=createDirectLlm({store,dataDir:directory,hosts:['api.deepseek.com','127.0.0.1'],fetch:mockFetch({calls:[]})})
 const scope=Object.freeze({actor:'a',projectId:'p1'})
 await provider.profiles.save(scope,{projectId:'p1',alias:'ds',url:BASE,model:'deepseek-flash',revision:0},null,{key:KEY})
 assert.equal(provider.profile('p1').revision,1)
 // A stale revision is refused before the secret mutation, so the stored key survives untouched.
 assert.throws(()=>provider.profiles.save(scope,{projectId:'p1',alias:'ds2',url:BASE,model:'deepseek-v4-pro',
  revision:5},null,{key:'sk-entirely-different-key-123'}),/STALE/)
 assert.equal(provider.profile('p1').alias,'ds')
 assert.deepEqual(JSON.parse(readFileSync(join(directory,'secrets','direct-llm-p1.json'),'utf8')),{key:KEY})
})

test('a slow provider body trips the same deadline as a slow connect',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tally-direct-llm-slow-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>store.close())
 t.after(()=>rmSync(directory,{recursive:true,force:true,maxRetries:10,retryDelay:20}))
 const never=new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{"object":"list"'))}})
 const provider=createDirectLlm({store,dataDir:directory,hosts:['api.deepseek.com','127.0.0.1'],
  limits:{modelsMs:80},fetch:async()=>new Response(never,{status:200,headers:{'content-type':'application/json'}})})
 const scope=Object.freeze({actor:'a',projectId:'p1'})
 const started=Date.now()
 assert.equal((await provider.profiles.probe(scope,{url:BASE,model:'deepseek-flash'})).value,false)
 assert.ok(Date.now()-started<5000)
})

test('a cold reopen keeps the configuration and the key works again',async t=>{
 const s=await setup(t)
 const {post,config,projectId,directory,store}=s
 const proof=(await post('check',{...config,key:KEY})).body
 await post('settings',{...config,key:KEY,checkId:proof.checkId})
 store.close()
 const reopened=openKnown({directory,namespace:'tally',migrations:registerMigrations()})
 assert.equal(reopened.kind,'opened')
 const store2=reopened.store
 // Both stores close before the directory goes away.
 t.after(()=>store2.close())
 t.after(()=>rmSync(s.directory,{recursive:true,force:true,maxRetries:10,retryDelay:20}))
 const state={calls:[]}
 const provider=createDirectLlm({store:store2,dataDir:directory,hosts:['api.deepseek.com','127.0.0.1'],fetch:mockFetch(state)})
 const row=provider.profile(projectId)
 assert.deepEqual([row.revision,row.hasKey,row.keySource],[1,true,'user'])
 assert.equal(JSON.stringify(row).includes(KEY),false)
 const reply=await provider.complete({projectId,phase:'requirements',input:'cold reopen'})
 assert.deepEqual([reply.id,reply.model,reply.content],['cmp-123','deepseek-flash','hello world'])
})

test('direct-llm/1 is registered after the cutover fence in every composition',async t=>{
 const ids=registerMigrations().map(item=>item.id)
 assert.ok(ids.includes('direct-llm/1'))
 assert.deepEqual(ids.slice(-6),['direct-llm/1','verifier-runs/1','handoff-dialog/1','engineering/1','extensions/1','extensions/2'])
 const cutoverIds=withCutover([{id:'zz/1',module:'zz',apply:()=>{}}]).map(item=>item.id)
 assert.deepEqual(cutoverIds.slice(-6),['direct-llm/1','verifier-runs/1','handoff-dialog/1','engineering/1','extensions/1','extensions/2'])
 assert.ok(cutoverIds.indexOf('direct-llm/1')>cutoverIds.indexOf('host-core/2'))
 // A store built through withCutover has the table and answers a first save.
 const s=await setup(t,{cutover:true})
 t.after(()=>rmSync(s.directory,{recursive:true,force:true,maxRetries:10,retryDelay:20}))
 const {post,config,store}=s
 const proof=(await post('check',{...config,key:KEY})).body
 const saved=await post('settings',{...config,key:KEY,checkId:proof.checkId})
 assert.equal(saved.status,200)
 const row={...store.select(
  'SELECT name,url,model,revision,has_key,key_source FROM direct_llm',[],10)[0]}
 assert.deepEqual(row,{name:'deepseek',url:BASE,model:'deepseek-flash',revision:1,has_key:1,key_source:'user'})
})

test('the value judges reject malformed provider answers before anything is forwarded',async t=>{
 const {llmUrl,llmUrlShape,llmKey,parseModels,parseCompletion}=await import(
  pathToFileURL(join(root,'apps/tally-host/src/direct-llm/values.ts')).href)
 assert.equal(llmUrl('https://api.deepseek.com'),BASE)
 assert.equal(llmUrl('https://api.deepseek.com/'),BASE)
 assert.equal(llmUrl('https://api.deepseek.com/v1'),BASE+'/v1')
 assert.equal(llmUrlShape('https://other.example'),'https://other.example')
 for(const bad of ['http://api.deepseek.com','https://api.deepseek.com?a=1',
  'https://api.deepseek.com#x','https://u@api.deepseek.com','https://api.deepseek.com:80','https://other.example'])
  assert.throws(()=>llmUrl(bad),bad)
 for(const bad of ['http://api.deepseek.com','https://api.deepseek.com?a=1',
  'https://api.deepseek.com#x','https://u@api.deepseek.com','https://api.deepseek.com:80','not a url'])
  assert.throws(()=>llmUrlShape(bad),bad)
 assert.throws(()=>llmKey('short'))
 assert.throws(()=>llmKey('has space inside'))
 assert.equal(llmKey('sk-abc12345-67890'),'sk-abc12345-67890')
 assert.deepEqual(parseModels({object:'list',data:[{id:'a',object:'model'},{id:'b',object:'model'}]}),['a','b'])
 for(const bad of [null,'x',{object:'x',data:[]},{object:'list',data:'x'},{object:'list',data:[{id:1}]},
  {object:'list',data:[{id:'a'},{id:'a'}]},42])
  assert.throws(()=>parseModels(bad),String(bad))
 const good=completion()
 assert.deepEqual(parseCompletion(good,'deepseek-flash'),{id:'cmp-123',model:'deepseek-flash',content:'hello world'})
 for(const [bad,asked] of [[null,'m'],['x',{...good,object:'text'},'deepseek-flash'],
  [{...good,choices:[{index:0,message:{role:'assistant',content:'x'},finish_reason:'length'}]},'deepseek-flash'],
  [{...good,choices:[{index:1,message:{role:'assistant',content:'x'},finish_reason:'stop'}]},'deepseek-flash'],
  [{...good,choices:[{index:0,message:{role:'user',content:'x'},finish_reason:'stop'}]},'deepseek-flash'],
  [{...good,choices:[{index:0,message:{role:'assistant',content:'  '},finish_reason:'stop'}]},'deepseek-flash'],
  [{...good,model:'deepseek-v4-pro'},'deepseek-flash']])
  assert.throws(()=>parseCompletion(bad,asked),JSON.stringify(bad))
})
