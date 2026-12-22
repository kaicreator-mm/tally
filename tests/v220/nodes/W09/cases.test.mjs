import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdirSync,rmSync,readFileSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {canPublish,files,pinsFor} from '../../../../apps/tally-web/src/features/v220/specifications/index.ts'
const a={path:'blueprint/a',hash:'a'.repeat(64),sources:['ticket'],tasks:['D2'],review:'a'.repeat(64),approved:true}
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..')
const web=join(root,'apps','tally-web')
const require=createRequire(join(web,'package.json'))
const toolchain=['esbuild','react','react-dom/server'].every(pkg=>{try{require.resolve(pkg);return true}catch{return false}})
const skip=toolchain?false:'needs esbuild+react toolchain'
async function render(exportName,props){
 const {buildSync}=require('esbuild')
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
 const dir=join(web,'node_modules','.cache','ui-fix-stage-w09')
 const outfile=join(dir,'view-'+Math.random().toString(36).slice(2)+'.mjs')
 mkdirSync(dir,{recursive:true})
 process.on('exit',()=>{try{rmSync(dir,{recursive:true,force:true})}catch{/* best effort */}})
 buildSync({entryPoints:[join(web,'src/features/v220/specifications/SpecViewer.tsx')],outfile,bundle:true,format:'esm',platform:'node',jsx:'automatic',
  external:['react','react/jsx-runtime','react-dom','react-dom/server'],logLevel:'silent'})
 const mod=await import(pathToFileURL(outfile).href)
 return renderToStaticMarkup(React.createElement(mod[exportName],props))
}
const spec=(path,char,over={})=>({...a,path,hash:char.repeat(64),review:char.repeat(64),counterexamples:['deny '+path],content:'content '+path,...over})
test('an optional blueprint has no effect until selected',()=>{
 assert.equal(canPublish([],[],true),true)
 assert.equal(canPublish([a],[],true),true)
 assert.equal(canPublish([a],[a.path],true),true)
 for(const change of [{hash:'e'.repeat(64)},{sources:[]},{approved:false},{tasks:[]}])
  assert.equal(canPublish([{...a,...change}],[a.path],true),false)
 assert.equal(canPublish([a],['missing'],true),false)
 assert.equal(canPublish([a],[a.path],false),false)
})
test('no duplicate or escaping paths',()=>{
 assert.throws(()=>files([a,a]))
 assert.throws(()=>files([{...a,path:'../private'}]))
})
test('spec pins keep freeze/publish selection and single-file review rules',()=>{
 const b=spec('blueprint/b','b')
 assert.deepEqual(pinsFor('freeze',[a,b],['blueprint/b'],'blueprint/a'),[{path:'blueprint/b',hash:'b'.repeat(64)}])
 assert.deepEqual(pinsFor('publish',[a,b],['blueprint/b'],'blueprint/a'),[{path:'blueprint/b',hash:'b'.repeat(64)}])
 assert.deepEqual(pinsFor('supplement',[a,b],['blueprint/b'],'blueprint/a'),[{path:'blueprint/a',hash:'a'.repeat(64)}])
 assert.deepEqual(pinsFor('publish',[a,b],[],'blueprint/a'),[])
})
test('specifications never use window.prompt',()=>{
 for(const file of ['SpecViewer.tsx','index.ts']){
  const source=readFileSync(new URL('../../../../apps/tally-web/src/features/v220/specifications/'+file,import.meta.url),'utf8')
  assert.equal(source.includes('window.prompt'),false,file)
 }
})
test('blueprint browsing keeps DKE->SAP->DIS/ECP optional adoption and existing review controls',{skip},async()=>{
 const list=[spec('DKE/orders.md','1'),spec('SAP/resume.md','2'),spec('DIS/ui.md','3'),spec('ECP/rule.md','4')]
 const props={scope:'orders',revision:'v1',list,selected:['DKE/orders.md'],frozen:false,lang:'zh',navigate:()=>{},
  feedback:async()=>{},perform:async()=>{}}
 const html=await render('SpecViewer',props)
 assert.match(html,/可选领域蓝图：DKE → SAP → DIS \/ ECP/)
 assert.match(html,/采用\/拒绝采用/)
 assert.match(html,/<summary>DKE<\/summary>/)
 assert.match(html,/<summary>SAP<\/summary>/)
 assert.match(html,/<summary>DIS<\/summary>/)
 assert.match(html,/<summary>ECP<\/summary>/)
 assert.match(html,/>orders\.md<\/button>/)
 assert.match(html,/>resume\.md<\/button>/)
 assert.match(html,/>ui\.md<\/button>/)
 assert.match(html,/>rule\.md<\/button>/)
 assert.match(html,/已采用/)
 assert.match(html,/约束文件/)
 assert.match(html,/来源/)
 assert.match(html,/反例/)
 assert.match(html,/受影响任务/)
 assert.match(html,/提交复核/)
 assert.match(html,/关联蓝图/)
 assert.match(html,/发布任务/)
 assert.match(html,/content DKE\/orders\.md/)
 assert.equal(html.includes('<textarea'),false)
 const empty=await render('SpecViewer',{...props,selected:[]})
 assert.match(empty,/尚未选择蓝图/)
 assert.match(empty,/未采用/)
})
test('feedback form is labelled, bounded and keeps retry controls after an error',{skip},async()=>{
 const zh=await render('FeedbackForm',{id:'feedback-1',action:'freeze',lang:'zh',reason:' 冻结依据 ',onReason:()=>{},onSubmit:()=>{},onCancel:()=>{},busy:false,error:true})
 assert.match(zh,/<label for="feedback-1">申请冻结 · 原因及证据<\/label>/)
 assert.match(zh,/<textarea[^>]*id="feedback-1"[^>]*required/)
 assert.match(zh,/maxLength="4096"/i)
 assert.match(zh,/提交冻结申请/)
 assert.match(zh,/取消/)
 assert.match(zh,/role="alert">操作未确认/)
 assert.equal(/<button[^>]*disabled=""[^>]*>提交冻结申请<\/button>/.test(zh),false)
 const empty=await render('FeedbackForm',{id:'feedback-2',action:'comment',lang:'zh',reason:'',onReason:()=>{},onSubmit:()=>{},onCancel:()=>{},busy:false})
 assert.match(empty,/<button[^>]*disabled=""[^>]*>提交意见<\/button>/)
 const en=await render('FeedbackForm',{id:'feedback-3',action:'supplement',lang:'en',reason:'evidence',onReason:()=>{},onSubmit:()=>{},onCancel:()=>{},busy:false})
 assert.match(en,/<label for="feedback-3">Suggest addition · Reason and evidence<\/label>/)
 assert.match(en,/Submit addition/)
 assert.match(en,/Cancel/)
})
