// The task index as it is written: the contracts only by their public roots, the rest of the host
// only through what H01 and H02 published, never another module's storage; no table of its own
// (the index is a projection, rebuilt from the facts at every read); no network; no new
// dependency; the host source as a whole still inside the runtime gate.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {dirname,isAbsolute,join,normalize,relative} from 'node:path'
import {CONSUMER} from '../../../../scripts/v220/sdk-check.mjs'
import {scanSource} from '../../../../scripts/v220/runtime-gate.mjs'
import {load,host} from './fixtures.mjs'

const SDK=CONSUMER.sdk,src=join(host,'src'),own=join(src,'task-index')
const walk=d=>readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(d,e.name)):[join(d,e.name)])
const filesOf=()=>walk(own).filter(file=>file.endsWith('.ts'))
// What the module may import: its own files; from the rest of the host only the ports and the
// store H01 and H02 published. The execution records come in through a port: nothing here reads
// another module's tables.
const published=[join(src,'ports'),join(src,'storage')]
const inside=(root,file)=>{const rel=relative(root,file);return rel!==''&&!rel.startsWith('..')&&!isAbsolute(rel)}
const mayImport=(file,spec)=>{
  const target=normalize(join(dirname(file),spec))
  return inside(own,target)||published.some(root=>inside(root,target))
}
const CONTRACTS=/packages\/tally-contracts\/src\/(teams\/)?index\.ts$/

test('the surface of the module is exactly this snapshot (types are erased at runtime)',async()=>{
  assert.deepEqual(Object.keys(await load('task-index/index.ts')).sort(),
    ['TASK_STATUSES','compareRows','createTaskIndex','decodeCursor','encodeCursor','intervalOf','midnightOf','projectFacts','rowKey','rowOf',
      'runsOf','selectRows','zoneOffset'])
})
test('the module imports the contracts by their public roots and the host only through what H01 and H02 published, and registers no table',()=>{
  const files=filesOf()
  assert.ok(files.length>=5)
  for(const file of files){
    const text=readFileSync(file,'utf8')
    assert.deepEqual(scanSource(text,'root'),[],file)
    assert.equal(/\b(?:enum|namespace)\s+[A-Za-z_$][\w$]*\s*\{/.test(text),false,'erasable TypeScript only: '+file)
    for(const [,spec] of text.matchAll(/from\s+['"]([^'"]+)['"]/g)){
      if(CONTRACTS.test(spec))continue
      if(spec.startsWith('.')){assert.equal(mayImport(file,spec),true,file+': '+spec);continue}
      assert.ok(spec==='@kaicreator/domain-harness'||spec==='node:crypto',file+': '+spec)
    }
    assert.equal(/\bfetch\s*\(/.test(text),false,'the index reads no network: '+file)
    assert.equal(/CREATE TABLE|migration\(/.test(text),false,'the index is a projection, not a table: '+file)
    assert.equal(/\btransact\s*\(/.test(text),false,'the index writes nothing: '+file)
  }
})
test('the host manifest and lock gained nothing',()=>{
  const manifest=JSON.parse(readFileSync(join(host,'package.json'),'utf8'))
  assert.deepEqual(manifest.dependencies,{[SDK]:'file:dist/vendor/kaicreator-domain-harness-0.11.11.tgz'})
})
test('the host source as a whole, this task included, breaks no gate rule and keeps erasable syntax',()=>{
  const files=walk(src).filter(file=>file.endsWith('.ts'))
  assert.ok(files.length>=30)
  for(const file of files){
    const text=readFileSync(file,'utf8')
    assert.deepEqual(scanSource(text,'root'),[],file)
    assert.equal(/\b(?:enum|namespace)\s+[A-Za-z_$][\w$]*\s*\{/.test(text),false,file)
  }
})
test('the tests of this task stand on the store H02 opens and the ports H01 serves: no database and no catalog of their own',()=>{
  const fixtures=readFileSync(join(host,'../../tests/v220/nodes/H07/fixtures.mjs'),'utf8')
  assert.match(fixtures,/storage\/index\.ts/)
  assert.match(fixtures,/ports\/index\.ts/)
  assert.equal(/better-sqlite|node:sqlite|@photostructure\//.test(fixtures),false,'no database of the tests\' own')
  assert.match(fixtures,/task-index\/index\.ts/)
})
