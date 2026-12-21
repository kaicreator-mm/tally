// Run only inside the authorized isolated SDK consumer environment.
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {realpathSync,readFileSync} from 'node:fs'
import {isAbsolute,join,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {checkBytes,PINNED} from './sdk-digest.mjs'
import {childEnv} from './verify-env.mjs'

export const CONSUMER={sdk:'@kaicreator/domain-harness',version:'0.11.11',
  integrity:'sha512-mr+zV53uoW/1//2s9bC000YUph9nHrrsZ1wQsHK+0OJ6LRtISC3IFbb13LZOdPQ0Y7Sw9GS5k8lkCT/+ThOX9w==',
  sourceHead:'5d2cb7d4452f3478b8db54f1bf434184e7c795a8',leafSkills:49}
const json=p=>JSON.parse(readFileSync(p,'utf8'))
const hash=(file,alg='sha256',encoding='hex')=>createHash(alg).update(readFileSync(file)).digest(encoding)

// expect and pins carry the pinned identity; tests supply fixture values instead.
export function checkConsumer([archive,first,second],expect=CONSUMER,pins=PINNED) {
  checkBytes('archive',archive,pins)
  const dirs=[realpathSync(first),realpathSync(second)]
  assert.notEqual(dirs[0],dirs[1])
  const receipt=json(join(dirs[0],'distribution-receipt.json'))
  assert.equal(receipt.status,'SDK_DISTRIBUTION_INSTALL_PASS')
  assert.equal(receipt.sourceHead,expect.sourceHead)
  assert.deepEqual(receipt.installed,[{name:expect.sdk,version:expect.version,leafSkills:expect.leafSkills}])
  const relative='vendor/'+expect.sdk.slice(1).replace('/','-')+'-'+expect.version+'.tgz'
  for(const cwd of dirs){
    const file=join(cwd,relative)
    checkBytes('core',file,pins)
    assert.equal('sha512-'+hash(file,'sha512','base64'),expect.integrity)
    const lock=join(cwd,'package-lock.json')
    assert.equal(hash(lock),receipt.lockSha256)
    const entry=json(lock).packages['node_modules/'+expect.sdk]
    assert.equal(entry.version,expect.version)
    assert.equal(entry.integrity,expect.integrity)
    assert.equal(entry.resolved,'file:'+relative)
    const location=join(cwd,'node_modules',expect.sdk)
    assert.equal(realpathSync(location),location)
    const pkg=json(join(location,'package.json'))
    assert.equal(pkg.name,expect.sdk);assert.equal(pkg.version,expect.version)
    assert.deepEqual(Object.keys(pkg.exports),['.'])
    const source=`
      import * as api from '${expect.sdk}'
      import {fileURLToPath} from 'node:url'
      import {realpathSync} from 'node:fs'
      const path=realpathSync(fileURLToPath(import.meta.resolve('${expect.sdk}')))
      if(!path.startsWith(process.argv[1])||!Object.keys(api).length)process.exit(1)
    `
    const r=spawnSync(process.execPath,['--input-type=module','-e',source,location+sep],{cwd,timeout:30000,stdio:'ignore',env:childEnv()})
    assert.equal(r.status,0,'PUBLIC_IMPORT_FAILED')
    assert.equal(hash(lock),receipt.lockSha256)
  }
  return {version:expect.version,lockSha256:receipt.lockSha256}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const paths=['TALLY_SDK_ARCHIVE','TALLY_SDK_INSTALL','TALLY_SDK_REINSTALL'].map(key=>process.env[key])
  if (!paths.every(p=>p&&isAbsolute(p))) {
    console.error('SDK_ENV_BLOCKED · need absolute archive and two isolated installation paths')
    process.exit(2)
  }
  try{const r=checkConsumer(paths);console.log('SDK_CONSUMER_CHECKED',r.version,r.lockSha256)}
  catch(err){
    console.error('SDK_CHECK_FAILED',err.message==='PUBLIC_IMPORT_FAILED'?err.message:err.code||'check bytes, lock, receipt and installed package')
    process.exitCode=2
  }
}
