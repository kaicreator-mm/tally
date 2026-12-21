// Install the pinned SDK into a new isolated consumer directory, then prove a displaced reinstall.
// usage: node sdk-install.mjs <archive> <extracted-bundle> <upstream-kit-dir> <new-install-dir> <new-reinstall-dir> [--offline]
import {cpSync,existsSync,mkdirSync,readFileSync,realpathSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {isAbsolute,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {npmCli} from './npm-cli.mjs'
import {childEnv} from './verify-env.mjs'
import {MANIFEST} from './sdk-extract.mjs'

// consumer-kit/distribution at domain-harness 5406e32195e79971100d77eb7d1e1fdfdfe8c7d8, fetched under existing permission.
export const KIT={'README.md':'782f3eddba11e1b293b3c8e2946232f4d8dbd8281835fe313a8aa54f1da2056f',
  'install.mjs':'57f7ba06ac933765896b6d20ec1a49a70965b9796a2f54fc9f7e1b43326fe80e',
  'lock-baseline.json':'862ec8fb9b43ef4d24c47316cd2dce1d7a38a00fc03d32657f7752459ef41574','manifest.json':MANIFEST}

export function verifyKit(dir) {
  for(const [name,digest] of Object.entries(KIT))
    assert.equal(createHash('sha256').update(readFileSync(join(dir,name))).digest('hex'),digest,'KIT_DIGEST '+name)
}

export function install({archive,bundle,kit,first,second,offline=false,node=process.execPath}) {
  assert([archive,first,second].every(isAbsolute),'ABSOLUTE_PATH_REQUIRED')
  verifyKit(kit)
  assert(!existsSync(first)&&!existsSync(second),'DEST_EXISTS')
  const env=childEnv()
  const run=(args,cwd)=>{
    const r=spawnSync(node,args,{cwd,env,stdio:'inherit',timeout:600000})
    assert.equal(r.status,0,r.error?.code||'STEP_FAILED')
  }
  run([join(kit,'install.mjs'),realpathSync(bundle),first,...(offline?['--offline']:[])],kit)
  // The displaced reinstall carries only the generated manifest, lock and vendor tarballs.
  mkdirSync(second,{recursive:true})
  for(const name of ['package.json','package-lock.json'])cpSync(join(first,name),join(second,name))
  cpSync(join(first,'vendor'),join(second,'vendor'),{recursive:true})
  const npm=npmCli(node)
  assert(npm,'MISSING_NPM')
  run([npm,'ci','--ignore-scripts','--no-audit','--no-fund',...(offline?['--offline']:[])],second)
  assert.deepEqual(readFileSync(join(first,'package-lock.json')),readFileSync(join(second,'package-lock.json')),'LOCK_CHANGED')
  return {TALLY_SDK_ARCHIVE:realpathSync(archive),TALLY_SDK_INSTALL:realpathSync(first),TALLY_SDK_REINSTALL:realpathSync(second)}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const offline=process.argv.includes('--offline')
  const [archive,bundle,kit,first,second,...rest]=process.argv.slice(2).filter(a=>a!=='--offline')
  if(rest.length||!archive||!bundle||!kit||!first||!second) {
    console.error('usage: node sdk-install.mjs <archive> <extracted-bundle> <upstream-kit-dir> <new-install-dir> <new-reinstall-dir> [--offline]')
    process.exitCode=2
  } else try {
    console.log('SDK_INSTALLED',JSON.stringify(install({archive,bundle,kit,first,second,offline})))
  } catch(err) {
    console.error('SDK_INSTALL_FAILED',err.code&&err.code!=='ERR_ASSERTION'?err.code:err.message.split('\n')[0])
    process.exitCode=2
  }
}
