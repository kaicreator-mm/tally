import test from 'node:test'
import assert from 'node:assert/strict'
import {register,report} from '../../../../packages/tally-research-business/src/study.ts'
import {modelRegistry,registry,resolve} from '../../../../apps/tally-host/src/domains/catalog.ts'
import {valid} from '../../../../apps/tally-host/src/domains/state.ts'

const design={hypothesis:'reduce latency',baseline:'A',candidate:'B',protocol:'v1',budget:10,maxFailures:1,minQuality:80,
 samples:['zh-my','my-zh'].map(direction=>({id:direction,direction,scenario:'travel',terms:['POI']}))}
const runs=design.samples.flatMap(s=>['A','B'].map(arm=>({sample:s.id,arm,quality:80,protocol:'v1',budget:10,ms:1,mib:8,output:'POI'})))
const run=rows=>report(register(JSON.stringify(design),true),JSON.stringify(rows))
test('prior plan remains valid and translation is an optional peer',()=>{
 assert.ok(valid(resolve(modelRegistry,'research.study',[],'pin')))
 for(const type of ['model.finetune','data.dataset','research.study']){
  const plan=resolve(registry,type,['translation'],'pin')
  assert.ok(plan.knowledge.some(c=>c.key==='translation.T01'))
  assert.equal(plan.domains.filter(x=>x==='translation').length,1)
 }
 assert.throws(()=>resolve(registry,'software.development',['translation'],'pin'))
 assert.throws(()=>register(JSON.stringify({...design,samples:design.samples.slice(1)}),true))
})
test('budget and protocol drift, duplicate and missing arms, failed runs and term violations',()=>{
 for(const extra of [{budget:11},{protocol:'v2'},{quality:101},{arm:'unknown'},runs[1]])
  assert.throws(()=>run([{...runs[0],...extra},...runs.slice(1)]))
 assert.equal(run(runs.slice(1)).comparison,null)
 const failed=run([{sample:'zh-my',arm:'A',budget:10,protocol:'v1',failure:'OOM'},...runs.slice(1)])
 assert.equal(failed.status,'STOPPED')
 assert.equal(failed.failures.length,1)
 assert.equal(failed.comparison,null)
 assert.equal(run(runs).status,'QUALIFIED')
 assert.equal(run(runs.map((r,i)=>i===1?{...r,output:''}:r)).status,'NEGATIVE')
})
test('aggregate improvement cannot hide a loss in Burmese to Chinese',()=>{
 const r=run(runs.map((x,i)=>({...x,quality:[80,100,90,89][i]})))
 assert.equal(r.status,'NEGATIVE')
 assert.equal(r.comparison[1].resources,null)
 assert.equal(r.comparison[1].qualityDelta,-1)
 assert.equal(r.automaticPromotion,false)
})
