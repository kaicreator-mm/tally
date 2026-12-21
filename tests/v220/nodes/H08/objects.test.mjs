// The object store of the attempts module: content-addressed files under a root the host names.
// A digest is the SHA-256 of the bytes and the only name an object has; nothing is read or written
// outside the root; the same bytes are one object; a read hands back chunks, so that a reader can
// check the digest while it reads.
import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readdirSync,readFileSync,statSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {bytesOf,digestOf,load,scratchHere} from './fixtures.mjs'

const {createFileObjects}=await load('attempts/index.ts')
const make=async()=>{const space=scratchHere();return {space,root:join(space.directory,'objects')}}

test('an object is named by the SHA-256 of its bytes, and the same bytes are one object',async()=>{
  const {space,root}=await make()
  try{
    const objects=createFileObjects(root)
    const first=await objects.put(bytesOf('hello'))
    assert.deepEqual(first,{digest:digestOf(bytesOf('hello')),size:5})
    assert.deepEqual(await objects.put(bytesOf('hello')),first,'the same bytes again')
    assert.deepEqual(await objects.put(new Uint8Array()),{digest:digestOf(new Uint8Array()),size:0},'nothing is an object too')
    const files=[]
    const walk=dir=>{for(const name of readdirSync(dir)){const at=join(dir,name);statSync(at).isDirectory()?walk(at):files.push(at)}}
    walk(root)
    assert.equal(files.length,2)
    // The path is the digest, split once: no name an object carries can be anything else.
    assert.deepEqual(files.map(file=>file.slice(root.length+1).replace(/\\/g,'/')).sort(),
      ['objects/'+first.digest.slice(0,2)+'/'+first.digest,'objects/'+digestOf(new Uint8Array()).slice(0,2)+'/'+digestOf(new Uint8Array())].sort())
    assert.equal(readFileSync(files.find(file=>file.endsWith(first.digest)),'utf8'),'hello')
  }finally{space.remove()}
})
test('a read hands back the bytes in chunks, and the size of an object is known without reading it',async()=>{
  const {space,root}=await make()
  try{
    const objects=createFileObjects(root,{chunkSize:1024})
    const big=random(1<<20)
    const put=await objects.put(big)
    let size=0,hash=0
    for await(const chunk of await objects.read(put.digest)){size+=chunk.length;for(const byte of chunk)hash=(hash*31+byte)>>>0}
    assert.deepEqual([size,hash],[1<<20,checksum(big)])
    assert.deepEqual(await objects.stat(put.digest),{size:1<<20})
    assert.equal(await objects.stat(digestOf(bytesOf('never put'))),null)
    const stream=await objects.read(put.digest)
    let chunks=0
    for await(const chunk of stream){chunks++;assert.ok(chunk.length<=1024)}
    assert.equal(chunks,1024)
  }finally{space.remove()}
})
test('a digest that is not a digest is no name: it is refused before anything is opened, and reaches nothing outside the root',async()=>{
  const {space,root}=await make()
  try{
    mkdirSync(join(space.directory,'elsewhere'))
    writeFileSync(join(space.directory,'elsewhere','secret'),'x')
    const objects=createFileObjects(root)
    for(const bad of ['../elsewhere/secret','..\\elsewhere\\secret','abc','A'.repeat(64),'',`x/../../elsewhere/secret`,digestOf(bytesOf('a')).slice(0,63)]){
      await assert.rejects(objects.stat(bad),TypeError,JSON.stringify(bad))
      await assert.rejects(objects.read(bad),TypeError,JSON.stringify(bad))
    }
    assert.equal(existsSync(join(root,'elsewhere')),false)
    assert.equal(readFileSync(join(space.directory,'elsewhere','secret'),'utf8'),'x')
  }finally{space.remove()}
})
test('the root is stated by the host and must be absolute; a missing object reads as nothing, not as an error',async()=>{
  const {space}=await make()
  try{
    assert.throws(()=>createFileObjects('objects/relative'),Error)
    const objects=createFileObjects(join(space.directory,'objects'))
    assert.equal(await objects.read(digestOf(bytesOf('nothing'))),null)
    assert.equal(await objects.stat(digestOf(bytesOf('nothing'))),null)
    // Two roots hold two stores: an object of one is not an object of the other.
    const other=createFileObjects(join(space.directory,'other'))
    await objects.put(bytesOf('mine'))
    assert.equal(await other.stat(digestOf(bytesOf('mine'))),null)
  }finally{space.remove()}
})
test('a write that is interrupted leaves no object under a name it does not have: an object appears whole or not at all',async()=>{
  const {space,root}=await make()
  try{
    const objects=createFileObjects(root)
    const bytes=bytesOf('whole')
    const pending=[objects.put(bytes),objects.put(bytes),objects.put(bytesOf('other'))]
    assert.deepEqual((await Promise.all(pending)).map(item=>item.digest),[digestOf(bytes),digestOf(bytes),digestOf(bytesOf('other'))])
    // Nothing else is in the root: no temporary file, no partial object.
    const walk=dir=>readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(dir,e.name)):[join(dir,e.name)])
    assert.equal(walk(root).length,2)
    assert.equal(readFileSync(walk(root).find(file=>file.endsWith(digestOf(bytes))),'utf8'),'whole')
  }finally{space.remove()}
})
test('an object on disk is read as it is: the store does not repair or judge it, the reader does',async()=>{
  const {space,root}=await make()
  try{
    const objects=createFileObjects(root)
    const {digest}=await objects.put(bytesOf('as stored'))
    writeFileSync(join(root,'objects',digest.slice(0,2),digest),'as tampered')
    let text=''
    for await(const chunk of await objects.read(digest))text+=new TextDecoder().decode(chunk)
    assert.deepEqual([text,digestOf(bytesOf(text))!==digest],['as tampered',true])
    assert.deepEqual(await objects.stat(digest),{size:11})
  }finally{space.remove()}
})
const random=(size)=>{const bytes=new Uint8Array(size);for(let at=0;at<size;at++)bytes[at]=(at*2654435761>>>11)&255;return bytes}
const checksum=(bytes)=>{let hash=0;for(const byte of bytes)hash=(hash*31+byte)>>>0;return hash}
