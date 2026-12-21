import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync,writeFileSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawn} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import {fixture} from './setup.mjs'
import {nativeBroker} from '../../../../apps/tally-host/src/executor/native.ts'

test('the host cannot substitute an unpinned local command for a qualified native broker',()=>{
  assert.throws(()=>nativeBroker(process.execPath,'invalid').start({platform:process.platform}),/NO_APPROVED_BROKER/)
})

// Signal and Node permission checks only. This is not U2 OS identity evidence.
if(process.platform==='linux')test('real Linux tree: pause A and its child while B progresses, then resume A',{timeout:15000},async t=>{
  const a=await fixture(t),b=await fixture(t)
  const processes=[]
  function member(pid){
    const stat=readFileSync('/proc/'+pid+'/stat','utf8')
    const fields=stat.slice(stat.lastIndexOf(')')+2).split(' ')
    return {pid,birth:fields[19],paused:fields[0]==='T',group:Number(fields[2])}
  }
  function attach(f){
    const file=name=>join(f.workspace,'src','A',name)
    writeFileSync(join(f.workspace,'private-marker'),'not a secret')
    writeFileSync(join(f.workspace,'protected'),'original')
    let pid
    f.broker.start=scope=>{
      const p=spawn(process.execPath,[fileURLToPath(new URL('./heartbeat.mjs',import.meta.url)),'parent'],
        {cwd:scope.workspace,env:{FIXTURE_SECRET:'canary'},detached:true,stdio:'ignore'})
      processes.push(p);pid=p.pid
    }
    f.broker.observe=scope=>{
      const root=member(pid),child=member(Number(readFileSync(file('pid'),'utf8')))
      return {scope:scope.operationId,identity:'builder',complete:true,confined:root.group===pid&&child.group===pid,
        root,members:[root,child],exit:null}
    }
    f.broker.signal=(_,action,tree)=>{
      assert.equal(member(pid).birth,tree.root.birth)
      process.kill(-pid,action==='pause'?'SIGSTOP':'SIGCONT')
    }
    f.first.spawnScoped('A')
    return ()=>existsSync(file('count'))?statSync(file('count')).size:0
  }
  async function until(fn){
    for(let i=0;i<180;i++){if(fn())return;await delay(25)}
    assert.fail('observation deadline')
  }
  try{
    const ac=attach(a),bc=attach(b)
    await until(()=>ac()>1&&bc()>1)
    a.first.pause('A')
    const again=a.reopen()
    await until(()=>again.reconcile('A').state==='PAUSED')
    const x=ac(),y=bc()
    await until(()=>bc()>y+4)
    assert.equal(ac(),x)
    assert.equal(b.first.observeTree('A').state,'RUNNING')
    again.resume('A')
    await until(()=>ac()>x)
    for(const f of [a,b]){
      assert.deepEqual(JSON.parse(readFileSync(join(f.workspace,'src','A','probes'))),[true,true,true,true])
      assert.equal(readFileSync(join(f.workspace,'protected'),'utf8'),'original')
    }
    t.diagnostic(JSON.stringify({platform:process.platform,uid:process.getuid(),a:again.observeTree('A').tree.members,
      b:b.first.observeTree('A').tree.members,paused:x,resumed:ac(),continued:[y,bc()]}))
  }finally{
    for(const p of processes)if(p.exitCode===null&&p.signalCode===null){
      const closed=new Promise(r=>p.once('exit',r))
      try{process.kill(-p.pid,'SIGKILL')}catch{}
      await closed
    }
  }
})
