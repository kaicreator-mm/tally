import {spawn} from 'node:child_process'

export function requireValid(ok){
  if(!ok) throw Object.assign(Error('INVALID_REQUEST'),{code:'INVALID_REQUEST'})
}
const text=s=>typeof s==='string'&&!s.includes('\0')
export function validate(request){
  requireValid(request && Object.keys(request).every(k=>['program','args','env','cwd','stdin','timeoutMs'].includes(k)))
  const {program,args=[],env={},cwd,stdin='',timeoutMs=30000}=request
  requireValid(text(program)&&program.length&&Array.isArray(args)&&Array.from(args).every(text))
  requireValid(env&&typeof env==='object'&&!Array.isArray(env)&&Object.entries(env).every(
    ([k,v])=>/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)&&text(v)))
  requireValid(cwd===undefined||text(cwd)&&cwd.length)
  requireValid(typeof stdin==='string'||stdin instanceof Uint8Array)
  requireValid(Number.isSafeInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=2147483647)
  return {program,args,env,cwd,stdin,timeoutMs}
}

// Control the direct child. Killing an SSH client cannot confirm remote termination.
export async function execute(command,args,{cwd,env,stdin,timeoutMs},signal,maxOutput=4194304,remote=false){
  requireValid(Number.isSafeInteger(maxOutput)&&maxOutput>0&&maxOutput<=67108864)
  requireValid(signal===undefined||signal instanceof AbortSignal)
  const started=performance.now()
  const stdout=[],stderr=[]
  const receipt=(status,exitCode,code)=>({status,exitCode,...(code?{code}:{}),
    stdout:Buffer.concat(stdout).toString(),stderr:Buffer.concat(stderr).toString(),
    durationMs:Math.round(performance.now()-started)})
  if(signal?.aborted)return receipt('cancelled',null,'CANCELLED')
  return new Promise(resolve=>{
    const child=spawn(command,args,{cwd,env,shell:false,windowsHide:true,stdio:'pipe'})
    let bytes=0,reason,spawnError
    const stop=why=>{
      if(reason)return
      reason=why
      child.kill('SIGKILL')
      for(const stream of child.stdio)stream.destroy()
    }
    const cancel=()=>stop('cancelled')
    const timer=setTimeout(()=>stop('timeout'),timeoutMs)
    signal?.addEventListener('abort',cancel,{once:true})
    for(const [stream,chunks] of [[child.stdout,stdout],[child.stderr,stderr]]){
      stream.on('data',chunk=>{
        bytes+=chunk.length
        if(bytes>maxOutput)stop('limit')
        else chunks.push(chunk)
      })
      stream.on('error',()=>stop('io'))
    }
    child.on('error',err=>{spawnError=err.code??'SPAWN'})
    child.on('close',exit=>{
      clearTimeout(timer)
      signal?.removeEventListener('abort',cancel)
      if(spawnError)return resolve(receipt('failed',null,spawnError))
      if(reason)return resolve(receipt(remote?'unknown':reason,null,reason.toUpperCase()))
      if(remote&&(exit===255||exit===null))return resolve(receipt('unknown',exit,'SSH_TRANSPORT'))
      resolve(receipt(exit===0?'completed':'failed',exit))
    })
    child.stdin.on('error',err=>{if(err.code!=='EPIPE')stop('io')})
    child.stdin.end(stdin)
  })
}
