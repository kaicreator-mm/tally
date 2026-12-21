import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import * as t from '../../../../packages/tally-contracts/src/teams/index.ts'
import {D,artifacts,attempts,contexts,graph,negatives,positives,targets,windows} from './fixtures.mjs'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..')

test('the fixed samples round trip through JSON unchanged',()=>{
  const names=new Set()
  for(const sample of positives) {
    names.add(sample.parse)
    const wire=JSON.parse(JSON.stringify(sample.value)),result=t[sample.parse](wire)
    assert.equal(result.ok,true,sample.name+': '+JSON.stringify(result.error))
    assert.deepEqual(result.value,sample.value,sample.name)
    assert.deepEqual(JSON.parse(JSON.stringify(result.value)),JSON.parse(JSON.stringify(sample.value)),sample.name+' serializes back')
  }
  for(const name of ['parseTarget','parsePatch','parseNodeSpec','parseGraph','parseExecution','parseRef','parseContextRef','parseArtifactRef',
    'parseAttempt','parseCodePatch','parseFormPatch','parseMessage','parseComplete','parseSummary','parseRunRequest'])assert.ok(names.has(name),name)
})
test('every refusal lands on the documented field path',()=>{
  assert.ok(negatives.length>=50)
  for(const sample of negatives) {
    const result=t[sample.parse](JSON.parse(JSON.stringify(sample.value)))
    assert.equal(result.ok,false,sample.name+' must be refused')
    assert.equal(result.error.path,sample.path,sample.name)
    assert.deepEqual([result.error.code,result.error.retryable],['INVALID_INPUT',false],sample.name)
  }
})
test('an unknown field is refused on every closed sample (a form patch is an open map of fields)',()=>{
  for(const sample of positives.filter(s=>s.parse!=='parseFormPatch')) {
    const value=structuredClone(sample.value)
    value.unexpectedField=1
    assert.equal(t[sample.parse](value).ok,false,sample.name)
  }
})
test('the same version and task number in two repositories stay different targets',()=>{
  const keys=new Set(),distinct=new Set()
  for(const target of targets) {
    keys.add(t.targetKey(target))
    distinct.add(t.canonicalJson(target))
  }
  assert.deepEqual([keys.size,distinct.size],[4,4])
  assert.notEqual(t.targetKey(targets[0]),t.targetKey(targets[1]))
  assert.notEqual(t.targetKey(targets[0]),t.targetKey(targets[2]))
  assert.equal(new Set(targets.map(target=>t.targetKey(t.parseTarget(JSON.parse(JSON.stringify(target))).value))).size,4)
})
test('two attempts of one request and several resources of one task stay separate',()=>{
  const [first,second]=attempts.map(a=>t.parseAttempt(JSON.parse(JSON.stringify(a))).value)
  assert.deepEqual([first.attemptNo,second.attemptNo,first.requestId===second.requestId,first.attemptId===second.attemptId,
    first.exitCode,second.exitCode,first.endedAt,second.endedAt],[1,2,true,false,null,0,undefined,'2026-12-20T11:32:00Z'])
  assert.deepEqual(second.outputs.map(o=>o.kind),['log','commit','artifact','diagnostic'])
  assert.equal(new Set(contexts.map(c=>c.ref.kind)).size,4)
  assert.equal(new Set(artifacts.map(a=>t.canonicalJson(a))).size,4)
})
test('completion windows start at the previous boundary, never overlap it and never overshoot',()=>{
  for(const w of windows)assert.equal(t.checkWindow(w.fromExclusive,w.toInclusive,w.previous,w.last).ok,w.ok,JSON.stringify(w))
  const overlap=t.checkWindow(2,5,3,6)
  assert.deepEqual([overlap.ok,overlap.error.path],[false,'sequence'])
})
test('canonical JSON sorts keys, sorts only named sets and digests stably in Node and the Web crypto',async()=>{
  assert.equal(t.canonicalJson({b:1,a:[2,1]}),'{"a":[2,1],"b":1}')
  assert.equal(t.canonicalJson({a:[2,1]},['.a']),'{"a":[1,2]}')
  assert.equal(t.canonicalJson(graph,['.nodes']),t.canonicalJson({...graph,nodes:[...graph.nodes].reverse()},['.nodes']))
  assert.notEqual(t.canonicalJson(graph),t.canonicalJson({...graph,nodes:[...graph.nodes].reverse()}))
  assert.notEqual(t.canonicalJson(graph),t.canonicalJson({...graph,upstreamDigests:[D.b,D.c]}))
  assert.equal(await t.sha256Hex('abc'),createHash('sha256').update('abc').digest('hex'))
})
test('the teams subpath resolves by name and exposes exactly this surface',()=>{
  const self=spawnSync(process.execPath,['--input-type=module','-e',
    "import * as teams from '@kaicreator/tally-contracts/teams';process.stdout.write(JSON.stringify(Object.keys(teams).sort()))"],
    {cwd:join(root,'packages/tally-contracts'),encoding:'utf8'})
  assert.equal(self.stderr,'')
  assert.deepEqual(JSON.parse(self.stdout),[
    'ARTIFACT_KINDS','PHASES','REF_KINDS','REQUEST_KINDS','artifactRefOf','canonicalJson','checkWindow','contextRefOf','executionOf','parseAttempt',
    'parseArtifactRef','parseCodePatch','parseComplete','parseContextRef','parseExecution','parseFormPatch','parseGraph','parseMessage','parseNodeSpec',
    'parsePatch','parseRef','parseRunRequest','parseSummary','parseTarget','parseTaskKey','patchOf','refOf','sha256Hex','targetKey','targetOf'].sort())
  assert.equal(D.a.length,64)
})

test('review: canonical JSON preserves every own JSON key',()=>{
  const value=JSON.parse('{"item":{"__proto__":{"x":1},"ordinary":1}}')
  assert.deepEqual(JSON.parse(t.canonicalJson(value)),value)
})
test('review: a form cannot carry literal credential fields',()=>{
  for(const field of ['password','apiKey','access_token','config.secret','Authorization'])
    assert.equal(t.parseFormPatch({[field]:'fixture-value'}).ok,false,field)
  assert.equal(t.parseFormPatch({credentialRef:'saved-profile'}).ok,true)
})
