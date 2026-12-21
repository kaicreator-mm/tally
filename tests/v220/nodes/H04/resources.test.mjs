// The resource key of a write set: one normalized form for every alias of one path, so that two
// writers of the same file, of a file and the directory holding it, or of the same branch under
// another spelling never both hold a lease.
import test from 'node:test'
import assert from 'node:assert/strict'
import {load,REPO_ID,BRANCH} from './fixtures.mjs'

const api=await load('claims/resources.ts')
const {normalizePath,resourceKey,overlaps,exclusive}=api
const resource=path=>({repoId:REPO_ID,ref:BRANCH,path})
const paths=list=>list.map(resource)

test('a path is normalized to one form: separators, empty and current segments, a trailing slash',async()=>{
  assert.deepEqual([normalizePath('a\\b\\c.ts'),normalizePath('a//b/./c/'),normalizePath('./a/b/c.ts')],
    [{ok:true,value:'a/b/c.ts'},{ok:true,value:'a/b/c'},{ok:true,value:'a/b/c.ts'}])
})
test('a path that leaves the repository, names a machine or is not a path is invalid input, named where it is wrong',async()=>{
  for(const bad of ['../x','a/../b','/etc/passwd','C:/Windows','C:\\Windows','//server/share','a/','a//','a','a/./','a\\','a/\u0000b','a b\tc']){
    const result=normalizePath(bad)
    assert.equal(result.ok,false,JSON.stringify(bad))
    assert.equal(result.error.code,'INVALID_INPUT')
  }
  assert.deepEqual([normalizePath('').error,normalizePath(null).error,normalizePath(42).error].map(e=>e.path),['path','path','path'])
})
test('a path is spelled in one Unicode form, so that a composed name and a decomposed one are one resource',async()=>{
  const decomposed='cafe\u0301/menu.md',composed='caf\u00e9/menu.md'
  assert.notEqual(decomposed,composed)
  assert.equal(normalizePath(decomposed).value,composed)
})
test('the resource key binds the repository and the branch: the same path elsewhere is another resource',async()=>{
  const base=resourceKey(resource('apps/web/src/a.ts'))
  assert.equal(resourceKey(resource('apps/web/src/a.ts')),base)
  assert.notEqual(resourceKey({repoId:'repo_other',ref:BRANCH,path:'apps/web/src/a.ts'}),base)
  assert.notEqual(resourceKey({repoId:REPO_ID,ref:'task/B02',path:'apps/web/src/a.ts'}),base)
  assert.equal(resourceKey(resource('apps\\web\\src\\a.ts')),base)
})
test('path aliases are one resource: case, separators and a trailing slash',async()=>{
  const base=resourceKey(resource('apps/web/src/a.ts'))
  for(const alias of ['Apps/Web/Src/A.TS','apps/web//src/a.ts','apps/web/./src/a.ts','apps/web/src/a.ts/'])
    assert.equal(resourceKey(resource(alias)),base,alias)
})
test('two paths overlap when one holds the other: a file and its directory, never two siblings',async()=>{
  assert.equal(overlaps('apps/web/src','apps/web/src/a.ts'),true)
  assert.equal(overlaps('apps/web/src/a.ts','apps/web/src'),true)
  assert.equal(overlaps('apps/web/src','apps/web/src'),true)
  assert.equal(overlaps('apps/web/src','apps/web/src-a.ts'),false,'a prefix of a segment is not the segment')
  assert.equal(overlaps('apps/web','lib/web'),false)
})
test('exclusive names the first resource two write sets share, or nothing',async()=>{
  const mine=paths(['apps/web/src/a.ts','lib/x.ts']),theirs=paths(['lib/x.ts/deep.ts','docs/readme.md'])
  const shared=exclusive(mine,theirs)
  assert.deepEqual(shared?.b.path,'lib/x.ts/deep.ts')
  assert.equal(exclusive(paths(['apps/web/src/a.ts']),paths(['apps/web/other.ts','docs'])),null)
  // The same path on another branch, or in another repository, is not the same resource.
  const elsewhere=extra=>list=>list.map(path=>({...resource(path),...extra}))
  assert.equal(exclusive(mine,elsewhere({ref:'task/other'})(['apps/web/src/a.ts'])),null)
  assert.equal(exclusive(mine,elsewhere({repoId:'repo_other'})(['apps/web/src/a.ts'])),null)
})
test('a write set is judged as a set: duplicates and aliases of one path are one resource, and the order is stable',async()=>{
  const keys=api.resourcesOf({repoId:REPO_ID,ref:BRANCH},['lib/B.ts','apps/a.ts','lib\\b.ts','apps/A.ts'])
  assert.equal(keys.ok,true)
  assert.equal(keys.value.length,2)
  assert.deepEqual([...keys.value].sort(),[resourceKey(resource('apps/a.ts')),resourceKey(resource('lib/b.ts'))].sort())
  const bad=api.resourcesOf({repoId:REPO_ID,ref:BRANCH},['apps/a.ts','../escape'])
  assert.deepEqual([bad.ok,bad.error.code,bad.error.path],[false,'INVALID_INPUT','writeSet[1]'])
})
