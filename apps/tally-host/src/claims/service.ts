// Claims and leases. A task may be claimed when the subject may write the project now, the task
// is the bound repository's and one of the project's versions', the branch head is the one the
// request was prepared against, every native dependency was read whole and from both ends and none
// is unfinished, and no other writer holds an overlapping resource. The claim is taken inside one
// transaction: permission, the command, the request, the writers on the branch and the revision are
// read again there, and the rows are the only record: another process sees the same lease.
import type {Id,Receipt,TaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import {parseTaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import {canonicalJson,sha256Hex} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {Access,Clock,Ids,Log,Projects,Repositories} from '../ports/index.ts'
import {Refusal,need,opaqueId,read} from '../ports/index.ts'
import type {Store} from '../storage/store.ts'
import type {Github,NativeIssue,Page} from '../adapters/github/index.ts'
import {closure,loop} from './edges.ts'
import type {Edge,EdgeView,Unclosed} from './edges.ts'
import {assess} from './readiness.ts'
import type {Facts,Holder,Readiness,Stopped} from './readiness.ts'
import {overlaps,resourcesOf,branchAliases,branchKey} from './resources.ts'
import {COMMAND,commandOf,rowOf,rowsOf,stored,writing} from './store.ts'

// The identity of the process that holds a lease, and how the host says whether it still runs.
export type Owner={hostId:Id,processId:number,incarnationNonce:Id}
export type Liveness={probe(owner:Owner):'alive'|'dead'|'unknown'|Promise<'alive'|'dead'|'unknown'>}
export type ClaimState='HELD'|'RELEASED'|'TAKEN'
export type Head={repoId:Id,ref:Id,commit:string}
export type AcquireRequest={commandId:Id,requestId:Id,attemptNo:number,expectedRevision:number,key:TaskKey,
  // The issue the task is bound to; null for a local task.
  native:{issue:number}|null,head:Head,writeSet:string[]}
export type ClaimRecord={schemaVersion:1,claimId:Id,requestId:Id,attemptNo:number,subject:Id,key:TaskKey,native:number|null,
  head:Head,resources:string[],paths:string[],owner:Owner,generation:number,revision:number,acquiredAt:string,expiresAt:string,
  state:ClaimState,takenBy:Id|null,releasedAt:string|null}
// What a claim answers. A task that writes nothing holds nothing: no claim, the moment it was
// answered as both its instants, and `readOnly`.
export type ClaimRef={schemaVersion:1,claimId:Id|null,subject:Id,requestId:Id,attemptNo:number,target:TaskKey,native:number|null,
  head:Head,resources:string[],owner:Owner|null,generation:number,revision:number,acquiredAt:string,expiresAt:string,
  state:ClaimState|'NONE',takenBy:Id|null,releasedAt:string|null,heldByCaller:boolean,readOnly:boolean}
export type NativeEdges={schemaVersion:1,repo:string,issue:NativeIssue|null,blockedBy:Page<NativeIssue>|null,blocking:Page<NativeIssue>|null,
  edges:Edge[],unclosed:Unclosed[],unreadable:number[],completeness:{status:'complete'}|{status:'partial',gaps:Id[]},observedAt:string,
  requests:number}
export type ClaimDeps={store:Store,clock:Clock,ids:Ids,log:Log,projects:Projects,repositories:Repositories,github:Github,
  owner:Owner,liveness:Liveness}
export type ClaimOptions={leaseMs?:number,maxIssues?:number}
export type ClaimService={
  readNativeEdges(subject:Id,target:{projectId:Id,issue:number}):Promise<NativeEdges>
  assessReadiness(subject:Id,request:AcquireRequest):Promise<Readiness>
  acquireLease(subject:Id,request:AcquireRequest):Promise<ClaimRef>
  holders(subject:Id,request:AcquireRequest):Promise<Holder[]>
  readClaim(subject:Id,claimId:Id):Promise<ClaimRef>
  renew(subject:Id,claimId:Id):Promise<ClaimRef>
  release(subject:Id,claimId:Id):Promise<ClaimRef>
}

const LEASE_MS=15*60*1000,MAX_ISSUES=100,MAX_WRITE_SET=256,MAX_LEASES=1000
const CLAIM='claim' as Id,START='start' as Id,RETRY='retry' as Id,REQUEST_ACCESS='requestAccess' as Id
const TASK='TASK' as Id
const OBJECT_ID=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const invalid=(path:string):Refusal=>new Refusal(422,'INVALID_INPUT',{path})
const notFound=():Refusal=>new Refusal(404,'NOT_FOUND')
const forbidden=():Refusal=>new Refusal(403,'FORBIDDEN')
const noWrite=():Refusal=>new Refusal(403,'ACCESS_REVOKED',{actions:[REQUEST_ACCESS]})
const sameOwner=(left:Owner,right:Owner):boolean=>left.hostId===right.hostId&&left.processId===right.processId
  &&left.incarnationNonce===right.incarnationNonce
function idOf(x:unknown,path:string):Id{
  const result=read(()=>opaqueId(x,path))
  if(!result.ok)throw invalid(path)
  return result.value
}

// A request as the contract would judge it: every identifier opaque, the attempt and the revision
// whole numbers, the head a full object id, the write set a short list of strings.
function parsed(input:AcquireRequest):AcquireRequest{
  const result=read(():AcquireRequest=>{
    need(input!==null&&typeof input==='object','$')
    const commandId=opaqueId(input.commandId,'commandId'),requestId=opaqueId(input.requestId,'requestId')
    need(Number.isSafeInteger(input.attemptNo)&&input.attemptNo>=1,'attemptNo')
    need(Number.isSafeInteger(input.expectedRevision)&&input.expectedRevision>=0,'expectedRevision')
    const key=parseTaskKey(input.key)
    need(key.ok,'key')
    const {native}=input
    need(native===null||(native!==null&&typeof native==='object'&&Number.isSafeInteger(native.issue)&&native.issue>=1),'native')
    const {head}=input
    need(head!==null&&typeof head==='object','head')
    const repoId=opaqueId(head.repoId,'head.repoId'),ref=opaqueId(head.ref,'head.ref')
    need(typeof head.commit==='string'&&OBJECT_ID.test(head.commit),'head.commit')
    need(Array.isArray(input.writeSet)&&input.writeSet.length<=MAX_WRITE_SET
      &&input.writeSet.every((path:unknown)=>typeof path==='string'),'writeSet')
    return {commandId,requestId,attemptNo:input.attemptNo,expectedRevision:input.expectedRevision,key:key.value,
      native:native===null?null:{issue:native.issue},head:{repoId,ref,commit:head.commit},writeSet:[...input.writeSet]}
  })
  if(!result.ok)throw invalid(result.error.path)
  return result.value
}
// The digest binds the request's identity and everything it asks for.
const digestOf=(request:AcquireRequest):Promise<string>=>sha256Hex(canonicalJson({action:CLAIM,key:request.key,
  native:request.native,head:request.head,writeSet:request.writeSet,requestId:request.requestId,attemptNo:request.attemptNo,
  expectedRevision:request.expectedRevision}))
const scopeOf=(key:TaskKey)=>({kind:'OBJECT' as const,projectId:key.projectId,versionId:key.versionId,objectKind:TASK,id:key.taskId})
const gapOf=(edge:Unclosed):Id=>`LOOP_${edge.from}_${edge.to}` as Id

export function createClaims(deps:ClaimDeps,options:ClaimOptions={}):ClaimService{
  const {store,clock,ids,log,projects,repositories,github}=deps
  const leaseMs=options.leaseMs??LEASE_MS,maxIssues=options.maxIssues??MAX_ISSUES
  const now=():string=>clock.now()
  const expired=(expiresAt:string):boolean=>Date.parse(now())>=Date.parse(expiresAt)
  const branchOf=(head:Head):string=>`${head.repoId}\n${branchKey(head.ref)}\n`
  const keysOf=(request:AcquireRequest):string[]=>{
    const keys=resourcesOf({repoId:request.head.repoId,ref:request.head.ref},request.writeSet)
    if(!keys.ok)throw invalid(keys.error.path)
    return keys.value
  }
  // The path of every resource key, as the key holds it: normalized and without case.
  const pathsOf=(keys:string[]):string[]=>keys.map(key=>key.slice(key.lastIndexOf('\n')+1))

  // ---- what is read now -------------------------------------------------------------------
  type Ground={access:Access,boundRepo:Id|null,knownVersion:boolean}
  // The access the subject holds, the repository the project is bound to and whether the version
  // is the project's, all as they are now. Null when the subject may not see the project.
  async function ground(subject:Id,key:TaskKey):Promise<Ground|null>{
    const access=await projects.access(key.projectId,subject)
    if(access===null)return null
    const project=await projects.find(key.projectId)
    const versions=await projects.versions(key.projectId)
    return {access,boundRepo:project===null||project.binding===null?null:project.binding.repoId,
      knownVersion:versions.some(version=>version.versionId===key.versionId)}
  }
  const recordOf=(claimId:Id):ClaimRecord|null=>{
    const row=rowOf(store,'SELECT record FROM claims WHERE claim_id = ?',[claimId])
    return row===undefined?null:stored<ClaimRecord>(row)
  }
  const earlierOf=(request:AcquireRequest):ClaimRecord|null=>{
    const row=rowOf(store,'SELECT record FROM claims WHERE request_id = ? AND attempt_no = ?',[request.requestId,request.attemptNo])
    return row===undefined?null:stored<ClaimRecord>(row)
  }
  // The ref of a record: the same facts, and whether it is this caller's lease.
  const refOf=(record:ClaimRecord):ClaimRef=>({schemaVersion:1,claimId:record.claimId,subject:record.subject,requestId:record.requestId,
    attemptNo:record.attemptNo,target:record.key,native:record.native,head:record.head,resources:record.resources,owner:record.owner,
    generation:record.generation,revision:record.revision,acquiredAt:record.acquiredAt,expiresAt:record.expiresAt,state:record.state,
    takenBy:record.takenBy,releasedAt:record.releasedAt,
    heldByCaller:record.state==='HELD'&&sameOwner(record.owner,deps.owner),readOnly:false})
  const readOnlyRef=(subject:Id,request:AcquireRequest):ClaimRef=>({schemaVersion:1,claimId:null,subject,requestId:request.requestId,
    attemptNo:request.attemptNo,target:request.key,native:request.native?.issue??null,head:request.head,resources:[],owner:null,
    generation:0,revision:0,acquiredAt:now(),expiresAt:now(),state:'NONE',takenBy:null,releasedAt:null,heldByCaller:false,readOnly:true})
  // What a command answered: the claim it made, or nothing for a task that writes nothing.
  const answered=(subject:Id,request:AcquireRequest,receipt:Receipt):ClaimRef=>{
    const found=receipt.evidenceRefs[0]===undefined?null:recordOf(receipt.evidenceRefs[0])
    return found===null?readOnlyRef(subject,request):refOf(found)
  }
  // The claim a command's receipt names, if any.
  const claimOf=(receipt:Receipt):Id|null=>receipt.evidenceRefs[0]??null

  // The leases that overlap a write set on one branch, each judged now: held, or run out and its
  // holder alive, dead or not to be checked. And the revision the claim must state.
  async function heldNow(branch:string,keys:string[]):Promise<{holders:Holder[],revision:number}>{
    if(keys.length===0)return {holders:[],revision:0}
    const paths=pathsOf(keys),holders:Holder[]=[],seen=new Set<unknown>()
    const total=rowOf(store,`SELECT total(generation) AS total FROM claim_leases WHERE resource_key IN (${keys.map(()=>'?').join(',')})`,keys)
    for(const row of rowsOf(store,'SELECT resource_key, claim_id FROM claim_leases WHERE branch IN (?,?,?) AND claim_id IS NOT NULL',branchAliases(branch))){
      const path=String(row.resource_key).split('\n').at(-1)!
      if(!paths.some(mine=>overlaps(mine,path))||seen.has(row.claim_id))continue
      const claim=rowOf(store,'SELECT record FROM claims WHERE claim_id = ?',[row.claim_id as Id])
      if(claim===undefined)continue
      const record=stored<ClaimRecord>(claim)
      if(record.state!=='HELD')continue
      seen.add(row.claim_id)
      const state=expired(record.expiresAt)?'EXPIRED':'HELD'
      holders.push({claimId:record.claimId,subject:record.subject,taskId:record.key.taskId,state,
        ownerState:state==='HELD'?'alive':await deps.liveness.probe(record.owner),expiresAt:record.expiresAt,generation:record.generation})
    }
    return {holders,revision:Number(total?.total??0)}
  }

  // ---- the native dependencies -------------------------------------------------------------
  type Reading={views:Map<number,EdgeView>,issues:Map<number,NativeIssue>,gaps:Id[],missing:number[],elsewhere:number[],requests:number}
  // Every issue the start depends on, through the issues they depend on, each read with both of its
  // lists to the last page: what it is blocked by, and what it blocks, which is the other end of
  // every edge on the chain. What the start blocks is read once and not followed: it waits on the
  // start, the start does not wait on it. An issue that is another repository's is named as such; a
  // list that could not be read whole is a gap; so is an issue that is not there, and a chain
  // longer than the limit.
  async function readGraph(repo:string,start:number):Promise<Reading>{
    const reading:Reading={views:new Map(),issues:new Map(),gaps:[],missing:[],elsewhere:[],requests:0}
    const queue=[start],seen=new Set<number>([start])
    for(let at=0;at<queue.length;at++){
      if(reading.views.size>=maxIssues){reading.gaps.push('LIMIT' as Id);break}
      const number=queue[at] as number
      const issue=await github.issue(repo,number)
      reading.requests+=1
      // An issue is this repository's only if the port says so twice: by answering, and by the
      // repository it names.
      if(!issue.ok||issue.value.repo.toLowerCase()!==repo.toLowerCase()){
        if(issue.ok||issue.reason==='ISSUE_ELSEWHERE')reading.elsewhere.push(number)
        else if(issue.reason==='NOT_FOUND')reading.missing.push(number)
        else reading.gaps.push((issue.reason+'_'+number) as Id)
        reading.views.set(number,{subject:number,blockedBy:null,blocking:null})
        continue
      }
      reading.issues.set(number,issue.value)
      const [blockedBy,blocking]=await Promise.all([github.blockedBy(repo,number),github.blocking(repo,number)])
      reading.requests+=2
      if(!blockedBy.ok)reading.gaps.push(('BLOCKED_BY_'+number) as Id)
      if(!blocking.ok)reading.gaps.push(('BLOCKING_'+number) as Id)
      reading.views.set(number,{subject:number,blockedBy:blockedBy.ok?blockedBy.value:null,blocking:blocking.ok?blocking.value:null})
      for(const item of blockedBy.ok?blockedBy.value.items:[])
        if(!seen.has(item.number)){seen.add(item.number);queue.push(item.number)}
    }
    return reading
  }
  // Everything that keeps the graph from being read whole: failed pages and issues, an edge one
  // end names and the other does not.
  const gapsOf=(reading:Reading):Id[]=>[...reading.gaps,...loop([...reading.views.values()]).unclosed.map(gapOf),
    ...reading.missing.map(number=>('NOT_FOUND_'+number) as Id)]
  // Complete only when every page was read and every edge was read from both of its ends. The open
  // ones are every task up the chain that is not closed, whatever the reason it closed for.
  const dependenciesOf=(reading:Reading,start:number):Facts['dependencies']=>{
    const whole=closure(start,[...reading.views.values()]),gaps=gapsOf(reading)
    return {complete:gaps.length===0,open:whole.open,cycle:whole.cycle,gaps}
  }

  // ---- readiness -----------------------------------------------------------------------------
  type Judged={readiness:Readiness,request:AcquireRequest,keys:string[],holders:Holder[]}
  // Everything the rules need, read now and in the order the rules ask for it: a rule that refuses
  // keeps the rules after it from reading anything.
  async function judge(subject:Id,input:AcquireRequest):Promise<Judged>{
    const request=parsed(input),{key,head}=request
    const keys=keysOf(request),paths=pathsOf(keys)
    const facts:Facts={access:null,boundRepo:null,knownVersion:false,target:{repoId:head.repoId,issue:request.native?.issue??null},
      head:{expected:head.commit,actual:null,unreadable:true},dependencies:{complete:true,open:[],cycle:null,gaps:[]},writeSet:paths,
      holders:[],revision:0,statedRevision:request.expectedRevision,now:now()}
    const judged=():Judged=>({readiness:assess(facts),request,keys,holders:facts.holders})
    const groundNow=await ground(subject,key)
    if(groundNow===null)return judged()
    Object.assign(facts,{access:groundNow.access,boundRepo:groundNow.boundRepo,knownVersion:groundNow.knownVersion})
    // Nothing is asked of GitHub before the target is the project's, and only for a writer.
    if(groundNow.access!=='write'||groundNow.boundRepo!==head.repoId||!groundNow.knownVersion)return judged()
    const repository=await repositories.find(head.repoId)
    // A project bound to a repository the host does not know has no target.
    if(repository===null){facts.boundRepo=null;return judged()}
    const reading=await github.head(repository.name,head.ref)
    facts.head=reading.ok?{expected:head.commit,actual:reading.value,unreadable:false}:{expected:head.commit,actual:null,unreadable:true}
    if(!reading.ok||reading.value!==head.commit)return judged()
    if(request.native!==null){
      const graph=await readGraph(repository.name,request.native.issue)
      facts.nativeElsewhere=[...graph.elsewhere,...graph.missing].includes(request.native.issue)
      facts.dependencies=dependenciesOf(graph,request.native.issue)
    }
    const {dependencies}=facts
    if(facts.nativeElsewhere===true||!dependencies.complete||dependencies.cycle!==null||dependencies.open.length>0)return judged()
    if(paths.length===0)return judged()
    const held=await heldNow(branchOf(head),keys)
    facts.holders=held.holders
    facts.revision=held.revision
    return judged()
  }
  function refused(verdict:Stopped,holders:Holder[]):Refusal{
    return Object.assign(new Refusal(verdict.status,verdict.code,{retryable:verdict.retryable,
      actions:verdict.action===null?[]:[verdict.action]}),{blockers:verdict.blockers??[],gaps:verdict.gaps??[],holders})
  }

  async function acquireLease(subject:Id,input:AcquireRequest):Promise<ClaimRef>{
    // The request is whole before anything is read: a path that is not a path names its place.
    const request=parsed(input),{key,head}=request,keys=keysOf(request),paths=pathsOf(keys),branch=branchOf(head)
    // The access the subject holds is read first: a stranger learns nothing, not even a request.
    const groundNow=await ground(subject,key)
    if(groundNow===null)throw notFound()
    if(groundNow.access!=='write')throw noWrite()
    const digest=await digestOf(request)
    // A command delivered again is what it answered, and the same command id with another request
    // is a conflict; a request delivered again is the claim it made, whoever asks now.
    const command=commandOf(rowOf(store,COMMAND,[subject,request.commandId]))
    if(command!==null){
      if(command.digest!==digest)throw new Refusal(409,'COMMAND_CONFLICT')
      return answered(subject,request,command.receipt)
    }
    const earlier=earlierOf(request)
    if(earlier!==null){
      if(earlier.subject!==subject)throw forbidden()
      return refOf(earlier)
    }
    const judged=await judge(subject,request)
    if(!judged.readiness.ready){
      // The same request may have landed while this one was judged: then this is that claim.
      const landed=earlierOf(request)
      if(landed!==null){
        if(landed.subject!==subject)throw forbidden()
        return refOf(landed)
      }
      throw refused(judged.readiness.verdict as Stopped,judged.holders)
    }
    // The leases judged run out with their holder gone, and no others, may be taken over below.
    const gone=new Set<Id>(judged.holders.filter(holder=>holder.state==='EXPIRED'&&holder.ownerState==='dead').map(holder=>holder.claimId))
    // The claim is the operation: its receipt is read back under the claim's id.
    const claimId=ids.next(),operationId=claimId,acquiredAt=now()
    const expiresAt=new Date(Date.parse(acquiredAt)+leaseMs).toISOString()
    type Granted={kind:'granted',record:ClaimRecord,taken:ClaimRecord[]}|{kind:'read-only'}|{kind:'command',claimId:Id|null}
      |{kind:'earlier',record:ClaimRecord}
    const replayOf=(receipt:Receipt):Granted=>({kind:'command',claimId:claimOf(receipt)})
    // Everything below is read through the transaction, and again: permission, the command, the
    // request, the writers on the branch, and the revision the resources are at.
    const outcome=writing<Granted>(store,see=>{
      const grant=see('SELECT access FROM grants WHERE project_id = ? AND account_id = ?',[key.projectId,subject])
      if(grant===undefined||grant.access===null)throw notFound()
      if(grant.access!=='write')throw noWrite()
      const again=commandOf(see(COMMAND,[subject,request.commandId]))
      if(again!==null){
        if(again.digest!==digest)throw new Refusal(409,'COMMAND_CONFLICT')
        return {value:replayOf(again.receipt),apply:()=>{}}
      }
      const prior=see('SELECT record FROM claims WHERE request_id = ? AND attempt_no = ?',[request.requestId,request.attemptNo])
      if(prior!==undefined){
        const record=stored<ClaimRecord>(prior)
        if(record.subject!==subject)throw forbidden()
        return {value:{kind:'earlier',record},apply:()=>{}}
      }
      // A task that writes nothing claims nothing: its command is answered, with nothing as its
      // evidence, and no lease is written.
      if(paths.length===0){
        const receipt:Receipt={schemaVersion:1,operationId:ids.next(),action:CLAIM,scope:scopeOf(key),state:'SUCCEEDED',revision:0,
          evidenceRefs:[],nextAllowedActions:[START]}
        return {value:{kind:'read-only' as const},apply:tx=>tx.run('INSERT INTO commands(actor_id, command_id, digest, receipt) VALUES (?,?,?,?)',
          [subject,request.commandId,digest,JSON.stringify(receipt)])}
      }
      const taken:ClaimRecord[]=[]
      let after=''
      for(let lease=0;;lease++){
        if(lease>=MAX_LEASES)throw new Refusal(503,'LEASES_UNREADABLE',{retryable:true})
        const row=see('SELECT resource_key, claim_id FROM claim_leases WHERE branch IN (?,?,?) AND resource_key > ? AND claim_id IS NOT NULL'
          +' ORDER BY resource_key LIMIT 1',[...branchAliases(branch),after])
        if(row===undefined)break
        after=String(row.resource_key)
        if(!paths.some(mine=>overlaps(mine,after.split('\n').at(-1)!)))continue
        const held=see('SELECT record FROM claims WHERE claim_id = ?',[row.claim_id as Id])
        if(held===undefined)continue
        const record=stored<ClaimRecord>(held)
        // A lease that has not run out is held, whoever asks. One that has is taken over only if
        // its holder was judged gone; one that ran out since is read again by the caller.
        if(record.state!=='HELD')continue
        // The same request, landed first by another process: this is that claim, not a refusal.
        if(record.requestId===request.requestId&&record.attemptNo===request.attemptNo){
          if(record.subject!==subject)throw forbidden()
          return {value:{kind:'earlier',record},apply:()=>{}}
        }
        if(!expired(record.expiresAt))throw new Refusal(409,'LEASE_HELD',{actions:[RETRY]})
        if(!gone.has(record.claimId))throw new Refusal(409,'REVISION_CONFLICT',{retryable:true})
        taken.push(record)
      }
      const total=see(`SELECT total(generation) AS total FROM claim_leases WHERE resource_key IN (${keys.map(()=>'?').join(',')})`,keys)
      if(Number(total?.total??0)!==request.expectedRevision)throw new Refusal(409,'REVISION_CONFLICT')
      const leases=keys.map(resource=>({resource,generation:Number(see('SELECT generation FROM claim_leases WHERE resource_key = ?',[resource])?.generation??0)+1}))
      const generation=leases.reduce((sum,lease)=>sum+lease.generation,0)
      const record:ClaimRecord={schemaVersion:1,claimId,requestId:request.requestId,attemptNo:request.attemptNo,subject,key,
        native:request.native?.issue??null,head,resources:keys,paths,owner:deps.owner,generation,revision:generation,acquiredAt,expiresAt,
        state:'HELD',takenBy:null,releasedAt:null}
      const receipt:Receipt={schemaVersion:1,operationId,action:CLAIM,scope:scopeOf(key),state:'SUCCEEDED',revision:generation,
        evidenceRefs:[claimId],nextAllowedActions:[START]}
      return {value:{kind:'granted',record,taken},apply:tx=>{
        for(const old of taken)
          tx.run('UPDATE claims SET state = ?, record = ? WHERE claim_id = ?',
            ['TAKEN',JSON.stringify({...old,state:'TAKEN',takenBy:claimId} satisfies ClaimRecord),old.claimId])
        for(const lease of leases)
          tx.run('INSERT INTO claim_leases(resource_key, branch, claim_id, generation) VALUES (?,?,?,?)'
            +' ON CONFLICT(resource_key) DO UPDATE SET claim_id = excluded.claim_id, generation = excluded.generation',
            [lease.resource,branch,claimId,lease.generation])
        tx.run('INSERT INTO claims(claim_id, request_id, attempt_no, subject, state, expires_at, record) VALUES (?,?,?,?,?,?,?)',
          [claimId,request.requestId,request.attemptNo,subject,'HELD',expiresAt,JSON.stringify(record)])
        tx.run('INSERT INTO commands(actor_id, command_id, digest, receipt) VALUES (?,?,?,?)',[subject,request.commandId,digest,JSON.stringify(receipt)])
      }}
    })
    if(outcome.kind==='command'){
      const found=outcome.claimId===null?null:recordOf(outcome.claimId)
      return found===null?readOnlyRef(subject,request):refOf(found)
    }
    if(outcome.kind==='earlier')return refOf(outcome.record)
    if(outcome.kind==='read-only'){
      log.write({event:'claim.read_only',actor:subject,taskId:key.taskId})
      return readOnlyRef(subject,request)
    }
    const {record,taken}=outcome
    log.write({event:'claim.acquired',actor:subject,claimId,taskId:key.taskId,resources:keys.length,generation:record.generation,
      revision:record.revision,takenOver:taken.length})
    return refOf(record)
  }

  // The claim of one subject: not found, or not theirs to see.
  function owned(subject:Id,record:ClaimRecord|null):void{
    if(record===null)throw notFound()
    if(record.subject!==subject)throw forbidden()
  }
  // A renewal or a release comes from the process that holds the lease: another process of the
  // same subject may read the claim and may not change it.
  function heldByCaller(subject:Id,record:ClaimRecord|null):void{
    owned(subject,record)
    if(record!==null&&!sameOwner(record.owner,deps.owner))throw forbidden()
  }
  async function change(subject:Id,claimId:Id,renew:boolean):Promise<ClaimRef>{
    const id=idOf(claimId,'claimId')
    const found=recordOf(id)
    if(found!==null){
      const groundNow=await ground(subject,found.key)
      if(groundNow===null)throw notFound()
      if(groundNow.access!=='write')throw noWrite()
      heldByCaller(subject,found)
    }
    const record=writing(store,see=>{
      const row=see('SELECT record FROM claims WHERE claim_id = ?',[id])
      const current=row===undefined?null:stored<ClaimRecord>(row)
      heldByCaller(subject,current)
      if(current===null||current.state!=='HELD')throw new Refusal(409,'CLAIM_NOT_HELD')
      if(renew&&expired(current.expiresAt))throw new Refusal(409,'LEASE_EXPIRED')
      const next:ClaimRecord=renew?{...current,expiresAt:new Date(Date.parse(now())+leaseMs).toISOString()}
        :{...current,state:'RELEASED',releasedAt:now()}
      return {value:next,apply:tx=>{
        tx.run('UPDATE claims SET state = ?, expires_at = ?, record = ? WHERE claim_id = ?',[next.state,next.expiresAt,JSON.stringify(next),id])
        if(!renew)tx.run('UPDATE claim_leases SET claim_id = NULL WHERE claim_id = ?',[id])
      }}
    })
    log.write({event:renew?'claim.renewed':'claim.released',actor:subject,claimId:id})
    return refOf(record)
  }

  return {
    // Every issue the start depends on, read from both ends to the last page; what could not be
    // read is named, and nothing is completed from a name or a number.
    async readNativeEdges(subject,target){
      const projectId=idOf(target.projectId,'projectId')
      if(!Number.isSafeInteger(target.issue)||target.issue<1)throw invalid('issue')
      const project=await projects.find(projectId)
      const access=await projects.access(projectId,subject)
      if(project===null||access===null)throw notFound()
      if(project.binding===null)throw invalid('projectId')
      const repository=await repositories.find(project.binding.repoId)
      if(repository===null)throw invalid('projectId')
      const number=target.issue as number
      const reading=await readGraph(repository.name,number)
      const views=[...reading.views.values()],openLoop=loop(views),gaps=gapsOf(reading)
      const found=reading.views.get(number)
      return {schemaVersion:1,repo:repository.name,issue:reading.issues.get(number)??null,blockedBy:found?.blockedBy??null,
        blocking:found?.blocking??null,edges:openLoop.edges,unclosed:openLoop.unclosed,unreadable:openLoop.unreadable,
        completeness:gaps.length===0?{status:'complete'}:{status:'partial',gaps},observedAt:now(),requests:reading.requests}
    },
    assessReadiness:async(subject,request)=>(await judge(subject,request)).readiness,
    acquireLease,
    // Who holds a lease that overlaps the write set now, each once.
    async holders(subject,input){
      const request=parsed(input)
      const groundNow=await ground(subject,request.key)
      if(groundNow===null)throw notFound()
      if(groundNow.access!=='write')throw noWrite()
      return (await heldNow(branchOf(request.head),keysOf(request))).holders
    },
    async readClaim(subject,claimId){
      const record=recordOf(idOf(claimId,'claimId'))
      if(record===null)throw notFound()
      owned(subject,record)
      return refOf(record)
    },
    renew:async(subject,claimId)=>change(subject,claimId,true),
    release:async(subject,claimId)=>change(subject,claimId,false),
  }
}
