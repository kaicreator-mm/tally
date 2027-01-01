// Examples for authors. Host must verify actual provenance, roles and signed-off manifests upstream.
const valid=(ok,reason)=>{if(!ok)throw Error(reason)}
const sha=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)
export function checkViews(views){
  const used=new Set()
  for(const role of ['FIT','DEV_SELECTION','INDEPENDENT_EVAL']){
    const v=views[role]
    valid(v?.role===role&&v.accepted===true&&sha(v.digest)&&Array.isArray(v.families)&&v.families.length,'VIEW:'+role)
    for(const f of new Set(v.families)){
      valid(typeof f==='string'&&f.trim()===f&&f.length&&!used.has(f),'FAMILY')
      used.add(f)
    }
  }
  valid(new Set(Object.values(views).map(v=>v.digest)).size===3,'SHARED_MANIFEST')
}
export function compare(a,b,direction){
  valid(['min','max'].includes(direction)&&a.unit&&a.unit===b.unit&&a.metric&&a.metric===b.metric,'METRIC')
  valid(a.pair&&a.pair===b.pair&&a.protocol&&a.protocol===b.protocol,'PROTOCOL')
  const delta=b.value-a.value
  valid([a.value,b.value,delta].every(Number.isFinite),'RANGE')
  return {delta,gain:direction==='min'?-delta:delta}
}
export function devComparison(base,candidate,direction,view){
  valid(view?.role==='DEV_SELECTION'&&view.accepted===true&&sha(view.digest),'DEV_VIEW')
  for(const row of [base,candidate]){
    valid(row?.role==='DEV_SELECTION'&&row.manifest===view.digest&&sha(row.artifact),'ROLE_OR_IDENTITY')
    valid(row.format==='direction-score'&&row.languagePair&&row.languagePair===base.languagePair,'DEV_REEVALUATION_REQUIRED')
  }
  valid(base.artifact!==candidate.artifact,'SAME_CANDIDATE')
  return {baseline:base.artifact,candidate:candidate.artifact,...compare(base,candidate,direction)}
}
