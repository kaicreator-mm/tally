import test from 'node:test'
import assert from 'node:assert/strict'
import {checked,saveConfig,validate,projectTarget,validateAgentConcurrency,concurrencyRange,normalizeCli,ciState,validRepository,projectLinks,validLlmUrl,validLlmModel,fieldsOf} from '../../../../apps/tally-web/src/features/v220/settings/index.ts'
const a={projectId:'a',kind:'Agent',alias:'builder',address:'localhost',port:5001,credential:'device',policy:'PIN',revision:2}
const receipt={...a,passed:true,checkId:'ref1',expires:90}
test('any edit invalidates the probe, even when a different project has the same name',()=>{
 for(const change of [{port:5002},{kind:'LLM'},{projectId:'b'},{alias:'b'},{revision:3},{credential:'host'},{address:'other'}])
  assert.equal(checked({...a,...change},receipt,2),false)
 assert.equal(checked(a,receipt,90),false);assert.equal(checked(a,receipt,1),true)
})
test('disabled configurations need no probe and cannot carry its identity',()=>{
 assert.equal(saveConfig({...a,policy:'OFF'},receipt,{},10).checkId,null)
 assert.throws(()=>saveConfig(a,null))
 for(const bad of [{port:0},{address:'token@host'},{alias:'x',secret:'x'},{policy:'unknown'}])
  assert.throws(()=>saveConfig({...a,...bad,policy:bad.policy??'OFF'},null))
})
const llm={projectId:'a',kind:'LLM',alias:'deepseek',url:'https://api.deepseek.com',model:'deepseek-flash',revision:0}
const llmReceipt={...llm,passed:true,checkId:'llm1',expires:90}
test('the LLM kind carries name, full URL, model id and derived availability, never a key value',()=>{
 assert.deepEqual(fieldsOf('LLM'),['projectId','kind','alias','url','model','revision'])
 assert.deepEqual(validate(llm),llm)
 assert.deepEqual(validate({...llm,hasKey:true,keySource:'user'}),llm)
 assert.throws(()=>validate({...llm,key:'sk-test-12345678'}))
 assert.throws(()=>validate({...llm,credential:'host'}))
 for(const bad of [{alias:''},{url:'http://api.deepseek.com'},{url:'https://evil.example'},
   {url:'https://user@api.deepseek.com'},{url:'https://api.deepseek.com/x?y=1'},{url:'https://api.deepseek.com/#z'},
   {url:'https://api.deepseek.com:8443'},{model:'deepseek-chat/..'},{model:''},{revision:-1},{projectId:''}])
  assert.throws(()=>validate({...llm,...bad}),JSON.stringify(bad))
 assert.equal(validLlmUrl('https://api.deepseek.com/v1'),true)
 assert.equal(validLlmModel('deepseek-v4-pro'),true)
})
test('an LLM save is bound to its fresh probe and the write-only key rides along once',()=>{
 const payload=saveConfig(llm,llmReceipt,{key:'sk-test-12345678'},10)
 assert.deepEqual(payload,{...llm,key:'sk-test-12345678',checkId:'llm1'})
 assert.deepEqual(saveConfig(llm,llmReceipt,{},10),{...llm,checkId:'llm1'})
 assert.deepEqual(saveConfig(llm,llmReceipt,{removeKey:true},10),{...llm,removeKey:true,checkId:'llm1'})
 assert.throws(()=>saveConfig(llm,null))
 assert.throws(()=>saveConfig(llm,llmReceipt,{},90))
 const checkedRow=checked(llm,llmReceipt,10)
 assert.equal(checkedRow,true)
 assert.equal(checked({...llm,model:'deepseek-v4-pro'},llmReceipt,10),false)
})
test('version names are unique per project, selection requires the exact binding',()=>{
 const p={projectId:'a',versions:[{name:'v1',versionId:'one'}]}
 assert.throws(()=>projectTarget(p,'b','v2'))
 assert.throws(()=>projectTarget(p,'a',' V1 '))
 assert.equal(projectTarget(p,'a',' v2 '),'v2')
})
test('agent concurrency is validated from 1 through 6 for numeric and form values',()=>{
 assert.deepEqual([...concurrencyRange],[1,2,3,4,5,6])
 assert.equal(validateAgentConcurrency(1),1)
 assert.equal(validateAgentConcurrency(6),6)
 assert.equal(validateAgentConcurrency('3'),3)
 for(const bad of [0,7,-1,2.5,'0','7','3.5','03','',null,undefined,Number.NaN,'six',true,{}])
  assert.throws(()=>validateAgentConcurrency(bad),/CONCURRENCY/,String(bad))
})
test('CLI inventory keeps only bounded id/version fields and never renders paths',()=>{
 const rows=normalizeCli([
  {id:'git',available:true,version:'2.52.0',path:'C:\\secret\\git.exe'},
  {id:'gh',available:false,error:'CLI_UNAVAILABLE',path:'/secret/gh'},
  {id:'codex',available:true,version:'bad version with spaces'},
  {id:'other',available:true,version:'1.0.0'}
 ])
 assert.deepEqual(rows,[
  {id:'git',available:true,version:'2.52.0'},
  {id:'gh',available:false,error:'CLI_UNAVAILABLE'},
  {id:'codex',available:false,error:'CLI_UNAVAILABLE'},
  {id:'zcode',available:false,error:'CLI_UNAVAILABLE'}
 ])
 assert.equal(JSON.stringify(rows).includes('secret'),false)
})
test('CI state, repository binding and project links are derived from real profile values',()=>{
 assert.deepEqual(ciState(undefined),{configured:false,host:null,pipeline:null,enabled:false})
 assert.deepEqual(ciState(a),{configured:true,host:'localhost:5001',pipeline:'builder',enabled:true})
 assert.deepEqual(ciState({...a,policy:'OFF'}),{configured:true,host:'localhost:5001',pipeline:'builder',enabled:false})
 assert.equal(validRepository('org/repo'),true)
 for(const bad of ['','org','org/','/repo','org/repo/extra','org repo/x','org/../repo'])
  assert.equal(validRepository(bad),false,bad)
 assert.deepEqual(projectLinks('p 1'),{projects:'#/projects?projectId=p%201',components:'#/components?projectId=p%201'})
 assert.deepEqual(projectLinks(''),{projects:'#/projects',components:'#/components'})
})
