// Run in a full Git checkout. Hash Git blobs, independent of Windows checkout EOL policy.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
const cwd=fileURLToPath(new URL('../../../../',import.meta.url))
const git=(...args)=>execFileSync('git',args,{cwd,maxBuffer:16*1024*1024})
const ref='e3d31fed9bcbd1fe805c9aba90aa12c60b72988c'
const source='1e99ccfd8ea759a3d339fbe354229555c8a3b30d'
const rev=x=>git('rev-parse',x).toString().trim()
const root='docs/versions/v2.2.0/r92/evidence/'
const read=path=>git('show',ref+':'+root+path)
assert.equal(rev(ref+'^{tree}'),'8513f96b568330eeb24bc7b64bfbd2c23282b72a')
const receipt=JSON.parse(read('r925/regression-summary.json'))
assert.equal(receipt.verifiedSourceHead,source)
assert.equal(rev(source+'^{tree}'),receipt.verifiedSourceTree)
for(const dir of ['apps','packages','scripts']){
 assert.equal(rev(ref+':'+dir),rev(source+':'+dir),dir)
 const accepted=dir==='apps'?'dfb848133e8557456ea92d83a2d82dfc40684628':rev(ref+':'+dir)
 assert.equal(rev('HEAD:'+dir),accepted,'Requalify changed '+dir)
}
const files=new Set(git('ls-tree','-r','--name-only',ref,'--',root).toString().trim().split('\n').map(x=>x.slice(root.length)))
const absent=[],verified=[]
for(const dir of ['','r923/','r924/','r925/']){
 const index=dir+'SHA256SUMS'
 assert(files.delete(index))
 for(const line of read(index).toString().trim().split(/\r?\n/)){
  const match=/^([a-f0-9]{64}) [ *](?:\.\/)?([^/]+)$/.exec(line)
  assert(match,line)
  const path=dir+match[2]
  if(!files.delete(path)){
   assert(['r923/r8-windows-before.log','r923/r8-windows-after.log'].includes(path),path)
   absent.push(path)
   continue
  }
  assert.equal(createHash('sha256').update(read(path)).digest('hex'),match[1],path)
  verified.push(path)
 }
}
assert.equal(files.size,0)
assert.equal(verified.length,46)
assert.equal(absent.length,2)
const windows=JSON.parse(read('r925/windows-summary.json'))
assert.equal(windows.status,'PASS')
assert.equal(windows.persistentSearchFiles,false)
for(const key of ['installReadOnly','dataReadOnlyStartDenied','restart','existingAccountAndProjects','preferencesPersisted'])assert.equal(windows[key],true,key)
assert.deepEqual(windows.performance.map(x=>x.count),[10,100,1000])
for(const row of windows.performance){
 const a=row.samplesMs.slice().sort((a,b)=>a-b)
 assert.equal(a.length,8)
 assert(a.every(x=>Number.isFinite(x)&&x>0))
 assert(Math.abs((a[3]+a[4])/2-row.medianMs)<0.001)
}
console.log(JSON.stringify({ref,source,verified:verified.length,absent,windowsSearchMediansMs:windows.performance.map(x=>x.medianMs)}))

// Verify the Windows delta separately from the older, incomplete archive.
const final='ab6cd4730bb2abf8e237dd044d0f8233636d4d3f'
assert.equal(rev(final+'^{tree}'),'09be1fc90a3229be5054adc3525de1d063f7049f')
const folder=root+'r926/'
const blob=name=>git('show',final+':'+folder+name)
assert.equal(rev('HEAD:'+folder.slice(0,-1)),rev(final+':'+folder.slice(0,-1)))
const pending=new Set(['attempts.json','native-summary.json','regression-summary.json'])
for(const scale of [100,125,150])for(const layout of ['horizontal','vertical'])pending.add('scale'+scale+'-'+layout+'.png')
for(const line of blob('SHA256SUMS').toString().trim().split(/\r?\n/)){
 const [,hash,name]=/^([a-f0-9]{64}) [ *]([^/]+)$/.exec(line)??[]
 assert(pending.delete(name),line)
 assert.equal(createHash('sha256').update(blob(name)).digest('hex'),hash,name)
}
assert.equal(pending.size,0)
const report=JSON.parse(blob('regression-summary.json'))
assert.equal(report.baseHead,rev(final+'~2'))
assert.equal(report.baseTree,rev(report.baseHead+'^{tree}'))
assert.equal(report.verifiedSourceHead,rev(report.baseHead+'^'))
assert.equal(report.verifiedSourceTree,rev(report.verifiedSourceHead+'^{tree}'))
assert.equal(report.appsTree,rev(final+':apps'))
for(const dir of ['apps','packages','scripts','tests']){
 assert.equal(rev(report.baseHead+':'+dir),rev(final+':'+dir),dir)
 if(dir!=='tests')assert.equal(rev(report.verifiedSourceHead+':'+dir),rev(final+':'+dir),dir)
}
assert.equal(report.status,'PASS')
assert.equal(report.commands.length,7)
for(const c of report.commands){assert.equal(c.exit,0,c.command);assert.equal(c.status,'PASS',c.command)}
const command=part=>report.commands.find(c=>c.command.includes(part))
assert.equal(command('dag_matrix.py').matrixCases,16)
assert.equal(command('C08/browser').pass,2)
const tasks={requirements:['PRD'],architecture:['ARCH'],implementation:['D1','IT'],testing:['Q1','Q2','Q3','QA']}
assert.deepEqual(command('--software').dispatchTaskKeys,Object.entries(tasks).flatMap(([phase,ids])=>
 ids.map(taskId=>({projectId:'p1',versionId:'v1',phase,taskId}))))
const native=JSON.parse(blob('native-summary.json'))
assert.equal(native.status,'PASS')
assert.equal(native.initialDisplayScale,native.restoredDisplayScale)
assert.deepEqual(native.scales.map(s=>s.requestedDisplayScale),[100,125,150])
for(const s of native.scales){
 const scale=s.requestedDisplayScale
 assert.equal(s.status,'PASS')
 assert.equal(s.display.devicePixelRatio,scale/100)
 for(const k of ['noViewport','fullTaskKeys','horizontalAndVertical','tabShiftTabArrows','keyboardTraceImmediate','phaseStateReset'])assert.equal(s[k],true,k)
 assert.deepEqual([s.openCount,s.dispatchActions,s.reloadActions],[5,0,0])
 assert.deepEqual(s.pointer.map(p=>p.taskId),tasks.testing)
 assert.deepEqual(s.pointer.map(p=>p.beforeTrace),[null,'Q1','Q2','Q3'])
 for(const p of s.pointer){assert.equal(p.heldRectStable,true);assert.equal(p.openedExactlyOnce,true)}
 for(const id of ['Q1','Q2'])assert(s.longNodes[id].scrollHeight>s.longNodes[id].clientHeight)
 assert.deepEqual(s.screenshots,['horizontal','vertical'].map(layout=>'scale'+scale+'-'+layout+'.png'))
 for(const name of s.screenshots){
  const png=blob(name)
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
  for(const [offset,css] of [[16,s.display.innerWidth],[20,s.display.innerHeight]])
   assert(Math.abs(png.readUInt32BE(offset)-css*scale/100)<=1,name)
 }
}
console.log(JSON.stringify({final,windowsFiles:9,scales:native.scales.length,dispatchKeys:8,unexpectedActions:0}))
