// Policy around a single, pre-bound SDK root. No fallback executor and no host retry loop.
export type Command<I>={key:string,slot:string,subject:string,input:I}
export type Authority={
  expectedKey:string,slot:string,subject:string,runId:string|null,operationId:string|null,
  owner:boolean,authorized:boolean,qualified:boolean,continuous:boolean,remaining:number,
  // Last trusted revision outside this store, scoped to runId. Never infer it from a restored file.
  minimumRevision:number,delivered:{revision:number,runId:string}|null
}
type Run={id:string,revision:number,phase:string,delivery?:string}
type Observation={kind:string,operationId:string,receiptRef?:string}
type Result<O>={run:Run,resultRevision?:number,outcome?:{status:string,value?:O}}
export type BoundRoot<I,O>={
  start(key:string,input:I):Promise<Run>,inspect(id:string):Run,
  observeOperation(id:string):Promise<Observation>,resume(id:string,expectedRevision:number):Promise<Run>,
  readResult(id:string):Result<O>,acknowledgeResult(id:string,revision:number):Run
}
function requireNow(ok:unknown,message:string):asserts ok{if(!ok)throw Error(message)}
export function createOperations<I,O>(root:BoundRoot<I,O>,readAuthority:()=>Authority){
  function gate(runId?:string){
    const a=readAuthority()
    requireNow(a.owner===true&&a.continuous===true&&a.qualified===true&&a.authorized===true&&
      a.expectedKey&&a.subject&&a.slot&&Number.isFinite(a.remaining)&&a.remaining>0,'ISOLATED')
    requireNow(Number.isSafeInteger(a.minimumRevision)&&a.minimumRevision>=0,'CONTINUITY_UNPROVEN')
    if(a.runId!==null){
      const observed=root.inspect(a.runId)
      requireNow(observed.id===a.runId&&observed.revision>=a.minimumRevision,'ROLLBACK')
    }
    if(runId!==undefined)requireNow(runId&&a.runId===runId,'WRONG_RUN')
    // The authority provider may reuse a mutable lease object across async reads.
    return {...a}
  }
  async function start(command:Command<I>){
    const a=gate()
    requireNow(command.key===a.expectedKey&&a.slot===command.slot&&a.subject===command.subject,'SCOPE')
    // The SDK, which owns the accepted input, rejects changed parameters under the same key.
    return root.start(command.key,structuredClone(command.input))
  }
  async function observeOperation(id:string){
    const before=gate()
    requireNow(before.runId&&id&&id===before.operationId,'WRONG_OPERATION')
    const o=await root.observeOperation(id)
    const now=gate()
    requireNow(o.operationId===id&&now.operationId===id&&now.runId===before.runId&&now.subject===before.subject&&
      now.expectedKey===before.expectedKey&&now.slot===before.slot,'STALE')
    return o
  }
  function current(id:string,revision:number){
    const a=gate(id)
    const now=root.inspect(id)
    requireNow(now.id===id&&now.revision===revision,'STALE')
    return {a,now}
  }
  async function resume(id:string,expectedRevision:number){
    const {a,now}=current(id,expectedRevision)
    // A process killed after dispatch can leave the original SDK root RUNNING.
    // UNKNOWN is not a resumable SDK phase. Do not even spend an observation on it.
    if(now.phase==='RUNNING'||now.phase==='RECOVERING'){
      requireNow(a.operationId,'UNKNOWN_EFFECT')
      const o=await observeOperation(a.operationId)
      requireNow(o.kind==='committed'&&o.receiptRef,'UNKNOWN_EFFECT')
      const latest=current(id,expectedRevision)
      requireNow(latest.now.phase===now.phase&&latest.a.operationId===a.operationId&&
        latest.a.expectedKey===a.expectedKey&&latest.a.slot===a.slot&&latest.a.subject===a.subject,'STALE')
      // Only the SDK can validate the stopped owner, seal, registered slot and run binding.
      // No new start or dispatch is attempted if the SDK refuses this exact revision.
    }else requireNow(now.phase==='CREATED'&&a.operationId===null,'UNSAFE_RESUME')
    return root.resume(id,expectedRevision)
  }
  function retrieve(id:string){
    const before=gate(id)
    const result=root.readResult(id)
    requireNow(result.run.id===id&&result.run.phase==='SUCCEEDED'&&result.outcome?.status==='COMPLETE'&&
      typeof result.resultRevision==='number'&&Number.isSafeInteger(result.resultRevision),'NO_RESULT')
    const current=gate(id)
    requireNow(Number.isSafeInteger(result.run.revision)&&result.run.revision>=Math.max(before.minimumRevision,current.minimumRevision),'ROLLBACK')
    requireNow(current.subject===before.subject&&current.slot===before.slot&&
      current.expectedKey===before.expectedKey&&current.operationId===before.operationId,'STALE')
    return {result,delivered:current.delivered}
  }
  function readResult(id:string){return retrieve(id).result}
  function acknowledgeResult(id:string,revision:number){
    const {result:verified,delivered}=retrieve(id)
    requireNow(verified.resultRevision===revision,'STALE')
    requireNow(delivered&&delivered.runId===id&&delivered.revision===revision,'HANDOFF_REQUIRED')
    return root.acknowledgeResult(id,revision)
  }
  return {start,observeOperation,resume,readResult,acknowledgeResult}
}
