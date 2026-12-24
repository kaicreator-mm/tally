import test from 'node:test'
import assert from 'node:assert/strict'
import {SemanticAgentElement,RequirementConstraintElement,RuleConsistencyElement,BoundaryCaseElement,
 SemanticDiagnosisElement,CounterexampleElement,CompactAgentElement,digest,modules} from '../../../../packages/tally-engineering-business/v220.ts'
import {bank} from '../../../../scripts/v220/r7/bank.mjs'
import {CandidateCache} from '../../../../scripts/v220/r7/cache.mjs'
import {observe,contract} from '../../../../scripts/v220/r7/development.mjs'
import {metrics} from '../../../../scripts/v220/r7/metrics.mjs'
import {analyze} from '../../../../scripts/v220/r7/analysis.mjs'
const tasks=bank('pilot')
const parser=new RequirementConstraintElement()
const rules=t=>parser.extract(t.answer?t.spec.replace('.',' OR '+t.answer.replace(/^Also accept iff /,'')):t.spec)
const job=t=>({requirement:t.spec,examples:t.dev.slice(0,2),files:t.initial,contract,question:t.question})
const build=(t,off=false)=>new SemanticAgentElement(async()=>{throw Error('unexpected')},t.spec,off)
test('R7 all public and held-out labels agree with the separately written predicates',()=>{
 for(const t of tasks){
  const r=rules(t)
  for(const [rows,expected] of [...t.dev,...t.hidden]){
   const examples=rows.map((row,i)=>({row,expected:expected.policy[i],observed:!expected.policy[i]}))
   new SemanticDiagnosisElement().explain(r,examples)
  }
  assert.ok(new BoundaryCaseElement().generate(r).length)
 }
})
test('R7 grammar refuses free text, executable syntax, wrong types and unsupported fields',()=>{
 for(const x of ['true','n = 8; alert()','owner < A','tenant.a = x','consent = yes','n = true','n != 0 AND ','active = true. Accept iff n = 1'])
  assert.throws(()=>parser.extract('Accept iff '+x+'.'))
})
test('R7 unreachable branches and tautologies cannot become advice',()=>{
 for(const text of ['n > 1 AND n < 2','active = true OR active = false','n = 1 OR n < 0 AND n >= 1'])
  assert.throws(()=>new RuleConsistencyElement().table(parser.extract('Accept iff '+text+'.')))
})
test('R7 representative rows include missing consent, boolean false and both sides of zero',()=>{
 const r=parser.extract('Accept iff consent != false AND n >= 0.')
 const table=new RuleConsistencyElement().table(r)
 assert.equal(table.length,9)
 assert.deepEqual(table.filter(x=>x.accept).map(x=>x.row.n),[0,1,0,1])
 assert.equal(new BoundaryCaseElement().generate(r).length,2)
})
test('R7 compact path for one condition is byte-identical to G and unresolved exception cannot leak',()=>{
 for(const t of tasks.filter(t=>t.question||t.id==='flag-5')){
  const p=build(t).prepare(job(t))
  assert.deepEqual(p,new CompactAgentElement(async()=>'').prepare(job(t)))
  if(t.question){
   assert.ok(!p.input.includes(t.answer))
   assert.throws(()=>build(t).prepare({...job(t),answer:'maybe'}))
   assert.ok(JSON.parse(build(t).prepare({...job(t),answer:t.answer}).input).semantic)
  }
 }
})
test('R7 opposite errors kept, duplicates bounded, model output strings not echoed',()=>{
 const t=tasks[0],input=[{n:3},{n:8},{n:4},{n:0}]
 const {evidence}=observe(()=>JSON.stringify([{result:{policy:[false,true,false,'untrusted'],service:0}}]),
  t.initial,[[input,{policy:[true,false,true,false],service:7}]])
 assert.equal(evidence.scope,'policy')
 const selected=new CounterexampleElement().select(evidence.witness.examples)
 assert.equal(selected.length,3)
 const prepared=build(t).prepare({...job(t),evidence})
 assert.ok(!prepared.input.includes('untrusted'))
 const msg=JSON.parse(prepared.input)
 assert.deepEqual(msg.repair.example.map(x=>x.issue),['EXTRA_RESTRICTION','MISSING_RESTRICTION','TYPE'])
 assert.deepEqual(Object.keys(msg.output),['policy'])
 assert.throws(()=>build(t).prepare({...job(t),evidence:{...evidence,kind:'blind'}}))
 evidence.witness.examples[0].expected=false
 evidence.witness.examples[0].observed=true
 assert.throws(()=>build(t).prepare({...job(t),evidence}),/RULE_EXAMPLE_CONFLICT/)
})
test('R7 H and B share first draft but B reuses compact repair without rule advice',()=>{
 const t=tasks[0],h=build(t),b=build(t,true)
 assert.deepEqual(h.prepare(job(t)),b.prepare(job(t)))
 const {evidence}=observe(()=>JSON.stringify([{result:{policy:[false],service:0}}]),t.initial,
  [[[{n:3}],{policy:[true],service:3}]],false)
 const repair={...job(t),evidence}
 assert.deepEqual(b.prepare(repair),new CompactAgentElement(async()=>'').prepare(repair))
 assert.notEqual(b.prepare(repair).inputDigest,h.prepare(repair).inputDigest)
})
test('R7 SDK handles one call and refuses module overreach',async()=>{
 const t=tasks[0]
 const {evidence}=observe(()=>JSON.stringify([{result:{policy:[false],service:0}}]),t.initial,
  [[[{n:3}],{policy:[true],service:3}]])
 let calls=0
 const agent=new SemanticAgentElement(async()=>{calls++;return JSON.stringify({policy:t.reference[modules[0]],service:'bad'})},t.spec)
 const result=await agent.run({...job(t),evidence})
 assert.equal(result.status,'FAILED')
 assert.equal(result.reason.code,'WRONG_FIELDS')
 assert.equal(calls,1)
})
test('R7 cache binds immutable bytes to commit, parent, tree and digest',()=>{
 const cache=new CandidateCache(),files={...tasks[0].initial}
 const ref={commit:'c',parent:null,tree:'t',candidateDigest:digest(files)}
 cache.remember(ref,files)
 files[modules[0]]='changed'
 assert.throws(()=>cache.remember(ref,files))
 assert.throws(()=>cache.read({...ref,tree:'other'}))
 assert.throws(()=>cache.read(ref)[modules[1]]='changed')
 assert.deepEqual(cache.read(ref),tasks[0].initial)
})
test('R7 accounting separates clarification, draft, failed semantic repair and correction',()=>{
 const attempts=['CLARIFICATION','READY','INVALID_JSON','READY'].map((code,i)=>({code,input:1,output:i}))
 attempts[1].development={passed:false}
 attempts[3].development={passed:true}
 const r=metrics([{attempts,input:4,output:6,time:{prepare:0,model:1,parse:1,git:2,verify:2},passed:true}])
 assert.deepEqual(r.tokens,{ask:1,draft:2,repair:3,correction:4})
 assert.equal(r.rate,1)
 assert.equal(metrics([]).rate,null)
})
test('R7 rejects missing pairs and inconsistent tokens',()=>{
 assert.throws(()=>analyze({jobs:[{id:'x',round:0,arm:'A'}]},[]))
 assert.throws(()=>metrics([{attempts:[],input:1,output:0,time:{}}]))
})
test('R7 conflicting public label prevents dispatch',async()=>{
 const t=tasks[0]
 let count=0
 const agent=new SemanticAgentElement(async()=>{count++;return '{}'},t.spec)
 const r=await agent.run({...job(t),examples:[[[{n:3}],{policy:[false]}]]})
 assert.equal(r.status,'REJECT')
 assert.equal(count,0)
})
