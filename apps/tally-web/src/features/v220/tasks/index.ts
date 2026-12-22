import type {TaskKey} from "../../../../../../packages/tally-contracts/src/index.ts"
export type NodeSpec={key:TaskKey,goal:string,dependsOn:TaskKey[]}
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
