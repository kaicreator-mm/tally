// The object store of the attempts module: content-addressed files under a root the host names.
// An object is named by the SHA-256 of its bytes and by nothing else, so the name is checked before
// any path is built and nothing outside the root can be reached. The same bytes are one object. A
// read hands back chunks, so that a reader can check the digest while it reads; the store itself
// reads what is on disk and does not judge it.
import {createHash,randomBytes} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {mkdir,rename,rm,stat,writeFile} from 'node:fs/promises'
import {isAbsolute,join} from 'node:path'
import type {Readable} from 'node:stream'

export type Objects={
  put(bytes:Uint8Array):Promise<{digest:string,size:number}>
  stat(digest:string):Promise<{size:number}|null>
  // The chunks of an object as stored, or null when there is no such object.
  read(digest:string):Promise<Readable|null>
}
export const DIGEST=/^[a-f0-9]{64}$/
export const digestOf=(bytes:Uint8Array):string=>createHash('sha256').update(bytes).digest('hex')
export const isDigest=(value:unknown):value is string=>typeof value==='string'&&DIGEST.test(value)
const named=(digest:string):string=>{
  if(!isDigest(digest))throw new TypeError('an object is named by the SHA-256 of its bytes')
  return digest
}

export function createFileObjects(root:string,options:{chunkSize?:number}={}):Objects{
  if(!isAbsolute(root))throw new Error('the root of the object store is stated by the host and is absolute')
  const chunkSize=options.chunkSize??64*1024
  const pathOf=(digest:string):string=>join(root,'objects',digest.slice(0,2),digest)
  const there=(path:string):Promise<boolean>=>stat(path).then(info=>info.isFile(),()=>false)
  return {
    async put(bytes){
      const digest=digestOf(bytes),target=pathOf(digest)
      if(await there(target))return {digest,size:bytes.byteLength}
      await mkdir(join(root,'objects',digest.slice(0,2)),{recursive:true})
      await mkdir(join(root,'tmp'),{recursive:true})
      // Written beside and moved into place: an object appears whole or not at all. Two writes of
      // one content race; the one that finds the object already there discards its own copy.
      const pending=join(root,'tmp',digest+'.'+randomBytes(6).toString('hex'))
      await writeFile(pending,bytes)
      try{await rename(pending,target)}
      catch(error){
        await rm(pending,{force:true})
        if(!(await there(target)))throw error
      }
      return {digest,size:bytes.byteLength}
    },
    async stat(digest){
      const info=await stat(pathOf(named(digest))).catch(()=>null)
      return info!==null&&info.isFile()?{size:info.size}:null
    },
    async read(digest){
      const path=pathOf(named(digest))
      return await there(path)?createReadStream(path,{highWaterMark:chunkSize}):null
    }
  }
}
