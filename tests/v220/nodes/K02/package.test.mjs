import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {scanSource} from '../../../../scripts/v220/runtime-gate.mjs'
import {pkg} from './fixtures.mjs'

const dir=join(pkg,'src/knowledge/query')
const walk=(d)=>readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(d,e.name)):[join(d,e.name)])
const sources=()=>walk(dir).filter(f=>f.endsWith('.ts'))

test('the bounded retrieval surface is exactly this snapshot (types are erased at runtime)',async()=>{
  const surface=await import(pathToFileURL(join(dir,'index.ts')).href)
  assert.deepEqual(Object.keys(surface).sort(),['searchEvidence'])
})

test('the query module composes the SDK from its public root only and breaks none of the gate rules',()=>{
  const files=sources()
  assert.ok(files.length>=2)
  const specs=new Set()
  for(const file of files) {
    const text=readFileSync(file,'utf8')
    assert.deepEqual(scanSource(text,'root'),[],file)
    assert.equal(/\b(?:enum|namespace)\b/.test(text),false,'erasable TypeScript only: '+file)
    for(const [,spec] of text.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      specs.add(spec)
      if(spec.startsWith('@kaicreator/'))assert.equal(spec,'@kaicreator/domain-harness',file)
      else if(!spec.startsWith('node:')&&!spec.startsWith('.'))assert.fail('unexpected bare import '+spec+' in '+file)
    }
  }
  assert.equal(specs.has('@kaicreator/domain-harness'),true,'the SDK elements are composed, not reimplemented')
})

test('the business manifest still has no export for the query: K02 owns only its directory',()=>{
  const manifest=JSON.parse(readFileSync(join(pkg,'package.json'),'utf8'))
  assert.equal(manifest.exports['./v220'],'./v220.ts')
  assert.deepEqual(Object.keys(manifest.exports),['.','./v220','./knowledge/import'])
})
