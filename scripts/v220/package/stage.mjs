import {fileURLToPath} from 'node:url'
import {resolve,join,sep} from 'node:path'
import {mkdirSync,mkdtempSync,rmSync,realpathSync,lstatSync,readFileSync,readdirSync,writeFileSync,copyFileSync,constants,existsSync} from 'node:fs'
import {buildWeb} from './build.mjs'
import {gate} from '../runtime-gate.mjs'
import {hash,inventory,verify} from './integrity.mjs'
const source=realpathSync.native(fileURLToPath(new URL('../../../',import.meta.url)))
if(!process.argv[2]||process.argv.length!==3||process.versions.node.split('.')[0]!=='24')throw Error('NEED_NODE_24_AND_NEW_OUTPUT_DIRECTORY')
const out=resolve(process.argv[2]),parent=realpathSync.native(resolve(out,'..'))
if(parent===source||parent.startsWith(source+sep)||parent!==resolve(out,'..'))throw Error('CHOOSE_SEPARATE_OUTPUT')
// R11-G01 install manifest completeness: the package is unusable if any fixed worker entry is absent.
const r11Required=[
 'apps/tally-host/src/specialization/r11/worker/worker-entry.ts',
 'apps/tally-host/src/specialization/r11/worker/index.ts',
 'apps/tally-host/src/specialization/r11/worker/process-tree.ts',
 'apps/tally-host/src/specialization/r11/train/entry.py',
 'apps/tally-host/src/specialization/r11/train/fixed.py',
 'apps/tally-host/src/specialization/r11/train/reload.py',
 'apps/tally-host/src/specialization/r11/intake/cli.py',
 'apps/tally-host/src/specialization/r11/intake/core.py',
 'apps/tally-host/src/specialization/r11/eval/index.ts',
 'apps/tally-host/src/routes/r11/index.ts',
 'apps/tally-host/src/routes/r11/train-worker.ts',
 'apps/tally-host/src/routes/r11/train-worker-entry.ts',
 'apps/tally-host/src/domains/r11/worker.ts',
 'apps/tally-host/src/domains/r11/recovery.ts',
 'packages/tally-model-business/src/r11/index.ts',
 'packages/tally-data-business/src/r11/intake.ts',
 'packages/tally-research-business/src/r11/index.ts',
 'packages/tally-engineering-business/src/r11/index.ts',
]
for(const rel of r11Required){
 let stat=null
 try{stat=lstatSync(join(source,rel))}catch{}
 if(!stat?.isFile())throw Error('R11_RUNTIME_MISSING:'+rel)
}
// Build, inspect and copy the exact same private bundle. Another stage or a Web build
// may replace apps/tally-web/dist at any time, including after the feature check.
const web=mkdtempSync(join(parent,'.tally-stage-'))
try{
 await buildWeb(web)
 const result=gate(source,{webDist:web})
 if(result.findings.length)throw Error('RUNTIME_GATE')
 mkdirSync(out,{mode:0o700})
 copy(web,join(out,'web'),f=>/\.(html|css|js|svg)$/.test(f))
}finally{
 rmSync(web,{recursive:true,force:true,maxRetries:5,retryDelay:100})
}
function copy(from,to,keep=()=>true){
 const stat=lstatSync(from)
 if(stat.isSymbolicLink())throw Error('ALIAS')
 if(stat.isDirectory()){
  mkdirSync(to,{recursive:true})
  for(const entry of readdirSync(from))copy(join(from,entry),join(to,entry),keep)
 }else if(!stat.isFile())throw Error('NOT_FILE')
 else if(keep(from))copyFileSync(from,to,constants.COPYFILE_EXCL)
}
const simulationAcceptance=join(source,'apps','tally-host','src','simulation-project','host-acceptance','orders-csv.test.mjs')
const r4Snapshot=join(source,'apps/tally-host/src/elements/r4')+sep
const r7Candidate=join(source,'apps/tally-host/src/integrations/r7/agent/candidate.mjs')
const r8=join(source,"apps/tally-host/src/elements/r8")+sep
const r108=join(source,"apps/tally-host/src/elements/r108")+sep
const worker=join(source,"apps/tally-host/src/specialization")+sep
const keepSource=f=>((f.startsWith(r8)||f.startsWith(r108))&&f.endsWith(".mjs"))||(f.startsWith(worker)&&f.endsWith(".py"))||f===r7Candidate||f===simulationAcceptance||!f.endsWith('.test.ts')&&(f.endsWith('.ts')||
 (f.startsWith(r4Snapshot)&&!f.endsWith('.d.mts')&&/\.(mjs|json|md)$/.test(f))||
 (f.startsWith(join(source,'packages/tally-engineering-business/src/knowledge/import/sources')+sep)&&/\.(json|tsv)$/.test(f)))
for(const pkg of ['apps/tally-host','packages/tally-engineering-business','packages/tally-contracts','packages/tally-software-business','packages/tally-model-business','packages/tally-data-business','packages/tally-research-business','packages/tally-translation-business']){
 const path=pkg+'/src'
 copy(join(source,path),join(out,path),keepSource)
}
const business='packages/tally-engineering-business/'
copy(join(source,business,'v220.ts'),join(out,business,'v220.ts'))
// Relocated consumers use the same v2.2 entry. The legacy ABI is source-only.
writeFileSync(join(out,business,'package.json'),JSON.stringify({
 name:'@kaicreator/tally-engineering-business',private:true,type:'module',
 exports:{'.':'./v220.ts','./v220':'./v220.ts','./knowledge/import':'./src/knowledge/import/index.ts'}
}))
// Copy the already verified, platform-local production closure only. No npm scripts in the staged installation.
const host=join(source,'apps/tally-host')
const packages=JSON.parse(readFileSync(join(host,'package-lock.json'),'utf8')).packages
const expected=['@kaicreator/domain-harness','@photostructure/sqlite','node-addon-api','node-gyp-build','yaml']
const prod=Object.entries(packages).filter(([key,p])=>key&&!p.dev&&!p.inBundle).map(([key])=>key.slice('node_modules/'.length)).sort()
if(JSON.stringify(prod)!==JSON.stringify(expected))throw Error('LOCK_DRIFT')
for(const name of expected){
 const key='node_modules/'+name,actual=JSON.parse(readFileSync(join(host,key,'package.json'),'utf8'))
 if(actual.name!==name||actual.version!==packages[key]?.version)throw Error('INSTALL_DRIFT')
 copy(join(host,key),join(out,key))
}
for(const rel of r11Required){
 const file=join(out,rel)
 if(!existsSync(file)||lstatSync(file).nlink!==1)throw Error('R11_INSTALL_MISSING:'+rel)
}
const codeDir=join(out,'scripts/v220/package')
mkdirSync(codeDir,{recursive:true})
for(const name of ['start.mjs','integrity.mjs','local-host.mjs','start-local.ps1','status-local.ps1','stop-local.ps1','restart-local.ps1'])copy(join(source,'scripts/v220/package',name),join(codeDir,name))
writeFileSync(join(out,'package.json'),JSON.stringify({name:'tally-v220-local',version:'2.2.0',type:'module',private:true,engines:{node:'24.x'}}))
const data=inventory(out),pin=hash(data)
writeFileSync(join(out,'integrity.json'),data,{flag:'wx'})
verify(out,pin)
console.log(JSON.stringify({pin,files:JSON.parse(data).files.length,platform:process.platform,arch:process.arch}))
