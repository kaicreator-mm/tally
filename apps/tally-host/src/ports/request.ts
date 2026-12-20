// What the transport hands to the host and what the host hands back. The host opens no socket:
// I01 maps HTTP onto these values, so every request rule (same-origin session, origin,
// anti-forgery, subject, target) is transport independent.
import type {Id} from '../../../../packages/tally-contracts/src/index.ts'

export const API_PATH='/api/v1'
export type Method='GET'|'POST'|'DELETE'
export type Request={
  method:Method
  // Path under /api/v1, without a query string.
  path:string
  // Origin header as sent; absent when the client sent none.
  origin?:string
  // Cookie header.
  cookie?:string
  // x-csrf-token header.
  csrf?:string
  // Parsed JSON body; absent when the request has none.
  body?:unknown
}
export type Reply={status:number,body:unknown,headers?:Record<string,string|string[]>}
export type Mounted={method:Method,path:string}

// What one handler knows about one request. The actor is set once a session is live.
export type Context={request:Request,traceId:Id,actor?:Id}

// A refusal is answered as it stands. A 404 reads the same for an object the subject may not see
// and for one that does not exist.
export class Refusal extends Error {
  readonly status:number
  readonly code:string
  readonly retryable:boolean
  readonly actions:Id[]
  readonly path:string|undefined
  constructor(status:number,code:string,options:{retryable?:boolean,actions?:Id[],path?:string}={}) {
    super(code)
    this.status=status
    this.code=code
    this.retryable=options.retryable??false
    this.actions=options.actions??[]
    this.path=options.path
  }
}
// The body of every failure: code, trace, retryability and the actions that repair it. Nothing else.
export type Failure={error:{code:string,traceId:Id,retryable:boolean,actions:Id[],path?:string}}
