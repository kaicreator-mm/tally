// Offline structural reconciliation. No network, credentials, writes or signing.
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {digest,git,named,ref,independentReport} from '../../acceptance/v01.mjs'
import {expected} from './frozen.mjs'

const pipeline=/^https:\/\/ci\.kaicreator\.com\/repos\/12\/pipeline\/[1-9]\d*\/1$/
const matches=(given,list)=>Array.isArray(given)&&given.length===list.length&&
  new Set(given).size===given.length&&given.every(x=>list.includes(x))
const positive=x=>Number.isSafeInteger(x)&&x>0

export function auditClosure(data){
  const problems=[]
  const need=(ok,reason)=>{if(!ok)problems.push(reason)}
  need(data.repo==='kaicreator-mm/tally'&&data.target==='version/v2.2.0'&&git(data.sha)&&git(data.tree),'target')
  need(data.ads==='2c395c55569fe2edf3f4135f12d3d069e526d0b7'&&data.sdk==='0.11.11','policy')
  need(ref(data.native)&&ref(data.integration)&&ref(data.learning),'audit evidence')
  need(Array.isArray(data.unresolved)&&data.unresolved.length===0,'unresolved')
  const tasks=Array.isArray(data.tasks)?data.tasks:[]
  need(matches(tasks.map(t=>t.id),expected.map(row=>row[0])),'task set')
  const seenPr=new Set(),seenReceipt=new Set(),seenPipeline=new Set()
  for(const [id,number,githubId,blockedBy] of expected){
    const t=tasks.find(row=>row.id===id)
    if(!t){problems.push(id+'/absent');continue}
    const blocking=expected.filter(x=>x[3].includes(number)).map(x=>x[1])
    need(t.number===number&&t.githubId===githubId&&t.completePages===true&&
      matches(t.blockedBy,blockedBy)&&matches(t.blocking,blocking),id+'/native')
    need(t.state==='done'&&positive(t.pr)&&!seenPr.has(t.pr)&&git(t.head)&&git(t.tree)&&
      git(t.merge)&&t.mergedInto===data.sha&&t.rule==='F1+R1',id+'/integration')
    need(ref(t.reviewReceipt)&&ref(t.ownerApproval)&&ref(t.integrationPath),id+'/receipts')
    need(named(t.actor)&&named(t.reviewer)&&t.actor!==t.reviewer&&t.review==='PASS'&&
      t.reviewHead===t.head&&t.reviewTree===t.tree,id+'/review')
    if(id==='V01'||id==='Z01'){
      const builders=new Set(tasks.filter(x=>!['V01','Z01'].includes(x.id)).map(x=>x.actor))
      need(!builders.has(t.actor)&&!builders.has(t.reviewer),id+'/independence')
    }
    const ci=t.ci??{},run=t.tests??{}
    need(ci.sha===t.head&&ci.state==='success'&&ci.context==='ci/woodpecker/pr/ci'&&
      named(ci.url)&&pipeline.test(ci.url)&&!seenPipeline.has(ci.url),id+'/ci')
    need(ref(t.receipt)&&!seenReceipt.has(t.receipt)&&run.sha===t.head&&positive(run.discovered)&&
      run.discovered===run.passed&&run.failed===0&&run.skipped===0&&run.exitCode===0,id+'/tests')
    seenPr.add(t.pr);seenPipeline.add(ci.url);seenReceipt.add(t.receipt)
  }
  return {sha:data.sha,tree:data.tree,complete:!problems.length,problems,
    expected:expected.length,received:tasks.length,index:digest(data),closure:'NOT_ISSUED'}
}

export function assessRelease(data,registration,verifiedIndex){
  const closure=auditClosure(data.index)
  const problems=[]
  if(!closure.complete||closure.index!==verifiedIndex)problems.push('closure')
  let v01
  try{v01=independentReport(data.v01,registration)}
  catch{problems.push('invalid independent report')}
  const decision=data.independentReview
  if(!v01?.complete||v01.sha!==closure.sha||v01.tree!==closure.tree||
     decision?.report!==v01.evidence||decision?.index!==closure.index||
     decision?.status!=='PASS'||!ref(decision?.raw)||!named(decision?.reviewer)||
     decision.reviewer===data.v01.plan.validator||
     data.index.tasks?.find(t=>t.id==='V01')?.actor!==data.v01.plan.validator||
     data.index.tasks?.some(t=>t.actor===decision.reviewer)){
    problems.push('V01 binding or independent review')
  }
  const gates=['U1','U2L','U2W','U3','U4','rollback','staging','critical','full','hidden']
  const seen=new Set()
  for(const key of gates){
    const r=data.gates?.[key]
    if(r?.status!=='PASS'||r.sha!==closure.sha||r.tree!==closure.tree||
        !ref(r.raw)||seen.has(r.raw)||r.report!==v01?.evidence)problems.push(key)
    seen.add(r?.raw)
  }
  return {sha:closure.sha,tree:closure.tree,problems,complete:!problems.length,
    engineering:v01?.installed??null,model:v01?.comparison??null,
    eligibility:problems.length?'HOLD':'READY_FOR_INDEPENDENT_DECISION',
    approval:'NOT_CHECKED',release:'NOT_EXECUTED',targetReadback:'NOT_RUN'}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [mode,path,registration,index]=process.argv.slice(2)
  if(!['closure','release'].includes(mode))throw Error('closure index.json | release evidence.json registrationPin indexPin')
  const data=JSON.parse(readFileSync(path,'utf8'))
  const result=mode==='closure'?auditClosure(data):assessRelease(data,registration,index)
  console.log(JSON.stringify(result))
  if(!result.complete)process.exitCode=2
}
