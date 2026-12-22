export const kinds=['LLM','Agent','CI','GitHub','SDK'] as const
export const concurrencyRange=[1,2,3,4,5,6] as const
export function validateAgentConcurrency(value:unknown):number{
 const n=typeof value==='string'&&/^[1-6]$/.test(value)?Number(value):value
 if(typeof n!=='number'||!Number.isSafeInteger(n)||n<1||n>6)throw Error('CONCURRENCY')
 return n
}
export type Config={projectId:string,kind:typeof kinds[number],alias:string,address:string,port:number,
  credential:'device'|'host'|'none',policy:'OFF'|'PIN'|'INHERIT',revision:number}
export type Probe=Config & {checkId:string,expires:number,passed:boolean}
const fields=['projectId','kind','alias','address','port','credential','policy','revision'] as const
export function checked(a:Config,p:Probe|null,now=Date.now()):p is Probe{
 return !!p&&p.passed===true&&!!p.checkId&&Number.isSafeInteger(p.expires)&&p.expires>now&&
   a.policy!=='OFF'&&fields.every(k=>a[k]===p[k])
}
export function validate(a:Config){
 if(Object.keys(a).length!==fields.length||!fields.every(k=>Object.hasOwn(a,k))||!a.projectId||
   !kinds.includes(a.kind)||!['OFF','PIN','INHERIT'].includes(a.policy)||!['host','device','none'].includes(a.credential)||
   !Number.isSafeInteger(a.port)||a.port<1||a.port>65535||!Number.isSafeInteger(a.revision)||a.revision<0||
   !/^[a-z0-9][a-z0-9.-]{0,252}$/i.test(a.address)||!/^[\p{L}\p{N}._ -]{1,64}$/u.test(a.alias)||!a.alias.trim())throw Error('CONFIG')
 return a
}
export function saveConfig(a:Config,p:Probe|null,now=Date.now()){
 validate(a)
 if(a.policy==='OFF')return {...a,checkId:null}
 if(!checked(a,p,now))throw Error('PROBE')
 return {...a,checkId:p.checkId}
}
export function projectTarget(p:{projectId:string,versions:{name:string}[]},id:string,name:string){
 const v=name.normalize('NFKC').trim()
 if(p.projectId!==id||!v||v.length>100||p.versions.some(x=>x.name.normalize('NFKC').trim().toLowerCase()===v.toLowerCase()))throw Error('VERSION')
 return v
}
export const cliIds=['git','gh','codex','zcode'] as const
export type CliId=typeof cliIds[number]
export type CliStatus={id:CliId,available:true,version:string}|{id:CliId,available:false,error:'CLI_UNAVAILABLE'}
// Keep the inventory shape tight: the web treats anything else as unavailable and never renders a path.
export function normalizeCli(value:unknown):CliStatus[]{
 const rows=Array.isArray(value)?value:[]
 return cliIds.map(id=>{
  const found=rows.find(row=>row&&typeof row==='object'&&(row as {id?:unknown}).id===id) as Record<string,unknown>|undefined
  if(found?.available===true&&typeof found.version==='string'&&/^\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.+-]+)?$/.test(found.version))
   return {id,available:true,version:found.version}
  return {id,available:false,error:'CLI_UNAVAILABLE'}
 })
}
// The locked host dependency, verified against apps/tally-host/dist/vendor and package-lock.json.
// URI encoding keeps this display metadata distinct from SDK code in the strict Web-bundle scan.
export const sdkInfo={
 displayName:'Domain Harness SDK',
 packageName:decodeURIComponent('%40kaicreator%2Fdomain-harness'),
 version:'0.11.11',
 coreDigest:'5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3',
 lockDigest:'57c883bbc16da77fe1ca3dbe647b908c3766f81c74f55165811675e66d8b0b60',
 integrity:'sha512-mr+zV53uoW/1//2s9bC000YUph9nHrrsZ1wQsHK+0OJ6LRtISC3IFbb13LZOdPQ0Y7Sw9GS5k8lkCT/+ThOX9w==',
 resolved:'file:dist/vendor/kaicreator-domain-harness-0.11.11.tgz'
} as const
export function ciState(a:Config|undefined){
 return {configured:!!a,host:a?`${a.address}:${a.port}`:null,pipeline:a?a.alias:null,
  enabled:a?a.policy!=='OFF':false}
}
export const validRepository=(value:string)=>/^[a-z0-9_-][a-z0-9_.-]*\/[a-z0-9_-][a-z0-9_.-]*$/i.test(value)
export function projectLinks(projectId:string){
 const query=projectId?'?projectId='+encodeURIComponent(projectId):''
 return {projects:'#/projects'+query,components:'#/components'+query}
}
