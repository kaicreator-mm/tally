// An in-memory stand-in for the storage H02 will build. It lives only in these tests: the host sees
// the port shapes and nothing else. Everything here is local; there is no network to wait for.
//
//   rows.*   the stored state (test handles)
//   ports    what the host is given: accounts, sessions, projects, repositories, approvedRoots
import assert from 'node:assert/strict'
import {dirname,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
export const pkg=join(dirname(fileURLToPath(import.meta.url)),'../../../../apps/tally-host')
export const contractsDir=join(pkg,'../../packages/tally-contracts/src')
const at=file=>pathToFileURL(file).href
export const load=async()=>await import(at(join(pkg,'src/entry.ts')))
export const loadPorts=async()=>await import(at(join(pkg,'src/ports/index.ts')))
export const loadPassword=async()=>await import(at(join(pkg,'src/session/password.ts')))
export const loadContracts=async()=>await import(at(join(contractsDir,'index.ts')))
export const loadTeams=async()=>await import(at(join(contractsDir,'teams/index.ts')))

export const ORIGIN='http://127.0.0.1:4173'
export const OTHER='http://evil.example'
export const PASSWORD='correct horse battery'
export const TTL=12*60*60
const pair=(...parts)=>parts.join('\n')

// A cheap stand-in for scrypt that counts what the host asked of it.
export function countingHasher() {
  const calls={hash:0,verify:0}
  const proof=password=>`cheap$${Buffer.from(password).toString('base64url')}`
  return {calls,hash(password){calls.hash++;return proof(password)},verify(password,stored){calls.verify++;return stored===proof(password)}}
}

export class Memory {
  constructor({SourceUnavailable,DuplicateProject,DuplicateVersion}){
    this.unavailable=SourceUnavailable
    this.duplicateProject=DuplicateProject
    this.duplicate=DuplicateVersion
    this.counter=0
    this.now='2026-12-20T09:00:00.000Z'
    this.records=[]
    // Every call the host makes to a port, as `port.method`.
    this.calls=[]
    this.rows={
      accounts:new Map(),sessions:new Map(),sources:new Map([['local',new Map()]]),down:new Set(),
      grants:new Map(),versions:new Map(),commands:new Map(),repositories:new Map(),roots:new Map(),
    }
  }
  ids={next:()=>`id_${String(++this.counter).padStart(3,'0')}`}
  clock={now:()=>this.now}
  log={write:record=>{this.records.push(record)}}

  // ---- state helpers ----
  projectRows(projectId){for(const rows of this.rows.sources.values())if(rows.has(projectId))return rows;return null}
  async project(projectId){
    for(const [source,rows] of this.rows.sources)if(rows.has(projectId)&&this.rows.down.has(source))throw new this.unavailable(source)
    return this.projectRows(projectId)?.get(projectId)??null
  }
  snapshot=()=>structuredClone(this.rows)
  restore(snapshot){this.rows=snapshot}
  tx=()=>({
    access:async(project,account)=>this.rows.grants.get(pair(project,account))??null,
    project:projectId=>this.project(projectId),
    version:async(project,canonical)=>this.rows.versions.get(project)?.get(canonical)??null,
    command:async(actor,command)=>this.rows.commands.get(pair(actor,command))??null,
    insertProject:async project=>{
      const key=project.name.normalize('NFKC').trim().toLowerCase()
      for(const rows of this.rows.sources.values())
        for(const existing of rows.values())if(existing.name.normalize('NFKC').trim().toLowerCase()===key)throw new this.duplicateProject()
      this.rows.sources.get('local').set(project.projectId,project)
    },
    updateProject:async(projectId,expected,change)=>{
      const rows=this.projectRows(projectId),current=rows?.get(projectId)
      if(current===undefined||current.revision!==expected)return false
      rows.set(projectId,change(current))
      return true
    },
    grant:async(project,account,access)=>{this.rows.grants.set(pair(project,account),access)},
    insertVersion:async version=>{
      const rows=this.rows.versions.get(version.projectId)??new Map()
      if(rows.has(version.canonicalVersion))throw new this.duplicate()
      rows.set(version.canonicalVersion,version)
      this.rows.versions.set(version.projectId,rows)
    },
    record:async(actor,command,digest,receipt)=>{this.rows.commands.set(pair(actor,command),{digest,receipt})},
  })

  // ---- the ports ----
  accounts={
    empty:async()=>this.rows.accounts.size===0,
    find:async accountId=>this.rows.accounts.get(accountId)??null,
    byName:async name=>[...this.rows.accounts.values()].find(account=>account.name===name)??null,
    claimFirst:async account=>{
      if(this.rows.accounts.size>0)return false
      this.rows.accounts.set(account.accountId,account)
      return true
    },
  }
  sessions={
    find:async token=>this.rows.sessions.get(token)??null,
    save:async session=>{this.rows.sessions.set(session.token,session)},
    remove:async token=>this.rows.sessions.delete(token),
  }
  projects={
    operation:async(actor,op)=>{
      for(const [key,item] of this.rows.commands)
        if(key.startsWith(pair(actor,''))&&item.receipt.operationId===op)return item.receipt
      return null
    },
    sources:async()=>[...this.rows.sources.keys()],
    listBySource:async source=>{
      if(this.rows.down.has(source))throw new this.unavailable(source)
      return [...this.rows.sources.get(source).values()]
    },
    find:projectId=>this.project(projectId),
    versions:async projectId=>{
      await this.project(projectId)
      return [...(this.rows.versions.get(projectId)?.values()??[])].sort((a,b)=>a.revision-b.revision)
    },
    access:async(project,account)=>this.rows.grants.get(pair(project,account))??null,
    submit:async unit=>{
      const snapshot=this.snapshot()
      try{return await unit.run(this.tx())}
      catch(error){this.restore(snapshot);throw error}
    },
  }
  repositories={find:async repoId=>this.rows.repositories.get(repoId)??null}
  approvedRoots={find:async(repoId,rootRef)=>this.rows.roots.get(pair(repoId,rootRef))??null}
  ports(){return {clock:this.clock,ids:this.ids,log:this.log,accounts:this.accounts,sessions:this.sessions,
    projects:this.projects,repositories:this.repositories,approvedRoots:this.approvedRoots}}

  // ---- test-only handles on the stored state ----
  track(){
    for(const [name,port] of Object.entries(this.ports()))
      for(const [key,fn] of Object.entries(port))if(typeof fn==='function')
        port[key]=(...args)=>{this.calls.push(`${name}.${key}`);return fn.apply(port,args)}
  }
  grant(project,account,access){this.rows.grants.set(pair(project,account),access)}
  revoke(project,account){this.rows.grants.delete(pair(project,account))}
  register(repoId,rootRef){
    this.rows.repositories.set(repoId,{repoId,name:repoId})
    this.rows.roots.set(pair(repoId,rootRef),{repoId,rootRef,label:`${repoId} ${rootRef}`})
  }
  moveTo(projectId,source){
    const rows=this.projectRows(projectId),record=rows.get(projectId)
    rows.delete(projectId)
    if(!this.rows.sources.has(source))this.rows.sources.set(source,new Map())
    this.rows.sources.get(source).set(projectId,record)
  }
}

// A host over fresh memory. Its ports are all local: there is nothing in them to wait for.
export async function setup(options={}){
  const {createHost}=await load()
  const portsModule=await loadPorts()
  const memory=new Memory(portsModule)
  memory.track()
  const hasher=options.hasher??countingHasher()
  const host=createHost(memory.ports(),{origin:ORIGIN,sessionTtlSeconds:TTL,...options,hasher})
  return {host,memory,hasher}
}

// One request exactly as sent; nothing is carried between calls.
export async function raw(host,{method,path,origin,body,cookie,csrf}){
  const request={method,path}
  if(origin!==undefined)request.origin=origin
  if(cookie!==undefined)request.cookie=cookie
  if(csrf!==undefined)request.csrf=csrf
  if(body!==undefined)request.body=body
  return host.handle(request)
}

// A same-origin client that keeps its cookie and echoes the anti-forgery token, as the Web app does.
export function browser(host,origin=ORIGIN){
  const jar={}
  const client={
    get cookie(){return jar.cookie},
    get csrf(){return jar.csrf},
    async send(method,path,body,override={}){
      const reply=await raw(host,{method,path,origin,cookie:jar.cookie,csrf:jar.csrf,body,...override})
      const set=[reply.headers?.['set-cookie']??[]].flat()[0]
      if(set){
        if(/Max-Age=0\b/.test(set))delete jar.cookie
        else jar.cookie=set.split(';')[0]
      }
      if(reply.status===200&&reply.body?.session?.csrfToken)jar.csrf=reply.body.session.csrfToken
      return reply
    },
    // A command in the contract envelope. `expectedRevision` defaults to 0.
    command(path,{action,scope,payload,commandId,expectedRevision=0,...rest}){
      return client.send('POST',path,{schemaVersion:1,commandId,scope,expectedRevision,action,payload},rest)
    },
  }
  return client
}

export async function login(host,name,password,extra={}){
  const client=browser(host)
  const reply=await client.send('POST','/api/v1/session',{name,password,...extra})
  return {client,reply}
}

const ok=(reply,status)=>{assert.equal(reply.status,status,JSON.stringify(reply.body));return reply}

// The scenario of the task: repositories P and Q, each bound to its own repository and holding
// versions v1 and D2; an owner who made them and a member `alice` with write access to both.
export async function twoProjects(host,memory,hasher){
  const owner=browser(host)
  ok(await owner.send('POST','/api/v1/session',{name:'owner',password:PASSWORD,firstRun:true}),200)
  const made={}
  for(const letter of ['P','Q']){
    const repoId=`repo-${letter.toLowerCase()}`,rootRef=`root-${letter.toLowerCase()}-1`
    memory.register(repoId,rootRef)
    const projectId=ok(await owner.command('/api/v1/projects',
      {commandId:`create-${letter}`,action:'createProject',scope:{kind:'GLOBAL'},payload:{name:letter}}),202).body.evidenceRefs[0]
    ok(await owner.command(`/api/v1/projects/${projectId}/bindings`,{commandId:`bind-${letter}`,action:'bindProject',
      scope:{kind:'PROJECT',projectId,versionId:null},expectedRevision:0,
      payload:{repoId,rootRef,executor:'local-builder',environment:'windows'}}),202)
    const versions={}
    for(const [canonicalVersion,expectedRevision] of [['v1',1],['D2',2]]){
      const receipt=ok(await owner.command(`/api/v1/projects/${projectId}/versions`,{commandId:`version-${letter}-${canonicalVersion}`,
        action:'createVersion',scope:{kind:'PROJECT',projectId,versionId:null},expectedRevision,
        payload:{canonicalVersion}}),202).body
      versions[canonicalVersion]=receipt.evidenceRefs[0]
    }
    made[letter]={projectId,...versions}
  }
  const {rows}=memory
  rows.accounts.set('id_alice',{accountId:'id_alice',name:'alice',passwordHash:hasher.hash('alice-pass-1'),
    roles:['member'],sessionEpoch:0,createdAt:memory.now})
  memory.grant(made.P.projectId,'id_alice','write')
  memory.grant(made.Q.projectId,'id_alice','write')
  const alice=browser(host)
  ok(await alice.send('POST','/api/v1/session',{name:'alice',password:'alice-pass-1'}),200)
  const ownerAccountId=(await owner.send('GET','/api/v1/session')).body.session.accountId
  return {owner,alice,ownerAccountId,...made}
}

// A host over the full scenario.
export async function scenario(options={}){
  const state=await setup(options)
  return {...state,...await twoProjects(state.host,state.memory,state.hasher)}
}

// The binding payload that matches a scenario project.
export const bindingFor=project=>({repoId:`repo-${project.toLowerCase()}`,rootRef:`root-${project.toLowerCase()}-1`,
  executor:'local-builder',environment:'linux'})

// Every record the host wrote, as one text, for leak checks.
export const logText=memory=>JSON.stringify(memory.records)

// A failure without its trace, so two failures can be compared.
export const withoutTrace=reply=>{const {traceId,...error}=reply.body.error;return {status:reply.status,error}}
