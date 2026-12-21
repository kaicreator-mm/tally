import {DurableRebindManifest,executeDurableOperation} from '@kaicreator/domain-harness'
import type {ClientWorkflowStoreElement,DurableReply,DurableWorkflowDefinition,OperationAdapter} from '@kaicreator/domain-harness'
import {createOperations} from './index.ts'
import type {Authority} from './index.ts'

function accepted<T>(reply:DurableReply<T>):T{
  if(reply.kind!=='accepted')throw Error(reply.code)
  return reply.value
}
type Stage='perform'|'recover'
type Definition<I,M extends object,O>=DurableWorkflowDefinition<I,M,I,O,Stage>

// Host supplies the exact approved definition pin, manifest, codecs and limits. One registered
// adapter per action. Recovery uses the same sealed input and slot and cannot send a fresh operation.
export function operationManifest<I,D,O>(adapter:OperationAdapter<I,D,O>){
  return DurableRebindManifest.declare(registry=>registry.operation(adapter))
}
// Definition generation is separate from binding. Never replace a stale approved pin at execution time.
export function operationPin<I,M extends object,D,O>(
  spec:Omit<Definition<I,M,O>,'initialize'|'continuations'|'operationRecovery'>,slot:string,adapter:OperationAdapter<I,D,O>
){
  const {definition}=define(spec,slot,adapter,()=>{throw Error('GENERATING_ONLY')})
  return {...spec.pin,codecManifestDigest:accepted(DurableRebindManifest.definitionDigest(definition))}
}
function define<I,M extends object,D,O>(
  spec:Omit<Definition<I,M,O>,'initialize'|'continuations'|'operationRecovery'>,
  slot:string,adapter:OperationAdapter<I,D,O>,authority:()=>Authority
){
  if(!slot||adapter.replay!=='never')throw Error('UNSAFE_ADAPTER')
  const check=()=>{
    const a=authority()
    if(a.slot!==slot)throw Error('WRONG_SLOT')
    return a
  }
  const handler:Definition<I,M,O>['continuations']['perform']=async(ctx,state)=>{
    const a=check()
    if(a.authorized!==true||a.owner!==true||a.continuous!==true||a.qualified!==true||a.runId!==ctx.run.id||
      !Number.isFinite(a.remaining)||a.remaining<=0||!Number.isSafeInteger(a.minimumRevision)||
      a.minimumRevision<0||ctx.run.revision<a.minimumRevision)
      return {kind:'unknown',next:'recover',state,reason:'ISOLATED'}
    const result=await executeDurableOperation(ctx.root,slot,state,adapter)
    if(result.status==='COMPLETE')return {kind:'complete',outcome:result}
    return {kind:'unknown',next:'recover',state,reason:'EFFECT_UNCONFIRMED'}
  }
  const definition:Definition<I,M,O>={...spec,
    initialize:input=>({next:'perform',state:input}),
    continuations:{perform:handler,recover:async(ctx,state)=>handler(ctx,state)},
    operationRecovery:{perform:{slot,resume:'recover'}}}
  return {definition,check}
}
export function bindOperation<I,M extends object,D,O>(
  store:ClientWorkflowStoreElement,
  spec:Omit<Definition<I,M,O>,'initialize'|'continuations'|'operationRecovery'>,
  slot:string,adapter:OperationAdapter<I,D,O>,authority:()=>Authority
){
  const {definition,check}=define(spec,slot,adapter,authority)
  const flow=accepted(store.bind(definition))
  return createOperations<I,O>({
    start:async(k,input)=>accepted(await flow.start(k,input)),
    inspect:id=>accepted(store.inspect(id)),
    observeOperation:async id=>accepted(await store.observeOperation(id)),
    resume:async(id,rev)=>accepted(await flow.resume(id,rev)),
    readResult:id=>accepted(flow.readResult(id)),
    acknowledgeResult:(id,r)=>accepted(flow.acknowledgeResult(id,r))
  },check)
}
