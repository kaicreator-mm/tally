// The host package as it is declared and installed.
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync,readdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {CONSUMER} from '../../../../scripts/v220/sdk-check.mjs'
import {scanSource} from '../../../../scripts/v220/runtime-gate.mjs'
import {load,pkg} from './fixtures.mjs'

const SDK=CONSUMER.sdk
// The private tarball is restored next to the package from the verified archive and is never committed.
const SDK_RANGE='file:dist/vendor/kaicreator-domain-harness-0.11.11.tgz'
const root=resolve(pkg,'../..'),src=join(pkg,'src')
const walk=d=>readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(d,e.name)):[join(d,e.name)])
const sources=()=>walk(src).filter(file=>file.endsWith('.ts'))
// The modules of H01: the composition root and the three directories under it. Later host tasks add
// directories of their own, with a package test of their own.
const OWN=['ports','projects','session']
const own=()=>[join(src,'entry.ts'),...OWN.flatMap(name=>walk(join(src,name)))]
const git=(...args)=>spawnSync('git',args,{cwd:root,encoding:'utf8'})

test('the entry surface is exactly this snapshot (types are erased at runtime)',async()=>{
  const surface=await load()
  assert.deepEqual(Object.keys(surface).sort(),['createHost'])
})

test('the manifest declares the host for Node 24 with the SDK as its only runtime dependency',()=>{
  const manifest=JSON.parse(readFileSync(join(pkg,'package.json'),'utf8'))
  assert.deepEqual([manifest.name,manifest.version,manifest.type,manifest.private,manifest.engines],[ '@kaicreator/tally-host','0.0.0-v2-development','module',true,{node:'24.x'}])
  assert.deepEqual(manifest.dependencies,{[SDK]:SDK_RANGE})
  assert.deepEqual([manifest.devDependencies,manifest.peerDependencies,manifest.optionalDependencies,manifest.workspaces],
    [{'@types/node':'24.19.5',typescript:'5.7.2'},undefined,undefined,undefined])
  // The host task tests are the package's own regression; contracts stay a relative import.
  assert.equal(manifest.scripts.test,'node --test "../../tests/v220/nodes/H*/*.test.mjs"')
  assert.equal(manifest.scripts.typecheck,'tsc --noEmit -p tsconfig.json')
  assert.equal(JSON.parse(readFileSync(join(pkg,'tsconfig.json'),'utf8')).extends,'../../tsconfig.base.json')
})

test('the lock pins the exact SDK from the vendored tarball, and the tarball itself is never tracked',()=>{
  const lock=JSON.parse(readFileSync(join(pkg,'package-lock.json'),'utf8'))
  assert.equal(lock.lockfileVersion,3)
  assert.deepEqual(Object.keys(lock.packages).filter(key=>!key.startsWith('node_modules/')),[''])
  const direct=Object.keys(lock.packages).filter(key=>key.startsWith('node_modules/@kaicreator/')
    &&!key.slice('node_modules/'.length).includes('node_modules/'))
  assert.deepEqual(direct,['node_modules/'+SDK],'no other private package is locked')
  const entry=lock.packages['node_modules/'+SDK]
  assert.deepEqual([entry.version,entry.integrity,entry.resolved],[CONSUMER.version,CONSUMER.integrity,SDK_RANGE])
  const names=Object.keys(lock.packages).filter(key=>key).map(key=>key.replace(/^node_modules\//,'').split('/node_modules/').at(-1))
  assert.deepEqual([...new Set(names)].sort(),['@kaicreator/domain-harness','@photostructure/sqlite','@types/node','node-addon-api',
    'node-gyp-build','typescript','undici-types','xstate','yaml'].sort())
  assert.equal(git('check-ignore','-q',join(pkg,SDK_RANGE.slice('file:'.length))).status,0,'the private tarball must stay ignored')
  assert.equal(git('ls-files','--',join(pkg,'dist')).stdout,'','nothing under dist/ is tracked')
  assert.equal(git('ls-files','--',join(pkg,'node_modules')).stdout,'')
})

test('installed from that tarball, the SDK the later host modules compose is present by its public root',()=>{
  const installed=JSON.parse(readFileSync(join(pkg,'node_modules',SDK,'package.json'),'utf8'))
  assert.deepEqual([installed.name,installed.version],[SDK,CONSUMER.version])
  assert.deepEqual(Object.keys(installed.exports),['.'])
  // H01 itself imports no SDK element: sessions and projects are host logic over injected ports.
  // The store that composes it (H02) is a later module and not theirs.
  assert.ok(own().length>=8)
  for(const file of own())assert.equal(readFileSync(file,'utf8').includes('@kaicreator/domain-harness'),false,file)
})

test('the host source breaks no gate rule and imports the contracts only by their public roots',()=>{
  const files=sources()
  assert.ok(files.length>=8)
  for(const file of files) {
    const text=readFileSync(file,'utf8')
    assert.deepEqual(scanSource(text,'root'),[],file)
    // A declaration, not the word: `enum X {` or `namespace X {`.
    assert.equal(/\b(?:enum|namespace)\s+[A-Za-z_$][\w$]*\s*\{/.test(text),false,'erasable TypeScript only: '+file)
  }
  const specs=new Set()
  for(const file of own()) {
    const text=readFileSync(file,'utf8')
    for(const [,spec] of text.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      specs.add(spec)
      if(/packages\/tally-contracts\/src\/(teams\/)?index\.ts$/.test(spec))continue
      if(spec.startsWith('.'))assert.equal(spec.endsWith('.ts'),true,'a relative import names its file: '+spec)
      else if(!spec.startsWith('node:'))assert.fail('unexpected bare import '+spec+' in '+file)
    }
    // Nothing here talks to a network: a first start has nothing to wait for.
    assert.equal(/\bfetch\(|node:(?:http|https|net|dns|tls|dgram)\b/.test(text),false,file)
  }
  assert.equal(specs.has('node:crypto'),true)
  assert.equal(specs.has('../../../../packages/tally-contracts/src/index.ts'),true)
  assert.equal(specs.has('../../../../packages/tally-contracts/src/teams/index.ts'),true)
  // The composition root itself needs no contract: it wires ports and routes and judges nothing.
  assert.deepEqual([...readFileSync(join(src,'entry.ts'),'utf8').matchAll(/from\s+['"]([^'"]+)['"]/g)].map(([,spec])=>spec)
    .every(spec=>spec.startsWith('./')),true)
})

test('the ports are types, strict readers, name normalization and three error classes: nothing that stores or connects',async()=>{
  const ports=await import(pathToFileURL(join(src,'ports/index.ts')).href)
  assert.deepEqual(Object.keys(ports).sort(),
    ['API_PATH','DuplicateProject','DuplicateVersion','Invalid','Refusal','SourceUnavailable','asId','fieldOf','need','normalizeProjectName','opaqueId','projectNameKey','read','shape'])
  // Directories other than these belong to later host tasks and are listed by their own tests.
  const dirs=readdirSync(src,{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort()
  assert.deepEqual(dirs.filter(name=>OWN.includes(name)),OWN)
})
