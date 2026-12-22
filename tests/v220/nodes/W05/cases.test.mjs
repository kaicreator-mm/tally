import test from 'node:test'
import assert from 'node:assert/strict'
import {gate} from '../../../../apps/tally-web/src/features/v220/quality/index.ts'
const v={candidate:'c',tree:'t',artifact:'a',report:'r',target:'prod',baseline:'old'}
const current={...v,eligible:true,independent:true,staged:true,conflict:false,unknown:false,permit:{...v,expires:90},effects:[]}
test('quality does not authorize release, a stale permit or a conflict blocks it',()=>{
 assert.equal(gate(current,20),'READY')
 for(const m of [{eligible:false},{tree:'x'},{artifact:'other'},{permit:null},{unknown:true},{conflict:true},{independent:false},{staged:false},{candidate:null}])assert.notEqual(gate({...current,...m},20),'READY')
 assert.notEqual(gate(current,90),'READY')
})
