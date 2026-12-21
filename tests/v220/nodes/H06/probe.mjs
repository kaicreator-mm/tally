// Offline side of the four-action physical probe. No CLI, network or credentials here.
// Exchange only validated requests and readbacks. Pause between rounds for the controller.
import {existsSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join,isAbsolute,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {createNew,openKnown} from '../../../../apps/tally-host/src/storage/index.ts'
import {createGithub} from '../../../../apps/tally-host/src/adapters/github/index.ts'
import {tables,scenario} from './fixture.mjs'
const repo='kaicreator-mm/tally-reps-test',repoId=1465640237
export const version='H06-R2-713-2212dd08'
const actions=['$version','A01','A02','dependency']
export async function round(directory,exchange){
  assert.ok(isAbsolute(directory)&&isAbsolute(exchange)&&directory!==exchange)
  const file=name=>join(exchange,name+'.json')
  const write=(name,value)=>writeFileSync(file(name),JSON.stringify(value),{flag:'wx'})
  const read=name=>JSON.parse(readFileSync(file(name),'utf8'))
  const fresh=!existsSync(directory)
  if(fresh)mkdirSync(directory)
  const opened=(fresh?createNew:openKnown)({directory,namespace:'h06-probe',migrations:tables})
  assert.equal(opened.kind,'opened')
  try{
    let data={items:[],sides:{}},outgoing
    const port={list:async()=>({items:data.items,next:false,repoId}),
      github:createGithub(async path=>{
        const m=path.match(/issues\/(\d+)\/dependencies\/(blocking|blocked_by)\?/)
        const items=data.sides[m[1]][m[2]]
        assert.ok(Array.isArray(items))
        return {status:200,headers:{},body:JSON.stringify(items)}
      },{timeoutMs:100}),
      start:async cmd=>{
        assert.equal(outgoing,undefined)
        outgoing=cmd
        // Deliberately drop the acknowledgement. The next process can only reconcile this intent.
        throw Error('DROPPED_RESPONSE')
      }}
    const f=scenario(opened.store,port,version,repo,repoId)
    if(fresh){f.design('Product');f.design('L2');f.freeze()}
    f.facts.actor='fixture-owner'
    const frozen=f.host.read()
    assert.equal(frozen.frozen,true)
    const d=frozen.digest
    let last=0
    while(last<4&&existsSync(file('read-'+(last+1))))last++
    if(last){
      data=read('read-'+last)
      assert.equal(data.repoId,repoId)
      assert.equal(data.graph,d)
      assert.equal(data.items.length,Math.min(3,last))
    }
    const next=last+1
    if(existsSync(file('request-'+next)))return {status:'AWAITING_READBACK',next}
    const act=i=>i===4?f.host.addDependency(d,'A01','A02'):f.host.publishTask(d,actions[i-1])
    if(last){
      const observed=await act(last)
      assert.equal(outgoing,undefined,'no replay across process restart')
      assert.equal(observed.pending,null)
      assert.deepEqual(observed.gaps,[])
      assert.deepEqual(observed.extra,[])
      if(last===4){
        assert.equal(observed.complete,true)
        assert.deepEqual(observed.actual,['["A01","A02"]'])
        const proof={status:'PROBE_OBSERVED',repoId,graph:d,actual:observed.actual,receipt:observed.receipt,
          issues:observed.mappings.map(m=>m.ticket.number)}
        if(!existsSync(file('observed')))write('observed',proof)
        return proof
      }
    }
    const r=await act(next)
    assert.ok(outgoing&&r.pending===outgoing.key,'no second send on unknown result')
    write('request-'+next,{graph:d,step:next,command:outgoing})
    return {status:'REQUEST_SAVED',next,graph:d}
  }finally{opened.store.close()}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  console.log(JSON.stringify(await round(process.argv[2],process.argv[3])))
