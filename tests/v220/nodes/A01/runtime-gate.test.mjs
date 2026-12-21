import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {SCOPE,SDK,checkWebDist,gate,scanSource} from '../../../../scripts/v220/runtime-gate.mjs'
import {CONSUMER} from '../../../../scripts/v220/sdk-check.mjs'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..')
const json=(dir,name,data)=>writeFileSync(join(dir,name),JSON.stringify(data,null,2)+'\n')
const read=(dir,name)=>JSON.parse(readFileSync(join(dir,name),'utf8'))
const rejected=(text,sdk,rule)=>assert(scanSource(text,sdk).some(f=>f.rule===rule),rule+' for '+text)
function scratch(t) {
  const dir=mkdtempSync(join(tmpdir(),'tally gate '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
function fakeRoot(t,edit) {
  const dir=scratch(t),engines={node:'24.x',npm:'11.19.0'}
  json(dir,'package.json',{name:'fake',version:'1.0.0',private:true,engines,packageManager:'npm@11.19.0',scripts:{}})
  json(dir,'package-lock.json',{name:'fake',version:'1.0.0',lockfileVersion:3,packages:{'':{name:'fake',version:'1.0.0',engines}}})
  edit?.(dir)
  return dir
}
function fakePackage(dir,pkg,manifest,lock) {
  mkdirSync(join(dir,pkg),{recursive:true})
  json(dir,pkg+'/package.json',manifest)
  if(lock)json(dir,pkg+'/package-lock.json',lock)
}
const sdkLock=(version='0.11.11',integrity=CONSUMER.integrity)=>({lockfileVersion:3,
  packages:{'':{},['node_modules/'+SDK]:{version,integrity}}})
const sdkDep={test:'node --test'} ,sdkRange='file:vendor/kaicreator-domain-harness-0.11.11.tgz'

test('the v2.2.0 production scope passes the gate on the real tree',()=>{
  assert.deepEqual(gate(root),{ok:true,findings:[]})
})
test('historical sources stay in place but are rejected as counterexamples',()=>{
  const file='experiments/v2/selected-business-build/bundle-claim-reader.mjs'
  assert(existsSync(join(root,file)),'historical counterexample is missing')
  assert(scanSource(readFileSync(join(root,file),'utf8'),'root').some(f=>f.rule==='OLD_OR_DEEP_IMPORT'))
  assert(!Object.keys(SCOPE).some(dir=>file.startsWith(dir)))
})
test('deep, dynamic and old Kernel/Host imports are rejected',()=>{
  for(const text of [
    "import {x} from '@kaicreator/domain-harness/skills/domain-harness-spec/SKILL.md'",
    "import {openSqliteCasStore} from '@kaicreator/domain-harness-host-node'",
    "import K from '@kaicreator/domain-harness-microkernel'",
    "export * from '@kaicreator/tally-native-claim-reader-bundle'",
  ])rejected(text,'root','OLD_OR_DEEP_IMPORT')
  for(const text of ["const mod = await import(name)","const mod = require(pkgName)","const url = import.meta.resolve(specifier)"])
    rejected(text,'root','DYNAMIC_IMPORT')
  rejected("import '@kaicreator/domain-harness'",'none','SDK_NOT_ALLOWED')
  assert.deepEqual(scanSource("import * as sdk from '@kaicreator/domain-harness'\nconst m = await import('./local.ts')",'root'),[])
})
test('Go, credentials and machine paths are rejected in new runtime source',()=>{
  for(const text of ["exec('go build ./cmd/server')","const bin = 'v15server.exe'","post('/internal/worker/run')","read('migrations/001.up.go')"])
    rejected(text,'root','LEGACY_GO')
  for(const text of ["token = 'ghp_AAAAAAAAAAAAAAAAAAAA'","key = 'github_pat_AAAAAAAAAAAAAAAAAAAAAAAA'"])
    rejected(text,'root','CREDENTIAL')
  rejected("const home = 'C:\\\\Users\\\\alice\\\\sdk'",'root','LOCAL_PATH')
  rejected("const home = '/home/alice/sdk'",'root','LOCAL_PATH')
  rejected("read(process.env.GITHUB_TOKEN)",'none','CREDENTIAL_ENV')
  rejected("read(process.env.GH_TOKEN)",'none','CREDENTIAL_ENV')
  assert.deepEqual(scanSource("host.read(process.env.GITHUB_TOKEN)",'root'),[])
})
test('the root package stays dependency free with an exact toolchain and a v3 lock',t=>{
  assert.deepEqual(gate(fakeRoot(t)).findings,[])
  const edit=(name,change)=>fakeRoot(t,dir=>{const data=read(dir,name);change(data);json(dir,name,data)})
  assert.deepEqual(gate(edit('package.json',m=>{m.dependencies={[SDK]:'0.11.11'}})).findings.map(f=>f.rule),['ROOT_DEPENDENCY'])
  assert.deepEqual(gate(edit('package.json',m=>{m.workspaces=['packages/*']})).findings.map(f=>f.rule),['ROOT_DEPENDENCY'])
  assert(gate(edit('package.json',m=>{m.engines.npm='^11.19.0';m.packageManager='npm@^11.19.0'})).findings.some(f=>f.rule==='ROOT_TOOLCHAIN'))
  assert.deepEqual(gate(edit('package-lock.json',l=>{l.lockfileVersion=2})).findings.map(f=>f.rule),['ROOT_LOCK_VERSION'])
  assert.deepEqual(gate(edit('package-lock.json',l=>{l.packages[''].version='1.0.1'})).findings.map(f=>f.rule),['ROOT_LOCK_DRIFT'])
  assert.deepEqual(gate(edit('package-lock.json',l=>{l.packages['node_modules/@kaicreator/domain-harness']={version:'0.11.11'}})).findings.map(f=>f.rule),['ROOT_LOCK_SDK'])
})
test('only host and business may lock the exact SDK root from a vendored tarball',t=>{
  const dir=fakeRoot(t)
  const host={name:'host',version:'1.0.0',scripts:{test:'node --test'},dependencies:{[SDK]:sdkRange}}
  fakePackage(dir,'apps/tally-host',host,sdkLock())
  fakePackage(dir,'packages/tally-contracts',{name:'contracts',version:'1.0.0',scripts:sdkDep},{lockfileVersion:3,packages:{'':{}}})
  fakePackage(dir,'apps/tally-web',{name:'web',version:'1.0.0',scripts:sdkDep},{lockfileVersion:3,packages:{'':{}}})
  assert.deepEqual(gate(dir).findings,[])
  const rules=(pkg,manifest,lock)=>{rmSync(join(dir,pkg),{recursive:true,force:true});fakePackage(dir,pkg,manifest,lock)
    return gate(dir).findings.filter(f=>f.file.startsWith(pkg)).map(f=>f.rule).sort()}
  assert.deepEqual(rules('apps/tally-host',{...host,dependencies:{[SDK]:'file:vendor/kaicreator-domain-harness-0.11.10.tgz'}},sdkLock()),['PACKAGE_DEPENDENCY'])
  assert.deepEqual(rules('apps/tally-host',{...host,devDependencies:host.dependencies,dependencies:{}},sdkLock()),['PACKAGE_DEPENDENCY'])
  assert.deepEqual(rules('apps/tally-host',{...host,dependencies:{'@kaicreator/domain-harness-microkernel':'0.10.3'}},sdkLock()),['PACKAGE_DEPENDENCY'])
  assert.deepEqual(rules('apps/tally-host',host,sdkLock('0.11.10')),['PACKAGE_LOCK_SDK'])
  assert.deepEqual(rules('apps/tally-host',host,sdkLock('0.11.11','sha512-fake')),['PACKAGE_LOCK_SDK'])
  // A real consumer lock lists the SDK's bundled xstate and external dependencies under and beside it.
  const consumer=sdkLock()
  consumer.packages['node_modules/'+SDK].resolved=sdkRange
  consumer.packages['node_modules/'+SDK+'/node_modules/xstate']={version:'5.33.2-dh.1',inBundle:true}
  consumer.packages['node_modules/@photostructure/sqlite']={version:'2.5.0'}
  consumer.packages['node_modules/yaml']={version:'2.9.1'}
  assert.deepEqual(rules('apps/tally-host',{...host,dependencies:{[SDK]:'file:dist/vendor/kaicreator-domain-harness-0.11.11.tgz'}},consumer),[])
  const old=sdkLock()
  old.packages['node_modules/@kaicreator/domain-harness-host-node']={version:'0.10.3'}
  assert.deepEqual(rules('apps/tally-host',host,old),['PACKAGE_LOCK_SDK'])
  assert.deepEqual(rules('apps/tally-host',host,null),['PACKAGE_LOCK_MISSING'])
  assert.deepEqual(rules('apps/tally-web',{name:'web',version:'1.0.0',scripts:sdkDep,dependencies:{[SDK]:sdkRange}},sdkLock()),['PACKAGE_DEPENDENCY','PACKAGE_LOCK_SDK'])
  assert.deepEqual(rules('packages/tally-contracts',{name:'contracts',version:'1.0.0'}),['PACKAGE_TEST_MISSING'])
})
test('the Web build closure is judged by what the bundler actually emitted',t=>{
  const dist=scratch(t)
  assert.deepEqual(checkWebDist(dist,dist),[{rule:'WEB_MANIFEST_MISSING',file:'.'}])
  mkdirSync(join(dist,'.vite'))
  mkdirSync(join(dist,'assets'))
  json(dist,'.vite/manifest.json',{'src/app/main.tsx':{file:'assets/main-abc.js'},'node_modules/react/index.js':{file:'assets/react.js'}})
  writeFileSync(join(dist,'assets/main-abc.js'),'console.log(1)')
  assert.deepEqual(checkWebDist(dist,dist),[])
  json(dist,'.vite/manifest.json',{'src/app/main.tsx':{file:'assets/main-abc.js'},'node_modules/@kaicreator/domain-harness/index.js':{file:'assets/main-abc.js'}})
  assert.deepEqual(checkWebDist(dist,dist).map(f=>f.rule),['WEB_CLOSURE_HAS_SDK'])
  writeFileSync(join(dist,'assets/main-abc.js'),'import"@kaicreator/domain-harness"')
  assert.deepEqual(checkWebDist(dist,dist).map(f=>f.rule),['WEB_CLOSURE_HAS_SDK','WEB_BUNDLE_HAS_SDK'])
  writeFileSync(join(dist,'.vite/manifest.json'),'{}')
  rmSync(join(dist,'assets'),{recursive:true})
  assert.deepEqual(checkWebDist(dist,dist).map(f=>f.rule),['WEB_DIST_EMPTY'])
})
