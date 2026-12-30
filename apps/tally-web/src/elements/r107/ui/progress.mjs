import {validateFields} from '../core/fields.mjs'
import {controlledMount} from './lifecycle.mjs'
import {check,node} from './shared.mjs'

const schema={type:'object',properties:{
  label:{type:'string',required:true,minLength:1,maxLength:256},
  status:{type:'string',required:true,enum:['running','completed','cancelled','failed']},
  value:{type:'number',min:0,max:1}
}}

// Each binding identifies one run. Only a Host snapshot confirms cancellation.
export function mountProgress(host,{subscribe,cancel,onFailure=()=>{}}={}){
  const controller=controlledMount(host,(container,{id,state},current)=>{
    const text=node('span'),bar=node('progress'),button=node('button','取消')
    text.setAttribute('role','status')
    bar.max=1
    button.type='button'
    container.append(text,bar,button)
    let terminal=false,pending=false,unsubscribe
    function render(snapshot){
      if(!current()||terminal)return
      const {label,status,value}=validateFields(schema,snapshot)
      terminal=status!=='running'
      text.textContent=label+' · '+status
      bar.setAttribute('aria-label',label)
      if(status==='completed')bar.value=1
      else if(value===undefined)bar.removeAttribute('value')
      else bar.value=value
      button.hidden=terminal||!cancel
      button.disabled=terminal||pending
    }
    function failure(){
      if(!current()||terminal)return
      pending=false
      button.disabled=false
      onFailure(id)
    }
    function request(){
      if(!current()||pending||terminal||!cancel)return
      pending=button.disabled=true
      try{Promise.resolve(cancel(id)).catch(failure)}catch{failure()}
    }
    render(state)
    if(subscribe){
      unsubscribe=subscribe(id,snapshot=>{
        try{render(snapshot)}catch{if(current())onFailure(id)}
      })
      check(typeof unsubscribe==='function','SUBSCRIPTION')
    }
    button.addEventListener('click',request)
    return {
      update:next=>render(next.state),
      destroy(){button.removeEventListener('click',request);unsubscribe?.()}
    }
  },onFailure)
  return {update:(id,state)=>controller.update(id,{id,state}),destroy:controller.destroy}
}
