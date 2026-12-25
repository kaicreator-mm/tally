// R8.1 C12 (#780) shared journey utilities. No secrets in written evidence; structured argv only.
import {spawnSync,spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,writeFileSync,readFileSync,realpathSync,mkdtempSync} from 'node:fs'
import {join,dirname,isAbsolute} from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'node:net'
import {fileURLToPath,pathToFileURL} from 'node:url'

export const REPO_ROOT=fileURLToPath(new URL('../../../../../',import.meta.url))
export const CHROME=process.env.CHROMIUM_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'
export const JOURNEY_DIR=fileURLToPath(new URL('../',import.meta.url))

export function sha256(data){return createHash('sha256').update(data).digest('hex')}

export function redactText(input,extraSecrets=[]){
  let s=String(input??'')
  s=s.replace(/gh[pousr]_[A-Za-z0-9]{20,}/g,'<REDACTED_GH_TOKEN>')
  s=s.replace(/github_pat_[A-Za-z0-9_]{20,}/g,'<REDACTED_GH_PAT>')
  s=s.replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g,'<REDACTED_SK>')
  s=s.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,'<REDACTED_PRIVATE_KEY>')
  s=s.replace(/tally_session=[^;\s"']+/g,'tally_session=<REDACTED_COOKIE>')
  s=s.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi,'Bearer <REDACTED>')
  s=s.replace(/("(?:csrfToken|password|token|cookie)"\s*:\s*")[^"]*(")/gi,'$1<REDACTED>$2')
  const home=process.env.USERPROFILE||''
  if(home){
    s=s.split(home).join('<USER_HOME>').split(home.replaceAll('\\','/')).join('<USER_HOME>').split(home.replaceAll('/','\\')).join('<USER_HOME>')
  }
  for(const sec of extraSecrets){
    if(typeof sec==='string'&&sec.length>=6)s=s.split(sec).join('<REDACTED_SECRET>')
  }
  return s
}

export function redactDeep(value,extraSecrets=[]){
  return JSON.parse(redactText(JSON.stringify(value),extraSecrets))
}

export function ensureDir(dir){mkdirSync(dir,{recursive:true});return dir}
export function makeWorkDir(prefix='r81-c12-'){return realpathSync(mkdtempSync(join(realpathSync(tmpdir()),prefix)))}
export function writeJson(file,value,extraSecrets=[]){
  ensureDir(dirname(file))
  writeFileSync(file,JSON.stringify(redactDeep(value,extraSecrets),null,2)+'\n','utf8')
  return file
}
export function writeText(file,text,extraSecrets=[]){
  ensureDir(dirname(file))
  writeFileSync(file,redactText(text,extraSecrets),'utf8')
  return file
}

export function cleanChildEnv(extra={}){
  const env={...process.env}
  for(const k of Object.keys(env)){
    if(/^NODE_TEST_CONTEXT$/i.test(k))delete env[k]
  }
  Object.assign(env,extra)
  return env
}

export function runProcess(cmd,args,opts={}){
  const t0=Date.now()
  const r=spawnSync(cmd,args,{
    cwd:opts.cwd||REPO_ROOT,
    env:opts.env||cleanChildEnv(),
    encoding:'utf8',
    timeout:opts.timeoutMs||180000,
    maxBuffer:opts.maxBuffer||64*1024*1024,
    windowsHide:true,
    shell:false,
  })
  return {
    command:[cmd,...args].join(' '),
    status:r.status,
    signal:r.signal||null,
    error:r.error?String(r.error.message):null,
    stdout:r.stdout||'',
    stderr:r.stderr||'',
    durationMs:Date.now()-t0,
  }
}

export function git(cwd,args,opts={}){
  const r=runProcess('git',args,{cwd,timeoutMs:opts.timeoutMs||60000,env:cleanChildEnv({
    GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',
    ...(opts.env||{}),
  })})
  if(r.status!==0&&!opts.allowFail)throw new Error('git '+args.join(' ')+' failed ('+r.status+'): '+r.stderr.slice(-500))
  return opts.raw?r.stdout:r.stdout.trim()
}

export function gitRead(cwd,args){
  const r=runProcess('git',args,{cwd,timeoutMs:60000,env:cleanChildEnv({GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0'})})
  return {status:r.status,stdout:r.stdout.trim(),stderr:r.stderr}
}

export async function freePort(){
  const s=createServer()
  s.listen(0,'127.0.0.1')
  await new Promise(r=>s.once('listening',r))
  const p=s.address().port
  await new Promise(r=>s.close(r))
  return p
}

export function parseTapSummary(text){
  const pick=k=>{
    const m=new RegExp('(?:^|\\n)(?:#|ℹ)\\s*'+k+'\\s+(\\d+)').exec(text)
    return m?Number(m[1]):null
  }
  return {tests:pick('tests'),pass:pick('pass'),fail:pick('fail'),skipped:pick('skipped'),cancelled:pick('cancelled')}
}

// Parses real TAP output into per-test pass/fail/skip by exact test name.
export function parseTapByName(text){
  const pass=new Set(),fail=new Set(),skip=new Set()
  for(const line of String(text).split(/\r?\n/)){
    const m=/^(ok|not ok)\s+\d+\s+-\s+(.+?)\s*$/.exec(line.trim())
    if(!m)continue
    const name=m[2]
    if(/#\s*SKIP\b/i.test(name)){skip.add(name.replace(/\s*#\s*SKIP\b.*$/i,'').trim());continue}
    if(m[1]==='ok')pass.add(name);else fail.add(name)
  }
  return {pass:[...pass],fail:[...fail],skip:[...skip]}
}

export function makeRef(id,label,origin='c12-local-verifier'){
  return {refId:id,kind:'report',label:label||id,digest:sha256(String(id)),mediaType:'text/plain',origin}
}

export async function httpCall(origin,method,path,opts={}){
  const headers={origin,connection:'close',...(opts.headers||{})}
  if(opts.cookie)headers.cookie=opts.cookie
  if(opts.csrf)headers['x-csrf-token']=opts.csrf
  let body
  if(opts.body!==undefined){headers['content-type']='application/json';body=JSON.stringify(opts.body)}
  const timeoutMs=opts.timeoutMs||30000
  try{
    const r=await fetch(origin+path,{method,headers,body,signal:AbortSignal.timeout(timeoutMs),redirect:'manual'})
    const raw=await r.text()
    let parsed=null
    try{parsed=raw?JSON.parse(raw):null}catch{parsed=raw}
    return {status:r.status,body:parsed,raw,headers:Object.fromEntries(r.headers.entries())}
  }catch(e){
    return {status:0,body:null,raw:'',error:String(e?.cause?.code||e?.message||e)}
  }
}

export async function loginHttp(origin,name,password,firstRun=false){
  const r=await httpCall(origin,'POST','/api/v1/session',{body:firstRun?{name,password,firstRun:true}:{name,password},headers:{'content-type':'application/json'}})
  const setCookie=r.headers['set-cookie']||''
  const cookie=setCookie.split(';')[0]||''
  const csrf=r.body?.session?.csrfToken||''
  return {status:r.status,cookie,csrf,accountId:r.body?.session?.accountId||null,body:r.body}
}

export function authedClient(session){
  const origin=session.origin
  return {
    origin,cookie:session.cookie,csrf:session.csrf,
    get:(path,opts={})=>httpCall(origin,'GET',path,{...opts,cookie:opts.cookie??session.cookie}),
    post:(path,body,opts={})=>httpCall(origin,'POST',path,{...opts,body,cookie:opts.cookie??session.cookie,csrf:opts.csrf??session.csrf}),
  }
}

export async function runPython(scriptPath,args=[],env={},opts={}){
  const r=await new Promise((resolve)=>{
    const child=spawn('python',['-B',scriptPath,...args],{
      cwd:opts.cwd||REPO_ROOT,
      env:{...process.env,PYTHONIOENCODING:'utf-8',PYTHONUTF8:'1',CHROMIUM_PATH:CHROME,...env},
      stdio:['ignore','pipe','pipe'],
      windowsHide:true,
    })
    let out='',err='',done=false
    child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8')
    child.stdout.on('data',d=>{out=(out+d).slice(-16*1024*1024)})
    child.stderr.on('data',d=>{err=(err+d).slice(-16*1024*1024)})
    const timer=setTimeout(()=>{if(!done){done=true;try{child.kill('SIGKILL')}catch{};resolve({status:-1,signal:'SIGKILL',error:'PY_TIMEOUT',stdout:out,stderr:err})}},opts.timeoutMs||240000)
    child.on('error',e=>{if(!done){done=true;clearTimeout(timer);resolve({status:-1,signal:null,error:String(e.message),stdout:out,stderr:err})}})
    child.on('exit',(code,signal)=>{if(!done){done=true;clearTimeout(timer);resolve({status:code,signal:signal||null,error:null,stdout:out,stderr:err})}})
  })
  return r
}

export function refToFileUrl(p){return pathToFileURL(isAbsolute(p)?p:join(REPO_ROOT,p)).href}
export function fileExists(p){return existsSync(p)}

export async function runBrowserScenario(name,cfg,workDir,evidenceDir,opts={}){
  const wdir=join(workDir,'browser-runs')
  const edir=join(evidenceDir,'browser')
  ensureDir(wdir);ensureDir(edir)
  const cfgPath=join(wdir,name+'.config.json')
  const rawResultPath=join(wdir,name+'.result.json')
  writeFileSync(cfgPath,JSON.stringify({...cfg,scenario:name,resultPath:rawResultPath},null,2),'utf8')
  const script=join(JOURNEY_DIR,'browser_suite.py')
  const r=await runPython(script,[cfgPath],{CHROMIUM_PATH:cfg.chromium||CHROME},{timeoutMs:opts.timeoutMs||300000,cwd:REPO_ROOT})
  let result=null
  try{if(existsSync(rawResultPath))result=JSON.parse(readFileSync(rawResultPath,'utf8'))}catch{}
  const extra=cfg.creds?.password?[cfg.creds.password]:[]
  writeText(join(edir,name+'.stdout.log'),r.stdout,extra)
  writeText(join(edir,name+'.stderr.log'),r.stderr,extra)
  if(result)writeJson(join(edir,name+'.result.json'),result,extra)
  return {
    scenario:name,exitCode:r.status,signal:r.signal,error:r.error,durationMs:r.durationMs,
    result,stdoutTail:r.stdout.slice(-800),stderrTail:r.stderr.slice(-1200),
    evidencePaths:[
      `browser/${name}.result.json`,
      `browser/${name}.stdout.log`,
      `browser/${name}.stderr.log`,
    ],
  }
}
