import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {round} from './probe.mjs'
test('offline probe reopens SQLite for each of four effects and requires native reads before reporting',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'handoff-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:4}))
  const db=join(dir,'store'),ex=join(dir,'exchange')
  mkdirSync(ex)
  const items=[],sides={}
  for(let i=1;i<=4;i++){
    const saved=await round(db,ex)
    assert.equal(saved.next,i)
    assert.equal((await round(db,ex)).status,'AWAITING_READBACK')
    const request=JSON.parse(readFileSync(join(ex,'request-'+i+'.json')))
    const c=request.command.input
    assert.equal(c.repo,'kaicreator-mm/tally-reps-test')
    assert.equal(c.repoId,1465640237)
    if(i<4){
      items.push({...c,number:i,id:101+i,state:'open'})
      sides[i]={blocking:[],blocked_by:[]}
    }else{
      assert.equal(c.blocked,3)
      assert.equal(c.blockerId,103)
      const issue=number=>({number,state:'open',repository_url:'https://api.github.com/repos/'+c.repo})
      sides[2].blocking=[issue(3)]
      sides[3].blocked_by=[issue(2)]
    }
    writeFileSync(join(ex,'read-'+i+'.json'),JSON.stringify({repoId:c.repoId,graph:request.graph,items,sides}))
  }
  const result=await round(db,ex)
  assert.equal(result.status,'PROBE_OBSERVED')
  assert.deepEqual(result.issues,[1,2,3])
})
