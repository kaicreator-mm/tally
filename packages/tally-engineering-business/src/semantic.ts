import {CompactAgentElement,type CompactJob,type Scope} from './compact-agent.ts'
import {digest,requireFact as check} from './tasks/index.ts'

// A small controlled language. OR separates alternatives, AND binds more tightly.
// No eval, executable predicates, inferred defaults or access to a grading suite.
type Scalar=string|boolean|number
type Row=Record<string,Scalar>
type Atom={field:string,op:string,value:Scalar}
type Rules=Atom[][]
const base:Row={n:0,active:false,owner:'A',key:'K',state:'open',tenant:'t1'}
const atom=/^(n|active|owner|key|state|tenant|consent) (=|!=|>=|<=|<|>) ([A-Za-z0-9_-]{1,20})$/
export class RequirementConstraintElement {
 extract(text:string):Rules{
  check(typeof text==='string'&&text.length<=512,'RULE_LENGTH')
  const parts=text.match(/^Accept iff ([^.]+)\.(?: |$)/)
  check(parts&&text.lastIndexOf('Accept iff')===0,'NEEDS_RULE_REVIEW')
  const rules=parts[1]!.split(' OR ').map(part=>part.split(' AND ').map(term=>{
   const match=atom.exec(term)
   check(match,'INVALID_RULE')
   const field=match[1]!,op=match[2]!,raw=match[3]!
   let value:Scalar=raw
   if(field==='n'){
    check(/^-?\d{1,6}$/.test(raw),'INVALID_NUMBER')
    value=Number(raw)
   }else{
    check(op==='='||op==='!=','INVALID_OPERATOR')
    if(field==='active'||field==='consent'){
     check(raw==='true'||raw==='false','INVALID_BOOLEAN')
     value=raw==='true'
    }
   }
   return {field,op,value}
  }))
  check(rules.length<=4&&rules.flat().length<=10,'RULE_LIMIT')
  return rules
 }
}
function test(a:Atom,row:Row){
 const x=row[a.field],v=a.value
 if(a.op==='=')return x===v
 if(a.op==='!=')return x!==v
 if(typeof x!=='number'||typeof v!=='number')return false
 return a.op==='>'?x>v:a.op==='<'?x<v:a.op==='>='?x>=v:x<=v
}
const accepts=(rules:Rules,row:Row)=>rules.some(branch=>branch.every(a=>test(a,row)))
export class RuleConsistencyElement {
 table(rules:Rules){
  // Representative partitions of integer thresholds, equality classes and optional consent.
  const fields=[...new Set(rules.flat().map(a=>a.field))]
  let rows:Row[]=[base]
  for(const field of fields){
   const atoms=rules.flat().filter(a=>a.field===field)
   const domain=new Set<Scalar|undefined>()
   if(field==='active'||field==='consent'){
    domain.add(true).add(false)
    if(field==='consent')domain.add(undefined)
   }else if(field==='n'){
    for(const {value:v} of atoms)domain.add(+v-1).add(+v).add(+v+1)
   }else{
    for(const a of atoms)domain.add(a.value)
    domain.add('') // empty string is outside the literal alphabet
   }
   check(rows.length*domain.size<=4096,'TABLE_LIMIT')
   rows=rows.flatMap(r=>Array.from(domain,v=>v===undefined?{...r}:{...r,[field]:v}))
  }
  for(const b of rules)check(rows.some(r=>b.every(a=>test(a,r))),'IMPOSSIBLE_BRANCH')
  check(rows.some(r=>!accepts(rules,r)),'UNCONDITIONAL_POLICY')
  return rows.map(row=>({row,accept:accepts(rules,row)}))
 }
}
export class BoundaryCaseElement {
 generate(rules:Rules){
  const table=new RuleConsistencyElement().table(rules)
  const fields=new Set(rules.flat().map(a=>a.field))
  const pairs=[]
  for(const field of fields){
   const seen=new Map<string,typeof table[number]>()
   for(const sample of table){
    const other={...sample.row}
    delete other[field]
    const key=JSON.stringify(other)
    const prior=seen.get(key)
    if(prior&&prior.accept!==sample.accept){
     const project=({row,accept}:typeof sample)=>[Object.fromEntries(Object.entries(row).filter(([k])=>fields.has(k))),accept]
     pairs.push([project(prior),project(sample)])
     break
    }
    seen.set(key,sample)
   }
  }
  return pairs
 }
}
export type Observation={row:Row,expected:boolean,observed:boolean|'NON_BOOLEAN'}
export class CounterexampleElement {
 select(items:Observation[]){
  const out:Observation[]=[],seen=new Set<string>()
  for(const x of items){
   if(x.expected===x.observed)continue
   const k=String(x.expected)+'/'+String(x.observed)
   if(!seen.has(k)){seen.add(k);out.push(x)}
  }
  // Include a distinct second row even if failures are all false negatives.
  for(const x of items){
   if(out.length>=3)break
   if(x.expected!==x.observed&&!out.some(y=>digest(y.row)===digest(x.row)))out.push(x)
  }
  return out.slice(0,3)
 }
}
export class SemanticDiagnosisElement {
 explain(rules:Rules,examples:Observation[]){
  return examples.map(({row,expected,observed})=>{
   check(accepts(rules,row)===expected,'RULE_EXAMPLE_CONFLICT')
   const rejectedBy=rules.map(branch=>branch.flatMap((a,i)=>test(a,row)?[]:[i+1]))
   return {row,expected,observed,rejectedBy,issue:observed==='NON_BOOLEAN'?'TYPE':
    expected?'EXTRA_RESTRICTION':'MISSING_RESTRICTION'}
  })
 }
}
export class WorkflowSelectionElement {
 choose(rules:Rules,repair:boolean){
  return repair?'diagnose':rules.flat().length>1?'boundaries':'compact'
 }
}
export class RepairPlanningElement {
 plan(scope:Scope){
  return {only:scope,action:scope==='service'?'Preserve policy. Check ordering, aggregation and empty input.':
   scope==='policy'?'Preserve service. Check every alternative. Remove filters absent from the rule.':
   'Restore the two module interfaces. Do not change the contract.'}
 }
}
// Reuse the SDK recognition/handling, strict protocol and unchanged write-scope checks.
export class SemanticAgentElement extends CompactAgentElement {
 readonly #text:string
 readonly #initialOnly:boolean
 constructor(call:(s:string)=>Promise<string>,text:string,initialOnly=false){
  super(call);this.#text=text;this.#initialOnly=initialOnly
 }
 override prepare(job:CompactJob){
  const prepared=super.prepare(job)
  if(job.question&&!job.answer)return prepared
  let text=this.#text
  if(job.question){
   const exception=job.answer?.match(/^Also accept iff ([^.]+)\.$/)
   check(exception,'UNRESOLVED_EXCEPTION')
   text=text.replace('.',()=> ' OR '+exception[1]+'.')
  }
  const rules=new RequirementConstraintElement().extract(text)
  for(const item of job.examples){
   check(Array.isArray(item)&&item.length===2&&Array.isArray(item[0])&&
    Array.isArray(item[1]?.policy)&&item[0].length===item[1].policy.length,'EXAMPLE_SHAPE')
   for(const [i,row] of item[0].entries()){
    check(row&&typeof row==='object'&&accepts(rules,row)===item[1].policy[i],'RULE_EXAMPLE_CONFLICT')
   }
  }
  const pairs=new BoundaryCaseElement().generate(rules)
  const fields=[...new Set(rules.flat().map(a=>a.field))]
  const mode=new WorkflowSelectionElement().choose(rules,!!job.evidence)
  if(mode==='compact'||(job.evidence&&this.#initialOnly))return prepared
  const msg=JSON.parse(prepared.input)
  const plan=job.evidence?new RepairPlanningElement().plan(prepared.scope):undefined
  msg.semantic={mode,fields,logic:'OR of AND clauses. Only listed policy fields matter. Missing consent differs from true and false.',
   pairs:pairs.slice(0,job.evidence?1:3),plan}
  if(job.evidence&&prepared.scope==='policy'){
   const w=job.evidence.witness as {examples?:Observation[]}
   if(w?.examples?.length){
    const selected=new CounterexampleElement().select(w.examples)
    msg.repair.example=new SemanticDiagnosisElement().explain(rules,selected)
   }
  }
  const input=JSON.stringify(msg)
  check(input.length<=32768,'CONTEXT_REQUIRES_SPLIT')
  return {...prepared,input,inputDigest:digest(input)}
 }
}
