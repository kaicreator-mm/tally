// Pure helpers for a follow-up version created from a real runtime history record.
// The runtime reference is carried in the persisted goal; no client-side record or write is invented.
export type RuntimeHistoryRow={source:string,decision:string,actor:string,time:string}
export type FollowUpInput={canonicalVersion:string,goal:string,acceptance:string}
export type FollowUpDetails={versionName:string,goal:string,acceptance:string}

export function followUpGoal(row:RuntimeHistoryRow,goal:string){
 return `Runtime follow-up · source=${row.source} · decision=${row.decision} · actor=${row.actor} · time=${row.time}\n${goal}`
}

export function validateFollowUp(row:RuntimeHistoryRow,input:FollowUpInput):FollowUpDetails{
 const versionName=typeof input.canonicalVersion==='string'?input.canonicalVersion.trim():''
 if(!versionName||/[\x00-\x1f\x7f]/.test(versionName))throw Error('VERSION')
 const goal=typeof input.goal==='string'?input.goal.trim():''
 if(!goal)throw Error('GOAL')
 const acceptance=typeof input.acceptance==='string'?input.acceptance.trim():''
 if(!acceptance||acceptance.length>4096)throw Error('ACCEPTANCE')
 const persisted=followUpGoal(row,goal)
 if(persisted.length>4096)throw Error('GOAL')
 return {versionName,goal:persisted,acceptance}
}
