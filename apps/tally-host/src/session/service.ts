// Sessions of the host's own accounts. Authentication is local: no network and no model, so a first
// start can log in. A login issues a new cookie secret and a new anti-forgery token and retires the
// cookie it was sent; a secret captured before a login is dead after it. An unknown account and a
// wrong password get the same answer and cost the same.
import {randomBytes,timingSafeEqual} from 'node:crypto'
import type {Id,Result} from '../../../../packages/tally-contracts/src/index.ts'
import type {Account,Accounts,Clock,Context,Ids,Log,Reply,SessionRecord,Sessions} from '../ports/index.ts'
import {Refusal,need,opaqueId,shape} from '../ports/index.ts'
import {read as strictly} from '../ports/index.ts'
import {SESSION_COOKIE,readCookie,sessionCookie} from './cookie.ts'
import {scryptHasher} from './password.ts'
import type {Hasher} from './password.ts'

export type Session={sessionId:Id,accountId:Id,name:string,roles:Id[],csrfToken:string,expiresAt:string}
export type LiveSession={session:SessionRecord,account:Account}
export type SessionOptions={origin:string,ttlSeconds:number,hasher:Hasher}
export type SessionService={
  // Step 1 of every request: the live session behind the cookie, or a 401.
  live(ctx:Context):Promise<LiveSession>
  // Steps 1 to 3 of every write: live session, same origin, anti-forgery.
  writer(ctx:Context):Promise<LiveSession>
  open(ctx:Context):Promise<Reply>
  read(ctx:Context):Promise<Reply>
  close(ctx:Context):Promise<Reply>
}

const NAME=/^[A-Za-z0-9][\w.@-]{0,63}$/
const PASSWORD_LIMIT=1024,FIRST_PASSWORD=8
const SETUP='setup' as Id,LOGIN='login' as Id,OWNER='owner' as Id
type Login={name:Id,password:string,firstRun:boolean}

// A login is an account name and a password. `firstRun` claims the first account of an empty host.
function login(body:unknown):Result<Login> {
  return strictly(()=>{
    const firstRun=body!==null&&typeof body==='object'&&Object.hasOwn(body,'firstRun')
    const o=shape(body,firstRun?['name','password','firstRun']:['name','password'])
    need(!firstRun||o.firstRun===true,'firstRun')
    const name=opaqueId(o.name,'name')
    need(NAME.test(name),'name')
    const password=o.password
    // A password is used exactly as typed, so one that begins or ends with a blank is a mistake.
    need(typeof password==='string'&&password===password.trim()&&password.length>=(firstRun?FIRST_PASSWORD:1)
      &&password.length<=PASSWORD_LIMIT,'password')
    return {name,password,firstRun}
  })
}

// The origin is stated exactly once for the host: scheme, host and port, no path.
export function originOf(value:unknown):string {
  const parsed=strictly(()=>{need(typeof value==='string'&&/^https?:\/\/[A-Za-z0-9.\-]+(:\d{1,5})?$/.test(value),'origin');return value})
  if(parsed.ok)return parsed.value
  throw new Error('the host origin must be http(s)://host[:port] and is stated exactly once')
}
const invalid=(path:string):Refusal=>new Refusal(422,'INVALID_INPUT',{path})

export function createSessions(ports:{clock:Clock,ids:Ids,log:Log,accounts:Accounts,sessions:Sessions},
  options:SessionOptions):SessionService {
  const {clock,ids,log,accounts,sessions}=ports
  const secure=options.origin.startsWith('https://')
  // What an unknown account is verified against, so that its refusal costs one proof as well.
  const decoy=options.hasher.hash(randomBytes(16).toString('base64url'))

  const entry=async():Promise<Id[]>=>(await accounts.empty())?[SETUP]:[LOGIN]
  const expired=(session:SessionRecord):boolean=>Date.parse(clock.now())>=Date.parse(session.expiresAt)

  const live=async(ctx:Context):Promise<LiveSession>=>{
    const token=readCookie(ctx.request.cookie,SESSION_COOKIE)
    const found=token===undefined?null:await sessions.find(token)
    const account=found===null?null:await accounts.find(found.accountId)
    if(found!==null&&account!==null&&found.epoch===account.sessionEpoch&&!expired(found)) {
      ctx.actor=account.accountId
      return {session:found,account}
    }
    // A dead session is removed, never answered.
    if(found!==null)await sessions.remove(found.token)
    throw new Refusal(401,'SESSION_REQUIRED',{actions:await entry()})
  }
  const writer=async(ctx:Context):Promise<LiveSession>=>{
    const held=await live(ctx)
    if(ctx.request.origin!==options.origin)throw new Refusal(403,'ORIGIN_REFUSED')
    const sent=Buffer.from(ctx.request.csrf??''),want=Buffer.from(held.session.csrfToken)
    if(sent.length!==want.length||!timingSafeEqual(sent,want))throw new Refusal(403,'CSRF_REFUSED')
    return held
  }

  const view=(held:LiveSession):Session=>({sessionId:held.session.sessionId,accountId:held.account.accountId,name:held.account.name,
    roles:[...held.account.roles],csrfToken:held.session.csrfToken,expiresAt:held.session.expiresAt})
  // A new session for the account. The cookie the request carried, live or not, ends here.
  const issue=async(account:Account,ctx:Context):Promise<LiveSession>=>{
    const previous=readCookie(ctx.request.cookie,SESSION_COOKIE)
    const before=previous===undefined?null:await sessions.find(previous)
    if(previous!==undefined)await sessions.remove(previous)
    const createdAt=clock.now()
    const session:SessionRecord={sessionId:ids.next(),token:randomBytes(32).toString('base64url'),accountId:account.accountId,
      csrfToken:randomBytes(32).toString('base64url'),createdAt,epoch:account.sessionEpoch,
      expiresAt:new Date(Date.parse(createdAt)+options.ttlSeconds*1000).toISOString()}
    await sessions.save(session)
    ctx.actor=account.accountId
    log.write({event:'session.rotated',actor:account.accountId,session:session.sessionId,previous:before===null?null:before.sessionId})
    return {session,account}
  }

  const open=async(ctx:Context):Promise<Reply>=>{
    if(ctx.request.origin!==options.origin)throw new Refusal(403,'ORIGIN_REFUSED')
    const asked=login(ctx.request.body)
    if(!asked.ok)throw invalid(asked.error.path)
    const {name,password,firstRun}=asked.value
    let account:Account|null
    if(firstRun) {
      // The claim succeeds only while no account exists, as one step: two first requests race to one owner.
      const claimed:Account={accountId:ids.next(),name,passwordHash:options.hasher.hash(password),roles:[OWNER],sessionEpoch:0,
        createdAt:clock.now()}
      account=(await accounts.claimFirst(claimed))?claimed:null
      if(account===null)throw new Refusal(403,'FIRST_RUN_CLOSED',{actions:[LOGIN]})
    } else {
      const found=await accounts.byName(name)
      const proof=found===null?decoy:found.passwordHash
      const passed=options.hasher.verify(password,proof)
      if(found===null||!passed)throw new Refusal(401,'AUTH_FAILED',{actions:[LOGIN]})
      account=found
    }
    const held=await issue(account,ctx)
    return {status:200,body:{session:view(held)},headers:{'set-cookie':[sessionCookie(held.session.token,options.ttlSeconds,secure)]}}
  }

  const read=async(ctx:Context):Promise<Reply>=>({status:200,body:{session:view(await live(ctx))}})
  const close=async(ctx:Context):Promise<Reply>=>{
    const held=await writer(ctx)
    await sessions.remove(held.session.token)
    log.write({event:'session.closed',actor:held.account.accountId,session:held.session.sessionId})
    return {status:200,body:{closed:true},headers:{'set-cookie':[sessionCookie('',0,secure)]}}
  }
  return {live,writer,open,read,close}
}
