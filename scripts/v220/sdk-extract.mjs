// Verify the pinned private SDK archive and extract it into a new isolated directory.
import {createHash} from 'node:crypto'
import {gunzipSync} from 'node:zlib'
import {existsSync,lstatSync,mkdirSync,readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {dirname,isAbsolute,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {checkBytes} from './sdk-digest.mjs'

// The in-archive manifest equals the upstream consumer-kit manifest byte for byte.
export const MANIFEST='e613af6a6c71cf333f7da7c687851b2d44ec0b652096140cbb8a289b30670b4a'
const sha=(buf,alg='sha256')=>createHash(alg).update(buf).digest(alg==='sha512'?'base64':'hex')

// Plain ustar only. PAX and GNU records, links and special files are refused, never interpreted.
export function readTar(buf) {
  const entries=[]
  for(let off=0;off+512<=buf.length;) {
    const h=buf.subarray(off,off+512)
    if(h.every(b=>b===0))break
    const text=(a,b)=>h.subarray(a,b).toString('latin1').replace(/\0.*$/s,'')
    let sum=0
    for(let i=0;i<512;i++)sum+=i>=148&&i<156?32:h[i]
    assert.equal(sum,parseInt(text(148,156).trim(),8),'TAR_HEADER')
    const sizeText=text(124,136).trim()
    assert(/^\d*$/.test(sizeText),'TAR_SIZE')
    const size=parseInt(sizeText||'0',8)
    assert(off+512+size<=buf.length,'TAR_TRUNCATED')
    const name=text(0,100),prefix=text(345,500)
    entries.push({name:prefix?prefix+'/'+name:name,type:String.fromCharCode(h[156]),size,data:buf.subarray(off+512,off+512+size)})
    off+=512+Math.ceil(size/512)*512
  }
  return entries
}

export function planEntries(entries) {
  const files=[],dirs=new Set(),seen=new Set()
  for(const entry of entries) {
    const e={...entry,name:entry.type==='5'?entry.name.replace(/\/$/,''):entry.name}
    assert(e.name&&!isAbsolute(e.name)&&!/^[A-Za-z]:/.test(e.name)&&!e.name.includes('\\')
      &&!e.name.split('/').some(part=>part==='..'||part===''),'UNSAFE_PATH')
    assert(!seen.has(e.name),'DUPLICATE_ENTRY')
    seen.add(e.name)
    if(e.type==='5'){dirs.add(e.name);continue}
    assert(e.type==='0'||e.type==='\0','LINK_OR_SPECIAL')
    files.push(e)
  }
  return {files,dirs}
}

export function verifyBundle(dir,manifestSha256=MANIFEST) {
  const bytes=readFileSync(join(dir,'manifest.json'))
  assert.equal(sha(bytes),manifestSha256,'BUNDLE_MANIFEST_MISMATCH')
  const manifest=JSON.parse(bytes)
  const present=new Set(readdirSync(join(dir,'packs')))
  for(const p of manifest.packages) {
    const file=join(dir,'packs',p.filename)
    assert(lstatSync(file).isFile(),'PACKAGE_TYPE')
    const data=readFileSync(file)
    assert(data.length===p.bytes&&sha(data)===p.sha256&&'sha512-'+sha(data,'sha512')===p.integrity,'PACKAGE_DIGEST')
    present.delete(p.filename)
  }
  assert.equal(present.size,0,'UNLISTED_PACKAGE')
  return manifest
}

// buf is archive content whose digest the caller has already verified.
export function extract(buf,dest,manifestSha256=MANIFEST) {
  assert(!existsSync(dest),'DEST_EXISTS')
  const {files,dirs}=planEntries(readTar(gunzipSync(buf)))
  mkdirSync(dest,{recursive:true})
  for(const d of dirs)mkdirSync(join(dest,d),{recursive:true})
  for(const f of files) {
    const out=join(dest,f.name)
    mkdirSync(dirname(out),{recursive:true})
    writeFileSync(out,f.data,{flag:'wx'})
  }
  return verifyBundle(dest,manifestSha256)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [archive,dest,...rest]=process.argv.slice(2)
  if(!archive||!dest||rest.length||!isAbsolute(dest)) {
    console.error('usage: node sdk-extract.mjs <archive> <new absolute directory>')
    process.exitCode=2
  } else try {
    checkBytes('archive',archive)
    const manifest=extract(readFileSync(archive),dest)
    console.log('SDK_ARCHIVE_EXTRACTED',JSON.stringify({dest,packages:manifest.packages.length,sourceHead:manifest.sdkSourceHead}))
  } catch(err) {
    console.error('SDK_EXTRACT_FAILED',err.code&&err.code!=='ERR_ASSERTION'?err.code:err.message.split('\n')[0])
    process.exitCode=2
  }
}
