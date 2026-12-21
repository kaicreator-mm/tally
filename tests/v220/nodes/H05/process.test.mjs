import assert from 'node:assert/strict'
import {test} from 'node:test'
import {fork} from 'node:child_process'
import {mkdtempSync,rmSync,copyFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'tally-u1-')),children=new Set(),stopped=[],effects=new Map(),reads=[],writes=[],trace=[]
  let known,old,minimum=0
  t.after(async()=>{
    for(const c of children){c.kill('SIGKILL');await c.closed}
    rmSync(dir,{recursive:true,force:true,maxRetries:4})
  })
  function launch(kind,where=dir){
    const child=fork(new URL('./worker.mjs',import.meta.url),[],{stdio:['ignore','ignore','inherit','ipc'],execArgv:[],
      env:{PATH:process.env.PATH,HOME:dir,TMPDIR:dir,TEMP:dir,TMP:dir,SystemRoot:process.env.SystemRoot}})
    children.add(child)
    let wake,finish,last
    const point=new Promise(r=>{wake=r})
    child.closed=new Promise(r=>{finish=r})
    child.on('exit',(code,signal)=>{
      stopped.push(child.pid);children.delete(child)
      const result={code,signal,last}
      finish(result);wake(result)
    })
    child.on('message',m=>{
      trace.push([kind,m.type,m.phase??m.reason??'',m.revision])
      last=m
      if(m.type==='identity'){known??=m.identity;return}
      if(m.type==='start'){
        if(kind==='seed')old={key:'order1',runId:m.run.id,operationId:null}
        return
      }
      if(m.type==='inspect'){minimum=Math.max(minimum,m.revision);return}
      if(m.type==='before'){old=m.data;wake(m);return}
      if(m.type==='submit'){
        const d=m.data
        writes.push(d.operationId)
        effects.set(d.operationId,d.input)
        if(kind==='after'){old=d;wake(m);return}
        child.send({status:'COMPLETE',value:d.input})
      }
      if(m.type==='observe'){
        reads.push(m.operationId)
        if(kind==='interrupted'){wake(m);return}
        child.send(effects.has(m.operationId)?{status:'COMPLETE',value:effects.get(m.operationId)}:
          {status:'UNKNOWN',reason:{code:'MISSING',message:'no receipt'}})
      }
    })
    child.send({dir:where,kind,known,old,stopped,minimum})
    return {point,closed:child.closed,kill:async()=>{child.kill('SIGKILL');const r=await child.closed;assert.ok(r.signal||r.code!==0)}}
  }
  return {dir,launch,writes,reads,trace,effects}
}
test('isolated service commits once despite lost reply, live owner and interruption while observing',{timeout:40000},async t=>{
  const {launch,writes,reads,trace,effects}=fixture(t)
  const a=launch('after'),cut=await a.point
  assert.equal(cut.type,'submit',JSON.stringify(cut))
  const id=cut.data.operationId
  assert.deepEqual(writes,[id])
  const concurrent=await launch('live').closed
  assert.equal(concurrent.last?.reason,'OWNER_UNPROVEN',JSON.stringify(trace))
  assert.deepEqual(writes,[id])
  await a.kill()
  const b=launch('interrupted')
  assert.equal((await b.point).type,'observe',JSON.stringify(trace))
  await b.kill()
  const result=await launch('recover').closed
  assert.equal(result.last?.type,'recovered',JSON.stringify(trace))
  assert.equal(result.code,0)
  for(const v of [result.last.proof,result.last.next]){
    assert.equal(v.phase,'SUCCEEDED');assert.equal(v.delivery,'acknowledged');assert.equal(v.value,7)
    assert.ok(v.revision>0)
  }
  assert.equal(writes.length,2)
  assert.equal(effects.size,2)
  assert.equal(writes.filter(x=>x===id).length,1)
  assert.ok(reads.filter(x=>x===id).length>=2)
  t.diagnostic(JSON.stringify({id,writes,trace,result:result.last}))
})
test('cut before sending stays unresolved, no dispatch to replace an unknown effect',{timeout:20000},async t=>{
  const {launch,writes,trace}=fixture(t)
  const first=launch('before')
  const mark=await first.point
  assert.equal(mark.type,'before',JSON.stringify(mark))
  await first.kill()
  const second=await launch('recover').closed
  assert.equal(second.last?.type,'blocked',JSON.stringify(trace))
  assert.deepEqual(writes,[])
})

test('a second process cannot charge the same resource through another run',{timeout:20000},async t=>{
  const {launch,writes,trace}=fixture(t)
  const first=launch('after'),cut=await first.point
  assert.equal(cut.type,'submit',JSON.stringify(cut))
  const other=await launch('compete').closed
  assert.equal(other.last?.type,'blocked',JSON.stringify(trace))
  assert.equal(other.last.reason,'CONTROL_STOPPED',JSON.stringify(trace))
  assert.deepEqual(writes,[cut.data.operationId])
  await first.kill()
  t.diagnostic(JSON.stringify(trace))
})

test('known identity alone cannot reopen a missing database or a rolled-back run',{timeout:30000},async t=>{
  const {dir,launch,writes,reads,trace}=fixture(t)
  const db=join(dir,'workflow.sqlite'),copy=join(dir,'previous')
  const seed=await launch('seed').closed
  assert.equal(seed.last?.type,'seeded',JSON.stringify(trace))
  copyFileSync(db,copy)
  const first=launch('after'),cut=await first.point
  assert.equal(cut.type,'submit',JSON.stringify(cut))
  const seen=await launch('live').closed
  assert.equal(seen.last?.reason,'OWNER_UNPROVEN',JSON.stringify(trace))
  await first.kill()
  const before=reads.length
  for(const suffix of ['','-wal','-shm','-journal'])rmSync(db+suffix,{force:true})
  const absent=await launch('recover').closed
  assert.equal(absent.last?.type,'blocked',JSON.stringify(trace))
  assert(!existsSync(db))
  copyFileSync(copy,db)
  const stale=await launch('recover').closed
  assert.equal(stale.last?.reason,'ROLLBACK',JSON.stringify(trace))
  assert.equal(reads.length,before)
  assert.deepEqual(writes,[cut.data.operationId])
  t.diagnostic(JSON.stringify(trace))
})
