import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {pkg,load} from './fixtures.mjs'
import {scanSource} from '../../../../scripts/v220/runtime-gate.mjs'

const dir=join(pkg,'src/knowledge/import')
const walk=(d)=>readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(d,e.name)):[join(d,e.name)])

test('the knowledge import surface is exactly this snapshot (types are erased at runtime)',async()=>{
  const surface=await import(pathToFileURL(join(dir,'index.ts')).href)
  assert.deepEqual(Object.keys(surface).sort(),
    ['PINNED_SOURCES','SOURCE_DIGEST','importKnowledge','loadPinnedSources','sourceSetDigest'])
})

test('the subpath resolves by the package name, next to the untouched legacy entry',()=>{
  const manifest=JSON.parse(readFileSync(join(pkg,'package.json'),'utf8'))
  assert.deepEqual(Object.keys(manifest.exports),['.','./knowledge/import'])
  assert.deepEqual([manifest.exports['.'],manifest.exports['./knowledge/import']],['./src/index.mjs','./src/knowledge/import/index.ts'])
  assert.deepEqual([manifest.dependencies,manifest.peerDependencies,manifest.optionalDependencies],[{ajv:'8.17.1'},undefined,undefined])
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

test('the lock stays version 3 with the public dependencies only',()=>{
  const lock=JSON.parse(readFileSync(join(pkg,'package-lock.json'),'utf8'))
  assert.equal(lock.lockfileVersion,3)
  assert.deepEqual(Object.keys(lock.packages).filter(k=>!k.startsWith('node_modules/')),[''])
  const names=Object.keys(lock.packages).filter(k=>k).map(k=>k.replace(/^node_modules\//,'').split('/node_modules/').at(-1)).sort()
  assert.deepEqual([...new Set(names)],['@types/node','ajv','fast-deep-equal','fast-uri','json-schema-traverse','require-from-string',
    'typescript','undici-types'])
  assert.deepEqual(Object.keys(lock.packages).filter(k=>k.includes('node_modules/@kaicreator/')),[],
    'the knowledge import needs no SDK and no private package')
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
      assert.equal(spec.startsWith('@kaicreator/'),false,file)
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
