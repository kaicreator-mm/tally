// What a page is about, named so that it cannot be confused with another: the scope a selection stands
// for, the key of that scope, and the key of a task by its whole identity. The same task number in two
// projects, or in two versions, is two objects.
import {parseScope,parseTaskKey,permits} from '../../../../packages/tally-contracts/src/index.ts'
import type {Id,Problem,Scope} from '../../../../packages/tally-contracts/src/index.ts'

export type Selection={projectId:string|null,versionId:string|null}
export type Keyed={ok:true,value:string}|{ok:false,error:Problem}

// The scope a selection is: global without a project, the project with or without a version. The
// contract judges the identifiers; a selection it cannot read stands for nothing.
export function selectionScope(selection:Selection):Scope{
  if(selection.projectId===null)return {kind:'GLOBAL'}
  const parsed=parseScope({kind:'PROJECT',projectId:selection.projectId,versionId:selection.versionId})
  return parsed.ok?parsed.value:{kind:'GLOBAL'}
}

export function scopeKey(scope:Scope):string{
  switch(scope.kind){
    case 'GLOBAL':return 'GLOBAL'
    case 'VISIBLE_SET':return 'VISIBLE_SET'
    case 'PROJECT':return `PROJECT:${scope.projectId}:${scope.versionId??''}`
    case 'OBJECT':return `OBJECT:${scope.projectId}:${scope.versionId??''}:${scope.objectKind}:${scope.id}`
  }
}

// A task is named by project, version, phase and number together, or not at all.
export function taskObjectKey(task:unknown):Keyed{
  const parsed=parseTaskKey(task)
  if(!parsed.ok)return parsed
  const {projectId,versionId,phase,taskId}=parsed.value
  return {ok:true,value:['TASK',projectId,versionId,phase,taskId].map(encodeURIComponent).join('/')}
}

// Whether an action the host allowed on a scope is one the contract keeps on that scope.
export function granted(scope:Scope,allowed:readonly string[],action:string):boolean{
  return allowed.includes(action)&&permits(scope,action as Id)
}
