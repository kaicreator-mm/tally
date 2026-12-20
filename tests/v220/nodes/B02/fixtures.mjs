// Shared helpers for the B02 tests: one requirement from B01 (the order export) and three options for
// it, as the host holds the facts of each. Every value is test input.
import assert from 'node:assert/strict'
import {dirname,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {answered,baseline,doc,EMPTY,EXPORT,failure,ok,search} from '../B01/fixtures.mjs'
export {answered,baseline,doc,EMPTY,EXPORT,failure,ok,ref,refused,search} from '../B01/fixtures.mjs'

export const pkg=join(dirname(fileURLToPath(import.meta.url)),'../../../../packages/tally-engineering-business')
export const load=async()=>await import(pathToFileURL(join(pkg,'src/decision/index.ts')).href)
const requirements=async()=>await import(pathToFileURL(join(pkg,'src/requirements/index.ts')).href)

export const searchFor=async(question,look={maxVisited:5000})=>{
  const {searchEvidence}=await search()
  return ok(searchEvidence(question,look))
}
// The criteria of B01: with the question still open, stopped on a gap, or concluded with the snapshot kept.
export const asking=async()=>{
  const {deriveCriteria}=await requirements()
  return ok(deriveCriteria(failure(),baseline(),EMPTY))
}
export const blocked=async()=>{
  const {deriveCriteria}=await requirements()
  return ok(deriveCriteria(failure(),baseline({behaviours:[{...EXPORT,approval:undefined}]}),EMPTY))
}
export const ready=async()=>{
  const {deriveCriteria}=await requirements()
  return ok(deriveCriteria(failure(),answered(baseline(),await asking(),'export.file/snapshot'),EMPTY))
}
// compareOptions over what the host holds, with what an ordinary request states or without it.
export const compare=async(criteria,held,request)=>{
  const {compareOptions}=await load()
  return ok(compareOptions(criteria,request===undefined?{held}:{held,request}))
}

const REPO='kaicreator-mm/tally'
const place=(path,lines)=>({repoId:REPO,path,...(lines===undefined?{}:{lines})})
const DIMENSIONS=['PRECONDITION','POSTCONDITION','INVARIANT','ERROR_SET','SIDE_EFFECT','STATE_OWNER','CLEANUP',
  'VERSIONED_CONSUMER','CHANGE_AXIS']
export const allYes=()=>DIMENSIONS.map(dimension=>({dimension,compatible:'YES',citations:[doc('ticket')]}))
export const unknown=(dimension)=>({dimension,compatible:'UNKNOWN',citations:[]})
const cost=(estimate)=>({estimate,citations:[doc('job')]})
export const KEEP={
  id:'keep',
  kind:'keep',
  boundary:'apps/tally-host/src/ports',
  callers:[place('apps/tally-host/src/entry.ts',[40,62])],
  readOnlyTriggersWrite:false,
  semantics:allYes(),
  costs:{maintenance:cost('低：不新增表'),compatibility:cost('无：沿用内存端口')},
  falsifiable:['重启宿主后导出文件仍在'],
}
export const LOCAL={
  id:'local',
  kind:'local',
  boundary:'apps/tally-host/src/storage',
  callers:[place('apps/tally-host/src/entry.ts',[40,62])],
  readOnlyTriggersWrite:false,
  semantics:allYes(),
  costs:{maintenance:cost('中：多一份迁移清单'),compatibility:cost('有：新增库文件与连续性证据')},
  falsifiable:['断开证据文件后重开被隔离'],
}
export const SHARED={
  id:'shared',
  kind:'abstraction',
  boundary:'packages/tally-contracts/src/ports',
  callers:[place('apps/tally-host/src/entry.ts',[40,62]),place('packages/tally-engineering-business/src/quality/evidence.ts',[1,60])],
  readOnlyTriggersWrite:false,
  semantics:allYes(),
  costs:{maintenance:cost('中：多一处公开接口要维护'),compatibility:cost('有：公开接口一旦发布不能随意改')},
  falsifiable:['第二个消费者出现之前不发布接口'],
}
// An option laid over the keeping one: what it does not name is the keeping one's.
export const option=(over={})=>{
  const {costs,...rest}=over
  const found={...structuredClone(KEEP),...rest}
  if(costs!==undefined)found.costs={...structuredClone(KEEP.costs),...costs}
  return found
}
