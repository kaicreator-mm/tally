import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
const file = p => new URL(p,import.meta.url)
const read = p => readFileSync(file(p),'utf8')
const {state,tasks}=JSON.parse(read('tasks.json'))
function verify(rows) {
  const map = new Map(rows.map(t=>[t.id,t]))
  assert.equal(map.size,rows.length,'duplicate')
  const visiting=new Set(), seen=new Set()
  function visit(id) {
    assert.ok(map.has(id),'missing '+id)
    assert.ok(!visiting.has(id),'cycle '+id)
    if (seen.has(id)) return
    visiting.add(id)
    const {needs}=map.get(id)
    assert.equal(needs.length,new Set(needs).size,'duplicate edge')
    for (const p of needs) visit(p)
    visiting.delete(id)
    seen.add(id)
  }
  for (const id of map.keys()) visit(id)
  seen.clear()
  visit('J03')
  assert.equal(seen.size,map.size,'orphan')
  assert.deepEqual(rows.filter(t=>!t.needs.length).map(t=>t.id),['A01'])
  assert.equal(map.get('J03').role,'independent-validator')
  for(const [to,inputs] of Object.entries({
    B01:['A02','A03'],H02:['G02','H01'],H03:['H02'],H04:['H03'],
    J01:['F01','G02','I01','I02','H03','D01'],J02:['J01','C03','H04'],J03:['J02']
  })) for(const input of inputs) assert.ok(map.get(to).needs.includes(input),'gate '+input)
}
test('planning boundary, ten groups and previous X01–X07 trace',()=>{
  assert.equal(state,'DESIGN_ONLY')
  assert.equal(tasks.length,25)
  verify(tasks)
  assert.deepEqual(new Set(tasks.map(t=>t.legacy)),new Set(read('ext/integration.md').match(/^\| X\d\d /gm).map(x=>x.trim().slice(2))))
  assert.equal(new Set(tasks.map(t=>t.legacy)).size,7)
  assert.equal(new Set(tasks.map(t=>t.stage)).size,10)
  for(const t of tasks) assert.equal(t.stage,'R10.'+(t.id.charCodeAt(0)-64))
})
test('every node has exactly one L3 card with scope, output, tests and evidence',()=>{
  const ids=read('L3.md').split('\n').filter(l=>/^\| [A-J]\d\d /.test(l)).map(l=>{
    const fields=l.split('|').slice(1,-1).map(x=>x.trim())
    assert.equal(fields.length,5)
    assert.ok(fields.every(Boolean))
    return fields[0]
  })
  assert.deepEqual(ids.sort(),tasks.map(t=>t.id).sort())
})
test('reject duplicate, unknown predecessor, cycle, orphan and selection bypass',()=>{
  assert.throws(()=>verify([...tasks,tasks[0]]),/duplicate/)
  assert.throws(()=>verify([...tasks,{id:'K01',needs:['unknown']}]),/missing/)
  assert.throws(()=>verify([{...tasks[0],needs:['J03']},...tasks.slice(1)]),/cycle/)
  assert.throws(()=>verify([...tasks,{id:'K01',needs:['A01']}]),/orphan/)
  assert.throws(()=>verify(tasks.map(t=>t.id==='H02'?{...t,needs:['H01']}:t)),/gate G02/)
})
test('relative design links and preserved preview entry points',()=>{
  for(const f of ['README.md','AUDIT.md','L2.md','L3.md','DAG.md']){
    for(const [,href] of read(f).matchAll(/\]\(([^)]+)\)/g))
      if(!href.startsWith('https://')) assert.ok(existsSync(file(href)),href)
  }
  const {types,skills}=JSON.parse(read('ext/catalog.json'))
  assert.equal(Object.keys(types).length,7)
  assert.equal(Object.keys(skills).length,30)
  for(const key of ['data.dataset','model.finetune','research.study'])
    assert.ok(types[key].steps.every(s=>skills[s]))
})
test('published dependency table matches every direct edge',()=>{
  const table=read('DAG.md').split('## 直接依赖表')[1].split('## 执行顺序')[0].split('\n').filter(l=>/^\| [A-J]\d\d \|/.test(l)).map(l=>{
    const [,id,,legacy,needs]=l.split('|').map(v=>v.trim())
    return {id,legacy,needs:needs==='无'?[]:needs.split(', ')}
  })
  assert.deepEqual(table,tasks.map(({id,legacy,needs})=>({id,legacy,needs})))
})
