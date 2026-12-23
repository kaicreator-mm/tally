import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {mkdirSync,rmSync,readFileSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

process.setMaxListeners(50)
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..')
const web=join(root,'apps','tally-web')
const require=createRequire(join(web,'package.json'))
const toolchain=['esbuild','react','react-dom/server'].every(pkg=>{try{require.resolve(pkg);return true}catch{return false}})
const skip=toolchain?false:'needs esbuild+react toolchain'
async function render(props){
 const {buildSync}=require('esbuild')
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
 const dir=join(web,'node_modules','.cache','ui-fix-settings-w02')
 const outfile=join(dir,'settings-'+Math.random().toString(36).slice(2)+'.mjs')
 mkdirSync(dir,{recursive:true})
 process.on('exit',()=>{try{rmSync(dir,{recursive:true,force:true})}catch{/* best effort */}})
 buildSync({entryPoints:[join(web,'src/features/v220/settings/Settings.tsx')],outfile,bundle:true,format:'esm',platform:'node',
  jsx:'automatic',external:['react','react/jsx-runtime','react-dom','react-dom/server'],logLevel:'silent'})
 const mod=await import(pathToFileURL(outfile).href)
 return renderToStaticMarkup(React.createElement(mod.Settings,props))
}

const projectId='orders'
const profiles=['LLM','Agent','CI','GitHub','SDK'].map(kind=>kind==='LLM'
 ?{projectId,kind,alias:'deepseek',url:'https://api.deepseek.com',model:'deepseek-flash',revision:2,hasKey:true,keySource:'user'}
 :{projectId,kind,alias:kind==='CI'?'.woodpecker.yml':'local',address:kind==='CI'?'ci.example.test':'localhost',
  port:kind==='CI'?8443:8100,policy:'PIN',credential:'host',revision:2})
const cli=[
 {id:'git',available:true,version:'2.52.0'},
 {id:'gh',available:true,version:'2.100.0'},
 {id:'codex',available:false,error:'CLI_UNAVAILABLE',path:'C:\\private\\codex.exe'},
 {id:'zcode',available:true,version:'1.4.2'}
]
const ports={probe:async x=>x,save:async x=>x,preferences:async()=>{},rotate:async()=>{},bindRepository:async()=>{},back:()=>{},reload:()=>{}}
const base={projectId,subject:'account-1',lang:'zh-CN',profiles,ports,background:'system',agentConcurrency:3,
 project:{name:'Orders',repository:'org/orders',access:'write'},cli,accountName:'alice'}

test('settings renders meaningful LLM, Agent, CI, GitHub, SDK and System sections',{skip},async()=>{
 const llm=await render({...base,initialKind:'LLM'})
 assert.match(llm,/LLM 直连/)
 assert.match(llm,/模型请求由本机直连/)
 assert.match(llm,/<legend>LLM · r2<\/legend>/)
 assert.match(llm,/<label>名称<input/)
 assert.match(llm,/完整 URL<input/)
 assert.match(llm,/模型 ID<input/)
 assert.match(llm,/API 密钥（仅写入）<input type="password"/)
 assert.equal(llm.includes('>主机<'),false)
 assert.equal(llm.includes('>端口<'),false)
 assert.equal(llm.includes('凭据来源'),false)
 assert.equal(llm.includes('默认策略'),false)
 assert.match(llm,/>检查连接<\/button>/)
 assert.match(llm,/>保存<\/button>/)
 assert.match(llm,/密钥已保存在本机。/)

 const agent=await render({...base,initialKind:'Agent'})
 assert.match(agent,/Agent CLI/)
 assert.match(agent,/最大并发任务数/)
 for(const n of [1,2,3,4,5,6])assert.match(agent,new RegExp(`<option value="${n}"(?: selected="")?>${n}</option>`))
 assert.match(agent,/本地 CLI 清单/)
 assert.match(agent,/<td>git<\/td><td>可用<\/td><td>2\.52\.0<\/td>/)
 assert.match(agent,/<td>gh<\/td><td>可用<\/td><td>2\.100\.0<\/td>/)
 assert.match(agent,/<td>codex<\/td><td>CLI_UNAVAILABLE<\/td><td>—<\/td>/)
 assert.match(agent,/<td>zcode<\/td><td>可用<\/td><td>1\.4\.2<\/td>/)
 assert.equal(agent.includes('private'),false)
 assert.match(agent,/<legend>Agent · r2<\/legend>/)

 const ci=await render({...base,initialKind:'CI'})
 assert.match(ci,/CI 服务<\/dt><dd>Woodpecker/)
 assert.match(ci,/服务地址<\/dt><dd>ci\.example\.test:8443/)
 assert.match(ci,/流水线文件<\/dt><dd>\.woodpecker\.yml/)
 assert.match(ci,/启用状态<\/dt><dd>已启用/)
 assert.match(ci,/流水线文件<input/)
 assert.match(ci,/服务地址<input/)
 assert.match(ci,/<legend>CI · r2<\/legend>/)
 assert.match(ci,/>检查连接<\/button>/)
 assert.match(ci,/>保存<\/button>/)

 const github=await render({...base,initialKind:'GitHub'})
 assert.match(github,/GitHub 仓库<\/dt><dd>org\/orders/)
 assert.match(github,/设备认证<\/dt><dd>未连接/)
 assert.match(github,/不模拟设备授权/)
 assert.match(github,/不执行任意命令/)
 assert.equal(/已认证|已授权/.test(github),false)
 assert.match(github,/<td>gh<\/td><td>可用<\/td><td>2\.100\.0<\/td>/)
 assert.match(github,/href="#\/projects\?projectId=orders"/)
 assert.match(github,/>保存仓库<\/button>/)

 const sdk=await render({...base,initialKind:'SDK'})
 assert.match(sdk,/SDK 项目/)
 assert.match(sdk,/Domain Harness SDK/)
 assert.match(sdk,/@kaicreator\/domain-harness/)
 assert.match(sdk,/0\.11\.11/)
 assert.match(sdk,/5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3/)
 assert.match(sdk,/57c883bbc16da77fe1ca3dbe647b908c3766f81c74f55165811675e66d8b0b60/)
 assert.match(sdk,/sha512-mr\+zV53uoW/)
 assert.match(sdk,/href="#\/projects\?projectId=orders"/)
 assert.match(sdk,/href="#\/components\?projectId=orders"/)

 const system=await render({...base,initialKind:'System'})
 assert.match(system,/系统账户/)
 assert.match(system,/账号<\/dt><dd>alice/)
 assert.match(system,/账户标识<\/dt><dd>account-1/)
 assert.match(system,/个人设置/)
 assert.match(system,/name="language"/)
 assert.match(system,/name="agentConcurrency"/)
 assert.match(system,/name="old"/)
 assert.match(system,/name="next"/)

 const english=await render({...base,lang:'en',initialKind:'Agent'})
 assert.match(english,/Agent CLI/)
 assert.match(english,/Max concurrent tasks/)
 assert.match(english,/Local CLI inventory/)
 assert.match(english,/Available/)
 assert.match(english,/CLI_UNAVAILABLE/)
})

test('local-only and no-project settings keep every section visible with honest repair states',{skip},async()=>{
 const localOnly={...base,profiles:[],localOnly:true}
 // The LLM section is the host's own provider: even a local-only composition keeps it configurable
 // from the revision-0 draft, while the other kinds stay honestly unconfigured.
 const localLlm=await render({...localOnly,initialKind:'LLM'})
 assert.match(localLlm,/<fieldset><legend>LLM · r0<\/legend>/)
 assert.match(localLlm,/未配置密钥。/)
 assert.match(localLlm,/填写名称、服务主机上的 https 完整 URL 与模型 ID 后，才能检查或保存。/)
 assert.equal(localLlm.includes('本分组无法读取或保存配置'),false)
 for(const kind of ['Agent','CI','GitHub','SDK']){
  const html=await render({...localOnly,initialKind:kind})
  assert.match(html,/项目配置服务未连接（local-only）/)
  assert.match(html,new RegExp(`<fieldset disabled=""><legend>${kind} · 未配置<\\/legend>`))
  assert.match(html,/本分组无法读取或保存配置/)
  assert.equal(/已保存/.test(html),false)
 }
 const localAgent=await render({...localOnly,initialKind:'Agent'})
 assert.match(localAgent,/本地 CLI 清单/)
 assert.match(localAgent,/CLI_UNAVAILABLE/)
 const localSdk=await render({...localOnly,initialKind:'SDK'})
 assert.match(localSdk,/0\.11\.11/)
 assert.match(localSdk,/href="#\/projects\?projectId=orders"/)
 assert.match(localSdk,/href="#\/components\?projectId=orders"/)

 const noProject={...base,projectId:'',profiles:[],project:undefined}
 for(const kind of ['LLM','Agent','CI','GitHub','SDK']){
  const html=await render({...noProject,initialKind:kind})
  assert.match(html,/未选择项目。项目配置字段在选择项目前不可用/)
  assert.match(html,new RegExp(`<fieldset disabled=""><legend>${kind} · 请先选择项目<\\/legend>`))
  assert.match(html,/请先选择项目后再读取或保存该项目配置/)
  assert.equal(/已保存/.test(html),false)
 }
 const noAgent=await render({...noProject,initialKind:'Agent'})
 assert.match(noAgent,/本地 CLI 清单/)
 assert.match(noAgent,/最大并发任务数/)
 const noCi=await render({...noProject,initialKind:'CI'})
 assert.match(noCi,/服务地址<\/dt><dd>未配置/)
 assert.match(noCi,/流水线文件<\/dt><dd>未配置/)
 assert.match(noCi,/启用状态<\/dt><dd>未配置/)
 const noGithub=await render({...noProject,initialKind:'GitHub'})
 assert.match(noGithub,/GitHub 仓库<\/dt><dd>未绑定/)
 assert.match(noGithub,/设备认证<\/dt><dd>未连接/)
 assert.match(noGithub,/href="#\/projects"/)
 assert.match(noGithub,/<button type="submit" disabled="">保存仓库<\/button>/)
 const noSdk=await render({...noProject,initialKind:'SDK'})
 assert.match(noSdk,/0\.11\.11/)
 assert.match(noSdk,/href="#\/projects"/)
 assert.match(noSdk,/href="#\/components"/)
 const noSystem=await render({...noProject,initialKind:'System'})
 assert.match(noSystem,/系统账户/)
 assert.match(noSystem,/name="language"/)
})

test('SDK information matches the actual host lock and vendored core digest',async()=>{
 const {sdkInfo}=await import('../../../../apps/tally-web/src/features/v220/settings/index.ts')
 const lockPath=join(root,'apps','tally-host','package-lock.json')
 const corePath=join(root,'apps','tally-host','dist','vendor','kaicreator-domain-harness-0.11.11.tgz')
 const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex')
 assert.equal(sdkInfo.version,'0.11.11')
 assert.equal(sha(corePath),sdkInfo.coreDigest)
 assert.equal(sha(lockPath),sdkInfo.lockDigest)
 const lock=JSON.parse(readFileSync(lockPath,'utf8'))
 assert.equal(sdkInfo.packageName,'@kaicreator/domain-harness')
 const entry=lock.packages['node_modules/'+sdkInfo.packageName]
 assert.equal(entry.version,sdkInfo.version)
 assert.equal(entry.integrity,sdkInfo.integrity)
 assert.equal(entry.resolved,sdkInfo.resolved)
})
