// The value rules of the direct LLM settings: the connection URL, the model identifier, the
// write-only key and the two provider response schemas. Every rule here is also the only place a
// provider answer is judged, so a malformed answer is a validation failure, never forwarded data.
// The public net this module may reach is fixed by ALLOWED_HOSTS; tests may widen it and inject a
// fetch that answers on loopback.

// DeepSeek serves the API from this host only. A test that wants loopback widens the list through
// `hosts` on createDirectLlm; the shipped composition never does.
export const ALLOWED_HOSTS=['api.deepseek.com'] as const

export type KeySource='user'|'environment'|null
// One saved configuration, as read back. Availability is stated, never a value.
export type LlmProfile={projectId:string,kind:'LLM',alias:string,url:string,model:string,revision:number,
 hasKey:boolean,keySource:KeySource}
// What a client may propose for check/save: the same minus the derived availability.
export type LlmInput={projectId:string,kind:'LLM',alias:string,url:string,model:string,revision:number}

// The base URL shape: https, no embedded credentials, no query, no fragment, no redirect surface,
// one optional path segment, 443 only. The generic settings flow judges this structure so a
// structurally broken URL is an invalid input, while the hostname policy stays with the provider:
// its probe answers false for a host it does not serve.
export function llmUrlShape(value:unknown):string{
 if(typeof value!=='string'||value.length>256||value.trim()!==value||!value)throw Error('URL')
 let parsed:URL
 try{parsed=new URL(value)}catch{throw Error('URL')}
 if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.hash||parsed.search||
   parsed.searchParams.size>0||(parsed.port&&parsed.port!=='443'))throw Error('URL')
 if(!/^\/(?:[\w.~-]+)?$/.test(parsed.pathname))throw Error('URL')
 return parsed.origin+(parsed.pathname==='/'?'':parsed.pathname)
}

// The provider's connection rule: the shape, plus a hostname it actually serves.
export function llmUrl(value:unknown,hosts:readonly string[]=ALLOWED_HOSTS):string{
 const url=llmUrlShape(value)
 if(!hosts.includes(new URL(url).hostname))throw Error('URL')
 return url
}

// A model id as the provider lists it; the check ties the saved model to the live list.
export function llmModel(value:unknown):string{
 if(typeof value!=='string'||!/^[A-Za-z0-9._~-]{1,64}$/.test(value))throw Error('MODEL')
 return value
}

// A display name; the same rule the gateway profiles use.
export function llmName(value:unknown):string{
 if(typeof value!=='string'||!/^[\p{L}\p{N}._ -]{1,64}$/u.test(value)||!value.trim())throw Error('NAME')
 return value
}

// A write-only key: printable ASCII without spaces. An empty string means "keep what is stored".
export function llmKey(value:unknown):string{
 if(typeof value!=='string'||(value!==''&&!/^[\x21-\x7e]{8,256}$/.test(value)))throw Error('KEY')
 return value
}

// GET {url}/models must answer with the documented shape; anything else is not a model list.
export function parseModels(body:unknown):string[]{
 if(!body||typeof body!=='object'||Array.isArray(body))throw Error('SCHEMA')
 const x=body as Record<string,unknown>
 if(x.object!=='list'||!Array.isArray(x.data)||x.data.length>256)throw Error('SCHEMA')
 const ids=x.data.map(item=>{
  if(!item||typeof item!=='object'||Array.isArray(item))throw Error('SCHEMA')
  const entry=item as Record<string,unknown>
  if(entry.object!=='model')throw Error('SCHEMA')
  const id=entry.id
  if(typeof id!=='string'||!/^[A-Za-z0-9._~-]{1,64}$/.test(id))throw Error('SCHEMA')
  return id
 })
 if(new Set(ids).size!==ids.length)throw Error('SCHEMA')
 return ids
}

// POST {url}/chat/completions: one choice, natural stop, assistant text. The reply's model must be
// the model that was asked for, so a silently substituted model is a failure, not a digest.
export type CompletionReply={id:string,model:string,content:string}
export function parseCompletion(body:unknown,asked:string):CompletionReply{
 if(!body||typeof body!=='object'||Array.isArray(body))throw Error('SCHEMA')
 const x=body as Record<string,unknown>
 if(x.object!=='chat.completion'||typeof x.id!=='string'||!x.id||x.id.length>256)throw Error('SCHEMA')
 const model=llmModel(x.model)
 if(model!==asked)throw Error('SCHEMA')
 if(!Array.isArray(x.choices)||x.choices.length!==1)throw Error('SCHEMA')
 const choice=x.choices[0]
 if(!choice||typeof choice!=='object'||Array.isArray(choice))throw Error('SCHEMA')
 const c=choice as Record<string,unknown>
 if(c.index!==0||c.finish_reason!=='stop')throw Error('FINISH')
 const message=c.message
 if(!message||typeof message!=='object'||Array.isArray(message))throw Error('SCHEMA')
 const m=message as Record<string,unknown>
 if(m.role!=='assistant'||typeof m.content!=='string'||!m.content.trim()||m.content.length>262144)throw Error('SCHEMA')
 return {id:x.id,model,content:m.content}
}
