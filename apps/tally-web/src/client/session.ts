// The session of the page, as the host keeps it: read, opened, closed. The host's answer is taken whole
// and strictly. A missing session names its repair; a refused login is passed on as the one answer the
// host gives, the same for an unknown account and a wrong password; the first account is claimed only
// while the host is empty, which the host alone decides.
import type {Failure,Http,HttpResult} from './http.ts'

export type SessionView={sessionId:string,accountId:string,name:string,roles:string[],csrfToken:string,expiresAt:string}
export type LoginInput={name:string,password:string,firstRun?:boolean}
export type SessionApi={
  read():Promise<HttpResult<SessionView>>
  login(input:LoginInput):Promise<HttpResult<SessionView>>
  logout(csrf:string):Promise<HttpResult<{closed:true}>>
}

// The name of an account, as the host judges one.
const NAME=/^[A-Za-z0-9][\w.@-]{0,63}$/
const PASSWORD_LIMIT=1024,FIRST_PASSWORD=8
const BAD_REPLY:Failure={kind:'bad-reply',code:'BAD_REPLY'}
const BAD_INPUT:Failure={kind:'bad-reply',code:'BAD_INPUT'}
const record=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value)
const opaque=(value:unknown):value is string=>typeof value==='string'&&value.trim()!==''&&!/[\x00-\x1f\x7f]/.test(value)

export function parseSessionView(value:unknown):SessionView|null{
  if(!record(value))return null
  const {sessionId,accountId,name,roles,csrfToken,expiresAt}=value
  if(Object.keys(value).length!==6||!opaque(sessionId)||!opaque(accountId)||typeof name!=='string'||name===''
    ||!Array.isArray(roles)||!roles.every(opaque)||!opaque(csrfToken)||!opaque(expiresAt)
    ||!Number.isFinite(Date.parse(expiresAt)))
    return null
  return {sessionId,accountId,name,roles:[...roles],csrfToken,expiresAt}
}

// What a missing session asks for: the first account on an empty host, a sign-in otherwise. A host
// that offers both wants a sign-in; the first account is claimed only where it is the one way in.
export function entryOf(failure:Failure):'setup'|'login'|null{
  if(failure.kind!=='http')return null
  if(failure.actions.includes('login'))return 'login'
  return failure.actions.includes('setup')?'setup':null
}

// A login is an account name and a password used exactly as typed. The first account is claimed only
// when asked, with a password the host will accept for it.
function loginBody(input:LoginInput):Record<string,unknown>|null{
  if(!record(input))return null
  const allowed=['name','password',...(Object.hasOwn(input,'firstRun')?['firstRun']:[])]
  if(Object.keys(input).length!==allowed.length||!allowed.every(key=>Object.hasOwn(input,key)))return null
  const {name,password,firstRun}=input as LoginInput
  if(typeof name!=='string'||!NAME.test(name)||typeof password!=='string'||password!==password.trim()
    ||password.length<(firstRun?FIRST_PASSWORD:1)||password.length>PASSWORD_LIMIT||(firstRun!==undefined&&firstRun!==true))
    return null
  return firstRun?{name,password,firstRun:true}:{name,password}
}

export function createSession(http:Http):SessionApi{
  const view=(result:HttpResult<unknown>):HttpResult<SessionView>=>{
    if(!result.ok)return result
    // The host answers with the session and nothing around it.
    const session=record(result.value)&&Object.keys(result.value).length===1?parseSessionView(result.value.session):null
    return session===null?{ok:false,failure:BAD_REPLY}:{ok:true,value:session}
  }
  return {
    read:async()=>view(await http.read('/session')),
    login:async input=>{
      const body=loginBody(input)
      return body===null?{ok:false,failure:BAD_INPUT}:view(await http.write('/session',body))
    },
    logout:async csrf=>{
      const result=await http.write('/session',undefined,csrf,'DELETE')
      if(!result.ok)return result
      return record(result.value)&&result.value.closed===true?{ok:true,value:{closed:true}}:{ok:false,failure:BAD_REPLY}
    },
  }
}
