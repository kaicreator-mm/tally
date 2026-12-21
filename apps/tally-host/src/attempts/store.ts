// The profiles of the attempts module on the store H02 opened: bounded reads of its own tables,
// the rows as the module states them, and one way to write. Inside a transaction a read is the
// transaction's own single-row get: the connection is busy, and a read around it is refused.
import type {SQLiteScalar,SQLiteTransaction} from '@kaicreator/domain-harness'
import type {ArtifactKind,Attempt,Ref} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {Refusal} from '../ports/index.ts'
import type {Store} from '../storage/store.ts'

export type Row=Record<string,unknown>
type Parameters=readonly SQLiteScalar[]
const MANY=1000
// How often a write may be decided again after another write landed first.
const DECISIONS=5

export const rowsOf=(store:Store,sql:string,parameters:Parameters=[],limit=MANY):Row[]=>[...store.select<Row>(sql,parameters,limit)]
export const rowOf=(store:Store,sql:string,parameters:Parameters=[]):Row|undefined=>store.select<Row>(sql,parameters,1)[0]

// ---- runs ------------------------------------------------------------------------------------------------
export type AttemptRow={attemptId:string,requestId:string,attemptNo:number,subject:string,projectId:string,versionId:string,phase:string,
  taskId:string|null,finished:boolean,record:Attempt,createdAt:string}
export const ATTEMPT_COLUMNS='attempt_id, request_id, attempt_no, subject, project_id, version_id, phase, task_id, finished, record, created_at'
export const ATTEMPT_BY_ID='SELECT '+ATTEMPT_COLUMNS+' FROM attempts WHERE attempt_id = ?'
export const ATTEMPT_BY_REQUEST='SELECT attempt_id FROM attempts WHERE request_id = ? AND attempt_no = ?'
export const attemptOf=(row:Row):AttemptRow=>({attemptId:String(row.attempt_id),requestId:String(row.request_id),attemptNo:Number(row.attempt_no),
  subject:String(row.subject),projectId:String(row.project_id),versionId:String(row.version_id),phase:String(row.phase),
  taskId:row.task_id===null||row.task_id===undefined?null:String(row.task_id),finished:Number(row.finished)===1,
  record:JSON.parse(String(row.record)) as Attempt,createdAt:String(row.created_at)})

// ---- resources -------------------------------------------------------------------------------------------
export type ResourceKind=ArtifactKind|'context'
export type ResourceRow={position:number,attemptId:string,namespace:string,kind:ResourceKind,refId:string|null,ref:Ref|null,stream:string|null,
  seq:number|null,extra:Record<string,unknown>,size:number|null,createdAt:string}
export const RESOURCE_COLUMNS='position, attempt_id, namespace, kind, ref_id, ref, stream, seq, extra, size, created_at'
export const RESOURCE_BY_NAMESPACE='SELECT '+RESOURCE_COLUMNS+' FROM attempt_resources WHERE attempt_id = ? AND namespace = ?'
export const resourceOf=(row:Row):ResourceRow=>({position:Number(row.position),attemptId:String(row.attempt_id),namespace:String(row.namespace),
  kind:String(row.kind) as ResourceKind,refId:row.ref_id===null||row.ref_id===undefined?null:String(row.ref_id),
  ref:row.ref===null||row.ref===undefined?null:JSON.parse(String(row.ref)) as Ref,stream:row.stream===null||row.stream===undefined?null:String(row.stream),
  seq:row.seq===null||row.seq===undefined?null:Number(row.seq),extra:JSON.parse(String(row.extra)) as Record<string,unknown>,
  size:row.size===null||row.size===undefined?null:Number(row.size),createdAt:String(row.created_at)})

// ---- writing ---------------------------------------------------------------------------------------------
export type Read=(sql:string,parameters?:Parameters)=>Row|undefined
export type Decision<T>={value:T,apply:(tx:SQLiteTransaction)=>void}
// One write, decided inside its own transaction from what that transaction reads. The transaction
// never surrounds a call. When another write lands first the store reports a conflict, and the same
// decision is taken again on the newer state, a bounded number of times, before it is refused.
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
