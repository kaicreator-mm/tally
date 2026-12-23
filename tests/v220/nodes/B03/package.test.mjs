// The quality module as it is written: the contracts by their public roots, nothing of the Host, the
// SDK or another module, and no change to the manifest for it.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {scanSource} from '../../../../scripts/v220/runtime-gate.mjs'
import {pkg} from './fixtures.mjs'

const dir=join(pkg,'src/quality')
const walk=d=>readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(d,e.name)):[join(d,e.name)])
const sources=()=>walk(dir).filter(file=>file.endsWith('.ts'))

test('the quality surface is exactly this snapshot (types are erased at runtime)',async()=>{
  const surface=await import(pathToFileURL(join(dir,'index.ts')).href)
  assert.deepEqual(Object.keys(surface).sort(),['classifyEvidence','planRecheck'])
})

test('the quality module judges by the contracts\' public roots, breaks no gate rule and is erasable TypeScript',()=>{
  const files=sources()
  assert.ok(files.length>=5)
  const specs=new Set()
  for(const file of files) {
    const text=readFileSync(file,'utf8')
    assert.deepEqual(scanSource(text,'root'),[],file)
    assert.equal(/\b(?:enum|namespace)\s+[A-Za-z_$][\w$]*\s*\{/.test(text),false,'erasable TypeScript only: '+file)
    for(const [,spec] of text.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      specs.add(spec)
      if(spec.startsWith('.'))assert.equal(spec.endsWith('.ts'),true,'a relative import names its file: '+spec)
      else if(spec.startsWith('../../../tally-contracts/src/'))
        assert.match(spec,/^..\/..\/..\/tally-contracts\/src\/(teams\/)?index\.ts$/,'a contract is imported by its public root: '+spec)
      else if(!spec.startsWith('node:'))assert.fail('unexpected bare import '+spec+' in '+file)
    }
  }
  assert.equal(specs.has('../../../tally-contracts/src/teams/index.ts'),true)
  assert.equal(specs.has('../../../tally-contracts/src/index.ts'),true)
  // The retrieval is K02's: nothing here composes an SDK element, reaches into the Host, or leans on
  // another module of the package. The only way out of this directory leads to the contracts.
  assert.equal([...specs].some(spec=>spec.startsWith('@kaicreator/')||spec.includes('tally-host')
    ||(spec.startsWith('../')&&!spec.startsWith('../../../tally-contracts/src/'))),false)
})

test('the business manifest still has no export for the quality module: B03 owns only its directory',()=>{
  const manifest=JSON.parse(readFileSync(join(pkg,'package.json'),'utf8'))
  assert.equal(manifest.exports['./v220'],'./v220.ts')
  assert.deepEqual(Object.keys(manifest.exports),['.','./v220','./knowledge/import'])
})
