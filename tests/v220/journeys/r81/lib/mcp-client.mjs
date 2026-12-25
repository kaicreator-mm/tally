// R8.1 C12 (#780) real MCP stdio child client and JSON CLI child runner.
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {join} from 'node:path'
import {REPO_ROOT,cleanChildEnv,runProcess} from './common.mjs'

export const CLI_SCRIPT=join(REPO_ROOT,'scripts/v220/continuity/cli.mjs')
export const MCP_SCRIPT=join(REPO_ROOT,'scripts/v220/continuity/mcp.mjs')

const TALLY_KEYS=['TALLY_HOST_URL','TALLY_ORIGIN','TALLY_CONTINUITY_ORIGIN','TALLY_BASE_URL','TALLY_SESSION_COOKIE','TALLY_SESSION_TOKEN','TALLY_USERNAME','TALLY_USER','TALLY_PASSWORD','TALLY_CSRF_TOKEN','TALLY_TIMEOUT_MS']
function cleanTallyEnv(overrides={}){
  const base=cleanChildEnv()
  for(const k of TALLY_KEYS)delete base[k]
  for(const [k,v] of Object.entries(overrides))if(v!==undefined&&v!==null)base[k]=String(v)
  return base
}

export function runCli(args,env={},opts={}){
  const r=runProcess(process.execPath,[CLI_SCRIPT,...args],{
    cwd:opts.cwd||REPO_ROOT,
    timeoutMs:opts.timeoutMs||30000,
    env:cleanTallyEnv(env),
  })
  let parsed=null,parseError=null
  try{parsed=JSON.parse(r.stdout.trim())}catch(e){parseError=String(e.message)}
  return {
    command:['node',CLI_SCRIPT,...args].map(a=>a.length>400?a.slice(0,200)+'...':a).join(' '),
    exitCode:r.status,signal:r.signal,stdout:r.stdout,stderr:r.stderr,json:parsed,parseError,durationMs:r.durationMs,
  }
}

export class McpStdioClient{
  constructor({url,env={},timeoutMs=8000,script=MCP_SCRIPT}={}){
    const args=[script]
    if(url)args.push('--url',url)
    if(timeoutMs!==undefined)args.push('--timeout-ms',String(timeoutMs))
    this.proc=spawn(process.execPath,args,{
      cwd:REPO_ROOT,
      env:cleanTallyEnv({...(url?{TALLY_HOST_URL:url}:{}),...env}),
      stdio:['pipe','pipe','pipe'],windowsHide:true,shell:false,
    })
    this.nextId=1
    this.pending=new Map()
    this.rawLines=[]
    this.nonJsonLines=[]
    this.nonProtocolLines=[]
    this.stderr=''
    this.exited=null
    this.proc.stdout.setEncoding('utf8')
    this.proc.stderr.setEncoding('utf8')
    this.rl=createInterface({input:this.proc.stdout})
    this.rl.on('line',line=>{
      this.rawLines.push(line)
      let msg
      try{msg=JSON.parse(line)}catch{this.nonJsonLines.push(line.slice(0,200));return}
      if(!msg||typeof msg!=='object'||msg.jsonrpc!=='2.0')this.nonProtocolLines.push(line.slice(0,200))
      if(msg.id!==undefined&&this.pending.has(msg.id)){
        const p=this.pending.get(msg.id)
        this.pending.delete(msg.id)
        clearTimeout(p.timer)
        p.resolve(msg)
      }
    })
    this.proc.stderr.on('data',d=>{this.stderr=(this.stderr+d).slice(-8000)})
    this.proc.on('exit',(code,signal)=>{
      this.exited={code,signal}
      for(const [id,p] of this.pending){clearTimeout(p.timer);p.reject(new Error('MCP exited code='+code+' sig='+signal+' stderr='+this.stderr.slice(-500)));this.pending.delete(id)}
    })
  }
  request(method,params,timeout=10000){
    const id=this.nextId++
    const payload={jsonrpc:'2.0',id,method,...(params!==undefined?{params}:{})}
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(id);reject(new Error('MCP request timeout '+method+' id='+id+' stderr='+this.stderr.slice(-300)))},timeout)
      this.pending.set(id,{resolve,reject,timer})
      this.proc.stdin.write(JSON.stringify(payload)+'\n')
    })
  }
  notify(method,params){
    this.proc.stdin.write(JSON.stringify({jsonrpc:'2.0',method,...(params!==undefined?{params}:{})})+'\n')
  }
  async close(){
    if(this.exited)return this.exited
    try{this.rl.close()}catch{}
    try{this.proc.stdin.end()}catch{}
    const timeout=new Promise(res=>setTimeout(()=>res(null),5000))
    await Promise.race([
      new Promise(res=>this.proc.once('exit',(code,signal)=>res({code,signal}))),
      timeout.then(async()=>{if(!this.exited)this.proc.kill('SIGKILL')}),
    ])
    return this.exited
  }
}

// Parse MCP tools/call result: result.content[0].text is JSON payload per C09 contract.
export function parseMcpToolResult(msg){
  const r=msg.result
  if(!r)return {rpcError:msg.error||null,parsed:null,isError:true,text:JSON.stringify(msg.error||{error:'no result'}),raw:msg}
  const text=r.content&&r.content[0]&&typeof r.content[0].text==='string'?r.content[0].text:JSON.stringify(msg.error||r)
  let parsed=null
  try{parsed=JSON.parse(text)}catch{}
  return {rpcError:msg.error||null,isError:Boolean(r.isError),text,parsed,raw:r}
}

export async function startBlackholeServer(){
  const sockets=new Set()
  const server=createServer((req,res)=>{/* intentionally never respond */})
  server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s))})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return {
    origin:'http://127.0.0.1:'+server.address().port,
    close:()=>new Promise(r=>{for(const s of sockets)s.destroy();server.close(()=>r())}),
  }
}

// Async CLI runner for hosts served inside the current Node process (never blocks parent event loop).
export async function runCliAsync(args,env={},opts={}){
  const {spawn:sp}=await import('node:child_process')
  const t0=Date.now()
  return await new Promise((resolve)=>{
    const child=sp(process.execPath,[CLI_SCRIPT,...args],{
      cwd:opts.cwd||REPO_ROOT,env:cleanTallyEnv(env),stdio:['ignore','pipe','pipe'],windowsHide:true,shell:false,
    })
    let out='',err='',done=false
    child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8')
    child.stdout.on('data',d=>{out+=d})
    child.stderr.on('data',d=>{err+=d})
    const timer=setTimeout(()=>{if(!done){done=true;try{child.kill('SIGKILL')}catch{};resolve({command:args.join(' '),exitCode:-1,stdout:out,stderr:err,json:null,parseError:'TIMEOUT',durationMs:Date.now()-t0})}},opts.timeoutMs||30000)
    child.on('exit',code=>{
      if(done)return
      done=true;clearTimeout(timer)
      let parsed=null,parseError=null
      try{parsed=JSON.parse(out.trim())}catch(e){parseError=String(e.message)}
      resolve({command:args.join(' '),exitCode:code,stdout:out,stderr:err,json:parsed,parseError,durationMs:Date.now()-t0})
    })
  })
}
