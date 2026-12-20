// Owner/controller only for --apply / --resume. Default mode cannot write.
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdirSync,rmdirSync,readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
const json=file=>JSON.parse(readFileSync(new URL(file,import.meta.url),'utf8'))
const plan=json('TASK_DAG.json'), map=json('ISSUES.json')
const repo='kaicreator-mm/tally', root='repos/'+repo
const args=process.argv.slice(2)
const mode=args[0]||'--check'
assert(['--apply','--resume','--check','--self-test'].includes(mode)&&args.length<=1)
const sum=s=>createHash('sha256').update(s.replaceAll('\r\n','\n').trimEnd()).digest('hex')
assert.equal(createHash('sha256').update(readFileSync(new URL('ISSUES.json',import.meta.url))).digest('hex'),
  'c6ceee637a98157f91a7d3306bf0257911e46a2df652f143023a73dd087d6805')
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

const sleep=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms)
function transport(run=spawnSync,pause=sleep){
  return (endpoint,postId)=>{
    const write=postId!==undefined
    const cmd=['api','--hostname','github.com','-H','Accept: application/vnd.github+json',endpoint]
    if(write)cmd.push('-X','POST','-F','issue_id='+postId)
    for(let i=0;;i++){
      const res=run('gh',cmd,{encoding:'utf8',timeout:45000,maxBuffer:32*1024*1024,env:{...process.env,GH_PROMPT_DISABLED:'1'}})
      if(res.status===0){
        if(write)return // Neither an Issue in the response nor a 2xx proves a relation.
        try{return JSON.parse(res.stdout)}catch{throw Error('invalid GET response '+endpoint)}
      }
      const detail=[res.error?.code,res.stderr,res.stdout].join(' ')
      const status=Number(detail.match(/HTTP (\d{3})/)?.[1]||0)
      const transient=!/rate limit|abuse detection|certificate/i.test(detail)&&
        (status?[408,500,502,503,504].includes(status):/TLS handshake timeout|i\/o timeout|ETIMEDOUT|ECONNRESET|connection reset|unexpected EOF|EAI_AGAIN/i.test(detail))
      const tag=status?'HTTP '+status:transient?'network timeout/reset':'gh failure'
      if(write||!transient||i===4)throw Object.assign(Error((write?'POST ':'GET ')+endpoint+' '+tag),{transient})
      pause(1000*2**i)
    }
  }
}

function controller(gh,records,delay,log){
function ref(i){
  const k=byNumber.get(i.number)
  assert(k&&records[k].id===i.id&&i.repository_url==='https://api.github.com/repos/'+repo&&!i.pull_request,'unmapped issue or repository '+i.number)
  return k
}
function checkTask(n,writing){
  const r=records[n.id],i=gh(root+'/issues/'+r.number)
  assert.equal(ref(i),n.id)
  assert(i.title===r.title,'title drift '+n.id)
  assert.equal(sum(i.body),r.digest,'issue body drift '+n.id)
  const labels=i.labels.map(l=>l.name)
  for(const pre of ['type:','review:','risk:','state:']){
    const hits=labels.filter(l=>l.startsWith(pre)); assert.equal(hits.length,1,n.id+' labels '+pre)
    if(writing||pre!=='state:')assert(r.labels.includes(hits[0]),n.id+' label drift '+pre)
  }
  if(writing){
    assert.deepEqual([...labels].sort(),[...r.labels].sort(),'labels changed '+n.id)
    assert(i.state==='open'&&i.locked===false&&Array.isArray(i.assignees)&&!i.assignees.length,'recheck claim '+n.id)
  }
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
function guard(){
  assert(gh('user').login.toLowerCase()==='kaicreator-mm','use only the authorized controller')
  assert.equal(gh(root+'/branches/version%2Fv2.2.0').commit.sha,plan.baseAtPlanning,'version moved')
  assert.equal(gh(root+'/issues/670').state,'open')
}
function observe(a,b){
  const key=a+'>'+b
  const incoming=edges(b,true), outgoing=edges(a)
  return [incoming.has(key),outgoing.has(key)]
}
return async apply=>{
  if(apply)guard()
  let todo=audit(apply),attempted=0,recovered=0,confirmed=0
  const before=120-todo.length
  log('before',{mode:apply?'apply':'check',present:before,missing:todo.length})
  if(apply&&todo.length){
    for(const e of todo){
      const [a,b]=e.split('>')
      guard()
      checkTask({id:b},true);checkTask({id:a},true)
      const [incoming,outgoing]=observe(a,b)
      assert.equal(incoming,outgoing,'one-sided dependency '+e)
      if(incoming)continue
      let failure,found=false
      attempted++
      log('attempt',{e,attempted})
      try{gh(root+'/issues/'+records[b].number+'/dependencies/blocked_by',records[a].id)}
      catch(err){failure=err}
      // Never retry a POST. Even a lost response may follow a committed write.
      for(const ms of [1500,3000,6000]){
        await delay(ms)
        const [left,right]=observe(a,b)
        if(left&&right){found=true;break}
        if(failure&&!failure.transient)break
      }
      if(failure&&!failure.transient)throw failure
      assert(found,'unconfirmed '+e+' after '+(failure?.message||'POST')+'; read-only check required')
      if(failure)recovered++
      log('confirmed',{e,confirmed:++confirmed,recovered})
    }
    guard()
    todo=audit(true)
  }
  return {result:todo.length?'NATIVE_DAG_PARTIAL':'NATIVE_DAG_VERIFIED',repo,freeze:map.freeze,nodes:48,
    before,edges:120-todo.length,missing:todo.length,attempted,confirmed,recovered,at:new Date().toISOString(),claim:'NOT_GRANTED'}
}
}
async function exclusive(dir,run){
  try{mkdirSync(dir)}catch{throw Error('writer lock unavailable; check active writers or stale lock')}
  try{return await run()}finally{rmdirSync(dir)}
}
async function resume(run){
  const snapshot=await run(false)
  if(snapshot.missing===0)return snapshot
  assert.equal(snapshot.result,'NATIVE_DAG_PARTIAL')
  const applied=await run(true)
  assert.equal(applied.missing,0,'incomplete after write')
  const final=await run(false)
  assert.equal(final.missing,0,'incomplete final check')
  return {...applied,at:final.at,finalRead:true}
}
async function main(){
  if(mode==='--self-test'){
    const {fixtures}=await import('./native-test.mjs')
    return fixtures({resume,transport,controller,exclusive,records,expected,plan,repo,sum})
  }
  const apply=mode==='--apply'||mode==='--resume'
  const run=controller(transport(),records,wait,(name,data)=>console.log(new Date().toISOString(),name,JSON.stringify(data)))
  const result=apply?await exclusive(join(tmpdir(),'tally-v220-native-writer.lock'),()=>mode==='--resume'?resume(run):run(true)):await run(false)
  console.log(JSON.stringify(result))
  if(result.missing)process.exitCode=2
}
main().catch(e=>{console.error('NATIVE_DAG_NOT_PROVEN · HOLD ·',e.message.slice(0,240));process.exitCode=2})
