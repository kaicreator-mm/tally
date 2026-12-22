export type Group='logs'|'commits'|'context'|'artifacts'
export type Row={attemptId:string,kind:string,label:string,refId?:string,digest?:string,stream?:string,seq?:number,commit?:string}
export type Preview={attemptId:string,refId:string,digest:string,expires:number,allowed:boolean,kind:string,value:string}
export function readPage(id:string,group:Group,rows:Row[]){
 const kinds={logs:['log'],commits:['commit'],context:['context'],artifacts:['artifact','diagnostic']}
 if(rows.some(x=>x.attemptId!==id||!kinds[group].includes(x.kind)))throw Error('SCOPE')
 return rows
}
export function safeRef(row:Pick<Row,'attemptId'|'refId'|'digest'>,p:Preview,now=Date.now()){
 return p.allowed===true&&p.expires>now&&p.attemptId===row.attemptId&&!!row.refId&&row.refId===p.refId&&
  /^[a-f0-9]{64}$/.test(p.digest)&&row.digest===p.digest&&p.value.length<=1048576&&
  (['text','file'].includes(p.kind)||p.kind==='link'&&/^https:\/\/[^\s@/]+(?:\/|$)/i.test(p.value))
}
