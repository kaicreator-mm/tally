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
