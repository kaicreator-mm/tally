// Where a direct LLM key may live: one file per project inside a dedicated secrets directory of
// the data directory. The directory is outside the store and the patch pipeline, files are created
// 0600 and replaced atomically, and the value is never returned in an error, a log row or a store
// record. An absent or unreadable file reads as "no stored key".
import {join} from 'node:path'
import {chmodSync,closeSync,mkdirSync,openSync,readFileSync,renameSync,unlinkSync,writeSync,fsyncSync} from 'node:fs'
import {randomUUID} from 'node:crypto'

export type SecretFile={key:string}
export type Secrets={read(projectId:string):string|null,write(projectId:string,key:string):void,
 remove(projectId:string):void,available(projectId:string):boolean}

const idFile=(directory:string,projectId:string)=>join(directory,
 projectId==='@services'?'shared-llm.json':'direct-llm-'+projectId.replace(/[^A-Za-z0-9_-]/g,'_')+'.json')

function parse(content:string):string|null{
 try{
  const value=JSON.parse(content) as Record<string,unknown>
  if(!value||typeof value!=='object'||Object.getPrototypeOf(value)!==Object.prototype)return null
  const keys=Object.keys(value)
  if(keys.length!==1||keys[0]!=='key')return null
  const key=value.key
  if(typeof key!=='string'||!/^[\x21-\x7e]{8,256}$/.test(key))return null
  return key
 }catch{return null}
}

// 0600 is exact on POSIX; on Windows the write bit is the honored part and the rest is best effort.
function lockPermissions(path:string){
 try{chmodSync(path,0o600)}catch{/* A filesystem that cannot tighten the mode keeps its default. */}
}

export function fileSecrets(directory:string):Secrets{
 mkdirSync(directory,{recursive:true,mode:0o700})
 return {
  read(projectId:string){
   try{
    const key=parse(readFileSync(idFile(directory,projectId),'utf8'))
    return key
   }catch{return null}
  },
  write(projectId:string,key:string){
   const target=idFile(directory,projectId),staging=target+'.tmp-'+randomUUID()
   const fd=openSync(staging,'wx',0o600)
   try{
    writeSync(fd,JSON.stringify({key} satisfies SecretFile))
    fsyncSync(fd)
   }finally{closeSync(fd)}
   lockPermissions(staging)
   renameSync(staging,target)
   lockPermissions(target)
  },
  remove(projectId:string){
   try{unlinkSync(idFile(directory,projectId))}catch{/* Removing twice is the same as removing once. */}
  },
  available(projectId:string){return this.read(projectId)!==null},
 }
}
