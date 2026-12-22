export type Thread={id:string,subject:string,projectId:string,versionId:string,phase?:string,taskId:string,updated:number,
 last:number,checkpoint:number,revision:number,targetRevision:number}
type Filters={projectId?:string,versionId?:string,taskId?:string,from?:number,to?:number}
export function history(rows:Thread[],subject:string,f:Filters){
 return rows.filter(r=>r.subject===subject&&(!f.projectId||r.projectId===f.projectId)&&(!f.versionId||r.versionId===f.versionId)&&
  (!f.taskId||r.taskId===f.taskId)&&r.updated>=(f.from??0)&&r.updated<=(f.to??Infinity)).sort((a,b)=>b.updated-a.updated)
}
export function completion(t:Thread,commandId:string){
 if(!commandId||t.last<=t.checkpoint)throw Error('EMPTY')
 return {commandId,expectedRevision:t.revision,expectedCheckpoint:t.checkpoint,throughSeq:t.last,targetRevision:t.targetRevision,formPatch:{}}
}
