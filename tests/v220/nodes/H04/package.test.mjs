// The two modules of H04 as they are written: the contracts only by their public roots, the rest
// of the host only through what H01 and H02 published, never another module's storage; the network
// reached in the GitHub adapter alone, behind a transport the host injects; no new dependency; the
// host source as a whole still inside the runtime gate; and the race run by real processes.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {dirname,isAbsolute,join,normalize,relative} from 'node:path'
import {CONSUMER} from '../../../../scripts/v220/sdk-check.mjs'
import {scanSource} from '../../../../scripts/v220/runtime-gate.mjs'
import {load,host} from './fixtures.mjs'

const SDK=CONSUMER.sdk,src=join(host,'src'),OWN=['claims','adapters']
const walk=d=>readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(d,e.name)):[join(d,e.name)])
const filesOf=d=>readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(d,e.name)):[join(d,e.name)])
const own=()=>OWN.flatMap(name=>filesOf(join(src,name))).filter(file=>file.endsWith('.ts'))
// What a module of this task may import: its own files; from the rest of the host only the ports
// and the store and migration helper that H01 and H02 published; and, for the claims, the GitHub
// adapter by its root. Nothing of the session, project or profile modules reaches either.
const github=join(src,'adapters','github'),rclone=join(src,'adapters','rclone'),claims=join(src,'claims'),published=[join(src,'ports'),join(src,'storage'),join(src,'continuity')]
const inside=(root,file)=>{const rel=relative(root,file);return rel!==''&&!rel.startsWith('..')&&!isAbsolute(rel)}
const moduleOf=file=>[github,rclone,claims].find(root=>inside(root,file))
const mayImport=(file,spec)=>{
  const target=normalize(join(dirname(file),spec)),ownRoot=moduleOf(file)
  if(ownRoot===undefined||inside(ownRoot,target))return ownRoot!==undefined
  if(published.some(root=>inside(root,target)))return true
  return inside(claims,file)&&target===join(github,'index.ts')
}
const CONTRACTS=/packages\/tally-contracts\/src\/(teams\/)?index\.ts$/

test('the surfaces of the two modules are exactly these snapshots (types are erased at runtime)',async()=>{
  assert.deepEqual(Object.keys(await load('adapters/github/index.ts')).sort(),['createFetchTransport','createGithub','createGithubCommitContextReader'])
  assert.deepEqual(Object.keys(await load('claims/index.ts')).sort(),
    ['CLAIMS','assess','closure','createClaims','edgesOf','exclusive','loop','normalizePath','overlaps','resourceKey','resourcesOf'])
})
test('the modules import the contracts by their public roots and the host only through what H01 and H02 published',()=>{
  const files=own()
  assert.ok(files.length>=8)
  for(const file of files){
    const text=readFileSync(file,'utf8')
    assert.deepEqual(scanSource(text,'root'),[],file)
    assert.equal(/\b(?:enum|namespace)\s+[A-Za-z_$][\w$]*\s*\{/.test(text),false,'erasable TypeScript only: '+file)
    for(const [,spec] of text.matchAll(/from\s+['"]([^'"]+)['"]/g)){
      if(CONTRACTS.test(spec))continue
      if(spec.startsWith('.')){assert.equal(mayImport(file,spec),true,file+': '+spec);continue}
      assert.ok(spec.startsWith('node:')||spec==='@kaicreator/domain-harness',file+': '+spec)
    }
  }
})
test('the network is reached in the transport of the GitHub adapter alone',()=>{
  for(const file of own()){
    const reaches=/\bfetch\s*\(/.test(readFileSync(file,'utf8'))
    assert.equal(reaches,file.endsWith(join('adapters','github','transport.ts')),file)
  }
})
test('the host manifest and lock gained nothing',()=>{
  const manifest=JSON.parse(readFileSync(join(host,'package.json'),'utf8'))
  assert.deepEqual(manifest.dependencies,{[SDK]:'file:dist/vendor/kaicreator-domain-harness-0.11.11.tgz'})
  const lock=readFileSync(join(host,'package-lock.json'),'utf8')
  assert.equal(lock.includes('"node_modules/fetch"')||lock.includes('"node_modules/undici"'),false,'fetch is the runtime\'s own')
})
test('the host source as a whole, this task included, breaks no gate rule and keeps erasable syntax',()=>{
  const files=walk(src).filter(file=>file.endsWith('.ts'))
  assert.ok(files.length>=22)
  for(const file of files){
    const text=readFileSync(file,'utf8')
    assert.deepEqual(scanSource(text,'root'),[],file)
    assert.equal(/\b(?:enum|namespace)\s+[A-Za-z_$][\w$]*\s*\{/.test(text),false,file)
  }
})
test('the tests of this task stand in for nothing that stores or races: the store is the SDK element H02 opens, and the race is real processes',()=>{
  const fixtures=readFileSync(join(host,'../../tests/v220/nodes/H04/fixtures.mjs'),'utf8')
  assert.match(fixtures,/storage\/index\.ts/)
  assert.match(fixtures,/claims\/index\.ts/)
  assert.equal(/better-sqlite|node:sqlite|@photostructure\//.test(fixtures),false,'no database of the tests\' own')
  assert.match(fixtures,/spawn\(process\.execPath/,'children are real processes')
  const child=readFileSync(join(host,'../../tests/v220/nodes/H04/race-child.mjs'),'utf8')
  assert.match(child,/openKnown\(/,'each process opens the store by its known identity')
})
