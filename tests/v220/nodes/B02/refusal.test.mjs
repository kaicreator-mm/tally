// What is refused on the way in.
import test from 'node:test'
import assert from 'node:assert/strict'
import {KEEP,LOCAL,load,ready,refused} from './fixtures.mjs'

const facts=(options)=>({held:{options}})

test('a request states no verdict and no authority fact, at any depth',async()=>{
  const {compareOptions}=await load()
  const criteria=await ready()
  refused(compareOptions(criteria,facts([{...KEEP,proof:'x'}])),'facts.held.options.proof')
  refused(compareOptions({...criteria,authorized:true},facts([KEEP])),'criteria.authorized')
})

test('a field nobody defined is refused where it sits',async()=>{
  const {compareOptions}=await load()
  const criteria=await ready()
  refused(compareOptions(criteria,facts([{...KEEP,release:true}])),'facts.held.options[0]')
  const costs={...KEEP.costs,extra:{estimate:'x',citations:[]}}
  refused(compareOptions(criteria,facts([{...KEEP,costs}])),'facts.held.options[0].costs')
  refused(compareOptions(criteria,{held:{options:[KEEP],extra:1}}),'facts.held')
  refused(compareOptions(criteria,{held:{options:[KEEP]},request:{extra:1}}),'facts.request')
  refused(compareOptions(criteria,{}),'facts.held')
  refused(compareOptions(criteria,{held:{options:[KEEP]},request:{}}),'facts.request.options')
})

test('what cannot be told apart later is refused',async()=>{
  const {compareOptions}=await load()
  const criteria=await ready()
  refused(compareOptions(criteria,facts([KEEP,{...KEEP}])),'facts.held.options')
  const twice={...KEEP,semantics:[...KEEP.semantics,KEEP.semantics[0]]}
  refused(compareOptions(criteria,facts([twice])),'facts.held.options[0].semantics')
  const blank={...KEEP,costs:{...KEEP.costs,maintenance:{estimate:'',citations:[]}}}
  refused(compareOptions(criteria,facts([blank])),'facts.held.options[0].costs.maintenance.estimate')
  refused(compareOptions(criteria,{held:{options:[KEEP]},request:{options:[LOCAL,{...LOCAL}]}}),'facts.request.options')
  refused(compareOptions(criteria,facts([{...KEEP,callers:[{repoId:'r',path:'apps/../up/a.ts'}]}])),'facts.held.options[0].callers[0].path')
  refused(compareOptions(criteria,facts([{...KEEP,semantics:[{dimension:'MOOD',compatible:'YES',citations:[]}]}])),
    'facts.held.options[0].semantics[0].dimension')
  refused(compareOptions(criteria,facts([{...KEEP,kind:'wish'}])),'facts.held.options[0].kind')
})
