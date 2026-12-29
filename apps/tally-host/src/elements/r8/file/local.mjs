import {lstat,link,unlink,open,readdir} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {join,dirname,isAbsolute} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {createReadStream} from 'node:fs'

export function fail(code){throw Object.assign(Error(code),{code})}
export function relative(path){
  if(typeof path!=='string'||!path||path.split('/').some(p=>
    !p||p==='.'||/[. ]$|[\\:\x00-\x1f]/.test(p)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p)))
    fail('OUT_OF_SCOPE')
  return path
}
const info=(name,stat)=>({name,type:stat.isDirectory()?'dir':'file',size:stat.isDirectory()?null:stat.size})

export function local(root,{readOnly=false}={}){
  if(!isAbsolute(root))fail('OUT_OF_SCOPE')
  // Host owns a stable directory tree. Never follow symlink components.
  async function resolve(path,allowMissing=false){
    let full=root
    const parts=path===''?[]:relative(path).split('/')
    for(let i=0;i<=parts.length;i++){
      if(i)full=join(full,parts[i-1])
      let stat
      try{stat=await lstat(full)}catch(e){
        if(i>0&&e.code==='ENOENT'&&allowMissing)return null
        throw e
      }
      if(stat.isSymbolicLink()||!(stat.isDirectory()||stat.isFile()))fail('OUT_OF_SCOPE')
      if(i===parts.length)return {full,stat}
      if(!stat.isDirectory())fail('NOT_DIRECTORY')
    }
  }
  async function stat(path){
    const found=await resolve(relative(path),true)
    return found?info(path.split('/').at(-1),found.stat):null
  }
  async function list(path=''){
    const {full}=await resolve(path)
    const entries=[]
    for(const name of await readdir(full)){
      const entry=await stat(path?path+'/'+name:name)
      if(entry)entries.push(entry)
    }
    return entries
  }
  async function* read(path){
    const {full,stat}=await resolve(relative(path))
    if(!stat.isFile())fail('NOT_FILE')
    yield* createReadStream(full)
  }
  async function write(path,data){
    if(readOnly)fail('DENIED')
    if(await stat(path))fail('CONFLICT')
    async function* chunks(){
      for await(const chunk of data instanceof Uint8Array?[data]:data){
        if(!(chunk instanceof Uint8Array))fail('INVALID_BYTES')
        yield chunk
      }
    }
    const full=join(root,path)
    const temp=join(dirname(full),'.de-'+randomUUID())
    const handle=await open(temp,'wx',0o600)
    try{
      await pipeline(chunks(),handle.createWriteStream())
      await link(temp,full)
    }catch(e){
      if(e.code==='EEXIST')fail('CONFLICT')
      throw e
    }finally{
      await handle.close()
      await unlink(temp)
    }
  }
  return {stat,list,read,write}
}
