import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {gunzipSync,gzipSync} from 'node:zlib'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {extract,planEntries,readTar,verifyBundle} from '../../../../scripts/v220/sdk-extract.mjs'

const entry=resolve(dirname(fileURLToPath(import.meta.url)),'../../../../scripts/v220/sdk-extract.mjs')
const sha=(buf,alg='sha256')=>createHash(alg).update(buf).digest(alg==='sha512'?'base64':'hex')
// Minimal ustar writer: the fixtures never contain private SDK bytes.
function tar(entries) {
  const blocks=[]
  for(const e of entries) {
    const data=e.data??Buffer.alloc(0),header=Buffer.alloc(512)
    header.write(e.name,0,'latin1')
    header.write(data.length.toString(8).padStart(11,'0')+'\0',124)
    header.write(e.type??'0',156)
    if(e.link)header.write(e.link,157,'latin1')
    header.write('ustar\0',257,'latin1');header.write('00',263,'latin1')
    if(e.prefix)header.write(e.prefix,345,'latin1')
    header.fill(32,148,156)
    let sum=0
    for(const b of header)sum+=b
    header.write(sum.toString(8).padStart(6,'0')+'\0 ',148,'latin1')
    blocks.push(header,data,Buffer.alloc((512-data.length%512)%512))
  }
  blocks.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(blocks))
}
const pack=Buffer.from('fixture package bytes')
function bundle(edit) {
  const manifest={sdkSourceHead:'b'.repeat(40),packages:[{name:'fixture-core',version:'0.0.1',filename:'fixture-core-0.0.1.tgz',
    bytes:pack.length,sha256:sha(pack),integrity:'sha512-'+sha(pack,'sha512')}]}
  let entries=[{name:'manifest.json'},{name:'packs/',type:'5'},{name:'packs/'+manifest.packages[0].filename,data:pack}]
  entries=edit?.(entries,manifest)??entries
  const manifestBytes=Buffer.from(JSON.stringify(manifest))
  entries[0].data=manifestBytes
  return {manifest,manifestSha:sha(manifestBytes),entries}
}
function scratch(t) {
  const dir=mkdtempSync(join(tmpdir(),'tally sdk extract '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
// Refused before anything is written, so the target directory must stay absent.
function refused(t,bytes,pattern) {
  const dir=scratch(t),out=join(dir,'out')
  assert.throws(()=>extract(bytes,out,bundle().manifestSha),pattern)
  assert(!existsSync(out),'target must stay absent')
}

test('a verified archive extracts regular files only and matches its manifest',t=>{
  const dir=scratch(t),{manifest,manifestSha,entries}=bundle(),bytes=tar(entries),out=join(dir,'out')
  const {files,dirs}=planEntries(readTar(gunzipSync(bytes)))
  assert.deepEqual([files.map(f=>f.name),[...dirs]],[['manifest.json','packs/fixture-core-0.0.1.tgz'],['packs']])
  assert.deepEqual(extract(bytes,out,manifestSha),manifest)
  assert(readFileSync(join(out,'packs','fixture-core-0.0.1.tgz')).equals(pack))
  assert.deepEqual(verifyBundle(out,manifestSha),manifest)
})
test('absolute paths, parent traversal and Windows drives are refused',t=>{
  for(const name of ['/etc/passwd','packs/../../escape','C:/Windows/system32/config','packs\\escape'])
    refused(t,tar(bundle(entries=>[...entries,{name,data:pack}]).entries),/UNSAFE_PATH/)
})
test('links, PAX or GNU records and duplicates are refused, never interpreted',t=>{
  const extra=e=>tar(bundle(entries=>[...entries,e]).entries)
  refused(t,extra({name:'packs/link',type:'2',link:'../../outside'}),/LINK_OR_SPECIAL/)
  refused(t,extra({name:'packs/hard',type:'1',link:'manifest.json'}),/LINK_OR_SPECIAL/)
  refused(t,extra({name:'PaxHeaders/manifest.json',type:'x',data:Buffer.from('path=other\n')}),/LINK_OR_SPECIAL/)
  refused(t,extra({name:'manifest.json',data:Buffer.from('{}')}),/DUPLICATE_ENTRY/)
})
test('a damaged header or a truncated archive is refused',t=>{
  const damaged=gunzipSync(tar(bundle().entries))
  damaged[7]=damaged[7]^1
  refused(t,gzipSync(damaged),/TAR_HEADER/)
  const cut=gunzipSync(tar(bundle().entries)).subarray(0,512+40)
  refused(t,gzipSync(cut),/TAR_TRUNCATED/)
})
test('a tampered package or manifest never passes the bundle check',t=>{
  const tampered=tar(bundle(entries=>{entries[2].data=Buffer.from('FIXTURE package bytes')}).entries)
  const other=tar(bundle((entries,manifest)=>{manifest.sdkSourceHead='c'.repeat(40)}).entries)
  const {manifestSha}=bundle()
  for(const [bytes,pattern] of [[tampered,/PACKAGE_DIGEST/],[other,/BUNDLE_MANIFEST_MISMATCH/]]) {
    const dir=scratch(t),out=join(dir,'out')
    assert.throws(()=>extract(bytes,out,manifestSha),pattern)
  }
  const again=scratch(t),kept=join(again,'out'),fresh=bundle()
  extract(tar(fresh.entries),kept,fresh.manifestSha)
  writeFileSync(join(kept,'packs','unlisted-0.0.1.tgz'),pack)
  assert.throws(()=>verifyBundle(kept,fresh.manifestSha),/UNLISTED_PACKAGE/)
})
test('an existing target is left untouched',t=>{
  const dir=scratch(t),out=join(dir,'out'),{manifestSha,entries}=bundle()
  mkdirSync(out)
  writeFileSync(join(out,'keep.txt'),'keep')
  assert.throws(()=>extract(tar(entries),out,manifestSha),/DEST_EXISTS/)
  assert.equal(readFileSync(join(out,'keep.txt'),'utf8'),'keep')
})
test('the CLI refuses an archive that is not the pinned one and creates nothing',t=>{
  const dir=scratch(t),archive=join(dir,'fixture.tar.gz'),out=join(dir,'new')
  writeFileSync(archive,tar(bundle().entries))
  const r=spawnSync(process.execPath,[entry,archive,out],{encoding:'utf8'})
  assert.deepEqual([r.status,r.stderr.trim().split(/\s+/).slice(0,2),existsSync(out)],[2,['SDK_EXTRACT_FAILED','SIZE_OR_TYPE'],false])
})
