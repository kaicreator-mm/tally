import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8')
const data=JSON.parse(read('tasks.json'))
const tasks=data.tasks, seen=new Map(),files=new Set(),uses=new Set(),ac=new Set()
const l3=read('L3.md'),dag=read('DAG.md'),l1=read('L1.md')
assert.equal(tasks.length,13)
let edges=0
for(const t of tasks){
 const id=t.task_id
 assert(!seen.has(id)&&/^R11-[A-Z][0-9]{2}$/.test(id))
 assert.equal(l3.split('## '+id+'\n').length,2)
 assert(dag.includes('['+id+']'))
 assert(t.acceptance.length>=2&&t.evidence&&t.implementation&&t.review_policy==='required')
 assert.equal(new Set(t.dependencies).size,t.dependencies.length)
 assert.equal(t.dependencies.length===0,id==='R11-A01')
 for(const p of t.dependencies){assert(seen.has(p));uses.add(p);edges++}
 for(const a of t.requirements){assert(l1.includes(a+' '));ac.add(a)}
 for(const f of t.allowed_changes){
  assert(!f.startsWith('/')&&!f.includes('..'))
  for(const g of files)assert(!(f===g||f.startsWith(g+'/')||g.startsWith(f+'/')||(f.endsWith('/')&&g.startsWith(f))||(g.endsWith('/')&&f.startsWith(g))),f+' vs '+g)
  files.add(f);assert(l3.includes(f))
 }
 seen.set(id,t)
}
assert.equal(edges,17)
assert.deepEqual([...seen.keys()].filter(k=>!uses.has(k)),['R11-Z01'])
assert.equal(ac.size,6)
console.log(JSON.stringify({tasks:seen.size,edges,requirements:ac.size,paths:files.size,baseline:data.baseline_sha}))
