// Offline consistency checks. Digest pins come from independent records.
// The caller must authenticate receipts and verify identities out of band.
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {intents} from './intents.mjs'

export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const arms=Object.freeze(['human','direct','tally'])
const unique=xs=>Array.isArray(xs)&&xs.length>0&&new Set(xs).size===xs.length
export const named=x=>typeof x==='string'&&x.trim()===x&&x.length>0
export const git=x=>named(x)&&/^[a-f0-9]{40}$/.test(x)
export const ref=x=>named(x)&&/^[a-f0-9]{64}$/.test(x)
const positive=x=>Number.isSafeInteger(x)&&x>0
const costs=['elapsedMs','userMs','costMicros','rework','interventions','regressions','falseAccepts','changedFiles','deliveryMs','recoveryMs']
const outcomes=['PASS','FAIL','NOT_OBSERVABLE','NOT_RUN','UNKNOWN','REFUSED','TRUNCATED','NO_MODEL']
const stages=['first','submitted','final']
const numbered=(prefix,n)=>Array.from({length:n},(_,i)=>prefix+String(i+1).padStart(2,'0'))
export const obligations=Object.freeze([
  ...numbered('J',8),...numbered('AC',10),...intents,
  '375','390','768','1280','1440','keyboard','focus','zh','en','reduced-motion',
  'no-access','offline','dm0-fallback','dm1-evaluation','first-run','rollback'
])

export function register(plan){
  assert(git(plan.sha)&&git(plan.tree)&&plan.contract==='F1+R1','target')
  for(const k of ['validator','agent','tools','permissions','budget','stop','differences']){
    assert(named(plan[k]),k)
  }
  assert(named(plan.resources)&&named(plan.costUnit),'resource rules')
  for(const arm of arms){
    assert(named(plan.operators?.[arm])&&plan.operators[arm]!==plan.validator,'pre-registered operator')
  }
  assert(positive(plan.minPairs)&&unique(plan.tasks.map(t=>t.id)),'empty or duplicate enrollment')
  for(const t of plan.tasks){
    assert(named(t.id)&&ref(t.material)&&ref(t.criteria),'unbound task')
    assert(unique(t.checks)&&t.checks.every(named),'checklist')
  }
  return digest({protocol:'v220-r3-preflight-1',arms,costs,stages,outcomes,obligations,plan})
}

function summarize(rows,total){
  const report={total}
  for(const stage of stages){
    const n=key=>rows.filter(row=>row[stage]===key).length
    report[stage]={pass:n('PASS'),fail:n('FAIL'),missing:total-n('PASS')-n('FAIL'),
      reasons:Object.fromEntries(outcomes.slice(2).map(key=>[key,n(key)]))}
  }
  for(const key of costs){
    const known=rows.map(r=>r[key]).filter(x=>x!==null)
    const subtotal=known.reduce((a,b)=>a+b,0)
    assert(Number.isSafeInteger(subtotal),'metric overflow')
    report[key]={subtotal,unknown:total-known.length,total:known.length===total?subtotal:null}
  }
  return report
}

export function compareArms(plan,pin,rows){
  assert.equal(register(plan),pin,'pre-registration changed')
  const tasks=new Map(plan.tasks.map(t=>[t.id,t]))
  const taken=new Map(arms.map(arm=>[arm,new Map()]))
  const copies=new Set(),runs=new Set(),raw=new Set(),ledger=new Set()
  for(const r of rows){
    const task=tasks.get(r.task),arm=taken.get(r.arm)
    assert(r.plan===pin&&task&&arm&&!arm.has(r.task),'wrong or repeated row')
    assert(r.validator===plan.validator&&named(r.actor)&&r.actor!==r.validator,'self-review')
    assert.equal(r.actor,plan.operators[r.arm],'unregistered operator')
    assert.equal(r.agent,r.arm==='human'?null:plan.agent,'agent mismatch')
    assert.deepEqual(r.checks,task.checks,'changed obligations')
    assert(named(r.copy)&&!copies.has(r.copy)&&named(r.run)&&!runs.has(r.run),'shared workspace or run')
    assert(named(r.decision)&&ref(r.raw)&&!raw.has(r.raw),'decision or receipt')
    copies.add(r.copy);runs.add(r.run);raw.add(r.raw)
    for(const k of stages){
      assert(outcomes.includes(r[k]),k)
      if(k!=='first'&&['PASS','FAIL'].includes(r[k])){
        assert(git(r[k+'Sha'])&&git(r[k+'Tree']),'missing version')
      }
    }
    for(const k of costs)assert(r[k]===null||(Number.isSafeInteger(r[k])&&r[k]>=0),k)
    assert(r.userMs===null||r.elapsedMs===null||r.userMs<=r.elapsedMs,'invalid durations')
    assert(r.submitted!=='PASS'||r.final!=='FAIL'||r.regressions===null||r.regressions>0,'lost regression')
    assert(named(r.request)&&named(r.attempt)&&ref(r.input)&&ref(r.material)&&ref(r.criteria),'input binding')
    assert(r.material===task.material&&r.criteria===task.criteria,'source drift')
    assert(Array.isArray(r.history)&&r.history.length>0&&r.history.every(ref),'attempt ledger')
    for(const entry of r.history){
      assert(!ledger.has(entry),'reused attempt')
      ledger.add(entry)
    }
    assert.equal(r.history.at(-1),r.raw,'last result mismatch')
    arm.set(r.task,r)
  }
  const paired=[],absent=[]
  for(const task of tasks.keys()){
    const group=arms.map(arm=>taken.get(arm).get(task))
    group.forEach((row,i)=>{if(!row)absent.push({task,arm:arms[i]})})
    if(group.every(row=>row?.final==='PASS')){
      paired.push({task,elapsedMs:Object.fromEntries(group.map(r=>[r.arm,r.elapsedMs]))})
    }
  }
  const known=rows.every(r=>stages.every(k=>['PASS','FAIL'].includes(r[k]))&&
    ['elapsedMs','userMs','rework','regressions'].every(k=>r[k]!==null))
  const complete=absent.length===0&&rows.every(r=>['PASS','FAIL'].includes(r.final))
  return {pin,complete,absent,paired,rows,
    arms:Object.fromEntries(arms.map(arm=>[arm,summarize([...taken.get(arm).values()],tasks.size)])),
    conclusion:complete&&known&&paired.length>=plan.minPairs?'DESCRIPTIVE_ONLY':'OBSERVATION_ONLY'}
}

export function qualifyInstalled(plan,products,records){
  register(plan)
  const missing=new Set(),problems=[],sources=new Set()
  for(const os of ['linux','win32']){
    if(!ref(products[os])||products.linux===products.win32)problems.push('artifact:'+os)
    for(const item of obligations)missing.add(os+'/'+item)
  }
  for(const r of records){
    const key=r.platform+'/'+r.item
    if(!['linux','win32'].includes(r.platform)||!obligations.includes(r.item)||!missing.delete(key)||r.sha!==plan.sha||r.tree!==plan.tree||r.artifact!==products[r.platform]||
        r.validator!==plan.validator||r.source!=='native-install'||r.status!=='PASS'||
        !positive(r.discovered)||r.passed!==r.discovered||r.failed!==0||r.skipped!==0||r.exitCode!==0||
        !named(r.environment)||!named(r.run)||!named(r.subject)||r.contract!==plan.contract||
        !ref(r.before)||!ref(r.after)||!ref(r.raw)||sources.has(r.raw)){
      problems.push(key)
    }
    sources.add(r.raw)
  }
  return {complete:!problems.length&&!missing.size,missing:[...missing],problems,checks:records.length}
}

export function independentReport(input,pin){
  const comparison=compareArms(input.plan,pin,input.rows)
  const installed=qualifyInstalled(input.plan,input.products,input.records)
  return {comparison,installed,sha:input.plan.sha,tree:input.plan.tree,products:input.products,
    complete:comparison.complete&&installed.complete,evidence:digest(input),qualification:'NOT_ISSUED'}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [mode,path,pin]=process.argv.slice(2)
  assert(['register','check'].includes(mode),'register plan.json | check observations.json expectedPin')
  const data=JSON.parse(readFileSync(path,'utf8'))
  if(mode==='register')console.log(register(data))
  else{
    const result=independentReport(data,pin)
    console.log(JSON.stringify(result))
    if(!result.complete)process.exitCode=2
  }
}
