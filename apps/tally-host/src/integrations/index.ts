import {spawnSync,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {isAbsolute,basename} from 'node:path'
import {randomUUID} from 'node:crypto'
import type {Hasher} from '../session/password.ts'
import type {Store} from '../storage/store.ts'
import {migration} from '../storage/migrations.ts'

export const SETTINGS=[migration('preferences/1',tx=>{
  tx.run('CREATE TABLE preferences(account_id TEXT PRIMARY KEY, language TEXT NOT NULL,background TEXT NOT NULL)',[])
}),migration('preferences/2',tx=>{
  // Existing rows keep their language and background; the bounded default is the prototype's 3.
  tx.run('ALTER TABLE preferences ADD COLUMN agent_concurrency INTEGER NOT NULL DEFAULT 3',[])
})]
export const PREFERENCES_NEXT=[migration('preferences/2',tx=>{
  // Existing rows keep their language and background; the bounded default is the prototype's 3.
  tx.run('ALTER TABLE preferences ADD COLUMN agent_concurrency INTEGER NOT NULL DEFAULT 3',[])
})]
type PreferencesInput={language:'zh-CN'|'en',background:'dark'|'light'|'system',agentConcurrency?:number}
const sameConcurrency=(value:number)=>Number.isSafeInteger(value)&&value>=1&&value<=6
// Only called after the host checks session, origin and CSRF. No API accepts a hash or a command.
export function profileSettings(store:Pick<Store,'transact'>,hasher:Hasher){
  function rotatePassword(subject:string,revision:number,old:string,next:string){
    if(typeof old!=='string'||old.length>1024||typeof next!=='string'||next.trim()!==next||
       next.length<8||next.length>1024||next===old||/[\u0000-\u001f\u007f]/.test(next))throw Error('PASSWORD')
    const result=store.transact(revision,tx=>{
      const account=tx.get('SELECT password_hash FROM accounts WHERE account_id=?',[subject]) as {password_hash:string}|undefined
      if(!account||!hasher.verify(old,account.password_hash))throw Error('AUTH_FAILED')
      tx.run('UPDATE accounts SET password_hash=?, session_epoch=session_epoch+1 WHERE account_id=?',[hasher.hash(next),subject])
      tx.run('DELETE FROM sessions WHERE account_id=?',[subject])
    })
    if(result.kind!=='applied')throw Error('STALE')
  }
  function savePreferences(subject:string,revision:number,p:PreferencesInput){
    if(!['zh-CN','en'].includes(p.language)||!['dark','light','system'].includes(p.background))throw Error('PREFERENCES')
    if(p.agentConcurrency!==undefined&&!sameConcurrency(p.agentConcurrency))throw Error('PREFERENCES')
    const result=store.transact(revision,tx=>{
      if(!tx.get('SELECT account_id FROM accounts WHERE account_id=?',[subject]))throw Error('AUTH_FAILED')
      const current=tx.get('SELECT agent_concurrency FROM preferences WHERE account_id=?',[subject]) as {agent_concurrency:number}|undefined
      const agentConcurrency=p.agentConcurrency??current?.agent_concurrency??3
      tx.run('INSERT INTO preferences(account_id,language,background,agent_concurrency) VALUES(?,?,?,?) '
        +'ON CONFLICT(account_id) DO UPDATE SET language=excluded.language,background=excluded.background,'
        +'agent_concurrency=excluded.agent_concurrency',
        [subject,p.language,p.background,agentConcurrency])
      return {language:p.language,background:p.background,agentConcurrency}
    })
    if(result.kind!=='applied')throw Error('STALE')
    return result.value
  }
  return {rotatePassword,savePreferences}
}

export const CLI_TOOLS=['git','gh','codex','zcode'] as const
export type Tool=typeof CLI_TOOLS[number]
export type CliStatus={id:Tool,available:true,version:string}|{id:Tool,available:false,error:'CLI_UNAVAILABLE'}
// Fixed system locations only. Browser input, PATH lookup and environment overrides never reach a probe;
// codex and zcode come only from trusted host options.
const SYSTEM_CLI_CANDIDATES:Partial<Record<Tool,readonly string[]>>=process.platform==='win32'
  ?{git:['C:\\Program Files\\Git\\cmd\\git.exe','C:\\Program Files\\Git\\bin\\git.exe',
      'C:\\Program Files\\Git\\mingw64\\bin\\git.exe','C:\\Program Files (x86)\\Git\\cmd\\git.exe'],
    gh:['C:\\Program Files\\GitHub CLI\\gh.exe','C:\\Program Files (x86)\\GitHub CLI\\gh.exe']}
  :{git:['/usr/bin/git','/usr/local/bin/git','/opt/homebrew/bin/git','/bin/git'],
    gh:['/usr/bin/gh','/usr/local/bin/gh','/opt/homebrew/bin/gh']}
export function probeCli(approved:Partial<Record<Tool,string>>,id:Tool){
 const file=approved[id]
 const base=typeof file==='string'?basename(file).toLowerCase():''
 const zcodeScript=id==='zcode'&&base==='zcode.cjs'
 if(!['git','gh','codex','zcode'].includes(id)||typeof file!=='string'||!isAbsolute(file)||
   (!zcodeScript&&base.replace(/\.exe$/,'')!==id)||(process.platform==='win32'&&id==='zcode'&&!zcodeScript))throw Error('CLI_UNAVAILABLE')
 // The installed ZCode CLI is a trusted, Host-pinned Node entrypoint, not the desktop GUI.
 // Its real version subcommand prints a bare semver; no shell or PATH lookup is involved.
 const result=spawnSync(zcodeScript?process.execPath:file,zcodeScript?[file,'version']:['--version'],
   {shell:false,timeout:zcodeScript?15000:5000,maxBuffer:16384,windowsHide:true,
    encoding:'utf8',env:{LANG:'C',GIT_CONFIG_NOSYSTEM:'1',GH_NO_UPDATE_NOTIFIER:'1'},stdio:['ignore','pipe','ignore']})
 const line=result.stdout?.trim().split('\n')[0]
 const match=zcodeScript?line?.match(/^(\d+\.\d+(?:\.\d+)?(?:-[\w-]+(?:\.[\w-]+)*)?(?:\+[\w-]+(?:\.[\w-]+)*)?)$/):
   line?.match(/^([\w-]+)(?: version)?\s+v?(\d+\.\d+(?:\.\d+)?(?:-[\w-]+(?:\.[\w-]+)*)?(?:\+[\w-]+(?:\.[\w-]+)*)?)(?=\s|$|\.windows\.)/i)
 const version=zcodeScript?match?.[1]:match?.[2]
 if(result.status!==0||!match||!version||(!zcodeScript&&match[1]?.toLowerCase().replace(/-cli$/,'')!==id))throw Error('CLI_UNAVAILABLE')
 return {id,version,capability:'version'}
}
const execFileAsync=promisify(execFile)
// HTTP reads use the asynchronous Node-entrypoint probe so a cold ZCode start
// cannot stall unrelated Host requests. The sync API remains for trusted dispatch setup.
export async function probeCliAsync(approved:Partial<Record<Tool,string>>,id:Tool){
 const file=approved[id]
 if(id==='zcode'&&typeof file==='string'&&basename(file).toLowerCase()==='zcode.cjs'){
  if(!isAbsolute(file))throw Error('CLI_UNAVAILABLE')
  const {stdout}=await execFileAsync(process.execPath,[file,'version'],{timeout:15000,maxBuffer:16384,windowsHide:true,
   encoding:'utf8',env:{LANG:'C',GIT_CONFIG_NOSYSTEM:'1',GH_NO_UPDATE_NOTIFIER:'1'}})
  const match=stdout.trim().split('\n')[0]?.match(/^(\d+\.\d+(?:\.\d+)?(?:-[\w-]+(?:\.[\w-]+)*)?(?:\+[\w-]+(?:\.[\w-]+)*)?)$/)
  if(!match?.[1])throw Error('CLI_UNAVAILABLE')
  return {id,version:match[1],capability:'version'}
 }
 return probeCli(approved,id)
}
const CLI_CACHE_TTL_MS=30_000
const cliCache=new Map<string,{expires:number,value:CliStatus[]}>()
export function clearCliInventoryCache(){cliCache.clear()}
export function cliInventory(trusted:Partial<Record<Tool,string>>={},now=Date.now(),probe=probeCli):CliStatus[]{
  const supplied=trusted&&typeof trusted==='object'?trusted:{}
  const key=JSON.stringify(Object.entries(supplied).sort(([a],[b])=>a.localeCompare(b)))
  const cached=cliCache.get(key)
  if(cached&&cached.expires>now)return structuredClone(cached.value)
  const value:CliStatus[]=CLI_TOOLS.map(id=>{
    const own=Object.hasOwn(supplied,id)?supplied[id]:undefined
    const candidates=[...(typeof own==='string'?[own]:[]),...(SYSTEM_CLI_CANDIDATES[id]??[])]
    for(const file of new Set(candidates)){
      try{return {id,available:true,version:probe({[id]:file},id).version}}
      catch{/* Unavailable candidates are not distinguished; no path leaves this function. */}
    }
    return {id,available:false,error:'CLI_UNAVAILABLE'}
  })
  cliCache.set(key,{expires:now+CLI_CACHE_TTL_MS,value})
  return structuredClone(value)
}
export async function cliInventoryAsync(trusted:Partial<Record<Tool,string>>={},now=Date.now()):Promise<CliStatus[]>{
 const supplied=trusted&&typeof trusted==='object'?trusted:{}
 const key=JSON.stringify(Object.entries(supplied).sort(([a],[b])=>a.localeCompare(b)))
 const cached=cliCache.get(key)
 if(cached&&cached.expires>now)return structuredClone(cached.value)
 const value:CliStatus[]=[]
 for(const id of CLI_TOOLS){
  const own=Object.hasOwn(supplied,id)?supplied[id]:undefined
  const candidates=[...(typeof own==='string'?[own]:[]),...(SYSTEM_CLI_CANDIDATES[id]??[])]
  let row:CliStatus={id,available:false,error:'CLI_UNAVAILABLE'}
  for(const file of new Set(candidates)){
   try{row={id,available:true,version:(await probeCliAsync({[id]:file},id)).version};break}
   catch{/* Unavailable candidates are not distinguished; no path leaves this function. */}
  }
  value.push(row)
 }
 cliCache.set(key,{expires:now+CLI_CACHE_TTL_MS,value})
 return structuredClone(value)
}
export const cliStatus=cliInventory

type Provider='github'|'woodpecker'
type Target={subject:string,project:string,account:string,repoId:string,connection:string,revision:number,expires:number}
type Identity={account:string,repoId:string,credentialRef:string,revision:number,expires:number}
type Session={target:Target,handle:string,expires:number,polling:boolean,generation:number}
type Device={begin(t:Target):Promise<{handle:string,verificationUri:string,userCode:string,expires:number}>,
  poll(handle:string):Promise<Identity|null>,revoke(ref:string):void}
type Ports={now():number,lookup(subject:string,project:string,provider:Provider):Target|null,device:Device,
  integrations:Record<Provider,(t:Target)=>Promise<Identity>>}
const same=(a:Target,b:Target)=>a.subject===b.subject&&a.project===b.project&&a.account===b.account&&
  a.repoId===b.repoId&&a.revision===b.revision&&a.connection===b.connection&&a.expires===b.expires
const keyOf=(t:Pick<Target,'subject'|'project'>,p:Provider)=>JSON.stringify([t.subject,t.project,p])
const safeTime=(v:number,now:number)=>Number.isSafeInteger(v)&&v>now
async function controlled<T>(call:()=>Promise<T>){
  try{return await call()}catch{throw Error('PROVIDER_UNAVAILABLE')}
}

// Only the connector has device secrets. This module keeps short-lived references; restart requires revalidation.
export function createBindings(ports:Ports){
  const sessions=new Map<string,Session>()
  const bindings=new Map<string,{target:Target,identity:Identity}>()
  const generation=new Map<string,number>()
  function target(who:string,project:string,provider:Provider){
    if(!['github','woodpecker'].includes(provider))throw Error('PROVIDER')
    let t:Target|null
    try{t=ports.lookup(who,project,provider)}
    catch{bindings.delete(keyOf({subject:who,project},provider));throw Error('PROVIDER_UNAVAILABLE')}
    if(!t||t.subject!==who||t.project!==project||!t.account||!t.repoId||!t.connection||
      !Number.isSafeInteger(t.revision)||!safeTime(t.expires,ports.now())){
      bindings.delete(keyOf({subject:who,project},provider))
      throw Error('STALE')
    }
    return structuredClone(t)
  }
  function retire(ref:string){
    try{ports.device.revoke(ref)}catch{throw Error('PROVIDER_UNAVAILABLE')}
  }
  function invalidate(k:string){
    bindings.delete(k)
    const next=(generation.get(k)??0)+1
    generation.set(k,next)
    for(const [id,s] of sessions)if(keyOf(s.target,'github')===k){
      sessions.delete(id)
      retire(s.handle)
    }
    return next
  }
  function readIdentity(who:string,project:string,provider:Provider,revision:number){
    const t=target(who,project,provider),current=bindings.get(keyOf(t,provider))
    if(!current||!same(t,current.target)||!safeTime(current.identity.expires,ports.now())){
      bindings.delete(keyOf(t,provider))
      throw Error('STALE')
    }
    if(revision!==t.revision)throw Error('STALE')
    return {provider,revision,account:t.account,repoId:t.repoId,expires:Math.min(t.expires,current.identity.expires)}
  }
  function accept(t:Target,p:Provider,v:Identity,gen:number){
    const k=keyOf(t,p)
    if(generation.get(k)!==gen||!same(t,target(t.subject,t.project,p))||
      v.account!==t.account||v.repoId!==t.repoId||v.revision!==t.revision||!v.credentialRef||!safeTime(v.expires,ports.now()))
      throw Error('IDENTITY')
    bindings.set(k,{target:t,identity:structuredClone(v)})
    return readIdentity(t.subject,t.project,p,t.revision)
  }
  async function probeBinding(who:string,project:string,p:Provider){
    const t=target(who,project,p),gen=invalidate(keyOf(t,p))
    const v=await controlled(()=>ports.integrations[p](structuredClone(t)))
    return accept(t,p,v,gen)
  }
  async function beginDeviceAuth(who:string,project:string){
    const t=target(who,project,'github'),k=keyOf(t,'github'),gen=invalidate(k)
    const challenge=await controlled(()=>ports.device.begin(structuredClone(t)))
    try{
      if(generation.get(k)!==gen||!same(t,target(who,project,'github'))||!safeTime(challenge.expires,ports.now())||
        challenge.verificationUri!=='https://github.com/login/device'||!challenge.handle||!challenge.userCode)throw Error('EXPIRED')
      const id=randomUUID(),expires=Math.min(t.expires,challenge.expires)
      sessions.set(id,{target:t,handle:challenge.handle,expires,polling:false,generation:gen})
      // Ephemeral user-facing challenge only. Never persist the code or expose the device handle.
      return {id,expires,verificationUri:challenge.verificationUri,userCode:challenge.userCode}
    }catch(e){retire(challenge.handle);throw e}
  }
  function cancel(who:string,id:string){
    const s=sessions.get(id)
    if(!s||s.target.subject!==who)throw Error('EXPIRED')
    sessions.delete(id)
    retire(s.handle)
  }
  async function poll(who:string,id:string){
    const s=sessions.get(id)
    if(!s||s.target.subject!==who||s.polling)throw Error('EXPIRED')
    s.polling=true
    let v:Identity|null=null
    try{
      if(!safeTime(s.expires,ports.now())||!same(s.target,target(who,s.target.project,'github')))throw Error('EXPIRED')
      v=await controlled(()=>ports.device.poll(s.handle))
      if(sessions.get(id)!==s||!safeTime(s.expires,ports.now())||
        !same(s.target,target(who,s.target.project,'github')))throw Error('EXPIRED')
      if(!v)return {status:'pending' as const}
      const publicView=accept(s.target,'github',v,s.generation)
      sessions.delete(id)
      return {status:'bound' as const,...publicView}
    }catch(e){
      try{if(sessions.has(id))cancel(who,id)}
      finally{if(v)retire(v.credentialRef)}
      throw e
    }finally{s.polling=false}
  }
  return {probeBinding,readIdentity,beginDeviceAuth,cancel,poll}
}
