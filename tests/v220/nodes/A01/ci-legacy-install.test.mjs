import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..')
const steps=readFileSync(join(root,'.woodpecker/ci.yaml'),'utf8').split('\n  - name: ')
const BUSINESS='packages/tally-engineering-business'
const MATERIALIZE='bash scripts/v220/ci-sdk-core.sh'
const INSTALL=`npm --prefix ${BUSINESS} ci`

// The public root re-exports v220, so legacy consumers need the actual SDK as well as ajv.
test('every business consumer verifies the pinned core before its locked install',()=>{
  const consumers=steps.filter(step=>step.includes(INSTALL))
  assert.equal(consumers.length,3)
  for(const step of consumers){
    assert.equal(step.split('\n').filter(line=>line.includes(MATERIALIZE)).length,1)
    assert.equal(step.split('\n').filter(line=>line.includes(INSTALL)).length,1)
    assert(step.indexOf(MATERIALIZE)<step.indexOf(INSTALL))
    assert.equal(step.includes('/tmp/tally-legacy-ajv'),false)
  }
})

test('legacy business runners install the locked SDK and ajv before testing',()=>{
  const runners=steps.filter(step=>/node --test .*packages\/tally-engineering-business\/test\//.test(step))
  assert.equal(runners.length,2)
  for(const step of runners){
    assert(step.includes(MATERIALIZE)&&step.includes(INSTALL))
    assert(step.indexOf(INSTALL)<step.search(/node --test .*packages\/tally-engineering-business\/test\//))
  }
  const lock=JSON.parse(readFileSync(join(root,BUSINESS,'package-lock.json'),'utf8'))
  assert.equal(lock.packages['node_modules/ajv'].version,'8.17.1')
  assert.equal(lock.packages['node_modules/@kaicreator/domain-harness'].resolved,
    'file:dist/vendor/kaicreator-domain-harness-0.11.11.tgz')
})
