// What is refused on the way in.
import test from 'node:test'
import assert from 'node:assert/strict'
import {HEX,load,passing,refused,required,observations} from './fixtures.mjs'

test('a request states no verdict and no authority fact, at any depth',async()=>{
  const {classifyEvidence}=await load()
  refused(classifyEvidence(required(),observations([{...passing().held[0],proof:'x'}])),'observations.held.proof')
  refused(classifyEvidence({...required(),authorized:true},passing()),'required.authorized')
  const obligations=[{id:'export.snapshot',atoms:['rows'],source:{kind:'key',key:'K',text:'t',verifier:'me'}}]
  refused(classifyEvidence(required({obligations}),observations([])),'required.obligations.source.verifier')
})

test('a field nobody defined is refused where it sits',async()=>{
  const {classifyEvidence}=await load()
  refused(classifyEvidence({...required(),verdict:'PASS'},passing()),'required')
  refused(classifyEvidence(required({obligations:[{id:'a',atoms:['x'],expected:'y'}]}),passing()),'required.obligations[0]')
  refused(classifyEvidence(required(),observations(passing().held,{extra:1})),'observations')
  refused(classifyEvidence(required(),{held:passing().held}),'observations.complete')
  refused(classifyEvidence(required(),{complete:true}),'observations.held')
  refused(classifyEvidence(required(),observations([{...passing().held[0],binding:{subject:'b',run:'x'}}])),
    'observations.held[0].binding')
})

test('what cannot be told apart later is refused',async()=>{
  const {classifyEvidence}=await load()
  refused(classifyEvidence(required({obligations:[{id:'a',atoms:['x']},{id:'a',atoms:['y']}]}),passing()),'required.obligations')
  refused(classifyEvidence(required({obligations:[{id:'a',atoms:['x','x']}]}),passing()),'required.obligations[0].atoms')
  refused(classifyEvidence(required(),observations([...passing().held,{...passing().held[0]}])),'observations.held')
  refused(classifyEvidence(required(),observations([],{claimed:[...passing().held,{...passing().held[0]}]})),'observations.claimed')
  refused(classifyEvidence(required({candidate:{repoId:'r',commit:'abc',tree:HEX('b')}}),passing()),'required.candidate.commit')
  refused(classifyEvidence(required(),observations([{...passing().held[0],outcome:'DONE'}])),'observations.held[0].outcome')
  refused(classifyEvidence(required(),observations([{...passing().held[0],standing:'old'}])),'observations.held[0].standing')
  refused(classifyEvidence(required({contract:{id:'acceptance'}}),passing()),'required.contract')
  refused(classifyEvidence(required(),observations([],{complete:'yes'})),'observations.complete')
  // The name of a thing is a handle: nothing that could turn into a path, a URL or a query.
  refused(classifyEvidence(required({obligations:[{id:'../a',atoms:['x']}]}),passing()),'required.obligations[0].id')
})
