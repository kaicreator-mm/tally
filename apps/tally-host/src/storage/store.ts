// The business store over the SDK's SQLiteDatabaseElement. First creation is explicit and happens
// once; a later process reopens by known identity only. Every transaction moves one revision, and
// the revision it announces is written to the evidence outside the database before it commits, so
// a database that is ahead of its evidence can prove it is the current one and not an older copy.
// A missing database, an old copy, a wrong identity or unproven continuity leaves the store isolated:
// nothing is rebuilt, replaced or written.
import {randomBytes} from 'node:crypto'
import {closeSync,existsSync,mkdirSync,openSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {SQLiteDatabaseElement} from '@kaicreator/domain-harness'
import type {SQLiteScalar,SQLiteTransaction} from '@kaicreator/domain-harness'
import {EvidenceDamaged} from './continuity.ts'
import {readEvidence,writeEvidence} from './continuity.ts'
import type {Evidence,Step} from './continuity.ts'
import type {Migration} from './migrations.ts'
import {ProjectNameConflict} from './migrations.ts'
import {STORE_SCHEMA} from './schema.ts'

export type Reason='STORE_EXISTS'|'DATABASE_MISSING'|'EVIDENCE_MISSING'|'EVIDENCE_DAMAGED'|'DATABASE_UNREADABLE'
  |'IDENTITY_MISMATCH'|'ROLLBACK_SUSPECTED'|'CONTINUITY_UNPROVEN'|'UNREGISTERED_MIGRATION'|'PROJECT_NAME_CONFLICT'
export type Snapshot={
  storeId:string
  namespace:string
  generation:number
  revision:number
  // Every migration applied, in the order it was applied.
  schema:readonly string[]
  status:'writable'|'isolated'
  reason?:Reason
}
export type Outcome<T>={kind:'applied',value:T,snapshot:Snapshot}|{kind:'conflict',snapshot:Snapshot}
  |{kind:'refused',reason:'ASYNC_WORK'|'CLOSED'|'ISOLATED'}
export type Store={
  readonly path:string
  readonly evidencePath:string
  snapshot():Snapshot
  // A bounded read: more rows than the limit are refused, a partial page is never returned.
  select<T>(sql:string,parameters:readonly SQLiteScalar[],limit:number):readonly T[]
  // One synchronous transaction under the revision the caller read. Work that waits on anything is
  // refused before a transaction opens: a business transaction never surrounds a call.
  transact<T>(expectedRevision:number,work:(tx:SQLiteTransaction)=>T):Outcome<T>
  close():void
}
// The directory of the database, and optionally a separate directory for the evidence: kept apart
// from the database, a copy of the whole database directory stays an old copy next to it.
export type StoreOptions={directory:string,namespace:string,migrations:readonly Migration[],evidenceDirectory?:string}
export type Opened={kind:'opened',store:Store}
export type Refused={kind:'refused',reason:Reason}
export type Isolated={kind:'isolated',reason:Reason,snapshot:Snapshot|null}

type Identity={storeId:string,namespace:string,generation:number}
type Row=Record<string,SQLiteScalar>

const BUSY_MS=5000,MIGRATION_LIMIT=1000
const STATE='SELECT revision, nonce FROM store_state',IDENTITY='SELECT store_id, namespace, generation FROM store_identity'
const nonce=():string=>randomBytes(16).toString('hex')
const closed=():never=>{throw new Error('CLOSED')}
// Work that waits on anything is not transaction work.
const waits=(value:unknown):boolean=>{const name=(value as {constructor?:{name?:string}})?.constructor?.name;return name==='AsyncFunction'||name==='AsyncGeneratorFunction'}
const thenable=(value:unknown):boolean=>value!==null&&(typeof value==='object'||typeof value==='function')
  &&typeof (value as {then?:unknown}).then==='function'

class Conflict extends Error {}
class Isolate extends Error {}
const sameIdentity=(a:Identity,b:Identity):boolean=>a.storeId===b.storeId&&a.namespace===b.namespace&&a.generation===b.generation
const sameStep=(a:Step,b:Step):boolean=>a.revision===b.revision&&a.nonce===b.nonce
// Acquire the SQLite writer before reading or changing the sidecar, even on a deferred transaction.
const reserve=(tx:SQLiteTransaction):void=>{tx.run('UPDATE store_state SET revision = revision WHERE 0',[])}

class AsyncWork extends Error {}
class Unreadable extends Error {}

interface Reader{get<T>(sql:string,parameters:readonly SQLiteScalar[]):T|undefined}
function identityOf(reader:Reader):Identity {
  const row=reader.get<Row>(IDENTITY,[])
  if(row===undefined||typeof row.store_id!=='string'||typeof row.namespace!=='string'||typeof row.generation!=='number')
    throw new Unreadable()
  return {storeId:row.store_id,namespace:row.namespace,generation:row.generation}
}
function stateOf(reader:Reader):Step {
  const row=reader.get<Row>(STATE,[])
  if(row===undefined||typeof row.revision!=='number'||typeof row.nonce!=='string')throw new Unreadable()
  return {revision:row.revision,nonce:row.nonce}
}
// Outside a transaction a bounded read stands in for a single-row get.
const readerOf=(db:SQLiteDatabaseElement):Reader=>({get:<T>(sql:string,parameters:readonly SQLiteScalar[]):T|undefined=>db.select<T>(sql,parameters,1)[0]})
function appliedOf(db:SQLiteDatabaseElement):string[] {
  let rows:readonly Row[]
  try{rows=db.select<Row>('SELECT id FROM schema_migrations ORDER BY rowid',[],MIGRATION_LIMIT)}catch{throw new Unreadable()}
  return rows.map(row=>String(row.id))
}
const isRegisteredSequence=(appliedIds:readonly string[],registered:readonly string[]):boolean=>{
  let at=0
  for(const id of appliedIds){
    const index=registered.indexOf(id,at)
    if(index<0)return false
    at=index+1
  }
  return true
}
const isPrefix=(appliedIds:readonly string[],registered:readonly string[]):boolean=>{
  // Additive migrations may land in different groups, but every already-applied migration must be
  // registered and keep its relative order. Unknown or reordered histories stay isolated.
  if(isRegisteredSequence(appliedIds,registered))return true
  // Narrow late-append bridge for continuity/1 only. continuity/1 is registered before host-core/2, so
  // a database that had already applied the full pre-C06 tail (host-core/2, direct-llm/1, verifier-runs/1)
  // physically appends continuity/1 at the end of schema_migrations during its first upgrade. Accept only
  // that exact shape: continuity/1 is registered here and is the last applied row, and every earlier
  // applied row still satisfies the original ordered-subsequence rule. Never generalize to set membership.
  if(appliedIds.length===0||appliedIds[appliedIds.length-1]!=='continuity/1')return false
  if(!registered.includes('continuity/1'))return false
  return isRegisteredSequence(appliedIds.slice(0,-1),registered)
}
const record=(tx:SQLiteTransaction,item:Migration):void=>{
  tx.run('INSERT INTO schema_migrations(id, module, applied_at) VALUES (?,?,?)',[item.id,item.module,new Date().toISOString()])
}
function pathsOf(options:StoreOptions):{database:string,evidence:string} {
  if(!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(options.namespace))
    throw new Error('a namespace is a file name: lowercase letters, digits, dot, underscore or dash')
  return {database:join(options.directory,`${options.namespace}.sqlite`),
    evidence:join(options.evidenceDirectory??options.directory,`${options.namespace}.continuity.json`)}
}

function openStore(db:SQLiteDatabaseElement,path:string,evidencePath:string,initial:Evidence):Store {
  let live=true
  const identity:Identity={storeId:initial.storeId,namespace:initial.namespace,generation:initial.generation}
  const snapshotOf=():Snapshot=>{
    if(!live)return closed()
    return {...identity,revision:stateOf(readerOf(db)).revision,schema:appliedOf(db),status:'writable'}
  }
  // An older writer must never clear a newer pending step. Reconciliation is serialized
  // with the next writer, and can also be completed by openKnown after a crash.
  const settle=(step:Step):void=>{
    db.transaction(tx=>{
      reserve(tx)
      const evidence=readEvidence(evidencePath)
      if(!evidence||!sameIdentity(evidence,identity)||!sameIdentity(identityOf(tx),identity))throw new Isolate()
      if(!evidence.pending||!sameStep(evidence.pending,step))return
      const now=stateOf(tx)
      if(!sameStep(now,step)&&!sameStep(now,evidence.confirmed))throw new Isolate()
      writeEvidence(evidencePath,{...evidence,confirmed:now,pending:null})
    })
  }
  const isolate=():Outcome<never>=>{
    live=false
    db.close()
    return {kind:'refused',reason:'ISOLATED'}
  }
  return {
    path,evidencePath,
    snapshot:snapshotOf,
    select:<T>(sql:string,parameters:readonly SQLiteScalar[],limit:number):readonly T[]=>
      live?db.select<T>(sql,parameters,limit):closed(),
    transact:<T>(expectedRevision:number,work:(tx:SQLiteTransaction)=>T):Outcome<T>=>{
      if(!live)return {kind:'refused',reason:'CLOSED'}
      if(waits(work))return {kind:'refused',reason:'ASYNC_WORK'}
      const step:Step={revision:expectedRevision+1,nonce:nonce()}
      let announced=false
      let value:T
      try{
        const done:unknown=db.transaction<unknown>(tx=>{
          reserve(tx)
          const here=stateOf(tx)
          const evidence=readEvidence(evidencePath)
          if(!evidence||!sameIdentity(evidence,identity)||!sameIdentity(identityOf(tx),identity))throw new Isolate()
          const priorLanded=evidence.pending!==null&&evidence.confirmed.revision+1===here.revision&&sameStep(evidence.pending,here)
          if(!sameStep(evidence.confirmed,here)&&!priorLanded)throw new Isolate()
          if(here.revision!==expectedRevision)throw new Conflict()
          if(!Number.isSafeInteger(step.revision))throw new Isolate()
          writeEvidence(evidencePath,{...evidence,confirmed:here,pending:step})
          announced=true
          const result:unknown=work(tx)
          if(thenable(result))throw new AsyncWork()
          tx.run('UPDATE store_state SET revision = ?, nonce = ?',[step.revision,step.nonce])
          return result
        })
        value=done as T
      }catch(error){
        if(announced){
          try{settle(step)}catch{return isolate()}
        }
        if(error instanceof Isolate||error instanceof EvidenceDamaged)return isolate()
        if(error instanceof Conflict)return {kind:'conflict',snapshot:snapshotOf()}
        if(error instanceof AsyncWork)return {kind:'refused',reason:'ASYNC_WORK'}
        throw error
      }
      try{settle(step)}catch{return isolate()}
      return {kind:'applied',value,snapshot:snapshotOf()}
    },
    close:()=>{if(live){live=false;db.close()}},
  }
}

// The one explicit creation of a store. Only an empty place may be created, and the identity and
// evidence are written before the store is handed out.
export function createNew(options:StoreOptions):Opened|Refused {
  const {database,evidence:file}=pathsOf(options)
  if(existsSync(database)||existsSync(file))return {kind:'refused',reason:'STORE_EXISTS'}
  mkdirSync(options.directory,{recursive:true})
  mkdirSync(options.evidenceDirectory??options.directory,{recursive:true})
  const storeId=nonce(),initial:Step={revision:0,nonce:nonce()}
  // Only the process that reserved this new path may remove it after a failed migration.
  try{closeSync(openSync(database,'wx'))}
  catch(error){return {kind:'refused',reason:(error as NodeJS.ErrnoException).code==='EEXIST'?'STORE_EXISTS':'DATABASE_UNREADABLE'}}
  let db:SQLiteDatabaseElement
  try{db=new SQLiteDatabaseElement(database,{busyTimeoutMs:BUSY_MS})}catch{return {kind:'refused',reason:'DATABASE_UNREADABLE'}}
  try{
    db.transaction(tx=>{
      STORE_SCHEMA.apply(tx)
      tx.run('INSERT INTO store_identity(store_id, namespace, generation) VALUES (?,?,?)',[storeId,options.namespace,1])
      tx.run('INSERT INTO store_state(revision, nonce) VALUES (?,?)',[initial.revision,initial.nonce])
      record(tx,STORE_SCHEMA)
      for(const item of options.migrations){item.apply(tx);record(tx,item)}
    })
  }catch(error){db.close();rmSync(database,{force:true});throw error}
  const evidence:Evidence={schema:1,storeId,namespace:options.namespace,generation:1,confirmed:initial,pending:null}
  try{writeEvidence(file,evidence)}catch(error){db.close();throw error}
  return {kind:'opened',store:openStore(db,database,file,evidence)}
}

// A later process opens the store it knows. Every check runs through a read-only connection: a
// store that fails one is never opened for writing, and nothing is created in its place.
export function openKnown(options:StoreOptions):Opened|Isolated {
  const {database,evidence:file}=pathsOf(options)
  if(!existsSync(database))return {kind:'isolated',reason:'DATABASE_MISSING',snapshot:null}
  let reader:SQLiteDatabaseElement
  try{reader=new SQLiteDatabaseElement(database,{readOnly:true,busyTimeoutMs:BUSY_MS})}catch{return unreadable()}
  let identity:Identity,state:Step,schema:string[]
  try{
    const view=readerOf(reader)
    identity=identityOf(view)
    state=stateOf(view)
    schema=appliedOf(reader)
  }catch{reader.close();return unreadable()}
  const appliedIds=schema.filter(id=>id!==STORE_SCHEMA.id)
  const isolation=(reason:Reason):Isolated=>({kind:'isolated',reason,
    snapshot:{...identity,revision:state.revision,schema:appliedIds,status:'isolated',reason}})
  const isolated=(reason:Reason):Isolated=>{
    reader.close()
    return isolation(reason)
  }
  let evidence:Evidence|null
  try{evidence=readEvidence(file)}catch{return isolated('EVIDENCE_DAMAGED')}
  if(evidence===null)return isolated('EVIDENCE_MISSING')
  if(evidence.storeId!==identity.storeId||evidence.namespace!==identity.namespace||evidence.namespace!==options.namespace
    ||evidence.generation!==identity.generation)return isolated('IDENTITY_MISMATCH')
  const {confirmed,pending}=evidence
  // The database is where the evidence last confirmed it, or one announced step further.
  let current:Evidence|null=evidence
  if(state.revision===confirmed.revision&&state.nonce===confirmed.nonce)current=pending===null?evidence:{...evidence,pending:null}
  else if(pending!==null&&pending.revision===confirmed.revision+1&&state.revision===pending.revision&&state.nonce===pending.nonce)current={...evidence,confirmed:pending,pending:null}
  else if(state.revision<confirmed.revision)return isolated('ROLLBACK_SUSPECTED')
  else return isolated('CONTINUITY_UNPROVEN')
  if(!isPrefix(appliedIds,options.migrations.map(item=>item.id)))return isolated('UNREGISTERED_MIGRATION')
  reader.close()
  let db:SQLiteDatabaseElement
  try{db=new SQLiteDatabaseElement(database,{busyTimeoutMs:BUSY_MS})}catch{return unreadable()}
  // The read-only probe may have raced with a writer. Do not install its stale snapshot.
  try{
    db.transaction(tx=>{
      reserve(tx)
      const latest=readEvidence(file)
      if(!latest||!sameIdentity(identityOf(tx),identity)||!sameStep(stateOf(tx),state)
        ||JSON.stringify(latest)!==JSON.stringify(evidence))throw new Isolate()
      if(current!==evidence)writeEvidence(file,current)
    })
  }catch{
    db.close()
    return {kind:'isolated',reason:'CONTINUITY_UNPROVEN',snapshot:null}
  }
  const store=openStore(db,database,file,current)
  // Migrations registered since the database was last opened are applied as one transaction.
  const missing=options.migrations.filter(item=>!appliedIds.includes(item.id))
  if(missing.length) {
    let outcome:Outcome<unknown>
    try{outcome=store.transact(state.revision,tx=>{for(const item of missing){item.apply(tx);record(tx,item)}})}
    catch(error){
      store.close()
      if(error instanceof ProjectNameConflict)return isolation('PROJECT_NAME_CONFLICT')
      throw error
    }
    if(outcome.kind!=='applied') {
      store.close()
      return {kind:'isolated',reason:'CONTINUITY_UNPROVEN',snapshot:outcome.kind==='conflict'?outcome.snapshot:null}
    }
  }
  return {kind:'opened',store}
}
const unreadable=():Isolated=>({kind:'isolated',reason:'DATABASE_UNREADABLE',snapshot:null})
