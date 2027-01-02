// G01 temporary Host + real SQLite test harness. Mounts the same r11Routes the production
// registerRoutes composition uses; sessions/projects are the real Host services on SQLite.
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHost} from '../../../../../apps/tally-host/src/entry.ts'
import {sqlitePorts} from '../../../../../apps/tally-host/src/storage/ports.ts'
import {HOST_CORE} from '../../../../../apps/tally-host/src/storage/schema.ts'
import {extensionMigration} from '../../../../../apps/tally-host/src/domains/state.ts'
import {r11WorkerMigrations} from '../../../../../apps/tally-host/src/domains/r11/worker.ts'
import {r11Routes,R11_MIGRATIONS} from '../../../../../apps/tally-host/src/routes/r11/index.ts'
import {createTestStore,openTestStore} from './sqlite-store.mjs'

export const ORIGIN='http://127.0.0.1:4173'
export const PASSWORD='correct horse battery'
const cheapHasher={hash:password=>'h:'+password,verify:(password,stored)=>stored==='h:'+password}

export const baseMigrations=()=>[...HOST_CORE,extensionMigration,...r11WorkerMigrations,...R11_MIGRATIONS]

export async function openStore(directory,{migrations=baseMigrations(),fresh=false,namespace='tally'}={}){
 const result=fresh?createTestStore({directory,namespace,migrations}):openTestStore({directory,namespace})
 if(result.kind!=='opened')throw Error(JSON.stringify(result))
 return result.store
}

export function tempDir(prefix='r11-g01-'){
 return mkdtempSync(join(tmpdir(),prefix))
}
function cleanupDir(dir){
 try{rmSync(dir,{recursive:true,force:true,maxRetries:50,retryDelay:50})}catch{}
}

export async function makeHost(store,r11={},idsState={n:0}){
 const base=sqlitePorts(store)
 const ports={...base,clock:{now:()=>new Date().toISOString()},ids:{next:()=>`id_${String(++idsState.n).padStart(3,'0')}`},
  log:{write(){}}}
 const host=createHost(ports,{origin:ORIGIN,hasher:cheapHasher,
  mount:sessions=>r11Routes({store,options:r11,sessions,projects:ports.projects})})
 return {host,ports}
}

export function browser(host){
 const jar={}
 let currentHost=host
 const send=async(method,path,body,override={})=>{
  const request={method,path,origin:ORIGIN,body,...override}
  if(jar.cookie)request.cookie=jar.cookie
  if(jar.csrf)request.csrf=jar.csrf
  const reply=await currentHost.handle(request)
  const set=[reply.headers?.['set-cookie']??[]].flat()[0]
  if(set){if(/Max-Age=0\b/.test(set))delete jar.cookie;else jar.cookie=set.split(';')[0]}
  if(reply.status===200&&reply.body?.session?.csrfToken)jar.csrf=reply.body.session.csrfToken
  return reply
 }
 return {
  get cookie(){return jar.cookie},get csrf(){return jar.csrf},
  setHost(next){currentHost=next},
  send,
  command(path,{action,scope,payload,commandId,expectedRevision=0}){
   return send('POST',path,{schemaVersion:1,commandId,scope,expectedRevision,action,payload})
  },
 }
}

export async function login(host,name='owner',password=PASSWORD,firstRun=true){
 const client=browser(host)
 const reply=await client.send('POST','/api/v1/session',{name,password,firstRun})
 assert.equal(reply.status,200,JSON.stringify(reply.body))
 client.accountId=reply.body.session.accountId
 return client
}

export async function createProject(client,name='Project'){
 const reply=await client.command('/api/v1/projects',{commandId:'create-'+name,action:'createProject',scope:{kind:'GLOBAL'},payload:{name}})
 assert.equal(reply.status,202,JSON.stringify(reply.body))
 const projectId=reply.body.evidenceRefs[0]
 const versionReply=await client.command('/api/v1/projects/'+projectId+'/versions',{
  commandId:'version-'+name,action:'createVersion',scope:{kind:'PROJECT',projectId,versionId:null},payload:{canonicalVersion:'v1'}})
 assert.equal(versionReply.status,202,JSON.stringify(versionReply.body))
 return {projectId,versionId:versionReply.body.evidenceRefs[0]}
}

export function r11Client(_host,client){
 const get=async scope=>{
  const reply=await client.send('GET','/api/v1/engineering/r11',undefined,
   {query:{projectId:scope.projectId,versionId:scope.versionId}})
  return reply
 }
 const post=async(scope,body)=>{
  const reply=await client.send('POST','/api/v1/engineering/r11',{projectId:scope.projectId,versionId:scope.versionId,...body})
  return reply
 }
 return {get,post}
}

export async function world(t,{r11={},fresh=true,directory=tempDir(),migrations=baseMigrations()}={}){
 const store=await openStore(directory,{fresh,migrations})
 const ctx={directory,store,r11,client:null,host:null,ports:null,idsState:{n:0}}
 t.after(()=>{try{ctx.store.close()}catch{};cleanupDir(directory)})
 async function start(){
  const made=await makeHost(ctx.store,r11,ctx.idsState)
  ctx.host=made.host;ctx.ports=made.ports
  return made
 }
 await start()
 ctx.client=await login(ctx.host)
 ctx.scope=await createProject(ctx.client)
 ctx.r11=r11Client(ctx.host,ctx.client)
 ctx.restart=async()=>{
  ctx.store.close()
  ctx.store=await openStore(directory,{fresh:false,migrations})
  const made=await makeHost(ctx.store,r11,ctx.idsState)
  ctx.host=made.host;ctx.ports=made.ports
  ctx.client.setHost(ctx.host)
  ctx.r11=r11Client(ctx.host,ctx.client)
  return ctx
 }
 return ctx
}
export const dataRows=(store,sql,params=[])=>store.select(sql,params,1000)
