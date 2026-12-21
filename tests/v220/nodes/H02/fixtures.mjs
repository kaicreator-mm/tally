// Shared helpers for the H02 tests. Every store lives under the system temp directory: an isolated
// or damaged copy in a test never points at a user's data directory.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtempSync,readdirSync,readFileSync,rmSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {PASSWORD,browser,countingHasher,raw} from '../H01/fixtures.mjs'
export {PASSWORD,ORIGIN,countingHasher,raw,browser,withoutTrace} from '../H01/fixtures.mjs'

export const host=join(dirname(fileURLToPath(import.meta.url)),'../../../../apps/tally-host')
export const load=async()=>await import(pathToFileURL(join(host,'src/storage/index.ts')).href)
export const loadPorts=async()=>await import(pathToFileURL(join(host,'src/ports/index.ts')).href)
export const loadEntry=async()=>await import(pathToFileURL(join(host,'src/entry.ts')).href)
export const NAMESPACE='tally'
export const NOW='2026-12-20T09:00:00.000Z'
const LIST='/api/v1/projects'

// A migration that gives the tests one table to write to.
export const PROBE={id:'probe/1',module:'probe',apply:tx=>{tx.run('CREATE TABLE probe(id INTEGER PRIMARY KEY, note TEXT NOT NULL)',[])}}
export const CORE=[PROBE]

// Every store a test opened, so that a test directory can be removed whether or not the test
// closed it: an open database file cannot be removed on Windows.
const live=new Set()
const track=store=>{live.add(store);return store}

// A fresh directory per test, removed when the test ends.
export function scratch(){
  const directory=mkdtempSync(join(tmpdir(),'tally-h02-'))
  const remove=()=>{
    for(const store of live)if(store.path.startsWith(directory)){try{store.close()}catch{}live.delete(store)}
    // A file just closed may be held for a moment by the system before it can be removed.
    rmSync(directory,{recursive:true,force:true,maxRetries:20,retryDelay:50})
  }
  return {directory,temp:resolve(tmpdir()),files:()=>readdirSync(directory).sort(),remove}
}
export function paths(directory,namespace=NAMESPACE){
  return {database:join(directory,namespace+'.sqlite'),evidence:join(directory,namespace+'.continuity.json')}
}
export const readEvidence=file=>JSON.parse(readFileSync(file,'utf8'))
// Every file in a directory with a content digest, to prove that nothing was written.
export function fingerprints(directory){
  const out={}
  for(const name of readdirSync(directory).sort()) {
    const file=join(directory,name)
    if(statSync(file).isFile())out[name]=createHash('sha256').update(readFileSync(file)).digest('hex').slice(0,16)
  }
  return out
}

const ok=(reply,status)=>{assert.equal(reply.status,status,JSON.stringify(reply.body));return reply}

export async function opened(directory,options={}){
  const {createNew}=await load()
  const result=createNew({directory,namespace:NAMESPACE,migrations:CORE,...options})
  assert.equal(result.kind,'opened',JSON.stringify(result))
  return track(result.store)
}
export async function reopened(directory,options={}){
  const {openKnown}=await load()
  const result=openKnown({directory,namespace:NAMESPACE,migrations:CORE,...options})
  if(result.kind==='opened')track(result.store)
  return result
}
// One transaction that appends a row to the probe table.
export function advance(store,note='row'){
  const outcome=store.transact(store.snapshot().revision,tx=>{tx.run('INSERT INTO probe(note) VALUES (?)',[note])})
  assert.equal(outcome.kind,'applied',JSON.stringify(outcome))
  return outcome.snapshot.revision
}
export async function atRevision(directory,revision,options={}){
  const store=await opened(directory,options)
  for(let i=0;i<revision;i++)advance(store)
  store.close()
}

// A counter, a fixed clock and a capturing log for a host built over the SQLite ports.
export function runtime(){
  const records=[]
  let counter=0
  return {records,ports:{ids:{next:()=>`id_${String(++counter).padStart(3,'0')}`},clock:{now:()=>NOW},
    log:{write:record=>{records.push(record)}}}}
}
export async function hostOver(store,runtimePorts){
  const {sqlitePorts}=await load()
  const {createHost}=await loadEntry()
  return createHost({...runtimePorts.ports,...sqlitePorts(store)},{origin:'http://127.0.0.1:4173',hasher:countingHasher()})
}

// The scenario of H01, on the SQLite ports: repositories P and Q, each bound and holding v1 and D2;
// an owner who made them and a member `alice` with write access to both.
export async function scenario(){
  const space=scratch()
  const {HOST_CORE}=await load()
  const store=await opened(space.directory,{migrations:[...HOST_CORE,PROBE]})
  const clock=runtime()
  const host=await hostOver(store,clock)
  const owner=browser(host)
  ok(await owner.send('POST','/api/v1/session',{name:'owner',password:PASSWORD,firstRun:true}),200)
  const made={}
  for(const letter of ['P','Q']){
    const repoId=`repo-${letter.toLowerCase()}`,rootRef=`root-${letter.toLowerCase()}-1`
    store.transact(store.snapshot().revision,tx=>{
      tx.run('INSERT INTO repositories(repo_id,name) VALUES (?,?)',[repoId,letter])
      tx.run('INSERT INTO approved_roots(repo_id,root_ref,label) VALUES (?,?,?)',[repoId,rootRef,`${letter} checkout`])
    })
    const projectId=ok(await owner.command(LIST,{commandId:`create-${letter}`,action:'createProject',scope:{kind:'GLOBAL'},
      payload:{name:letter}}),202).body.evidenceRefs[0]
    ok(await owner.command(`${LIST}/${projectId}/bindings`,{commandId:`bind-${letter}`,action:'bindProject',
      scope:{kind:'PROJECT',projectId,versionId:null},expectedRevision:0,
      payload:{repoId,rootRef,executor:'local-builder',environment:'windows'}}),202)
    const versions={}
    for(const [canonicalVersion,expectedRevision] of [['v1',1],['D2',2]]){
      const receipt=ok(await owner.command(`${LIST}/${projectId}/versions`,{commandId:`version-${letter}-${canonicalVersion}`,
        action:'createVersion',scope:{kind:'PROJECT',projectId,versionId:null},expectedRevision,payload:{canonicalVersion}}),202).body
      versions[canonicalVersion]=receipt.evidenceRefs[0]
    }
    made[letter]={projectId,...versions}
  }
  const hasher=countingHasher()
  store.transact(store.snapshot().revision,tx=>{
    tx.run('INSERT INTO accounts(account_id,name,password_hash,roles,session_epoch,created_at) VALUES (?,?,?,?,?,?)',
      ['id_alice','alice',hasher.hash('alice-pass-1'),'["member"]',0,NOW])
    for(const {projectId} of Object.values(made))
      tx.run('INSERT INTO grants(project_id,account_id,access) VALUES (?,?,?)',[projectId,'id_alice','write'])
  })
  const alice=browser(host)
  ok(await alice.send('POST','/api/v1/session',{name:'alice',password:'alice-pass-1'}),200)
  const ownerAccountId=(await owner.send('GET','/api/v1/session')).body.session.accountId
  return {...space,store,clock,host,owner,alice,ownerAccountId,...made}
}
// The scenario store opened again, as a later process would.
export async function reopenScenario(s){
  const {openKnown,HOST_CORE}=await load()
  const result=openKnown({directory:s.directory,namespace:NAMESPACE,migrations:[...HOST_CORE,PROBE]})
  if(result.kind==='opened')track(result.store)
  return result
}
export const rows=(store,sql,...parameters)=>store.select(sql,parameters,100)
// Test handles on the stored state, each one store transaction or one bounded read.
export const grants=(store,projectId)=>store.select('SELECT account_id, access FROM grants WHERE project_id = ?',[projectId],100)
export const revoke=(store,projectId,accountId)=>store.transact(store.snapshot().revision,
  tx=>{tx.run('DELETE FROM grants WHERE project_id = ? AND account_id = ?',[projectId,accountId])})
export const catalogOf=project=>`${LIST}/${project.projectId}/versions`
export const bindingsOf=project=>`${LIST}/${project.projectId}/bindings`
export const projectScope=projectId=>({kind:'PROJECT',projectId,versionId:null})
export const bindingFor=project=>({repoId:`repo-${project.toLowerCase()}`,rootRef:`root-${project.toLowerCase()}-1`,
  executor:'local-builder',environment:'linux'})
