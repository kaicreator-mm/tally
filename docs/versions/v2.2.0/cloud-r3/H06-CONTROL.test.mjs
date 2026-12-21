// Run from the planning directory. Set H06_PROBE to the exact reviewed candidate's probe.mjs.
import {test} from 'node:test'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {readFileSync,mkdtempSync,mkdirSync,rmSync,writeFileSync,realpathSync} from 'node:fs'
import {control} from './H06-CONTROL.mjs'
const {round}=await import(pathToFileURL(process.env.H06_PROBE).href)
const repo='kaicreator-mm/tally-reps-test',base='repos/'+repo
function setup(t){
  const root=realpathSync.native(mkdtempSync(join(tmpdir(),'h06-test-')))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}))
  const state=join(root,'private'),ex=join(root,'exchange'),db=join(root,'db')
  mkdirSync(ex)
  const sent=[],tickets=[],s={actor:274507369,id:1465640237}
  function api(endpoint,method='GET',data){
    if(endpoint==='user')return {id:s.actor,login:'kaicreator-mm'}
    if(endpoint===base)return {id:s.id,full_name:repo,has_issues:true,archived:false}
    assert(endpoint.startsWith(base+'/issues'))
    if(method==='POST'){
      sent.push(endpoint)
      if(s.disconnect)throw Error('lost before effect')
      if(data.title){
        tickets.push({...data,number:71+tickets.length,id:871+tickets.length,
          repository_url:'https://api.github.com/'+base,user:{id:s.actor},state:'open'})
      }else{
        assert.equal(endpoint,base+'/issues/73/dependencies/blocked_by')
        assert.deepEqual(data,{issue_id:872})
        s.edge=true
      }
      throw Error('lost after effect')
    }
    if(endpoint.includes('state=all')){
      s.lists=(s.lists??0)+1
      if(tickets.length&&s.stale>0){s.stale--;return structuredClone(tickets.slice(0,-1))}
      return structuredClone(tickets)
    }
    const n=Number(endpoint.split('/issues/')[1].split('/')[0])
    if(endpoint.includes('/dependencies/')){
      if(s.edge&&n===72&&endpoint.includes('blocking')&&!s.half)return [tickets[2]]
      if(s.edge&&n===73&&endpoint.includes('blocked_by'))return [tickets[1]]
      return []
    }
    const t=tickets.find(x=>x.number===n)
    if(method==='PATCH'){
      assert.equal(data.state,'closed')
      sent.push(n);t.state='closed'
      throw Error('lost close response')
    }
    return structuredClone(t)
  }
  return {s,sent,tickets,ex,build:()=>round(db,ex),go:(mode='--one')=>control(api,state,ex,mode)}
}
test('all lost replies, one partial view, four sends and three exact closes; no repeated edge',async t=>{
  const f=setup(t)
  for(let i=1;i<=4;i++){
    assert.equal((await f.build()).next,i)
    if(i===4){f.s.half=true;assert.throws(()=>f.go());f.s.half=false}
    assert.equal(f.go().step,i)
  }
  assert.throws(()=>f.go('--finish'))
  assert.equal((await f.build()).status,'PROBE_OBSERVED')
  assert.equal(f.go('--finish').status,'CLOSED_VERIFIED')
  assert.equal(f.go('--finish').status,'CLOSED_VERIFIED')
  assert.equal(f.sent.length,7)
  assert.deepEqual(f.sent.slice(4),[73,72,71])
})
test('wrong target, foreign identity or tampered command does not write',async t=>{
  const f=setup(t)
  await f.build()
  f.s.id++;assert.throws(()=>f.go());f.s.id--
  f.s.actor++;assert.throws(()=>f.go());f.s.actor--
  const p=join(f.ex,'request-1.json'),r=JSON.parse(readFileSync(p))
  r.command.input.repo='other/unapproved'
  writeFileSync(p,JSON.stringify(r))
  assert.throws(()=>f.go())
  assert.equal(f.sent.length,0)
})
test('unknown effect before submission stays read-only even on a second invocation',async t=>{
  const f=setup(t)
  await f.build()
  f.s.disconnect=true;assert.throws(()=>f.go())
  f.s.disconnect=false;assert.throws(()=>f.go())
  assert.equal(f.sent.length,1)
})

test('a lost create response and two stale lists converge without another POST',async t=>{
  const f=setup(t)
  await f.build()
  f.s.stale=2
  assert.deepEqual(f.go().issues,[71])
  assert.equal(f.s.lists,4)
  assert.deepEqual(f.sent,[base+'/issues'])
  assert.equal((await f.build()).next,2)
})
test('a stale list exhausts the limit, then the journal permits observation only',async t=>{
  const f=setup(t)
  await f.build()
  f.s.stale=20
  assert.throws(()=>f.go(),/unknown result/)
  assert.equal(f.s.lists,5)
  assert.equal((await f.build()).status,'AWAITING_READBACK')
  f.s.stale=0
  assert.deepEqual(f.go().issues,[71])
  assert.equal(f.sent.length,1)
})
test('an identity mismatch after create aborts immediately without polling or replay',async t=>{
  const f=setup(t)
  await f.build()
  f.s.stale=20
  assert.throws(()=>f.go(),/unknown result/)
  f.s.stale=0
  f.tickets[0].user.id++
  const before=f.s.lists
  assert.throws(()=>f.go())
  assert.equal(f.s.lists,before+1)
  assert.equal(f.sent.length,1)
})
