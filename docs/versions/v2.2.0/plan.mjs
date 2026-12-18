// Offline planning utility. Reads only local planning data. No GitHub or model actions.
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const read = name => readFileSync(new URL(name,import.meta.url),'utf8')
const plan=JSON.parse(read('TASK_DAG.json'))
const cards=read('TASK_DAG.md')
const check=p=>{
  assert.equal(p.version,'v2.2.0')
  assert.equal(p.target,'version/v2.2.0')
  assert.equal(p.status,'PROPOSED_NOT_ACTIVE')
  assert.deepEqual(p.prerequisites,['U1','U2L','U2W','U3','U4'])
  const all=new Map(p.nodes.map(n=>[n.id,n])),seen=new Map(),visiting=new Set(),ac=new Set()
  assert.equal(all.size,p.nodes.length)
  function visit(id){
    assert(all.has(id),'unknown dependency '+id)
    assert(!visiting.has(id),'cycle '+id)
    if(seen.has(id))return seen.get(id)
    visiting.add(id)
    const n=all.get(id),ancestors=new Set()
    assert.equal(n.depends.length,new Set(n.depends).size)
    for(const parent of n.depends){
      ancestors.add(parent)
      for(const a of visit(parent))ancestors.add(a)
    }
    visiting.delete(id)
    assert.equal(n.wave,1+Math.max(0,...n.depends.map(x=>all.get(x).wave)))
    seen.set(id,ancestors)
    return ancestors
  }
  for(const n of p.nodes){
    assert.match(n.id,/^[A-Z]\d\d$/)
    visit(n.id)
    assert.equal(n.review,'required')
    assert.equal(n.executor,['V01','Z01'].includes(n.id)?'independent-validator':'builder')
    assert(['M','H'].includes(n.risk))
    for(const k of ['title','design','positive','negative','evidence','verify'])assert(n[k]?.trim())
    assert(n.writes.length>1 && n.requirements.length>0)
    for(const path of n.writes)assert(/^(packages|apps|scripts|tests|docs|\.woodpecker)\/[a-zA-Z0-9_./-]+$|^(package(-lock)?\.json|tsconfig\.base\.json)$/.test(path)&&!path.includes('..')&&!path.includes('//'))
    for(const c of n.requirements){assert.match(c,/^AC(0[1-9]|10)$/);ac.add(c)}
    assert(n.verify==='node scripts/v220/verify.mjs --task '+n.id)
  }
  assert.equal(ac.size,10)
  assert.deepEqual(p.nodes.filter(n=>!n.depends.length).map(x=>x.id),['A01'])
  assert.equal(seen.get('Z01').size,p.nodes.length-1)
  for(const a of p.nodes)for(const b of p.nodes){
    if(a.id>=b.id||seen.get(a.id).has(b.id)||seen.get(b.id).has(a.id))continue
    for(const x of a.writes)for(const y of b.writes)assert(!(x===y||x.endsWith('/')&&y.startsWith(x)||y.endsWith('/')&&x.startsWith(y)),a.id+' '+b.id+' share '+x)
  }
  for(const n of p.nodes){
    const block=cards.split('### '+n.id+' · ')[1]?.split('\n### ')[0]
    assert(block&&[n.title,n.design,n.positive,n.negative,n.verify,n.evidence,...n.writes,...n.requirements].every(x=>block.includes(x)),'stale card '+n.id)
    assert(cards.includes('| '+n.wave+' | '+n.id+' | '+n.title+' | '+(n.depends.join(', ')||'无图内前置')+' | '+n.risk+' |'))
  }
  return all
}
const all=check(plan)
const id=process.argv[2]
if(!id||id==='--check'){
 const mutate=[
   p=>p.nodes[0].depends.push('Z01'),p=>p.nodes[1].depends.push('XX'),p=>p.nodes.push(p.nodes[0]),
   p=>p.nodes[1].negative='',p=>p.nodes[2].writes.push('../private'),
   p=>p.nodes.find(n=>n.id==='K01').writes.push('apps/tally-host/src/projects/test.ts'),
   p=>p.nodes.at(-1).executor='builder',p=>p.nodes[1].review='optional'
 ]
 for(const fn of mutate){const p=structuredClone(plan);fn(p);assert.throws(()=>check(p))}
 console.log(JSON.stringify({plan:pSummary(),checks:'PASS',rejectedMutations:mutate.length,execution:'NOT_AUTHORIZED_BY_FILE'}))
}else{
 const n=all.get(id)
 assert(n,'Use a planning ID, e.g. A01')
 console.log(read('CODEX_START.md'))
 console.log('\n## 当前候选卡，先核对原生记录，不是执行许可\n')
 console.log(JSON.stringify(n,null,2))
}
function pSummary(){return {nodes:all.size,edges:plan.nodes.reduce((k,n)=>k+n.depends.length,0),layers:Math.max(...plan.nodes.map(n=>n.wave)),ac:10}}
