// Creating a project is its own page: the list names it and holds no form of its own; the form
// compares the name by NFKC against the projects the host shows, keeps the repository optional, and
// on success hands the project to the port that moves to its version page. Rendered on the server
// with the real React; no browser is needed.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdirSync,rmSync} from 'node:fs'
import {join,dirname,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {validateProjectInput,createErrorText} from '../../../../apps/tally-web/src/features/v220/projects/create.ts'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..')
const web=join(root,'apps','tally-web')
const require=createRequire(join(web,'package.json'))
const toolchain=['esbuild','react','react-dom/server'].every(pkg=>{try{require.resolve(pkg);return true}catch{return false}})
const skip=toolchain?false:'needs esbuild+react toolchain'

async function render(entry,exportName,props){
 const {buildSync}=require('esbuild')
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
 const dir=join(web,'node_modules','.cache','ui-fix-project-create-w02')
 const outfile=join(dir,exportName+'-'+Math.random().toString(36).slice(2)+'.mjs')
 mkdirSync(dir,{recursive:true})
 process.on('exit',()=>{try{rmSync(dir,{recursive:true,force:true})}catch{/* best effort */}})
 buildSync({entryPoints:[join(web,'src/features/v220/projects',entry)],outfile,bundle:true,format:'esm',platform:'node',
  jsx:'automatic',external:['react','react/jsx-runtime','react-dom','react-dom/server'],logLevel:'silent'})
 const mod=await import(pathToFileURL(outfile).href)
 return renderToStaticMarkup(React.createElement(mod[exportName],props))
}

const projects=[{projectId:'p1',name:'Atlas'}]

test('the name is required, compared by NFKC case-insensitively, and the repository stays optional',()=>{
 // A fresh name is trimmed (the fullwidth spaces become ordinary ones and go), the repository stays.
 assert.deepEqual(validateProjectInput(projects,'　Orders　',''),{name:'Orders',repository:''})
 // A fullwidth ＡＴＬＡＳ and an ASCII ATLAS are the project that exists, once normalized.
 assert.throws(()=>validateProjectInput(projects,'ＡＴＬＡＳ',''),/DUPLICATE_PROJECT/)
 assert.throws(()=>validateProjectInput(projects,'ATLAS',''),/DUPLICATE_PROJECT/)
 assert.throws(()=>validateProjectInput(projects,'   ',''),/NAME_REQUIRED/)
 assert.deepEqual(validateProjectInput([],'Orders','org/repo'),{name:'Orders',repository:'org/repo'})
 for(const bad of ['org','org/','/repo','org/repo/extra','org repo/x'])
  assert.throws(()=>validateProjectInput([],'Orders',bad),/REPOSITORY/,bad)
})

test('failures are named in the language of the page, by what went wrong, not by a server message',()=>{
 const zh='操作未确认，请核对登录、版本和连接'
 assert.equal(createErrorText(Error('DUPLICATE_PROJECT'),zh,'zh-CN'),'已存在同名项目，请在该项目内新建版本。')
 assert.equal(createErrorText(Error('NAME_REQUIRED'),zh,'en'),'Enter a project name.')
 assert.equal(createErrorText(Error('REPOSITORY'),zh,'en'),'Leave repository blank or use owner/repo.')
 assert.equal(createErrorText(Error('CONFIRM'),zh,'zh-CN'),zh)
})

test('the create page renders the form with an optional repository and a way back to the projects',{skip},async()=>{
 const html=await render('ProjectCreateForm.tsx','ProjectCreateForm',{projects,lang:'zh-CN',ports:{create:async()=>{throw Error('no')},done:()=>{}}})
 assert.match(html,/名称<input/)
 assert.match(html,/仓库（可选，owner\/repo）<input[^>]*placeholder="owner\/repo"/)
 assert.match(html,/<button[^>]*>新建项目<\/button>/)
 assert.match(html,/href="#\/projects"/)
 const en=await render('ProjectCreateForm.tsx','ProjectCreateForm',{projects,lang:'en',ports:{create:async()=>{throw Error('no')},done:()=>{}}})
 assert.match(en,/Repository \(optional, owner\/repo\)/)
 assert.match(en,/New project/)
})

test('the projects list renders as one shared table, names the create page, and holds no create form',{skip},async()=>{
 const html=await render('index.tsx','ProjectList',{initial:[{projectId:'p1',name:'Atlas',repository:'org/atlas',live:null,
  versions:[{versionId:'v1',name:'v1',goal:'g',phase:'—'}]}],lang:'zh-CN',ports:{}})
 assert.match(html,/class="list-page"/)
 assert.match(html,/href="#\/project-new"[^>]*>新建项目</)
 assert.match(html,/<th scope="col">名称<\/th>/)
 assert.match(html,/<th scope="col">仓库<\/th>/)
 assert.match(html,/Atlas/)
 assert.equal(html.includes('<form'),false,'the same-page create form is gone')
 const en=await render('index.tsx','ProjectList',{initial:[],lang:'en',ports:{}})
 assert.match(en,/No projects yet/)
 assert.match(en,/href="#\/project-new"[^>]*>New project</)
})
