// View model for the read-only version record. The shape mirrors GET /api/v1/version-record and
// nothing here invents a release, an archive or a goal: absent provider data stays null.
export type PhaseName='requirements'|'architecture'|'implementation'|'testing'|'operations'
export type PlanState='DRAFT'|'REVIEWED'|'APPROVED'|'FROZEN'
export type PlanSnapshot={
 phase:PhaseName,seq:number,revision:number,digest:string,state:PlanState,tasks:number,
 author:string,review:{actor:string,reason:string}|null,approval:{actor:string,reason:string}|null,graph:unknown
}
export type SkipState='DRAFT'|'REVIEWED'|'APPROVED'
export type SkipEvidence={kind:string,refId:string,label:string,digest:string,mediaType:string,origin:string}
export type SkipSummary={
 phase:PhaseName,seq:number,digest:string,reason:string,evidence:SkipEvidence,author:string,
 review:{actor:string,reason:string}|null,approval:{actor:string,reason:string}|null,previous:string|null,
 state:SkipState,context:string
}
export type PhaseRecord={
 phase:PhaseName,source:'plan'|'chat'|'skip',
 plan:null|{seq:number,revision:number,digest:string,state:PlanState,tasks:number},
 skip?:SkipSummary,chat:{rounds:number,messages:number,checkpoint:number}
}
export type ReleaseSummary={
 candidate:string|null,tree:string,artifact:string,report:string,target:string,baseline:string,
 eligible:boolean,independent:boolean,staged:boolean,conflict:boolean,unknown:boolean,
 permit:null|{candidate:string|null,tree:string,artifact:string,report:string,target:string,baseline:string,expires:number},
 effects:string[]
}
export type RuntimeRecord={available:true,live:string,checks:{id:string,healthy:boolean}[],
 history:{source:string,decision:string,actor:string,time:string}[],release:ReleaseSummary}|{available:false,reason:string}
export type VersionRecordData={
 projectId:string,versionId:string,project:string,version:string,goal:string|null,
 acceptance?:string|null,
 phases:PhaseRecord[],snapshots:{items:PlanSnapshot[],perPhaseLimit:number,truncated:boolean},
 runtime:RuntimeRecord|null
}
export const PHASE_LABELS:Record<PhaseName,{zh:string,en:string}>={
 requirements:{zh:'需求',en:'Requirements'},
 architecture:{zh:'架构',en:'Architecture'},
 implementation:{zh:'实现',en:'Implementation'},
 testing:{zh:'测试',en:'Testing'},
 operations:{zh:'运维',en:'Operations'}
}
export const STATE_LABELS:Record<PlanState,{zh:string,en:string}>={
 DRAFT:{zh:'草案',en:'Draft'},
 REVIEWED:{zh:'已审核',en:'Reviewed'},
 APPROVED:{zh:'已批准',en:'Approved'},
 FROZEN:{zh:'已冻结',en:'Frozen'}
}
export const SKIP_STATE_LABELS:Record<SkipState,{zh:string,en:string}>={
 DRAFT:{zh:'草案',en:'Draft'},
 REVIEWED:{zh:'已审核',en:'Reviewed'},
 APPROVED:{zh:'已批准',en:'Approved'}
}
export const versionRecordJson=(data:VersionRecordData):string=>JSON.stringify(data,null,2)
const safe=(value:string):string=>value.replace(/[^a-zA-Z0-9._-]+/g,'_').replace(/^[._]+|[._]+$/g,'')||'record'
export const versionRecordFilename=(data:VersionRecordData):string=>
 'version-record-'+safe(data.projectId)+'-'+safe(data.versionId)+'.json'
