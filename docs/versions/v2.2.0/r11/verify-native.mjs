import {readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url),'utf8'))
const plan=read('tasks.json'), snapshot=read('native.json'), rows=snapshot.tasks
assert.equal(snapshot.repo,'kaicreator-mm/tally')
assert.equal(snapshot.source_sha,plan.baseline_sha)
const api=path=>JSON.parse(execFileSync('gh',['api','repos/'+snapshot.repo+'/issues/'+path],{encoding:'utf8',maxBuffer:8*1024*1024}))
const sort=a=>[...a].sort()
assert.equal(new Set(Object.values(rows).map(x=>x.issue)).size,plan.tasks.length)
let edges=0
for(const t of plan.tasks){
 const id=t.task_id,row=rows[id],n=row.issue
 const before=t.dependencies.map(k=>rows[k].issue)
 const after=plan.tasks.filter(x=>x.dependencies.includes(id)).map(x=>rows[x.task_id].issue)
 assert.deepEqual(sort(row.blocked_by),sort(before))
 assert.deepEqual(sort(row.blocking),sort(after))
 const issue=api(n)
 assert.equal(issue.type?.name,'Task')
 assert.equal(issue.number,n)
 assert(issue.body.includes('task_id: "'+id+'"')&&issue.body.includes(snapshot.design_sha)&&issue.body.includes(plan.baseline_sha))
 for(const [name,expected] of [['blocked_by',before],['blocking',after]]){
  const actual=api(n+'/dependencies/'+name+'?per_page=100')
  assert.deepEqual(sort(actual.map(x=>x.html_url)),sort(expected.map(k=>'https://github.com/'+snapshot.repo+'/issues/'+k)),id+' '+name)
 }
 edges+=before.length
 console.log(id,n,issue.state)
}
assert.equal(edges,17)
console.log('13 tasks, 17 edges both directions. Check Claim and admission separately.')
