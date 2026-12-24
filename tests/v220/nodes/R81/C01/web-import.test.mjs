import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readdirSync,existsSync,mkdirSync,rmSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {
  projectChoices,repositoryChoices,initialImportState,selectImportProject,selectImportVersion,
  selectExistingBinding,updateImportSelection,validateImportSelection,previewImport,confirmImport,cancelImport,importErrorText,
} from '../../../../../apps/tally-web/src/features/v220/projects/import.ts'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../../..')
const webDir=join(root,'apps','tally-web')
const require=createRequire(join(webDir,'package.json'))
const pnpmDir=join(webDir,'node_modules','.pnpm')
const esbuildPkg=readdirSync(pnpmDir).map(d=>join(pnpmDir,d,'node_modules','esbuild')).find(p=>existsSync(join(p,'package.json')))

let renderSeq=0
async function renderTsx(entryPath,exportName,props){
  assert.ok(esbuildPkg,'esbuild toolchain available')
  const {buildSync}=require(esbuildPkg)
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
  const dir=join(webDir,'node_modules','.cache','c01-import-tests')
  mkdirSync(dir,{recursive:true})
  const outfile=join(dir,exportName+'-'+(++renderSeq)+'.mjs')
  process.on('exit',()=>{try{rmSync(outfile,{force:true})}catch{/* best effort */}})
  buildSync({entryPoints:[entryPath],outfile,bundle:true,format:'esm',platform:'node',jsx:'automatic',
    external:['react','react-dom','react-dom/server','react/jsx-runtime','react/jsx-dev-runtime'],logLevel:'silent'})
  const mod=await import(pathToFileURL(outfile).href)
  return renderToStaticMarkup(React.createElement(mod[exportName],props))
}

const projects=[
  {projectId:'p1',name:'Atlas',repository:'',live:null,binding:null,versions:[{versionId:'v1',name:'v2.2.0',goal:'g',phase:'implementation'},{versionId:'v2',name:'v2.3.0',goal:'g',phase:'implementation'}]},
  {projectId:'p2',name:'Atlas',repository:'org/atlas2',live:null,binding:{repoId:'r2',rootRef:'root-b'},versions:[{versionId:'v9',name:'v1.0.0',goal:'g',phase:'implementation'}]},
]

const previewFor=(input,bindingState='UNBOUND')=>({
  scope:{projectId:input.projectId,versionId:input.versionId,repoId:input.repoId,ref:input.ref},
  bindingState,
  inventory:{
    docs:[{path:'README.md',kind:'readme',title:'Demo'}],
    buildEntries:[{name:'build',command:'npm run build',source:'package.json'}],
    testEntries:[{name:'test',command:'node --test',source:'package.json'}],
    ads:{present:false,version:null,capabilities:[],gaps:['ADS_NOT_PRESENT']},
    gaps:['ADS_NOT_PRESENT'],
  },
  candidates:[
    {candidateId:'c1',title:'Same title',sourcePath:'tasks/a.md',repoId:input.repoId,kind:'task-doc',executable:false},
    {candidateId:'c-foreign',title:'Foreign repo candidate',sourcePath:'tasks/b.md',repoId:'r-foreign',kind:'task-doc',executable:false},
  ],
})

test('choices and selection are keyed by identifiers, never merged by same project or repo name',()=>{
  const pc=projectChoices(projects)
  assert.equal(pc.length,2)
  assert.deepEqual(pc.map(x=>x.projectId),['p1','p2'])
  const rc=repositoryChoices([{repoId:'r1',name:'core'},{repoId:'r9',name:'core'},{repoId:'r1',name:'core'}])
  assert.equal(rc.length,2,'same repo display name with different repoId stays distinct; duplicate repoId dedupes')

  let s=initialImportState(projects,{projectId:'p1'})
  s=selectImportProject(s,projects,'p2')
  assert.equal(s.selection.projectId,'p2')
  assert.equal(s.selection.versionId,'v9')
  assert.equal(s.selection.repoId,'r2')
  assert.equal(s.selection.rootRef,'root-b')
  s=selectImportProject(s,projects,'p1')
  assert.equal(s.selection.projectId,'p1')
  assert.notEqual(s.selection.versionId,'v9','version resets to one belonging to the selected project')
})

test('normal unbound import previews read-only and binds only after explicit confirmation',async()=>{
  const calls={preview:0,bind:0}
  const ports={
    preview:async input=>{calls.preview++;return previewFor(input)},
    bind:async input=>{calls.bind++;return {projectId:input.projectId,repository:'org/repo'}},
  }
  let s=initialImportState(projects,{projectId:'p1'})
  s=selectImportVersion(s,projects,'v2')
  s=updateImportSelection(s,{repoId:'r1',ref:'main',rootRef:'root-main'})
  assert.equal(validateImportSelection(s,projects).versionId,'v2')
  s=await previewImport(s,projects,ports)
  assert.equal(s.stage,'previewed')
  assert.equal(calls.preview,1)
  assert.equal(calls.bind,0,'preview never binds')
  assert.deepEqual(s.preview.candidates.map(c=>c.candidateId),['c1'],'candidates from another repo are not mixed into this scope')

  s=await confirmImport(s,projects,ports)
  assert.equal(s.stage,'done')
  assert.equal(s.bindingCreated,true)
  assert.equal(calls.bind,1)
  assert.equal(s.selection.versionId,'v2')
})

test('unknown version and repository mismatch are rejected without calling ports',async()=>{
  let previewCalls=0,bindCalls=0
  const ports={preview:async i=>{previewCalls++;return previewFor(i)},bind:async i=>{bindCalls++;return {projectId:i.projectId}}}
  let s=initialImportState(projects,{projectId:'p1',repoId:'r1',ref:'main'})
  assert.throws(()=>selectImportVersion(s,projects,'v-missing'),/UNKNOWN_VERSION/)
  assert.throws(()=>validateImportSelection({...s,selection:{...s.selection,versionId:'v-missing'}},projects),/UNKNOWN_VERSION/)
  await assert.rejects(previewImport({...s,selection:{...s.selection,versionId:'v-missing'}},projects,ports),/UNKNOWN_VERSION/)
  assert.equal(previewCalls,0)

  // RootRef must be an alias, never a path.
  assert.throws(()=>validateImportSelection(updateImportSelection(s,{rootRef:'D:/repo'}),projects),/ROOT_REF/)
  assert.throws(()=>validateImportSelection(updateImportSelection(s,{rootRef:'../escape'}),projects),/ROOT_REF/)
  assert.equal(bindCalls,0)

  // Preview returning a different repo or version cannot be confirmed.
  const mismatched={...s,selection:{...s.selection,ref:'other-branch'}}
  s=await previewImport(s,projects,ports)
  const stale={...s,selection:{...s.selection,ref:'other-branch'}}
  assert.equal(stale.selection.ref,'other-branch')
  await assert.rejects(confirmImport(stale,projects,ports),/PREVIEW_STALE/)
  assert.equal(bindCalls,0)
  assert.ok(mismatched)
})

test('cancel produces no binding and confirm without preview or with stale preview is refused',async()=>{
  let bindCalls=0
  const ports={preview:async i=>previewFor(i),bind:async i=>{bindCalls++;return {projectId:i.projectId}}}
  let s=initialImportState(projects,{projectId:'p1',repoId:'r1',ref:'main'})
  await assert.rejects(confirmImport(s,projects,ports),/PREVIEW_REQUIRED/)
  s=await previewImport(s,projects,ports)
  const cancelled=cancelImport(s)
  assert.equal(cancelled.cancelled,true)
  assert.equal(cancelled.stage,'cancelled')
  assert.equal(cancelled.bindingCreated,false)
  await assert.rejects(confirmImport(cancelled,projects,ports),/PREVIEW_REQUIRED/)
  assert.equal(bindCalls,0)

  // Any selection edit invalidates an earlier preview.
  const edited=updateImportSelection(s,{ref:'feature/x'})
  assert.equal(edited.preview,null)
  await assert.rejects(confirmImport(edited,projects,ports),/PREVIEW_REQUIRED/)
  assert.equal(bindCalls,0)
})

test('existing binding selection reuses binding without redundant bind writes',async()=>{
  let bindCalls=0
  const ports={
    preview:async i=>previewFor(i,'BOUND'),
    bind:async i=>{bindCalls++;return {projectId:i.projectId}},
  }
  let s=initialImportState(projects,{projectId:'p2'})
  s=selectExistingBinding(s,projects.find(p=>p.projectId==='p2'))
  s=await previewImport(s,projects,ports)
  assert.equal(s.preview.bindingState,'BOUND')
  s=await confirmImport(s,projects,ports)
  assert.equal(s.stage,'done')
  assert.equal(s.bindingCreated,false)
  assert.equal(bindCalls,0)
})

test('importErrorText localizes failure codes',()=>{
  assert.equal(importErrorText(Error('UNKNOWN_VERSION'),'fallback','zh-CN'),'所选版本不存在或不属于该项目。')
  assert.match(importErrorText(Error('ORIGIN_REFUSED'),'fallback','en'),/origin/i)
  assert.equal(importErrorText(Error('SOMETHING_ELSE'),'fallback','en'),'fallback')
})

test('ContinuityImport renders unbound guidance, no-ADS preview inventory, escaped text and original create link',{timeout:30000},async()=>{
  const entry=join(webDir,'src/features/v220/continuity/Import.tsx')
  const input={projectId:'p1',versionId:'v1',repoId:'r1',ref:'main'}
  const preview=previewFor(input)
  preview.candidates=[{candidateId:'c-xss',title:'<b>unsafe</b>',sourcePath:'tasks/xss.md',repoId:'r1',kind:'task-doc',executable:false}]
  const ports={preview:async()=>preview,bind:async()=>({projectId:'p1'})}
  const html=await renderTsx(entry,'ContinuityImport',{projects,lang:'zh-CN',initialSelection:{projectId:'p1',repoId:'r1',ref:'main'},initialPreview:preview,ports})
  assert.match(html,/预览盘点/)
  assert.match(html,/确认导入/)
  assert.match(html,/取消/)
  assert.match(html,/README\.md/)
  assert.match(html,/npm run build/)
  assert.match(html,/node --test/)
  assert.match(html,/ADS_NOT_PRESENT/)
  assert.match(html,/未检测到 ADS|仍可预览|无 ADS/)
  assert.ok(html.includes('&lt;b&gt;unsafe&lt;/b&gt;'),'candidate titles are escaped, never rendered as raw HTML')
  assert.equal(html.includes('<b>unsafe</b>'),false)
  assert.match(html,/href="#\/project-new"/)
  assert.match(html,/未绑定/)

  const boundHtml=await renderTsx(entry,'ContinuityImport',{projects,lang:'en',initialSelection:{projectId:'p2',versionId:'v9',repoId:'r2',ref:'main',rootRef:'root-b'},ports})
  assert.match(boundHtml,/Use existing binding|Existing binding/i)
  assert.match(boundHtml,/New project/)
})

test('ProjectList keeps original create page link without adding a form, and links to import',async()=>{
  const entry=join(webDir,'src/features/v220/projects/index.tsx')
  const html=await renderTsx(entry,'ProjectList',{initial:projects,lang:'zh-CN',ports:{}})
  assert.match(html,/href="#\/project-new"[^>]*>新建项目<\/a>/)
  assert.match(html,/href="#\/project-import"/)
  assert.equal(html.includes('<form'),false)
})
