import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync,readFileSync,existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {factory} from '../../../../scripts/v220/data/factory.mjs'
import {specialize} from '../../../../apps/tally-host/src/elements/r8/port.mjs'
import {screened} from '../../../../packages/tally-data-business/src/index.ts'
import {resolve,registry,foundationRegistry,previousRegistry} from '../../../../apps/tally-host/src/domains/catalog.ts'
import {valid} from '../../../../apps/tally-host/src/domains/state.ts'
const source={kind:'local',locator:'fixture',revision:'1',license:'CC0',purpose:'FIT'}
const row={id:'a',role:'FIT',group:'A',origin:'local',source:'请问从这里到最近的火车站要多久呢',target:'မင်္ဂလာပါ',direction:'zh-my'}
const protect={...row,id:'b',role:'RETENTION',group:'b',source:'机密'}
const screen=async(rows,held=[],src=source)=>(await specialize('screen-batch',JSON.stringify({source:src,rows,protected:held}))).value
function temp(t){
 const dir=mkdtempSync(join(tmpdir(),'data-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 return dir
}
test('data plans retain both old catalogs and order all five phases',()=>{
 for(const cat of [registry,foundationRegistry,previousRegistry])assert.ok(valid(resolve(cat,'data.dataset',[],'input')))
 assert.deepEqual(resolve(registry,'data.dataset',[],'input').nodes.map(n=>n.id),
  ['data-scope','data-split','screen-fit','data-review','data-freeze'])
})
test('pinned JSONL import, lineage, normalized FIT projection and denied role changes',async t=>{
 const dir=temp(t),path=join(dir,'rows'),held=join(dir,'protected')
 writeFileSync(path,JSON.stringify({...row,source:' '+row.source}))
 writeFileSync(held,JSON.stringify(protect))
 const raw=await factory({...source,path,protected:held},dir)
 const {value}=await specialize('screen-batch',raw)
 assert.ok(screened(value.report))
 assert.deepEqual(value.rows.map(x=>x.source),[row.source])
 assert.equal(value.report.batch.digest,createHash('sha256').update(raw).digest('hex'))
 assert.ok(!JSON.stringify(value).includes(protect.source))
 await assert.rejects(factory({...source,path:held},dir))
 await assert.rejects(screen([protect]))
 await assert.rejects(screen([row],[row]))
 await assert.rejects(screen([row],[],{...source,license:''}))
 await assert.rejects(screen([{...row,split:'test'}]))
 await assert.rejects(screen([{...row,role_map:'FIT'}]))
 for(const license of ['unknown','none','n/a'])await assert.rejects(screen([row],[],{...source,license}))
 const duplicate=await screen([row,{...row,group:'other',source:'完全不同的输入'}])
 assert.equal(screened(duplicate.report),false)
 assert.deepEqual(duplicate.rows,[])
})
test('MT family, reverse, exact and lexical controls block freezing without returning protected content',async()=>{
 for(const [change,code] of [[{group:'Ａ'},'FAMILY'],[{source:row.source},'EXACT'],
  [{direction:'my-zh',target:row.source},'EXACT'],[{source:row.source.slice(0,-1)+'啊'},'NEAR']]){
  const {report,rows}=await screen([row],[{...protect,...change}])
  assert.ok(report.isolation.findings[0].reasons.includes('PROTECTED_'+code))
  assert.equal(screened(report),false)
  assert.deepEqual(rows,[])
 }
 const make=(base,i)=>({...base,id:base.id+i,group:base.group+i,source:String(i)+base.id})
 const blocked=await screen(Array.from({length:65},(_,i)=>make(row,i)),Array.from({length:64},(_,i)=>make(protect,i)))
 assert.ok(blocked.report.near_scan_truncated)
 assert.equal(screened(blocked.report),false)
 for(const target of [row.target,'您好']){
  const {report}=await screen([row,{...row,id:'c',target}])
  assert.ok(!screened(report))
  assert.ok(report.reason_counts[target===row.target?'EXACT_DUPLICATE':'CONFLICTING_SUPERVISION'])
 }
})
test('HF explicit online, pinned revision, bounded body and file hash',async t=>{
 const dir=temp(t),raw=JSON.stringify({...row,origin:'hf'})
 const plan={...source,kind:'hf',locator:'owner/repo/train.jsonl',revision:'a'.repeat(40),fileDigest:createHash('sha256').update(raw).digest('hex')}
 await assert.rejects(factory(plan,dir))
 const opts={online:true,send:async (url,args)=>{assert.ok(url.includes(plan.revision));assert.equal(args.headers['Accept-Encoding'],'identity');return new Response(raw)}}
 await assert.rejects(factory({...plan,fileDigest:'0'.repeat(64)},dir,opts),/INTEGRITY/)
 await assert.rejects(factory(plan,dir,{online:true,send:async()=>new Response(raw,{headers:{'Content-Encoding':'gzip'}})}),/HF_CONTENT_ENCODING/)
 await assert.rejects(factory(plan,dir,{online:true,send:async()=>new Response(null,{status:302,headers:{location:'https://example.com/train.jsonl'}})}),/HF_REDIRECT/)
 await assert.rejects(factory(plan,dir,{online:true,send:async()=>new Response('x'.repeat(32769))}),/RESPONSE_LIMIT/)
 const batch=await factory(plan,dir,opts)
 assert.ok(screened((await specialize('screen-batch',batch)).value.report))
})
test('teacher rejects an unexportable worst-case batch before any billable request',async t=>{
 const dir=temp(t)
 const {origin,target,...seed}=row
 const seeds=Array.from({length:8},(_,i)=>({...seed,id:'seed-'+i,source:'个人合成短句 '+i}))
 let calls=0
 const plan={...source,kind:'teacher',seeds,budget:8}
 await assert.rejects(factory(plan,dir,{online:true,key:'test-only-secret',send:async()=>{
  calls++
  return Response.json({choices:[{finish_reason:'stop',message:{content:'x'.repeat(4096)}}]})
 }}),/BATCH_LIMIT/)
 assert.equal(calls,0)
 assert.equal(existsSync(join(dir,'checkpoint.json')),false)
 assert.equal(existsSync(join(dir,'active')),false)
})
test('teacher reserves attempts before send, resumes explicitly, never repeats completed seeds',async t=>{
 const dir=temp(t)
 const {origin,target,...seed}=row
 const plan={...source,kind:'teacher',seeds:[seed,{...seed,id:'b',source:'早上好'}],budget:3}
 let calls=0
 const opts={online:true,key:'test-only-secret',send:async(url,args)=>{
  assert.equal(url,'https://api.deepseek.com/chat/completions')
  const request=JSON.parse(args.body)
  assert.equal(request.model,'deepseek-flash')
  assert.match(request.messages[0].content,/Chinese \(zh\) to Burmese\/Myanmar \(my\)/)
  if(++calls===2)throw Error('timeout')
  return Response.json({choices:[{finish_reason:'stop',message:{content:target}}]})
 }}
 const held=join(dir,'held')
 writeFileSync(held,JSON.stringify({...protect,id:'x',source:row.source.slice(0,-1)+'啊'}))
 await assert.rejects(factory({...plan,protected:held},dir,opts),/PROTECTED/)
 assert.equal(calls,0)
 await assert.rejects(factory({...plan,budget:1},dir,opts),/BUDGET/)
 await assert.rejects(factory({...plan,license:''},dir,opts),/PERMISSION/)
 await assert.rejects(factory(plan,dir,opts),/timeout/)
 await assert.rejects(factory(plan,dir,opts),/CHARGE/)
 const raw=await factory(plan,dir,{...opts,retry:true})
 assert.equal(raw,await factory(plan,dir))
 assert.equal(calls,3)
 const checkpoint=JSON.parse(readFileSync(join(dir,'checkpoint.json'),'utf8'))
 assert.equal(checkpoint.attempts,3)
 assert.equal(checkpoint.rows.length,2)
 assert.equal(checkpoint.pending,false)
 assert.ok(screened((await specialize('screen-batch',raw)).value.report))
 assert.ok(!readFileSync(join(dir,'checkpoint.json'),'utf8').includes(opts.key))
 const tampered=JSON.parse(raw)
 tampered.rows[0].source='变更'
 await assert.rejects(specialize('screen-batch',JSON.stringify(tampered)))
 const changedPrompt=JSON.parse(raw)
 changedPrompt.source.promptDigest='0'.repeat(64)
 await assert.rejects(specialize('screen-batch',JSON.stringify(changedPrompt)))
 const increment=temp(t)
 await factory({...plan,seeds:[seed]},increment,opts)
 assert.equal(calls,4)
 const next=JSON.parse(await factory(plan,increment,opts))
 assert.equal(next.rows.length,2)
 assert.equal(calls,5)
 await assert.rejects(factory({...plan,seeds:[seed]},increment,opts),/CHANGED_PLAN/)
 await assert.rejects(factory({...plan,revision:'2'},dir,opts),/CHANGED_PLAN/)
})
test('teacher stops on JSON escape expansion before charging further seeds',async t=>{
 const dir=temp(t)
 const {origin,target,...seed}=row
 const seeds=Array.from({length:7},(_,i)=>({...seed,id:'seed-'+i}))
 let calls=0
 await assert.rejects(factory({...source,kind:'teacher',seeds,budget:7},dir,{
  online:true,key:'test-only',send:async()=>{
   calls++
   return Response.json({choices:[{finish_reason:'stop',message:{content:'"'.repeat(4096)}}]})
  }
 }),/BATCH_LIMIT/)
 assert.equal(calls,1)
 assert.equal(JSON.parse(readFileSync(join(dir,'checkpoint.json'),'utf8')).rows.length,0)
})
