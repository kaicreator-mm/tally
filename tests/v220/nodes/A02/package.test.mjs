import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync,readdirSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..')
const dir=join(root,'packages/tally-contracts')
const pkg=JSON.parse(readFileSync(join(dir,'package.json'),'utf8'))
const walk=d=>readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(d,e.name)):[join(d,e.name)])

test('the root contract surface is exactly this snapshot (types are erased at runtime)',async()=>{
  const surface=await import(pathToFileURL(join(dir,'src/index.ts')).href)
  assert.deepEqual(Object.keys(surface).sort(),[
    'ACTIONS','INPUT_LIMITS','PHASES','RECEIPT_STATES','parseCommand','parseEvidenceKey','parsePhase','parseProfile',
    'parseRead','parseReceipt','parseScope','parseTaskKey','permits','receiptOutcome'].sort())
})
test('every built-in action has a scope that is never a set',async()=>{
  const surface=await import(pathToFileURL(join(dir,'src/index.ts')).href)
  for(const [action,rule] of Object.entries(surface.ACTIONS)) {
    assert(!rule.scopes.includes('VISIBLE_SET'),action)
    assert(['any','forbidden','required'].includes(rule.version),action)
  }
})
test('the package resolves by its own name and reserves the teams subpath',()=>{
  assert.deepEqual(Object.keys(pkg.exports),['.','./teams'])
  const self=spawnSync(process.execPath,['--input-type=module','-e',
    "import * as c from '@kaicreator/tally-contracts';process.stdout.write(String(Object.keys(c).length))"],{cwd:dir,encoding:'utf8'})
  assert.deepEqual([self.status,self.stderr.trim()],[0,''])
  assert(Number(self.stdout)>=14)
})
test('the Web app can consume it: no dependencies, no Node builtins, erasable TypeScript only',()=>{
  const lock=JSON.parse(readFileSync(join(dir,'package-lock.json'),'utf8'))
  assert.equal(lock.lockfileVersion,3)
  assert.deepEqual(Object.keys(lock.packages).filter(k=>k&&!k.startsWith('node_modules/typescript')),[])
  assert.deepEqual([pkg.dependencies,pkg.peerDependencies,pkg.optionalDependencies],[undefined,undefined,undefined])
  const sources=walk(join(dir,'src')).filter(f=>f.endsWith('.ts'))
  assert(sources.length>=2)
  for(const file of sources) {
    const text=readFileSync(file,'utf8')
    assert(!/from\s+['"]node:/.test(text),file)
    assert(!/\b(enum|namespace|decorate)\b/.test(text),file)
  }
})
test('the scripts CI requires exist and the compiler settings come from the base config',()=>{
  assert.deepEqual([typeof pkg.scripts.test,typeof pkg.scripts.typecheck],['string','string'])
  assert.equal(JSON.parse(readFileSync(join(dir,'tsconfig.json'),'utf8')).extends,'../../tsconfig.base.json')
})
