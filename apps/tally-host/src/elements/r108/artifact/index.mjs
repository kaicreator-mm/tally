// A Host supplies the immutable reference, R4 provenance and R8 endpoint.
import {artifactCodec,DEFAULT_MANIFEST_LIMITS} from '../exchange/manifest.mjs'
import {read} from '../../r8/file/index.mjs'
import {createHash} from 'node:crypto'

const {buildManifest,parseManifest,verifyManifest}=artifactCodec

function fail(code){throw Object.assign(Error(code),{code})}

async function measure({endpoints,endpoint,limits},entries){
  const {maxTotalBytes,maxFileBytes}={...DEFAULT_MANIFEST_LIMITS,...limits}
  let total=0
  const files=[]
  for(const {path,kind} of entries){
    let bytes=0
    const digest=createHash('sha256')
    for await(const chunk of read(endpoints,{endpoint,path})){
      total+=chunk.byteLength
      bytes+=chunk.byteLength
      if(bytes>maxFileBytes||total>maxTotalBytes)fail('LIMIT')
      digest.update(chunk)
    }
    files.push({path,kind,bytes,sha256:digest.digest('hex')})
  }
  return files
}

export async function create(host,{header,files}){
  if(!Array.isArray(files)||!files.length)fail('INVALID_REQUEST')
  // R4 checks names, duplicates, control paths and limits before any file access.
  const {manifest}=buildManifest({header,limits:host.limits,
    files:files.map(file=>({...file,bytes:0,sha256:'0'.repeat(64)}))})
  const measured=await measure(host,manifest.files)
  const normalized={...manifest}
  delete normalized.files
  const built=buildManifest({header:normalized,limits:host.limits,files:measured})
  return {manifest:built.manifest,ref:inspect(host,built.manifest).ref}
}

export function inspect({limits},input){
  const manifest=parseManifest(input,{limits})
  const {files,...header}=manifest
  const {manifestSha256,totalBytes,fileCount}=buildManifest({header,files,limits})
  const ref={project:manifest.scope.projectId,id:manifest.packageId,
    version:manifest.scope.versionId,sha256:manifestSha256}
  return {ref,source:manifest.source,totalBytes,fileCount,manifest}
}

function pinned(host,input,ref){
  const value=inspect(host,input)
  if(!ref||Object.entries(value.ref).some(([key,v])=>ref[key]!==v))fail('STALE')
  return value
}
export async function verify(host,{manifest,ref}){
  const item=pinned(host,manifest,ref)
  const files=await measure(host,item.manifest.files)
  const report=verifyManifest({manifest:item.manifest,files,limits:host.limits,expectedManifestHash:item.ref.sha256})
  return {ref:item.ref,verified:report.verified,mismatch:report.mismatch}
}

export async function resolve(host,ref){
  if(!ref||typeof ref.sha256!=='string'||!/^[a-f0-9]{64}$/.test(ref.sha256))fail('INVALID_REFERENCE')
  const input=await host.lookup(ref.sha256)
  if(!input)fail('NOT_FOUND')
  return pinned(host,input,ref)
}
