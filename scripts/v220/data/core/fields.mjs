import {check,id,record,canonical,shape} from './graph.mjs'

const safe=k=>id(k)&&!['__proto__','prototype','constructor'].includes(k)
export function validateFields(schema,value){
  return validate(schema,value,false)
}

// Only value mismatches are expected results. Invalid contracts and non-JSON
// inputs retain the existing throwing preconditions.
export function validateSchema(schema,value){
  return validate(schema,value,true)
}

function validate(schema,value,diagnostic){
  canonical(schema);canonical(value)
  // Accessors cannot make the returned snapshot differ from the validated value.
  schema=structuredClone(schema);value=structuredClone(value)
  // The original JSON check preserves rejection of class instances. A getter
  // may produce a different shape during cloning, so check the snapshot too.
  canonical(schema);canonical(value)
  function schemaCheck(s,depth){
    check(record(s)&&depth<=12,'SCHEMA')
    const dimensions=new Map([['object',['properties']],['array',['items','itemKey','maxItems','minItems','unique']],
      ['number',['min','max','enum']],['integer',['min','max','enum']],['boolean',['enum']],
      ['reference',['enum']],['string',['enum','minLength','maxLength']]])
    check(dimensions.has(s.type),'TYPE')
    shape(s,['type'],['nullable','required',...dimensions.get(s.type)])
    for(const k of ['nullable','required','unique'])if(k in s)check(typeof s[k]==='boolean','SCHEMA')
    for(const k of ['min','max'])if(k in s)check(Number.isFinite(s[k]),'SCHEMA')
    for(const k of ['minLength','maxLength','maxItems','minItems'])if(k in s)check(Number.isSafeInteger(s[k])&&s[k]>=0,'SCHEMA')
    check(!(s.min>s.max||s.minLength>s.maxLength||s.minItems>s.maxItems),'SCHEMA')
    if('enum' in s)check(Array.isArray(s.enum)&&s.enum.length>0&&s.enum.length<=256&&new Set(s.enum).size===s.enum.length&&
      s.enum.every(v=>s.type==='integer'?Number.isSafeInteger(v):s.type==='reference'?id(v):typeof v===s.type),'ENUM')
    if(s.type==='object'){
      check(record(s.properties)&&Object.keys(s.properties).length<=128,'SCHEMA')
      for(const [k,f] of Object.entries(s.properties)){check(safe(k),'FIELD');schemaCheck(f,depth+1)}
    }
    if(s.type==='array'){
      schemaCheck(s.items,depth+1)
      if('itemKey' in s)check(safe(s.itemKey)&&s.items.type==='object'&&Object.hasOwn(s.items.properties,s.itemKey),'ITEM_ID')
    }
  }
  schemaCheck(schema,0)
  let budget=10000,location=[]
  function visit(s,v,path,depth){
    location=path
    check(record(s)&&depth<=12&&--budget>=0,'FIELD_LIMIT')
    check(['object','array','integer','number','boolean','string','reference'].includes(s.type),'TYPE')
    if(v===null&&s.nullable===true)return
    if(s.type==='object'){
      check(record(v)&&record(s.properties)&&Object.keys(s.properties).length<=128,'OBJECT')
      for(const k of Object.keys(v)){
        location=[...path,k]
        check(safe(k)&&Object.hasOwn(s.properties,k),'UNKNOWN_FIELD')
      }
      for(const [k,f] of Object.entries(s.properties)){
        location=[...path,k]
        check(safe(k)&&record(f),'FIELD')
        if(Object.hasOwn(v,k))visit(f,v[k],[...path,k],depth+1)
        else check(!f.required,'REQUIRED')
      }
    }else if(s.type==='array'){
      check(Array.isArray(v)&&v.length>=(s.minItems??0)&&(!s.unique||new Set(v.map(canonical)).size===v.length)&&v.length<=Math.min(1024,s.maxItems??1024),'ARRAY')
      const seen=new Set()
      v.forEach((item,i)=>{
        if(s.itemKey){
          location=[...path,i,s.itemKey]
          check(safe(s.itemKey)&&record(item)&&id(item[s.itemKey])&&!seen.has(item[s.itemKey]),'ITEM_ID')
          seen.add(item[s.itemKey])
        }
        visit(s.items,item,[...path,i],depth+1)
      })
    }else{
      check(s.type==='integer'?Number.isSafeInteger(v):s.type==='reference'?id(v):typeof v===s.type,'VALUE')
      if(typeof v==='string')check(v.length<=Math.min(s.maxLength??65536,65536)&&v.length>=(s.minLength??0),'LENGTH')
      if(typeof v==='number')check(Number.isFinite(v)&&v>=(s.min??-Infinity)&&v<=(s.max??Infinity),'RANGE')
      if(s.enum)check(Array.isArray(s.enum)&&s.enum.includes(v),'ENUM')
    }
  }
  try{
    visit(schema,value,[],0)
  }catch(error){
    if(!diagnostic||!(error instanceof TypeError)||!error.code)throw error
    return {ok:false,error:{code:error.code,path:location}}
  }
  return diagnostic?{ok:true,value}:value
}

// Keep SDK actions distinct. The actual SDK still checks scope and captures the reply.
export function interactionReply(prompt,response){
  prompt=structuredClone(prompt);response=structuredClone(response)
  for(const document of [prompt,response]){
    let count=0
    function measure(x,depth){
      check(++count<=4096&&depth<=16,'LIMIT')
      if(x&&typeof x==='object')for(const v of Object.values(x))measure(v,depth+1)
    }
    measure(document,0)
    check(new TextEncoder().encode(canonical(document)).length<=65536,'LIMIT')
  }
  check(id(prompt.intentId)&&id(prompt.decisionKey)&&Number.isSafeInteger(prompt.revision)&&
    ['decisionKey','revision','intentId'].every(k=>prompt[k]===response[k]),'STALE')
  check(Array.isArray(prompt.actions)&&prompt.actions.includes(response.action)&&
    ['submit','revise','text','no-fit','reject','cancel'].includes(response.action),'ACTION')
  const fields=prompt.fields===undefined?[]:prompt.fields
  check(Array.isArray(fields),'FIELDS')
  const text=response.action==='text'||response.action==='revise'&&Object.hasOwn(response,'text')
  const values=!text&&['submit','revise'].includes(response.action)
  shape(response,['decisionKey','revision','intentId','action',...(text?['text']:values?['values']:[])])
  if(text)check(typeof response.text==='string'&&response.text.trim()&&response.text.length<=65536,'TEXT')
  if(values){
    check(record(response.values)&&(response.action!=='revise'||Object.keys(response.values).length),'VALUES')
    const properties=Object.create(null)
    for(const f of fields){
      check(safe(f.id)&&!Object.hasOwn(properties,f.id),'FIELD')
      if(f.kind==='file'&&Object.hasOwn(response.values,f.id))check(typeof response.values[f.id]==='string'&&response.values[f.id].trim(),'FILE')
      const opts=f.options?.map(o=>o.id)
      const type=({text:'string',file:'string',choice:'string','multi-choice':'array'})[f.kind]??f.kind
      if(['choice','multi-choice'].includes(f.kind))check(Array.isArray(opts)&&opts.every(id),'OPTIONS')
      properties[f.id]={type,required:f.required===true&&response.action==='submit'}
      for(const k of ['min','max','minLength','maxLength'])if(k in f)properties[f.id][k]=f[k]
      if(opts?.length===0){
        if(type==='array')Object.assign(properties[f.id],{items:{type:'string'},maxItems:0})
        if(Object.hasOwn(response.values,f.id))check(type==='array'&&!f.required&&Array.isArray(response.values[f.id])&&!response.values[f.id].length,'OPTIONS')
      }else if(opts&&type==='array')Object.assign(properties[f.id],{items:{type:'string',enum:opts},unique:true,maxItems:256,minItems:f.required?1:0})
      else if(opts)properties[f.id].enum=opts
    }
    validateFields({type:'object',properties:{...properties}},response.values)
  }
  return structuredClone(response)
}

// JSON.parse accepts duplicate names. Check decoded keys before binding fields.
export function parseJson(raw){
  check(typeof raw==='string','INVALID_JSON')
  let data
  try{data=JSON.parse(raw)}catch{check(false,'INVALID_JSON')}
  // JSON syntax is already checked. Decode escaped property names before comparison.
  const stack=[]
  for(const [token] of raw.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)){
    if(token==='{')stack.push(new Set())
    else if(token==='}')stack.pop()
    else if(token.endsWith(':')){
      const name=JSON.parse(token.slice(0,-1))
      check(!stack.at(-1).has(name),'DUPLICATE_FIELD')
      stack.at(-1).add(name)
    }
  }
  return data
}
