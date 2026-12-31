import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
// Offline by default. Only this operator-side adapter ever sees credentials.
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,mkdirSync,existsSync,renameSync,unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {parseJson} from './core/fields.mjs'
import {importJsonl} from './core/dataset.mjs'
const hash=x=>createHash('sha256').update(x).digest('hex')
const ensure=(ok,reason)=>{if(!ok)throw Error(reason)}
const nonempty=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=256
const decode=x=>new TextDecoder('utf-8',{fatal:true}).decode(x)
const limit=32768
const directionPrompt={
 'zh-my':'Translate Chinese (zh) to Burmese/Myanmar (my). Return only the Burmese/Myanmar translation.\n',
 'my-zh':'Translate Burmese/Myanmar (my) to Chinese (zh). Return only the Chinese translation.\n'
}

async function jsonl(raw,held=false){
 const rows=[]
 const properties=Object.fromEntries(['id','group','direction','role','source','target','origin']
  .map(k=>[k,{type:'string',required:true,minLength:1,maxLength:['source','target'].includes(k)?4096:256}]))
 properties.role.enum=held?['DEV_SELECTION','RETENTION','INDEPENDENT_EVAL']:['FIT']
 properties.direction.enum=['zh-my','my-zh']
 const source={path:'input.jsonl',bytes:raw.length,sha256:hash(raw)}
 await importJsonl([raw],{source,schema:{type:'object',properties},maxRows:256,maxBytes:limit,maxLineBytes:limit},{
  stage:batch=>rows.push(...batch.map(x=>x.value)),commit:()=>{},rollback:()=>{rows.length=0}
 })
 return rows
}

async function remote(send,url,options,hops=0){
 const response=await send(url,{...options,redirect:options.method?'error':'manual',signal:AbortSignal.timeout(45000)})
 if(!options.method&&response.status>=300&&response.status<400){
  await response.body?.cancel()
  const next=new URL(response.headers.get('location'),url)
  ensure(hops<3&&next.protocol==='https:'&&!next.port&&!next.username&&!next.password&&
   /(^|\.)(huggingface\.co|hf\.co)$/.test(next.hostname),'HF_REDIRECT')
  return remote(send,next.href,options,hops+1)
 }
 ensure(response.ok&&response.body,'PROVIDER_FAILED')
 if(options.headers?.['Accept-Encoding']==='identity'){
  const encoding=response.headers.get('content-encoding')
  ensure(!encoding||encoding.trim().toLowerCase()==='identity','HF_CONTENT_ENCODING')
 }
 const chunks=[]
 let n=0
 for await(const chunk of response.body){
  n+=chunk.length
  ensure(n<=limit,'RESPONSE_LIMIT')
  chunks.push(chunk)
 }
 return Buffer.concat(chunks)
}

async function generate(plan,source,dir,protectedRows,{send,key,retry,online}){
 const {seeds,budget}=plan
 ensure(Array.isArray(seeds)&&seeds.length&&Number.isSafeInteger(budget)&&budget>=seeds.length&&budget<=64,'BUDGET')
 const prompts=seeds.map(s=>{
  ensure(s.role==='FIT'&&nonempty(s.group)&&nonempty(s.id)&&nonempty(s.source)&&
   ['zh-my','my-zh'].includes(s.direction)&&Object.keys(s).length===5,'SEED')
  return directionPrompt[s.direction]+s.source
 })
 ensure(new Set(seeds.map(s=>s.id)).size===seeds.length,'DUPLICATE_ID')
 Object.assign(source,{model:'deepseek-flash',promptDigest:hash(JSON.stringify(prompts)),budget})
 // Reserve no request unless even the largest documented translation can be exported.
 const worst=JSON.stringify({source:{...source,attempts:budget},protected:protectedRows,
  rows:seeds.map(s=>({...s,origin:'teacher',target:'x'.repeat(4096)}))})
 ensure(worst.length<=limit&&seeds.length+protectedRows.length<=256,'BATCH_LIMIT')
 const identity=hash(JSON.stringify([{...source,promptDigest:undefined},plan.protectedDigest]))
 const seedHashes=seeds.map(s=>hash(JSON.stringify(s)))
 mkdirSync(dir,{recursive:true,mode:0o700})
 const lock=join(dir,'active')
 writeFileSync(lock,identity,{flag:'wx',mode:0o600})
 try{
  const path=join(dir,'checkpoint.json')
  const state=existsSync(path)?parseJson(readFileSync(path,'utf8')):{identity,seedHashes,attempts:0,rows:[],pending:false}
  ensure(state.identity===identity&&state.seedHashes.every((x,i)=>x===seedHashes[i]),'CHANGED_PLAN')
  ensure(state.rows.length<=seeds.length&&state.attempts+seeds.length-state.rows.length<=budget,'BUDGET')
  // Recheck prior outputs too. Quotes and backslashes expand on JSON export.
  const reserved=state.rows.reduce((n,row)=>n+JSON.stringify(row.target).length-2-4096,worst.length)
  ensure(reserved<=limit,'BATCH_LIMIT')
  state.seedHashes=seedHashes
  const save=()=>{
   writeFileSync(path+'.tmp',JSON.stringify(state),{mode:0o600,flush:true})
   renameSync(path+'.tmp',path)
  }
  let projected=reserved
  while(state.rows.length<seeds.length){
   ensure(!state.pending||retry,'CHECK_PREVIOUS_CHARGE')
   ensure(state.attempts<budget,'BUDGET')
   ensure(online&&nonempty(key),'TEACHER_DISABLED')
   const i=state.rows.length
   state.pending=true
   state.attempts++
   save()
   const body=JSON.stringify({model:source.model,thinking:{type:'disabled'},temperature:0,
    messages:[{role:'user',content:prompts[i]}],max_tokens:512,stream:false})
   const response=parseJson(decode(await remote(send,'https://api.deepseek.com/chat/completions',{
    method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body
   })))
   const choice=response.choices?.[0],target=choice?.message?.content?.trim()
   ensure(choice?.finish_reason==='stop'&&target&&target.length<=4096&&!choice.message.reasoning_content,'INCOMPLETE')
   projected+=JSON.stringify(target).length-2-4096
   ensure(projected<=limit,'BATCH_LIMIT')
   state.rows.push({...seeds[i],origin:'teacher',target})
   state.pending=false
   save()
  }
  source.attempts=state.attempts
  return state.rows
 }finally{unlinkSync(lock)}
}

export async function factory(plan,dir,options={}){
 const {kind,locator,revision,license,purpose}=plan
 ensure([locator,revision,license].every(nonempty)&&! /^(unknown|none|n\/a)$/i.test(license)&&purpose==='FIT','PERMISSION')
 const source={kind,locator,revision,license,purpose}
 const protectedRows=plan.protected?await jsonl(readFileSync(plan.protected),true):[]
 const config={send:fetch,...options}
 let rows
 if(kind==='teacher'){
  const worker=fileURLToPath(new URL('../../../apps/tally-host/src/specialization/worker.py',import.meta.url))
  const check=spawnSync(process.platform==='win32'?'python':'python3',['-I','-B',worker,'check-seeds'],{
   input:JSON.stringify([plan.seeds,protectedRows]),timeout:15000,env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot}
  })
  ensure(check.status===0,'PROTECTED_OR_INVALID_SEED')
  rows=await generate({...plan,protectedDigest:hash(JSON.stringify(protectedRows))},source,dir,protectedRows,config)
 }else{
  let raw
  if(kind==='hf'){
   ensure(config.online&&/^[a-f0-9]{40}$/.test(revision)&&/^[a-f0-9]{64}$/.test(plan.fileDigest)&&
    /^[\w-]+\/[\w-]+\/[\w-]+\.jsonl$/.test(locator),'HF_DISABLED_OR_UNPINNED')
   const [owner,repo,file]=locator.split('/')
   raw=await remote(config.send,'https://huggingface.co/datasets/'+owner+'/'+repo+'/resolve/'+revision+'/'+file,{headers:{'Accept-Encoding':'identity'}})
   ensure(hash(raw)===plan.fileDigest,'HF_INTEGRITY')
   source.fileDigest=plan.fileDigest
  }else{
   ensure(kind==='local','SOURCE')
   raw=readFileSync(plan.path)
  }
  rows=await jsonl(raw)
  ensure(rows.every(r=>r.origin===kind),'ORIGIN')
 }
 const batch=JSON.stringify({source,rows,protected:protectedRows})
 ensure(batch.length<=limit&&rows.length+protectedRows.length<=256,'BATCH_LIMIT')
 return batch
}

if(import.meta.main){
 const [plan,dir,out,...flags]=process.argv.slice(2)
 ensure(out&&!existsSync(out),'NEW_OUTPUT_REQUIRED')
 const result=await factory(parseJson(readFileSync(plan,'utf8')),dir,{
  online:flags.includes('--online'),retry:flags.includes('--retry'),key:process.env.DEEPSEEK_API_KEY
 })
 writeFileSync(out,result,{flag:'wx',mode:0o600})
 console.log(hash(result))
}
