import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdirSync,rmSync} from 'node:fs'
import {join,dirname,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {reconfirmPayload,skipScopeMatches,skipStateOf} from './skip.ts'
import type {SkipStageModel} from './skip.ts'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..')
const toolchain=(()=>{
 const require=createRequire(import.meta.url)
 for(const pkg of ['esbuild','react','react-dom/server']){
  try{require.resolve(pkg)}catch{return false}
 }
 return true
})()
const skip=toolchain?false:'needs esbuild+react toolchain'
const evidence={kind:'report',refId:'ref-1',label:'approved',digest:'a'.repeat(64),mediaType:'text/markdown',origin:'host'}
const model:SkipStageModel={kind:'skip',projectId:'orders',versionId:'v2',phase:'requirements',seq:1,digest:'b'.repeat(64),
 reason:'沿用已冻结产品文档',evidence,context:'c'.repeat(64),author:'alice',review:null,approval:null,previous:null,state:'DRAFT'}

async function render(exportName:string,props:unknown){
 const {buildSync}=await import('esbuild') as {buildSync:(options:Record<string,unknown>)=>unknown}
 const react=await import('react') as {createElement:(type:unknown,props:unknown)=>unknown}
 const {renderToStaticMarkup}=await import('react-dom/server') as {renderToStaticMarkup:(element:unknown)=>string}
 const dir=join(root,'node_modules','.cache','ui-skip-stage')
 const outfile=join(dir,'view-'+Math.random().toString(36).slice(2)+'.mjs')
 mkdirSync(dir,{recursive:true})
 process.on('exit',()=>{try{rmSync(dir,{recursive:true,force:true})}catch{/* best effort */}})
 buildSync({entryPoints:[join(dirname(fileURLToPath(import.meta.url)),'SkipView.tsx')],outfile,bundle:true,
  format:'esm',platform:'node',jsx:'automatic',external:['react','react/jsx-runtime','react-dom','react-dom/server'],logLevel:'silent'})
 const mod=await import(pathToFileURL(outfile).href) as Record<string,unknown>
 return renderToStaticMarkup(react.createElement(mod[exportName],props))
}

test('skip state, scope and reconfirm payload validate before the Host sees them',()=>{
 assert.equal(skipStateOf({review:null,approval:null}),'DRAFT')
 assert.equal(skipStateOf({review:{actor:'r'},approval:null}),'REVIEWED')
 assert.equal(skipStateOf({review:{actor:'r'},approval:{actor:'a'}}),'APPROVED')
 assert.equal(skipScopeMatches(model,{projectId:'orders',versionId:'v2',phase:'requirements'}),true)
 assert.equal(skipScopeMatches(model,{projectId:'orders',versionId:'v2',phase:'architecture'}),false)
 assert.deepEqual(reconfirmPayload({reason:'  kept basis ',evidence:{...evidence}}),{reason:'kept basis',evidence})
 for(const bad of [
  {reason:'',evidence},
  {reason:'ok',evidence:{...evidence,digest:'short'}},
  {reason:'ok',evidence:{...evidence,kind:'not-a-kind'}},
  {reason:'ok',evidence:{...evidence,refId:''}},
  {reason:'ok',evidence:{...evidence,origin:' '}},
 ])assert.throws(()=>reconfirmPayload(bad))
})

test('skip stage view is a distinct accessible component with basis, state and reconfirm form',{skip},async()=>{
 const html=await render('SkipStageView',{skip:model,lang:'zh',chat:()=>{},review:()=>{},reconfirm:async()=>{}})
 assert.match(html,/<section class="skip-stage" aria-labelledby="[^"]+"/)
 assert.match(html,/跳过流程 · requirements/)
 assert.match(html,/状态 · 草案/)
 assert.match(html,/沿用已冻结产品文档/)
 assert.match(html,new RegExp('b'.repeat(64)))
 assert.match(html,new RegExp('a'.repeat(64)))
 assert.match(html,/report · approved · <code>ref-1<\/code>/)
 assert.match(html,/>审核跳过<\/button>/)
 assert.match(html,/重新确认沿用依据/)
 assert.match(html,/重新确认（新未批准草案）/)
 assert.match(html,/沿用依据说明/)
 assert.match(html,/依据摘要/)
 const reviewed=await render('SkipStageView',{skip:{...model,state:'REVIEWED',review:{actor:'bob',reason:'independent'}},lang:'en',chat:()=>{},review:()=>{}})
 assert.match(reviewed,/State · Reviewed/)
 assert.match(reviewed,/>Approve skip<\/button>/)
 assert.match(reviewed,/Independent review<\/dt><dd>bob · independent/)
 assert.equal(reviewed.includes('Reconfirm retained basis'),false)
 const approved=await render('SkipStageView',{skip:{...model,state:'APPROVED',review:{actor:'bob',reason:'independent'},
  approval:{actor:'carol',reason:'approved'}},lang:'zh',chat:()=>{},review:()=>{}})
 assert.match(approved,/状态 · 已批准/)
 assert.match(approved,/跳过记录已批准/)
 assert.equal(approved.includes('审核跳过'),false)
 assert.equal(approved.includes('批准跳过'),false)
})

test('skip review form offers only the next independent review or approval step',{skip},async()=>{
 const draft=await render('SkipReviewForm',{skip:model,lang:'zh',submit:async()=>{},back:()=>{}})
 assert.match(draft,/审核跳过记录 · requirements/)
 assert.match(draft,/提交审核/)
 assert.equal(draft.includes('提交批准'),false)
 const reviewed=await render('SkipReviewForm',{skip:{...model,state:'REVIEWED',review:{actor:'bob',reason:'independent'}},
  lang:'en',submit:async()=>{},back:()=>{}})
 assert.match(reviewed,/Review skip record · requirements/)
 assert.match(reviewed,/Submit approval/)
 assert.equal(reviewed.includes('Submit review'),false)
 const approved=await render('SkipReviewForm',{skip:{...model,state:'APPROVED',approval:{actor:'carol',reason:'approved'}},
  lang:'zh',submit:async()=>{},back:()=>{}})
 assert.match(approved,/跳过记录已批准/)
 assert.equal(approved.includes('<form'),false)
})
