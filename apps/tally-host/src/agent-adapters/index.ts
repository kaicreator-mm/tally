import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {readFileSync,realpathSync} from 'node:fs'
import {basename} from 'node:path'
import {probeCli} from '../integrations/index.ts'
import {driverOf,envelope} from '../executor/index.ts'
import type {Permit,createExecutor,ProcessReceipt} from '../executor/index.ts'
import type {Attempts} from '../attempts/index.ts'
import {checkInput} from '../../../../packages/tally-engineering-business/v220.ts'
import {digest,requireFact as check} from '../../../../packages/tally-engineering-business/v220.ts'

type Driver='codex'|'zcode'
type Approval={adapter:Driver,version:string,binary:string,help:string,stdin:boolean,argv:string[]}
const sha=(b:Uint8Array|string)=>createHash('sha256').update(b).digest('hex')
const hash=/^[a-f0-9]{64}$/
const word=/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/

// The host provisions a literal argv template after checking that installation's help.
// No default flags are assumed for unprobed installations.
export function measureCli(path:string,p:Approval):Approval{
  check(realpathSync.native(path)===path&&sha(readFileSync(path))===p.binary,'CLI_BINARY')
  const {version}=probeCli({[p.adapter]:path},p.adapter)
 const zcodeScript=p.adapter==='zcode'&&basename(path).toLowerCase()==='zcode.cjs'
 const help=spawnSync(zcodeScript?process.execPath:path,
   zcodeScript?[path,'--help']:p.adapter==='codex'?['exec','--help']:['--help'],
   {env:{LANG:'C'},shell:false,windowsHide:true,timeout:5000,maxBuffer:131072,stdio:['ignore','pipe','ignore']})
  check(help.status===0&&help.stdout.length>0&&sha(help.stdout)===p.help&&
    sha(readFileSync(path))===p.binary,'CLI_HELP')
  check(version,"CLI_VERSION")
  return {...p,version}
}
export function resolveExecutor(p:Permit,approved:Approval,seen:Approval,stdin:string){
  const {profile,proposal,workspace}=p
  const {digest:seal,...body}=profile
  check(p.qualified===true&&p.authorized===true&&p.platform===process.platform,'ISOLATED')
  check(checkInput(proposal,stdin)&&proposal.packet.required.length&&proposal.packet.criteria.length&&
    proposal.packet.criteria.every(c=>c.forbidden)&&proposal.packet.excluded&&
    Buffer.byteLength(stdin)<=profile.inputLimit,'INPUT')
  check(digest(approved)===digest(seen)&&['codex','zcode'].includes(seen.adapter)&&seen.stdin===true&&
    seen.adapter===driverOf(profile)&&seen.adapter===proposal.node.executor.adapterId&&
    hash.test(seen.binary)&&hash.test(seen.help)&&/^\d+\.\d+(?:\.\d+)?(?:-[\w-]+(?:\.[\w-]+)*)?(?:\+[\w-]+(?:\.[\w-]+)*)?$/.test(seen.version),'CLI')
  const modelSlots=seen.argv.filter(a=>a==='{model}').length
  check(digest(body)===seal&&word.test(profile.model)&&Number.isSafeInteger(profile.timeoutSec)&&profile.timeoutSec>0&&
    profile.timeoutSec<=86400&&seen.argv.length<=32&&(seen.adapter==='zcode'?modelSlots===0:modelSlots===1)&&
    seen.argv.every(a=>a==='{model}'||a==='-'||/^-{0,2}[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(a)),'PROFILE')
  const plan={binary:seen.binary,adapter:seen.adapter,version:seen.version,help:seen.help,profile:seal,
    argv:seen.argv.map(a=>a==='{model}'?profile.model:a),workspace,inputDigest:sha(stdin),
    operation:p.operationId,timeoutMs:profile.timeoutSec*1000,env:{},shell:false}
  return {...plan,pin:digest(plan),stdin}
}
export function toolResult(allowed:string[],visible:string[],r:{tool:string,refs:string[]}){
  check(['forge','ux','simulator'].includes(r.tool)&&allowed.includes(r.tool)&&Array.isArray(r.refs)&&
    r.refs.length<=64&&r.refs.every(v=>typeof v==='string'&&visible.includes(v)),'TOOL_SCOPE')
  return {tool:r.tool,refs:[...r.refs]}
}
type Command=ReturnType<typeof resolveExecutor>
type Ports={now?:()=>number,read:(id:string)=>Permit,probe:(id:string)=>Approval,bind:(command:Command)=>void,
  executor:Pick<ReturnType<typeof createExecutor>,'spawnScoped'|'reconcile'|'cancel'>,
  inspect:(scope:ProcessReceipt['scope'])=>{complete:boolean,baseline:string,tree:string,paths:string[]},
  archive:Pick<Attempts,'appendResource'|'recordAttempt'|'listAttempts'>,registerAttempts?:boolean}
export type AgentObservation={id:string,inputDigest:string,driver:string,version:string,logRef:string|null,
  state:string,elapsed:number,code:number|null,tree:string|null,first:'NOT_OBSERVABLE',changes:number}
export async function runCli(id:string,wire:string,approved:Approval,io:Ports,reconcile:boolean|'cancel'=false):Promise<AgentObservation>{
  const permit=structuredClone(io.read(id))
  const cmd=resolveExecutor(permit,approved,io.probe(id),wire)
  check(cmd.pin===permit.commandPin,'COMMAND_DRIFT')
  const current=()=>envelope(id,structuredClone(io.read(id)),io.now?.()??Date.now())
  const expected=envelope(id,permit,io.now?.()??Date.now())
  const recheck=()=>check(current().pin===expected.pin,'STALE_AUTHORITY')
  recheck()
  const startedAt=permit.claim.acquiredAt
  const contractExitCode=(code:number)=>Number.isInteger(code)&&code>=0&&code<=255?code:1
  const attempt=(endedAt?:string,exitCode:number|null=null,outputs:unknown[]=[],cancelled=false)=>({
   schemaVersion:1 as const,attemptId:id,requestId:permit.claim.requestId,attemptNo:permit.claim.attemptNo,
   claim:permit.claim.claimId,target:{kind:'TASK' as const,key:permit.proposal.node.key},executor:permit.proposal.node.executor,
   profileId:permit.profile.profileId??cmd.adapter,profileRevision:permit.profile.profileRevision,
   policyRevision:permit.profile.policyRevision??0,inputDigest:cmd.inputDigest,workspace:'ws_'+sha(permit.workspace).slice(0,32),
   startedAt,...(endedAt?{endedAt}:{}),exitCode,outputs,...(cancelled?{cancelled:true}:{})})
  // A real Host refuses orphan resources. Initial start registers before any external effect;
  // reconciliation reads first and only backfills after the executor confirms a real run.
  const managed=io.registerAttempts===true&&!!io.archive.recordAttempt
  let backfill=false,skipArchive=false
  const finished=(error:unknown)=>!!error&&typeof error==='object'&&'code' in error&&error.code==='ATTEMPT_FINISHED'
  const record=async(input:Parameters<Attempts['recordAttempt']>[1])=>{
   try{await io.archive.recordAttempt(permit.claim.subject,input)}catch(error){
    if(finished(error)){skipArchive=true;return}
    throw error
   }
  }
  if(managed){
   if(!reconcile)await io.archive.recordAttempt(permit.claim.subject,attempt())
   else if(io.archive.listAttempts){
    let cursor:string|undefined,found:undefined|{finished:boolean}
    for(let pages=0;pages<100&&!found;pages++){
     const page=await io.archive.listAttempts(permit.claim.subject,permit.proposal.node.key,{limit:200,...(cursor?{cursor}:{})})
     const hit=page.data.find(row=>row.attempt.attemptId===id)
     if(hit)found=hit
     else cursor=page.nextCursor
     if(!cursor)break
    }
    check(found||!cursor,'ATTEMPT_PAGE_LIMIT')
    skipArchive=found?.finished===true
    backfill=!found
   }else backfill=true
  }
  // Register by content only. E01 consumes this pin once, via the qualified broker.
  if(!reconcile)io.bind(structuredClone(cmd))
  recheck()
  const receipt=structuredClone(reconcile==='cancel'?io.executor.cancel(id):reconcile?io.executor.reconcile(id):io.executor.spawnScoped(id))
  recheck()
  check(receipt.pin===expected.pin&&receipt.claim===expected.claim&&receipt.generation===expected.generation&&
    digest(receipt.scope)===digest(expected.scope),'RECEIPT')
  check(receipt.id===id&&receipt.proposal===permit.proposal.digest&&receipt.profile===cmd.profile&&
    receipt.scope.commandPin===cmd.pin&&receipt.scope.workspace===cmd.workspace&&
    receipt.scope.operationId===cmd.operation,'RECEIPT')
  if(managed&&backfill&&!skipArchive)await record(attempt())
  const elapsed=(receipt.endedAt??io.now?.()??Date.now())-receipt.startedAt
  const exit=receipt.tree?.exit
  const result:AgentObservation={id,inputDigest:cmd.inputDigest,driver:cmd.adapter,version:cmd.version,
    state:receipt.state,elapsed,code:exit?.code??null,logRef:exit?.logRef??null,
    first:'NOT_OBSERVABLE',tree:null,changes:0}
  if(receipt.state==='CANCELLED'){
   if(managed&&!skipArchive)
    await record(attempt(new Date(receipt.endedAt??Date.now()).toISOString(),contractExitCode(exit?.code??1),[],true))
   return result
  }
  if(receipt.state==='CANCEL_REQUESTED')return result
  if(receipt.state!=='EXITED'||!exit){
   if(elapsed>=cmd.timeoutMs)result.state='TIMEOUT_PENDING'
   return result
  }
  recheck()
  const diff=io.inspect(structuredClone(receipt.scope))
  recheck()
  const legal=diff.complete===true&&diff.baseline===permit.proposal.packet.baseline&&/^[a-f0-9]{40}$/.test(diff.tree)&&
    diff.paths.every(p=>!p.includes('\\')&&!p.includes(':')&&p.split('/').every(k=>k&&k!=='.'&&k!=='..'&&k.toLowerCase()!=='.git')&&
      receipt.scope.writeSet.some(w=>p===w||p.startsWith(w+'/')))
  if(legal){result.tree=diff.tree;result.changes=diff.paths.length}
  result.state=!legal?'INVALID_TREE':elapsed<0||elapsed>=cmd.timeoutMs?'TIMEOUT':exit.code!==0?'FAILED':
    !diff.paths.length?'NO_CHANGE':'CHANGED'
  const bytes=Buffer.from(JSON.stringify(result))
  const logRef={schemaVersion:1 as const,attemptId:id,kind:'log' as const,stream:'executor',seq:1,
   ref:{kind:'text' as const,refId:'cli_'+digest({id,pin:cmd.pin}),digest:sha(bytes),label:'CLI',mediaType:'text/plain',origin:cmd.adapter}}
  if(!skipArchive)try{await io.archive.appendResource(permit.claim.subject,logRef,bytes)}catch(error){
   if(!finished(error))throw error
   skipArchive=true
  }
  if(managed&&!skipArchive)
   await record(attempt(new Date(receipt.endedAt??Date.now()).toISOString(),contractExitCode(exit.code),[logRef]))
  recheck()
  return result
}
