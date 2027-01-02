// Real OS process identity and controlled-tree inspection for the R11 worker port.
// Linux uses /proc (pid, ppid, process group/session and start time); Windows uses a bounded
// persistent PowerShell CIM reader with one-shot fallback. Every processSnapshot() call captures
// a new real OS snapshot; completed or in-flight snapshots are never shared across independent
// operations or safety decisions.
import {execFile,spawn,type ChildProcess} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {readdir} from 'node:fs/promises'
import {promisify} from 'node:util'

export type ProcessEntry={pid:number,ppid:number,pgid:number|null,sid:number|null,birth:number}
export type ProcessSnapshot={capturedAt:number,generation:number,entries:ProcessEntry[],byPid:Map<number,ProcessEntry>}
export type TreeMember={pid:number,birth:string}
export type TreeView={root:TreeMember|null,members:TreeMember[],orphans:TreeMember[]}
export type TreeRootState='matched'|'missing'|'reused'|'unverified'
export type TreeAssessment={view:TreeView,rootState:TreeRootState}
export type ProcessScanProvider=(next:()=>Promise<ProcessEntry[]>)=>Promise<ProcessEntry[]>
export type ProcessSnapshotOptions={fresh?:boolean,timeoutMs?:number,helperTimeoutMs?:number}
const execFileAsync=promisify(execFile)
export const birthToleranceMs=2500
export const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))
const defaultScanTimeoutMs=30000
const helperQueryTimeoutMs=15000
const snapshotCaptureGraceMs=250
let snapshotGeneration=0
let scanProvider:ProcessScanProvider|null=null
// Test-only injection seam so C01 regressions can supply deterministic process tables/delays
// while the production path still reads the real OS table. Production code never sets this.
export function setProcessScanProviderForTest(provider:ProcessScanProvider|null):void{scanProvider=provider}

export function processAlive(pid:number):boolean{
 if(process.platform==='linux'){
  try{
   const stat=readFileSync(`/proc/${pid}/stat`,'utf8')
   const close=stat.lastIndexOf(')')
   if(close<0)return false
   const state=stat.slice(close+2,close+3)
   return state!=='Z'&&state!=='X'
  }catch{return false}
 }
 try{process.kill(pid,0);return true}catch(error){return (error as NodeJS.ErrnoException).code==='EPERM'}
}
export function birthNumber(birth:unknown):number|null{
 if(typeof birth!=='string'||!/^[0-9]{10,16}$/.test(birth))return null
 const value=Number(birth)
 return Number.isSafeInteger(value)?value:null
}
function linuxStat(text:string):{state:string,rest:string[]}|null{
 const close=text.lastIndexOf(')')
 if(close<0)return null
 const rest=text.slice(close+2).trim().split(/\s+/)
 return rest.length>20?{state:rest[0]??'',rest}:null
}
async function linuxBtime():Promise<number>{
 const clock=await readFile('/proc/stat','utf8')
 const match=/^btime\s+(\d+)/m.exec(clock)
 if(!match)throw Error('PROC_SCAN_FAILED')
 return Number(match[1])
}
async function linuxProcess(pid:number,btime:number):Promise<ProcessEntry|null>{
 try{
  const parsed=linuxStat(await readFile(`/proc/${pid}/stat`,'utf8'))
  if(!parsed||parsed.state==='Z'||parsed.state==='X')return null
  const ppid=Number(parsed.rest[1]),pgid=Number(parsed.rest[2]),sid=Number(parsed.rest[3]),ticks=Number(parsed.rest[19])
  if(!Number.isFinite(ppid)||!Number.isFinite(ticks))return null
  return {pid,ppid,pgid:Number.isFinite(pgid)?pgid:null,sid:Number.isFinite(sid)?sid:null,
   birth:btime*1000+Math.round(ticks*10)}
 }catch{return null}
}
async function listLinux():Promise<ProcessEntry[]>{
 const btime=await linuxBtime()
 const names=await readdir('/proc')
 const entries:ProcessEntry[]=[]
 for(const name of names){
  if(!/^[1-9][0-9]*$/.test(name))continue
  const entry=await linuxProcess(Number(name),btime)
  if(entry)entries.push(entry)
 }
 return entries
}
type WinProcess={ProcessId:number,ParentProcessId:number,Birth:number|null}
type HelperQuery={resolve:(items:WinProcess[])=>void,reject:(error:Error)=>void,timer:NodeJS.Timeout|undefined,settled:boolean}
type HelperState={proc:ChildProcess,pending:HelperQuery[],buffer:string,closed:boolean}
const WINDOWS_SCAN_SCRIPT=[
 "$ErrorActionPreference='Stop'",
 "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)",
 "while (($line = [Console]::In.ReadLine()) -ne $null) {",
 " if ($line -eq 'QUIT') { break }",
 " try {",
 "  $items = @(Get-CimInstance Win32_Process | ForEach-Object { $b = $null; if ($_.CreationDate) { $b = [DateTimeOffset]::new($_.CreationDate.ToUniversalTime()).ToUnixTimeMilliseconds() }; [pscustomobject]@{ProcessId=[int]$_.ProcessId; ParentProcessId=[int]$_.ParentProcessId; Birth=$b} })",
 "  [Console]::Out.WriteLine('OK ' + ($items | ConvertTo-Json -Compress -Depth 3))",
 "  [Console]::Out.Flush()",
 " } catch {",
 "  [Console]::Out.WriteLine('ERR ' + $_.Exception.Message)",
 "  [Console]::Out.Flush()",
 " }",
 "}",
].join('\n')
const WINDOWS_SCAN_ENCODED=Buffer.from(WINDOWS_SCAN_SCRIPT,'utf16le').toString('base64')
const WINDOWS_SCAN_ONESHOT='$items = @(Get-CimInstance Win32_Process | ForEach-Object { $b = $null; if ($_.CreationDate) { $b = [DateTimeOffset]::new($_.CreationDate.ToUniversalTime()).ToUnixTimeMilliseconds() }; [pscustomobject]@{ProcessId=[int]$_.ProcessId; ParentProcessId=[int]$_.ParentProcessId; Birth=$b} }); $items | ConvertTo-Json -Compress -Depth 3'
let windowsHelper:HelperState|null=null
function closeWindowsHelper(state:HelperState,error:Error){
 if(state.closed)return
 state.closed=true
 if(windowsHelper===state)windowsHelper=null
 for(const item of state.pending){
  if(item.timer)clearTimeout(item.timer)
  if(!item.settled){item.settled=true;item.reject(error)}
 }
 state.pending=[]
 try{state.proc.stdin?.end('QUIT\n')}catch{}
 try{state.proc.kill()}catch{}
}
function stopWindowsHelper(){
 const state=windowsHelper
 if(state)closeWindowsHelper(state,Error('PS_HELPER_CLOSED'))
}
if(process.platform==='win32')process.once('exit',stopWindowsHelper)
function ensureWindowsHelper():HelperState{
 if(windowsHelper&&!windowsHelper.closed&&windowsHelper.proc.exitCode===null)return windowsHelper
 const proc=spawn('powershell.exe',['-NoProfile','-NoLogo','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand',WINDOWS_SCAN_ENCODED],
  {windowsHide:true,stdio:['pipe','pipe','pipe']})
 const state:HelperState={proc,pending:[],buffer:'',closed:false}
 windowsHelper=state
 proc.stdout?.setEncoding('utf8')
 proc.stdout?.on('data',chunk=>{
  if(state.closed)return
  state.buffer+=String(chunk)
  let newline=-1
  while((newline=state.buffer.indexOf('\n'))>=0){
   const line=state.buffer.slice(0,newline).replace(/\r$/,'')
   state.buffer=state.buffer.slice(newline+1)
   if(!line)continue
   const item=state.pending.shift()
   if(!item)continue
   if(item.timer)clearTimeout(item.timer)
   if(item.settled)continue
   item.settled=true
   if(line.startsWith('OK ')){
    const payload=line.slice(3).trim()
    if(!payload){item.reject(Error('PS_HELPER_EMPTY'));continue}
    try{
     const raw=JSON.parse(payload) as WinProcess[]|WinProcess|null
     const list=raw===null?[]:Array.isArray(raw)?raw:[raw]
     item.resolve(list)
    }catch(error){item.reject(error instanceof Error?error:Error('PS_HELPER_PARSE'))}
   }else{
    item.reject(Error('PS_HELPER_'+line.slice(0,120)))
    closeWindowsHelper(state,Error('PS_HELPER_CLOSED'))
   }
  }
 })
 proc.stderr?.on('data',()=>{})
 proc.on('error',error=>closeWindowsHelper(state,error))
 proc.on('close',()=>closeWindowsHelper(state,Error('PS_HELPER_CLOSED')))
 // Unref the helper and its pipes so it never keeps the Host test process alive; the exit
 // handler closes it explicitly and EOF on stdin closes it if the Host is killed.
 const unrefStream=(stream:unknown)=>{
  const unref=(stream as {unref?:()=>void}|null)?.unref
  if(typeof unref==='function')unref.call(stream)
 }
 unrefStream(proc.stdin)
 unrefStream(proc.stdout)
 unrefStream(proc.stderr)
 proc.unref()
 return state
}
function windowsQuery(deadline:number,helperTimeoutMs:number):Promise<WinProcess[]>{
 let state:HelperState
 try{state=ensureWindowsHelper()}catch(error){return Promise.reject(error)}
 const remaining=deadline-Date.now()
 if(remaining<=0)return Promise.reject(Error('PS_HELPER_TIMEOUT'))
 const budget=Math.max(1,Math.min(helperTimeoutMs,remaining))
 return new Promise((resolve,reject)=>{
  if(state.closed||state.proc.exitCode!==null){reject(Error('PS_HELPER_CLOSED'));return}
  const item:HelperQuery={resolve,reject,timer:undefined,settled:false}
  item.timer=setTimeout(()=>{
   if(item.settled)return
   item.settled=true
   const error=Error('PS_HELPER_TIMEOUT')
   reject(error)
   closeWindowsHelper(state,error)
  },budget)
  state.pending.push(item)
  try{state.proc.stdin?.write('SNAP\n')}catch(error){
   if(item.timer)clearTimeout(item.timer)
   if(!item.settled){item.settled=true;reject(error instanceof Error?error:Error('PS_HELPER_WRITE'))}
   closeWindowsHelper(state,Error('PS_HELPER_CLOSED'))
  }
 })
}
function parseWindows(list:WinProcess[]):ProcessEntry[]{
 return list.filter(item=>item&&typeof item==='object'&&Number.isSafeInteger(item.ProcessId)&&item.ProcessId>0).map(item=>({
  pid:item.ProcessId,ppid:Number.isSafeInteger(item.ParentProcessId)?item.ParentProcessId:0,
  pgid:null,sid:null,birth:typeof item.Birth==='number'&&Number.isFinite(item.Birth)?Math.round(item.Birth):0,
 }))
}
export function parseWindowsProcessOutput(text:string):ProcessEntry[]{
 const trimmed=String(text??'').trim()
 if(!trimmed)throw Error('PROC_SCAN_EMPTY')
 let parsed:unknown
 try{parsed=JSON.parse(trimmed)}catch{throw Error('PROC_SCAN_PARSE')}
 if(parsed===null)throw Error('PROC_SCAN_EMPTY')
 if(typeof parsed!=='object')throw Error('PROC_SCAN_FAILED')
 const list=Array.isArray(parsed)?parsed:[parsed]
 if(!list.length)throw Error('PROC_SCAN_EMPTY')
 const entries=parseWindows(list as WinProcess[])
 if(!entries.length)throw Error('PROC_SCAN_EMPTY')
 return entries
}
async function listWindowsOneShot(deadline:number):Promise<ProcessEntry[]>{
 let last:unknown=Error('PROC_SCAN_FAILED')
 for(let attempt=0;attempt<2;attempt++){
  const remaining=deadline-Date.now()
  if(remaining<=0){last=Error('PROC_SCAN_TIMEOUT');break}
  try{
   const {stdout}=await execFileAsync('powershell.exe',['-NoProfile','-NonInteractive','-Command',WINDOWS_SCAN_ONESHOT],
    {timeout:Math.max(1,Math.min(15000,remaining)),windowsHide:true,maxBuffer:8*1024*1024})
   return parseWindowsProcessOutput(String(stdout))
  }catch(error){last=error}
 }
 throw last instanceof Error?last:Error('PROC_SCAN_FAILED')
}
async function listWindows(deadline:number,helperTimeoutMs:number):Promise<ProcessEntry[]>{
 if(deadline-Date.now()<=0)throw Error('PROC_SCAN_TIMEOUT')
 let helperError:unknown
 try{
  const entries=parseWindows(await windowsQuery(deadline,helperTimeoutMs))
  if(entries.length)return entries
  helperError=Error('PROC_SCAN_EMPTY')
 }catch(error){helperError=error}
 if(deadline-Date.now()<=0)throw Error('PROC_SCAN_TIMEOUT')
 // A timed-out helper already consumed its bounded budget: fail closed instead of cascading
 // into another PowerShell one-shot startup. Fast helper failures still use the fallback.
 if(helperError instanceof Error&&(helperError.message==='PS_HELPER_TIMEOUT'||helperError.message==='PROC_SCAN_TIMEOUT'))throw Error('PROC_SCAN_TIMEOUT')
 return listWindowsOneShot(deadline)
}
async function scanProcesses(deadline:number,helperTimeoutMs:number):Promise<ProcessEntry[]>{
 const base=async():Promise<ProcessEntry[]>=>{
  let entries:ProcessEntry[]
  if(process.platform==='linux')entries=await listLinux()
  else if(process.platform==='win32')entries=await listWindows(deadline,helperTimeoutMs)
  else throw Error('PROC_SCAN_UNSUPPORTED')
  if(!entries.length)throw Error('PROC_SCAN_EMPTY')
  return entries
 }
 if(!scanProvider)return base()
 const entries=await scanProvider(base)
 if(!Array.isArray(entries)||!entries.length)throw Error('PROC_SCAN_EMPTY')
 return entries
}
async function withDeadline<T>(work:Promise<T>,deadline:number):Promise<T>{
 let timer:NodeJS.Timeout|undefined
 try{
  return await Promise.race([
   work,
   new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('PROC_SCAN_TIMEOUT')),Math.max(1,deadline-Date.now()))}),
  ])
 }finally{if(timer)clearTimeout(timer)}
}
// Every call captures a new OS snapshot. `fresh:false` is rejected because non-fresh shared
// snapshots are unsafe for exit/orphan/lease decisions; callers reuse one snapshot only inside a
// single logical round by passing it explicitly.
export async function processSnapshot(options:ProcessSnapshotOptions={}):Promise<ProcessSnapshot>{
 if(options.fresh===false)throw Error('PROC_SNAPSHOT_MUST_BE_FRESH')
 const timeoutMs=options.timeoutMs??defaultScanTimeoutMs
 if(!Number.isFinite(timeoutMs)||timeoutMs<=0)throw Error('PROC_SCAN_TIMEOUT')
 const helperTimeoutMs=options.helperTimeoutMs??helperQueryTimeoutMs
 if(!Number.isFinite(helperTimeoutMs)||helperTimeoutMs<=0)throw Error('PS_HELPER_TIMEOUT')
 const deadline=Date.now()+Math.floor(timeoutMs)
 const work=scanProcesses(deadline,Math.floor(helperTimeoutMs))
 const entries=scanProvider?await withDeadline(work,deadline):await withDeadline(work,deadline+snapshotCaptureGraceMs)
 return {capturedAt:Date.now(),generation:++snapshotGeneration,entries,byPid:new Map(entries.map(entry=>[entry.pid,entry]))}
}
export async function listProcesses(source?:ProcessSnapshot|ProcessEntry[]):Promise<ProcessEntry[]>{
 if(source)return Array.isArray(source)?source:source.entries
 return (await processSnapshot()).entries
}
export function snapshotBirth(source:ProcessSnapshot|ProcessEntry[],pid:number):number|null{
 if(!Number.isSafeInteger(pid)||pid<=0)return null
 if(Array.isArray(source)){
  const entry=source.find(item=>item.pid===pid)
  return entry&&entry.birth>0?entry.birth:null
 }
 const entry=source.byPid.get(pid)
 return entry&&entry.birth>0?entry.birth:null
}
export async function osBirthMs(pid:number,source?:ProcessSnapshot|ProcessEntry[]):Promise<number|null>{
 if(!Number.isSafeInteger(pid)||pid<=0)return null
 if(source)return snapshotBirth(source,pid)
 if(process.platform==='linux'){
  let btime:number
  try{btime=await linuxBtime()}catch{return null}
  const entry=await linuxProcess(pid,btime)
  return entry?entry.birth:null
 }
 if(process.platform==='win32'){
  try{
   const {stdout}=await execFileAsync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    `$p = Get-Process -Id ${pid} -ErrorAction Stop; [DateTimeOffset]::new($p.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds()`],
    {timeout:8000,windowsHide:true,maxBuffer:4096})
   const ms=Number(String(stdout).trim())
   return Number.isSafeInteger(ms)?ms:null
  }catch{return null}
 }
 return null
}
export function matchesBirth(entryBirth:number,expectedBirth:string|null|undefined):boolean{
 const expected=birthNumber(expectedBirth)
 return expected!==null&&Math.abs(entryBirth-expected)<=birthToleranceMs
}
function controlledEntries(list:ProcessEntry[],rootPid:number,expectedBirth:string|null|undefined):{
 root:ProcessEntry|null,controlled:ProcessEntry[],rootReused:boolean
}{
 const byPid=new Map(list.map(entry=>[entry.pid,entry]))
 const rootEntry=byPid.get(rootPid)??null
 const rootOk=!!rootEntry&&(expectedBirth===null||expectedBirth===undefined?true:matchesBirth(rootEntry.birth,expectedBirth))
 if(rootEntry&&!rootOk)return {root:null,controlled:[],rootReused:true}
 const controlled=new Map<number,ProcessEntry>()
 if(rootEntry)controlled.set(rootEntry.pid,rootEntry)
 const children=new Map<number,number[]>()
 for(const entry of list){
  const bucket=children.get(entry.ppid)
  if(bucket)bucket.push(entry.pid)
  else children.set(entry.ppid,[entry.pid])
 }
 const stack=[rootPid]
 while(stack.length){
  const parent=stack.pop()!
  for(const child of children.get(parent)??[]){
   if(controlled.has(child))continue
   const entry=byPid.get(child)
   if(!entry)continue
   controlled.set(child,entry)
   stack.push(child)
  }
 }
 if(process.platform==='linux'){
  for(const entry of list){
   if(entry.pgid===rootPid||entry.sid===rootPid)controlled.set(entry.pid,entry)
  }
 }
 return {root:rootEntry&&rootOk?rootEntry:null,controlled:[...controlled.values()],rootReused:false}
}
function treeFromEntries(entries:ProcessEntry[],rootPid:number,expectedBirth?:string|null):TreeView{
 const {root,controlled}=controlledEntries(entries,rootPid,expectedBirth)
 const rootBirth=expectedBirth??(root?String(root.birth):null)
 const rootMember=root&&rootBirth?{pid:rootPid,birth:rootBirth}:null
 if(rootMember){
  const members=[rootMember,...controlled.filter(entry=>entry.pid!==rootPid)
   .map(entry=>({pid:entry.pid,birth:String(entry.birth)}))]
  return {root:rootMember,members,orphans:[]}
 }
 const orphans=controlled.filter(entry=>entry.pid!==rootPid).map(entry=>({pid:entry.pid,birth:String(entry.birth)}))
 return {root:null,members:[],orphans}
}
export function assessTree(source:ProcessSnapshot|ProcessEntry[],rootPid:number,expectedBirth?:string|null):TreeAssessment{
 const entries=Array.isArray(source)?source:source.entries
 const byPid=Array.isArray(source)?new Map(entries.map(entry=>[entry.pid,entry])):source.byPid
 const rootEntry=byPid.get(rootPid)??null
 let rootState:TreeRootState
 if(!rootEntry)rootState='missing'
 else if(!(rootEntry.birth>0))rootState='unverified'
 else if(expectedBirth===null||expectedBirth===undefined)rootState='matched'
 else{
  const expected=birthNumber(expectedBirth)
  if(expected===null)rootState='unverified'
  else if(Math.abs(rootEntry.birth-expected)<=birthToleranceMs)rootState='matched'
  else rootState='reused'
 }
 return {view:treeFromEntries(entries,rootPid,expectedBirth),rootState}
}
export async function treeOf(rootPid:number,expectedBirth?:string|null,source?:ProcessSnapshot|ProcessEntry[]):Promise<TreeView>{
 const entries=source?(Array.isArray(source)?source:source.entries):(await processSnapshot()).entries
 return treeFromEntries(entries,rootPid,expectedBirth)
}
function sameEntryBirth(a:number,b:number):boolean{
 return a>0&&b>0&&a===b
}
export async function killControlledTree(rootPid:number,expectedBirth:string|null|undefined,timeoutMs=5000):Promise<{killed:number[],remaining:number[]}>{
 const killed=new Set<number>()
 const end=Date.now()+timeoutMs
 let remaining:number[]=[rootPid]
 let confirmedEmpty=false
 for(let round=0;round<40;round++){
  const left=end-Date.now()
  if(left<=0)break
  // Every round, including round 0 after the cancel DB transaction, starts from a fresh scan.
  const snapshot=await processSnapshot({timeoutMs:left})
  const assessment=assessTree(snapshot,rootPid,expectedBirth)
  if(assessment.rootState==='reused'||assessment.rootState==='unverified')throw Error('PROC_ROOT_REUSED')
  if(assessment.view.root===null&&assessment.view.orphans.length===0){
   remaining=[]
   confirmedEmpty=true
   break
  }
  const {root,controlled}=controlledEntries(snapshot.entries,rootPid,expectedBirth)
  if(!controlled.length){
   remaining=[]
   confirmedEmpty=true
   break
  }
  const targets=controlled.filter(entry=>entry.pid!==rootPid).sort((a,b)=>b.pid-a.pid)
  if(root)targets.push(root)
  if(!targets.length)throw Error('PROC_KILL_TARGETS_MISSING')
  // Re-verify PID+OS birth with another fresh scan immediately before SIGKILL so a PID reused
  // between the round scan and kill is never killed.
  const confirmationLeft=end-Date.now()
  if(confirmationLeft<=0)throw Error('PROC_KILL_TIMEOUT')
  const confirmation=await processSnapshot({timeoutMs:confirmationLeft})
  const check=assessTree(confirmation,rootPid,expectedBirth)
  if(check.rootState==='reused'||check.rootState==='unverified')throw Error('PROC_ROOT_REUSED')
  if(assessment.rootState==='missing'&&check.rootState==='matched')throw Error('PROC_ROOT_REAPPEARED')
  for(const entry of targets){
   if(entry.pid<=1||entry.pid===process.pid)continue
   const current=confirmation.byPid.get(entry.pid)
   if(!current)continue
   if(!sameEntryBirth(current.birth,entry.birth))throw Error('PROC_TARGET_REUSED')
   if(entry.pid===rootPid&&check.rootState!=='matched')continue
   try{process.kill(entry.pid,'SIGKILL');killed.add(entry.pid)}catch(error){
    if((error as NodeJS.ErrnoException).code==='ESRCH')killed.add(entry.pid)
   }
  }
  remaining=controlled.filter(entry=>entry.pid!==process.pid).map(entry=>entry.pid)
  const wait=Math.min(40,Math.max(0,end-Date.now()))
  if(wait>0)await sleep(wait)
 }
 if(!confirmedEmpty)throw Error('PROC_KILL_UNCONFIRMED')
 return {killed:[...killed],remaining}
}
