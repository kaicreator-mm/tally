// Owner/controller only for --apply. Default mode cannot write.
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
const json=file=>JSON.parse(readFileSync(new URL(file,import.meta.url),'utf8'))
const plan=json('TASK_DAG.json'), map=json('ISSUES.json')
const repo='kaicreator-mm/tally', root='repos/'+repo
const args=process.argv.slice(2)
const mode=args[0]||'--check'
assert(['--apply','--check','--self-test'].includes(mode)&&args.length<=1)
const sum=s=>createHash('sha256').update(s.replaceAll('\r\n','\n').trimEnd()).digest('hex')
assert.equal(map.repo,repo)
assert.equal(map.freeze,'e104a286746a43708da0e66bfc8ea10c80a8d7e4')
assert.equal(plan.status,'DESIGN_FROZEN')
assert.equal(map.graph,createHash('sha256').update(readFileSync(new URL('TASK_DAG.json',import.meta.url))).digest('hex'))
const nodes=plan.nodes, records=map.issues
const byNumber=new Map(),expected=new Set()
for(const n of nodes){
  const r=records[n.id]
  assert(Number.isSafeInteger(r.number)&&Number.isSafeInteger(r.id))
  byNumber.set(r.number,n.id)
  for(const d of n.depends)expected.add(d+'>'+n.id)
}
assert.equal(nodes.length,48);assert.equal(byNumber.size,48);assert.equal(expected.size,120)
assert.equal(new Set(Object.values(records).map(r=>r.id)).size,48)
function gh(endpoint,postId){
  const cmd=['api','--hostname','github.com','-H','Accept: application/vnd.github+json',endpoint]
  if(postId!==undefined)cmd.push('-X','POST','-F','issue_id='+postId)
  const res=spawnSync('gh',cmd,{encoding:'utf8',timeout:45000,maxBuffer:32*1024*1024,env:{...process.env,GH_PROMPT_DISABLED:'1'}})
  if(res.status!==0)throw Error('GitHub API unavailable '+endpoint+' '+(res.error?.code||res.stderr?.match(/HTTP \d+/)?.[0]||'check gh auth status, permissions and limits'))
  return JSON.parse(res.stdout)
}
function ref(i){
  const k=byNumber.get(i.number)
  assert(k&&records[k].id===i.id&&i.repository_url==='https://api.github.com/repos/'+repo&&!i.pull_request,'unmapped issue or repository '+i.number)
  return k
}
function checkTask(n,writing){
  const r=records[n.id],i=gh(root+'/issues/'+r.number)
  assert.equal(ref(i),n.id)
  assert.equal(i.title,r.title)
  assert.equal(sum(i.body),r.digest,'issue body drift '+n.id)
  const labels=i.labels.map(l=>l.name)
  for(const pre of ['type:','review:','risk:','state:']){
    const hits=labels.filter(l=>l.startsWith(pre)); assert.equal(hits.length,1,n.id+' labels '+pre)
    if(writing||pre!=='state:')assert(r.labels.includes(hits[0]),n.id+' label drift '+pre)
  }
  if(writing)assert(i.state==='open'&&!i.locked&&!i.assignees.length,'recheck claim '+n.id)
}
function edges(k,reverse=false){
  const seen=new Set(),endpoint=root+'/issues/'+records[k].number+'/dependencies/'+(reverse?'blocked_by':'blocking')
  for(let page=1;page<=10;page++){
    const list=gh(endpoint+'?per_page=100&page='+page)
    assert(Array.isArray(list)&&list.length<=100)
    for(const i of list){
      const edge=reverse?ref(i)+'>'+k:k+'>'+ref(i)
      assert(!seen.has(edge)&&expected.has(edge),'unexpected or duplicate '+edge);seen.add(edge)
    }
    if(list.length<100)return seen
  }
  throw Error('incomplete pages')
}
function missing(fwd,rev){
  assert.deepEqual([...fwd].sort(),[...rev].sort(),'asymmetric graph')
  for(const edge of fwd)assert(expected.has(edge),'unexpected '+edge)
  return [...expected].filter(e=>!fwd.has(e))
}
function audit(writing){
  const f=new Set(),r=new Set()
  for(const n of nodes){
    checkTask(n,writing)
    for(const e of edges(n.id))f.add(e)
    for(const e of edges(n.id,true))r.add(e)
  }
  return missing(f,r)
}
async function main(){
  if(mode==='--self-test'){
    const e=[...expected],empty=new Set(),partial=new Set(e.slice(1))
    assert.equal(missing(empty,empty).length,120)
    assert.deepEqual(missing(partial,partial),[e[0]])
    assert.equal(missing(expected,expected).length,0)
    assert.throws(()=>missing(partial,expected))
    assert.throws(()=>missing(new Set(['A02>A01']),new Set(['A02>A01'])))
    assert.throws(()=>ref({number:681,id:0}))
    console.log('OFFLINE fixtures only · map 48 · edges 120 · 6 checks');return
  }
  const apply=mode==='--apply',who=gh('user').login
  if(apply){
    assert.equal(who.toLowerCase(),'kaicreator-mm','use only the authorized controller')
    assert.equal(gh(root+'/branches/version%2Fv2.2.0').commit.sha,plan.baseAtPlanning,'version moved')
    assert.equal(gh(root+'/issues/670').state,'open')
  }
  let todo=audit(apply),created=0
  console.log('before',JSON.stringify({present:120-todo.length,missing:todo.length}))
  if(apply&&todo.length){
    for(const e of todo){
      const [a,b]=e.split('>')
      checkTask(nodes.find(n=>n.id===b),true);checkTask(nodes.find(n=>n.id===a),true)
      const present=edges(b,true).has(e)
      assert.equal(present,edges(a).has(e),'one-sided dependency')
      if(present)continue
      const result=gh(root+'/issues/'+records[b].number+'/dependencies/blocked_by',records[a].id)
      assert.equal(ref(result),a)
      await wait(1500)
      assert(edges(b,true).has(e)&&edges(a).has(e),'readback failed '+e)
      console.log('verified',++created,e,records[a].number,records[b].number)
    }
    todo=audit(false)
  }
  if(todo.length)throw Error('missing '+todo.length+' edges; first '+todo.slice(0,4).join(','))
  console.log(JSON.stringify({result:'NATIVE_DAG_VERIFIED',repo,freeze:map.freeze,nodes:48,edges:120,created,at:new Date().toISOString(),claim:'NOT_GRANTED'}))
}
main().catch(e=>{console.error('NATIVE_DAG_NOT_PROVEN · HOLD ·',e.message.slice(0,240));process.exitCode=2})
