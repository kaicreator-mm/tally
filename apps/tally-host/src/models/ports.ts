// The ports H03 adds. A module of this task depends on these and on the ports H01 defined, and never
// on another module's storage: the store it writes is the one H02 opened.
import type {Id} from '../../../../packages/tally-contracts/src/index.ts'
import type {Context,Maybe,Method,Reply} from '../ports/index.ts'

// A local service binding as the contract fixes it: the loopback host, an approved port, the path /v1.
export type Binding={host:'127.0.0.1',port:number,path:'/v1'}
export type ApprovedBinding=Binding&{label:string}
// The CLI a profile runs on: a trusted executable the host approved, and the model it serves.
export type CliTarget={executable:Id,model:string}
export type ApprovedCliModel=CliTarget

// The fixed probes of a service check. reach, identity and model are asked of every check of a local
// endpoint and version of every check of a CLI profile; generation and tools are real requests to the
// model and go out only when the check asks for them.
export type ProbeKind='reach'|'identity'|'model'|'generation'|'tools'|'version'
// One probe against one target. The credential travels by reference: the gateway alone holds the value.
export type Probe={kind:ProbeKind,binding:Binding|null,cli:CliTarget|null,model:string,credentialRef:Id|null}
// What comes back from a probe: a status (the HTTP status, or the exit status of a CLI), a latency and
// a hint. Never a header, never a body.
export type ProbeResult={status:number|null,latencyMs:number|null,hint:string|null}
export interface Gateway{probe(probe:Probe):Promise<ProbeResult>}

// Whether the host holds the credential a reference names. This is all the model module is given.
export interface CredentialRefs{has(ref:Id):Maybe<boolean>}
// The gateway's view of the same store: it injects the credential into the request and hands the
// value to nobody else.
export interface CredentialSource extends CredentialRefs{header(ref:Id):Maybe<string|null>}

// One route as the composition root mounts it: a method, the path it is announced under, the pattern
// the request path must match, and the step to run with the first segment it captured.
export type Route={method:Method,path:string,pattern:RegExp,run:(ctx:Context,arg:string)=>Promise<Reply>}
