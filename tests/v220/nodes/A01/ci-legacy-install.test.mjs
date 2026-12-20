import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..')
const lines=readFileSync(join(root,'.woodpecker/ci.yaml'),'utf8').split('\n')
const BUSINESS='packages/tally-engineering-business'

// The business manifest declares the private SDK as a file: tarball that a regular pipeline cannot have.
// An install that reads that manifest stops with a missing file before a single legacy test runs.
test('no CI step installs the business package by reading its manifest',()=>{
  const byManifest=lines.filter(line=>line.includes(`npm --prefix ${BUSINESS} install`))
  assert.deepEqual(byManifest,[])
  assert.equal(lines.some(line=>line.includes(`npm --prefix ${BUSINESS} ci`)),false)
})

test('every step that runs legacy business tests gets ajv on its own',()=>{
  const install=lines.filter(line=>line.includes(`mkdir -p ${BUSINESS}/node_modules`)
    &&line.includes('cp -r /tmp/tally-legacy-ajv/node_modules/. '+BUSINESS+'/node_modules/'))
  const runners=lines.filter(line=>/node --test .*packages\/tally-engineering-business\/test\//.test(line))
  assert.equal(install.length,3)
  assert.equal(runners.length,2)
  // Each runner belongs to a step that has the isolated install right before it.
  const steps=join(root,'.woodpecker/ci.yaml').split('\n  - name: ')
  for(const step of steps.filter(step=>/node --test .*packages\/tally-engineering-business\/test\//.test(step)))
    assert.equal(step.split('\n').filter(line=>line.includes('/tmp/tally-legacy-ajv install')).length,1)
})
