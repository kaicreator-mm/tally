import type {TaskKey} from "../../../../../../packages/tally-contracts/src/index.ts"
export type Executor={mode?:string,adapterId?:string,profileRevision?:number,capabilities?:string[],writeSet?:string[]}
export type NodeSpec={key:TaskKey,goal:string,dependsOn:TaskKey[],rev?:number,inputs?:unknown[],expected?:unknown[],criteria?:unknown[],executor?:Executor}
export type Graph=Omit<TaskKey,"taskId">&{revision:number,nodes:NodeSpec[]}
export function layout(nodes:NodeSpec[]){
 const pending=new Map(nodes.map(n=>[n.key.taskId,n])),seen=new Set<string>(),rows:NodeSpec[][]=[]
 if(pending.size!==nodes.length)throw Error('DUPLICATE')
 while(pending.size){
  const row=[...pending.values()].filter(n=>n.dependsOn.every(p=>seen.has(p.taskId)))
  if(!row.length)throw Error('INCOMPLETE')
  rows.push(row)
  for(const n of row){seen.add(n.key.taskId);pending.delete(n.key.taskId)}
 }
 return {rows,mode:!nodes.length?'empty':rows.some(r=>r.length>1)?'dag':'list'}
}
export type Status={canPause?:boolean,observe?:boolean,state:string,ready:boolean,reviewed:boolean,gaps:string[]}
export const canRun=(s:Status)=>s.state==='READY'&&s.ready===true&&s.reviewed===true&&!s.gaps.length
const COMPLETED_STATES=new Set(['SUCCEEDED','COMPLETED','COMPLETE','DONE','CHANGED','NO_CHANGE'])
const COMPLETION_GAPS=new Set(['ALREADY_DISPATCHED'])
// Completion is only counted when the Host status explicitly reports success.
export const isCompleted=(s:Status|undefined)=>{
 if(!s||!COMPLETED_STATES.has(s.state.trim().toUpperCase()))return false
 return !(Array.isArray(s.gaps)&&s.gaps.some(gap=>!COMPLETION_GAPS.has(gap.trim().toUpperCase())))
}
export const completion=(nodes:NodeSpec[],status:Record<string,Status>)=>({
 done:nodes.filter(n=>isCompleted(status[n.key.taskId])).length,total:nodes.length
})
export const dependents=(nodes:NodeSpec[],key:TaskKey)=>nodes.filter(n=>n.dependsOn.some(k=>k.taskId===key.taskId)).map(n=>n.key.taskId)
