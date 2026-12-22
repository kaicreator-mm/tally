// The attempts module as it is written: the contracts only by their public roots, the rest of
// the host only through what H01 and H02 published, never another module's tables read by SQL;
// its own two tables registered by its own migration; no network; no new dependency; the host
// source as a whole still inside the runtime gate.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {dirname,isAbsolute,join,normalize,relative} from 'node:path'
import {CONSUMER} from '../../../../scripts/v220/sdk-check.mjs'
import {scanSource} from '../../../../scripts/v220/runtime-gate.mjs'
import {load,host} from './fixtures.mjs'

const SDK=CONSUMER.sdk,src=join(host,'src'),own=join(src,'attempts')
const walk=d=>readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(d,e.name)):[join(d,e.name)])
const filesOf=()=>walk(own).filter(file=>file.endsWith('.ts'))
// What the module may import: its own files; from the rest of the host only the ports and the
// store H01 and H02 published; the contracts by their roots; the Node built-ins it needs for files.
const published=[join(src,'ports'),join(src,'storage')]
const BUILTINS=['node:crypto','node:fs','node:fs/promises','node:path','node:stream']
const inside=(root,file)=>{const rel=relative(root,file);return rel!==''&&!rel.startsWith('..')&&!isAbsolute(rel)}
const mayImport=(file,spec)=>{
  const target=normalize(join(dirname(file),spec))
  return inside(own,target)||published.some(root=>inside(root,target))
}
const CONTRACTS=/packages\/tally-contracts\/src\/(teams\/)?index\.ts$/

test('the surface of the module is exactly this snapshot (types are erased at runtime)',async()=>{
  assert.deepEqual(Object.keys(await load('attempts/index.ts')).sort(),
    ['ATTACHMENT_TYPES','ATTEMPTS','GROUPS','INLINE_TYPES','createAttempts','createFileObjects','decodeCursor','digestOf','encodeCursor','namespaceOf'])
})
test('the module imports the contracts by their public roots and the host only through what H01 and H02 published, and registers only its own tables',async()=>{
  const files=filesOf()
  assert.ok(files.length>=5)
  for(const file of files){
    const text=readFileSync(file,'utf8')
    assert.deepEqual(scanSource(text,'root'),[],file)
    assert.equal(/\b(?:enum|namespace)\s+[A-Za-z_$][\w$]*\s*\{/.test(text),false,'erasable TypeScript only: '+file)
    for(const [,spec] of text.matchAll(/from\s+['"]([^'"]+)['"]/g)){
      if(CONTRACTS.test(spec)||BUILTINS.includes(spec)||spec==='@kaicreator/domain-harness')continue
      if(spec.startsWith('.')){assert.equal(mayImport(file,spec),true,file+': '+spec);continue}
      assert.fail(file+': '+spec)
    }
    assert.equal(/\bfetch\s*\(/.test(text),false,'the module reads no network: '+file)
    // Only the two tables of this module are created here, and nothing of another module is read by SQL.
    for(const [,table] of text.matchAll(/CREATE TABLE\s+([a-z_]+)/g))assert.ok(['attempts','attempt_resources'].includes(table),file+': '+table)
    for(const [,table] of text.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-z_]+)/g))assert.ok(['attempts','attempt_resources'].includes(table),file+': reads '+table)
    assert.equal(/\btransact\([^,]+,\s*async/.test(text),false,'no transaction surrounds a call: '+file)
  }
  const tables=files.flatMap(file=>[...readFileSync(file,'utf8').matchAll(/CREATE TABLE\s+([a-z_]+)/g)].map(match=>match[1])).sort()
  assert.deepEqual(tables,['attempt_resources','attempts'])
})
test('the host manifest and lock gained nothing',()=>{
  const manifest=JSON.parse(readFileSync(join(host,'package.json'),'utf8'))
  assert.deepEqual(manifest.dependencies,{[SDK]:'file:dist/vendor/kaicreator-domain-harness-0.11.11.tgz'})
})
test('the host source as a whole, this task included, breaks no gate rule and keeps erasable syntax',()=>{
  const findings=[]
  for(const file of walk(src).filter(file=>file.endsWith('.ts'))){
    const text=readFileSync(file,'utf8')
    for(const finding of scanSource(text,'root'))findings.push(finding)
    if(/\b(?:enum|namespace)\s+[A-Za-z_$][\w$]*\s*\{/.test(text))findings.push({file,rule:'erasable-syntax'})
  }
  assert.deepEqual(findings,[])
})
test('the tests of this task stand on the store H02 opens and the ports H01 serves: no database and no catalog of their own',async()=>{
  const fixtures=readFileSync(join(host,'../../tests/v220/nodes/H08/fixtures.mjs'),'utf8')
  assert.equal(fixtures.includes("load('storage/index.ts')"),true)
  assert.equal(fixtures.includes("load('attempts/index.ts')"),true)
  assert.equal(/\bnew DatabaseSync\b/.test(fixtures),false)
  assert.equal(/node:sqlite/.test(fixtures),false)
  const migrations=await (await import('./fixtures.mjs')).migrations()
  assert.deepEqual(migrations.map(item=>item.id),['host-core/1','host-core/2','attempts/1'])
})
