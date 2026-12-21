// The two modules of H03 as they are written: the SDK only through the store H02 gave them and the
// transaction type of its public root, the contracts only by their public roots, the rest of the host
// only through what H01 and H02 published; the network reached in the gateway alone, with redirects
// off; no new dependency; and the host source as a whole still inside the runtime gate.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {CONSUMER} from '../../../../scripts/v220/sdk-check.mjs'
import {scanSource} from '../../../../scripts/v220/runtime-gate.mjs'
import {load,host} from './fixtures.mjs'

const SDK=CONSUMER.sdk,src=join(host,'src'),OWN=['model-policy','models']
const walk=d=>readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(d,e.name)):[join(d,e.name)])
const own=()=>OWN.flatMap(name=>walk(join(src,name))).filter(file=>file.endsWith('.ts'))
// What a module of this task may import from the rest of the host: the ports, the session service it
// asks who is asking, the command rules of H01, the store and the migration helper of H02, and for the
// policy what the profiles module publishes.
const HOST=new Set(['../ports/index.ts','../session/index.ts','../projects/commands.ts','../storage/index.ts','../storage/store.ts',
  '../storage/migrations.ts','../models/index.ts'])
const CONTRACTS=/packages\/tally-contracts\/src\/(teams\/)?index\.ts$/

test('the surfaces of the two modules are exactly these snapshots (types are erased at runtime)',async()=>{
  assert.deepEqual(Object.keys(await load('models/index.ts')).sort(),
    ['CHECK_TTL_MS','MODELS','bindingRow','cliModelRow','configDigest','createLoopbackGateway','createModels','hasProfile','profileRow',
      'profileRows','redactedDiff','rowOf','validChecks','writing'])
  assert.deepEqual(Object.keys(await load('model-policy/index.ts')).sort(),['MODEL_POLICY','createModelPolicy','decide','requiredProbes'])
})

test('the modules import the contracts by their public roots, the SDK by its public root as a type alone, and the host only through what H01 and H02 published',()=>{
  const files=own()
  assert.ok(files.length>=10)
  const specs=new Set()
  for(const file of files){
    const text=readFileSync(file,'utf8')
    assert.deepEqual(scanSource(text,'root'),[],file)
    // A declaration, not the word: `enum X {` or `namespace X {`.
    assert.equal(/\b(?:enum|namespace)\s+[A-Za-z_$][\w$]*\s*\{/.test(text),false,'erasable TypeScript only: '+file)
    for(const [,spec] of text.matchAll(/from\s+['"]([^'"]+)['"]/g)){
      specs.add(spec)
      if(CONTRACTS.test(spec))continue
      if(spec===SDK){
        assert.match(text,/import\s+type\s+\{[^}]*\}\s+from\s+'@kaicreator\/domain-harness'/,file+': the SDK is a type here, never an element')
        continue
      }
      if(spec.startsWith('.')){
        assert.equal(spec.endsWith('.ts'),true,'a relative import names its file: '+spec)
        assert.equal(/^\.[/][^/]+\.ts$/.test(spec)||HOST.has(spec),true,'unexpected import '+spec+' in '+file)
      }else if(!spec.startsWith('node:'))assert.fail('unexpected bare import '+spec+' in '+file)
    }
  }
  assert.equal(specs.has('../../../../packages/tally-contracts/src/index.ts'),true,'the profile rules are the contract\'s')
  assert.equal(specs.has(SDK),true,'the transaction is the SDK element, typed through its public root')
  assert.equal(specs.has('../storage/store.ts'),true,'the store is the one H02 opened')
})

test('the network is reached in the gateway alone: redirects off, no socket module, one address shape',()=>{
  const gateway=join(src,'models','gateway.ts')
  for(const file of own())if(file!==gateway)assert.equal(/\bfetch\(/.test(readFileSync(file,'utf8')),false,file+' must not open a connection')
  const text=readFileSync(gateway,'utf8')
  assert.match(text,/options\.fetch\?\?fetch/,'the gateway sends through fetch, or through what the host injects in its place')
  assert.match(text,/redirect:\s*'manual'/)
  assert.equal(/\bnode:(?:http|https|net|dns|tls|dgram)\b/.test(text),false)
  assert.equal(/\bchild_process\b|\bexec\b|\bspawn\(/.test(text),false,'a CLI is run by the runner the host injects, never here')
  // The address is assembled from the fixed host and path and the approved port, and from nothing else.
  assert.match(text,/http:\/\/\$\{binding\.host\}:\$\{binding\.port\}\$\{binding\.path\}/)
})

test('the host manifest and lock gained nothing for this task, and the two directories are where the write set names them',()=>{
  const manifest=JSON.parse(readFileSync(join(host,'package.json'),'utf8'))
  assert.deepEqual(manifest.dependencies,{[SDK]:'file:dist/vendor/kaicreator-domain-harness-0.11.11.tgz'})
  assert.deepEqual(Object.keys(manifest.devDependencies).sort(),['@types/node','typescript'])
  assert.equal(manifest.scripts.test,'node --test "../../tests/v220/nodes/H*/*.test.mjs"')
  const dirs=readdirSync(src,{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort()
  assert.deepEqual(dirs.filter(name=>OWN.includes(name)),OWN)
})

test('the host source as a whole, this task included, breaks no gate rule and keeps erasable syntax',()=>{
  const files=walk(src).filter(file=>file.endsWith('.ts'))
  for(const file of files){
    const text=readFileSync(file,'utf8')
    assert.deepEqual(scanSource(text,'root'),[],file)
    assert.equal(/\b(?:enum|namespace)\s+[A-Za-z_$][\w$]*\s*\{/.test(text),false,file)
  }
})

test('the tests of this task stand in for nothing that stores: every store is the SDK element H02 opens, with this task\'s migrations registered',()=>{
  const text=readFileSync(join(host,'../../tests/v220/nodes/H03/fixtures.mjs'),'utf8')
  assert.match(text,/storage\/index\.ts/)
  assert.match(text,/models\/index\.ts/)
  assert.match(text,/model-policy\/index\.ts/)
  assert.equal(/better-sqlite|node:sqlite|@photostructure\//.test(text),false,'no database of the tests\' own')
})
