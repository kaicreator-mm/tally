import {check,key,node,root} from './shared.mjs'
export function mountForm(host,{title='填写信息',fields,onSubmit}){
  check(Array.isArray(fields)&&fields.length&&fields.length<=128,'FIELDS')
  const controls=new Map()
  const form=node('form'),submit=node('button','提交'),status=node('output')
  form.append(node('strong',title))
  for(const f of fields){
    check(key(f.name)&&!controls.has(f.name)&&['integer','number','string','boolean'].includes(f.type),'SCHEMA')
    const label=node('label',f.label??f.name)
    const options=f.enum??(f.type==='boolean'?[true,false]:null)
    const field=node(options?'select':'input')
    if(options){
      check(Array.isArray(options)&&options.length&&options.length<=256&&options.every(v=>
        f.type==='integer'?Number.isSafeInteger(v):typeof v===f.type),'OPTIONS')
      field.add(new Option('请选择',''))
      options.forEach((v,i)=>field.add(new Option(String(v),String(i))))
      if(f.value!==undefined&&f.value!==null){
        check(options.includes(f.value),'VALUE')
        field.value=String(options.indexOf(f.value))
      }
    }else{
      if(f.type!=='string'){
        field.type='number';field.step=f.type==='integer'?'1':'any'
        if(f.min!==undefined)field.min=f.min
        if(f.max!==undefined)field.max=f.max
      }
      field.value=f.value??''
    }
    field.required=!!f.required
    field.name=f.name in form?'de-field-'+f.name:f.name
    label.append(field)
    const clear=node('input')
    clear.type='checkbox'
    if(f.nullable&&!f.required){
      const row=node('label','清除 '+(f.label??f.name))
      clear.checked=f.value===null
      field.disabled=clear.checked
      clear.onchange=()=>{field.disabled=clear.checked}
      row.prepend(clear)
      form.append(label,row)
    }else form.append(label)
    let touched=f.value!==undefined&&f.value!==null
    field.oninput=()=>{touched=true}
    controls.set(f.name,()=>{
      if(clear.checked)return null
      if(field.value==='')return !options&&f.type==='string'&&touched?'':undefined
      return options?options[Number(field.value)]:f.type==='string'?field.value:field.valueAsNumber
    })
  }
  const box=root(host,'form{display:grid;gap:10px;padding:14px}label{display:grid;gap:4px}label:has(input[type=checkbox]){display:flex}')
  form.append(status,submit);box.append(form)
  let active=true,busy=false,dirty=false
  form.addEventListener('input',()=>{dirty=true})
  function lock(){active=false;for(const c of form.querySelectorAll('input,select,button'))c.disabled=true}
  if(!onSubmit)lock()
  const readValues=()=>Object.fromEntries([...controls].map(([k,get])=>[k,get()]).filter(([,v])=>v!==undefined))
  form.onsubmit=async e=>{
    e.preventDefault()
    if(!active||busy)return
    const values=readValues()
    if(!Object.keys(values).length){status.textContent='请填写字段';return}
    busy=submit.disabled=form.inert=true
    try{
      await onSubmit(values)
      if(active){status.textContent='已发送，等待回执';lock()}
    }catch{if(active)status.textContent='未确认，请核对后重试'}
    finally{busy=form.inert=false;submit.disabled=!active}
  }
  return {readValues,isDirty:()=>active&&(dirty||busy),lock,destroy(){lock();box.remove()}}
}

// Trusted registration only. Explicit renderers never silently fall back to another writer.
export function fieldRegistry(){
  const entries=new Map()
  return {register(name,test,mount){
    check(key(name)&&!entries.has(name)&&typeof test==='function'&&typeof mount==='function','RENDERER')
    entries.set(name,{test,mount})
  },resolve(field){
    if(field.renderer)return entries.get(field.renderer)?.mount
    const matches=[...entries.values()].map(e=>[e,e.test(field)]).filter(([,score])=>Number.isFinite(score)&&score>=0)
    matches.sort((a,b)=>b[1]-a[1])
    check(!matches.length||matches[0][1]!==matches[1]?.[1],'AMBIGUOUS')
    return matches[0]?.[0].mount
  }}
}
export function mountFields(host,{fields,registry,validate,initial={},change,readonly=false}){
  check(Array.isArray(fields)&&fields.length<=128&&new Set(fields.map(f=>f.id)).size===fields.length,'FIELDS')
  const container=node('fieldset'),handles=[],status=node('output')
  const values=structuredClone(initial)
  let active=false,epoch=0,unsupported=false
  container.disabled=true
  const dispose=()=>{active=false;epoch++;container.remove();for(const h of handles.splice(0).reverse())h.destroy()}
  try{
    for(const f of fields){
      check(key(f.id)&&!['__proto__','constructor','prototype'].includes(f.id),'FIELD')
      const slot=node('div'),mount=registry.resolve(f)
      container.append(slot)
      if(!mount){unsupported=true;slot.textContent=f.label+' · 暂不支持';continue}
      const emit=async value=>{
        if(!active||readonly||unsupported)return
        const version=++epoch
        if(value===undefined)delete values[f.id]
        else values[f.id]=structuredClone(value)
        const snapshot=structuredClone(values)
        change({values:structuredClone(snapshot),valid:false,pending:true})
        let valid=false
        try{valid=await validate(structuredClone(snapshot))===true}catch{}
        if(active&&version===epoch){
          status.textContent=valid?'':'输入待修正'
          change({values:snapshot,valid})
        }
      }
      handles.push(mount(slot,f,structuredClone(Object.hasOwn(values,f.id)?values[f.id]:undefined),emit))
    }
    container.append(status)
    host.replaceChildren(container)
    container.disabled=readonly||unsupported
    active=true
    return {destroy:dispose,read:()=>structuredClone(values)}
  }catch(e){dispose();throw e}
}
