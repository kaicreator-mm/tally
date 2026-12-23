// Explicit endpoint only. No redirects, automatic retries or credential forwarding to test processes.
export function provider({endpoint,model,key,limit},send=fetch){
 const url=new URL(endpoint)
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||!key||!model)throw Error('PROVIDER_CONFIG')
 return async prompt=>{
  const response=await send(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(90000),
   headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
   body:JSON.stringify({model,temperature:0,max_tokens:limit,messages:[{role:'user',content:prompt}]})})
  if(!response.ok)throw Error('PROVIDER_HTTP_'+response.status)
  const {choices,usage,model:actual}=await response.json()
  const content=choices?.[0]?.message?.content
  if(typeof content!=='string'||!actual||![usage?.prompt_tokens,usage?.completion_tokens].every(x=>Number.isSafeInteger(x)&&x>=0))
   throw Error('PROVIDER_CONTRACT')
  return {content,model:actual,input:usage.prompt_tokens,output:usage.completion_tokens}
 }
}
