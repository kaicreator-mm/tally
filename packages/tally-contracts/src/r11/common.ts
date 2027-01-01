import {canonical,unique} from '../extensions.ts'
import type {ArtifactPin,Attempt} from '../extensions.ts'
import {exact,id,instant,object,parse,requireValue,revision,choose} from '../values.ts'
import {parseTaskKey} from '../index.ts'
import type {Result,TaskKey} from '../index.ts'

export type Digest=string
export type Purpose='FIT'|'DEV'|'RETENTION'
export type Role=Purpose|'SEALED_TEST'
export const PURPOSES=['FIT','DEV','RETENTION'] as const
export const ROLES=['FIT','DEV','RETENTION','SEALED_TEST'] as const

export function digest(x:unknown,path:string):Digest{
  requireValue(typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),path)
  return x
}
const K=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]
const rotate=(x:number,n:number)=>(x>>>n)|(x<<(32-n))
export function sha256(value:unknown):Digest{
  const input=new TextEncoder().encode(canonical(value)),size=Math.ceil((input.length+9)/64)*64
  const bytes=new Uint8Array(size);bytes.set(input);bytes[input.length]=0x80
  const view=new DataView(bytes.buffer),bits=input.length*8
  view.setUint32(size-8,Math.floor(bits/0x100000000));view.setUint32(size-4,bits>>>0)
  const h=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]
  for(let offset=0;offset<size;offset+=64){
    const w=new Uint32Array(64)
    for(let i=0;i<16;i++)w[i]=view.getUint32(offset+i*4)
    for(let i=16;i<64;i++){
      const a=w[i-15]!,b=w[i-2]!
      w[i]=(w[i-16]!+(rotate(a,7)^rotate(a,18)^(a>>>3))+w[i-7]!+(rotate(b,17)^rotate(b,19)^(b>>>10)))>>>0
    }
    let [a,b,c,d,e,f,g,hh]=h as [number,number,number,number,number,number,number,number]
    for(let i=0;i<64;i++){
      const t1=(hh+(rotate(e,6)^rotate(e,11)^rotate(e,25))+((e&f)^(~e&g))+K[i]!+w[i]!)>>>0
      const t2=((rotate(a,2)^rotate(a,13)^rotate(a,22))+((a&b)^(a&c)^(b&c)))>>>0
      hh=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0
    }
    const next=[a,b,c,d,e,f,g,hh]
    for(let i=0;i<8;i++)h[i]=(h[i]!+next[i]!)>>>0
  }
  return h.map(x=>x.toString(16).padStart(8,'0')).join('')
}
export function invalid(path:string):Result<never>{
  return {ok:false,error:{code:'INVALID_INPUT',path,retryable:false}}
}
export function strings(x:unknown,path:string,allowEmpty=false):string[]{
  requireValue(Array.isArray(x)&&(allowEmpty||x.length>0),path)
  return unique((x as unknown[]).map(v=>id(v,path)))
}
export function artifact(x:unknown,path:string):ArtifactPin{
  const o=exact(x,'project version id kind sha schema role purpose reviewDigest',path)
  return {project:id(o.project,path+'.project'),version:id(o.version,path+'.version'),id:id(o.id,path+'.id'),
    kind:id(o.kind,path+'.kind'),sha:digest(o.sha,path+'.sha'),schema:id(o.schema,path+'.schema'),
    role:id(o.role,path+'.role'),purpose:id(o.purpose,path+'.purpose'),reviewDigest:digest(o.reviewDigest,path+'.reviewDigest')}
}
export function stringsInOrder(x:unknown,path:string):string[]{
  requireValue(Array.isArray(x)&&x.length>0,path)
  const values=(x as unknown[]).map(v=>id(v,path))
  requireValue(new Set(values).size===values.length,path)
  return values
}
export function artifactSequence(x:unknown,path:string):ArtifactPin[]{
  requireValue(Array.isArray(x)&&x.length>0,path)
  const values=(x as unknown[]).map((v,i)=>artifact(v,`${path}[${i}]`))
  requireValue(new Set(values.map(v=>canonical(v))).size===values.length,path)
  return values
}
export function artifacts(x:unknown,path:string,allowEmpty=false):ArtifactPin[]{
  requireValue(Array.isArray(x)&&(allowEmpty||x.length>0),path)
  const values=(x as unknown[]).map((v,i)=>artifact(v,`${path}[${i}]`))
  requireValue(new Set(values.map(v=>canonical(v))).size===values.length,path)
  return values.sort((a,b)=>{const left=canonical(a),right=canonical(b);return left<right?-1:left>right?1:0})
}
export function taskKey(x:unknown,path:string):TaskKey{
  const result=parseTaskKey(x)
  requireValue(result.ok,path)
  return (result as {ok:true,value:TaskKey}).value
}
export function attemptOf(x:unknown,path:string):Attempt{
  const o=exact(x,'key graphRevision attempt provider build device inputs checkpoint',path)
  requireValue(o.checkpoint===null||typeof o.checkpoint==='string',path+'.checkpoint')
  return {key:taskKey(o.key,path+'.key'),graphRevision:revision(o.graphRevision,path+'.graphRevision'),
    attempt:positive(o.attempt,path+'.attempt'),provider:id(o.provider,path+'.provider'),build:id(o.build,path+'.build'),
    device:id(o.device,path+'.device'),inputs:digest(o.inputs,path+'.inputs'),
    checkpoint:o.checkpoint===null?null:digest(o.checkpoint,path+'.checkpoint')}
}
export function positive(x:unknown,path:string):number{
  const value=revision(x,path)
  requireValue(value>0,path)
  return value
}
export function timestamp(x:unknown,path:string){return instant(x,path)}
export function literal<const T extends readonly string[]>(x:unknown,values:T,path:string){return choose(x,values,path)}
export function record(x:unknown,fields:string,path='$'){return exact(x,fields,path)}
export function parseObject(x:unknown,path='$'){return object(x,path)}
export function parsed<T>(fn:()=>T):Result<T>{return parse(fn)}
