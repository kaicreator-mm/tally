import {node} from './shared.mjs'
export function mountEditor(host,{value='',placeholder='输入消息',submit}={}){
  const field=node('textarea')
  field.placeholder=placeholder
  field.setAttribute('aria-label','消息')
  field.rows=2
  field.value=value
  let closed=false
  field.onkeydown=e=>{
    if(!closed&&!field.readOnly&&submit&&!e.isComposing&&e.key==='Enter'&&(e.ctrlKey||e.metaKey)){
      e.preventDefault()
      submit()
    }
  }
  host.append(field)
  return {getValue:()=>field.value,setValue:v=>{field.value=v},clear:()=>{field.value=''},
    isDirty:()=>field.value!==value,setReadonly:v=>{field.readOnly=v},
    focus:()=>field.focus(),destroy(){closed=true;field.onkeydown=null;field.remove()}}
}

// Draft lifetime belongs to the host. Preserve invalid JSON across unmounts.
export function mountDraftEditor(host,{controller,label,readonly=false,onChange}){
  const field=node('textarea'),status=node('output')
  field.setAttribute('aria-label',label)
  field.readOnly=readonly
  let disposed=false
  function show(s){field.value=s.raw;status.textContent=s.error??''}
  show(controller.read())
  field.oninput=()=>{
    if(disposed||field.readOnly)return
    const s=controller.edit(field.value)
    status.textContent=s.error??''
    onChange?.(s)
  }
  host.replaceChildren(field,status)
  return {update(){if(!disposed)show(controller.read())},destroy(){disposed=true;field.oninput=null;field.remove();status.remove()}}
}
