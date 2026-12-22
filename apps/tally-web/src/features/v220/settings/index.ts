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
