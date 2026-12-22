import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdirSync,rmSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {layout,canRun,completion} from '../../../../apps/tally-web/src/features/v220/tasks/index.ts'
const n=(taskId,...deps)=>({key:{taskId},dependsOn:deps.map(taskId=>({taskId}))})
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..')
const web=join(root,'apps','tally-web')
const require=createRequire(join(web,'package.json'))
const toolchain=['esbuild','react','react-dom/server'].every(pkg=>{try{require.resolve(pkg);return true}catch{return false}})
const skip=toolchain?false:'needs esbuild+react toolchain'
async function render(exportName,props){
 const {buildSync}=require('esbuild')
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
 const dir=join(web,'node_modules','.cache','ui-fix-stage-w04')
 const outfile=join(dir,'view-'+Math.random().toString(36).slice(2)+'.mjs')
 mkdirSync(dir,{recursive:true})
 process.on('exit',()=>{try{rmSync(dir,{recursive:true,force:true})}catch{/* best effort */}})
 buildSync({entryPoints:[join(web,'src/features/v220/tasks/StageView.tsx')],outfile,bundle:true,format:'esm',platform:'node',jsx:'automatic',
  external:['react','react/jsx-runtime','react-dom','react-dom/server'],logLevel:'silent'})
 const mod=await import(pathToFileURL(outfile).href)
 return renderToStaticMarkup(React.createElement(mod[exportName],props))
}
test('independent branches are drawn at the same depth, a serial graph is a list',()=>{
 assert.equal(layout([]).mode,'empty')
 assert.equal(layout([n('2','1'),n('1')]).mode,'list')
 const dag=layout([n('a'),n('b'),n('it','a','b')])
 assert.equal(dag.mode,'dag');assert.equal(dag.rows[0].length,2)
 assert.throws(()=>layout([n('a','b'),n('b','a')]))
 assert.throws(()=>layout([n('a','missing')]))
})
test('native gaps, pending checks and unresolved actions never allow a start',()=>{
 const f={gaps:[],reviewed:true,ready:true,state:'READY'}
 assert.ok(canRun(f))
 for(const bad of [{gaps:['A>B']},{ready:false},{reviewed:false},{state:'PAUSE_REQUESTED'}])assert.ok(!canRun({...f,...bad}))
})
test('completion counts only explicit completed node statuses and never infers it',()=>{
 const nodes=[n('A'),n('B'),n('C'),n('D'),n('E')]
 const status={
  A:{state:'COMPLETED',ready:false,reviewed:true,gaps:[]},
  B:{state:'SUCCEEDED',ready:false,reviewed:true,gaps:[]},
  C:{state:'COMPLETED',ready:false,reviewed:true,gaps:['STALE']},
  D:{state:'READY',ready:true,reviewed:true,gaps:[]},
  E:{state:'CHANGED',ready:false,reviewed:true,gaps:['ALREADY_DISPATCHED']},
  Z:{state:'SUCCEEDED',ready:false,reviewed:true,gaps:[]}
 }
 assert.deepEqual(completion(nodes,status),{done:3,total:5})
 assert.deepEqual(completion([],{}),{done:0,total:0})
 assert.deepEqual(completion(nodes,{}),{done:0,total:5})
 assert.deepEqual(completion([n('F'),n('G'),n('H')],{
  F:{state:' completed ',ready:false,reviewed:true,gaps:[]},
  G:{state:'SUCCEEDED',ready:false,reviewed:true,gaps:[' already_dispatched ']},
  H:{state:'EXITED',ready:false,reviewed:true,gaps:[]}
 }),{done:2,total:3})
})
test('stage view shows truthful progress, richer cards, accessible names and review/gap explanations',{skip},async()=>{
 const scope={projectId:'p',versionId:'v',phase:'implementation'}
 const key=taskId=>({...scope,taskId})
 const node=(id,goal,deps=[],executor)=>({key:key(id),goal,dependsOn:deps.map(key),...(executor?{executor}:{})})
 const graph={...scope,revision:2,nodes:[
  node('A','Build',[],{mode:'agent',adapterId:'codex',profileRevision:1,capabilities:['edit'],writeSet:['src/a']}),
  node('B','Test'),
  node('C','Integrate',['A','B'],{mode:'ci',adapterId:'woodpecker'})
 ]}
 const status={
  A:{state:'COMPLETED',ready:false,reviewed:true,gaps:[]},
  B:{state:'PAUSE_REQUESTED',ready:false,reviewed:true,gaps:['REVIEW']},
  C:{state:'READY',ready:true,reviewed:true,gaps:[]}
 }
 const base={graph,status,gaps:['RUN_AUTHORITY'],reviewed:false,lang:'zh',open:()=>{},chat:()=>{},review:()=>{},action:async()=>{},reload:async()=>{}}
 const html=await render('StageView',base)
 assert.match(html,/<progress[^>]*value="1"[^>]*max="3"/)
 assert.match(html,/aria-valuetext="1 \/ 3 完成"/)
 assert.match(html,/1 \/ 3 完成/)
 assert.match(html,/执行者 · codex · agent/)
 assert.match(html,/执行者 · woodpecker · ci/)
 assert.match(html,/前置 · A \+ B/)
 assert.match(html,/后继 · C/)
 assert.match(html,/aria-label="[^"]*A · Build[^"]*codex[^"]*"/)
 assert.match(html,/aria-label="[^"]*C · Integrate[^"]*woodpecker[^"]*前置 A \+ B[^"]*"/)
 assert.match(html,/待复核：计划完成复核、批准与冻结前，执行保持阻断。/)
 assert.match(html,/依赖缺口 · RUN_AUTHORITY/)
 assert.match(html,/RUN_AUTHORITY<\/code> · 缺少执行授权/)
 assert.match(html,/>待复核<\/button>/)
 const serial=await render('StageView',{...base,graph:{...scope,revision:1,nodes:[node('A','Build'),node('B','Test',['A'])]},status:{A:{state:'READY',ready:true,reviewed:true,gaps:[]}},gaps:[],reviewed:true})
 assert.match(serial,/<ol>/)
 assert.equal(serial.includes('<article'),false)
})
