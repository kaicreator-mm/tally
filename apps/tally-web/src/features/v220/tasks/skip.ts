// Skip stage read model. The Host returns a distinct skip record instead of a graph; nothing
// here fabricates nodes or treats an upstream skip as a downstream approval.
export type SkipState='DRAFT'|'REVIEWED'|'APPROVED'
export type SkipPhase='requirements'|'architecture'|'operations'
export type SkipDecision={actor:string,reason:string}
export type SkipEvidence={kind:string,refId:string,label:string,digest:string,mediaType:string,origin:string}
export type SkipStageModel={
 kind:'skip',projectId:string,versionId:string,phase:SkipPhase,seq:number,digest:string,reason:string,
 evidence:SkipEvidence,context:string,author:string,review:SkipDecision|null,approval:SkipDecision|null,
 previous:string|null,state:SkipState
}
export type ReconfirmInput={reason:string,evidence:SkipEvidence}
export const SKIP_PHASES:readonly SkipPhase[]=['requirements','architecture','operations']
export const REF_KINDS=['text','file','link','report','source','diagram','package'] as const
export const skipStateOf=(s:{review:unknown,approval:unknown}):SkipState=>s.approval?'APPROVED':s.review?'REVIEWED':'DRAFT'
export function skipScopeMatches(skip:SkipStageModel,scope:{projectId:string,versionId:string,phase:string}){
 return skip.kind==='skip'&&skip.projectId===scope.projectId&&skip.versionId===scope.versionId&&skip.phase===scope.phase
}
// The browser may propose a new basis, never a verdict. The Host still checks the verified output,
// pin and independence before persisting the new unapproved draft.
export function reconfirmPayload(draft:{reason:string,evidence:Record<string,string>}):ReconfirmInput{
 const reason=String(draft.reason??'').trim()
 if(!reason||reason.length>4096)throw Error('REASON')
 const evidence={kind:String(draft.evidence.kind??'').trim(),refId:String(draft.evidence.refId??'').trim(),
  label:String(draft.evidence.label??'').trim(),digest:String(draft.evidence.digest??'').trim(),
  mediaType:String(draft.evidence.mediaType??'').trim(),origin:String(draft.evidence.origin??'').trim()}
 if(!REF_KINDS.includes(evidence.kind as typeof REF_KINDS[number])||!evidence.refId||!evidence.label||
  !/^[a-f0-9]{64}$/.test(evidence.digest)||!evidence.mediaType||!evidence.origin)throw Error('EVIDENCE')
 return {reason,evidence}
}
export const skipCopy={
 zh:{
  title:'跳过流程',state:'状态',reason:'跳过依据',evidence:'核验依据',digest:'摘要',author:'提交人',
  review:'独立审核',approval:'批准',previous:'上一记录',context:'上下文绑定',none:'无',
  states:{DRAFT:'草案',REVIEWED:'已审核',APPROVED:'已批准'},
  chat:'流程会话',reviewAction:'审核跳过',approveAction:'批准跳过',approved:'跳过记录已批准',
  note:'跳过不会发布任务；该阶段没有任务图。重新确认会生成新的未批准记录，必须重新完成独立审核与批准。',
  reconfirm:'重新确认沿用依据',reconfirmHint:'创建新的未批准记录；原审核和批准不会继承。',
  reconfirmReason:'沿用依据说明',evidenceLegend:'核验依据引用',evidenceKind:'依据类型',evidenceRefId:'引用标识',
  evidenceLabel:'依据名称',evidenceDigest:'依据摘要',evidenceMediaType:'媒体类型',evidenceOrigin:'来源',
  reconfirmSubmit:'重新确认（新未批准草案）',reconfirmError:'重新确认未确认：请核对依据、当前上下文和权限。',
  reviewTitle:'审核跳过记录',reviewReason:'独立审核或批准依据',reviewSubmit:'提交审核',
  approveSubmit:'提交批准',back:'返回',reviewError:'审核未确认：请核对摘要、状态和独立权限。',
  busy:'处理中…'
 },
 en:{
  title:'Skipped phase',state:'State',reason:'Skip reason',evidence:'Verified evidence',digest:'Digest',author:'Author',
  review:'Independent review',approval:'Approval',previous:'Previous record',context:'Context pin',none:'None',
  states:{DRAFT:'Draft',REVIEWED:'Reviewed',APPROVED:'Approved'},
  chat:'Stage chat',reviewAction:'Review skip',approveAction:'Approve skip',approved:'Skip record approved',
  note:'A skip does not publish tasks and this phase has no task graph. Reconfirming creates a new unapproved record that still requires fresh independent review and approval.',
  reconfirm:'Reconfirm retained basis',reconfirmHint:'Creates a new unapproved record; prior review and approval are not inherited.',
  reconfirmReason:'Retained basis reason',evidenceLegend:'Verified evidence reference',evidenceKind:'Evidence kind',evidenceRefId:'Reference id',
  evidenceLabel:'Evidence label',evidenceDigest:'Evidence digest',evidenceMediaType:'Media type',evidenceOrigin:'Origin',
  reconfirmSubmit:'Reconfirm (new unapproved draft)',reconfirmError:'Reconfirm unconfirmed: check basis, current context and authority.',
  reviewTitle:'Review skip record',reviewReason:'Independent review or approval reason',reviewSubmit:'Submit review',
  approveSubmit:'Submit approval',back:'Back',reviewError:'Review unconfirmed: check digest, state and independent authority.',
  busy:'Working…'
 }
}
export type SkipLang=keyof typeof skipCopy
