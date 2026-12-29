function requireValue(ok,code){if(!ok)throw Object.assign(new Error(code),{code})}
const statuses=['COMPLETE','ASK','WAIT','UNKNOWN','REJECT','FAILED']
// Interpret results at the adapter boundary, never in the generic flowTask.
export function mapOutcome(outcome,validate,next){
  requireValue(statuses.includes(outcome?.status),'STATUS')
  if(outcome.status!=='COMPLETE')return outcome
  requireValue(Object.hasOwn(outcome,'value')&&validate(structuredClone(outcome.value))===true,'TERMINAL')
  return next(outcome.value)
}
const matches=(a,b)=>['scope','target','base','schema','context','generation','requestId','model','dialect'].every(k=>
  typeof a?.[k]==='string'&&a[k].trim()&&a[k]===b?.[k])
function bounded(value){
  let remaining=10000
  function visit(v,d){
    requireValue(d<=16&&--remaining>=0,'LIMIT')
    if(Array.isArray(v))return v.map(x=>visit(x,d+1))
    if(v!==null&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>{
      requireValue(!['__proto__','prototype','constructor'].includes(k)&&k.length<=256,'FIELD')
      return [k,visit(v[k],d+1)]
    }))
    requireValue(typeof v!=='number'||Number.isFinite(v),'NUMBER')
    return v
  }
  return visit(value,0)
}
export function decodeCandidate(raw,{issued,current,validate,previous,signal}){
  requireValue(!signal?.aborted&&matches(issued,current),'STALE')
  requireValue(typeof raw==='string'&&raw.length<=65536,'LIMIT')
  let data
  try{data=JSON.parse(raw)}catch{requireValue(false,'INVALID_JSON')}
  // JSON syntax is already checked. Decode escaped property names before comparison.
  const stack=[]
  for(const [token] of raw.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)){
    if(token==='{')stack.push(new Set())
    else if(token==='}')stack.pop()
    else if(token.endsWith(':')){
      const name=JSON.parse(token.slice(0,-1))
      requireValue(!stack.at(-1).has(name),'DUPLICATE_FIELD')
      stack.at(-1).add(name)
    }
  }
  const value=bounded(data)
  requireValue(value&&typeof value==='object'&&!Array.isArray(value)&&
    validate(structuredClone(value),issued.dialect)===true,'SCHEMA')
  if(previous!==undefined)requireValue(JSON.stringify(value)!==JSON.stringify(bounded(previous)),'NO_PROGRESS')
  requireValue(!signal?.aborted&&matches(issued,current),'STALE')
  return {kind:'candidate',value}
}
