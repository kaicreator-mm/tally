// Real OS process identity and controlled-tree inspection for the R11 worker port.
// Linux uses /proc (pid, ppid, process group/session and start time); Windows uses a bounded
// persistent PowerShell CIM reader with one-shot fallback. Each scan is a real OS snapshot.
import {execFile,spawn,type ChildProcess} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {readdir} from 'node:fs/promises'
import {promisify} from 'node:util'

export type ProcessEntry={pid:number,ppid:number,pgid:number|null,sid:number|null,birth:number}
export type ProcessSnapshot={capturedAt:number,entries:ProcessEntry[],byPid:Map<number,ProcessEntry>}
export type TreeMember={pid:number,birth:string}
export type TreeView={root:TreeMember|null,members:TreeMember[],orphans:TreeMember[]}
const execFileAsync=promisify(execFile)
export const birthToleranceMs=2500
export const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))
let pendingSnapshot:Promise<ProcessSnapshot>|null=null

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
type HelperQuery={resolve:(items:WinProcess[])=>void,reject:(error:Error)=>void,timer:NodeJS.Timeout,settled:boolean}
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
function stopWindowsHelper(){
 const state=windowsHelper
 windowsHelper=null
 if(!state){return}
 state.closed=true
 for(const item of state.pending){
  clearTimeout(item.timer)
  if(!item.settled){item.settled=true;item.reject(Error('PS_HELPER_CLOSED'))}
 }
 state.pending=[]
 try{state.proc.stdin?.end('QUIT\n')}catch{}
 try{state.proc.kill()}catch{}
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
  state.buffer+=String(chunk)
  let newline=-1
  while((newline=state.buffer.indexOf('\n'))>=0){
   const line=state.buffer.slice(0,newline).replace(/\r$/,'')
   state.buffer=state.buffer.slice(newline+1)
   if(!line)continue
   const item=state.pending.shift()
   if(!item)continue
   clearTimeout(item.timer)
   if(item.settled)continue
   item.settled=true
   if(line.startsWith('OK ')){
    try{
     const raw=JSON.parse(line.slice(3)) as WinProcess[]|WinProcess|null
     const list=raw===null?[]:Array.isArray(raw)?raw:[raw]
     item.resolve(list)
    }catch(error){item.reject(error instanceof Error?error:Error('PS_HELPER_PARSE'))}
   }else{
    item.reject(Error('PS_HELPER_'+line.slice(0,120)))
    stopWindowsHelper()
   }
  }
 })
 proc.stderr?.on('data',()=>{})
 const fail=(error:Error)=>{
  if(state.closed)return
  state.closed=true
  if(windowsHelper===state)windowsHelper=null
  for(const item of state.pending){
   clearTimeout(item.timer)
   if(!item.settled){item.settled=true;item.reject(error)}
  }
  state.pending=[]
 }
 proc.on('error',error=>fail(error))
 proc.on('close',()=>fail(Error('PS_HELPER_CLOSED')))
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
function windowsQuery():Promise<WinProcess[]>{
 let state:HelperState
 try{state=ensureWindowsHelper()}catch(error){return Promise.reject(error)}
 return new Promise((resolve,reject)=>{
  const item:HelperQuery={resolve,reject,timer:setTimeout(()=>{},1),settled:false}
  item.timer=setTimeout(()=>{
   if(item.settled)return
   item.settled=true
   reject(Error('PS_HELPER_TIMEOUT'))
   try{state.proc.kill()}catch{}
  },15000)
  state.pending.push(item)
  try{state.proc.stdin?.write('SNAP\n')}catch(error){
   clearTimeout(item.timer)
   if(!item.settled){item.settled=true;reject(error instanceof Error?error:Error('PS_HELPER_WRITE'))}
  }
 })
}
function parseWindows(list:WinProcess[]):ProcessEntry[]{
 return list.filter(item=>Number.isSafeInteger(item.ProcessId)&&item.ProcessId>0).map(item=>({
  pid:item.ProcessId,ppid:Number.isSafeInteger(item.ParentProcessId)?item.ParentProcessId:0,
  pgid:null,sid:null,birth:typeof item.Birth==='number'&&Number.isFinite(item.Birth)?Math.round(item.Birth):0,
 }))
}
async function listWindowsOneShot():Promise<ProcessEntry[]>{
 let last:unknown
 for(let attempt=0;attempt<2;attempt++){
  try{
   const {stdout}=await execFileAsync('powershell.exe',['-NoProfile','-NonInteractive','-Command',WINDOWS_SCAN_ONESHOT],
    {timeout:15000,windowsHide:true,maxBuffer:8*1024*1024})
   const parsed=JSON.parse(String(stdout).trim()||'[]') as WinProcess[]|WinProcess
   const list=Array.isArray(parsed)?parsed:[parsed]
   if(!Array.isArray(list))throw Error('PROC_SCAN_FAILED')
   return parseWindows(list)
  }catch(error){last=error}
 }
 throw last instanceof Error?last:Error('PROC_SCAN_FAILED')
}
async function listWindows():Promise<ProcessEntry[]>{
 try{
  const entries=parseWindows(await windowsQuery())
  if(!entries.length)throw Error('PROC_SCAN_EMPTY')
  return entries
 }catch{
  return listWindowsOneShot()
 }
}
async function scanProcesses():Promise<ProcessEntry[]>{
 if(process.platform==='linux')return listLinux()
 if(process.platform==='win32')return listWindows()
 throw Error('PROC_SCAN_UNSUPPORTED')
}
// One real OS snapshot can be captured once and reused for members/orphans/exit checks in
// the same logical round. Concurrent callers in the same tick share the in-flight scan; a
// completed snapshot is never reused across later operations unless the caller passes it.
export async function processSnapshot(options:{fresh?:boolean}={}):Promise<ProcessSnapshot>{
 if(!options.fresh&&pendingSnapshot)return pendingSnapshot
 const run=(async()=>{
  const entries=await scanProcesses()
  return {capturedAt:Date.now(),entries,byPid:new Map(entries.map(entry=>[entry.pid,entry]))}
 })()
 pendingSnapshot=run
 try{return await run}finally{if(pendingSnapshot===run)pendingSnapshot=null}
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
export async function treeOf(rootPid:number,expectedBirth?:string|null,source?:ProcessSnapshot|ProcessEntry[]):Promise<TreeView>{
 const snapshot=source?null:await processSnapshot()
 const entries=source?(Array.isArray(source)?source:source.entries):snapshot!.entries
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
export async function killControlledTree(rootPid:number,expectedBirth:string|null|undefined,timeoutMs=5000,initial?:ProcessSnapshot):Promise<{killed:number[],remaining:number[]}>{
 const killed=new Set<number>()
 const end=Date.now()+timeoutMs
 let remaining:number[]=[]
 let pending:ProcessSnapshot|undefined=initial
 for(let round=0;round<40&&Date.now()<end;round++){
  const snapshot=pending??await processSnapshot({fresh:true})
  pending=undefined
  const {root,controlled,rootReused}=controlledEntries(snapshot.entries,rootPid,expectedBirth)
  if(rootReused||controlled.length===0){remaining=[];break}
  const targets=controlled.filter(entry=>entry.pid!==rootPid).sort((a,b)=>b.pid-a.pid)
  if(root)targets.push(root)
  if(!targets.length){remaining=[];break}
  for(const entry of targets){
   if(entry.pid<=1||entry.pid===process.pid)continue
   try{process.kill(entry.pid,'SIGKILL');killed.add(entry.pid)}catch(error){
    if((error as NodeJS.ErrnoException).code==='ESRCH')killed.add(entry.pid)
   }
  }
  remaining=controlled.filter(entry=>entry.pid!==process.pid).map(entry=>entry.pid)
  await sleep(40)
 }
 return {killed:[...killed],remaining}
}
