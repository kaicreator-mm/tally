// Trusted controller. Run only outside the candidate checkout, with private, separate state.
// Only --one creates and only --finish closes. No dynamic code imports or arbitrary CLI inputs.
import {existsSync,readFileSync,writeFileSync,mkdirSync,statSync,realpathSync} from 'node:fs'
import {join,isAbsolute,resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
const repo='kaicreator-mm/tally-reps-test',repoId=1465640237,account='kaicreator-mm',uid=274507369
const path='repos/'+repo,graph='b2f7c58f89d48c15cfc1102b214ab080a9a0e85b145ea04434b1db5be8f5a413'
const version='H06-R2-713-2212dd08',v=[repoId,'TallyProbe',version]
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const scope=hash([...v,'implementation'])
const keys=[hash(v),hash([scope,'A01']),hash([scope,'A02'])]
const titles=['[TallyProbe] '+version,...['A01','A02'].map(n=>'['+version+']['+n+'] check-'+n)]
const bodies=keys.map(k=>'<!-- tally-plan '+k+' -->')
const read=file=>JSON.parse(readFileSync(file,'utf8'))
const save=(file,o)=>writeFileSync(file,JSON.stringify(o)+'\n',{flag:'wx',mode:0o600,flush:true})
const valid=x=>Number.isSafeInteger(x)&&x>0
function checkTicket(t,i){
  assert(t&&valid(t.number)&&valid(t.id)&&!t.pull_request)
  assert.equal(t.repository_url,'https://api.github.com/'+path)
  assert.equal(t.user.id,uid)
  assert.equal(t.title,titles[i])
  assert.equal(t.body,bodies[i])
  return {repoId,key:keys[i],title:titles[i],body:bodies[i],number:t.number,id:t.id,state:t.state}
}
function expected(step,items){
  if(step<=3){
    const key=keys[step-1]
    return {key:hash(['issue',key]),subject:'fixture-owner',slot:'issue',
      input:{kind:'issue',repo,repoId,key,title:titles[step-1],body:bodies[step-1]}}
  }
  return {key:hash(['edge',scope,JSON.stringify(['A01','A02'])]),subject:'fixture-owner',slot:'edge',
    input:{kind:'edge',repo,repoId,blocked:items[2].number,blockerId:items[1].id,blocker:items[1].number}}
}
export function control(api,state,exchange,mode){
  assert(['--check','--one','--finish'].includes(mode))
  assert(isAbsolute(state)&&isAbsolute(exchange)&&realpathSync.native(exchange)===exchange)
  if(!existsSync(state))mkdirSync(state,{mode:0o700})
  assert(realpathSync.native(state)===state&&state!==exchange)
  const journal=k=>join(state,k+'.json'),shared=k=>join(exchange,k+'.json')
  function guard(){
    const u=api('user'),r=api(path)
    assert(u.login===account&&u.id===uid&&r.full_name===repo&&r.id===repoId&&r.has_issues&&!r.archived)
  }
  function inventory(){
    const all=api(path+'/issues?state=all&per_page=100','GET',null,true)
    const items=[]
    for(let i=0;i<3;i++){
      const found=all.filter(t=>t.title===titles[i]||t.body===bodies[i])
      if(!found.length)continue
      assert.equal(found.length,1)
      assert.equal(items.length,i)
      const ticket=checkTicket(found[0],i)
      assert(existsSync(journal('sent-'+(i+1))),'pre-existing test marker; no adoption')
      const observed=journal('created-'+(i+1))
      if(existsSync(observed)){
        const prior=read(observed)
        assert.equal(ticket.id,prior.id);assert.equal(ticket.number,prior.number)
      }
      items.push(ticket)
    }
    assert.equal(new Set(items.map(t=>t.number)).size,items.length)
    assert.equal(new Set(items.map(t=>t.id)).size,items.length)
    return items
  }
  function sides(items,linked){
    const result={}
    for(const [i,t] of items.entries()){
      const row={}
      for(const side of ['blocking','blocked_by']){
        const expected=linked&&i===1&&side==='blocking'?items[2]:linked&&i===2&&side==='blocked_by'?items[1]:null
        const current=api(path+'/issues/'+t.number+'/dependencies/'+side+'?per_page=100','GET',null,true)
        assert.equal(current.length,expected?1:0,'partial / wrong edge: observe only')
        if(expected){
          assert.equal(current[0].repository_url,'https://api.github.com/'+path)
          assert.equal(current[0].id,expected.id)
          assert.equal(current[0].number,expected.number)
        }
        row[side]=current.map(({id,number,state,repository_url})=>({id,number,state,repository_url}))
      }
      result[t.number]=row
    }
    return result
  }
  guard()
  const items=inventory()
  let step=1
  while(step<=4&&existsSync(journal('read-'+step)))step++
  if(mode==='--check')return {repo,repoId,step,issues:items.map(t=>t.number),sent:existsSync(journal('sent-'+step))}
  if(mode==='--finish'){
    assert.equal(step,5)
    const proof=read(shared('observed')),final=read(journal('read-4'))
    assert.equal(proof.status,'PROBE_OBSERVED')
    assert.equal(proof.repoId,repoId);assert.equal(proof.graph,graph)
    assert.deepEqual(proof.actual,['["A01","A02"]'])
    assert.deepEqual(proof.issues,final.items.map(t=>t.number))
    assert.equal(items.length,3)
    assert.deepEqual(items.map(t=>t.id),final.items.map(t=>t.id))
    // Only these exact, locally journalled identities may be closed. Never delete dependencies.
    if(!existsSync(journal('validated'))){
      assert(items.every(t=>t.state==='open'))
      assert.deepEqual(sides(items,true),final.sides)
      save(journal('validated'),proof)
    }
    for(const i of [2,1,0]){
      const t=items[i],endpoint=path+'/issues/'+t.number
      const before=checkTicket(api(endpoint),i)
      assert.equal(before.id,t.id);assert.equal(before.number,t.number)
      const stamp=journal('closing-'+i)
      if(before.state==='open'&&!existsSync(stamp)){
        guard();save(stamp,before)
        try{api(endpoint,'PATCH',{state:'closed'})}catch{/* read back once */}
      }
      const after=checkTicket(api(endpoint),i)
      assert(existsSync(stamp)&&after.state==='closed'&&after.id===t.id&&after.number===t.number)
    }
    const result={status:'CLOSED_VERIFIED',repo,graph,issues:proof.issues,edges:1}
    if(!existsSync(journal('finished')))save(journal('finished'),result)
    return result
  }
  assert(step<=4&&items.every(t=>t.state==='open'))
  const request=read(shared('request-'+step)),command=expected(step,items)
  assert.deepEqual(request,{graph,step,command})
  const stamp=journal('sent-'+step)
  if(!existsSync(stamp)){
    assert.equal(items.length,step-1)
    sides(items,false)
    guard()
    save(stamp,request)
    try{
      if(step<4)api(path+'/issues','POST',{title:titles[step-1],body:bodies[step-1]})
      else api(path+'/issues/'+items[2].number+'/dependencies/blocked_by','POST',{issue_id:items[1].id})
    }catch{/* Never retry. The response, even if successful, is deliberately discarded. */}
  }else assert.deepEqual(read(stamp),request)
  guard()
  // A successful create can precede list visibility. Only the unchanged open
  // prefix permits another GET. Never repeat a mutation or mask invalid data.
  let after=inventory()
  for(const ms of [250,500,1000]){
    if(step===4||after.length!==step-1||!after.every(t=>t.state==='open'))break
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms)
    guard()
    after=inventory()
  }
  assert.equal(after.length,Math.min(step,3),'unknown result: no new POST')
  assert(after.every(t=>t.state==='open'))
  if(step<=3&&!existsSync(journal('created-'+step)))save(journal('created-'+step),after[step-1])
  const data={repoId,graph,items:after,sides:sides(after,step===4)}
  const dest=shared('read-'+step)
  if(!existsSync(dest))save(dest,data)
  assert.deepEqual(read(dest),data)
  save(journal('read-'+step),data)
  return {status:'READBACK',step,repo,issues:after.map(t=>t.number)}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [, ,mode,state,exchange,gh]=process.argv
  assert(process.argv.length===6&&isAbsolute(gh)&&statSync(gh).isFile())
  function api(endpoint,method='GET',body=null,all=false){
    const args=['api','--hostname','github.com','--method',method,endpoint]
    if(all)args.push('--paginate','--slurp')
    if(body)args.push('--input','-')
    const res=spawnSync(gh,args,{shell:false,windowsHide:true,timeout:60000,maxBuffer:4194304,
      cwd:dirname(gh),input:body?JSON.stringify(body):'',encoding:'utf8'})
    if(res.status!==0||res.error)throw Error('GITHUB_UNCONFIRMED '+method+' '+endpoint)
    if(method!=='GET')return
    const data=JSON.parse(res.stdout)
    if(all){assert(Array.isArray(data)&&data.length&&data.every(Array.isArray));return data.flat()}
    return data
  }
  console.log(JSON.stringify(control(api,state,exchange,mode)))
}
