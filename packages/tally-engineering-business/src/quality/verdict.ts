// classifyEvidence: the verdict on one candidate's evidence, from the authoritative obligation list and
// the receipts the host holds. First by the whole list: what is missing. Then inside one run, by the
// coverage atoms that intersect: a trusted failure and a not-run on the same atom conflict. Every
// other failure stays on its own. Certainly stale and of unknown source are told apart, and neither
// stands in for current evidence. A pass needs the list non-empty and whole, every page read, and
// every coverage atom matched by a current independent pass that found tests. A pass is a statement
// about this candidate and carries nothing else. A request may select and add leads: it may not lower
// the denominator, hide, replace or lift anything the host holds.
import {canonicalJson} from '../../../tally-contracts/src/teams/index.ts'
import {parseObservations,parseRequired} from './evidence.ts'
import type {Observation,Observations,Obligation,Required,Stated} from './evidence.ts'
import type {Hit,Limit} from './search.ts'
import {attempt,digest,HEX40} from './values.ts'
import type {Result } from './values.ts'

export const ATOM_STATES=['PASS','FAIL','CONFLICT','NOT_RUN','NO_TESTS','MISSING','STALE','UNKNOWN'] as const
export type AtomState=typeof ATOM_STATES[number]
export const GAP_CODES=['NO_CONTRACT','EMPTY_REQUIRED','INCOMPLETE_REQUIRED','PAGES_MISSING','EVIDENCE_INCOMPLETE',
  'SOURCE_UNCONFIRMED','SOURCE_MISMATCH'] as const
export type GapCode=typeof GAP_CODES[number]
export const VERDICTS=['PASS','NOT_PASSED'] as const
export type Outcome=typeof VERDICTS[number]
export type Gap={code:GapCode,detail:string,about?:string}
export type MatrixRow={obligation:string,atom:string,state:AtomState,runs:string[]}
export type Where={obligation:string,atom:string,runs:string[]}
export type Verdict={
  outcome:Outcome
  // What the verdict is about. A pass holds for this candidate and nothing else.
  candidate:Required['candidate']
  // One row per coverage atom of the authoritative list, in its order.
  matrix:MatrixRow[]
  // Every state that keeps it from passing, and every gap, each named once.
  blocking:{states:AtomState[],gaps:Gap[]}
  // The failures on their own, and the conflicts. Nothing merges one into the other.
  failures:Where[]
  conflicts:Where[]
  // What the request selected and left out, and how much it claimed. The denominator did not move.
  request:{selected:string[],omitted:string[],claims:number}
  // Records that count for nothing here and stay in view.
  aside:{binding:string,selfReported:string[],stale:string[],unknown:string[],outside:string[],unrequired:string[]}
  // The limits the cited records carry, whoever asks.
  counterexamples:Limit[]
  digest:string
}

const DETAIL:Record<GapCode,string>={
  NO_CONTRACT:'没有合同，没有可据以验收的义务。',
  EMPTY_REQUIRED:'权威义务清单为空：没有可验收的对象。',
  INCOMPLETE_REQUIRED:'权威义务清单不完整，可能漏了义务。',
  PAGES_MISSING:'回执没有读全：缺页。',
  EVIDENCE_INCOMPLETE:'检索被截断，引用的知识键无法确认。',
  SOURCE_UNCONFIRMED:'检索没有返回这条带出处、已核实的记录。',
  SOURCE_MISMATCH:'义务的文字与记录原文不一致。',
}
const gap=(code:GapCode,about?:string):Gap=>
  about===undefined?{code,detail:DETAIL[code]}:{code,detail:DETAIL[code],about}
const keyOf=(obligation:string,atom:string):string=>`${obligation}|${atom}`

export function classifyEvidence(required:unknown,observations:unknown):Result<Verdict>{
  return attempt(()=>{
    const asked=parseRequired(required),seen=parseObservations(observations)
    return judge(asked,seen)
  })
}

// What a receipt states once its counts are read. A pass that found nothing, skipped or failed is not a pass.
const stated=(receipt:Observation):Stated|'NO_TESTS'=>
  receipt.outcome!=='PASS'?receipt.outcome
    :receipt.tests===undefined||receipt.tests.found===0?'NO_TESTS'
    :receipt.tests.failed>0?'FAIL'
    :receipt.tests.skipped>0||receipt.tests.ok<receipt.tests.found?'NOT_RUN':'PASS'

function judge(asked:Required,seen:Observations):Verdict{
  const gaps:Gap[]=[]
  if(asked.contract===null)gaps.push(gap('NO_CONTRACT'))
  if(asked.obligations.length===0)gaps.push(gap('EMPTY_REQUIRED'))
  if(!asked.complete)gaps.push(gap('INCOMPLETE_REQUIRED'))
  if(!seen.complete)gaps.push(gap('PAGES_MISSING'))

  // The knowledge records the list cites, and whether the search vouches for them.
  const cited=new Map<string,Obligation[]>()
  for(const obligation of asked.obligations)
    if(obligation.source?.kind==='key'){
      const citing=cited.get(obligation.source.key)??[]
      citing.push(obligation)
      cited.set(obligation.source.key,citing)
    }
  const confirmed=new Map<string,Hit>()
  if(cited.size>0){
    if(asked.evidence!==undefined&&!asked.evidence.complete)gaps.push(gap('EVIDENCE_INCOMPLETE'))
    for(const [key,obligations] of cited){
      const hit=asked.evidence?.hits.find(item=>item.verified&&item.key===key&&item.source!==undefined
        &&HEX40.test(item.source.blob))
      // A cut search cannot say a key is not there. No search, or a complete one, says it was not returned.
      if(hit===undefined){
        if(asked.evidence===undefined||asked.evidence.complete)gaps.push(gap('SOURCE_UNCONFIRMED',key))
        continue
      }
      confirmed.set(key,hit)
      for(const obligation of obligations)
        if(obligation.source?.kind==='key'&&obligation.source.text!==hit.text)
          gaps.push(gap('SOURCE_MISMATCH',obligation.id))
    }
  }
  const counterexamples:Limit[]=asked.evidence===undefined?[]
    :asked.evidence.counterexamples.filter(limit=>[...confirmed.values()].some(hit=>hit.id===limit.forHit))

  // What each held receipt is worth here.
  const aside:Omit<Verdict['aside'],'binding'>={selfReported:[],stale:[],unknown:[],outside:[],unrequired:[]}
  const demanded=new Map(asked.obligations.map(obligation=>[obligation.id,obligation]))
  const current:Observation[]=[],older:Observation[]=[],unverified:Observation[]=[]
  const {candidate,contract,target,environment}=asked
  for(const receipt of seen.held){
    if(!demanded.has(receipt.binding.obligation)){aside.unrequired.push(receipt.id);continue}
    // The candidate's own builder reports. It does not verify.
    if(receipt.selfReported||receipt.by.trim().toLowerCase()===receipt.binding.subject.trim().toLowerCase()){aside.selfReported.push(receipt.id);continue}
    if(receipt.standing==='stale'){aside.stale.push(receipt.id);older.push(receipt);continue}
    if(receipt.standing==='unknown'){aside.unknown.push(receipt.id);unverified.push(receipt);continue}
    const bound=contract!==null&&receipt.binding.contract.id===contract.id&&receipt.binding.contract.version===contract.version
      &&receipt.binding.repoId===candidate.repoId&&receipt.binding.commit===candidate.commit&&receipt.binding.tree===candidate.tree
      &&receipt.binding.target===target&&receipt.binding.environment===environment
    if(bound)current.push(receipt)
    else aside.outside.push(receipt.id)
  }
  const atomsOf=(obligation:Obligation):string[]=>obligation.atoms.length>0?obligation.atoms:[obligation.id]
  const covers=(receipt:Observation,obligation:Obligation,atom:string):boolean=>
    receipt.binding.obligation===obligation.id
    &&(receipt.atoms.length===0?atomsOf(obligation):receipt.atoms).includes(atom)

  // First by the whole list: what is missing. Then inside one run, by the coverage atoms that intersect:
  // a failure and a not-run on the same atom conflict. Every other failure stays on its own.
  const failRuns=new Map<string,Set<string>>(),conflictRuns=new Map<string,Set<string>>()
  const groups=new Map<string,Observation[]>()
  for(const receipt of current){
    const groupKey=canonicalJson([receipt.binding,receipt.run])
    const group=groups.get(groupKey)??[]
    group.push(receipt)
    groups.set(groupKey,group)
  }
  for(const group of groups.values()){
    const obligation=demanded.get((group[0] as Observation).binding.obligation) as Obligation
    const on=(receipt:Observation):string[]=>receipt.atoms.length===0?atomsOf(obligation):receipt.atoms
    const fails=group.filter(receipt=>stated(receipt)==='FAIL')
    const notRuns=group.filter(receipt=>stated(receipt)==='NOT_RUN')
    const notRunAtoms=new Set(notRuns.flatMap(on))
    for(const atom of new Set(fails.flatMap(on))){
      if(!atomsOf(obligation).includes(atom))continue
      const index=notRunAtoms.has(atom)?conflictRuns:failRuns
      const key=keyOf(obligation.id,atom)
      const runs=index.get(key)??new Set<string>()
      runs.add(group[0]!.run)
      index.set(key,runs)
    }
  }

  const matrix:MatrixRow[]=[],failures:Where[]=[],conflicts:Where[]=[]
  for(const obligation of asked.obligations)
    for(const atom of atomsOf(obligation)){
      const key=keyOf(obligation.id,atom)
      const inScope=current.filter(receipt=>covers(receipt,obligation,atom))
      const ofState=(state:string):Observation[]=>inScope.filter(receipt=>stated(receipt)===state)
      const runs=(receipts:Observation[]):string[]=>[...new Set(receipts.map(receipt=>receipt.run))]
      const past=older.filter(receipt=>covers(receipt,obligation,atom))
      const unverifiable=unverified.filter(receipt=>covers(receipt,obligation,atom))
      // A not-run keeps an atom from passing even where another receipt passed it: nothing says which came last.
      const state:AtomState=conflictRuns.has(key)?'CONFLICT'
        :failRuns.has(key)?'FAIL'
        :ofState('NOT_RUN').length>0?'NOT_RUN'
        :ofState('PASS').length>0?'PASS'
        :ofState('NO_TESTS').length>0?'NO_TESTS'
        :past.length>0?'STALE'
        :unverifiable.length>0?'UNKNOWN':'MISSING'
      const row:MatrixRow={obligation:obligation.id,atom,state,
        runs:state==='CONFLICT'?[...conflictRuns.get(key)!]
          :state==='FAIL'?[...(failRuns.get(key) as Set<string>)]
          :state==='MISSING'?[]
          :state==='STALE'?runs(past)
          :state==='UNKNOWN'?runs(unverifiable):runs(ofState(state))}
      matrix.push(row)
      if(state==='CONFLICT')conflicts.push({obligation:row.obligation,atom,runs:row.runs})
      if(failRuns.has(key))failures.push({obligation:row.obligation,atom,runs:[...failRuns.get(key)!]})
    }

  const ids=asked.obligations.map(obligation=>obligation.id),selected=asked.requested??ids
  const states=[...new Set(matrix.filter(row=>row.state!=='PASS').map(row=>row.state))]
  if(failures.length&&!states.includes('FAIL'))states.push('FAIL')
  const outcome:Outcome=gaps.length===0&&states.length===0?'PASS':'NOT_PASSED'
  // A verdict is scoped to an evidence set, independent of presentation and client selection.
  const binding=digest({target:asked.target,contract:asked.contract,environment:asked.environment,
    obligations:asked.obligations.map(o=>{
      if(o.source?.kind!=='ref')return o
      const {label,...ref}=o.source.ref
      return {...o,source:{kind:'ref',ref}}
    }),
    receipts:current.map(({record,...row})=>{
      const {label,...identity}=record
      return digest({...row,record:identity})
    }).sort()})
  const core={outcome,candidate,matrix,blocking:{states,gaps},failures,conflicts}
  return {
    ...core,
    request:{selected,omitted:ids.filter(id=>!selected.includes(id)),claims:seen.claimed?.length??0},
    aside:{...aside,binding},
    counterexamples,
    digest:digest({...core,binding}),
  }
}
