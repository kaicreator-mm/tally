import test from 'node:test'
import assert from 'node:assert/strict'
import {
  R14_PIN,R14_CAPABILITIES,inspectR14Capability,
  createChatState,submitChatInput,confirmProposal,createManualProposal,
} from '../../../../../packages/tally-engineering-business/src/r11/index.ts'
import {makeAuth,makeTaskPort,T0,realR14,hasRealR14,REQUIRED_CAPABILITY_NAMES} from './helpers.mjs'

test('R14.1 pin is the exact Domain Elements implementation commit from L2/README', () => {
  assert.equal(R14_PIN.commit,'56fd42b0203c93d3543e8453c462e7eb2dfd6a79')
  assert.equal(R14_PIN.packageVersion,'0.1.0-alpha.12')
  assert.deepEqual([...R14_CAPABILITIES].sort(),[...REQUIRED_CAPABILITY_NAMES].sort())
})

test('no R14 bindings -> explicit PARTIAL_NO_R14 (never silently reported as full)', () => {
  const cap = inspectR14Capability(null)
  assert.equal(cap.connected,false)
  assert.equal(cap.r14Connected,false)
  assert.equal(cap.completion,'PARTIAL_NO_R14')
  assert.equal(cap.mode,'MANUAL_FALLBACK')
  assert.equal(cap.manualEntryAvailable,true)
  for (const name of R14_CAPABILITIES) assert.ok(cap.missingCapabilities.includes(name))

  const s = createChatState({projectId:'p1',versionId:'v1'})
  const res = submitChatInput(s,{messageId:'m-partial',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth(),r14:null})
  assert.equal(res.ok,true)
  assert.equal(res.partial,true)
  assert.equal(res.completion,'PARTIAL_NO_R14')
  assert.equal(res.r14Connected,false)
  assert.equal(res.cards[0].completion,'PARTIAL_NO_R14')
})

test('missing one required R14 export -> PARTIAL_NO_R14 with named missing capability', () => {
  const partial = {pin:{...R14_PIN},planRoutes:()=>({})}
  const cap = inspectR14Capability(partial)
  assert.equal(cap.connected,false)
  assert.equal(cap.completion,'PARTIAL_NO_R14')
  assert.ok(cap.missingCapabilities.includes('reduceProposal'))
  assert.ok(cap.missingCapabilities.includes('planMemory'))
  assert.ok(!cap.missingCapabilities.includes('planRoutes'))
})

test('wrong R14 commit pin is rejected even if all function names exist', () => {
  const fake = Object.fromEntries(R14_CAPABILITIES.map(k=>[k,()=>({})]))
  fake.pin = {...R14_PIN,commit:'1111111111111111111111111111111111111111'}
  const cap = inspectR14Capability(fake)
  assert.equal(cap.connected,false)
  assert.equal(cap.completion,'PARTIAL_NO_R14')
  assert.ok(cap.reasonCodes.some(code=>code.includes('PIN')||code.includes('COMMIT')))
})

test('mismatched module digest is rejected (tampered or unverified R14 source)', () => {
  const stubs = Object.fromEntries(R14_CAPABILITIES.map(k=>[k,()=>({})]))
  const tampered = {
    ...stubs,
    pin:{...R14_PIN},
    digests:{'core/router.mjs':'f'.repeat(64)},
  }
  const cap = inspectR14Capability(tampered)
  assert.equal(cap.connected,false)
  assert.equal(cap.completion,'PARTIAL_NO_R14')
  assert.ok(cap.reasonCodes.some(code=>code.includes('DIGEST')))
})

test('lookalike stub functions that fail behavioral probes are not treated as R14', () => {
  const stubs = {
    pin:{...R14_PIN},
    planRoutes:()=>({wrong:true}),
    reduceProposal:()=>({next:{},issues:[]}),
    planMemory:()=>({selectedRefs:[]}),
    guardTransition:()=>({allowed:false}),
    validateTemplate:()=>({ok:true}),
    assessData:()=>({ok:true}),
  }
  const cap = inspectR14Capability(stubs)
  assert.equal(cap.connected,false)
  assert.equal(cap.completion,'PARTIAL_NO_R14')
  assert.ok(cap.reasonCodes.length>0)
})

test('manual entry remains available and deterministic while R14 capability is partial', () => {
  const s = createChatState({projectId:'p1',versionId:'v1'})
  const a = createManualProposal(s,{templateId:'intake',fields:{source:'MM-Dict',purpose:'FIT'},now:T0,auth:makeAuth(),r14:null})
  const b = createManualProposal(a.state,{templateId:'intake',fields:{source:'MM-Dict',purpose:'FIT'},now:T0+999,auth:makeAuth(),r14:null})
  assert.equal(a.card.proposalId,b.card.proposalId)
  assert.equal(b.state.proposals.length,1)
  assert.equal(a.manualEntryAvailable,true)
})

if (hasRealR14) {
  test('real Domain Elements R14.1 @56fd42b0 passes all capability and behavioral probes', async () => {
    const cap = inspectR14Capability(realR14)
    assert.deepEqual(cap.missingCapabilities,[])
    assert.equal(cap.connected,true,cap.reasonCodes.join(','))
    assert.equal(cap.r14Connected,true)
    assert.equal(cap.completion,'CONNECTED_R14_1')
    assert.equal(cap.mode,'R14_1')
    assert.equal(cap.pin.commit,R14_PIN.commit)
    for (const name of R14_CAPABILITIES) assert.equal(cap.capabilities[name],true,name)
    assert.ok(cap.componentVersion.includes('0.1.0-alpha.12'))

    // And chat really drives R14 reduceProposal / planRoutes: confirmed cards carry R14 createIntent.
    const s = createChatState({projectId:'p1',versionId:'v1'})
    const ing = submitChatInput(s,{
      messageId:'msg-real-r14',text:'用中缅语料训练 8 步',now:T0,auth:makeAuth(),r14:realR14,
    })
    assert.equal(ing.ok,true)
    assert.equal(ing.r14Connected,true)
    const cf = await confirmProposal(ing.state,{
      proposalId:ing.proposalIds[0],now:T0+10,auth:makeAuth(),r14:realR14,taskPort:makeTaskPort(),
    })
    assert.equal(cf.ok,true,cf.code)
    assert.equal(cf.r14Connected,true)
    assert.ok(cf.card.r14CreateIntent,'R14 reduceProposal emitted createIntent on confirmed preview')
    assert.equal(cf.card.r14CreateIntent.proposalId,cf.card.proposalId)

    // Also exercise the remaining two L2-named capabilities via real exports (never auto-publish or collect).
    const vt = realR14.validateTemplate({template:{definitionId:'r11.train',version:'1'},catalog:[],bindings:[]})
    assert.equal(vt.valid,false)
    assert.ok(Array.isArray(vt.issues) && vt.issues.length>0)
    const ad = realR14.assessData({requirements:[{id:'req1',contractRef:{id:'c1'}}],contracts:[],facts:[],now:100})
    assert.equal(ad.availability,'blocked')
    assert.equal(ad.gaps[0].next,'manual')
  })
}
