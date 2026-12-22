// The loopback gateway of the local-compat profiles: the one place in the host that opens a
// connection to a model service. It speaks to the approved binding and to nothing else, never follows
// a redirect, injects the credential itself and lets only a status, a latency and a hint back out.
// A CLI profile is probed by the runner the host injects; this file starts no process.
import type {Binding,CliTarget,CredentialSource,Gateway,Probe,ProbeKind,ProbeResult} from './ports.ts'

// How long one probe waits for an answer before it gives up on its own.
export const PROBE_TIMEOUT_MS=10000
export type GatewayOptions={fetch?:typeof fetch,timeoutMs?:number,cli?:(target:CliTarget,kind:ProbeKind)=>Promise<ProbeResult>}

// The fixed line every generation probe sends. It is not business content, by construction.
const PING=[{role:'user',content:'ping'}]
const TOOL={type:'function',function:{name:'probe',description:'Fixed capability probe.',parameters:{type:'object',properties:{}}}}
const REFUSED=(hint:string):ProbeResult=>({status:null,latencyMs:null,hint})
const isBinding=(binding:Binding):boolean=>binding.host==='127.0.0.1'&&binding.path==='/v1'
  &&Number.isInteger(binding.port)&&binding.port>=1&&binding.port<=65535

type Json=Record<string,unknown>
// Reads a JSON answer of at most a megabyte; anything else is a bad reply.
async function jsonOf(response:Response):Promise<Json|null>{
  try{
    const text=await response.text()
    if(text.length>1000000)return null
    const parsed:unknown=JSON.parse(text)
    return parsed!==null&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed as Json:null
  }catch{return null}
}
// The models a listing names; null when the answer is not a listing.
const listOf=(answer:Json|null):Json[]|null=>{
  const data=answer?.data
  return Array.isArray(data)?data.filter((item):item is Json=>item!==null&&typeof item==='object'):null
}

export function createLoopbackGateway(credentials:CredentialSource,options:GatewayOptions={}):Gateway{
  const send=options.fetch??fetch,timeoutMs=options.timeoutMs??PROBE_TIMEOUT_MS
  // The address of a probe: the approved binding and a fixed suffix. The model never enters it.
  const address=(binding:Binding,kind:ProbeKind):string=>{
    const base=`http://${binding.host}:${binding.port}${binding.path}`
    return kind==='generation'||kind==='tools'?`${base}/chat/completions`:`${base}/models`
  }
  // A generation or tools probe carries the fixed line; the other probes carry nothing.
  const payload=(probe:Probe):Json|null=>probe.kind==='generation'?{model:probe.model,messages:PING,max_tokens:1,stream:false}
    :probe.kind==='tools'?{model:probe.model,messages:PING,max_tokens:1,stream:false,tool_choice:'auto',tools:[TOOL]}:null
  return {
    async probe(probe:Probe):Promise<ProbeResult>{
      if(probe.cli!==null)return options.cli===undefined?REFUSED('NO_CLI_GATEWAY'):options.cli(probe.cli,probe.kind)
      const binding=probe.binding
      if(binding===null||!isBinding(binding))return REFUSED('BINDING_REFUSED')
      // Reach asks whether anything answers; every other probe presents the credential, when the
      // profile names one. The value is read here and put straight into the one header.
      let authorization:string|null=null
      if(probe.kind!=='reach'&&probe.credentialRef!==null){
        authorization=await credentials.header(probe.credentialRef)
        if(authorization===null)return REFUSED('CREDENTIAL_UNAVAILABLE')
      }
      const body=payload(probe),started=performance.now()
      const latencyMs=():number=>Math.round(performance.now()-started)
      try{
        const response=await send(address(binding,probe.kind),{
          method:body===null?'GET':'POST',redirect:'manual',signal:AbortSignal.timeout(timeoutMs),
          headers:{accept:'application/json',...(body===null?{}:{'content-type':'application/json'}),...(authorization===null?{}:{authorization})},
          ...(body===null?{}:{body:JSON.stringify(body)})})
        // A redirect is an answer, not a route: neither another port nor another host is ever asked.
        if(response.status>=300&&response.status<400)return {status:response.status,latencyMs:latencyMs(),hint:'REDIRECT'}
        if(probe.kind==='model'){
          const list=listOf(await jsonOf(response))
          return {status:response.status,latencyMs:latencyMs(),
            hint:list===null?'BAD_REPLY':list.some(item=>item.id===probe.model)?'MODEL_LISTED':'MODEL_NOT_LISTED'}
        }
        if((probe.kind==='generation'||probe.kind==='tools')&&response.status===200){
          const choices=(await jsonOf(response))?.choices
          const first=Array.isArray(choices)?choices[0]:undefined
          const message=first!==null&&typeof first==='object'?(first as Json).message:undefined
          if(probe.kind==='generation'){
            const content=message&&typeof message==='object'?(message as Json).content:null
            return {status:200,latencyMs:latencyMs(),hint:typeof content==='string'&&(message as Json).role==='assistant'?'GENERATION_OK':'BAD_REPLY'}
          }
          const called=message!==null&&typeof message==='object'&&(message as Json).role==='assistant'&&Array.isArray((message as Json).tool_calls)
            &&((message as Json).tool_calls as unknown[]).length>0&&((message as Json).tool_calls as unknown[]).every(value=>{
              const call=value as {type?:unknown,function?:{name?:unknown,arguments?:unknown}}|null
              if(call?.type!=='function'||call.function?.name!=='probe'||typeof call.function.arguments!=='string')return false
              try{const parsed=JSON.parse(call.function.arguments);return !!parsed&&typeof parsed==='object'&&!Array.isArray(parsed)}catch{return false}
            })
          return {status:200,latencyMs:latencyMs(),hint:called?'TOOLS_OK':'TOOLS_UNUSED'}
        }
        // The answer of the other probes is not read; the connection is released.
        await response.body?.cancel()
        return {status:response.status,latencyMs:latencyMs(),hint:null}
      }catch(error){
        // A timeout and an unreachable binding are reported as what they are; nothing of the
        // error's text leaves here.
        return {status:null,latencyMs:latencyMs(),hint:error instanceof Error&&error.name==='TimeoutError'?'TIMEOUT':'UNREACHABLE'}
      }
    },
  }
}
