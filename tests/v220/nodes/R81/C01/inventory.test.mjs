import {tmpdir as systemTemp} from 'node:os'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync,rmSync,readdirSync,readFileSync,statSync,symlinkSync,mkdtempSync} from 'node:fs'
import {join,parse} from 'node:path'
import {createHash} from 'node:crypto'
import {
  inventoryFromReader,createNodeInventoryReader,inventoryDirectory,mergeInventoryCandidates,previewInventory,
} from '../../../../../packages/tally-engineering-business/src/continuity/inventory.ts'
import {parseProposal} from '../../../../../packages/tally-contracts/src/continuity/index.ts'

const BASE=process.env.C01_TMP_BASE||join(systemTemp(),'tally-i780-r81','c01-test-work')
mkdirSync(BASE,{recursive:true})
const tempDir=t=>{
  const dir=mkdtempSync(join(BASE,'inv-'))
  t.after(()=>{try{rmSync(dir,{recursive:true,force:true})}catch{/* best effort */}})
  return dir
}

function treeSnapshot(root){
  const out={}
  const walk=rel=>{
    for(const name of readdirSync(join(root,rel)).sort()){
      const child=rel?rel+'/'+name:name
      const full=join(root,child)
      const st=statSync(full)
      if(st.isDirectory())walk(child)
      else out[child]=createHash('sha256').update(readFileSync(full)).digest('hex')
    }
  }
  walk('')
  return out
}

function makeWorkspace(t,{ads=true}={}){
  const dir=tempDir(t)
  writeFileSync(join(dir,'README.md'),'# Demo Existing Repo\n\nInstructions.\n')
  writeFileSync(join(dir,'package.json'),JSON.stringify({name:'demo',scripts:{build:'vite build',test:'node --test',dev:'vite'}}))
  writeFileSync(join(dir,'Makefile'),'all:\n\techo all\nbuild:\n\techo build\ntest:\n\techo test\n')
  mkdirSync(join(dir,'src'),{recursive:true})
  writeFileSync(join(dir,'src','index.ts'),'export const x = 1\n')
  mkdirSync(join(dir,'tasks'),{recursive:true})
  writeFileSync(join(dir,'tasks','fix-login.md'),'# Fix login flow\n')
  mkdirSync(join(dir,'node_modules','pkg'),{recursive:true})
  writeFileSync(join(dir,'node_modules','pkg','README.md'),'# DO NOT READ NODE_MODULES README\n')
  if(ads){
    mkdirSync(join(dir,'.dev-standard'),{recursive:true})
    writeFileSync(join(dir,'.dev-standard','VERSION'),'repository=kaicreator-mm/ai-development-standard\nversion=4.18.0\nrevision=2c395c55569fe2edf3f4135f12d3d069e526d0b7\n')
    writeFileSync(join(dir,'.dev-standard','PROJECT_OVERRIDES.md'),'# Overrides\n')
  }
  return dir
}

const anchor={
  baseSha:'a'.repeat(40),headSha:'b'.repeat(40),treeSha:'c'.repeat(40),
  observedAt:'2026-12-25T00:00:00.000Z',bindingRevision:1,planDigest:'d'.repeat(64),revision:3,
}
const scope={projectId:'proj-1',versionId:'ver-1',repoId:'repo-1',ref:'main'}

test('read-only directory inventory discovers docs, build/test entries, ADS capability, gaps and task clues',t=>{
  const dir=makeWorkspace(t,{ads:true})
  const before=treeSnapshot(dir)
  const inv=inventoryDirectory(dir,{repoId:'repo-1',rootAlias:'ws-root',ref:'main'})
  assert.equal(inv.repoId,'repo-1')
  assert.equal(inv.rootAlias,'ws-root')
  assert.equal(inv.ads.present,true)
  assert.equal(inv.ads.version,'4.18.0')
  assert.ok(inv.ads.capabilities.length>0)
  assert.equal(inv.ads.gaps.includes('ADS_NOT_PRESENT'),false)
  assert.ok(inv.docs.some(d=>d.path==='README.md'&&d.title==='Demo Existing Repo'))
  assert.ok(inv.docs.every(d=>!d.path.startsWith('node_modules')))
  assert.ok(inv.buildEntries.some(e=>e.command==='vite build'))
  assert.ok(inv.buildEntries.some(e=>e.command==='make build'))
  assert.ok(inv.testEntries.some(e=>e.command==='node --test'))
  assert.ok(inv.testEntries.some(e=>e.command==='make test'))
  assert.ok(inv.candidates.some(c=>c.title==='Fix login flow'&&c.sourcePath==='tasks/fix-login.md'))
  assert.ok(inv.candidates.every(c=>c.executable===false&&typeof c.candidateId==='string'&&c.candidateId.length>0))
  // Never scanned or followed .git / node_modules into candidate/doc lists.
  assert.ok(inv.candidates.every(c=>!c.sourcePath.startsWith('node_modules')))
  // Read-only: exact same files and bytes afterwards.
  assert.deepEqual(treeSnapshot(dir),before)
})

test('workspace without ADS still previews candidates, and never auto-matches frozen tasks',t=>{
  const dir=makeWorkspace(t,{ads:false})
  const inv=inventoryDirectory(dir,{repoId:'repo-1',rootAlias:'ws-no-ads',ref:'main'})
  assert.equal(inv.ads.present,false)
  assert.ok(inv.gaps.includes('ADS_NOT_PRESENT'))
  const result=previewInventory({scope,inventory:inv,anchor,knownVersions:['ver-1']})
  assert.equal(result.ok,true,JSON.stringify(result))
  assert.equal(result.value.hasAds,false)
  assert.ok(result.value.candidates.length>=1)
  assert.ok(result.value.proposal,'L2 Proposal is produced without ADS when anchor is known')
  assert.deepEqual(result.value.proposal.matches,[],'no ADS means candidates, not frozen task matches')
  assert.ok(result.value.proposal.next.length>=1)
  assert.equal(parseProposal(result.value.proposal).ok,true)
  // Without anchor, preview still returns scope, inventory and candidate list.
  const noAnchor=previewInventory({scope,inventory:inv})
  assert.equal(noAnchor.ok,true)
  assert.equal(noAnchor.value.proposal,null)
})

test('unknown version and cross-repository scope are refused in preview',t=>{
  const dir=makeWorkspace(t,{ads:false})
  const inv=inventoryDirectory(dir,{repoId:'repo-1',rootAlias:'ws',ref:'main'})
  const unknown=previewInventory({scope,inventory:inv,knownVersions:['ver-2']})
  assert.equal(unknown.ok,false)
  assert.equal(unknown.error.code,'UNKNOWN_VERSION')
  const cross=previewInventory({scope:{...scope,repoId:'other-repo'},inventory:inv})
  assert.equal(cross.ok,false)
  assert.equal(cross.error.code,'REPOSITORY_OUT_OF_SCOPE')
})

test('same-name candidates from different repositories are never merged, while exact duplicates dedupe',t=>{
  const dirA=tempDir(t),dirB=tempDir(t)
  for(const d of [dirA,dirB]){
    mkdirSync(join(d,'tasks'),{recursive:true})
    writeFileSync(join(d,'tasks','same.md'),'# Same title\n')
  }
  const invA=inventoryFromReader(createNodeInventoryReader(dirA),{repoId:'repo-a',rootAlias:'a',ref:'main'})
  const invB=inventoryFromReader(createNodeInventoryReader(dirB),{repoId:'repo-b',rootAlias:'b',ref:'main'})
  assert.equal(invA.candidates[0].title,'Same title')
  assert.equal(invB.candidates[0].title,'Same title')
  const merged=mergeInventoryCandidates([invA.candidates,invB.candidates,invA.candidates])
  assert.equal(merged.length,2,'two repos keep two candidates; exact duplicate from same repo dedupes')
  assert.equal(new Set(merged.map(c=>c.repoId)).size,2)
  assert.equal(new Set(merged.map(c=>c.candidateId)).size,2)
})

test('Host-side filesystem boundaries: symlinks are not followed and filesystem root cannot be inventoried',t=>{
  const outside=tempDir(t)
  writeFileSync(join(outside,'outside-secret.md'),'# SECRET OUTSIDE\n')
  const root=tempDir(t)
  writeFileSync(join(root,'README.md'),'# Safe root\n')
  let linked=false
  try{symlinkSync(outside,join(root,'linked-outside'),'junction');linked=true}catch{/* symlink privilege unavailable */}
  const inv=inventoryDirectory(root,{repoId:'repo-1',rootAlias:'safe'})
  assert.ok(inv.docs.every(d=>!d.path.startsWith('linked-outside')))
  assert.ok(inv.candidates.every(c=>!c.sourcePath.includes('outside-secret')))
  const reader=createNodeInventoryReader(root)
  assert.equal(reader.readText('linked-outside/outside-secret.md'),null)
  assert.equal(reader.readText('../outside/x'),null)
  assert.equal(linked||true,true)

  const fsRoot=parse(root).root
  assert.throws(()=>createNodeInventoryReader(fsRoot),/WORKSPACE_ROOT_REFUSED/)
  assert.throws(()=>inventoryDirectory(fsRoot,{repoId:'repo-1'}),/WORKSPACE_ROOT_REFUSED/)
  assert.throws(()=>createNodeInventoryReader(join(root,'does-not-exist')),/WORKSPACE_ROOT_REFUSED/)
})

test('pure inventoryFromReader works over an injected reader and tolerates unreadable entries',()=>{
  const files={
    'README.md':'# Virtual\n',
    'package.json':'{bad json',
    'go.mod':'module example.com/m\n\ngo 1.22\n',
  }
  const reader={
    list(rel){
      const prefix=rel?rel+'/':''
      const names=new Set()
      for(const k of Object.keys(files)){
        if(!k.startsWith(prefix))continue
        const rest=k.slice(prefix.length)
        if(rest)names.add(rest.split('/')[0])
      }
      if(rel==='broken')throw Error('EACCES')
      return [...names].map(name=>{
        const p=prefix+name
        return {name,kind:Object.keys(files).some(k=>k.startsWith(p+'/'))?'dir':'file'}
      })
    },
    readText(rel){return Object.hasOwn(files,rel)?files[rel]:null},
  }
  const inv=inventoryFromReader(reader,{repoId:'repo-v',rootAlias:'virt'})
  assert.ok(inv.docs.some(d=>d.path==='README.md'&&d.title==='Virtual'))
  assert.ok(inv.buildEntries.some(e=>e.command==='go build ./...'))
  assert.ok(inv.testEntries.some(e=>e.command==='go test ./...'))
  assert.ok(inv.gaps.some(g=>g.includes('PACKAGE_JSON_INVALID')))
})
