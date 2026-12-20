import assert from 'node:assert/strict'
import {mkdtempSync,rmdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

export async function fixtures({resume,transport,controller,exclusive,records,expected,plan,repo,sum}){
  const first='A01>A02',noop=()=>{},root='repos/'+repo
  assert(expected.has(first))
  const fake=structuredClone(records)
  for(const [k,v] of Object.entries(fake))v.digest=sum(k)
  const keys=Object.keys(fake)
  const task=k=>({...fake[k],body:k,labels:fake[k].labels.map(name=>({name})),repository_url:'https://api.github.com/'+root,state:'open',locked:false,assignees:[]})
  const timeout={status:1,stderr:'net/http: TLS handshake timeout'}
  function setup(initial,mode='normal'){
    const state=new Set(initial),posts=[],reads=[]
    let remaining=2
    const mock=(bin,args)=>{
      assert.equal(bin,'gh')
      const path=args[5],ok=value=>({status:0,stdout:JSON.stringify(value)})
      if(path==='user')return ok({login:mode==='actor'?'other':'kaicreator-mm'})
      if(path===root+'/branches/version%2Fv2.2.0')return ok({commit:{sha:plan.baseAtPlanning}})
      if(path===root+'/issues/670')return ok({state:'open'})
      const [, , , ,number,kind,rel]=path.split('/')
      const b=keys.find(k=>fake[k].number===Number(number))
      assert(b)
      if(!kind){
        const issue=task(b)
        if(mode==='claim')issue.assignees=[{}]
        if(mode==='body')issue.body+='!'
        if(mode==='label')issue.labels.push({name:'unexpected'})
        return ok(issue)
      }
      assert.equal(kind,'dependencies')
      if(args.includes('POST')){
        assert.equal(rel,'blocked_by')
        const a=keys.find(k=>'issue_id='+fake[k].id===args.at(-1))
        const edge=a+'>'+b
        assert(expected.has(edge)&&!state.has(edge))
        posts.push(edge)
        if(mode==='before')return timeout
        if(mode==='denied')return {status:1,stderr:'HTTP 403'}
        state.add(edge)
        if(mode==='after')return timeout
        return ok(task(b)) // GitHub returns the Issue in the path, e.g. #684
      }
      const back=rel==='blocked_by?per_page=100&page=1'
      assert(back||rel==='blocking?per_page=100&page=1')
      if(posts.length)reads.push([b,back])
      const found=[]
      for(const edge of state){
        const [x,y]=edge.split('>')
        if((back?y:x)!==b)continue
        if(mode==='one'&&back)continue
        if(mode==='lag'&&posts.length&&remaining-->0)continue
        found.push(task(back?x:y))
      }
      if(mode==='duplicate'&&found.length)found.push(found[0])
      return ok(found)
    }
    return {run:controller(transport(mock,noop),fake,noop,noop),posts,reads,state}
  }
  const live=setup([first])
  assert.equal((await live.run(false)).missing,119)
  assert.equal(live.posts.length,0)
  const filled=await resume(live.run)
  assert.equal(filled.finalRead,true)
  assert.equal(filled.confirmed,119);assert.equal(live.posts.length,119)
  assert.deepEqual(live.state,expected)
  assert.equal((await live.run(true)).attempted,0)
  assert.equal((await resume(live.run)).edges,120)
  const almost=[...expected].filter(e=>e!==first)
  for(const mode of ['after','lag']){
    const x=setup(almost,mode),result=await x.run(true)
    assert.equal(result.recovered,mode==='after'?1:0)
    assert.deepEqual(x.posts,[first]);assert.equal(result.edges,120)
    assert.deepEqual(x.reads.slice(0,2),[['A02',true],['A01',false]])
  }
  for(const mode of ['before','denied']){
    const x=setup([],mode)
    await assert.rejects(resume(x.run),mode==='before'?/unconfirmed/:/403/)
    assert.deepEqual(x.posts,[first])
    assert.deepEqual(x.reads.slice(0,2),[['A02',true],['A01',false]])
  }
  for(const mode of ['actor','claim','body','label','one','duplicate','reverse']){
    const x=setup([mode==='reverse'?'A02>A01':first],mode)
    await assert.rejects(x.run(true))
    assert.equal(x.posts.length,0)
  }
  let tries=0
  assert.equal(transport(()=>++tries<3?timeout:{status:0,stdout:'42'},noop)('get'),42)
  for(const error of [timeout,{status:1,stderr:'HTTP 503'},{status:1,stderr:'HTTP 403'},{status:1,stderr:'HTTP 429'},{status:0,stdout:'invalid'}]){
    let calls=0
    assert.throws(()=>transport(()=>{calls++;return error},noop)('get'))
    assert.equal(calls,error===timeout||error.stderr==='HTTP 503'?5:1)
  }
  const dir=mkdtempSync(join(tmpdir(),'tally-offline-')),lock=join(dir,'lock')
  try{await exclusive(lock,async()=>assert.rejects(exclusive(lock,noop),/writer lock/))}
  finally{rmdirSync(dir)}
  console.log('OFFLINE ONLY · 48 nodes · 1 + 119 · replay 0 · response loss, GET retry, drift, lock PASS')
}
