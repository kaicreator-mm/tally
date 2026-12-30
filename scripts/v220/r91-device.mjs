// Physical R8 checks. SSH and Drive operations are opt-in and use isolated temporary paths.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {mkdtemp,mkdir,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {local,ssh} from '../../apps/tally-host/src/elements/r8/executor/index.mjs'
import {bindHost} from '../../apps/tally-host/src/elements/r8/port.mjs'

const root=await mkdtemp(join(tmpdir(),'tally-r91-device-'))
const receipt={local:'NOT_RUN',remote:'NOT_RUN',drive:'NOT_RUN'}
try{
 const exec=local({maxOutput:128})
 const normal=await exec.run({program:process.execPath,cwd:root,env:{X:'x'},stdin:'中文',
  args:['-e','process.stdin.pipe(process.stdout);console.error(process.argv[1]+process.env.X);process.exitCode=4','a $b;']})
 assert.equal(normal.status,'failed');assert.equal(normal.exitCode,4)
 assert.equal(normal.stdout,'中文');assert.equal(normal.stderr.trim(),'a $b;x')
 assert.equal((await exec.run({program:'tally-r91-missing-program'})).code,'ENOENT')
 assert.equal((await exec.run({program:process.execPath,args:['-e','console.log("x".repeat(1000))']})).status,'limit')
 for(const kind of ['timeout','cancel']){
  const signal=kind==='cancel'?AbortSignal.timeout(1000):undefined
  const pidFile=join(root,kind+'.pid')
  const result=await exec.run({program:process.execPath,timeoutMs:1000,
   args:['-e','require("fs").writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1000)',pidFile]},signal)
  assert.equal(result.status,kind==='cancel'?'cancelled':kind)
  const pid=Number(await readFile(pidFile,'utf8'))
  assert(Number.isSafeInteger(pid)&&pid>0)
  assert.throws(()=>process.kill(pid,0),e=>e.code==='ESRCH')
 }
 assert.equal((await exec.run({program:process.execPath,args:['-e','setInterval(()=>{},1000)']},AbortSignal.abort())).status,'cancelled')
 receipt.local='PASS_IO_CWD_ERROR_LIMIT_TIMEOUT_CANCEL_CLEANUP'
 if(process.env.DE_SSH_TARGET){
  const remote=ssh({host:process.env.DE_SSH_TARGET,...(process.env.DE_SSH_CONFIG?{config:process.env.DE_SSH_CONFIG}:{})})
  assert.equal((await remote.check()).status,'completed')
  const made=await remote.run({program:'/bin/mktemp',args:['-d','/tmp/tally-r91-XXXXXX']})
  assert.equal(made.status,'completed',made.stderr)
  const dir=made.stdout.trim()
  assert(/^\/tmp\/tally-r91-[A-Za-z0-9]+$/.test(dir))
  try{
   const result=await remote.run({program:'/bin/sh',cwd:dir,env:{X:'远端'},stdin:'标准输入',
    args:['-c','printf "%s|" "$PWD";cat;printf "|%s" "$X";printf "remote-error" >&2;exit 4']})
   assert.equal(result.status,'failed');assert.equal(result.exitCode,4)
   assert.equal(result.stdout,dir+'|标准输入|远端');assert.equal(result.stderr,'remote-error')
   receipt.remote='PASS_ACTUAL_SSH_IO_CWD_ERROR'
  }finally{
   const clean=await remote.run({program:'/bin/rmdir',args:[dir]})
   assert.equal(clean.status,'completed',clean.stderr)
  }
 }
 if(process.env.DE_RCLONE_REMOTE_ROOT){
  const executable=resolve(process.env.RCLONE_BIN||'rclone')
  const remote=process.env.DE_RCLONE_REMOTE_ROOT.replace(/\/+$/,'')+'/tally-r91-'+randomUUID()
  const ports=bindHost({root,archive:{executable,remote}})
  const invoke=async(el,input)=>{
   const result=await el.run(input)
   assert.equal(result.status,'COMPLETE',result.reason?.code)
   return result.value
  }
  const source={endpoint:'work',path:'中文 source.bin'},target={endpoint:'archive',path:'roundtrip/中文 test.bin'}
  const data=Buffer.from([0,1,2,254,255])
  await mkdir(join(root,'nested'))
  await invoke(ports.file('write'),{...source,data})
  const sha256=await invoke(ports.file('hash'),source)
  try{
   await invoke(ports.file('copy'),{source,target})
   await invoke(ports.file('verify'),{...target,sha256})
   assert.equal((await ports.file('verify').run({...target,sha256:'0'.repeat(64)})).status,'REJECT')
   await invoke(ports.file('copy'),{source:target,target:{endpoint:'work',path:'nested/back.bin'}})
   assert.deepEqual(await readFile(join(root,'nested','back.bin')),data)
   receipt.drive='PASS_ACTUAL_RCLONE_ROUNDTRIP'
  }finally{
   // The generated UUID directory is exclusively owned by this check.
   const clean=spawnSync(executable,['purge',remote],{shell:false,stdio:'pipe',timeout:30000})
   if(clean.status!==0){console.error('DRIVE_CLEANUP_FAILED',clean.stderr?.toString());process.exitCode=1}
  }
 }
 console.log(JSON.stringify(receipt))
}finally{
 await rm(root,{recursive:true,force:true})
}
