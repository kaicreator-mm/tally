// The tables of the store itself, then the tables of the modules that store their state in it.
import {migration,ProjectNameConflict} from './migrations.ts'
import type {Migration} from './migrations.ts'
import {projectNameKey} from '../ports/index.ts'

// The identity and revision of the store, and the record of every migration applied to it. This one
// is always first and is not among those a caller registers.
export const STORE_SCHEMA:Migration=migration('store/1',tx=>{
  tx.run('CREATE TABLE store_identity(store_id TEXT NOT NULL, namespace TEXT NOT NULL, generation INTEGER NOT NULL)',[])
  tx.run('CREATE TABLE store_state(revision INTEGER NOT NULL, nonce TEXT NOT NULL)',[])
  tx.run('CREATE TABLE schema_migrations(id TEXT NOT NULL PRIMARY KEY, module TEXT NOT NULL, applied_at TEXT NOT NULL)',[])
})

// The tables behind the ports H01 defined: accounts and sessions, projects with their access
// grants, the version catalog with its unique index, the command rows, and the two registries a
// binding is verified against.
const HOST_CORE_BASE:readonly Migration[]=[migration('host-core/1',tx=>{
  tx.run('CREATE TABLE accounts(account_id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,'
    +' roles TEXT NOT NULL, session_epoch INTEGER NOT NULL, created_at TEXT NOT NULL)',[])
  tx.run('CREATE TABLE sessions(token TEXT NOT NULL PRIMARY KEY, session_id TEXT NOT NULL UNIQUE, account_id TEXT NOT NULL,'
    +' csrf_token TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, epoch INTEGER NOT NULL)',[])
  tx.run('CREATE TABLE projects(project_id TEXT NOT NULL PRIMARY KEY, source_id TEXT NOT NULL, record TEXT NOT NULL)',[])
  tx.run('CREATE TABLE grants(project_id TEXT NOT NULL, account_id TEXT NOT NULL, access TEXT NOT NULL,'
    +' PRIMARY KEY(project_id, account_id))',[])
  tx.run('CREATE TABLE versions(project_id TEXT NOT NULL, canonical_version TEXT NOT NULL, version_id TEXT NOT NULL UNIQUE,'
    +' record TEXT NOT NULL, PRIMARY KEY(project_id, canonical_version))',[])
  tx.run('CREATE TABLE commands(actor_id TEXT NOT NULL, command_id TEXT NOT NULL, digest TEXT NOT NULL, receipt TEXT NOT NULL,'
    +' PRIMARY KEY(actor_id, command_id))',[])
  tx.run('CREATE TABLE repositories(repo_id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL)',[])
  tx.run('CREATE TABLE approved_roots(repo_id TEXT NOT NULL, root_ref TEXT NOT NULL, label TEXT NOT NULL,'
    +' PRIMARY KEY(repo_id, root_ref))',[])
})]

// Kept after cutover/1 in the installed composition. The backfill and all later inserts use the
// same Unicode-aware key; the primary key is the final guard when two stale writers race.
export const HOST_CORE_NEXT:readonly Migration[]=[migration('host-core/2',tx=>{
  tx.run('CREATE TABLE project_names(name_key TEXT NOT NULL PRIMARY KEY, project_id TEXT NOT NULL UNIQUE)',[])
  let after=''
  const seen=new Set<string>()
  for(;;){
    const row=tx.get<{project_id:string,record:string}>(
      'SELECT project_id, record FROM projects WHERE project_id > ? ORDER BY project_id LIMIT 1',[after])
    if(!row)break
    after=row.project_id
    const project=JSON.parse(row.record) as {name?:unknown}
    if(typeof project.name!=='string')throw new Error('PROJECT_NAME_INVALID')
    const key=projectNameKey(project.name)
    if(seen.has(key))throw new ProjectNameConflict()
    seen.add(key)
    tx.run('INSERT INTO project_names(name_key, project_id) VALUES(?,?)',[key,row.project_id])
  }
})]

export const HOST_CORE:readonly Migration[]=[...HOST_CORE_BASE,...HOST_CORE_NEXT]
