// Read-only observation. Do not collect arguments, environment or credentials.
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {join} from 'node:path'
const run=promisify(execFile)
type Observation={name:string,pid:number,parent:number,start:string}
export function instances(rows:Observation[]){
 const unique=new Map<number,{agent:string,pid:number,parent:number,start:string}>()
 for(const {name,pid,parent,start} of rows){
  const agent=name.toLowerCase().replace(/\.exe$/,'')
  if(!['codex','zcode'].includes(agent)||!Number.isSafeInteger(pid)||pid<=0||!start)continue
  unique.set(pid,{agent,pid,parent,start})
 }
 return [...unique.values()].filter(r=>unique.get(r.parent)?.agent!==r.agent)
  .map(({agent,pid,start})=>({id:pid+'@'+start,agent,pid,start,managed:false as const}))
}
export async function observe(){
 const options={timeout:4500,maxBuffer:1024*1024,windowsHide:true,encoding:'utf8' as const}
 if(process.platform==='win32'){
  const shell=join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
  const query=`$ErrorActionPreference='Stop';$rows=@(Get-CimInstance Win32_Process -Filter "Name='codex.exe' OR Name='zcode.exe'" | ForEach-Object { [PSCustomObject]@{name=$_.Name;pid=$_.ProcessId;parent=$_.ParentProcessId;start=$_.CreationDate.ToUniversalTime().ToString('o')} });ConvertTo-Json -InputObject $rows -Compress`
  const {stdout}=await run(shell,['-NoProfile','-NonInteractive','-Command',query],options)
  return instances(JSON.parse(stdout))
 }
 if(process.platform!=='linux')throw Error('UNAVAILABLE')
 const {stdout}=await run('/bin/ps',['-e','-o','pid=,ppid=,lstart=,comm='],{...options,env:{LC_ALL:'C',TZ:'UTC'}})
 return instances(stdout.split('\n').flatMap(line=>{
  const parts=line.trim().split(/\s+/)
  if(parts.length!==8)return []
  const at=Date.parse(parts.slice(2,7).join(' ')+' UTC')
  return [{name:parts[7]!,pid:Number(parts[0]),parent:Number(parts[1]),start:Number.isFinite(at)?new Date(at).toISOString():''}]
 }))
}
export function processMonitor(probe=observe){
 let pending:Promise<Awaited<ReturnType<typeof probe>>>|undefined
 return async()=>{
  try{
   pending??=probe().finally(()=>{pending=undefined})
   return {status:'observed',rows:await pending}
  }catch{return {status:'unavailable',rows:[]}}
 }
}
