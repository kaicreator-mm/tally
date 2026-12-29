// The host's own direct LLM provider: the settings port (read/probe/save) for the LLM kind and the
// one-call generation interface. It talks straight HTTPS to the configured base URL, validates the
// model against the live /models list, keeps the key only in the secrets directory and only inside
// probe/save inputs, and answers with typed failures instead of provider detail. A provider error
// body is never parsed into a message, never logged and never stored.
import {join} from 'node:path'
import {Refusal} from '../ports/index.ts'
import type {Store} from '../storage/index.ts'
import {fileSecrets} from './secrets.ts'
import type {Secrets} from './secrets.ts'
import {ALLOWED_HOSTS,llmKey,llmModel,llmName,llmUrl,parseCompletion,parseModels} from './values.ts'
import type {KeySource,LlmProfile} from './values.ts'
import type {DirectLlmRecord} from './schema.ts'
import {digest} from '../../../../packages/tally-engineering-business/v220.ts'

// What the generic settings flow may hand to probe/save besides the profile itself. The key and
// the removal wish exist only here: they are never a profile field, never echoed and never stored.
export type SecretInput={key?:string,removeKey?:boolean,check?:{id:string,expires:number}}
// The check receipt a save is bound to, as the store records it.
export type CheckReceipt={id:string,expires:number,digest:string}

export type DirectLlmOptions={
 store:Store,
 // The data directory; the secrets live in a dedicated directory inside it.
 dataDir:string,
 env?:NodeJS.ProcessEnv,
 fetch?:typeof globalThis.fetch,
 hosts?:readonly string[],
 log?:(row:Record<string,unknown>)=>void,
 limits?:{modelsMs?:number,modelsBytes?:number,completeMs?:number,completeBytes?:number},
}
export type CompleteInput={projectId:string,phase:string,input:string}
export type CompleteReply={id:string,model:string,content:string,digest:string}
export type DirectScope=Readonly<{actor:string,projectId:string}>
export type DirectLlm={
 profiles:{
  read:(scope:DirectScope)=>{scope:DirectScope,value:LlmProfile[]},
  probe:(scope:DirectScope,x:object,secret?:SecretInput)=>
   Promise<{scope:DirectScope,value:boolean}>,
  save:(scope:DirectScope,x:{projectId?:unknown,alias?:unknown,url?:unknown,model?:unknown,revision?:unknown},
   fence:unknown,secret?:SecretInput)=>{scope:DirectScope,value:boolean}},
 complete(input:CompleteInput):Promise<CompleteReply>,
 // The current state without a value, for callers that compose other views. The revision-0 draft
 // stands in when nothing is stored; the settings list never presents it as a row.
 profile(projectId:string):LlmProfile,
}

const MODELS_MS=15000,MODELS_BYTES=1048576,COMPLETE_MS=120000,COMPLETE_BYTES=4194304
const reply=<S,T>(scope:S,value:T)=>({scope,value})

// A bounded body: the response stream is capped, the deadline races every read, and tripping
// either cancels the stream. A mock without a stream falls back to the buffered read with the
// same cap.
async function bodyOf(response:Response,maxBytes:number,signal?:AbortSignal):Promise<Uint8Array>{
 const stream=response.body
 if(!stream){
  const buffer=new Uint8Array(await response.arrayBuffer())
  if(buffer.byteLength>maxBytes)throw Error('LLM_UNAVAILABLE')
  return buffer
 }
 const reader=stream.getReader(),chunks:Uint8Array[]=[]
 let total=0
 const aborted=signal?new Promise<never>((_,reject)=>{signal.addEventListener('abort',
  ()=>reject(Error('LLM_UNAVAILABLE')),{once:true})}):null
 try{
  for(;;){
   const next=await (aborted?Promise.race([reader.read(),aborted]):reader.read())
   if(next.done)break
   total+=next.value.byteLength
   if(total>maxBytes)throw Error('LLM_UNAVAILABLE')
   chunks.push(next.value)
  }
 }finally{
  if(signal?.aborted)try{void reader.cancel()}catch{/* The deadline is the point. */}
 }
 const out=new Uint8Array(total);let at=0
 for(const chunk of chunks){out.set(chunk,at);at+=chunk.byteLength}
 return out
}

export function createDirectLlm(options:DirectLlmOptions):DirectLlm{
 const {store}=options
 const send=options.fetch??((...args:Parameters<typeof fetch>)=>globalThis.fetch(...args))
 const hosts=options.hosts??ALLOWED_HOSTS
 const env=options.env??process.env
 const log=options.log
 const limits={modelsMs:options.limits?.modelsMs??MODELS_MS,modelsBytes:options.limits?.modelsBytes??MODELS_BYTES,
  completeMs:options.limits?.completeMs??COMPLETE_MS,completeBytes:options.limits?.completeBytes??COMPLETE_BYTES}
 // The keys live in their own directory of the data directory, never beside the store's files.
 const secrets:Secrets=fileSecrets(join(options.dataDir,'secrets'))

 function environmentKey():string|null{
  const value=env.DEEPSEEK_API_KEY
  return typeof value==='string'&&/^[\x21-\x7e]{8,256}$/.test(value)?value:null
 }
 // The key a call may use: an input key first, then the stored one, then the host environment.
 function resolve(projectId:string,provided?:string):{key:string,source:'user'|'environment'}|null{
  if(provided)return {key:provided,source:'user'}
  const stored=secrets.read(projectId)
  if(stored)return {key:stored,source:'user'}
  const fromEnv=environmentKey()
  return fromEnv?{key:fromEnv,source:'environment'}:null
 }
 // Availability as the row states it, derived live so a revoked file or environment answers at once.
 function availability(projectId:string):{hasKey:boolean,keySource:KeySource}{
  if(secrets.read(projectId))return {hasKey:true,keySource:'user'}
  if(environmentKey())return {hasKey:true,keySource:'environment'}
  return {hasKey:false,keySource:null}
 }
 function rowOf(projectId:string){
  const row=store.select<DirectLlmRecord>(
   'SELECT project,name,url,model,revision,has_key,key_source,"check" FROM direct_llm WHERE project=?',[projectId],1)[0]
  if(!row)return null
  return {projectId:row.project,kind:'LLM' as const,alias:row.name,url:row.url,model:row.model,
   revision:row.revision,hasKey:row.has_key===1,keySource:row.key_source===''?null:row.key_source as KeySource,
   check:row.check}
 }
 // The current state as a caller composes views from it. With nothing stored this is the implicit
 // revision-0 draft — availability still live; the settings list never presents it as a row.
 function profile(projectId:string):LlmProfile{
  const row=rowOf(projectId)
  const live=availability(projectId)
  return row?
   {projectId,kind:'LLM',alias:row.alias,url:row.url,model:row.model,revision:row.revision,
    hasKey:live.hasKey,keySource:live.keySource}
  :{projectId,kind:'LLM',alias:'',url:'',model:'',revision:0,hasKey:live.hasKey,keySource:live.keySource}
 }

 // One HTTPS call. The deadline covers the handshake, the headers, the whole body and the parse:
 // a slow stream trips the same timer as a slow connect, and the stalled read is cancelled. Any
 // failure becomes one of three typed codes; a status, a header, a reason or a body never travel.
 async function call(url:string,init:RequestInit,timeoutMs:number,maxBytes:number):Promise<unknown>{
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),timeoutMs)
  try{
   let response:Response
   try{response=await send(url,{...init,signal:controller.signal})}
   catch{throw Error('LLM_UNAVAILABLE')}
   if(response.status>=500)throw Error('LLM_UNAVAILABLE')
   if(response.status>=400)throw Error('LLM_REJECTED')
   let text:string
   try{text=new TextDecoder('utf-8',{fatal:true}).decode(await bodyOf(response,maxBytes,controller.signal))}
   catch(error){throw error instanceof Error&&error.message==='LLM_UNAVAILABLE'?error:Error('LLM_UNAVAILABLE')}
   try{return JSON.parse(text)}catch{throw Error('LLM_UNAVAILABLE')}
  }finally{clearTimeout(timer)}
 }

 const profiles={
  read:(scope:{actor:string,projectId:string})=>{
   // Only a stored row is a configuration; the implicit draft never becomes a settings item.
   return reply(scope,rowOf(scope.projectId)?[profile(scope.projectId)]:[])
  },
  probe:async(scope:{actor:string,projectId:string},x:object,secret?:SecretInput)=>{
   const proposed=x as {url?:unknown,model?:unknown}
   let url:string,model:string
   try{url=llmUrl(proposed.url,hosts);model=llmModel(proposed.model)}catch{return reply(scope,false)}
   let provided:string|undefined
   try{
    if(typeof secret?.key==='string'&&secret.key!=='')provided=llmKey(secret.key)
   }catch{return reply(scope,false)}
   const resolved=resolve(scope.projectId,provided)
   if(!resolved)return reply(scope,false)
   try{
    const ids=parseModels(await call(url+'/models',{method:'GET',headers:{authorization:'Bearer '+resolved.key,
     accept:'application/json'}},limits.modelsMs,limits.modelsBytes))
    return reply(scope,ids.includes(model))
   }catch{
    log?.({event:'direct-llm/probe',outcome:'refused'})
    return reply(scope,false)
   }
  },
  save:(scope:{actor:string,projectId:string},
   x:{projectId?:unknown,alias?:unknown,url?:unknown,model?:unknown,revision?:unknown},_fence:unknown,secret?:SecretInput)=>{
   const alias=llmName(x.alias),url=llmUrl(x.url,hosts),model=llmModel(x.model)
   const revision=x.revision
   if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0)throw Error('REVISION')
   const provided=typeof secret?.key==='string'&&secret.key!==''?llmKey(secret.key):null
   // The configuration is committed first; the secret follows only after. A refused save (stale
   // revision, fenced store) can therefore never touch a key. The intended availability is known
   // before either happens: a fresh key, else the same key minus an explicit removal, else what is
   // already reachable.
   const before=availability(scope.projectId)
   const intended=provided?{hasKey:true,keySource:'user' as const}
    :secret?.removeKey===true
     ?(environmentKey()?{hasKey:true,keySource:'environment' as const}:{hasKey:false,keySource:null as KeySource})
     :before
   const receipt:CheckReceipt|null=secret?.check?{id:secret.check.id,expires:secret.check.expires,
    digest:digest({alias,url,model,revision})}:null
   const outcome=store.transact(store.snapshot().revision,tx=>{
    // Revision 0 creates the first row; any stored row must match the revision the check saw.
    const current=tx.get<{revision:number}>('SELECT revision FROM direct_llm WHERE project=?',[scope.projectId])
    if(current?current.revision!==revision:revision!==0)throw Error('STALE')
    tx.run('INSERT INTO direct_llm(project,name,url,model,revision,has_key,key_source,"check") VALUES(?,?,?,?,?,?,?,?) '
     +'ON CONFLICT(project) DO UPDATE SET name=excluded.name,url=excluded.url,model=excluded.model,'
     +'revision=excluded.revision,has_key=excluded.has_key,key_source=excluded.key_source,"check"=excluded."check"',
     [scope.projectId,alias,url,model,revision+1,intended.hasKey?1:0,intended.keySource??'',JSON.stringify(receipt)])
    return true
   })
   if(outcome.kind!=='applied')throw Error('STALE')
   if(secret?.removeKey===true&&!provided)secrets.remove(scope.projectId)
   if(provided)secrets.write(scope.projectId,provided)
   // A failed secret write after the commit leaves the row's availability claim behind; every read
   // derives availability live, so the UI still answers with the truth. Say so, without a value.
   const after=availability(scope.projectId)
   log?.({event:'direct-llm/save',revision:revision+1,hasKey:after.hasKey,keySource:after.keySource,
    ...(after.hasKey===intended.hasKey&&after.keySource===intended.keySource?{}:{outcome:'secret-pending'})})
   return reply(scope,true)
  },
 }

 async function complete({projectId,phase,input}:CompleteInput):Promise<CompleteReply>{
  if(typeof projectId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(projectId))throw new Refusal(404,'NOT_FOUND')
  if(typeof phase!=='string'||!phase.trim()||phase.length>64)throw new Refusal(422,'INVALID_INPUT')
  if(typeof input!=='string'||!input.trim()||input.length>32768)throw new Refusal(422,'INVALID_INPUT')
  // Existing project credentials remain isolated. No automatic promotion.
  const service=rowOf(projectId)?projectId:'@services'
  const row=rowOf(service)
  if(!row)throw new Refusal(503,'SOURCE_UNAVAILABLE')
  const resolved=resolve(service)
  if(!resolved)throw new Refusal(503,'SOURCE_UNAVAILABLE')
  let parsed:ReturnType<typeof parseCompletion>
  try{
   const url=llmUrl(row.url,hosts)
   const answer=await call(url+'/chat/completions',{method:'POST',
    headers:{authorization:'Bearer '+resolved.key,'content-type':'application/json',accept:'application/json'},
    body:JSON.stringify({model:row.model,messages:[{role:'user',content:input}]})},
    limits.completeMs,limits.completeBytes)
   parsed=parseCompletion(answer,row.model)
  }catch(error){
   log?.({event:'direct-llm/complete',outcome:'refused'})
   if(error instanceof Refusal)throw error
   if(!(error instanceof Error))throw new Refusal(503,'SOURCE_UNAVAILABLE')
   throw new Refusal(503,'SOURCE_UNAVAILABLE')
  }
  log?.({event:'direct-llm/complete',outcome:'ok'})
  return {id:parsed.id,model:parsed.model,content:parsed.content,
   digest:digest({projectId,phase,input,model:parsed.model,id:parsed.id,content:parsed.content})}
 }

 return {profiles,complete,profile}
}
