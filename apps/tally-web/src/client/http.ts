// The transport of the client: same-origin requests under /api/v1, answers kept exactly as the contract
// shapes them. A failure carries its code, trace, retryability and repair actions and nothing else; a
// body that is not the contract's is never shown as a message; a host that cannot be reached is told
// apart from a host that refused.
export type Failure=
  |{kind:'http',status:number,code:string,traceId:string,retryable:boolean,actions:string[],path?:string}
  |{kind:'offline',code:'OFFLINE',retryable:true,actions:string[]}
  |{kind:'bad-reply',code:'BAD_REPLY'|'BAD_PATH'|'BAD_INPUT'|'SCOPE_MISMATCH'}
export type HttpResult<T>={ok:true,value:T}|{ok:false,failure:Failure}
export type Reply={status:number,text():Promise<string>}
export type FetchLike=(url:string,init?:{method?:string,headers?:Record<string,string>,body?:string,
  credentials?:'same-origin'})=>Promise<Reply>
export type Http={
  read(path:string):Promise<HttpResult<unknown>>
  write(path:string,body?:unknown,csrf?:string,method?:'POST'|'DELETE'):Promise<HttpResult<unknown>>
}

// A path under the API: one leading slash, no fragment, no segment that climbs out.
const API=/^\/(?!\/)[A-Za-z0-9._~!$&'()*+,;=:@%/-]*(?:\?[A-Za-z0-9._~!$&'()*+,;=:@%/?-]*)?$/
const PATH=(path:string):boolean=>API.test(path)&&!path.includes('//')&&!path.split(/[/?]/).includes('..')
const BAD_REPLY:Failure={kind:'bad-reply',code:'BAD_REPLY'}
const BAD_PATH:Failure={kind:'bad-reply',code:'BAD_PATH'}
const OFFLINE:Failure={kind:'offline',code:'OFFLINE',retryable:true,actions:['retry']}
const record=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value)
const identifier=(value:unknown):value is string=>typeof value==='string'&&value.trim()!==''&&!/[\x00-\x1f\x7f]/.test(value)

// The body of every failure of the contract: code, trace, retryability and the actions that repair it.
// Anything else in it is dropped; a body missing one of them is not a failure of the contract.
export function parseFailure(status:number,body:unknown):Failure{
  const error=record(body)?body.error:undefined
  if(!record(error)||typeof error.code!=='string'||error.code===''||!identifier(error.traceId)
    ||typeof error.retryable!=='boolean'||!Array.isArray(error.actions)||!error.actions.every(identifier)
    ||(error.path!==undefined&&!identifier(error.path)))
    return status>=502?OFFLINE:BAD_REPLY
  const failure:Failure={kind:'http',status,code:error.code,traceId:error.traceId,retryable:error.retryable,
    actions:[...error.actions] as string[]}
  if(error.path!==undefined)failure.path=error.path
  return failure
}

export function createHttp(fetchLike:FetchLike,base='/api/v1'):Http{
  async function send(method:'GET'|'POST'|'DELETE',path:string,body?:unknown,csrf?:string):Promise<HttpResult<unknown>>{
    if(!PATH(path))return {ok:false,failure:BAD_PATH}
    const headers:Record<string,string>={}
    // A write carries JSON and, when the page holds one, the anti-forgery token in its header.
    let payload:string|undefined
    if(method!=='GET'){
      headers['content-type']='application/json'
      if(body!==undefined)payload=JSON.stringify(body)
    }
    if(csrf!==undefined)headers['x-csrf-token']=csrf
    let status:number,text:string
    try{
      const reply=await fetchLike(base+path,{method,headers,body:payload,credentials:'same-origin'})
      status=reply.status
      text=await reply.text()
    }catch{
      return {ok:false,failure:OFFLINE}
    }
    let parsed:unknown
    try{parsed=text===''?undefined:JSON.parse(text)}catch{parsed=undefined}
    if(status>=200&&status<300)
      return record(parsed)?{ok:true,value:parsed}:{ok:false,failure:BAD_REPLY}
    return {ok:false,failure:parseFailure(status,parsed)}
  }
  return {
    read:path=>send('GET',path),
    write:(path,body,csrf,method='POST')=>send(method,path,body,csrf),
  }
}
