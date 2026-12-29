// R8 Host readiness check. No external operation unless a preconfigured SSH alias is supplied.
import assert from 'node:assert/strict'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtemp,mkdir,rm,writeFile,readFile} from 'node:fs/promises'
import {bindHost} from '../../apps/tally-host/src/elements/r8/port.mjs'

const root=await mkdtemp(join(tmpdir(),'tally-91-'))
const previous=process.env.RCLONE_CONFIG
const receipt={local:false,remote:'NOT_RUN',rclone:'NOT_RUN'}
try{
 const executable=process.env.RCLONE_BIN
 const remote=process.env.DE_SSH_TARGET
 const config=process.env.DE_SSH_CONFIG
 const dir=join(root,'isolated')
 await mkdir(dir)
 process.env.RCLONE_CONFIG=join(root,'rclone.conf')
 await writeFile(process.env.RCLONE_CONFIG,'[tally91]\ntype = alias\nremote = '+dir+'\n',{mode:0o600})
 const ports=bindHost({root,remote:remote?{host:remote,...(config?{config}: {})}:undefined,
  archive:executable?{executable:resolve(executable),remote:'tally91:'}:undefined})
 const invoke=async(el,input)=>{
  const r=await el.run(input)
  assert.equal(r.status,'COMPLETE',r.reason?.code)
  return r.value
 }
 await invoke(ports.check,{target:'local'})
 const source={endpoint:'work',path:'中缅 test.bin'}
 const data=Buffer.from([0,1,2,254,255])
 await invoke(ports.file('write'),{...source,data})
 const sha256=await invoke(ports.file('hash'),source)
 assert.equal((await ports.file('verify').run({...source,sha256:'0'.repeat(64)})).status,'REJECT')
 receipt.local=true
 if(executable){
  const target={endpoint:'archive',path:'test/'+source.path}
  await invoke(ports.file('copy'),{source,target})
  await invoke(ports.file('verify'),{...target,sha256})
  await invoke(ports.file('copy'),{source:target,target:{endpoint:'work',path:'back'}})
  assert.deepEqual(await readFile(join(root,'back')),data)
  receipt.rclone='PASS_LOCAL_ALIAS'
 }
 if(remote){
  await invoke(ports.check,{target:'remote'})
  receipt.remote='PASS_CHECK_ONLY'
 }
 console.log(JSON.stringify(receipt))
}finally{
 if(previous===undefined)delete process.env.RCLONE_CONFIG
 else process.env.RCLONE_CONFIG=previous
 await rm(root,{recursive:true,force:true})
}
