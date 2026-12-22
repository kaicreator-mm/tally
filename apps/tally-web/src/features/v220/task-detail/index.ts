export type Group='logs'|'commits'|'context'|'artifacts'
export type Row={attemptId:string,kind:string,label:string,refId?:string,digest?:string,stream?:string,seq?:number,commit?:string}
export type Preview={attemptId:string,refId:string,digest:string,expires:number,allowed:boolean,kind:string,value:string}
export type NumberedAttempt<T>={attempt:T,number:number,current:boolean}
// The Host lists attempts newest first and carries attemptNo; legacies without attemptNo keep the
// same newest-first convention, so the first item is the current attempt and numbering descends.
export function numberAttempts<T extends {attemptId:string,attemptNo?:number,startedAt?:string}>(attempts:readonly T[]):NumberedAttempt<T>[]{
 const explicit=attempts.map(a=>Number.isSafeInteger(a.attemptNo)&&(a.attemptNo as number)>0)
 const numbers=explicit.every(Boolean)
  ? attempts.map(a=>a.attemptNo as number)
  : attempts.map((_,i)=>attempts.length-i)
 let current=0
 for(let i=1;i<numbers.length;i++)if(numbers[i]!>numbers[current]!)current=i
 return attempts.map((attempt,i)=>({attempt,number:numbers[i]!,current:i===current}))
}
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
