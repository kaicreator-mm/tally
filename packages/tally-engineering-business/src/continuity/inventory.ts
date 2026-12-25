// R8.1 C01 read-only directory inventory and onboarding preview.
// Pure domain functions over an injected read-only reader, plus a strictly read-only node:fs reader
// confined to one verified workspace root (no symlinks followed, no filesystem root, bounded walk).
// Commands and repo text found here are data only: nothing discovered is ever executed, and candidates
// are proposals without TaskKeys or execution authorization.
import {createHash} from 'node:crypto'
import {readdirSync,realpathSync,statSync,lstatSync,openSync,readSync,closeSync} from 'node:fs'
import {resolve,parse,isAbsolute,sep} from 'node:path'
import type {Id} from '../../../tally-contracts/src/values.ts'
import {parseScope,parseProposal} from '../../../tally-contracts/src/continuity/index.ts'
import type {Scope,Anchor,Proposal} from '../../../tally-contracts/src/continuity/index.ts'
import {sanitizeExcerptField} from './material-brief.ts'

export type InventoryEntry={name:string,kind:'file'|'dir'|'symlink'|'other'}
export type InventoryReader={
  list(relativeDir:string):InventoryEntry[]
  readText(relativePath:string):string|null
}
export type InventoryOptions={
  maxDepth?:number
  maxEntries?:number
  maxFileBytes?:number
  maxDocs?:number
  maxCandidates?:number
}
export type InventoryDocument={path:string,kind:'readme'|'agents'|'contributing'|'guide',title:string|null,bytes:number}
export type InventoryCommandEntry={kind:'build'|'test',name:string,command:string,source:string}
export type AdsCapability={
  present:boolean
  version:string|null
  repository:string|null
  revision:string|null
  source:string|null
  capabilities:string[]
  gaps:string[]
}
export type InventoryCandidate={
  candidateId:string
  title:string
  sourcePath:string
  kind:'task-doc'|'tasks-json'|'readme-item'
  ref:string|null
  repoId:string
  executable:false
  excerpt?:string
  line?:number
}
export type DirectoryInventory={
  schemaVersion:1
  rootAlias:string
  repoId:string
  ref:string
  docs:InventoryDocument[]
  buildEntries:InventoryCommandEntry[]
  testEntries:InventoryCommandEntry[]
  manifests:string[]
  directories:string[]
  ads:AdsCapability
  gaps:string[]
  candidates:InventoryCandidate[]
  stats:{filesRead:number,bytesRead:number,entriesSeen:number,truncated:boolean}
}
export type OnboardingPreview={
  schemaVersion:1
  scope:Scope
  inventory:DirectoryInventory
  candidates:InventoryCandidate[]
  ads:AdsCapability
  gaps:string[]
  hasAds:boolean
  proposal:Proposal|null
}
export type OnboardingPreviewError={code:string,path:string}
export type OnboardingPreviewResult={ok:true,value:OnboardingPreview}|{ok:false,error:OnboardingPreviewError}

const SKIP_DIRS=new Set(['.git','node_modules','dist','build','target','.next','coverage','.venv','__pycache__','.cache'])
const MANIFESTS=new Set(['package.json','pnpm-workspace.yaml','go.mod','Cargo.toml','pyproject.toml','Makefile','makefile','tsconfig.json','pom.xml','build.gradle'])
const MAX_FS_READ=256*1024

function cleanLine(s:string,max:number):string{
  return s.replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max)
}
function markdownTitle(text:string|null):string|null{
  if(text===null)return null
  const m=/^#\s+([^\n#][^\n]*)$/m.exec(text)
  if(!m||!m[1])return null
  const t=cleanLine(m[1],200)
  return t||null
}
function sha256(text:string):string{
  return createHash('sha256').update(text).digest('hex')
}
function safeRelPath(p:string,allowRoot:boolean):boolean{
  if(typeof p!=='string'||p.includes('\\')||p.includes('://')||p.startsWith('/')||/^[A-Za-z]:/.test(p))return false
  if(p===''||p==='.')return allowRoot
  return p.split('/').every(part=>part!==''&&part!=='.'&&part!=='..')&&p.length<=512
}
function insideRoot(root:string,full:string):boolean{
  const normRoot=process.platform==='win32'?root.toLowerCase():root
  const normFull=process.platform==='win32'?full.toLowerCase():full
  return normFull===normRoot||normFull.startsWith(normRoot+sep)
}

// Pure inventory computation over an injected reader. File text is sliced to maxFileBytes before parsing.
export function inventoryFromReader(
  reader:InventoryReader,
  context:{repoId:string,rootAlias:string,ref?:string},
  options:InventoryOptions={},
):DirectoryInventory{
  const maxDepth=options.maxDepth??4,maxEntries=options.maxEntries??3000,maxFileBytes=options.maxFileBytes??65536
  const maxDocs=options.maxDocs??60,maxCandidates=options.maxCandidates??200
  const {repoId,rootAlias}=context
  const docs:InventoryDocument[]=[],buildEntries:InventoryCommandEntry[]=[],testEntries:InventoryCommandEntry[]=[]
  const manifests:string[]=[],directories:string[]=[],candidates:InventoryCandidate[]=[],gaps:string[]=[]
  const buildSeen=new Set<string>(),testSeen=new Set<string>()
  let filesRead=0,bytesRead=0,entriesSeen=0,truncated=false
  const readBounded=(rel:string):string|null=>{
    try{
      const text=reader.readText(rel)
      if(text===null||text===undefined)return null
      filesRead++
      bytesRead+=Math.min(Buffer.byteLength(text,'utf8'),maxFileBytes)
      return text.slice(0,maxFileBytes)
    }catch{return null}
  }
  const addBuild=(name:string,command:string,source:string)=>{
    if(!command.trim()||command.length>1000||buildSeen.has(command))return
    buildSeen.add(command)
    buildEntries.push({kind:'build',name,command,source})
  }
  const addTest=(name:string,command:string,source:string)=>{
    if(!command.trim()||command.length>1000||testSeen.has(command))return
    testSeen.add(command)
    testEntries.push({kind:'test',name,command,source})
  }
  const candidateKeys=new Set<string>()
  const addCandidate=(title:string,sourcePath:string,kind:InventoryCandidate['kind'],ref:string|null,key:string,extra?:{excerpt?:string,line?:number}):void=>{
    if(candidates.length>=maxCandidates)return
    const candidateId='cand-'+sha256(repoId+'\0'+sourcePath+'\0'+key).slice(0,24)
    if(candidateKeys.has(candidateId))return
    candidateKeys.add(candidateId)
    const clean=cleanLine(title,200)||sourcePath
    candidates.push({
      candidateId,title:clean,sourcePath,kind,ref,repoId,executable:false,
      ...(extra?.excerpt?{excerpt:extra.excerpt}:{}),...(extra?.line?{line:extra.line}:{}),
    })
  }
  const extractReadmeCandidates=(text:string,sourcePath:string):void=>{
    const lines=text.split(/\r?\n/).slice(0,4000)
    let count=0
    for(let i=0;i<lines.length&&count<50;i++){
      const raw=lines[i]
      if(!raw)continue
      const mc=/^\s{0,4}(?:[-*+]|\d+[.)])\s+\[ \]\s+(\S.*)$/.exec(raw)
      const mt=/^\s{0,4}(?:[-*+]|\d+[.)])\s+(?:TODO|FIXME|未完成|待完成|待办)\s*[:：]?\s+(\S.*)$/i.exec(raw)
      const picked=mc?.[1]??mt?.[1]
      if(!picked)continue
      const itemText=cleanLine(picked,200).replace(/<!--.*?-->/g,' ').replace(/\s+/g,' ').trim()
      if(itemText.length<2)continue
      const excerpt=sanitizeExcerptField(itemText,240)||itemText.slice(0,120)
      const title=sanitizeExcerptField(itemText,120)||itemText.slice(0,80)
      addCandidate(title,sourcePath,'readme-item',null,'readme:'+itemText,{excerpt,line:i+1})
      count++
    }
  }

  // Directory walk (breadth-first, bounded, never enters SKIP_DIRS or symlink entries).
  const queue:string[]=['']
  while(queue.length>0){
    const relDir=queue.shift() as string
    let entries:InventoryEntry[]=[]
    try{entries=reader.list(relDir)}catch{gaps.push('DIR_UNREADABLE:'+(relDir||'.'));continue}
    const sorted=[...entries].sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)
    for(const entry of sorted){
      if(entriesSeen>=maxEntries){truncated=true;break}
      entriesSeen++
      const name=entry.name
      if(!name||name==='.'||name==='..'||/[\\/\x00]/.test(name))continue
      const child=relDir?relDir+'/'+name:name
      if(entry.kind==='dir'&&!SKIP_DIRS.has(name)){
        if(relDir==='')directories.push(name)
        const depth=child.split('/').length
        if(depth<maxDepth)queue.push(child)
      }
      if(entry.kind!=='file')continue
      const lower=name.toLowerCase()
      const atRoot=relDir===''
      if(atRoot&&MANIFESTS.has(name))manifests.push(name)
      // Docs and entry manifests: read directly, never render or execute content.
      const isReadme=lower.startsWith('readme')&&(lower==='readme'||/\.(md|markdown|txt)$/.test(lower))
      const isAgents=atRoot&&(lower==='agents.md'||lower==='agent.md'||lower==='claude.md')
      const isContrib=atRoot&&lower.startsWith('contributing')
      const isGuideDir=relDir==='docs'&&lower.endsWith('.md')&&lower!=='readme.md'
      if(docs.length<maxDocs&&(isReadme||isAgents||isContrib||isGuideDir)){
        const text=readBounded(child)
        docs.push({path:child,kind:isReadme?'readme':isAgents?'agents':isContrib?'contributing':'guide',
          title:markdownTitle(text),bytes:text===null?0:Buffer.byteLength(text,'utf8')})
        if(isReadme&&text)extractReadmeCandidates(text,child)
      }
      if((relDir==='tasks'||relDir==='docs/tasks'||relDir.endsWith('/tasks'))&&lower.endsWith('.md')){
        const text=readBounded(child)
        addCandidate(markdownTitle(text)??name.replace(/\.md$/i,''),child,'task-doc',null,name)
      }
      if(name==='tasks.json'&&(atRoot||relDir.startsWith('docs')||relDir==='tasks')){
        const text=readBounded(child)
        if(text!==null){
          try{
            const parsed:unknown=JSON.parse(text)
            const nodes=Array.isArray(parsed)?parsed:
              (parsed!==null&&typeof parsed==='object'&&Array.isArray((parsed as {nodes?:unknown}).nodes)?(parsed as {nodes:unknown[]}).nodes:[])
            nodes.slice(0,maxCandidates).forEach((node,index)=>{
              if(candidates.length>=maxCandidates)return
              if(node===null||typeof node!=='object')return
              const rec=node as Record<string,unknown>
              const title=typeof rec.title==='string'?rec.title:typeof rec.name==='string'?rec.name:null
              if(!title)return
              const key=rec.id!==undefined&&rec.id!==null?String(rec.id):String(index)
              addCandidate(title,child,'tasks-json',rec.id!==undefined&&rec.id!==null?String(rec.id):null,key)
            })
          }catch{gaps.push('TASKS_JSON_INVALID:'+child)}
        }
      }
    }
  }

  // Root package.json scripts (data only).
  if(manifests.includes('package.json')||readExists(reader,'package.json')){
    const text=readBounded('package.json')
    if(text!==null){
      try{
        const pkg:unknown=JSON.parse(text)
        if(pkg===null||typeof pkg!=='object')gaps.push('PACKAGE_JSON_INVALID')
        else{
          const scripts=(pkg as {scripts?:unknown}).scripts
          if(scripts!==null&&typeof scripts==='object'&&!Array.isArray(scripts)){
            const s=scripts as Record<string,unknown>
            for(const key of ['build','compile']){
              if(typeof s[key]==='string')addBuild(key,s[key] as string,'package.json#scripts.'+key)
            }
            const testKeys=Object.keys(s).filter(k=>k==='test'||k.startsWith('test:')).sort().slice(0,8)
            for(const key of testKeys)if(typeof s[key]==='string')addTest(key,s[key] as string,'package.json#scripts.'+key)
          }
        }
      }catch{gaps.push('PACKAGE_JSON_INVALID')}
    }
  }
  // Makefile explicit build/test targets.
  if(manifests.includes('Makefile')||manifests.includes('makefile')){
    const file=manifests.includes('Makefile')?'Makefile':'makefile'
    const text=readBounded(file)
    if(text!==null){
      for(const line of text.split(/\r?\n/).slice(0,2000)){
        const m=/^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*:(?!=)/.exec(line)
        if(!m||!m[1])continue
        const target=m[1]
        if(target==='build'||target==='compile')addBuild(target,'make '+target,file+'#'+target)
        if(target==='test'||target.startsWith('test-'))addTest(target,'make '+target,file+'#'+target)
      }
    }
  }
  // Language toolchain entry points from root manifests.
  if(manifests.includes('go.mod')||readExists(reader,'go.mod')){
    addBuild('go',['go','build','./...'].join(' '),'go.mod')
    addTest('go',['go','test','./...'].join(' '),'go.mod')
  }
  if(manifests.includes('Cargo.toml')||readExists(reader,'Cargo.toml')){
    addBuild('cargo','cargo build','Cargo.toml')
    addTest('cargo','cargo test','Cargo.toml')
  }
  if(manifests.includes('pyproject.toml'))addTest('pytest','pytest','pyproject.toml')

  // ADS capability detection (reads known files directly; no ADS never blocks preview).
  const adsVersionRaw=readBounded('.dev-standard/VERSION')
  const overridesRaw=readBounded('.dev-standard/PROJECT_OVERRIDES.md')
  const adsFields:Record<string,string>={}
  if(adsVersionRaw!==null){
    for(const line of adsVersionRaw.split(/\r?\n/)){
      const m=/^([A-Za-z0-9_.-]+)=(.*)$/.exec(line.trim())
      if(m&&m[1]&&m[2]!==undefined)adsFields[m[1]]=m[2].trim()
    }
  }
  const adsPresent=adsVersionRaw!==null||overridesRaw!==null
  const adsVersion=adsFields['version']?cleanLine(adsFields['version'],64):null
  const ads:AdsCapability={
    present:adsPresent,version:adsVersion||null,
    repository:adsFields['repository']?cleanLine(adsFields['repository'],200):null,
    revision:adsFields['revision']?cleanLine(adsFields['revision'],128):null,
    source:adsVersionRaw!==null?'.dev-standard/VERSION':overridesRaw!==null?'.dev-standard/PROJECT_OVERRIDES.md':null,
    capabilities:[...(adsVersion?'VERSION_PIN':[]),...(overridesRaw!==null?['PROJECT_OVERRIDES']:[])],
    gaps:[...(!adsPresent?['ADS_NOT_PRESENT']:[]),...(adsPresent&&!adsVersion?['ADS_VERSION_UNREADABLE']:[]),
      ...(adsPresent&&overridesRaw===null?['ADS_OVERRIDES_MISSING']:[])],
  }

  const allGaps=[...new Set([
    ...gaps,
    ...ads.gaps.filter(g=>g==='ADS_NOT_PRESENT'),
    ...(docs.some(d=>d.kind==='readme')?[]:['README_MISSING']),
    ...(buildEntries.length>0?[]:['BUILD_ENTRY_MISSING']),
    ...(testEntries.length>0?[]:['TEST_ENTRY_MISSING']),
    ...(truncated?['INVENTORY_TRUNCATED']:[]),
  ])]

  return {
    schemaVersion:1,rootAlias,repoId,ref:context.ref??'',docs,buildEntries,testEntries,manifests:manifests.sort(),directories:directories.sort(),
    ads,gaps:allGaps,candidates,stats:{filesRead,bytesRead,entriesSeen,truncated},
  }
}

function readExists(reader:InventoryReader,rel:string):boolean{
  try{return reader.readText(rel)!==null}catch{return false}
}

// Dedupe only by (repoId, candidateId): identical titles in different repositories are never merged.
export function mergeInventoryCandidates(groups:readonly (readonly InventoryCandidate[])[]):InventoryCandidate[]{
  const seen=new Set<string>(),out:InventoryCandidate[]=[]
  for(const group of groups){
    for(const c of group){
      const key=c.repoId+'\0'+c.candidateId
      if(seen.has(key))continue
      seen.add(key)
      out.push(c)
    }
  }
  return out
}

export function previewInventory(input:{
  scope:Scope
  inventory:DirectoryInventory
  anchor?:Anchor
  expiresAt?:string
  policyVersion?:string
  knownVersions?:readonly string[]
}):OnboardingPreviewResult{
  const parsed=parseScope(input.scope)
  if(!parsed.ok)return {ok:false,error:{code:'INVALID_SCOPE',path:parsed.error.path}}
  const scope=parsed.value
  if(input.knownVersions&&!input.knownVersions.includes(scope.versionId))
    return {ok:false,error:{code:'UNKNOWN_VERSION',path:'versionId'}}
  if(input.inventory.repoId!==scope.repoId)
    return {ok:false,error:{code:'REPOSITORY_OUT_OF_SCOPE',path:'repoId'}}
  const candidates=mergeInventoryCandidates([input.inventory.candidates.filter(c=>c.repoId===scope.repoId)])
  const gaps=[...new Set([...input.inventory.gaps,...(input.inventory.ads.present?[]:['ADS_NOT_PRESENT'])])]
  let proposal:Proposal|null=null
  if(input.anchor){
    const sourceDigest=sha256(JSON.stringify({
      projectId:scope.projectId,versionId:scope.versionId,repoId:scope.repoId,ref:scope.ref,
      candidates:candidates.map(c=>[c.candidateId,c.sourcePath]),gaps,
    }))
    const expiresAt=input.expiresAt??new Date(Date.parse(input.anchor.observedAt)+15*60*1000).toISOString()
    const candidate:Proposal={
      previewId:('pv-'+sourceDigest.slice(0,24)) as Id,scope,anchor:input.anchor,expectedRevision:input.anchor.revision,
      sourceDigest,policyVersion:(input.policyVersion??'r8.1-c01') as Id,matches:[],unmatched:[],conflicts:[],
      gaps:gaps.map(g=>g as Id),
      next:candidates.slice(0,50).map(c=>({action:'review-candidate' as Id,label:(c.title||c.candidateId).slice(0,200),
        href:'#/project-import?candidate='+encodeURIComponent(c.candidateId)})),
      expiresAt,
    }
    const checked=parseProposal(candidate)
    if(!checked.ok)return {ok:false,error:{code:'INVALID_PROPOSAL',path:checked.error.path}}
    proposal=checked.value
  }
  return {
    ok:true,
    value:{schemaVersion:1,scope,inventory:input.inventory,candidates,ads:input.inventory.ads,gaps,hasAds:input.inventory.ads.present,proposal},
  }
}

// Strictly read-only filesystem reader rooted at one existing directory. Never follows symlinks or junctions
// outside the root (or into them at all during listing/reading) and refuses filesystem/drive roots.
export function createNodeInventoryReader(rootPath:string):InventoryReader{
  let realRoot:string
  try{
    if(!isAbsolute(rootPath))throw new Error('not absolute')
    realRoot=realpathSync.native(rootPath)
    const st=statSync(realRoot)
    if(!st.isDirectory()||parse(realRoot).root===realRoot)throw new Error('bad root')
  }catch{
    throw new Error('WORKSPACE_ROOT_REFUSED')
  }
  const fullPath=(rel:string):string|null=>{
    if(!safeRelPath(rel,false))return null
    const full=resolve(realRoot,rel)
    return insideRoot(realRoot,full)?full:null
  }
  return {
    list(relDir:string):InventoryEntry[]{
      const rel=relDir===''||relDir==='.'?'':relDir
      if(rel===''){
        // Root itself is already verified as realRoot.
      }else{
        const full=fullPath(rel)
        if(!full)return []
        try{if(lstatSync(full).isSymbolicLink())return []}catch{return []}
      }
      const target=rel===''?realRoot:(fullPath(rel) as string)
      try{
        const real=realpathSync.native(target)
        if(!insideRoot(realRoot,real))return []
        const dirents=readdirSync(real,{withFileTypes:true})
        return dirents.map(d=>({
          name:d.name,
          kind:d.isSymbolicLink()?'symlink':d.isDirectory()?'dir':d.isFile()?'file':'other',
        })) as InventoryEntry[]
      }catch{return []}
    },
    readText(rel:string):string|null{
      const full=fullPath(rel)
      if(!full)return null
      let fd:number|undefined
      try{
        const lst=lstatSync(full)
        if(!lst.isFile()||lst.isSymbolicLink())return null
        const real=realpathSync.native(full)
        if(!insideRoot(realRoot,real))return null
        const size=Math.min(statSync(real).size,MAX_FS_READ)
        if(size<=0)return ''
        const buf=Buffer.alloc(size)
        fd=openSync(real,'r')
        const n=readSync(fd,buf,0,size,0)
        return buf.subarray(0,n).toString('utf8')
      }catch{return null}
      finally{if(fd!==undefined){try{closeSync(fd)}catch{/* ignore */}}}
    },
  }
}

export function inventoryDirectory(
  rootPath:string,
  context:{repoId:string,rootAlias?:string,ref?:string},
  options:InventoryOptions={},
):DirectoryInventory{
  const reader=createNodeInventoryReader(rootPath)
  return inventoryFromReader(reader,{repoId:context.repoId,rootAlias:context.rootAlias??context.repoId,...(context.ref!==undefined?{ref:context.ref}:{})},options)
}
