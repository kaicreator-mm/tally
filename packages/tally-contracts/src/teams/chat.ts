import type {Id} from '../values.ts'
import {choose,revision} from '../values.ts'
import {HASH64,exact,handle,id,object,parse,refuse,refuseSecrets,refuseVerdicts,text} from './common.ts'

export type FormValue=string|number|boolean|null
export type FormPatch=Record<string,FormValue>
// A dynamic form patch sets named scalar fields; null clears one. Verdict fields and secrets are refused like anywhere else.
function formPatch(x:unknown,allowEmpty:boolean):FormPatch{
  const o=object(x,'formPatch'),entries=Object.entries(o)
  refuseVerdicts(o,'formPatch')
  refuse(allowEmpty||entries.length>0,'formPatch')
  refuse(entries.length<=32,'formPatch')
  const patch:FormPatch={}
  for(const [key,value] of entries){
    refuse(/^[A-Za-z][\w.-]{0,63}$/.test(key),'formPatch.'+key)
    refuse(value===null||typeof value==='boolean'||(typeof value==='number'&&Number.isFinite(value))
      ||(typeof value==='string'&&value.length<=4000),'formPatch.'+key)
    // Auth flows use dedicated controls. Chat stores only references or a clear operation.
    const field=key.split('.').at(-1)!.replace(/[-_]/g,'').toLowerCase()
    refuse(value===null||!['password','passwd','apikey','token','accesstoken','refreshtoken',
      'secret','clientsecret','privatekey','authorization'].includes(field),'formPatch.'+key)
    patch[key]=value as FormValue
  }
  refuseSecrets(o,'formPatch')
  return patch
}
export const parseFormPatch=(x:unknown)=>parse(()=>formPatch(x,false))

// An input event: unsent text or a form change. An empty round is not executed, so both kinds must carry something.
export type ChatEvent={kind:'text',text:Id}|{kind:'form',formPatch:FormPatch}
export type Message={schemaVersion:1,clientMessageId:Id,event:ChatEvent}
export const parseMessage=(x:unknown)=>parse(()=>{
  refuseVerdicts(x,'$')
  const o=exact(x,'schemaVersion clientMessageId event')
  refuse(o.schemaVersion===1,'schemaVersion')
  const e=object(o.event,'event'),kind=choose(e.kind,['text','form'],'event.kind')
  const event:ChatEvent=kind==='text'
    ?{kind:'text',text:refuseSecretText(exact(e,'kind text','event').text,8000,'event.text')}
    :{kind:'form',formPatch:formPatch(exact(e,'kind formPatch','event').formPatch,false)}
  return {schemaVersion:1,clientMessageId:handle(o.clientMessageId,'clientMessageId'),event}
})
const refuseSecretText=(x:unknown,max:number,path:string):Id=>{
  const value=text(x,max,path)
  refuseSecrets(value,path)
  return value
}

// Completion consumes (expectedCheckpoint, throughSeq] of the conversation. The stored checkpoint is H09's.
export type Complete={commandId:Id,expectedRevision:number,expectedCheckpoint:number,throughSeq:number,formPatch:FormPatch,targetRevision:number}
export const parseComplete=(x:unknown)=>parse(()=>{
  refuseVerdicts(x,'$')
  const o=exact(x,'commandId expectedRevision expectedCheckpoint throughSeq formPatch targetRevision')
  const expectedCheckpoint=revision(o.expectedCheckpoint,'expectedCheckpoint'),throughSeq=revision(o.throughSeq,'throughSeq')
  refuse(throughSeq>expectedCheckpoint,'throughSeq')
  return {commandId:id(o.commandId,'commandId'),expectedRevision:revision(o.expectedRevision,'expectedRevision'),
    expectedCheckpoint,throughSeq,formPatch:formPatch(o.formPatch,true),targetRevision:revision(o.targetRevision,'targetRevision')}
})

// The stateful half, kept apart from parsing: the window must start exactly at the previous boundary,
// be non-empty, and end no later than the last stored message. Overlap, a gap and overshoot are all refused.
export function checkWindow(fromExclusive:number,toInclusive:number,previous:number,last:number){
  return parse(()=>{
    for(const v of [fromExclusive,toInclusive,previous,last])revision(v,'sequence')
    refuse(previous===fromExclusive&&fromExclusive<toInclusive&&toInclusive<=last,'sequence')
    return {fromExclusive,toInclusive}
  })
}

export type Summary={round:number,fromExclusive:number,toInclusive:number,formDigest:string,text:Id,requestId:Id}
export const parseSummary=(x:unknown)=>parse(()=>{
  refuseVerdicts(x,'$')
  const o=exact(x,'round fromExclusive toInclusive formDigest text requestId')
  const fromExclusive=revision(o.fromExclusive,'fromExclusive'),toInclusive=revision(o.toInclusive,'toInclusive')
  refuse(fromExclusive<toInclusive,'toInclusive')
  refuse(typeof o.formDigest==='string'&&HASH64.test(o.formDigest),'formDigest')
  return {round:revision(o.round,'round'),fromExclusive,toInclusive,formDigest:o.formDigest as string,
    text:refuseSecretText(o.text,8000,'text'),requestId:handle(o.requestId,'requestId')}
})
