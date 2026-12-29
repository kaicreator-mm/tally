// The storage module as it is written: the SDK through its public root only, the rest of the host
// through the ports H01 defined, and no new dependency for it.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {CONSUMER} from '../../../../scripts/v220/sdk-check.mjs'
import {scanSource} from '../../../../scripts/v220/runtime-gate.mjs'
import {host,load} from './fixtures.mjs'

const SDK=CONSUMER.sdk
const dir=join(host,'src/storage'),src=join(host,'src')
const walk=d=>readdirSync(d,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?walk(join(d,entry.name)):[join(d,entry.name)])
const sources=()=>walk(dir).filter(file=>file.endsWith('.ts'))
// The one directory H02 owns under the host source. Later host tasks add directories of their own,
// each judged by a package test of its own, so what is judged here is only what H02 owns.
const OWN=['storage']
// Whether a listing of the source directories holds exactly the directories H02 owns, whatever else
// stands beside them.
const holdsOwn=names=>{const mine=names.filter(name=>OWN.includes(name));return mine.length===OWN.length&&mine.every((name,at)=>name===OWN[at])}

test('the storage surface is exactly this snapshot (types are erased at runtime)',async()=>{
  const surface=await load()
  assert.deepEqual(Object.keys(surface).sort(),
    ['DuplicateVersion','EvidenceDamaged','ExchangeOperationStoreError','ExchangeStoreError','HOST_CORE','SourceUnavailable',
      'assertLeaseOwnerInTx','createExchangeInboxStore','createExchangeMappingStore','createExchangeOperationStore','createExchangeStore','createNew','createSdkStore','ensureLeaseTableInTx','migration','openKnown',
      'openKnownSdkStore','sameIdentity','sqlitePorts'])
})

test('storage composes the SDK from its public root only: no driver, no deep path',()=>{
  const files=sources()
  assert.ok(files.length>=7)
  const specs=new Set()
  for(const file of files) {
    const text=readFileSync(file,'utf8')
    assert.deepEqual(scanSource(text,'root'),[],file)
    // A declaration, not the word: `enum X {` or `namespace X {`.
    assert.equal(/\b(?:enum|namespace)\s+[A-Za-z_$][\w$]*\s*\{/.test(text),false,'erasable TypeScript only: '+file)
    assert.equal(/@photostructure\//.test(text),false,'the database driver is reached through the SDK, never directly: '+file)
    for(const [,spec] of text.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      specs.add(spec)
      if(spec.startsWith('.')) {
        assert.equal(spec.endsWith('.ts'),true,'a relative import names its file: '+spec)
        // Inside storage, or the ports of H01: nothing else of the host.
        assert.equal(/^\.\/[^/]+$/.test(spec)||spec==='../ports/index.ts'||
          (file===join(dir,'exchange.ts')&&spec==='../../../../packages/tally-contracts/src/continuity/index.ts'&&
           readFileSync(file,'utf8').includes("import type {ExchangeMappingDto, ExchangeScope, ExchangeDirection} from '"+spec+"'")),true,'unexpected import '+spec+' in '+file)
      } else if(spec!==SDK&&!spec.startsWith('node:'))assert.fail('unexpected bare import '+spec+' in '+file)
    }
  }
  assert.equal(specs.has(SDK),true,'the store is the SDK element, not a database of our own')
})

test('the migrations of the H01 tables are registered explicitly, by module',()=>{
  const text=readFileSync(join(dir,'schema.ts'),'utf8')
  assert.match(text,/migration\('store\/1'/)
  assert.match(text,/migration\('host-core\/1'/)
  // The unique index of (projectId, canonicalVersion) and the key of (actorId, commandId) are in the database.
  assert.match(text,/PRIMARY KEY\(project_id, canonical_version\)/)
  assert.match(text,/PRIMARY KEY\(actor_id, command_id\)/)
  assert.match(text,/PRIMARY KEY\(project_id, account_id\)/)
})

test('the host manifest gained no dependency for storage',()=>{
  const manifest=JSON.parse(readFileSync(join(host,'package.json'),'utf8'))
  assert.deepEqual(manifest.dependencies,{[SDK]:'file:dist/vendor/kaicreator-domain-harness-0.11.11.tgz'})
  assert.deepEqual(Object.keys(manifest.devDependencies).sort(),['@types/node','typescript'])
  // A directory other than storage belongs to another host task and is judged by that task's test.
  const dirs=readdirSync(src,{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>entry.name)
  assert.equal(holdsOwn(dirs),true,'storage is the directory H02 owns: '+dirs.sort().join(', '))
})

test('the boundary of storage is judged on ownership: a later host module beside it is not a failure',()=>{
  // The listing of a source tree that also carries a later host task (H03 adds models/ and model-policy/).
  assert.equal(holdsOwn(['model-policy','models','ports','projects','session','storage']),true)
  assert.equal(holdsOwn(['ports','projects','session']),false,'a tree without storage is not one H02 completed')
})
