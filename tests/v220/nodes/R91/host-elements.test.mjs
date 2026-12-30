import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {findOutputs,preferencePatch} from '../../../../apps/tally-host/src/elements/r108/port.mjs'

test('R10.8 portable Host snapshot reproduces post-import hashes',()=>{
 const root=new URL('../../../../apps/tally-host/src/elements/r108/',import.meta.url)
 const pin=JSON.parse(readFileSync(new URL('pin.json',root),'utf8'))
 assert.equal(Object.keys(pin.hashes).length,9)
 for(const [file,digest] of Object.entries(pin.hashes)){
  assert.equal(createHash('sha256').update(readFileSync(new URL(file,root),'utf8').replaceAll('\r\n','\n')).digest('hex'),digest,file)
 }
})
test('literal search, short CJK, Unicode, deterministic limits and no index reuse',()=>{
 const rows=Array.from({length:100},(_,i)=>({project:'p',version:'v',kind:'report',label:'报告 "and" Café',sha:'a'.repeat(64),id:String(i),body:'hidden'}))
 const query=q=>findOutputs('a',rows,q)
 assert.equal(query('报告').items.length,50)
 assert.equal(query('报告').more,true)
 assert.equal(query('Cafe\u0301').items[49].id,'49')
 assert.equal(query('"AND"').items[0].id,'0')
 assert.deepEqual(query('hidden').items,[])
 assert.deepEqual(findOutputs('b',[],'报告').items,[])
 assert.throws(()=>query('x\ny'))
})
test('preference patch does not persist defaults or expose secrets',()=>{
 const patch={language:'en',background:'dark'}
 assert.deepEqual(preferencePatch('a',{...patch,token:'ignore'}),patch)
 for(const agentConcurrency of [null,0,7,1.5,'3'])assert.throws(()=>preferencePatch('a',{...patch,agentConcurrency}))
})
