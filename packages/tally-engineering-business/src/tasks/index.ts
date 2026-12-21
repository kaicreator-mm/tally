import {createHash} from 'node:crypto'
import {canonicalJson,parseNodeSpec} from '../../../tally-contracts/src/teams/index.ts'
import type {NodeSpec,Execution,Ref,Phase} from '../../../tally-contracts/src/teams/index.ts'

export type Step={id:string,goal:string,executor:Execution,inputs:Ref[],consumes:string[],produces:string[]}
export type Edge={task:string,artifact:string}
export class WorkflowStop extends Error{
  readonly code:string
  readonly detail:string
  constructor(code:string,detail=''){
    super(detail?code+' '+detail:code)
    this.name='WorkflowStop'
    this.code=code
    this.detail=detail
  }
}
export function requireFact(ok:unknown,code:string,detail=''):asserts ok{
  if(!ok)throw new WorkflowStop(code,detail)
}
export const digest=(data:unknown)=>createHash('sha256').update(canonicalJson(data)).digest('hex')
export const valid=(s:unknown):s is string=>typeof s==='string'&&s.trim().length>0

// Knowledge and baseline references never enter the producer map.
export function materialize(scope:{projectId:string,versionId:string,phase:Phase},rev:number,steps:Step[],criteria:string[]){
  const byOutput=new Map<string,string>(),byId=new Map<string,Step>()
  requireFact(steps.length>0,'EMPTY_WORKFLOW')
  for(const step of steps){
    requireFact(!byId.has(step.id)&&step.produces.length>0,'BAD_TASK',step.id)
    byId.set(step.id,step)
    for(const out of step.produces){
      requireFact(valid(out)&&!byOutput.has(out),'AMBIGUOUS_OUTPUT',out)
      byOutput.set(out,step.id)
    }
  }
  const edges=new Map<string,Edge[]>()
  for(const step of steps){
    edges.set(step.id,[...new Set(step.consumes)].map(artifact=>{
      const task=byOutput.get(artifact)
      requireFact(task,'MISSING_ARTIFACT',step.id+' needs '+artifact)
      return {task,artifact}
    }))
  }
  const out:{node:NodeSpec,edges:Edge[]}[]=[]
  const done=new Set<string>()
  while(byId.size){
    const before=byId.size
    for(const [taskId,s] of byId){
      const parents=edges.get(taskId)!
      if(parents.some(e=>!done.has(e.task)))continue
      const dependsOn=[...new Set(parents.map(e=>e.task))].map(taskId=>({...scope,taskId}))
      const v=parseNodeSpec({key:{...scope,taskId},rev,goal:s.goal,dependsOn,inputs:s.inputs,
        expected:s.produces,criteria,executor:s.executor})
      requireFact(v.ok,'BAD_TASK',taskId)
      out.push({node:v.value,edges:parents})
      byId.delete(taskId)
      done.add(taskId)
    }
    requireFact(before>byId.size,'CYCLE',[...byId.keys()].join(','))
  }
  return out
}
