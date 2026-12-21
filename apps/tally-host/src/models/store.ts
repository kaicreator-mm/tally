// The profiles module on the store H02 opened: bounded reads of its own tables and of the command
// rows, and one way to write.
import type {SQLiteScalar,SQLiteTransaction} from '@kaicreator/domain-harness'
import type {Receipt} from '../../../../packages/tally-contracts/src/index.ts'
import type {Id} from '../ports/index.ts'
import {Refusal} from '../ports/index.ts'
import type {Store} from '../storage/store.ts'
import type {ApprovedBinding,ApprovedCliModel} from './ports.ts'
import type {CheckReceipt,ProfileRevision} from './values.ts'

type Row=Record<string,unknown>
type Parameters=readonly SQLiteScalar[]
const MANY=1000
// How often a write may be decided again after another write landed first.
const DECISIONS=5

export const rowsOf=(store:Store,sql:string,parameters:Parameters=[]):Row[]=>
  [...store.select<Row>(sql,parameters,MANY)]
export const rowOf=(store:Store,sql:string,parameters:Parameters=[]):Row|undefined=>store.select<Row>(sql,parameters,1)[0]
const stored=<T>(row:Row):T=>JSON.parse(String(row.record)) as T
const maybe=<T>(row:Row|undefined):T|null=>row===undefined?null:stored<T>(row)

export type CommandRow={digest:string,receipt:Receipt}
const commandOf=(row:Row|undefined):CommandRow|null=>row===undefined?null
  :{digest:String(row.digest),receipt:JSON.parse(String(row.receipt)) as Receipt}
// The command row of one actor and one command id: what a replay reads.
export const commandRow=(store:Store,actorId:Id,commandId:Id):CommandRow|null=>
  commandOf(rowOf(store,'SELECT digest, receipt FROM commands WHERE actor_id = ? AND command_id = ?',[actorId,commandId]))
export const bindingRow=(store:Store,host:string,port:number):ApprovedBinding|null=>{
  const row=rowOf(store,'SELECT port, label FROM model_bindings WHERE host = ? AND port = ?',[host,port])
  return row===undefined?null:{host:'127.0.0.1',port:Number(row.port),path:'/v1',label:String(row.label)}
}
export const cliModelRow=(store:Store,model:string):ApprovedCliModel|null=>{
  const row=rowOf(store,'SELECT executable FROM model_cli_models WHERE model = ?',[model])
  return row===undefined?null:{executable:String(row.executable) as Id,model}
}
// Every revision of the profile line, oldest first.
export const profileRows=(store:Store):ProfileRevision[]=>rowsOf(store,'SELECT record FROM model_profiles ORDER BY profile_id, revision')
  .map(row=>stored<ProfileRevision>(row))
export const profileRow=(store:Store,profileId:Id,revision:number):ProfileRevision|null=>
  maybe<ProfileRevision>(rowOf(store,'SELECT record FROM model_profiles WHERE profile_id = ? AND revision = ?',[profileId,revision]))
export const hasProfile=(store:Store,profileId:Id):boolean=>
  rowOf(store,'SELECT profile_id FROM model_profiles WHERE profile_id = ? LIMIT 1',[profileId])!==undefined
export const checkRow=(store:Store,checkId:Id):CheckReceipt|null=>
  maybe<CheckReceipt>(rowOf(store,'SELECT record FROM model_checks WHERE check_id = ?',[checkId]))
// The passing checks of one configuration that have not expired, the one that lasts longest first.
export const validChecks=(store:Store,configDigest:string,now:string):CheckReceipt[]=>
  rowsOf(store,'SELECT record FROM model_checks WHERE config_digest = ? AND passed = 1 AND expires_at > ?'
    +' ORDER BY expires_at DESC, rowid DESC',[configDigest,now]).map(row=>stored<CheckReceipt>(row))
// The newest passing check of a configuration, expired or not: what a settings page shows.
export const newestCheck=(store:Store,configDigest:string):CheckReceipt|null=>maybe<CheckReceipt>(rowOf(store,
  'SELECT record FROM model_checks WHERE config_digest = ? AND passed = 1 ORDER BY expires_at DESC, rowid DESC LIMIT 1',[configDigest]))

// The view one decision has of the store: the first row a query returns, or undefined.
export type Read=(sql:string,parameters?:Parameters)=>Row|undefined
export type Decision<T>={value:T,apply:(tx:SQLiteTransaction)=>void}

// One write, decided inside its own transaction from what that transaction reads. The transaction
// never surrounds a call: everything the decision needs is in the store. When another write lands
// first the store reports a conflict, and the same decision is taken again on the newer state, a
// bounded number of times, before it is refused as a revision conflict.
export function writing<T>(store:Store,decide:(read:Read)=>Decision<T>):T{
  for(let attempt=0;;attempt++){
    let work:Decision<T>|undefined
    const outcome=store.transact(store.snapshot().revision,tx=>{
      work=decide((sql,parameters=[])=>tx.get(sql,parameters))
      work.apply(tx)
      return work.value
    })
    if(outcome.kind==='applied')return outcome.value
    if(outcome.kind==='conflict'){
      if(attempt+1<DECISIONS)continue
      throw new Refusal(409,'REVISION_CONFLICT')
    }
    throw new Error(`the store refused the write: ${outcome.kind}`)
  }
}
// The command row as a decision sees it, or null.
export const priorOf=(row:Row|undefined):CommandRow|null=>commandOf(row)
