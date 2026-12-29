// No write endpoint here. The host owns the draft, including across unmounts.
export function draftJournal(limit=100){
  const slots=new Map(),used=new Set()
  if(!Number.isSafeInteger(limit)||limit<1||limit>1000)throw Error('LIMIT')
  function slot(actor,selection,conversation){
    if(!actor||!selection?.ref||!conversation)throw Error('TARGET')
    const key=JSON.stringify([actor,selection,conversation],(_,v)=>
      v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
    if(!slots.has(key))slots.set(key,{past:[],future:[],value:null,epoch:0,pending:new Map()})
    const s=slots.get(key)
    const read=()=>structuredClone({value:s.value,epoch:s.epoch,pending:[...s.pending.keys()]})
    function move(from,to){
      if(from.length){to.push(s.value);s.value=from.pop();s.epoch++}
      return read()
    }
    return {binding:structuredClone(selection),read,edit(value){
      const copy=structuredClone(value)
      s.past.push(s.value);if(s.past.length>limit)s.past.shift()
      s.future=[];s.value=copy;s.epoch++
      return read()
    },undo:()=>move(s.past,s.future),redo:()=>move(s.future,s.past),
    begin(request){
      if(typeof request!=='string'||!request.trim()||used.has(request))throw Error('REQUEST')
      used.add(request)
      s.pending.set(request,s.epoch)
      return read()
    },settle(request,state){
      if(!s.pending.has(request))return false
      if(['waiting','requested','unknown'].includes(state))return false
      if(!['applied','rejected'].includes(state))throw Error('STATE')
      const epoch=s.pending.get(request);s.pending.delete(request)
      if(epoch===s.epoch&&state==='applied'){
        s.value=null;s.past=[];s.future=[];s.epoch++
        return true
      }
      return false
    }}
  }
  return {slot}
}
// Host-supplied identity. Raw invalid input is independent of the last accepted document.
export function draftController(identity,initial,{parse=JSON.parse,validate=()=>true}={}){
  const keys=['host','tenant','actor','kind','target','authEpoch','baseRef','schemaRef','contextRef']
  const key=x=>JSON.stringify(keys.map(k=>{
    if(typeof x?.[k]!=='string'||!x[k].trim())throw Error('IDENTITY')
    return x[k]
  }))
  const binding=key(identity),pending=new Map(),used=new Set()
  let closed=false,rebase=false,epoch=0,raw=initial,parsed,validated,applied,error,dirty=false
  function live(){if(closed)throw Error('DISPOSED')}
  function read(){live();return structuredClone({raw,parsed,validated,applied,error,dirty,rebase,epoch,pending:[...pending.keys()]})}
  function edit(value){
    live()
    if(typeof value!=='string'||value.length>1048576)throw Error('LIMIT')
    epoch++;raw=value;dirty=true;parsed=undefined;error=null
    try{
      parsed=parse(raw)
      if(validate(structuredClone(parsed))!==true)throw Error('INVALID')
      validated=structuredClone(parsed)
    }catch{error='INVALID'}
    return read()
  }
  edit(initial)
  if(!error){applied=structuredClone(validated);dirty=false}
  function matches(current,version){return !closed&&key(current)===binding&&epoch===version}
  return {read,edit,matches,begin(request,current,version){
    live()
    if(rebase||pending.size||!matches(current,version)||error||!dirty||typeof request!=='string'||!request.trim()||used.has(request))throw Error('STALE')
    used.add(request);pending.set(request,{epoch,value:structuredClone(validated)})
    return structuredClone(validated)
  },settle(request,current,state){
    live()
    const entry=pending.get(request)
    if(!entry||key(current)!==binding||!['applied','rejected'].includes(state))return false
    pending.delete(request)
    if(state!=='applied')return false
    applied=entry.value;rebase=true
    const unchanged=entry.epoch===epoch
    epoch++
    if(!unchanged)return false
    dirty=false
    return true
  },destroy(){closed=true;pending.clear();raw=parsed=validated=applied=undefined}}
}
