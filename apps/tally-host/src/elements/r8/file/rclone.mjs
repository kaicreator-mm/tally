import {executeRclone,DEFAULT_LIMITS} from '../exchange/rclone.mjs'
import {mkdtemp,rm,mkdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {local,relative,fail} from './local.mjs'
import {createHash} from 'node:crypto'

const entry=({name,type,size})=>({name,type,size:type==='dir'?null:size})
export function rclone({executable,remote,readOnly=false,maxBytes=DEFAULT_LIMITS.maxBytes,timeoutMs}){
  async function invoke(operation,path,root){
    const host={executable,remotes:{store:remote},staging:{stage:root}}
    const request={operation,remoteKey:'store',relativePath:path,limits:{maxBytes},timeoutMs,
      ...(root?{stagingKey:'stage'}:{})}
    const response=await executeRclone(request,host)
    if(!response.ok)fail(response.error.code)
    return response.result
  }
  async function stat(path){
    try{return entry((await invoke('probe',relative(path))).entry)}
    catch(e){if(e.code==='NOT_FOUND')return null;throw e}
  }
  async function list(path=''){
    const result=await invoke('list',path===''?'':relative(path))
    if(result.truncated)fail('LIMIT')
    return result.entries.map(entry)
  }
  async function* read(path){
    const meta=await stat(path)
    if(!meta)fail('NOT_FOUND')
    if(meta.type!=='file')fail('NOT_FILE')
    if(meta.size>maxBytes)fail('LIMIT')
    const root=await mkdtemp(join(tmpdir(),'de-pull-'))
    try{
      await invoke('pull',path,root)
      const stage=local(root)
      if((await stage.stat(path))?.size!==meta.size)fail('PARTIAL')
      yield* stage.read(path)
    }finally{await rm(root,{recursive:true,force:true})}
  }
  async function write(path,data){
    if(readOnly)fail('DENIED')
    if(await stat(path))fail('CONFLICT')
    const root=await mkdtemp(join(tmpdir(),'de-put-'))
    const digest=createHash('sha256')
    async function* limited(){
      let size=0
      for await(const chunk of data instanceof Uint8Array?[data]:data){
        if(!(chunk instanceof Uint8Array))fail('INVALID_BYTES')
        size+=chunk.byteLength
        if(size>maxBytes)fail('LIMIT')
        digest.update(chunk)
        yield chunk
      }
    }
    try{
      await mkdir(dirname(join(root,path)),{recursive:true})
      await local(root).write(path,limited())
      await invoke('put',path,root)
    }finally{await rm(root,{recursive:true,force:true})}
    // --ignore-existing can succeed after a concurrent put. Check actual bytes.
    const actual=createHash('sha256')
    for await(const chunk of read(path))actual.update(chunk)
    const verifiedSha256=actual.digest('hex')
    if(digest.digest('hex')!==verifiedSha256)fail('INTEGRITY')
    return {verifiedSha256}
  }
  return {stat,list,read,write}
}
