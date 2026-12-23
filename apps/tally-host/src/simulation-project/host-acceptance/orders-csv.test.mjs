// Fixed host acceptance for the simulation project (order CSV export). Host-owned and immutable to
// the model: this file lives in the tally-host source tree, is never written into the model
// workspace, and its sha256 is pinned before and re-checked after every run. The verdict comes from
// the real process exit code only; nothing here reads any model self-assessment.
import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {readFileSync} from 'node:fs'

const dir=process.env.SIM_PROJECT_DIR
if(typeof dir!=='string'||!/^[A-Za-z]:[\\/]|^\//.test(dir))throw new Error('SIM_PROJECT_DIR must point at the model workspace')
const csvModule=await import(pathToFileURL(join(dir,'csv.js')).href)
const {ordersToCsv}=csvModule
if(typeof ordersToCsv!=='function')throw new Error('csv.js must export ordersToCsv(rows)')

const BOM='\uFEFF'

test('SIM-01 BOM: output starts with a UTF-8 BOM',()=>{
  const out=ordersToCsv([{id:'SO-1',customer:'c',item:'i',qty:1,total:0}])
  assert.equal(typeof out,'string','ordersToCsv must return a string')
  assert.ok(out.length>=1)
  assert.equal(out.charCodeAt(0),0xFEFF,'first character must be U+FEFF')
})

test('SIM-02 CRLF: rows are CRLF terminated with no bare LF',()=>{
  const out=ordersToCsv([
    {id:'SO-1',customer:'c1',item:'i1',qty:1,total:1},
    {id:'SO-2',customer:'c2',item:'i2',qty:2,total:2},
  ])
  const body=out.slice(1)
  assert.ok(body.endsWith('\r\n'),'output must end with CRLF')
  for(let i=0;i<body.length;i++){
    if(body[i]==='\n')assert.equal(body[i-1],'\r','bare LF at offset '+String(i))
  }
  const lines=body.split('\r\n').filter(l=>l.length>0)
  assert.equal(lines.length,3,'header plus 2 rows')
  assert.equal(lines[0],'id,customer,item,qty,total')
})

test('SIM-03 comma: fields containing commas are quoted',()=>{
  const out=ordersToCsv([{id:'SO-1',customer:'甲,乙',item:'i',qty:1,total:9}])
  assert.equal(out,BOM+'id,customer,item,qty,total\r\nSO-1,"甲,乙",i,1,9\r\n')
})

test('SIM-04 quote doubling: embedded quotes are doubled inside quoted fields',()=>{
  const out=ordersToCsv([{id:'SO-1',customer:'says "hi"',item:'i',qty:1,total:9}])
  assert.equal(out,BOM+'id,customer,item,qty,total\r\nSO-1,"says ""hi""",i,1,9\r\n')
})

test('SIM-05 embedded newline: CR/LF stay inside the quoted field',()=>{
  const out=ordersToCsv([{id:'SO-1',customer:'l1\nl2',item:'i',qty:1,total:9}])
  assert.equal(out,BOM+'id,customer,item,qty,total\r\nSO-1,"l1\nl2",i,1,9\r\n')
  const outCrlf=ordersToCsv([{id:'SO-1',customer:'l1\r\nl2',item:'i',qty:1,total:9}])
  assert.equal(outCrlf,BOM+'id,customer,item,qty,total\r\nSO-1,"l1\r\nl2",i,1,9\r\n')
})

test('SIM-06 full rows and columns: every row carries every header column in order',()=>{
  const rows=[
    {id:'SO-1',customer:'客户甲',item:'纸箱',qty:2,total:19.5},
    {id:'SO-2',customer:'客户乙',item:'胶带 "宽"',qty:1,total:6},
    {id:'SO-3',customer:'客户丙,分部',item:'泡沫\n板',qty:10,total:88.8},
  ]
  const out=ordersToCsv(rows)
  const parsed=parseRfc4180(out.slice(1))
  assert.deepEqual(parsed.header,['id','customer','item','qty','total'])
  assert.equal(parsed.rows.length,3)
  assert.deepEqual(parsed.rows[0],['SO-1','客户甲','纸箱','2','19.5'])
  assert.deepEqual(parsed.rows[1],['SO-2','客户乙','胶带 "宽"','1','6'])
  assert.deepEqual(parsed.rows[2],['SO-3','客户丙,分部','泡沫\n板','10','88.8'])
  for(const row of parsed.rows)assert.equal(row.length,5,'each row must have exactly 5 columns')
})

test('SIM-07 empty input: an empty order list yields only the BOM',()=>{
  assert.equal(ordersToCsv([]),BOM)
})

test('SIM-08 numbers: numeric cells render without locale formatting',()=>{
  const out=ordersToCsv([{id:'SO-1',customer:'c',item:'i',qty:1200,total:19.5}])
  assert.ok(out.includes(',1200,'),'qty 1200 must render as 1200, got '+JSON.stringify(out))
  assert.ok(out.includes(',19.5\r\n'),'total 19.5 must render as 19.5, got '+JSON.stringify(out))
})

test('SIM-09 browser download bytes: the UI downloads the original BOM/CRLF string',async()=>{
  const html=readFileSync(join(dir,'index.html'),'utf8')
  assert.match(html,/id=["']download-csv["']/,'index.html must provide the download button')
  const inputId=html.match(/<textarea\b[^>]*\bid=["']([^"']+)["'][^>]*>/i)?.[1]
  assert.ok(inputId,'index.html must provide an order input textarea')
  class Element {
    constructor(){this.value='';this.disabled=false;this.textContent='';this.listeners=new Map();this.clicks=0;this.style={}}
    addEventListener(type,listener){const list=this.listeners.get(type)??[];list.push(listener);this.listeners.set(type,list)}
    async emit(type){
      for(const listener of this.listeners.get(type)??[])await listener({preventDefault(){}})
      await new Promise(resolve=>setImmediate(resolve))
    }
    focus(){}
    select(){}
    setSelectionRange(){}
    setAttribute(){}
    remove(){}
    click(){this.clicks++}
  }
  const elements=new Map()
  const element=id=>{
    if(!elements.has(id))elements.set(id,new Element())
    return elements.get(id)
  }
  const documentBefore=Object.getOwnPropertyDescriptor(globalThis,'document')
  const windowBefore=Object.getOwnPropertyDescriptor(globalThis,'window')
  const createBefore=Object.getOwnPropertyDescriptor(URL,'createObjectURL')
  const revokeBefore=Object.getOwnPropertyDescriptor(URL,'revokeObjectURL')
  let exported=null
  Object.defineProperty(globalThis,'document',{configurable:true,value:{
    getElementById:element,
    createElement:()=>new Element(),
    body:{appendChild:()=>{}},
    activeElement:null,
    execCommand:()=>false,
  }})
  Object.defineProperty(globalThis,'window',{configurable:true,value:{setTimeout:callback=>{callback();return 1}}})
  Object.defineProperty(URL,'createObjectURL',{configurable:true,value:blob=>{exported=blob;return 'blob:simulation'}})
  Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:()=>{}})
  try{
    await import(pathToFileURL(join(dir,'app.js')).href)
    element(inputId).value=JSON.stringify([{id:'SO-1',customer:'甲,乙',note:'l1\nl2',total:19.5}])
    await element('generate-csv').emit('click')
    const download=element('download-csv')
    assert.ok(download.listeners.has('click'),'app.js must register the download click handler')
    assert.equal(download.disabled,false,'a generated non-empty CSV must enable download')
    await download.emit('click')
    assert.ok(exported instanceof Blob,'download must create a Blob from the raw CSV')
    const bytes=Buffer.from(await exported.arrayBuffer())
    assert.deepEqual([...bytes.subarray(0,3)],[0xEF,0xBB,0xBF],'download must contain the UTF-8 BOM bytes')
    const out=bytes.toString('utf8')
    assert.equal(out,BOM+'id,customer,note,total\r\nSO-1,"甲,乙","l1\nl2",19.5\r\n',
      'download bytes must be the exact ordersToCsv result, including BOM and CRLF')
  }finally{
    if(documentBefore)Object.defineProperty(globalThis,'document',documentBefore)
    else delete globalThis.document
    if(windowBefore)Object.defineProperty(globalThis,'window',windowBefore)
    else delete globalThis.window
    if(createBefore)Object.defineProperty(URL,'createObjectURL',createBefore)
    else delete URL.createObjectURL
    if(revokeBefore)Object.defineProperty(URL,'revokeObjectURL',revokeBefore)
    else delete URL.revokeObjectURL
  }
})

// Strict RFC 4180 parser used only by the host to verify SIM-06.
function parseRfc4180(text){
  const records=[];let row=[];let field='';let quoted=false
  const endField=()=>{row.push(field);field=''}
  const endRow=()=>{endField();records.push(row);row=[]}
  for(let i=0;i<text.length;){
    const c=text[i]
    if(quoted){
      if(c==='"'){
        if(text[i+1]==='"'){field+='"';i+=2}
        else{quoted=false;i++}
      }else{field+=c;i++}
    }else if(c==='"'&&field===''){quoted=true;i++}
    else if(c==='"')throw new Error('unexpected quote inside unquoted field at '+String(i))
    else if(c===','){endField();i++}
    else if(c==='\r'&&text[i+1]==='\n'){endRow();i+=2}
    else if(c==='\n'||c==='\r')throw new Error('bare CR/LF outside quotes at '+String(i))
    else{field+=c;i++}
  }
  if(quoted)throw new Error('unterminated quoted field')
  if(field!==''||row.length>0)endRow()
  return {header:records[0],rows:records.slice(1)}
}
