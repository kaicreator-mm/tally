// The profiles of the claims module on the store H02 opened: bounded reads of its own tables and
// of the command rows, and one way to write. Inside a transaction a read is the transaction's own
// single-row get: the connection is busy, and a read around it is refused.
import type {SQLiteScalar,SQLiteTransaction} from '@kaicreator/domain-harness'
import type {Receipt} from '../../../../packages/tally-contracts/src/index.ts'
import {Refusal} from '../ports/index.ts'
import type {Store} from '../storage/store.ts'

export type Row=Record<string,unknown>
type Parameters=readonly SQLiteScalar[]
const MANY=1000
// How often a write may be decided again after another write landed first.
const DECISIONS=5

export const rowsOf=(store:Store,sql:string,parameters:Parameters=[]):Row[]=>[...store.select<Row>(sql,parameters,MANY)]
export const rowOf=(store:Store,sql:string,parameters:Parameters=[]):Row|undefined=>store.select<Row>(sql,parameters,1)[0]
export const stored=<T>(row:Row):T=>JSON.parse(String(row.record)) as T

export type CommandRow={digest:string,receipt:Receipt}
// The command row of one actor and one command id: what a replay reads.
export const COMMAND='SELECT digest, receipt FROM commands WHERE actor_id = ? AND command_id = ?'
export const commandOf=(row:Row|undefined):CommandRow|null=>row===undefined?null
  :{digest:String(row.digest),receipt:JSON.parse(String(row.receipt)) as Receipt}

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
