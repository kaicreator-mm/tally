import {tmpdir as systemTemp} from 'node:os'
import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../../..')
const webDir=join(root,'apps','tally-web')
const require=createRequire(join(webDir,'package.json'))
const TMP_BASE=process.env.C01_TMP_BASE||join(systemTemp(),'tally-i780-r81','c01-test-work')

test('C01 import flow runs in a real Chromium/Chrome browser (preview without ADS, cancel no binding, confirm binds once)',{timeout:90000},async t=>{
  mkdirSync(TMP_BASE,{recursive:true})
  const dir=mkdtempSync(join(TMP_BASE,'browser-'))
  t.after(()=>{try{rmSync(dir,{recursive:true,force:true})}catch{/* ignore */}})
  const bundlePath=join(dir,'app.js')
  const {buildSync}=require('esbuild')
  const source=`
import {createRoot} from 'react-dom/client'
import {createElement as h} from 'react'
import {ContinuityImport} from './src/features/v220/continuity/Import.tsx'
const projects=[
  {projectId:'p1',name:'Atlas',repository:'',binding:null,versions:[{versionId:'v1',name:'v2.2.0'},{versionId:'v2',name:'v2.3.0'}]},
  {projectId:'p2',name:'Atlas',repository:'org/atlas2',binding:{repoId:'r2',rootRef:'root-b'},versions:[{versionId:'v9',name:'v1.0.0'}]},
]
window.previewCalls=[];window.bindCalls=[];window.doneCalls=[];window.cancelCalls=0
const ports={
  preview:async input=>{window.previewCalls.push(input);return {
    scope:{projectId:input.projectId,versionId:input.versionId,repoId:input.repoId,ref:input.ref},
    bindingState:input.projectId==='p2'?'BOUND':'UNBOUND',
    inventory:{
      docs:[{path:'README.md',kind:'readme',title:'Demo'}],
      buildEntries:[{name:'build',command:'npm run build',source:'package.json'}],
      testEntries:[{name:'test',command:'node --test',source:'package.json'}],
      ads:{present:false,version:null,capabilities:[],gaps:['ADS_NOT_PRESENT']},
      gaps:['ADS_NOT_PRESENT'],
    },
    candidates:[{candidateId:'c-'+input.repoId,title:'Import candidate',sourcePath:'tasks/a.md',repoId:input.repoId}],
  }},
  bind:async input=>{window.bindCalls.push(input);return {projectId:input.projectId,repository:input.repoId}},
  cancel:()=>{window.cancelCalls++},
  done:(p,v)=>{window.doneCalls.push([p,v])},
}
createRoot(document.getElementById('root')).render(h(ContinuityImport,{projects,lang:'zh-CN',initialSelection:{projectId:'p1',repoId:'r1',ref:'main',rootRef:'root-main'},ports}))
`
  buildSync({stdin:{contents:source,resolveDir:webDir,loader:'tsx'},outfile:bundlePath,bundle:true,format:'iife',platform:'browser',jsx:'automatic',logLevel:'silent'})

  const chromeCandidates=[
    process.env.CHROMIUM_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean)
  const chrome=chromeCandidates[0]
  const python=process.env.PYTHON||'python'
  const r=spawnSync(python,[join(root,'tests/v220/nodes/R81/C01/browser.py'),bundlePath,chrome],{encoding:'utf8',timeout:60000})
  if(r.error&&r.error.code==='ENOENT'){t.skip('ENV_BLOCKED: python interpreter not found');return}
  if(r.status===2){t.skip('ENV_BLOCKED: playwright python package unavailable');return}
  assert.equal(r.status,0,'stdout:\n'+(r.stdout||'')+'\nstderr:\n'+(r.stderr||''))
  assert.match(r.stdout,/C01 Chromium assertions passed/)
})
