import {tmpdir as systemTemp} from 'node:os'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,rmSync,writeFileSync,symlinkSync,realpathSync} from 'node:fs'
import {join} from 'node:path'
import {assertWorkspaceContainment} from '../../../../../apps/tally-host/src/continuity/scope.ts'
import {Refusal} from '../../../../../apps/tally-host/src/ports/index.ts'

const BASE=process.env.C01_TMP_BASE||join(systemTemp(),'tally-i780-r81','c01-test-work')
mkdirSync(BASE,{recursive:true})

function workspace(t){
  const base=mkdtempSync(join(BASE,'d03-'))
  const dir=join(base,'ws'),outside=join(base,'outside')
  mkdirSync(join(dir,'src'),{recursive:true})
  writeFileSync(join(dir,'README.md'),'# safe\n')
  mkdirSync(outside,{recursive:true})
  writeFileSync(join(outside,'secret.txt'),'outside secret\n')
  t.after(()=>{try{rmSync(base,{recursive:true,force:true})}catch{/* best effort */}})
  return {dir,outside}
}

function refuses(dir,input){
  assert.throws(()=>assertWorkspaceContainment(dir,input),e=>e instanceof Refusal&&e.code==='PATH_OUT_OF_SCOPE'&&e.status===422)
}

test('D03 containment unifies backslash separators and blocks backslash traversal on all platforms',t=>{
  const {dir}=workspace(t)
  const root=realpathSync(dir)
  assert.equal(assertWorkspaceContainment(dir,'src/a.ts'),assertWorkspaceContainment(dir,'src\\a.ts'))
  assert.equal(assertWorkspaceContainment(dir,'src\\..\\README.md'),join(root,'README.md'))
  assert.equal(assertWorkspaceContainment(dir,'src\\new-file.ts'),join(root,'src','new-file.ts'))
  for(const bad of [
    '../outside.txt','..\\..\\outside.txt','src\\..\\..\\outside.txt','src/../..\\outside.txt',
    '\\outside.txt','\\etc\\passwd','\\\\server\\share\\secret.txt','\\\\?\\C:\\outside\\secret.txt',
  ])refuses(dir,bad)
})

test('D03 containment refuses Windows drive absolute, drive-relative and URI-like prefixes',t=>{
  const {dir}=workspace(t)
  for(const bad of ['C:','c:','C:\\','c:\\Windows','C:/Windows','C:foo','c:foo\\bar','file:///etc/passwd'])
    refuses(dir,bad)
})

test('D03 containment preserves POSIX absolute, empty/control-char and symlink escape refusals',t=>{
  const {dir,outside}=workspace(t)
  for(const bad of ['', '/etc/passwd', '/', 'src\0bad', 'src\nbad', undefined, null])refuses(dir,bad)
  let linked=false
  try{symlinkSync(outside,join(dir,'linked-outside'),'junction');linked=true}catch{/* symlink privilege unavailable */}
  if(linked){
    refuses(dir,'linked-outside')
    refuses(dir,'linked-outside\\secret.txt')
    refuses(dir,'linked-outside/secret.txt')
  }
})
