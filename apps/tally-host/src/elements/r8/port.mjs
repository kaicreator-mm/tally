// Fixed worker and temporary storage are Host-owned. No client-selected executable or path.
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {local,ssh} from './executor/index.mjs'
import {executorElement} from './executor/workflow.mjs'
import * as file from './file/index.mjs'
import {fileElement} from './file/workflow.mjs'

export function bindHost({root,remote,archive}){
 const targets=new Map([['local',local()]])
 const files=new Map([['work',file.local(root)]])
 if(remote)targets.set('remote',ssh(remote))
 if(archive)files.set('archive',file.rclone(archive))
 return {execute:executorElement(targets),check:executorElement(targets,{operation:'check'}),
  file:(op,options)=>fileElement(files,op,options)}
}
export async function specialize(action,input){
 if(!['cpu-fit','score-dev','screen-batch','screen-fit','recipe','model-ref'].includes(action))throw Error('ACTION')
 const root=await mkdtemp(join(tmpdir(),'tally-specialize-'))
 try{
  const host=bindHost({root})
  const path=fileURLToPath(new URL('../../specialization/worker.py',import.meta.url))
  const output=await host.execute.run({target:'local',program:process.platform==='win32'?'python':'python3',
    args:['-I','-B',path,action],stdin:input,cwd:root,timeoutMs:15000})
  if(output.status!=='COMPLETE')throw Error('WORKER_'+output.status)
  const ref={endpoint:'work',path:'result.json'}
  const data=Buffer.from(output.value.stdout)
  await host.file('write').run({...ref,data})
  const sha256=(await host.file('hash').run(ref)).value
  if((await host.file('verify').run({...ref,sha256})).status!=='COMPLETE')throw Error('INTEGRITY')
  return {value:JSON.parse(data.toString()),sha256}
 }finally{await rm(root,{recursive:true,force:true})}
}
