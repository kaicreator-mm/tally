import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync,readdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {CONSUMER} from '../../../../scripts/v220/sdk-check.mjs'
import {scanSource} from '../../../../scripts/v220/runtime-gate.mjs'
import {pkg,load} from './fixtures.mjs'

const SDK=CONSUMER.sdk
// The private tarball is restored next to the package from the verified archive and is never committed.
const SDK_RANGE='file:dist/vendor/kaicreator-domain-harness-0.11.11.tgz'
const dir=join(pkg,'src/knowledge/import'),root=resolve(pkg,'../..')
const walk=(d)=>readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(d,e.name)):[join(d,e.name)])
const git=(...args)=>spawnSync('git',args,{cwd:root,encoding:'utf8'})

test('the knowledge import surface is exactly this snapshot (types are erased at runtime)',async()=>{
  const surface=await import(pathToFileURL(join(dir,'index.ts')).href)
  assert.deepEqual(Object.keys(surface).sort(),
    ['PINNED_SOURCES','SOURCE_DIGEST','importKnowledge','loadPinnedSources','sourceSetDigest'])
})

test('the subpath resolves by the package name, next to the untouched legacy entry',()=>{
  const manifest=JSON.parse(readFileSync(join(pkg,'package.json'),'utf8'))
  assert.equal(manifest.exports['./v220'],'./v220.ts')
  assert.deepEqual(Object.keys(manifest.exports),['.','./v220','./knowledge/import'])
  assert.deepEqual([manifest.exports['.'],manifest.exports['./knowledge/import']],['./src/index.mjs','./src/knowledge/import/index.ts'])
  assert.deepEqual([manifest.dependencies,manifest.peerDependencies,manifest.optionalDependencies],
    [{[SDK]:SDK_RANGE,ajv:'8.17.1'},undefined,undefined])
  assert.deepEqual(manifest.devDependencies,{'@types/node':'24.19.5',typescript:'5.7.2'})
  assert.equal(manifest.engines.node,'24.x','the TypeScript subpath needs Node 24 type stripping')
  assert.equal(typeof manifest.scripts.typecheck,'string')
  assert.equal(JSON.parse(readFileSync(join(pkg,'tsconfig.json'),'utf8')).extends,'../../tsconfig.base.json')
  const self=spawnSync(process.execPath,['--input-type=module','-e',
    "import * as k from '@kaicreator/tally-engineering-business/knowledge/import';process.stdout.write(String(Object.keys(k).length))"],
    {cwd:pkg,encoding:'utf8'})
  assert.deepEqual([self.status,self.stderr.trim()],[0,''])
  assert.equal(Number(self.stdout),5)
})

test('the lock pins the exact SDK from the vendored tarball, and the tarball itself is never tracked',()=>{
  const lock=JSON.parse(readFileSync(join(pkg,'package-lock.json'),'utf8'))
  assert.equal(lock.lockfileVersion,3)
  assert.deepEqual(Object.keys(lock.packages).filter(k=>!k.startsWith('node_modules/')),[''])
  const direct=Object.keys(lock.packages).filter(key=>key.startsWith('node_modules/@kaicreator/')
    &&!key.slice('node_modules/'.length).includes('node_modules/'))
  assert.deepEqual(direct,['node_modules/'+SDK],'no other private package is locked')
  const entry=lock.packages['node_modules/'+SDK]
  assert.deepEqual([entry.version,entry.integrity,entry.resolved],[CONSUMER.version,CONSUMER.integrity,SDK_RANGE])
  const names=Object.keys(lock.packages).filter(k=>k).map(k=>k.replace(/^node_modules\//,'').split('/node_modules/').at(-1))
  assert.deepEqual([...new Set(names)].sort(),['@kaicreator/domain-harness','@photostructure/sqlite','@types/node','ajv','fast-deep-equal',
    'fast-uri','json-schema-traverse','node-addon-api','node-gyp-build','require-from-string','typescript','undici-types','xstate','yaml'].sort())
  assert.equal(git('check-ignore','-q',join(pkg,SDK_RANGE.slice('file:'.length))).status,0,'the private tarball must stay ignored')
  assert.equal(git('ls-files','--',join(pkg,'dist')).stdout,'','nothing under dist/ is tracked')
})

test('installed from that tarball, the SDK root exposes the elements the business modules compose',async()=>{
  const home=join(pkg,'node_modules',SDK)
  const installed=JSON.parse(readFileSync(join(home,'package.json'),'utf8'))
  assert.deepEqual([installed.name,installed.version],[SDK,CONSUMER.version])
  // The SDK is import-only: its exports map has no require condition.
  assert.equal(installed.exports['.'].import,'./dist/index.js')
  assert.equal(installed.exports['.'].require,undefined)
  const sdk=await import(pathToFileURL(join(home,installed.exports['.'].import)).href)
  for(const name of ['BoundedQueryElement','GraphQueryElement','StandardWorkflowSession','ClientWorkflowStoreElement',
    'SQLiteDatabaseElement','DurableWorkflowElement','ModelElement','InteractionElement'])
    assert.equal(typeof sdk[name],'function',name)
})

test('the importer breaks none of the v2.2.0 runtime gate rules and reaches contracts only by their public root',()=>{
  const sources=walk(dir).filter(f=>f.endsWith('.ts'))
  assert.ok(sources.length>=4)
  for(const file of sources) {
    const text=readFileSync(file,'utf8')
    assert.deepEqual(scanSource(text,'root'),[],file)
    assert.equal(/\b(?:enum|namespace)\b/.test(text),false,'erasable TypeScript only: '+file)
    const imports=[...text.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(m=>m[1])
    for(const spec of imports) {
      assert.equal(spec.startsWith('@kaicreator/'),false,'the knowledge import itself does not load the SDK: '+file)
      if(!spec.startsWith('node:')&&!spec.startsWith('.'))
        assert.fail('unexpected bare import '+spec+' in '+file)
      if(spec.endsWith('tally-contracts/src/index.ts'))assert.equal(file.replaceAll('\\','/').endsWith('/knowledge/import/model.ts'),true)
    }
  }
})

test('loadPinnedSources hands over the fifteen vendored files, and nothing else is vendored',async()=>{
  const {PINNED_SOURCES,loadPinnedSources}=await load()
  const sources=loadPinnedSources()
  assert.deepEqual(sources.map(s=>s.id),PINNED_SOURCES.map(s=>s.id))
  assert.equal(sources.every(s=>s.bytes instanceof Uint8Array&&s.bytes.byteLength>0),true)
  assert.deepEqual(readdirSync(join(dir,'sources')).sort(),PINNED_SOURCES.map(s=>s.id).sort())
})

test('the root retains the old ABI and exposes the same business elements as v220',()=>{
 const result=spawnSync(process.execPath,['--input-type=module','-e',`
  import assert from 'node:assert/strict'
  import * as root from '@kaicreator/tally-engineering-business'
  import * as current from '@kaicreator/tally-engineering-business/v220'
  import {WorkflowElement} from '@kaicreator/domain-harness'
  assert.equal(root.PACKAGE_KIND,'business')
  assert.ok(current.EngineeringWorkflowElement.prototype instanceof WorkflowElement)
  for(const key of Object.keys(current))assert.equal(root[key],current[key],key)
 `],{cwd:pkg,encoding:'utf8'})
 assert.equal(result.status,0,result.stderr)
})
