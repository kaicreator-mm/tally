type Binding={candidate:string|null,tree:string,artifact:string,report:string,target:string,baseline:string}
export type Release=Binding&{eligible:boolean,independent:boolean,staged:boolean,conflict:boolean,unknown:boolean,
 permit:null|Binding&{expires:number},effects:string[]}
export function gate(r:Release,now=Date.now()){
 if(!r.candidate)return 'BASELINE'
 if(r.unknown!==false||r.effects.length)return 'RECONCILE'
 if(r.eligible!==true||r.independent!==true||r.staged!==true||r.conflict!==false)return 'EVIDENCE'
 const p=r.permit
 if(!p||!Number.isFinite(p.expires)||p.expires<=now||
  !(['candidate','tree','artifact','report','target','baseline'] as const).every(k=>!!r[k]&&p[k]===r[k]))return 'PERMIT'
 return 'READY'
}
