// The ports H01 defined, on the business store. A read, and the write of one session or account
// row, is one step each. A project write is decided outside any transaction, as the design asks:
// it reads the facts it needs, holds back what it wants to write, and applies all of it in one
// transaction that reads those same facts again first. If a fact changed meanwhile, the write is
// decided again on what is there now, a bounded number of times, and then refused as a conflict.
import type {SQLiteScalar,SQLiteTransaction} from '@kaicreator/domain-harness'
import type {Access,Account,Accounts,ApprovedRoot,ApprovedRoots,ProjectRecord,Projects,Repositories,SessionRecord,
  Sessions,WriteTx} from '../ports/index.ts'
import {DuplicateProject,DuplicateVersion,Refusal,SourceUnavailable,projectNameKey} from '../ports/index.ts'
import type {Id} from '../ports/index.ts'
import type {Store} from './store.ts'

type Row=Record<string,SQLiteScalar|undefined>
type Fact={sql:string,parameters:readonly SQLiteScalar[],observed:string}
// One store is one source of project rows.
const SOURCE='local' as Id
// How often a write may be decided again after a fact it relied on changed.
const DECISIONS=5
const MANY=100000

class Decided extends Error {}
const text=(value:SQLiteScalar|undefined):string=>String(value)
const accountOf=(row:Row):Account=>({accountId:text(row.account_id) as Id,name:text(row.name),passwordHash:text(row.password_hash),
  roles:JSON.parse(text(row.roles)) as Id[],sessionEpoch:Number(row.session_epoch),createdAt:text(row.created_at)})
const sessionOf=(row:Row):SessionRecord=>({sessionId:text(row.session_id) as Id,token:text(row.token),accountId:text(row.account_id) as Id,
  csrfToken:text(row.csrf_token),createdAt:text(row.created_at),expiresAt:text(row.expires_at),epoch:Number(row.epoch)})
const projectOf=(row:Row):ProjectRecord=>JSON.parse(text(row.record)) as ProjectRecord
const versionOf=(row:Row)=>JSON.parse(text(row.record))

export function sqlitePorts(store:Store):{accounts:Accounts,sessions:Sessions,projects:Projects,repositories:Repositories,
  approvedRoots:ApprovedRoots} {
  const one=(sql:string,parameters:readonly SQLiteScalar[]):Row|undefined=>store.select<Row>(sql,parameters,1)[0]
  const applied=<T>(outcome:{kind:string,value?:T}):T=>{
    if(outcome.kind!=='applied')throw new Error(`the store refused the write: ${outcome.kind}`)
    return outcome.value as T
  }

  const accounts:Accounts={
    empty:()=>Number(one('SELECT count(*) AS n FROM accounts',[])?.n)===0,
    find:accountId=>{const row=one('SELECT * FROM accounts WHERE account_id = ?',[accountId]);return row===undefined?null:accountOf(row)},
    byName:name=>{const row=one('SELECT * FROM accounts WHERE name = ?',[name]);return row===undefined?null:accountOf(row)},
    claimFirst:record=>applied(store.transact(store.snapshot().revision,tx=>{
      // Read and insert as one step: two first requests race to one owner.
      if(tx.get('SELECT account_id FROM accounts',[])!==undefined)return false
      tx.run('INSERT INTO accounts(account_id, name, password_hash, roles, session_epoch, created_at) VALUES (?,?,?,?,?,?)',
        [record.accountId,record.name,record.passwordHash,JSON.stringify(record.roles),record.sessionEpoch,record.createdAt])
      return true
    })),
  }
  const sessions:Sessions={
    find:token=>{const row=one('SELECT * FROM sessions WHERE token = ?',[token]);return row===undefined?null:sessionOf(row)},
    save:record=>{applied(store.transact(store.snapshot().revision,tx=>tx.run('INSERT INTO sessions(token, session_id, account_id,'
      +' csrf_token, created_at, expires_at, epoch) VALUES (?,?,?,?,?,?,?)'
      +' ON CONFLICT(token) DO UPDATE SET csrf_token = excluded.csrf_token, expires_at = excluded.expires_at',
    [record.token,record.sessionId,record.accountId,record.csrfToken,record.createdAt,record.expiresAt,record.epoch])))},
    remove:token=>applied(store.transact(store.snapshot().revision,tx=>tx.run('DELETE FROM sessions WHERE token = ?',[token]).changes>0)),
  }

  const projects:Projects={
    operation:(actorId,operationId)=>{
      const row=one("SELECT receipt FROM commands WHERE actor_id = ? AND json_extract(receipt, '$.operationId') = ?",
        [actorId,operationId])
      return row===undefined?null:JSON.parse(text(row.receipt))
    },
    sources:()=>[SOURCE],
    listBySource:source=>{
      if(source!==SOURCE)throw new SourceUnavailable(source)
      return store.select<Row>('SELECT record FROM projects ORDER BY project_id',[],MANY).map(projectOf)
    },
    find:projectId=>{const row=one('SELECT record FROM projects WHERE project_id = ?',[projectId]);return row===undefined?null:projectOf(row)},
    versions:projectId=>store.select<Row>('SELECT record FROM versions WHERE project_id = ? ORDER BY rowid',[projectId],MANY).map(versionOf),
    access:async(projectId,accountId)=>{
      const row=one('SELECT access FROM grants WHERE project_id = ? AND account_id = ?',[projectId,accountId])
      return row===undefined?null:text(row.access) as Access
    },
    submit:async unit=>{
      for(let decision=0;;decision++) {
        const facts=new Map<string,Fact>(),writes:((tx:SQLiteTransaction)=>void)[]=[]
        // A fact is read once, outside any transaction, and remembered for the transaction that applies.
        const fact=(key:string,sql:string,parameters:readonly SQLiteScalar[]):Row|undefined=>{
          const row=one(sql,parameters)
          facts.set(key,{sql,parameters,observed:JSON.stringify(row??null)})
          return row
        }
        const project=async(projectId:Id):Promise<ProjectRecord|null>=>
          JSON.parse(text(fact(`project:${projectId}`,'SELECT record FROM projects WHERE project_id = ?',[projectId])?.record??'null'))
        const projectNamed=async(name:string):Promise<boolean>=>{
          const key=projectNameKey(name)
          return fact(`project-name:${key}`,'SELECT project_id FROM project_names WHERE name_key = ?',[key])!==undefined
        }
        const version=async(projectId:Id,canonicalVersion:string)=>{
          const row=fact(`version:${JSON.stringify([projectId,canonicalVersion])}`,
            'SELECT record FROM versions WHERE project_id = ? AND canonical_version = ?',[projectId,canonicalVersion])
          return row===undefined?null:versionOf(row)
        }
        const command=async(actorId:Id,commandId:Id)=>{
          const row=fact(`command:${JSON.stringify([actorId,commandId])}`,
            'SELECT digest, receipt FROM commands WHERE actor_id = ? AND command_id = ?',[actorId,commandId])
          return row===undefined?null:{digest:text(row.digest),receipt:JSON.parse(text(row.receipt))}
        }
        const tx:WriteTx={
          access:async(projectId,accountId)=>
            (fact(`access:${JSON.stringify([projectId,accountId])}`,'SELECT access FROM grants WHERE project_id = ? AND account_id = ?',
              [projectId,accountId])?.access??null) as Access|null,
          project,version,command,
          insertProject:async record=>{
            if(await projectNamed(record.name))throw new DuplicateProject()
            writes.push(write=>{
              write.run('INSERT INTO projects(project_id, source_id, record) VALUES (?,?,?)',
                [record.projectId,SOURCE,JSON.stringify(record)])
              try{write.run('INSERT INTO project_names(name_key, project_id) VALUES(?,?)',
                [projectNameKey(record.name),record.projectId])}
              catch{throw new DuplicateProject()}
            })
          },
          updateProject:async(projectId,expectedRevision,change)=>{
            const current=await project(projectId)
            if(current===null||current.revision!==expectedRevision)return false
            const next=change(current)
            writes.push(write=>write.run('UPDATE projects SET record = ? WHERE project_id = ?',[JSON.stringify(next),projectId]))
            return true
          },
          grant:async(projectId,accountId,access)=>{writes.push(write=>write.run('INSERT INTO grants(project_id, account_id, access)'
            +' VALUES (?,?,?) ON CONFLICT(project_id, account_id) DO UPDATE SET access = excluded.access',[projectId,accountId,access]))},
          insertVersion:async record=>{
            if(await version(record.projectId,record.canonicalVersion)!==null)throw new DuplicateVersion()
            writes.push(write=>write.run('INSERT INTO versions(project_id, canonical_version, version_id, record) VALUES (?,?,?,?)',
              [record.projectId,record.canonicalVersion,record.versionId,JSON.stringify(record)]))
          },
          record:async(actorId,commandId,digest,receipt)=>{
            if(await command(actorId,commandId)!==null)throw new Refusal(409,'COMMAND_CONFLICT')
            writes.push(write=>write.run('INSERT INTO commands(actor_id, command_id, digest, receipt) VALUES (?,?,?,?)',
              [actorId,commandId,digest,JSON.stringify(receipt)]))
          },
        }
        const outcome=await unit.run(tx)
        if(writes.length===0)return outcome
        try{
          // The same facts, read again inside the transaction that applies the write.
          const result=store.transact(store.snapshot().revision,write=>{
            for(const fact of facts.values())
              if(JSON.stringify(write.get(fact.sql,fact.parameters)??null)!==fact.observed)throw new Decided()
            for(const apply of writes)apply(write)
          })
          if(result.kind==='applied')return outcome
          if(result.kind==='conflict'){
            if(decision+1<DECISIONS)continue
            throw new Refusal(409,'REVISION_CONFLICT')
          }
          throw new Error(`the store refused the write: ${result.kind}`)
        }catch(error){
          if(error instanceof Decided) {
            if(decision+1<DECISIONS)continue
            throw new Refusal(409,'REVISION_CONFLICT')
          }
          throw error
        }
      }
    },
  }
  const repositories:Repositories={
    find:async repoId=>{
      const row=one('SELECT * FROM repositories WHERE repo_id = ?',[repoId])
      return row===undefined?null:{repoId, name:text(row.name)}
    },
  }
  const approvedRoots:ApprovedRoots={
    find:async(repoId,rootRef)=>{
      const row=one('SELECT * FROM approved_roots WHERE repo_id = ? AND root_ref = ?',[repoId,rootRef])
      return row===undefined?null:{repoId,rootRef,label:text(row.label)}
    },
  }
  return {accounts,sessions,projects,repositories,approvedRoots}
}
