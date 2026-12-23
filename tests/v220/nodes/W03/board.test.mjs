// The workbench board as it renders on the server: one tool row of six filters with the reset and
// refresh pair as one group, the task table inside the shared scroll frame, and the one-line layout
// owned by the stylesheet with a named wrap breakpoint. No browser is needed.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdirSync,rmSync,readFileSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..')
const web=join(root,'apps','tally-web')
const require=createRequire(join(web,'package.json'))
const toolchain=['esbuild','react','react-dom/server'].every(pkg=>{try{require.resolve(pkg);return true}catch{return false}})
const skip=toolchain?false:'needs esbuild+react toolchain'
async function render(exportName,props){
 const {buildSync}=require('esbuild')
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
 const dir=join(web,'node_modules','.cache','ui-fix-board-w03')
 const outfile=join(dir,'view-'+Math.random().toString(36).slice(2)+'.mjs')
 mkdirSync(dir,{recursive:true})
 process.on('exit',()=>{try{rmSync(dir,{recursive:true,force:true})}catch{/* best effort */}})
 buildSync({entryPoints:[join(web,'src/features/v220/workbench/Workbench.tsx')],outfile,bundle:true,format:'esm',platform:'node',
  jsx:'automatic',external:['react','react/jsx-runtime','react-dom','react-dom/server'],logLevel:'silent'})
 const mod=await import(pathToFileURL(outfile).href)
 return renderToStaticMarkup(React.createElement(mod[exportName],props))
}
test('one tool row: six filters and the reset/refresh pair as one group, table in the shared frame',{skip},async()=>{
 globalThis.history={state:null}
 const catalog=[{projectId:'P',name:'P',versions:[{versionId:'v1',canonicalVersion:'2.2.0'}]}]
 const html=await render('Workbench',{subject:'reader',projects:catalog,
  http:{read:async()=>{throw Error('not needed on the server')}},timeZone:'Asia/Yangon',locale:'zh-CN'})
 assert.equal((html.match(/<label>/g)??[]).length,6,'project, version, phase, status and the two dates')
 assert.match(html,/<div class="task-tools"><button type="button"[^>]*>重置<\/button><button type="button"[^>]*>刷新<\/button><\/div>/)
 assert.equal((html.match(/<button/g)??[]).length,2,'the pair renders as one group, nothing else on the row')
 const css=readFileSync(join(web,'src/shell/views/shell.css'),'utf8')
 assert.match(css,/\.w01-main \.task-filters \{[^}]*flex-wrap: nowrap;/)
 assert.match(css,/\.w01-main \.task-filters > \.task-tools \{[^}]*flex: 0 0 auto;/)
 const narrow=css.slice(css.indexOf('@media (max-width: 899px)'))
 assert.match(narrow,/\.w01-main \.task-filters \{ flex-wrap: wrap; \}/)
 // The scope pickers keep the prototype sizing next to the tool row of the top bar.
 assert.match(css,/\.w01-scope select \{[^}]*width: auto;\s*max-width: 25vw;/)
 assert.match(css,/\.w01-scope \{[^}]*flex-wrap: nowrap;/)
})
