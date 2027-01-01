import test from 'node:test'
import assert from 'node:assert/strict'
import {preview} from './preview.mjs'
import {compare,checkViews,devComparison} from './checks.mjs'
const ft={type:'model.finetune'}
const all={...ft,buildData:true,generate:true,translation:true,tokenizer:true,distill:true,preference:true}
const plans=['data.dataset','research.study','research.review','model.train','model.finetune','model.evaluate','model.compress'].map(type=>({type}))
plans.push(all,{type:'research.study',modelTrial:true,translation:true},{type:'data.dataset',translation:true,generate:true})
for(const req of plans)test(JSON.stringify(req),()=>{
  const p=preview(req)
  assert.equal(p.standing,'PLAN_ONLY')
  assert.equal(p.digest,preview(req).digest)
  assert(!p.domains.includes('software'))
  const ancestors=new Set()
  function visit(id){
    if(ancestors.has(id))return
    const n=p.nodes.find(x=>x.id===id)
    assert(n.checks.length>0)
    for(const c of n.context)assert(p.domains.includes(c.domain)&&c.sources.every(s=>p.refs[s]))
    ancestors.add(id);n.parents.forEach(visit)
  }
  visit(p.exit);assert.equal(ancestors.size,p.nodes.length)
})
test('all knowledge reachable',()=>assert.equal(new Set(plans.flatMap(r=>preview(r).nodes.flatMap(n=>n.context.map(c=>c.id)))).size,54))
test('existing FIT never triggers data generation',()=>assert.deepEqual(preview(ft).domains,['engineering','model']))
test('dictionary has no FIT requirement',()=>assert(!preview(plans[0]).nodes.some(n=>n.id==='isolate')))
test('explicit cross-domain binding',()=>assert.deepEqual(preview(all).nodes.find(n=>n.id==='bind').parents,['base','freeze']))
test('research without model',()=>assert.deepEqual(preview(plans[1]).domains,['engineering','research']))
test('review has no experiment',()=>assert(!preview(plans[2]).nodes.some(n=>n.id==='run')))
test('route existing software or ask',()=>{
 assert.equal(preview({type:'software.develop'}).route,'existing-software')
 assert.equal(preview({}).route,'clarify')
})
test('unknown and out-of-context options fail',()=>{
 for(const r of [{type:'toString'},{...ft,generate:true},{...plans[1],preference:true},{...ft,execute:true}])assert.throws(()=>preview(r))
})
const roles=['FIT','DEV_SELECTION','INDEPENDENT_EVAL']
const views=Object.fromEntries(roles.map((role,i)=>[role,{role,digest:String(i).repeat(64),accepted:true,families:['family'+i]}]))
test('isolated views',()=>checkViews(views))
test('do not relabel or leak',()=>{
 for(const v of [{role:'FIT'},{digest:null},{accepted:false},{families:['family0']},{digest:views.FIT.digest}])
 assert.throws(()=>checkViews({...views,DEV_SELECTION:{...views.DEV_SELECTION,...v}}))
})
const a={pair:'clip',unit:'seconds',metric:'time',protocol:'p',value:10},b={...a,value:8}
test('lower is better for time',()=>assert.deepEqual(compare(a,b,'min'),{delta:-2,gain:2}))
test('no direction or incompatible measurement',()=>{
 assert.throws(()=>compare(a,b))
 for(const x of [{pair:'other'},{unit:'ms'},{protocol:'other'},{value:NaN}])assert.throws(()=>compare(a,{...b,...x},'min'))
})
const v=views.DEV_SELECTION
const c={...a,metric:'COMET',unit:'score',value:0.8,role:v.role,manifest:v.digest,artifact:'a'.repeat(64),format:'direction-score',languagePair:'zh-my'}
const d={...c,value:0.85,artifact:'b'.repeat(64)}
test('actual pair and role',()=>assert.equal(devComparison(c,d,'max',v).baseline,c.artifact))
test('independent, missing manifest and raw D2 do not produce a selection',()=>{
 for(const x of [{role:'INDEPENDENT_EVAL'},{manifest:null},{format:'ComparisonReport'},{artifact:c.artifact},{languagePair:'my-zh'}])
 assert.throws(()=>devComparison(c,{...d,...x},'max',v))
 assert.throws(()=>devComparison({...c,manifest:null},{...d,manifest:null},'max',v))
})
