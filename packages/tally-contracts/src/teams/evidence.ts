import type {Id,Result} from '../values.ts'
import {choose,revision} from '../values.ts'
import {HASH64,exact,handle,id,object,objectId,parse,refuse,refuseSecrets,repoPath,text,unwrap} from './common.ts'

export const REF_KINDS=['text','file','link','report','source','diagram','package'] as const
export type RefKind=typeof REF_KINDS[number]
export type Ref={kind:RefKind,refId:Id,label:Id,digest:string,mediaType:Id,origin:Id}
// Opaque reference handles only. Resolution and visibility checks belong to the Host.
export const parseRef=(x:unknown)=>parse(()=>{
  const o=exact(x,'kind refId label digest mediaType origin')
  const kind=choose(o.kind,REF_KINDS,'kind')
  const refId=handle(o.refId,'refId'),origin=handle(o.origin,'origin'),digest=id(o.digest,'digest')
  const label=text(o.label,200,'label'),mediaType=id(o.mediaType,'mediaType')
  refuse(HASH64.test(digest),'digest')
  refuse(/^[\w.+-]+\/[\w.+-]+$/.test(mediaType),'mediaType')
  refuseSecrets([refId,origin,label,mediaType],'sensitive')
  return {kind,refId,label,digest,mediaType,origin}
})
export const refOf=(x:unknown,path:string):Ref=>unwrap(parseRef(x),path)

// Task context: text, files, links and knowledge provenance. A file always carries a directory and a digest,
// a link only an approved protocol, and historical material says so.
export type ContextRef={schemaVersion:1,ref:Ref,historic:boolean,path?:string,url?:string,locator?:Id}
const CONTEXT_DETAIL={text:null,file:'path',link:'url',report:null,source:'locator',diagram:null,package:null} as const
export const parseContextRef=(x:unknown)=>parse(()=>{
  const o=object(x,'$')
  const detail=CONTEXT_DETAIL[choose(object(o.ref,'ref').kind,REF_KINDS,'ref.kind')]
  exact(o,'schemaVersion ref historic'+(detail?' '+detail:''))
  refuse(o.schemaVersion===1,'schemaVersion')
  refuse(typeof o.historic==='boolean','historic')
  const out:ContextRef={schemaVersion:1,ref:refOf(o.ref,'ref'),historic:o.historic as boolean}
  if(detail==='path')out.path=repoPath(o.path,'path')
  else if(detail==='url'){
    refuse(typeof o.url==='string'&&o.url.length<=2000&&!o.url.includes('@'),'url')
    const url=new URL(o.url as string)
    refuse(url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash,'url')
    const path=decodeURIComponent(url.pathname)
    refuse(!/(?:token|signature|credential|secret|password|passwd|authorization|api[-_]?key)\s*[:=]|bearer\s+|%[0-9a-f]{2}/i.test(path),'url')
    out.url=o.url as string
  } else if(detail==='locator')out.locator=text(o.locator,200,'locator')
  return out
})
export const contextRefOf=(x:unknown,path:string):ContextRef=>unwrap(parseContextRef(x),path)

// Runs of one attempt: logs by (attemptId, stream, seq), commits by (attemptId, repoId, commit), artifacts by refId.
export const ARTIFACT_KINDS=['log','commit','artifact','diagnostic'] as const
export type ArtifactKind=typeof ARTIFACT_KINDS[number]
export type ArtifactRef={schemaVersion:1,attemptId:Id,kind:'log',ref:Ref,stream:Id,seq:number}
  |{schemaVersion:1,attemptId:Id,kind:'commit',repoId:Id,commit:string}
  |{schemaVersion:1,attemptId:Id,kind:'artifact'|'diagnostic',ref:Ref}
export const parseArtifactRef=(x:unknown)=>parse(()=>{
  const kind=choose(object(x,'$').kind,ARTIFACT_KINDS,'kind')
  const base=<K extends ArtifactKind>(o:Record<string,unknown>,kind:K)=>{refuse(o.schemaVersion===1,'schemaVersion');return {schemaVersion:1,attemptId:id(o.attemptId,'attemptId'),kind} as const}
  if(kind==='log'){
    const o=exact(x,'schemaVersion attemptId kind ref stream seq')
    return {...base(o,'log'),ref:refOf(o.ref,'ref'),stream:handle(o.stream,'stream'),seq:revision(o.seq,'seq')}
  }
  if(kind==='commit'){
    const o=exact(x,'schemaVersion attemptId kind repoId commit')
    return {...base(o,'commit'),repoId:id(o.repoId,'repoId'),commit:objectId(o.commit,'commit')}
  }
  const o=exact(x,'schemaVersion attemptId kind ref')
  return {...base(o,kind),ref:refOf(o.ref,'ref')}
})
export const artifactRefOf=(x:unknown,path:string):ArtifactRef=>unwrap(parseArtifactRef(x),path)

// A proposed source change. The Host still proves the path, the write set and the real diff.
export type CodePatch={schemaVersion:1,path:string,expectedBlob:string,baseTree:string,diffRef:Ref,reason:Id}
export const parseCodePatch=(x:unknown)=>parse(()=>{
  const o=exact(x,'schemaVersion path expectedBlob baseTree diffRef reason')
  refuse(o.schemaVersion===1,'schemaVersion')
  const expectedBlob=objectId(o.expectedBlob,'expectedBlob'),baseTree=objectId(o.baseTree,'baseTree')
  refuse(expectedBlob.length===baseTree.length,'baseTree')
  const diffRef=refOf(o.diffRef,'diffRef')
  refuse(diffRef.kind==='file','diffRef')
  return {schemaVersion:1,path:repoPath(o.path,'path'),expectedBlob,baseTree,diffRef,reason:text(o.reason,1000,'reason')}
})
