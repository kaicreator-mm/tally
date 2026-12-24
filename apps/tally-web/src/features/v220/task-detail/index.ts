export type Group='logs'|'commits'|'context'|'artifacts'
export type Row={attemptId:string,kind:string,label:string,refId?:string,digest?:string,stream?:string,seq?:number,commit?:string}
export type Preview={attemptId:string,refId:string,digest:string,expires:number,allowed:boolean,kind:string,value:string}
export type NumberedAttempt<T>={attempt:T,number:number,current:boolean}
// The Host lists attempts newest first and carries attemptNo; legacies without attemptNo keep the
// same newest-first convention, so the first item is the current attempt and numbering descends.
export function numberAttempts<T extends {attemptId:string,attemptNo?:number,startedAt?:string}>(attempts:readonly T[]):NumberedAttempt<T>[]{
 const counts=new Map<number,number>()
 for(const a of attempts)if(Number.isSafeInteger(a.attemptNo)&&(a.attemptNo as number)>0)counts.set(a.attemptNo as number,(counts.get(a.attemptNo as number)??0)+1)
 const used=new Set<number>(),numbers=attempts.map(()=>0)
 attempts.forEach((a,i)=>{
  const value=a.attemptNo as number
  if(Number.isSafeInteger(a.attemptNo)&&value>0&&counts.get(value)===1){numbers[i]=value;used.add(value)}
 })
 attempts.forEach((_,i)=>{
  if(numbers[i])return
  let candidate=attempts.length-i
  while(candidate>0&&used.has(candidate))candidate--
  if(candidate<1){candidate=Math.max(0,...used)+1;while(used.has(candidate))candidate++}
  numbers[i]=candidate;used.add(candidate)
 })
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

// R8.1 C04 pure handoff model/ports (kept in .ts so Node strip-types consumers never import .tsx here).
export * from './handoff.ts'
