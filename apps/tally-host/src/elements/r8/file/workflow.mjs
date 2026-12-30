import {WorkflowElement} from '@kaicreator/domain-harness'
import {stat,list,read,write,copy,hash,verify} from './index.mjs'

const operations=new Map(Object.entries({stat,list,read,write,copy,hash,verify}))
export function fileElement(endpoints,operation,{consume}={}){
  const invoke=operations.get(operation)
  if(!invoke)throw Error('UNKNOWN_OPERATION')
  if(operation==='read'&&typeof consume!=='function')throw Error('STREAM_CONSUMER_REQUIRED')
  return new class extends WorkflowElement {
    async run(input){
      const result=await invoke(endpoints,input)
      const value=operation==='read'?await consume(result):result
      if(operation==='verify'&&!value)return {status:'REJECT',reason:{code:'INTEGRITY',message:'Digest mismatch'}}
      return {status:'COMPLETE',value:operation==='write'?{written:true}:value}
    }
  }()
}
