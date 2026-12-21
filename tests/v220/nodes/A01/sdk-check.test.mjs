import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {CONSUMER,checkConsumer} from '../../../../scripts/v220/sdk-check.mjs'

const entry=resolve(dirname(fileURLToPath(import.meta.url)),'../../../../scripts/v220/sdk-check.mjs')
const sha=(buf,alg='sha256')=>createHash(alg).update(buf).digest(alg==='sha512'?'base64':'hex')
// A synthetic consumer with fixture values: no private SDK bytes are involved.
function consumer(t) {
  const base=mkdtempSync(join(tmpdir(),'tally sdk check '))
  t.after(()=>rmSync(base,{recursive:true,force:true}))
  const archiveBytes=Buffer.from('fixture archive bytes'),core=Buffer.from('fixture core package')
  writeFileSync(join(base,'sdk.tar.gz'),archiveBytes)
  const expect={sdk:'@fixture/sdk',version:'0.0.1',integrity:'sha512-'+sha(core,'sha512'),sourceHead:'a'.repeat(40),leafSkills:3}
  const pins={archiveBytes:archiveBytes.length,archive:sha(archiveBytes),core:sha(core)}
  const make=name=>{
    const dir=join(base,name)
    mkdirSync(join(dir,'vendor'),{recursive:true})
    mkdirSync(join(dir,'node_modules','@fixture','sdk'),{recursive:true})
    writeFileSync(join(dir,'vendor','fixture-sdk-0.0.1.tgz'),core)
    const lock=JSON.stringify({name:'domain-harness-consumer',version:'1.0.0',lockfileVersion:3,packages:{'':{name:'domain-harness-consumer',
      version:'1.0.0'},'node_modules/@fixture/sdk':{version:'0.0.1',resolved:'file:vendor/fixture-sdk-0.0.1.tgz',integrity:expect.integrity}}},null,2)+'\n'
    writeFileSync(join(dir,'package-lock.json'),lock)
    writeFileSync(join(dir,'package.json'),JSON.stringify({name:'domain-harness-consumer',version:'1.0.0',type:'module',
      dependencies:{'@fixture/sdk':'file:vendor/fixture-sdk-0.0.1.tgz'}},null,2)+'\n')
    writeFileSync(join(dir,'node_modules','@fixture','sdk','package.json'),JSON.stringify({name:'@fixture/sdk',version:'0.0.1',type:'module',exports:{'.':'./index.js'}}))
    writeFileSync(join(dir,'node_modules','@fixture','sdk','index.js'),'export const answer = 42\n')
    writeFileSync(join(dir,'distribution-receipt.json'),JSON.stringify({status:'SDK_DISTRIBUTION_INSTALL_PASS',sourceHead:expect.sourceHead,
      installed:[{name:expect.sdk,version:expect.version,leafSkills:expect.leafSkills}],lockSha256:sha(Buffer.from(lock))},null,2)+'\n')
    return dir
  }
  const first=make('first'),second=make('second')
  return {paths:[join(base,'sdk.tar.gz'),first,second],expect,pins,first,second,base}
}
const edit=(dir,name,change)=>{const file=join(dir,name),text=readFileSync(file,'utf8');writeFileSync(file,change(text))}

test('two isolated installs of the exact core pass the consumer check',t=>{
  const c=consumer(t)
  assert.deepEqual(checkConsumer(c.paths,c.expect,c.pins),{version:'0.0.1',lockSha256:sha(readFileSync(join(c.first,'package-lock.json')))})
})
test('a tampered package, lock, receipt or installed version is rejected',t=>{
  const cases=[
    [c=>writeFileSync(join(c.second,'vendor','fixture-sdk-0.0.1.tgz'),'fixture CORE package'),/DIGEST_MISMATCH/],
    [c=>edit(c.first,'package-lock.json',text=>text.replace('"lockfileVersion": 3','"lockfileVersion": 2')),/AssertionError/],
    [c=>edit(c.second,'package-lock.json',text=>text.replace('0.0.1','0.0.2')),/AssertionError/],
    [c=>edit(c.first,'distribution-receipt.json',text=>text.replace('SDK_DISTRIBUTION_INSTALL_PASS','PARTIAL')),/AssertionError/],
    [c=>edit(c.first,'distribution-receipt.json',text=>text.replace('"leafSkills": 3','"leafSkills": 2')),/AssertionError/],
    [c=>writeFileSync(join(c.second,'node_modules','@fixture','sdk','package.json'),JSON.stringify({name:'@fixture/sdk',version:'0.0.1',type:'module',exports:{'.':'./index.js','./deep':'./deep.js'}})),/AssertionError/],
    [c=>writeFileSync(join(c.second,'node_modules','@fixture','sdk','package.json'),JSON.stringify({name:'@fixture/sdk',version:'0.0.2',type:'module',exports:{'.':'./index.js'}})),/AssertionError/],
  ]
  for(const [damage,pattern] of cases) {
    const c=consumer(t)
    damage(c)
    assert.throws(()=>checkConsumer(c.paths,c.expect,c.pins),pattern)
  }
})
test('a deep subpath export or a failing public entry fails the real import',t=>{
  const c=consumer(t)
  writeFileSync(join(c.second,'node_modules','@fixture','sdk','index.js'),'throw Error("entry is broken")\n')
  assert.throws(()=>checkConsumer(c.paths,c.expect,c.pins),/PUBLIC_IMPORT_FAILED/)
})
test('the wrong archive or a directory used twice is rejected',t=>{
  const c=consumer(t)
  assert.throws(()=>checkConsumer([join(c.base,'missing.tar.gz'),c.first,c.second],c.expect,c.pins),/ENOENT/)
  assert.throws(()=>checkConsumer([c.paths[0],c.first,c.first],c.expect,c.pins),/AssertionError/)
  assert.throws(()=>checkConsumer(c.paths,{...c.expect,sdk:'@other/sdk'},c.pins),/AssertionError/)
})
test('without the three environment paths the CLI exits 2 and checks nothing',()=>{
  const env={...process.env}
  for(const key of ['TALLY_SDK_ARCHIVE','TALLY_SDK_INSTALL','TALLY_SDK_REINSTALL'])delete env[key]
  const r=spawnSync(process.execPath,[entry],{encoding:'utf8',env})
  assert.deepEqual([r.status,r.stderr.trim().split(' ')[0],r.stdout],[2,'SDK_ENV_BLOCKED',''])
})
