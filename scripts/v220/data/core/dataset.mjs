import {addAbortListener} from 'node:events'
import {createHash} from 'node:crypto'
import {check,shape} from './graph.mjs'
import {validateFields,validateSchema,parseJson} from './fields.mjs'

// A stalled next() must not hold the staging transaction open. On abort,
// request iterator cleanup without waiting for an uncooperative producer.
async function* cancellable(chunks,signal){
  if(!signal){yield* chunks;return}
  const it=chunks[Symbol.asyncIterator]?.()??chunks[Symbol.iterator]()
  let done=false
  try{
    for(;;){
      check(!signal.aborted,'CANCELLED')
      const abort=Promise.withResolvers()
      const listener=addAbortListener(signal,()=>abort.resolve(null))
      let part
      try{part=await Promise.race([it.next(),abort.promise])}
      finally{listener[Symbol.dispose]()}
      check(!signal.aborted,'CANCELLED')
      if(part.done){done=true;return}
      yield part.value
    }
  }finally{
    if(!done&&it.return){
      const cleanup=Promise.resolve().then(()=>it.return())
      if(signal.aborted)cleanup.catch(()=>{})
      else await cleanup
    }
  }
}

// The Host supplies a private staging transaction. Only commit publishes.
// Hash the exact bytes consumed, including CRLF and any initial BOM.
export async function importJsonl(chunks,options,sink,signal){
  shape(options,['schema','source'],['batchSize','maxRows','maxLineBytes','maxBytes'])
  const {schema,source,batchSize=128,maxRows=1000000,maxLineBytes=1048576,maxBytes=1073741824}=structuredClone(options)
  check(schema?.type==='object'&&!schema.nullable,'SCHEMA')
  validateSchema(schema,{})
  check(['stage','commit','rollback'].every(k=>typeof sink?.[k]==='function'),'SINK')
  check([batchSize,maxRows,maxLineBytes,maxBytes].every(n=>Number.isSafeInteger(n)&&n>0)&&
    batchSize<=4096&&maxLineBytes<=4194304,'LIMIT')
  check(typeof source?.path==='string'&&source.path.trim()&&Number.isSafeInteger(source.bytes)&&source.bytes>=0&&
    typeof source.sha256==='string'&&/^[a-f0-9]{64}$/.test(source.sha256),'SOURCE')
  check(source.bytes<=maxBytes,'LIMIT')
  const hash=createHash('sha256')
  const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})
  const lineBuffer=Buffer.allocUnsafe(maxLineBytes)
  let rows=0,bytes=0,used=0,batch=[],pendingBytes=0
  const active=()=>check(!signal?.aborted,'CANCELLED')
  async function flush(){
    active()
    if(batch.length)await sink.stage(batch)
    batch=[]
    pendingBytes=0
    active()
  }
  async function consume(){
    active()
    const line=rows+1
    let value
    try{
      check(line<=maxRows,'LIMIT')
      let text
      try{text=decoder.decode(lineBuffer.subarray(0,used))}catch{check(false,'ENCODING')}
      if(line===1&&text.startsWith('\uFEFF'))text=text.slice(1)
      check(text.trim(),'EMPTY_LINE')
      value=validateFields(schema,parseJson(text))
    }catch(error){throw Object.assign(error,{line})}
    rows++
    batch.push({line,value})
    pendingBytes+=used
    used=0
    if(batch.length>=batchSize||pendingBytes>=4194304)await flush()
  }
  try{
    active()
    for await(const part of cancellable(chunks,signal)){
      active()
      check(part instanceof Uint8Array,'CHUNK')
      bytes+=part.byteLength
      check(bytes<=maxBytes,'LIMIT')
      check(bytes<=source.bytes,'INTEGRITY')
      // A producer may reuse its buffer while a stage operation is pending.
      const chunk=Buffer.from(part)
      hash.update(chunk)
      for(let start=0;start<chunk.length;){
        const end=chunk.indexOf(10,start)
        const segment=chunk.subarray(start,end<0?chunk.length:end)
        if(used+segment.length>maxLineBytes)throw Object.assign(Error('LIMIT'),{code:'LIMIT',line:rows+1})
        lineBuffer.set(segment,used)
        used+=segment.length
        if(end<0)break
        await consume()
        start=end+1
      }
    }
    active()
    if(used)await consume()
    const sha256=hash.digest('hex')
    check(bytes===source.bytes&&sha256===source.sha256,'INTEGRITY')
    check(rows>0,'EMPTY_DATASET')
    await flush()
    const receipt=Object.freeze({path:source.path,sha256,bytes,rows})
    active()
    await sink.commit(receipt)
    return receipt
  }catch(error){
    try{await sink.rollback()}catch(cleanup){
      throw Object.assign(new AggregateError([error,cleanup],'ROLLBACK_FAILED'),{code:'ROLLBACK_FAILED',cause:error})
    }
    throw error
  }
}
