// Shared helpers for the H08 tests. A store with the host migrations and the attempts migration
// (each registered by the module that owns it), the host's ports over it, the project catalog of
// H01 seeded in the rows as H01 writes them, and the object store of this module under a directory
// of its own. Every store and every object root lives under the system temp directory.
import assert from 'node:assert/strict'
import {createHash,randomBytes} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {load} from '../H03/fixtures.mjs'
export {load}

export const worktree=join(dirname(fileURLToPath(import.meta.url)),'../../../..')
export const host=join(worktree,'apps/tally-host')
export const NOW='2026-12-21T10:00:00.000Z'
export const NAMESPACE='tally'
export const digestOf=(bytes)=>createHash('sha256').update(bytes).digest('hex')
export const bytesOf=(value)=>new TextEncoder().encode(value)
// The signatures a media type is checked against.
export const PNG=Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0x49,0x48,0x44,0x52])
export const JPEG=Uint8Array.from([0xff,0xd8,0xff,0xe0,0,0x10,0x4a,0x46,0x49,0x46])
export const ZIP=Uint8Array.from([0x50,0x4b,0x03,0x04,0x14,0,0,0,0,0])
export const PDF=bytesOf('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF')
export const GIF=bytesOf('GIF89a'+String.fromCharCode(1,0,1,0,0,0))
export const WEBP=bytesOf('RIFF'+String.fromCharCode(4,0,0,0)+'WEBPVP8 ')
export const GZIP=Uint8Array.from([0x1f,0x8b,0x08,0,0,0,0,0,0,0])
export const TAR=(()=>{const bytes=new Uint8Array(512);bytes.set(bytesOf('ustar'),257);return bytes})()

// A run and its resources, as the contract states them.
export const key=(taskId='A02',extra={})=>({projectId:'id_p',versionId:'id_v1',phase:'implementation',taskId,...extra})
export const executor={mode:'agent',adapterId:'codex',profileRevision:1,capabilities:[],writeSet:[]}
// A run in force; `finished` one that ended. `a2` is the second attempt of the same request.
export const attempt=(extra={})=>({schemaVersion:1,attemptId:'att_1',requestId:'run_1',attemptNo:1,claim:'claim_1',target:{kind:'TASK',key:key()},
  executor,profileId:'profile_1',profileRevision:1,policyRevision:1,inputDigest:'ab'.repeat(32),workspace:'ws_1',startedAt:NOW,exitCode:null,outputs:[],...extra})
export const finished=(extra={})=>attempt({endedAt:'2026-12-21T10:05:00.000Z',exitCode:0,...extra})
export const a2=(extra={})=>attempt({attemptId:'att_2',attemptNo:2,claim:'claim_2',requestId:'run_2',startedAt:'2026-12-21T10:06:00.000Z',...extra})
export const ref=(kind,refId,digest,extra={})=>({kind,refId,label:'A label',digest:digest??digestOf(bytesOf(refId)),mediaType:'text/plain',origin:'codex',...extra})
export const log=(stream,seq,extra={})=>{
  const {digest,...rest}=extra
  return {schemaVersion:1,attemptId:'att_1',kind:'log',ref:ref('text',`log_${stream}_${seq}`,digest,{label:`${stream} ${seq}`}),stream,seq,...rest}
}
export const commit=(extra={})=>({schemaVersion:1,attemptId:'att_1',kind:'commit',repoId:'repo_1',commit:'a'.repeat(40),...extra})
// An artifact or a diagnostic: its ref is a document (a report) unless the test states another kind.
export const artifact=(refId,extra={})=>{
  const {digest,kind='artifact',refKind='report',...rest}=extra
  return {schemaVersion:1,attemptId:'att_1',kind,ref:ref(refKind,refId,digest),...rest}
}
export const contextEntry=(r,extra={})=>({schemaVersion:1,ref:r,historic:false,...extra})
// A resource and the bytes it names, as a consistent pair: the digest declared is the one of the text.
export const withContent=(item,text)=>{
  const bytes=bytesOf(text)
  return [{...item,ref:{...item.ref,digest:digestOf(bytes)}},bytes]
}
// Append a resource or a context entry with the bytes of a text, as the owner unless stated.
export const put=(s,item,text,who='id_owner')=>{const [resource,bytes]=withContent(item,text);return s.service.appendResource(who,resource,bytes)}
export const putContext=(s,attemptId,entry,text,who='id_owner')=>{
  const pair=text===undefined?[entry,undefined]:withContent(entry,text)
  return s.service.appendContext(who,attemptId,pair[0],pair[1])
}

// Every store a test opened, so that a test directory can be removed whether or not the test
// closed it: an open database file cannot be removed on Windows.
const live=new Set()
const track=store=>{live.add(store);return store}
export function scratchHere(){
  const directory=mkdtempSync(join(tmpdir(),'tally-h08-'))
  const remove=()=>{
    for(const store of live)if(store.path.startsWith(directory)){try{store.close()}catch{}live.delete(store)}
    rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50})
  }
  return {directory,remove}
}
// The migrations of the host and of this task, each registered by the module that owns it.
export async function migrations(){
  const [{HOST_CORE},{ATTEMPTS}]=await Promise.all(['storage/index.ts','attempts/index.ts'].map(load))
  return [...HOST_CORE,...ATTEMPTS]
}
export async function openStore(directory,list){
  const {createNew,openKnown}=await load('storage/index.ts')
  const registered=list??await migrations()
  const first=createNew({directory,namespace:NAMESPACE,migrations:registered})
  assert.equal(first.kind,'opened',JSON.stringify(first))
  const second=openKnown({directory,namespace:NAMESPACE,migrations:registered})
  assert.equal(second.kind,'opened',JSON.stringify(second))
  return {store:track(first.store),other:track(second.store)}
}
// The same store opened again after it was closed, as a process that starts again would.
export async function reopenStore(directory){
  const {openKnown}=await load('storage/index.ts')
  const opened=openKnown({directory,namespace:NAMESPACE,migrations:await migrations()})
  assert.equal(opened.kind,'opened',JSON.stringify(opened))
  return {store:track(opened.store)}
}
// The ports of the host on a store: identifiers, a clock and a log of this test's own, and the
// accounts, projects and repositories of H01 over the store of H02.
export async function portsOf(store,time={now:Date.parse(NOW)}){
  const [storage,portModule]=await Promise.all(['storage/index.ts','ports/index.ts'].map(load))
  const records=[]
  const ports={ids:{next:()=>`id_${randomBytes(8).toString('hex')}`},clock:{now:()=>new Date(time.now).toISOString()},
    log:{write:record=>{records.push(record)}}}
  const base={...ports,...storage.sqlitePorts(store)}
  return {base,ports,storage,portModule,records,time}
}
// The catalog: projects with their versions and who sees them, in the rows as H01 writes them.
export function seedCatalog(store,{projects=[{projectId:'id_p',name:'P',versions:['1.0.0','2.0.0'],versionIds:['id_v1','id_v2']},
  {projectId:'id_q',name:'Q',versions:['1.0.0'],versionIds:['id_w1']}],grants=[['id_p','id_owner','write'],['id_q','id_owner','write'],
  ['id_p','id_alice','read']]}={}){
  store.transact(store.snapshot().revision,tx=>{
    for(const project of projects){
      tx.run('INSERT INTO projects(project_id, source_id, record) VALUES (?,?,?)',[project.projectId,'local',
        JSON.stringify({projectId:project.projectId,name:project.name,binding:null,revision:0,createdBy:'id_owner',createdAt:NOW})])
      project.versions.forEach((canonical,at)=>tx.run('INSERT INTO versions(project_id, canonical_version, version_id, record) VALUES (?,?,?,?)',
        [project.projectId,canonical,project.versionIds[at],
          JSON.stringify({versionId:project.versionIds[at],projectId:project.projectId,canonicalVersion:canonical,revision:0,createdBy:'id_owner',
            createdAt:NOW})]))
    }
    for(const [projectId,accountId,access] of grants)tx.run('INSERT INTO grants(project_id, account_id, access) VALUES (?,?,?)',[projectId,accountId,access])
  })
}
// The object store under a directory of its own, as the composition root would make it.
export async function objectsUnder(directory){
  const {createFileObjects}=await load('attempts/index.ts')
  return createFileObjects(join(directory,'objects'))
}
export async function mount(options={}){
  const space=scratchHere()
  try{
    const opened=await openStore(space.directory,options.migrations)
    const store=opened.store,{base,portModule,records,time}=await portsOf(store)
    seedCatalog(store,options.catalog??{})
    const objects=options.objects??await objectsUnder(space.directory)
    const {createAttempts}=await load('attempts/index.ts')
    const service=createAttempts({store,...base,projects:base.projects,objects},options)
    return {space,directory:space.directory,store,other:opened.other,base,portModule,records,time,service,objects}
  }catch(error){space.remove();throw error}
}
export async function setup(options={}){
  const s=await mount(options)
  return Object.assign(s,{ownerAccountId:'id_owner'})
}
// A page as a client states it: only what is set.
export const page=(extra={})=>Object.fromEntries(Object.entries({limit:null,cursor:null,...extra}).filter(([,value])=>value!==null))
export const idsOf=(read)=>read.data.map(item=>item.attempt?.attemptId??item.ref?.refId??item.commit)
export const refused=async(promise,status,code)=>{
  try{await promise}catch(error){
    assert.deepEqual([error.status,error.code],[status,code],error.stack)
    return error
  }
  assert.fail('refused was expected: '+code)
}
