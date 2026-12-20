// The one cookie the host sets. It carries the session secret and nothing else; HttpOnly and
// SameSite=Strict keep it out of scripts and cross-site requests. The anti-forgery token that guards
// writes is a different secret and travels in a header.
import {API_PATH} from '../ports/request.ts'

export const SESSION_COOKIE='tally_session'
export const CSRF_HEADER='x-csrf-token'

export function readCookie(header:string|undefined,name:string):string|undefined {
  if(header===undefined)return undefined
  for(const part of header.split(';')) {
    const at=part.indexOf('=')
    if(at>0&&part.slice(0,at).trim()===name)return part.slice(at+1).trim()
  }
  return undefined
}

// An empty token with a zero age removes the cookie.
export function sessionCookie(token:string,maxAgeSeconds:number,secure:boolean):string {
  const attrs=[`Path=${API_PATH}`,'HttpOnly','SameSite=Strict',`Max-Age=${maxAgeSeconds}`]
  if(secure)attrs.push('Secure')
  return `${SESSION_COOKIE}=${token}; ${attrs.join('; ')}`
}
