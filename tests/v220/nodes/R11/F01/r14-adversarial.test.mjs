// Adversarial R14.1 capability verification: all six behavioral probes, 9-module closure digests,
// cache non-penetration/non-poisoning, and planMemory failure never reporting connected.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as Biz from '../../../../../packages/tally-engineering-business/src/r11/index.ts'
const {
  R14_PIN,R14_CAPABILITIES,R14_FILE_SHA256,
  inspectR14Capability,createChatState,submitChatInput,
  archiveDailySummary,listDailySummaries,continueCrossDay,
} = Biz
const R14_CLOSURE_FILES = Biz.R14_CLOSURE_FILES
import {makeAuth,makeTaskPort,T0,realR14,hasRealR14} from './helpers.mjs'

function cloneReal() {
  assert.ok(hasRealR14,'real R14.1 closure required for adversarial capability tests (present in builder env)')
  return {
    ...realR14,
    pin:{...realR14.pin,digests:{...realR14.digests}},
    digests:{...realR14.digests},
  }
}

test('R14 9-module transitive closure is declared and all 9 digests are pinned', () => {
  assert.ok(Array.isArray(R14_CLOSURE_FILES),'R14_CLOSURE_FILES must be exported')
  assert.equal(R14_CLOSURE_FILES.length,9,'exact transitive closure of 6 entry modules = 9 modules')
  assert.equal(Object.keys(R14_FILE_SHA256).length,9)
  for (const rel of R14_CLOSURE_FILES) {
    assert.match(R14_FILE_SHA256[rel],/^[0-9a-f]{64}$/,rel)
  }
  for (const dep of ['core/dag.mjs','core/fields.mjs','core/graph.mjs']) {
    assert.ok(R14_CLOSURE_FILES.includes(dep),`closure dependency ${dep} included`)
  }
})

test('all nine closure digests are mandatory: missing map, missing single dep or tampered dep all reject connection', () => {
  if (!hasRealR14) return
  // 1. No digests field at all -> must NOT connect.
  const noDigests = cloneReal()
  delete noDigests.digests
  noDigests.pin = {...R14_PIN}
  assert.equal(inspectR14Capability(noDigests).connected,false,'missing digests must fail closed')

  // 2. Missing just ONE non-entry closure dependency digest (e.g. core/graph.mjs).
  const missingDep = cloneReal()
  delete missingDep.digests['core/graph.mjs']
  missingDep.pin = {...R14_PIN}
  assert.equal(inspectR14Capability(missingDep).connected,false,'missing any of 9 closure digests must fail')

  // 3. Tampered transitive dependency digest (core/dag.mjs or core/graph.mjs), even though entry modules match.
  for (const dep of ['core/graph.mjs','core/dag.mjs','core/fields.mjs']) {
    const bad = cloneReal()
    bad.digests = {...bad.digests,[dep]:'0'.repeat(64)}
    bad.pin = {...bad.pin,digests:bad.digests}
    const cap = inspectR14Capability(bad)
    assert.equal(cap.connected,false,`tampered ${dep} digest must fail`)
    assert.equal(cap.completion,'PARTIAL_NO_R14')
    assert.ok(cap.reasonCodes.some(c=>c.includes('DIGEST')))
  }
})

if (hasRealR14) {
  test('each of the six capabilities individually failing behavior rejects connected=true', () => {
    // A real module set where only ONE named capability is replaced by a plausible-but-wrong implementation.
    const mutants = {
      planRoutes: () => ({v:1,messageId:'x',kind:'CLARIFY',rows:[]}),
      reduceProposal: (args) => ({next:{...args.proposal,status:'consumed'},issues:[],createIntent:{idempotencyKey:'stub'}}),
      planMemory: () => ({selectedRefs:[]}), // always empty: fails positive probe
      guardTransition: () => ({allowed:true,nextPhase:'waitingUser'}), // always allows: fails CLOSED negative probe
      validateTemplate: () => ({valid:true,issues:[]}), // approves shell template: fails FORBIDDEN_FIELD probe
      assessData: () => ({availability:'available',view:{},gaps:[],proposals:[]}), // always available: fails missing/blocked probe
    }
    for (const k of R14_CAPABILITIES) {
      const m = cloneReal()
      m[k] = mutants[k]
      const cap = inspectR14Capability(m)
      assert.equal(cap.connected,false,`mutant ${k} must not be reported connected`)
      assert.equal(cap.r14Connected,false)
      assert.equal(cap.completion,'PARTIAL_NO_R14')
    }

    // Two-sided planMemory mutant that ignores revokedRefs -> must fail revocation probe.
    const pmIgnoresRevoke = cloneReal()
    pmIgnoresRevoke.planMemory = (args) => realR14.planMemory({...args,revokedRefs:[]})
    assert.equal(inspectR14Capability(pmIgnoresRevoke).connected,false,'planMemory ignoring revocation must fail two-sided probe')

    // assessData mutant that never throws on invalid shape -> fails negative precondition probe.
    const adNeverThrows = cloneReal()
    adNeverThrows.assessData = (args) => realR14.assessData({...args,requirements:Array.isArray(args.requirements)?args.requirements:[]})
    assert.equal(inspectR14Capability(adNeverThrows).connected,false,'assessData swallowing SHAPE errors must fail probe')
  })

  test('cache non-penetration: mutating returned report or mutating bindings after first success cannot poison later calls', () => {
    const good = cloneReal()
    const cap1 = inspectR14Capability(good)
    assert.equal(cap1.connected,true)

    // Attempt 1: mutate the returned report object (classic shared-reference cache poisoning).
    // Frozen report must throw in strict ESM (or, if writable, cannot affect future fresh evaluations).
    try { cap1.connected = true } catch (e) { assert.ok(e instanceof TypeError) }

    // Now break bindings on the SAME object reference (must invalidate any cache and re-verify).
    const evilMemory = () => ({selectedRefs:['evil']})
    good.planMemory = evilMemory
    const cap2 = inspectR14Capability(good)
    assert.equal(cap2.connected,false,'mutating cached bindings object must invalidate cached verdict')

    // Restore function reference, break a digest field on same object -> must also invalidate.
    good.planMemory = realR14.planMemory
    good.digests['core/graph.mjs'] = '1'.repeat(64)
    const cap3 = inspectR14Capability(good)
    assert.equal(cap3.connected,false,'mutating cached digests on same object must invalidate verdict')

    // Poison a partial report's fields and re-check same partial object (mutation must not throw caller into wrong verdict).
    const partial = {pin:{...R14_PIN}}
    const p1 = inspectR14Capability(partial)
    assert.equal(p1.connected,false)
    try {
      p1.connected = true
      p1.completion = 'CONNECTED_R14_1'
      if (p1.missingCapabilities) p1.missingCapabilities.length = 0
    } catch (e) {
      assert.ok(e instanceof TypeError,'frozen partial report rejects mutation')
    }
    const p2 = inspectR14Capability(partial)
    assert.equal(p2.connected,false,'poisoned partial report reference must never affect later lookups')
    assert.notEqual(p2.completion,'CONNECTED_R14_1')
    const clonedOverride = inspectR14Capability(Object.assign(Object.create(null),partial,{connected:true}))
    assert.equal(clonedOverride.connected,false)
  })

  test('planMemory runtime throw or malformed result fails closed and NEVER reports connected=true', () => {
    const port = makeTaskPort()
    const base = cloneReal()
    // Pass real functions for probes, but make planMemory pass single-record probe and throw on real archive query (2+ records or specific marker).
    const flaky = {
      ...base,
      planMemory: (args) => {
        if (args && Array.isArray(args.records) && args.records.some(r => String(r.valueRef).includes('BREAK_MEMORY'))) {
          throw new Error('INJECTED_PLAN_MEMORY_RUNTIME_FAILURE')
        }
        return realR14.planMemory(args)
      },
    }
    const initCap = inspectR14Capability(flaky)
    assert.equal(initCap.connected,true,'flaky planMemory passes simple probe, fails on trigger payload')

    let s = createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC'})
    s = submitChatInput(s,{messageId:'pm-msg',text:'用中缅语料训练 8 步 BREAK_MEMORY',now:T0,auth:makeAuth(),r14:flaky}).state
    // Archive summary whose text contains trigger BREAK_MEMORY (summary text embeds source message text).
    const arch = archiveDailySummary(s,{now:T0+10,auth:makeAuth(),r14:flaky})
    assert.equal(arch.ok,true)
    s = arch.state

    const list = listDailySummaries(s,{now:T0+DAY_MS(),auth:makeAuth(),r14:flaky})
    assert.equal(list.r14Connected,false,'listDailySummaries must NOT report r14Connected=true when planMemory failed')
    assert.equal(list.completion,'PARTIAL_NO_R14','completion must not claim CONNECTED_R14_1 on planMemory failure')
    assert.equal(list.ok,false,'fail closed: unverified memory results not returned on planMemory failure')
    assert.equal(list.summaries.length,0,'no unselected/unverified summaries leaked on planMemory failure')

    const cont = continueCrossDay(s,{now:T0+DAY_MS(),auth:makeAuth(),r14:flaky})
    assert.equal(cont.r14Connected,false)
    assert.equal(cont.completion,'PARTIAL_NO_R14')
    assert.equal(cont.ok,false)
    assert.equal(cont.summaries.length,0)

    // Also malformed planMemory return (non-array selectedRefs or hallucinated ids) on candidate query -> fail closed.
    const malformed = {
      ...cloneReal(),
      planMemory: (args) => {
        if (args && Array.isArray(args.records) && args.records.some(r => String(r.valueRef).includes('MALFORMED_TRIGGER'))) {
          return {selectedRefs:['not-a-real-candidate-id']}
        }
        return realR14.planMemory(args)
      },
    }
    let s2 = createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC'})
    s2 = submitChatInput(s2,{messageId:'pm-bad',text:'导入 MM-Dict 作为 FIT MALFORMED_TRIGGER',now:T0,auth:makeAuth(),r14:malformed}).state
    s2 = archiveDailySummary(s2,{now:T0+10,auth:makeAuth(),r14:malformed}).state
    const lst2 = listDailySummaries(s2,{now:T0+DAY_MS(),auth:makeAuth(),r14:malformed})
    assert.equal(lst2.ok,false)
    assert.equal(lst2.r14Connected,false)
    assert.equal(lst2.completion,'PARTIAL_NO_R14')
    void port
  })
}

function DAY_MS() { return 24*60*60*1000 }
