// Run against a verified, disposable installation. Only the loopback app gets test providers.
import {verify} from '../../../scripts/v220/package/integrity.mjs'
import {ready,KEEP} from '../nodes/B02/fixtures.mjs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {realpathSync,mkdtempSync,rmSync,mkdirSync} from 'node:fs'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {spawn} from 'node:child_process'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
const root=realpathSync.native(process.argv[2]),pin=process.argv[3]
verify(root,pin)
const load=part=>import(pathToFileURL(join(root,part)).href)
const {startInstalled}=await load('scripts/v220/package/start.mjs')
const {proposePhase}=await load('packages/tally-engineering-business/src/phase-plans/index.ts')
const criteria=await ready(),baseline='b'.repeat(40)
const fixture='Orders material',hash=createHash('sha256').update(fixture).digest('hex')
const reply=(scope,value)=>({scope,value})
let saved,probe=0,saves=0,decisions=0,external=0
function provide(){
 return {
  profiles:{
   read:scope=>reply(scope,[saved??{projectId:scope.projectId,kind:'LLM',address:'model.example',alias:'test',port:443,
    credential:'host',revision:1,policy:'PIN'}]),
   probe:(scope,x)=>{probe++;return reply(scope,x.address==='model.example')},
   save:(scope,x)=>{saves++;saved={...x,revision:x.revision+1};return reply(scope,true)}
  },
  evidence:scope=>reply(scope,[{caseId:'case-123',task:'test',expected:'2',actual:'1',state:'failed',report:'r',candidate:'v2',qa:'qa'}]),
  runtime:scope=>reply(scope,{runtime:{live:'fixture-v1',checks:[{id:'api',healthy:false}]},history:[],
   release:{candidate:null,tree:'',artifact:'',report:'',target:'testing',baseline:'v1',eligible:false,independent:false,
    staged:false,conflict:false,unknown:true,permit:null,effects:[]}}),
  inspect:(scope,op)=>reply(scope,{digest:'d'.repeat(64),effects:['preview-'+op]}),
  specifications:scope=>reply(scope,{scope:'Orders',revision:'rev-'+decisions,selected:[],frozen:false,
   list:[{path:'orders.md',hash,content:fixture,sources:[],tasks:[],approved:false,review:null,counterexamples:['duplicate']}] }),
  decideSpec:(scope,x)=>{assert.equal(x.action,'review');decisions++;return reply(scope,true)},
  workflows:ctx=>{
   if(ctx.phase!=='requirements')return null
   const facts={...ctx,head:baseline,repo:'team/orders',repoId:101,rights:['read','draft'],policyRevision:1,
    upstream:[],unresolved:[],active:[],later:[],qualified:false,mutationApproved:null}
   const policy={revision:1,baseline,builder:'builder',reviewer:'reviewer',required:['snapshot'],
    factRefs:[criteria.criteria[0].proofs[0].ref],facts:{options:[KEEP]},readiness:{ready:true,verdict:{kind:'ready',readOnly:false}},
    profiles:[{mode:'agent',adapterId:'codex',profileRevision:1,capabilities:['document'],writeSet:[]}]}
   const target={projectId:ctx.projectId,versionId:ctx.versionId}
   const phase=()=>[{kind:'fix',goal:'restore snapshot',phase:ctx.phase,criteria:{...criteria,target}},policy,[]]
   const source=()=>({documents:[],blueprints:[],proposals:proposePhase(...phase()).actions})
   return {phase,rules:()=>({exit:'PRD'}),planner:[()=>facts,source,{start(){external++;throw Error('external write')}}]}
  }
 }
}
const listener=createServer().listen(0,'127.0.0.1')
await once(listener,'listening')
const port=String(listener.address().port)
await new Promise(resolve=>listener.close(resolve))
const dir=realpathSync.native(mkdtempSync(join(tmpdir(),'installed-journey-')))
let app
try{
 app=await startInstalled({mode:'init',location:join(dir,'data'),pin,port},provide)
 const {PATH,SystemRoot,CHROMIUM_PATH,PYTHON}=process.env
 const env={PATH,SystemRoot,CHROMIUM_PATH,HOME:dir,TEMP:dir,TMP:dir,TALLY_EMPTY_TEST_ORIGIN:app.origin,TALLY_TEST_SERVICES:'1'}
 if(process.platform==='win32'){
  Object.assign(env,{APPDATA:join(dir,'Roaming'),LOCALAPPDATA:join(dir,'Local'),USERPROFILE:dir})
  mkdirSync(env.APPDATA);mkdirSync(env.LOCALAPPDATA)
 }
 const child=spawn(PYTHON??'python3',[fileURLToPath(new URL('./browser.py',import.meta.url))],
  {env,stdio:'inherit',cwd:dir,timeout:60000})
 assert.deepEqual(await once(child,'exit'),[0,null])
 assert.deepEqual([probe,saves,decisions,external],[1,1,1,0])
 console.log(JSON.stringify({pin,probe,saves,decisions,external,providers:'fixture'}))
}finally{
 await app?.stop()
 rmSync(dir,{recursive:true,force:true})
}
