// deriveCriteria: behaviours, non-goals, independent criteria and open questions from an intent, the
// requirement record it continues and what a bounded search found. The kind of intent is read first,
// then only the behaviours the intent names are analysed. A question is asked only where the readings
// differ in what would be observed, and while it is open nothing from its readings is adopted: two
// scopes are never mixed. A text sets an expected result only while a contract holds it: an approved
// statement, a rule, a decision made on what is unchanged, or a verified record the search returned
// with its place. A decision of an earlier version, made on inputs that changed since, does not hold.
import {canonicalJson} from '../../../tally-contracts/src/teams/index.ts'
import type {Ref} from '../../../tally-contracts/src/teams/index.ts'
import {parseBaseline} from './baseline.ts'
import type {Approval,Baseline,Behaviour,Citation,Decision,Fact,Reading} from './baseline.ts'
import {parseFacts} from './facts.ts'
import type {Facts,Hit,Limit,Place} from './facts.ts'
import {parseIntent} from './intent.ts'
import type {Intent,IntentKind,Target} from './intent.ts'
import {attempt,digest,HEX40} from './values.ts'
import type {Result} from './values.ts'

export type GapCode='NO_CONTRACT'|'APPROVAL_MISSING'|'FACT_MISSING'|'SOURCE_UNCONFIRMED'|'EVIDENCE_INCOMPLETE'|'DECISION_STALE'
export type Gap={code:GapCode,detail:string,about?:string}
export type Proof={kind:'ref',ref:Ref}|{kind:'key',key:string,hit:string,source:Place}
export type Criterion={
  id:string
  behaviour:string
  premise:string
  action:string
  expected:{text:string,value?:number|string}
  forbidden:string
  // Where it comes from: the document that states it and every record the search vouched for.
  proofs:Proof[]
  // The limits the sources attach to the cited records.
  counterexamples:Limit[]
}
export type Option={reading:string,text:string,criterion:Criterion,decision:Decision}
export type Question={id:string,behaviour:string,when:string,options:Option[]}
export type Excluded={reading:string,by:'rule'|'unfounded'|'unconfirmed'|'fact-missing',rule?:string}
export type Settled={behaviour:string,when:string,readings:string[]}
export type BehaviourView={
  id:string
  // added: approved by nobody yet. fixed: a failure or a maintenance says it does not hold. kept: relied on as it stands.
  change:'added'|'fixed'|'kept'
  standing:'approved'|'draft'
  premise:string
  action:string
  expected:string
  forbidden:string
  approval?:Approval
}
export type NonGoal={basis:'request',text:string}|{basis:'scope',behaviours:string[]}
export type Origin={kind:'failure',observed:string}|{kind:'maintenance',versionId:string,feedback:string}
export type Status='ready'|'clarification'|'blocked'
export type CriteriaDraft={
  // The kind of intent, read first.
  kind:IntentKind
  // The revision of the requirement this draft would be, and the one it continues.
  revision:number
  parent:number
  baseline:{revision:number,digest:string}
  target:Target
  // False while the intent is bound to no version: the draft stays a draft and yields no Task.
  scheduled:boolean
  origin:Origin|null
  behaviours:BehaviourView[]
  known:Fact[]
  nonGoals:NonGoal[]
  criteria:Criterion[]
  questions:Question[]
  excluded:Excluded[]
  // Readings that differ in words only. They are not asked; the result they share is kept.
  settled:Settled[]
  gaps:Gap[]
  status:Status
}

// What stops the requirement here: a statement nobody made or approved, a result that cannot be observed,
// or a source the search could not vouch for.
const STOPPING:ReadonlySet<GapCode>=new Set<GapCode>(['NO_CONTRACT','APPROVAL_MISSING','FACT_MISSING','EVIDENCE_INCOMPLETE',
  'SOURCE_UNCONFIRMED'])

type Vouched=ReadonlyMap<string,Hit>
const behaviourWords=(behaviour:Behaviour):unknown=>[behaviour.premise,behaviour.action,behaviour.expected,behaviour.forbidden]
const readingWords=(reading:Reading):unknown=>[reading.when,reading.text,reading.expected,reading.observed??null]
const sameObservation=(a:Reading,b:Reading):boolean=>a.expected===b.expected&&a.observed===b.observed
const keysOf=(citations:readonly Citation[]):string[]=>citations.flatMap(c=>c.kind==='key'?[c.key]:[])

export function deriveCriteria(intent:unknown,baseline:unknown,facts:unknown):Result<CriteriaDraft>{
  return attempt(()=>{
    const asked=parseIntent(intent),held=parseBaseline(baseline),found=parseFacts(facts)
    return derive(asked,held,found)
  })
}

function derive(asked:Intent,held:Baseline,found:Facts):CriteriaDraft{
  const gaps:Gap[]=[]
  const behaviourOf=(id:string):Behaviour=>held.behaviours.find(behaviour=>behaviour.id===id) as Behaviour
  const readingsOf=(id:string):Reading[]=>held.readings.filter(reading=>reading.behaviour===id)
  const factOf=(name:string):Fact|undefined=>held.facts.find(fact=>fact.name===name)
  // A key is vouched for by a verified hit that says where it sits.
  const vouched=new Map<string,Hit>()
  for(const hit of found.hits)
    if(hit.verified&&hit.key!==undefined&&hit.source!==undefined&&HEX40.test(hit.source.blob)&&!vouched.has(hit.key))
      vouched.set(hit.key,hit)
  // What the citations of an item amount to. A cut search confirms what it returned, but cannot say
  // that a key it did not return is not there: that is unconfirmed, not unfounded.
  const vouchState=(citations:readonly Citation[]):'founded'|'unfounded'|'unconfirmed'=>
    citations.some(c=>c.kind==='ref'||vouched.has(c.key))?'founded':!found.complete?'unconfirmed':'unfounded'
  const founded=(citations:readonly Citation[]):boolean=>vouchState(citations)==='founded'

  // The scope is the behaviours the intent names. Nothing outside it is analysed.
  const scope:string[]=[]
  for(const id of asked.about){
    if(held.behaviours.some(behaviour=>behaviour.id===id))scope.push(id)
    else gaps.push({code:'NO_CONTRACT',about:id,detail:'基线没有这条行为的陈述。预期无处可依，回查合同。'})
  }
  const approved=scope.filter(id=>behaviourOf(id).approval!==undefined)
  const readings=approved.flatMap(readingsOf)
  const rules=held.rules.filter(rule=>readings.some(reading=>rule.excludes.includes(reading.id)))

  // Which readings may be chosen at all. A project rule rules a reading out first. A reading nothing
  // vouches for is not offered, nor one whose result cannot be observed.
  const barred=new Map<string,Excluded>()
  for(const reading of readings){
    const rule=rules.find(rule=>rule.excludes.includes(reading.id)&&founded(rule.citations))
    if(rule!==undefined){barred.set(reading.id,{reading:reading.id,by:'rule',rule:rule.id});continue}
    const state=vouchState(reading.citations)
    if(state!=='founded'){barred.set(reading.id,{reading:reading.id,by:state});continue}
    const observed=reading.observed===undefined?undefined:factOf(reading.observed)
    if(observed&&!founded(observed.citations))barred.set(reading.id,{reading:reading.id,by:'unconfirmed'})
    if(reading.observed!==undefined&&observed===undefined){
      barred.set(reading.id,{reading:reading.id,by:'fact-missing'})
      gaps.push({code:'FACT_MISSING',about:reading.id,detail:`基线没有已知事实 ${reading.observed}，这个口径的结果无法独立观察。`})
    }
  }
  const admissible=(id:string,when:string):Reading[]=>
    readingsOf(id).filter(reading=>reading.when===when&&!barred.has(reading.id))

  // A cut search cannot say a key is not there. A complete one that did not return a key says so.
  const keys=new Set([...approved.flatMap(id=>keysOf(behaviourOf(id).citations)),
    ...readings.flatMap(reading=>keysOf(reading.citations)),
    ...readings.flatMap(reading=>reading.observed===undefined?[]:keysOf(factOf(reading.observed)?.citations??[])),...rules.flatMap(rule=>keysOf(rule.citations))])
  if(!found.complete&&keys.size>0)
    gaps.push({code:'EVIDENCE_INCOMPLETE',detail:'检索不完整。引用的知识键无法确认，靠它们的判据只是候选。'})
  for(const key of keys)if(found.complete&&!vouched.has(key))
    gaps.push({code:'SOURCE_UNCONFIRMED',about:key,detail:'检索没有返回这条带出处、已核实的记录。'})

  const behaviours:BehaviourView[]=[],criteria:Criterion[]=[],questions:Question[]=[],settled:Settled[]=[],known:Fact[]=[]
  for(const id of scope){
    const behaviour=behaviourOf(id),approval=behaviour.approval
    behaviours.push({
      id,
      change:approval===undefined?'added':asked.source==='goal'?'kept':'fixed',
      standing:approval===undefined?'draft':'approved',
      premise:behaviour.premise,action:behaviour.action,expected:behaviour.expected,forbidden:behaviour.forbidden,
      ...(approval===undefined?{}:{approval}),
    })
    if(approval===undefined){
      gaps.push({code:'APPROVAL_MISSING',about:id,detail:'陈述尚未批准，不能据此设定预期。'})
      continue
    }
    criteria.push(statementCriterion(behaviour,vouched,found))
    // One question per situation: the readings of one behaviour that share a premise.
    const situations=[...new Set(readingsOf(id).map(reading=>reading.when))]
    for(const [at,when] of situations.entries()){
      const group=admissible(id,when)
      for(const reading of group)
        if(reading.observed!==undefined){
          const fact=factOf(reading.observed) as Fact
          if(!known.includes(fact))known.push(fact)
        }
      // A decision holds only while everything it was made on is what it was.
      const recorded=held.decisions.find(decision=>
        readingsOf(id).some(reading=>reading.id===decision.reading&&reading.when===when))
      let decided:Decision|undefined
      if(recorded!==undefined){
        const changed=changeSince(recorded,held,barred,asked.target)
        if(changed===null)decided=recorded
        else gaps.push({code:'DECISION_STALE',about:recorded.reading,detail:`决定不再有效：${changed}。`})
      }
      // Asked only where the readings differ in what would be observed.
      if(decided===undefined&&group.length>1&&!group.every(reading=>sameObservation(reading,group[0] as Reading))){
        questions.push({
          id:`${id}@${at+1}`,behaviour:id,when,
          options:group.map(reading=>({reading:reading.id,text:reading.text,
            criterion:readingCriterion(behaviour,reading,held,vouched,found),
            decision:decisionToRecord(behaviour,group,reading,held,asked.target)})),
        })
        continue
      }
      const picked=decided===undefined?undefined:decided.reading
      const chosen=picked===undefined?group[0]:group.find(reading=>reading.id===picked)
      if(chosen===undefined)continue
      if(group.length>1)settled.push({behaviour:id,when,readings:group.map(reading=>reading.id)})
      criteria.push(readingCriterion(behaviour,chosen,held,vouched,found))
    }
  }

  const outside=held.behaviours.filter(behaviour=>!scope.includes(behaviour.id)).map(behaviour=>behaviour.id)
  const nonGoals:NonGoal[]=[...asked.excludes.map(text=>({basis:'request' as const,text}))]
  if(outside.length)nonGoals.push({basis:'scope',behaviours:outside})
  // What the record says, not its number: the same statements at another revision derive the same way.
  const said={behaviours:held.behaviours,readings:held.readings,rules:held.rules,decisions:held.decisions,facts:held.facts}
  let origin:Origin|null=null
  if(asked.source==='failure')origin={kind:'failure',observed:asked.failure.observed}
  else if(asked.source==='maintenance')
    origin={kind:'maintenance',versionId:asked.maintenance.versionId,feedback:asked.maintenance.feedback}
  const status:Status=gaps.some(gap=>STOPPING.has(gap.code))?'blocked':questions.length>0?'clarification':'ready'
  return {
    kind:asked.source,
    revision:held.revision+1,
    parent:held.revision,
    baseline:{revision:held.revision,digest:digest(said)},
    target:asked.target,
    scheduled:asked.target.versionId!==null,
    origin,
    behaviours,known,nonGoals,criteria,questions,
    excluded:[...barred.values()],
    settled,
    gaps,
    status,
  }
}

// Why a decision no longer holds, or null while it does.
function changeSince(decision:Decision,held:Baseline,barred:ReadonlyMap<string,Excluded>,target:Target):string|null{
  const chosen=held.readings.find(reading=>reading.id===decision.reading) as Reading
  const notOffered=barred.get(chosen.id)
  if(notOffered!==undefined){
    const why=notOffered.by==='rule'?`项目规则 ${notOffered.rule??''}`
      :{unfounded:'没有依据',unconfirmed:'依据未确认', 'fact-missing':'结果无法观察'}[notOffered.by]
    return `口径已不可选（${why}）`
  }
  const group=held.readings.filter(reading=>reading.behaviour===chosen.behaviour&&reading.when===chosen.when
    &&!barred.has(reading.id))
  const now=group.map(reading=>reading.id).sort(),then=Object.keys(decision.decidedOn.readings).sort()
  if(canonicalJson(now)!==canonicalJson(then))return '这个问题下可选项有增减'
  for(const reading of group)
    if(decision.decidedOn.readings[reading.id]!==digest(readingWords(reading)))return `口径 ${reading.id} 的文字已修订`
  const behaviour=held.behaviours.find(item=>item.id===chosen.behaviour) as Behaviour
  if(decision.decidedOn.behaviour!==digest([target,behaviourWords(behaviour)]))return '行为陈述已修订'
  const requiredFacts=new Set(group.flatMap(option=>option.observed===undefined?[]:[option.observed]))
  if(requiredFacts.size!==Object.keys(decision.decidedOn.facts).length||
    [...requiredFacts].some(name=>!Object.hasOwn(decision.decidedOn.facts,name)))return '决定所依赖的事实清单已变化'
  for(const [name,value] of Object.entries(decision.decidedOn.facts)){
    const fact=held.facts.find(fact=>fact.name===name)
    if(fact===undefined||fact.value!==value)return `已知事实 ${name} 已变化`
  }
  return null
}

// What to record when this option is chosen: all it was decided on, as it is now.
function decisionToRecord(behaviour:Behaviour,group:readonly Reading[],reading:Reading,held:Baseline,target:Target):Decision{
  const facts:Record<string,number|string>={},readings:Record<string,string>={}
  for(const option of group){
    readings[option.id]=digest(readingWords(option))
    if(option.observed!==undefined)
      facts[option.observed]=(held.facts.find(fact=>fact.name===option.observed) as Fact).value
  }
  return {reading:reading.id,decidedOn:{facts,readings,behaviour:digest([target,behaviourWords(behaviour)])}}
}

const proofsOf=(citations:readonly Citation[],vouched:Vouched):Proof[]=>citations.flatMap((citation):Proof[]=>
  citation.kind==='ref'?[{kind:'ref',ref:citation.ref}]
    :vouched.has(citation.key)?[{kind:'key',key:citation.key,hit:(vouched.get(citation.key) as Hit).id,
      source:(vouched.get(citation.key) as Hit).source as Place}]:[])
const limitsOf=(proofs:readonly Proof[],found:Facts):Limit[]=>{
  const hits=new Set(proofs.flatMap(proof=>proof.kind==='key'?[proof.hit]:[]))
  return found.counterexamples.filter(limit=>hits.has(limit.forHit))
}
// An approved statement is a criterion as it stands, whoever answers the open questions.
function statementCriterion(behaviour:Behaviour,vouched:Vouched,found:Facts):Criterion{
  const proofs:Proof[]=[{kind:'ref',ref:(behaviour.approval as Approval).ref},...proofsOf(behaviour.citations,vouched)]
  return {id:behaviour.id,behaviour:behaviour.id,premise:behaviour.premise,action:behaviour.action,
    expected:{text:behaviour.expected},forbidden:behaviour.forbidden,proofs,counterexamples:limitsOf(proofs,found)}
}
// A reading becomes a criterion only as the one followed: decided, alone, or sharing its result with the others.
function readingCriterion(behaviour:Behaviour,reading:Reading,held:Baseline,vouched:Vouched,found:Facts):Criterion{
  const proofs:Proof[]=[{kind:'ref',ref:(behaviour.approval as Approval).ref},...proofsOf(reading.citations,vouched)]
  const fact=reading.observed===undefined?undefined:held.facts.find(fact=>fact.name===reading.observed)
  return {id:reading.id,behaviour:behaviour.id,premise:reading.when,action:behaviour.action,
    expected:fact===undefined?{text:reading.expected}:{text:reading.expected,value:fact.value},
    forbidden:behaviour.forbidden,proofs,counterexamples:limitsOf(proofs,found)}
}
