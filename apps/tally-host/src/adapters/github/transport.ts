// The one place the host reaches GitHub from. The credential is handed over by the host for each
// request and stays in the authorization header; a redirect is not followed, an answer is kept to
// its status, its headers and its text, and a request that does not answer in time is given up on.
import type {Answer,Transport} from './ports.ts'

export type FetchOptions={
  // The value of the authorization header, or null when the host holds none for this request.
  authorization:()=>Promise<string|null>
  baseUrl?:string
  timeoutMs?:number
}
const VERSION='2022-11-28'
export const DEFAULT_TIMEOUT_MS=10000

class Unanswered extends Error{
  constructor(){super('UNANSWERED')}
}

export function createFetchTransport(options:FetchOptions):Transport{
  const root=(options.baseUrl??'https://api.github.com').replace(/\/+$/,'')
  const timeout=options.timeoutMs??DEFAULT_TIMEOUT_MS
  return async path=>{
    const authorization=await options.authorization()
    const headers:Record<string,string>={'accept':'application/vnd.github+json','x-github-api-version':VERSION,'user-agent':'tally-host'}
    if(authorization!==null)headers.authorization=authorization
    let response:Response
    try{
      response=await Promise.race([
        fetch(root+path,{method:'GET',headers,redirect:'manual',signal:AbortSignal.timeout(timeout)}),
        new Promise<never>((_,reject)=>setTimeout(()=>reject(new Unanswered()),timeout)),
      ])
    }catch{
      // Why it could not be reached is not the caller's to know; that it could not is.
      throw new Unanswered()
    }
    const collected:Record<string,string>={}
    response.headers.forEach((value,name)=>{collected[name.toLowerCase()]=value})
    return {status:response.status,headers:collected,body:await response.text()}
  }
}
