// The rules over native dependencies and over readiness, as pure functions. An edge runs from the
// task that blocks to the task that is blocked; an edge counts only when both of its ends were
// read; a task is ready only when every rule before it has passed, and never by falling back.
import test from 'node:test'
import assert from 'node:assert/strict'
import {load,REPO} from './fixtures.mjs'

const {edgesOf,loop,closure}=await load('claims/edges.ts')
const {assess}=await load('claims/readiness.ts')
const page=(list,stateOf=()=>['open',null])=>({items:list.map(number=>({number,repo:REPO,state:stateOf(number)[0],stateReason:stateOf(number)[1]})),
  pages:1,perPage:100})
const view=(subject,blockedBy,blocking)=>({subject,blockedBy:page(blockedBy),blocking:page(blocking)})
// The frozen example: A01 (681) blocks A02 (684); A02 blocks A03 (682).
const GRAPH=[view(681,[],[684]),view(684,[681],[682]),view(682,[684],[])]

test('an edge runs from the task that blocks to the task it blocks: A01 → A02 is A02 blocked by A01',async()=>{
  assert.deepEqual(edgesOf(GRAPH[1]),[{from:681,to:684},{from:684,to:682}])
  assert.deepEqual(edgesOf(GRAPH[0]),[{from:681,to:684}])
})
test('the loop is closed only where both ends were read: an edge seen from one end is named, not counted',async()=>{
  const whole=loop(GRAPH)
  assert.deepEqual(whole,{edges:[{from:681,to:684},{from:684,to:682}],unclosed:[],unreadable:[]})
  // #681 does not list #684 among what it blocks: the same edge, read from one end only.
  const oneEnd=loop([view(681,[],[]),GRAPH[1]])
  assert.deepEqual(oneEnd.edges,[])
  assert.deepEqual(oneEnd.unclosed,[{from:681,to:684,seenFrom:684}])
  // An edge the other way round does not exist: #684 blocking #681 while #681 lists #684 as a blocker is still one direction.
  const reversed=loop([view(681,[684],[]),view(684,[],[681])])
  assert.deepEqual([reversed.edges,reversed.unclosed],[[{from:684,to:681}],[]])
})
test('a task whose pages could not be read is a gap in the loop, and nothing that touches it is counted',async()=>{
  const read=loop([{subject:684,blockedBy:page([681]),blocking:null},GRAPH[0]])
  assert.deepEqual([read.edges,read.unreadable],[[],[684]])
  assert.deepEqual(read.unclosed,[],'an unreadable end leaves no half edge to count or to name')
})
test('the complete dependency is every task up the chain, each once, and the open ones are named',async()=>{
  assert.deepEqual(closure(682,GRAPH),{blockers:[684,681],open:[684,681],cycle:null,unreadable:[]})
  // Two roads to one blocker: the blocker once, however many ways lead to it.
  assert.deepEqual(closure(683,[view(683,[681,682],[]),view(682,[681],[]),view(681,[],[682,683])]).blockers,[681,682])
  // A01 is finished: still part of the dependency, no longer among the open ones.
  const closed=GRAPH.map(v=>({subject:v.subject,
    blockedBy:page(v.blockedBy.items.map(i=>i.number),n=>n===681?['closed','completed']:['open',null]),
    blocking:page(v.blocking.items.map(i=>i.number),n=>n===681?['closed','completed']:['open',null])}))
  assert.deepEqual(closure(682,closed),{blockers:[684,681],open:[684],cycle:null,unreadable:[]})
})
test('a cycle is found and named by its path: a task that blocks itself through others is never ready',async()=>{
  const ring=[view(681,[682],[]),view(684,[681],[682]),view(682,[684],[681])]
  const read=closure(682,ring)
  assert.deepEqual(read.cycle,[682,684,681,682])
  const self=[{...view(684,[684],[])}]
  assert.deepEqual(closure(684,self).cycle,[684,684])
})
test('a blocker whose own pages could not be read stops the walk and is named: the dependency is not whole',async()=>{
  const broken=[{subject:684,blockedBy:page([681]),blocking:page([682])},{subject:681,blockedBy:null,blocking:page([684])},view(682,[684],[])]
  const read=closure(682,broken)
  assert.deepEqual([read.blockers,read.unreadable],[[684,681],[681]])
})

const base={
  access:'write',boundRepo:'repo_widgets',knownVersion:true,target:{repoId:'repo_widgets',issue:684},
  head:{expected:'ab'.repeat(20),actual:'ab'.repeat(20),unreadable:false},
  dependencies:{complete:true,open:[],cycle:null,gaps:[]},
  writeSet:['apps/web/src/a.ts'],holders:[],now:'2026-12-21T10:00:00.000Z',
}
const facts=(extra={})=>({...structuredClone(base),...extra})
// A stopped verdict carries the refusal itself: the code the client reads, where it is repaired,
// and the status it is answered with.
const stopped=(reason,{action,status,retryable=false,...extra}={})=>({kind:'stopped',code:status===404?'NOT_FOUND':reason,reason,action,status,retryable,...extra})
const table=[
  ['no access to the project: refused before anything is read, and the project is not named',facts({access:null,head:{...base.head,unreadable:true}}),stopped('ACCESS_REVOKED',{action:null,status:404})],
  ['read-only access does not claim',facts({access:'read'}),stopped('ACCESS_REVOKED',{action:'requestAccess',status:403})],
  ['the task belongs to another repository than the project is bound to',facts({target:{repoId:'repo_other',issue:684}}),stopped('TARGET_MISMATCH',{action:'bindProject',status:422})],
  ['the version is not one of the project\'s',facts({knownVersion:false}),stopped('TARGET_MISMATCH',{action:'bindProject',status:422})],
  ['the issue the task is bound to belongs to another repository',facts({nativeElsewhere:true}),stopped('TARGET_MISMATCH',{action:'bindProject',status:422})],
  ['the head could not be read now',facts({head:{...base.head,unreadable:true}}),stopped('HEAD_UNREADABLE',{action:'retry',status:503,retryable:true})],
  ['the head moved since the request was prepared',facts({head:{...base.head,actual:'cd'.repeat(20)}}),stopped('HEAD_MOVED',{action:'refresh',status:409})],
  ['a page of the dependencies was missed',facts({dependencies:{complete:false,open:[],cycle:null,gaps:['BLOCKED_BY_681']}}),
    stopped('DEPENDENCIES_INCOMPLETE',{action:'readNativeEdges',status:503,retryable:true,gaps:['BLOCKED_BY_681']})],
  ['the dependencies form a cycle',facts({dependencies:{complete:true,open:[],cycle:[684,681,684],gaps:[]}}),stopped('CYCLE',{action:null,status:422})],
  ['a task it depends on is not finished',facts({dependencies:{complete:true,open:[681],cycle:null,gaps:[]}}),stopped('BLOCKED',{action:null,status:409,blockers:[681]})],
  ['another writer holds an overlapping lease',facts({holders:[{claimId:'c1',subject:'id_alice',taskId:'A03',state:'HELD',ownerState:'alive',expiresAt:'2026-12-21T10:05:00.000Z',generation:1}]}),
    stopped('LEASE_HELD',{action:'retry',status:409,holders:['c1']})],
  ['the holder\'s lease ran out but its process is alive: not to be bypassed',facts({holders:[{claimId:'c1',subject:'id_alice',taskId:'A03',state:'EXPIRED',ownerState:'alive',expiresAt:'2026-12-21T09:55:00.000Z',generation:1}]}),
    stopped('LEASE_OWNER_ALIVE',{action:null,status:409,holders:['c1']})],
  ['the holder\'s lease ran out and its process cannot be checked',facts({holders:[{claimId:'c1',subject:'id_alice',taskId:'A03',state:'EXPIRED',ownerState:'unknown',expiresAt:'2026-12-21T09:55:00.000Z',generation:1}]}),
    stopped('LEASE_OWNER_UNKNOWN',{action:null,status:409,holders:['c1']})],
]
test('the readiness table resolves in a fixed order, one rule at a time, each with where it is repaired',async()=>{
  for(const [name,input,expected] of table)assert.deepEqual(assess(input).verdict,expected,name)
})
test('a writer is ready when every rule passed; the revision it must state is the sum of the generations it saw',async()=>{
  const ready=assess(facts({holders:[{claimId:'c1',subject:'id_alice',taskId:'A03',state:'EXPIRED',ownerState:'dead',expiresAt:'2026-12-21T09:55:00.000Z',generation:1},
    {claimId:'c2',subject:'id_bob',taskId:'A04',state:'EXPIRED',ownerState:'dead',expiresAt:'2026-12-21T09:55:00.000Z',generation:2}]}))
  assert.deepEqual([ready.ready,ready.verdict],[true,{kind:'ready',readOnly:false,revision:3,takingOver:['c1','c2']}])
})
test('a task that writes nothing is ready without a lease, whoever holds one',async()=>{
  const ready=assess(facts({writeSet:[],holders:[{claimId:'c1',subject:'id_alice',taskId:'A03',state:'HELD',ownerState:'alive',expiresAt:'2026-12-21T10:05:00.000Z',generation:1}]}))
  assert.deepEqual([ready.ready,ready.verdict],[true,{kind:'ready',readOnly:true,revision:0,takingOver:[]}])
})
test('the first rule that applies wins: each rule is placed above the ones it outranks',async()=>{
  const reason=f=>{const v=assess(f).verdict;return v.kind==='stopped'?v.reason:v.kind}
  const worst=facts({access:null,target:{repoId:'repo_other',issue:684},head:{...base.head,unreadable:true},dependencies:{complete:false,open:[681],cycle:[1,2,1],gaps:['g']},
    holders:[{claimId:'c1',subject:'id_alice',taskId:'A03',state:'HELD',ownerState:'alive',expiresAt:'x',generation:1}]})
  assert.equal(reason(worst),'ACCESS_REVOKED')
  assert.equal(reason({...worst,access:'write'}),'TARGET_MISMATCH')
  assert.equal(reason({...worst,access:'write',target:base.target}),'HEAD_UNREADABLE')
  assert.equal(reason({...worst,access:'write',target:base.target,head:base.head}),'DEPENDENCIES_INCOMPLETE')
  assert.equal(reason({...worst,access:'write',target:base.target,head:base.head,dependencies:{...worst.dependencies,complete:true}}),'CYCLE')
  assert.equal(reason({...worst,access:'write',target:base.target,head:base.head,dependencies:{...worst.dependencies,complete:true,cycle:null}}),'BLOCKED')
  assert.equal(reason({...worst,access:'write',target:base.target,head:base.head,dependencies:base.dependencies}),'LEASE_HELD')
})
test('a local task with no native issue judges no native dependency',async()=>{
  const local=assess(facts({target:{repoId:'repo_widgets',issue:null},dependencies:{complete:false,open:[],cycle:null,gaps:['x']}}))
  assert.equal(local.ready,true,'nothing native was asked for, so nothing native is missing')
})
test('a caller whose view is older than the resources takes nothing over: the revision is judged once no lease is in force',async()=>{
  const why=f=>{const v=assess(f).verdict;return v.kind==='stopped'?v.reason:v.kind}
  const runOut={claimId:'c1',subject:'id_alice',taskId:'A03',state:'EXPIRED',ownerState:'dead',expiresAt:'2026-12-21T09:55:00.000Z',generation:1}
  const stale=facts({holders:[runOut],revision:1,statedRevision:0})
  assert.equal(why(stale),'REVISION_CONFLICT')
  // With the revision as it is, the lease that ran out is taken over; with a lease in force, the lease comes first.
  assert.equal(why({...stale,statedRevision:1}),'ready')
  assert.equal(why({...stale,statedRevision:1,holders:[{...runOut,state:'HELD',ownerState:'alive'}]}),'LEASE_HELD')
  // The rule holds for a holder that still runs too: a stale view is answered as stale, and read again.
  assert.equal(why({...stale,holders:[{...runOut,ownerState:'alive'}]}),'REVISION_CONFLICT')
  assert.equal(why({...stale,statedRevision:1,holders:[{...runOut,ownerState:'alive'}]}),'LEASE_OWNER_ALIVE')
  // Nothing stated, nothing checked: the rule is for a claim that states a revision.
  assert.equal(why(facts({holders:[runOut],revision:1})),'ready')
})
test('assess is pure and reads the facts only',async()=>{
  const input=facts(),before=structuredClone(input)
  const first=assess(input),second=assess(input)
  assert.deepEqual(input,before)
  assert.deepEqual(first,second)
  assert.equal(JSON.stringify(first).includes('ab'.repeat(20)),false,'the answer names no commit')
})
