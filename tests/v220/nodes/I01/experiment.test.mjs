import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,appendFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {experiment,fixture,summarize} from '../../../../scripts/v220/experiment/run.mjs'
import {fixtureRunner,score,sandbox} from '../../../../scripts/v220/experiment/agent.mjs'
import {provider} from '../../../../scripts/v220/experiment/provider.mjs'
import {audit} from '../../../../scripts/v220/experiment/verify.mjs'
import {cases} from '../../../../scripts/v220/experiment/cases.mjs'
const temp=t=>{
 const d=mkdtempSync(join(tmpdir(),'r4-'))
 t.after(()=>rmSync(d,{recursive:true,force:true,maxRetries:10,retryDelay:100}))
 return join(d,'run')
}
test('paired workflow preserves first failures and produces independently replayable Git evidence',{timeout:120000},async t=>{
 const root=temp(t),inputs=[]
 const report=await experiment({root,config:{mode:'fixture',seed:1},run:fixtureRunner,generate:p=>{
  inputs.push(JSON.parse(p))
  return fixture(p)
 }})
 assert.equal(inputs.length,24)
 assert.ok(inputs[0].engineering)
 assert.equal(inputs[1].repair.previousCandidate.length,64)
 assert.ok(inputs[1].repair.failed.length)
 assert.equal(inputs[2].engineering,undefined)
 assert.equal(JSON.stringify(inputs).includes('__proto__'),false)
 for(const arm of ['tally','direct']){
  assert.equal(report[arm].first,0);assert.equal(report[arm].final,1)
 }
 assert.equal(audit(root,true).verifiedCommits,24)
 appendFileSync(join(root,'stock-direct','candidate','patch'),'changed')
 assert.throws(()=>audit(root))
})
test('missing pairs, duplicate arms, different baseline or model do not count',()=>{
 const a={arm:'direct',id:'x',model:'same',initial:{tree:'one'}}
 for(const b of [a,{...a,arm:'tally',model:'different'},{...a,arm:'tally',initial:{tree:'two'}}]){
  assert.throws(()=>summarize([a,b],['x']))
 }
 assert.throws(()=>summarize([a],['x']))
})
test('provider outage preserves partial evidence and never scores a false win',async t=>{
 const root=temp(t)
 let n=0
 await assert.rejects(experiment({root,config:{mode:'fixture',seed:0},run:fixtureRunner,generate:p=>{
  if(++n===3)throw Error('sensitive')
  return fixture(p)
 }}),/INCOMPLETE/)
 assert.equal(n,3)
 assert.ok(existsSync(join(root,'incomplete.json')))
 assert.equal(existsSync(join(root,'report.json')),false)
 assert.doesNotMatch(readFileSync(join(root,'events.jsonl'),'utf8'),/sensitive/)
})
test('provider pins endpoint, usage and request budget, no retries',async()=>{
 const config={endpoint:'https://example.invalid/v1/chat/completions',key:'fake',model:'demo',limit:2048}
 assert.throws(()=>provider({...config,endpoint:'http://example.invalid'}))
 let calls=0
 const complete=provider(config,async(_,options)=>{
  assert.equal(options.redirect,'error')
  assert.equal(JSON.parse(options.body).max_tokens,2048)
  calls++
  return {ok:true,json:async()=>({choices:[{message:{content:'{}'}}],model:'demo',usage:{prompt_tokens:30,completion_tokens:2}})}
 })
 assert.equal((await complete('test')).input,30)
 assert.equal(calls,1)
 await assert.rejects(provider(config,async()=>({ok:true,json:async()=>({})}))('test'),/PROVIDER_CONTRACT/)
})
test('untrusted code cannot enter fixture executor and malformed output never passes',()=>{
 assert.throws(()=>fixtureRunner('export default x=>x',[]),/FIXTURE_ONLY/)
 assert.throws(()=>sandbox('node:latest'),/PIN_LOCAL_IMAGE_ID/)
 assert.equal(score(()=>'{','',cases[0]).passed,false)
})
