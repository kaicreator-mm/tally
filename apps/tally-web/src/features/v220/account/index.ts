import type {Thread} from '../conversations/index.ts'
import type {Row as TaskRow} from '../workbench/index.ts'

export type PendingTask=Pick<TaskRow,'key'|'projectName'|'canonicalVersion'|'status'|'name'|'waitingReason'>

// Host waiting reasons that explicitly ask for a person. Upstream waits, notes-only summaries,
// removed tasks and unknown codes are not guessed into a human-action queue.
export const HUMAN_ACTION_REASONS=['APPROVAL','REVIEW','AUTHORITY','RUN_AUTHORITY','INPUT','STALE','RECONCILE','NO_PROGRESS','NO_REQUEST'] as const

export function pendingHumanActions<T extends PendingTask>(rows:readonly T[]):T[]{
 const allowed=new Set<string>(HUMAN_ACTION_REASONS)
 return rows.filter(row=>{
  const reason=typeof row.waitingReason==='string'?row.waitingReason.trim().toUpperCase():''
  return reason!==''&&allowed.has(reason)
 })
}

// Recent sessions from the real thread index: the subject's rows, newest first, each session once.
export function recentSessions<T extends Pick<Thread,'id'|'subject'|'updated'>>(rows:readonly T[],subject:string,limit=12):T[]{
 if(!Number.isSafeInteger(limit)||limit<1)return []
 const seen=new Set<string>(),out:T[]=[]
 for(const row of rows.filter(row=>row.subject===subject).sort((a,b)=>b.updated-a.updated)){
  if(seen.has(row.id))continue
  seen.add(row.id);out.push(row)
  if(out.length===limit)break
 }
 return out
}
