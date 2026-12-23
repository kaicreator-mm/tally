// DEPLOY phase: content-addressed artifacts with a sha256 manifest and a rollback chain, plus a
// controlled node:http static server. The server serves only manifest-listed files from the pinned
// copy, sends CSP on every response, answers /healthz with the real pin, refuses a busy port instead
// of replacing whoever holds it, and stopping it can only ever close its own handle.
import {createServer,get,type Server} from 'node:http'
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {sha256,stableStringify,SITE_FILES} from './envelopes.ts'
import type {DeployedFile,Manifest,ServerState} from './types.ts'

const CSP_HEADER="default-src 'self'; connect-src 'none'"
const TEXT_PLAIN='text/plain; charset=utf-8'
const CONTENT_TYPES:Record<string,string>={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.md':'text/markdown; charset=utf-8'}

export function serveOnlyFiles(files:Record<string,string>):DeployedFile[]{
 const out:DeployedFile[]=[]
 for(const name of SITE_FILES){
  const text=files[name]
  if(typeof text!=='string')continue
  out.push({path:name,sha256:sha256(Buffer.from(text,'utf8')),bytes:Buffer.byteLength(text,'utf8')})
 }
 return out
}
type LoadedFile={path:string,bytes:Buffer,sha256:string}

export type DeploymentStoreOptions={deployDir:string}
export function createDeploymentStore(opts:DeploymentStoreOptions){
 const dir=resolve(opts.deployDir)
 mkdirSync(dir,{recursive:true})
 let activeManifest:Manifest|null=null
 const loadPin=(pin:string):{files:LoadedFile[],manifest:Manifest}|null=>{
  const pinDir=join(dir,pin)
  const manifestPath=join(pinDir,'manifest.json')
  if(!existsSync(manifestPath))return null
  let manifest:Manifest
  try{manifest=JSON.parse(readFileSync(manifestPath,'utf8')) as Manifest}catch{return null}
  const files:LoadedFile[]=[]
  for(const f of manifest.files){
   try{
    const bytes=readFileSync(join(pinDir,f.path))
    if(sha256(bytes)!==f.sha256)return null
    files.push({path:f.path,bytes,sha256:f.sha256})
   }catch{return null}
  }
  return files.length===manifest.files.length?{files,manifest}:null
 }
 const readManifest=(pin:string):Manifest|null=>loadPin(pin)?.manifest??null

 function deployFromBytes(input:{files:Record<string,string>,commit:string,tree:string,now:number}):
   {ok:true,pin:string,manifest:Manifest,files:DeployedFile[]}|{ok:false,reasons:string[]}{
  const wanted=serveOnlyFiles(input.files)
  if(wanted.length===0)return {ok:false,reasons:['NO_SERVABLE_FILES']}
  const previous=activeManifest?{pin:activeManifest.pin,manifestSha256:activeManifest.manifestSha256}:null
  const payload={kind:'simulation-deployment' as const,pin:'',commit:input.commit,tree:input.tree,
   createdAt:input.now,files:wanted,manifestSha256:'',previous}
  const pin=sha256(stableStringify({commit:input.commit,files:wanted})).slice(0,16)
  const manifest:Manifest={...payload,pin,manifestSha256:''}
  manifest.manifestSha256=sha256(stableStringify(manifest))
  const pinDir=join(dir,pin)
  if(!existsSync(join(pinDir,'manifest.json'))){
   mkdirSync(pinDir,{recursive:true})
   for(const f of wanted)writeFileSync(join(pinDir,f.path),Buffer.from(input.files[f.path]!,'utf8'))
   writeFileSync(join(pinDir,'manifest.json'),stableStringify(manifest)+'\n')
   writeFileSync(join(pinDir,'manifest.sha256'),manifest.manifestSha256+'\n')
  }
  activeManifest=manifest
  return {ok:true,pin,manifest,files:wanted}
 }
 function active():{pin:string,manifest:Manifest,files:LoadedFile[]}|null{
  if(!activeManifest)return null
  const loaded=loadPin(activeManifest.pin)
  return loaded?{pin:activeManifest.pin,manifest:loaded.manifest,files:loaded.files}:null
 }
 function markActive(pin:string):Manifest|null{
  const m=readManifest(pin)
  if(!m)return null
  activeManifest=m
  return m
 }
 function rollbackTo(pin?:string):{ok:true,from:string,to:string,manifest:Manifest}|{ok:false,reasons:string[]}{
  const from=activeManifest
  if(!from)return {ok:false,reasons:['NO_ACTIVE_DEPLOYMENT']}
  const target=pin??from.previous?.pin
  if(!target)return {ok:false,reasons:['NO_ROLLBACK_TARGET']}
  if(target===from.pin)return {ok:false,reasons:['ROLLBACK_TO_SELF']}
  const loaded=loadPin(target)
  if(!loaded)return {ok:false,reasons:['ROLLBACK_TARGET_UNVERIFIABLE:'+target]}
  const manifest:Manifest={...loaded.manifest,previous:{pin:from.pin,manifestSha256:from.manifestSha256},manifestSha256:''}
  manifest.manifestSha256=sha256(stableStringify(manifest))
  writeFileSync(join(dir,target,'manifest.json'),stableStringify(manifest)+'\n')
  writeFileSync(join(dir,target,'manifest.sha256'),manifest.manifestSha256+'\n')
  activeManifest=manifest
  return {ok:true,from:from.pin,to:target,manifest}
 }
 function listPins():string[]{return activeManifest?[activeManifest.pin]:[]}
 return {deployFromBytes,active,rollbackTo,markActive,deployDir:dir,pinDir:(pin:string)=>join(dir,pin),
  manifestOf:readManifest,listPins}
}
export type DeploymentStore=ReturnType<typeof createDeploymentStore>

export type StartResult=
 |{ok:true,host:string,port:number,pin:string,commit:string,tree:string}
 |{ok:false,reasons:string[]}

export type RunningServer={
 state():ServerState
 stop():Promise<{ok:boolean,reasons:string[]}>
 handle:Server
}
export function startStaticServer(opts:{store:DeploymentStore,host?:string,port?:number}):
  Promise<StartResult&{server?:RunningServer}>{
 const active=opts.store.active()
 if(!active)return Promise.resolve({ok:false,reasons:['NO_ACTIVE_DEPLOYMENT']})
 const byPath=new Map<string,LoadedFile>(active.files.map(f=>['/'+f.path,f]))
 let servedRequests=0
 const startedAt=Date.now()
 const server:Server=createServer((req,res)=>{
  const finish=(code:number,body:Buffer,type?:string)=>{
   const headers:Record<string,string|number>={
    'Content-Type':type??'application/json; charset=utf-8',
    'Content-Security-Policy':CSP_HEADER,
    'X-Content-Type-Options':'nosniff',
    'Cache-Control':'no-store',
   }
   if(code!==405)headers['Content-Length']=body.length
   res.writeHead(code,headers)
   res.end(req.method==='HEAD'?undefined:body)
  }
  const healthBody=Buffer.from(stableStringify({
   ok:true,pin:active.pin,commit:active.manifest.commit,tree:active.manifest.tree,
   uptimeMs:Date.now()-startedAt,servedRequests})+'\n','utf8')
  const health=()=>finish(200,healthBody)
  try{
   if(req.method!=='GET'&&req.method!=='HEAD')return finish(405,Buffer.from(''))
   const url=new URL(req.url??'/',`http://${req.headers.host??'localhost'}`)
   const raw=url.pathname
   if(raw==='/healthz'){servedRequests++;return health()}
   if(raw.includes('..')||raw.includes('\\')||raw.includes('%')||raw.includes('\0'))
    return finish(400,Buffer.from(`bad path\n`),TEXT_PLAIN)
   servedRequests++
   const file=byPath.get(raw)??(raw==='/'?byPath.get('/index.html'):undefined)
   if(!file)return finish(404,Buffer.from(`not found\n`),TEXT_PLAIN)
   const ext=file.path.slice(file.path.lastIndexOf('.'))
   finish(200,file.bytes,CONTENT_TYPES[ext]??'application/octet-stream')
  }catch{
   try{finish(400,Buffer.from(`bad request\n`),TEXT_PLAIN)}catch{/* socket gone */}
  }
 })
 const host=opts.host??'0.0.0.0'
 const port=opts.port??2000
 return new Promise(resolve=>{
  const refuse=(reason:string)=>{server.close();server.closeAllConnections?.();resolve({ok:false,reasons:[reason]})}
  server.once('error',err=>refuse('LISTEN_'+(err as NodeJS.ErrnoException).code))
  server.listen(port,host,()=>{
   const address=server.address()
   const bound=address&&typeof address==='object'?address.port:port
   const state:ServerState={running:true,host,port:bound,pin:active.pin,startedAt,servedRequests:0}
   resolve({ok:true,host,port:bound,pin:active.pin,commit:active.manifest.commit,tree:active.manifest.tree,
    server:{
     handle:server,
     state:()=>({...state,servedRequests}),
     stop:()=>new Promise(done=>{
      state.running=false
      server.closeAllConnections?.()
      server.close(()=>done({ok:true,reasons:[]}))
     }),
    }})
  })
 })
}

export type HealthResult={ok:boolean,reasons:string[],pin:string|null,latencyMs:number|null}
export async function probeHealth(port:number,path='/healthz',timeoutMs=1500):Promise<HealthResult>{
 const started=Date.now()
 return new Promise(resolve=>{
  const req=get({host:'127.0.0.1',port,path,timeout:timeoutMs},res=>{
   const chunks:Buffer[]=[]
   res.on('data',c=>chunks.push(c))
   res.on('end',()=>{
    const body=Buffer.concat(chunks).toString('utf8')
    let pin:string|null=null
    try{const parsed=JSON.parse(body) as {pin?:unknown};pin=typeof parsed.pin==='string'?parsed.pin:null}catch{/* not json */}
    const ok=res.statusCode===200&&pin!==null
    resolve({ok,reasons:ok?[]:['HEALTH_STATUS_'+String(res.statusCode)],pin,latencyMs:Date.now()-started})
   })
  })
  req.on('timeout',()=>{req.destroy();resolve({ok:false,reasons:['HEALTH_TIMEOUT'],pin:null,latencyMs:Date.now()-started})})
  req.on('error',err=>resolve({ok:false,reasons:['HEALTH_'+(err as NodeJS.ErrnoException).code],pin:null,latencyMs:Date.now()-started}))
 })
}
export async function waitHealthy(port:number,opts?:{timeoutMs?:number,intervalMs?:number}):Promise<HealthResult>{
 const timeoutMs=opts?.timeoutMs??5000,intervalMs=opts?.intervalMs??200
 const deadline=Date.now()+timeoutMs
 let last:HealthResult=await probeHealth(port,'/healthz',Math.min(1500,timeoutMs))
 while(!last.ok&&Date.now()<deadline){
  await new Promise(r=>setTimeout(r,intervalMs))
  last=await probeHealth(port,'/healthz',Math.min(1500,Math.max(200,deadline-Date.now())))
 }
 return last
}
