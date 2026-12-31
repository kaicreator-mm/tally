// Gate for the v2.2.0 production closure: new runtime entries, new package manifests, the root lock
// and the Web build. Historical v1/v2 sources stay in the tree untouched and serve as counterexamples.
import {existsSync,readdirSync,readFileSync} from 'node:fs'
import {isDeepStrictEqual} from 'node:util'
import {dirname,join,relative,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {CONSUMER as SDK_ID} from './sdk-check.mjs'

const here=resolve(dirname(fileURLToPath(import.meta.url)),'../..')
export const SDK=SDK_ID.sdk
const CORE_TGZ=/^file:.*\/kaicreator-domain-harness-0\.11\.11\.tgz$/
// 'root' = static import of the SDK package root only; 'none' = must not load the SDK at all.
export const SCOPE={'packages/tally-software-business/src':'none',
'packages/tally-model-business/src':'none',
'packages/tally-data-business/src':'none',
'packages/tally-research-business/src':'none',
'packages/tally-translation-business/src':'none',
'packages/tally-contracts/src':'none','packages/tally-engineering-business/src':'root',
  'apps/tally-host/src':'root','apps/tally-web/src':'none'}
const SOURCE=/\.(?:[cm]?[jt]sx?)$/
const CREDENTIAL=/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/
const CREDENTIAL_ENV=/\b(?:GH|GITHUB)_[A-Z_]*TOKEN\b/
const LOCAL_PATH=/(?:\b[A-Za-z]:\\\\?(?:Users|Documents and Settings)\\\\?|\/(?:home|Users)\/[A-Za-z0-9._-]+\/)/
const GO=/\bgo\s+(?:build|run|test|install|vet)\b|\bv15server\b|\b(?:cmd|internal)\/(?:server|worker|tally)\b|\w\.go\b/
const SPECIFIER=/(?:\bfrom|\bimport|\brequire|\bimport\.meta\.resolve)(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*)*(?:\((?:\s|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*)*)?(['"])([^'"]+)\1/g
const LOADER=/\b(?:import|require|import\.meta\.resolve)\s*\(\s*([^\s'")]+)/g

export function scanSource(text,sdk) {
  const findings=[]
  const add=(rule,detail)=>findings.push({rule,detail})
  for(const [, ,spec] of text.matchAll(SPECIFIER)) {
    // An escaped specifier is not a literal, reviewable SDK entry.
    if(spec.includes('\\'))add('OLD_OR_DEEP_IMPORT',spec)
    else if(spec.startsWith('@kaicreator/')&&spec!==SDK)add('OLD_OR_DEEP_IMPORT',spec)
    else if(spec===SDK&&sdk!=='root')add('SDK_NOT_ALLOWED',spec)
  }
  for(const [expr] of text.matchAll(LOADER))add('DYNAMIC_IMPORT',expr.slice(0,40))
  const first=(re,rule)=>{const m=text.match(re);if(m)add(rule,m[0].trim().slice(0,60))}
  first(CREDENTIAL,'CREDENTIAL');first(LOCAL_PATH,'LOCAL_PATH');first(GO,'LEGACY_GO')
  if(sdk!=='root')first(CREDENTIAL_ENV,'CREDENTIAL_ENV')
  return findings
}

function walk(dir) {
  return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(dir,e.name)):[join(dir,e.name)])
}

export function gate(root=here,{webDist=null}={}) {
  const findings=[]
  const read=p=>JSON.parse(readFileSync(join(root,p),'utf8'))
  for(const [dir,sdk] of Object.entries(SCOPE)) {
    const full=join(root,dir)
    if(!existsSync(full))continue
    for(const file of walk(full).sort()) {
      if(!SOURCE.test(file)||/\.test\.|[/\\](?:tests?|node_modules|dist)[/\\]/.test(file))continue
      for(const {rule,detail} of scanSource(readFileSync(file,'utf8'),sdk))
        findings.push({rule,file:file.replaceAll('\\','/').slice(root.length+1),detail})
    }
  }
  const manifest=read('package.json'),lock=read('package-lock.json')
  for(const field of ['dependencies','devDependencies','optionalDependencies','peerDependencies','workspaces'])
    if(manifest[field])findings.push({rule:'ROOT_DEPENDENCY',file:'package.json',detail:field})
  if(lock.lockfileVersion!==3)findings.push({rule:'ROOT_LOCK_VERSION',file:'package-lock.json'})
  if(!isDeepStrictEqual(lock.packages?.[''],{name:manifest.name,version:manifest.version,engines:manifest.engines}))
    findings.push({rule:'ROOT_LOCK_DRIFT',file:'package-lock.json'})
  if(manifest.engines?.node!=='24.x'||!/^\d+\.\d+\.\d+$/.test(manifest.engines?.npm??'')||manifest.packageManager!==`npm@${manifest.engines?.npm}`)
    findings.push({rule:'ROOT_TOOLCHAIN',file:'package.json'})
  for(const key of Object.keys(lock.packages??{}))
    if(key.includes('@kaicreator/'))findings.push({rule:'ROOT_LOCK_SDK',file:'package-lock.json',detail:key})
  for(const pkg of Object.keys(SCOPE).map(dir=>dir.replace(/\/src$/,''))) {
    if(!existsSync(join(root,pkg,'package.json')))continue
    const file=pkg+'/package.json',pkgJson=read(file),sdk=SCOPE[pkg+'/src']
    if(!pkgJson.scripts?.test)findings.push({rule:'PACKAGE_TEST_MISSING',file})
    let usesSdk=false
    for(const field of ['dependencies','devDependencies','optionalDependencies','peerDependencies'])
      for(const [name,range] of Object.entries(pkgJson[field]??{})) {
        if(!name.startsWith('@kaicreator/'))continue
        usesSdk=true
        if(name!==SDK||sdk!=='root'||field!=='dependencies'||!CORE_TGZ.test(range))
          findings.push({rule:'PACKAGE_DEPENDENCY',file,detail:`${field} ${name} ${range}`})
      }
    const lockFile=pkg+'/package-lock.json'
    if(existsSync(join(root,lockFile))) {
      const pkgLock=read(lockFile)
      if(pkgLock.lockfileVersion!==3)findings.push({rule:'PACKAGE_LOCK_VERSION',file:lockFile})
      // Only direct dependencies are judged. A package nested under the SDK is the SDK's own, such as its bundled xstate.
      for(const [key,entry] of Object.entries(pkgLock.packages??{}))
        if(key.startsWith('node_modules/@kaicreator/')&&!key.slice('node_modules/'.length).includes('node_modules/')
          &&(key!=='node_modules/'+SDK||sdk!=='root'||entry.version!==SDK_ID.version||entry.integrity!==SDK_ID.integrity))
          findings.push({rule:'PACKAGE_LOCK_SDK',file:lockFile,detail:key})
    } else if(usesSdk)findings.push({rule:'PACKAGE_LOCK_MISSING',file:lockFile})
  }
  if(webDist)findings.push(...checkWebDist(webDist,root))
  return {ok:!findings.length,findings}
}

// The built Web app is checked by what the bundler actually included, not by resolving manifests.
export function checkWebDist(dist,root=here) {
  const file=relative(root,dist).replaceAll('\\','/')||'.'
  const manifest=join(dist,'.vite','manifest.json')
  if(!existsSync(manifest))return [{rule:'WEB_MANIFEST_MISSING',file}]
  const chunks=walk(dist).filter(f=>/\.[cm]?js$/.test(f)).sort()
  const findings=chunks.length?[]:[{rule:'WEB_DIST_EMPTY',file}]
  for(const key of Object.keys(JSON.parse(readFileSync(manifest,'utf8'))))
    if(key.includes('@kaicreator/'))findings.push({rule:'WEB_CLOSURE_HAS_SDK',file,detail:key})
  for(const chunk of chunks) {
    const text=readFileSync(chunk,'utf8')
    const at=firstUnexemptSdkAt(text)
    if(at>=0)findings.push({rule:'WEB_BUNDLE_HAS_SDK',file:relative(root,chunk).replaceAll('\\','/'),detail:text.slice(Math.max(0,at-30),at+50)})
  }
  return findings
}

// Only element-catalog metadata literals (`package`, `skill`, and `entry` directly inside a `browser`
// object literal) may name an @kaicreator package id as display data. Imports, requires, from-specifiers,
// dynamic loaders and every other @kaicreator/ string are never exempted.
const META_PROP=/(?:\b(?:package|skill)|["'](?:package|skill)["'])\s*:\s*(["'])@kaicreator\/[^"']*\1/g
const BROWSER_OBJ=/(?:\bbrowser|["']browser["'])\s*:\s*\{[^{}]{0,4000}\}/g
const BROWSER_ENTRY=/(?:\bentry|["']entry["'])\s*:\s*(["'])@kaicreator\/[^"']*\1/g

export function firstUnexemptSdkAt(text) {
  const exempt=new Set()
  const collect=(re,base=0,spanText=null)=>{
    const s=spanText??text
    for(const m of s.matchAll(re)) {
      const local=m.index+m[0].indexOf('@kaicreator/')
      exempt.add(base+local)
    }
  }
  collect(META_PROP)
  for(const m of text.matchAll(BROWSER_OBJ)) {
    const start=m.index+m[0].indexOf('{')+1,body=m[0].slice(m[0].indexOf('{')+1,-1)
    collect(BROWSER_ENTRY,start,body)
  }
  for(let at=text.indexOf('@kaicreator/');at>=0;at=text.indexOf('@kaicreator/',at+11))
    if(!exempt.has(at))return at
  return -1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args=process.argv.slice(2),at=args.indexOf('--web-dist')
  const webDist=at<0?null:args[at+1]
  if(args.filter((a,i)=>a!=='--web-dist'&&i!==at&&i!==at+1).length||(at>=0&&!webDist)) {
    console.error('usage: node runtime-gate.mjs [--web-dist <built web directory>]')
    process.exitCode=2
  } else {
    const result=gate(here,{webDist:webDist?resolve(webDist):null})
    console.log(JSON.stringify(result))
    process.exitCode=result.ok?0:1
  }
}
