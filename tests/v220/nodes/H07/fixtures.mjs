// Shared helpers for the H07 tests. A store with the host migrations (the project catalog of H01
// over the store of H02, seeded in the rows as H01 writes them), the host's ports over it, a run
// source that stands in for the execution modules that do not exist yet (the contract's run
// requests and attempts, in memory, with a source that can be made unreachable), and the task
// index over all of it. Every store lives under the system temp directory.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {load,rows} from '../H03/fixtures.mjs'
export {load,rows}

export const worktree=join(dirname(fileURLToPath(import.meta.url)),'../../../..')
export const host=join(worktree,'apps/tally-host')
export const NOW='2026-12-21T10:00:00.000Z'
export const NAMESPACE='tally'
// The zone the tests judge local days in: eight hours east, no change of clock.
export const ZONE='Asia/Shanghai'
// Local midnight of 2026-12-20 and of 2026-12-21 in that zone.
export const D0='2026-12-19T16:00:00.000Z',D1='2026-12-20T16:00:00.000Z'
export const key=(taskId='A02',extra={})=>({projectId:'id_p',versionId:'id_v1',phase:'implementation',taskId,...extra})
// A request to run a task, and a run, as the contract states them.
export const request=(key,requestId,round=1)=>({schemaVersion:1,requestId,conversationId:'conv_'+requestId,round,target:{kind:'TASK',key},kind:'runTask'})
export const attempt=(key,extra={})=>({schemaVersion:1,attemptId:'a1',requestId:'run_1',attemptNo:1,claim:'claim_1',target:{kind:'TASK',key},
  executor:{mode:'agent',adapterId:'codex',capabilities:[],writeSet:[]},profileId:'profile_1',profileRevision:1,policyRevision:1,
  inputDigest:'ab'.repeat(32),workspace:'ws_1',startedAt:D0,exitCode:null,outputs:[],...extra})
// A finished run: an end, and the code it left with.
export const finished=(key,extra={})=>attempt(key,{endedAt:D0,exitCode:0,...extra})

// Every store a test opened, so that a test directory can be removed whether or not the test
// closed it: an open database file cannot be removed on Windows.
const live=new Set()
const track=store=>{live.add(store);return store}
export async function migrations(){
  const {HOST_CORE}=await load('storage/index.ts')
  return HOST_CORE
}
export function scratchHere(){
  const directory=mkdtempSync(join(tmpdir(),'tally-h07-'))
  const remove=()=>{
    for(const store of live)if(store.path.startsWith(directory)){try{store.close()}catch{}live.delete(store)}
    rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50})
  }
  return {directory,remove}
}
export async function openStore(directory){
  const {createNew,openKnown}=await load('storage/index.ts')
  const registered=await migrations()
  const first=createNew({directory,namespace:NAMESPACE,migrations:registered})
  assert.equal(first.kind,'opened',JSON.stringify(first))
  const second=openKnown({directory,namespace:NAMESPACE,migrations:registered})
  assert.equal(second.kind,'opened',JSON.stringify(second))
  return {store:track(first.store),other:track(second.store)}
}

// The ports of the host on a store: identifiers, a clock and a log of this test's own, and the
// accounts, projects and repositories of H01 over the store of H02.
export async function portsOf(store,time={now:Date.parse(NOW)}){
  const [storage,portModule]=await Promise.all(['storage/index.ts','ports/index.ts'].map(load))
  const records=[],counter={n:0}
  const ports={ids:{next:()=>`id_${randomBytes(8).toString('hex')}`},clock:{now:()=>new Date(time.now).toISOString()},
    log:{write:record=>{records.push(record)}}}
  const base={...ports,...storage.sqlitePorts(store)}
  return {base,ports,storage,portModule,records,counter,time}
}

// The catalog: projects with their versions and who sees them, in the rows as H01 writes them.
//   projects:[{projectId,name,source?,versions:['1.0.0','2.0.0'],versionIds:['id_v1','id_v2']}]
//   grants:[[projectId,accountId,'read'|'write']]
// A project is of the local source unless `source` states another.
export function seedCatalog(store,{projects=[{projectId:'id_p',name:'P',versions:['1.0.0','2.0.0'],versionIds:['id_v1','id_v2']},
  {projectId:'id_q',name:'Q',versions:['1.0.0'],versionIds:['id_w1']}],grants=[['id_p','id_owner','write'],['id_q','id_owner','write'],
  ['id_p','id_alice','read']]}={}){
  store.transact(store.snapshot().revision,tx=>{
    for(const project of projects){
      tx.run('INSERT INTO projects(project_id, source_id, record) VALUES (?,?,?)',[project.projectId,project.source??'local',
        JSON.stringify({projectId:project.projectId,name:project.name,binding:null,revision:0,createdBy:'id_owner',createdAt:NOW})])
      project.versions.forEach((canonical,at)=>tx.run('INSERT INTO versions(project_id, canonical_version, version_id, record) VALUES (?,?,?,?)',
        [project.projectId,canonical,project.versionIds[at],
          JSON.stringify({versionId:project.versionIds[at],projectId:project.projectId,canonicalVersion:canonical,revision:0,createdBy:'id_owner',
            createdAt:NOW})]))
    }
    for(const [projectId,accountId,access] of grants)tx.run('INSERT INTO grants(project_id, account_id, access) VALUES (?,?,?)',[projectId,accountId,access])
  })
}

// The run source: what the execution modules will hand over, in memory. `down` makes one of its
// two lists unreachable, as a source that cannot be read.
export function runsOf(data={}){
  const calls=[]
  const page=(name)=>async()=>{
    calls.push(name)
    return data.down===name||data.down==='both'?{items:[],gap:'runs:'+name}:{items:data[name]??[],gap:null}
  }
  return {calls,requests:page('requests'),attempts:page('attempts')}
}

export async function mount(options={}){
  const space=scratchHere()
  try{
    const opened=await openStore(space.directory)
    const store=opened.store,{base,portModule,records,time}=await portsOf(store,options.realClock?null:undefined)
    seedCatalog(store,options.catalog??{})
    // A catalog with more than one source, one of them unreachable, stands in for a disconnected
    // project source; otherwise the host's own ports read the catalog. A test may also bring its
    // own projects port, over the host's.
    const {SourceUnavailable}=portModule
    const projects=options.projects?options.projects(base.projects,portModule):options.sources?{...base.projects,
      sources:()=>options.sources,
      listBySource:source=>{
        if(source!=='local')return Promise.reject(new SourceUnavailable(source))
        return base.projects.listBySource(source)
      }}:base.projects
    const runs=options.runs??runsOf(options.data)
    const {createTaskIndex}=await load('task-index/index.ts')
    const {enrich,...indexOptions}=options
    const index=createTaskIndex({store,...base,projects,runs,...(enrich?{enrich}:{})},indexOptions)
    return {space,directory:space.directory,store,other:opened.other,base,records,time,index,runs}
  }catch(error){space.remove();throw error}
}
export async function setup(options={}){
  const s=await mount(options)
  return Object.assign(s,{ownerAccountId:'id_owner'})
}

// What a scan is asked, without identifiers that differ from run to run.
export const query=(extra={})=>({projectId:null,versionId:null,phase:null,status:null,from:null,until:null,...extra})
// The query a test states, as the client would: only what is set.
export const ask=(extra={})=>Object.fromEntries(Object.entries(query(extra)).filter(([,value])=>value!==null))
// The rows of a page, as [updatedAt, project, version, phase, task] tuples.
export const tuples=(page)=>page.data.map(row=>[row.updatedAt,row.key.projectId,row.key.versionId,row.key.phase,row.key.taskId])
