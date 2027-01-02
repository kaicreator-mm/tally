// Real OS process identity and controlled-tree inspection for the R11 worker port.
// Linux uses /proc (pid, ppid, process group/session and start time); Windows uses CIM.
import {execFile} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {readdir} from 'node:fs/promises'
import {promisify} from 'node:util'

export type ProcessEntry={pid:number,ppid:number,pgid:number|null,sid:number|null,birth:number}
export type TreeMember={pid:number,birth:string}
export type TreeView={root:TreeMember|null,members:TreeMember[],orphans:TreeMember[]}
const execFileAsync=promisify(execFile)
export const birthToleranceMs=2500
export const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))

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
async function listWindows():Promise<ProcessEntry[]>{
 const script='$items = @(Get-CimInstance Win32_Process | ForEach-Object { $b = $null; if ($_.CreationDate) { $b = [DateTimeOffset]::new($_.CreationDate.ToUniversalTime()).ToUnixTimeMilliseconds() }; [pscustomobject]@{ProcessId=[int]$_.ProcessId; ParentProcessId=[int]$_.ParentProcessId; Birth=$b} }); $items | ConvertTo-Json -Compress -Depth 3'
 let last:unknown
 for(let attempt=0;attempt<2;attempt++){
  try{
   const {stdout}=await execFileAsync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {timeout:15000,windowsHide:true,maxBuffer:8*1024*1024})
   const parsed=JSON.parse(String(stdout).trim()||'[]') as WinProcess[]|WinProcess
   const list=Array.isArray(parsed)?parsed:[parsed]
   if(!Array.isArray(list))throw Error('PROC_SCAN_FAILED')
   return list.filter(item=>Number.isSafeInteger(item.ProcessId)&&item.ProcessId>0).map(item=>({
    pid:item.ProcessId,ppid:Number.isSafeInteger(item.ParentProcessId)?item.ParentProcessId:0,
    pgid:null,sid:null,birth:typeof item.Birth==='number'&&Number.isFinite(item.Birth)?Math.round(item.Birth):0,
   }))
  }catch(error){last=error}
 }
 throw last instanceof Error?last:Error('PROC_SCAN_FAILED')
}
export async function listProcesses():Promise<ProcessEntry[]>{
 if(process.platform==='linux')return listLinux()
 if(process.platform==='win32')return listWindows()
 throw Error('PROC_SCAN_UNSUPPORTED')
}
export async function osBirthMs(pid:number):Promise<number|null>{
 if(!Number.isSafeInteger(pid)||pid<=0)return null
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
export async function treeOf(rootPid:number,expectedBirth?:string|null,list?:ProcessEntry[]):Promise<TreeView>{
 const entries=list??await listProcesses()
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
export async function killControlledTree(rootPid:number,expectedBirth:string|null|undefined,timeoutMs=5000):Promise<{killed:number[],remaining:number[]}>{
 const killed=new Set<number>()
 const end=Date.now()+timeoutMs
 for(let round=0;round<40&&Date.now()<end;round++){
  const entries=await listProcesses()
  const {root,controlled,rootReused}=controlledEntries(entries,rootPid,expectedBirth)
  if(rootReused||controlled.length===0)break
  const targets=controlled.filter(entry=>entry.pid!==rootPid).sort((a,b)=>b.pid-a.pid)
  if(root)targets.push(root)
  if(!targets.length)break
  for(const entry of targets){
   if(entry.pid<=1||entry.pid===process.pid)continue
   try{process.kill(entry.pid,'SIGKILL');killed.add(entry.pid)}catch(error){
    if((error as NodeJS.ErrnoException).code==='ESRCH')killed.add(entry.pid)
   }
  }
  await sleep(40)
 }
 const remaining=await (async()=>{
  const entries=await listProcesses()
  const {controlled}=controlledEntries(entries,rootPid,expectedBirth)
  return controlled.filter(entry=>entry.pid!==process.pid).map(entry=>entry.pid)
 })()
 return {killed:[...killed],remaining}
}
export function birthMatchesEntry(entry:ProcessEntry|null,birth:string|null|undefined):boolean{
 return !!entry&&(birth===null||birth===undefined?true:matchesBirth(entry.birth,birth))
}
