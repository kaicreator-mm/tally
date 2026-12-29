import {WorkflowElement} from '@kaicreator/domain-harness'
import {check,run} from './index.mjs'

// Bind one operation, target set and policy in trusted host code.
export function executorElement(targets,{operation='run',signal}={}){
  if(!['run','check'].includes(operation))throw Error('UNKNOWN_OPERATION')
  const invoke=operation==='check'?check:run
  return new class extends WorkflowElement {
    async run(input){
      const value=await invoke(targets,input,signal)
      if(value.status==='completed')return {status:'COMPLETE',value}
      const code=value.code??'EXIT_'+value.exitCode
      return {status:value.status==='unknown'?'UNKNOWN':'FAILED',reason:{code,message:code}}
    }
  }()
}
