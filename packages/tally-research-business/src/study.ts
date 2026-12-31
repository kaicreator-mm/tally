import {parseManifestJSON,type Manifest,type Step} from '../../tally-contracts/src/extensions.ts'
import {directions,missingTerms} from '../../tally-translation-business/src/index.ts'

const flow:[string,Step['phase'],number[]][]=[
 ['hypothesis','requirements',[1,2,3]],['register-study','architecture',[4,5,6,7]],
 ['observe-study','implementation',[9]],['compare','testing',[8,10]],['publish-study','operations',[11,12]]
]
export function studyExtension(base:Manifest):Manifest{
 return {...base,version:'0.2.0',steps:flow.map(([id,phase,cards],i)=>({
  id,phase,skill:'research.'+id,parents:i?[flow[i-1]![0]]:[],
  knowledge:cards.map(k=>'research.R'+String(k).padStart(2,'0'))
 }))}
}

type Sample={id:string,scenario:string,direction:string,terms:string[]}
type Design={hypothesis:string,protocol:string,baseline:string,candidate:string,budget:number,
 minQuality:number,maxFailures:number,samples:Sample[]}
type Run={sample:string,arm:string,budget:number,protocol:string,failure?:string,
 quality:number,ms:number,mib:number,output:string}
function check(ok:unknown){if(!ok)throw Error('STUDY_INPUT')}
const label=(s:string)=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=256
const number=(x:number,max=1e9)=>Number.isFinite(x)&&x>=0&&x<=max
const fields=(o:object,keys:string)=>Object.keys(o).sort().join(' ')===keys.split(' ').sort().join(' ')
export function register(raw:string,bilingual:boolean){
 const d=parseManifestJSON(raw) as Design
 check(fields(d,'hypothesis protocol baseline candidate budget minQuality maxFailures samples'))
 check([d.hypothesis,d.protocol,d.baseline,d.candidate].every(label)&&d.baseline!==d.candidate)
 check(number(d.budget)&&d.budget>0&&number(d.minQuality,100)&&Number.isSafeInteger(d.maxFailures)&&d.maxFailures>=1)
 check(Array.isArray(d.samples)&&d.samples.length&&d.samples.length<=128&&d.maxFailures<=2*d.samples.length)
 check(new Set(d.samples.map(s=>s.id)).size===d.samples.length)
 for(const s of d.samples){
  check(fields(s,'id scenario direction terms')&&label(s.id)&&label(s.scenario))
  check(bilingual?directions.includes(s.direction):s.direction==='all')
  check(Array.isArray(s.terms)&&s.terms.length<=(bilingual?16:0)&&s.terms.every(label)&&new Set(s.terms).size===s.terms.length)
 }
 if(bilingual)check(directions.every(dir=>d.samples.some(s=>s.direction===dir)))
 return d
}

export function report(d:Design,raw:string){
 const runs=parseManifestJSON(raw) as Run[]
 check(Array.isArray(runs)&&runs.length>0&&runs.length<=2*d.samples.length)
 const failures:Run[]=[]
 const index=new Map<string,Run>()
 const key=(sample:string,arm:string)=>JSON.stringify([sample,arm])
 for(const r of runs){
  const id=key(r.sample,r.arm)
  check(!index.has(id)&&d.samples.some(s=>s.id===r.sample)&&[d.baseline,d.candidate].includes(r.arm))
  check(r.protocol===d.protocol&&r.budget===d.budget)
  if('failure' in r){
   check(fields(r,'sample arm protocol budget failure')&&label(r.failure!))
   failures.push(r)
  }else check(fields(r,'sample arm protocol budget quality ms mib output')&&number(r.quality,100)&&
    number(r.ms)&&number(r.mib)&&typeof r.output==='string'&&r.output.length<=2048)
  index.set(id,r)
 }
 const missing=d.samples.flatMap(s=>[d.baseline,d.candidate].filter(a=>!index.has(key(s.id,a))).map(arm=>({sample:s.id,arm})))
 const common={design:d,runs,failures,missing,automaticPromotion:false,measurement:'declared'}
 if(failures.length||missing.length)return {...common,status:failures.length>=d.maxFailures?'STOPPED':'INCOMPLETE',comparison:null}
 const pairs=d.samples.map(s=>{
  const a=index.get(key(s.id,d.baseline))!,b=index.get(key(s.id,d.candidate))!
  return {...s,delta:b.quality-a.quality,baseline:a.quality,candidate:b.quality,msDelta:b.ms-a.ms,
   baselineMs:a.ms,candidateMs:b.ms,peakMiB:b.mib,baseMiB:a.mib,
   baselineMissing:missingTerms(s.terms,a.output),candidateMissing:missingTerms(s.terms,b.output)}
 })
 const comparison=[...new Set(pairs.map(p=>p.direction))].map(direction=>{
  const group=pairs.filter(p=>p.direction===direction)
  const mean=(f:(r:typeof pairs[number])=>number)=>group.reduce((v,p)=>v+f(p),0)/group.length
  const losses=group.filter(p=>p.delta<0).map(p=>p.id)
  const eligible=!losses.length&&group.every(p=>p.candidate>=d.minQuality&&!p.candidateMissing.length)
  return {direction,count:group.length,scenarios:[...new Set(group.map(p=>p.scenario))],losses,
   qualityDelta:mean(p=>p.delta),eligible,resources:eligible?{baselineMs:mean(p=>p.baselineMs),
    candidateMs:mean(p=>p.candidateMs),baselineMiB:Math.max(...group.map(p=>p.baseMiB)),
    candidateMiB:Math.max(...group.map(p=>p.peakMiB))}:null}
 })
 return {...common,status:comparison.every(c=>c.eligible)?'QUALIFIED':'NEGATIVE',pairs,comparison}
}
