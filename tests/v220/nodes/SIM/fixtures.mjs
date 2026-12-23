// Fixtures for the simulation-project node tests: a scripted ModelPort stand-in (fixture only, it
// never impersonates a real provider), plus the canonical valid implementation used as the baseline
// that individual tests perturb. Real Git, real node:test child processes and real node:http are used.
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

export const SPEC_TITLE='订单 CSV 导出静态页面'
export const SPEC_REQUIREMENTS='做一个纯本地静态网页:左侧粘贴订单 JSON 数组,点击按钮生成符合 RFC 4180 的 CSV 文本并可复制、下载;下载文件必须保留 BOM 和 CRLF。'

export function specEnvelopeText(overrides={}){
  const body={
    markdown:'# 订单 CSV 导出\n\n## 需求\n- 粘贴订单 JSON,生成 CSV。\n\n## 架构\n- index.html + app.js + csv.js,无构建,无网络。\n\n## 验收\n- 见 acceptance 清单。\n',
    acceptance:[
      {id:'TS-01',title:'BOM',detail:'输出以 U+FEFF 开头'},
      {id:'TS-02',title:'CRLF',detail:'行结束符为 CRLF'},
      {id:'TS-03',title:'逗号引号换行',detail:'含逗号/引号/换行的字段按 RFC 4180 转义'},
      {id:'TS-04',title:'行列完整',detail:'每行列数与表头一致'},
    ],
    ...overrides,
  }
  return JSON.stringify(body)
}

// String.raw keeps the escape sequences literal in the generated file text, so the model workspace
// receives valid JavaScript (escapes inside string literals must survive fixture load verbatim).
export const VALID_CSV_JS=String.raw`// Order list to CSV (RFC 4180, BOM, CRLF).
const needQuotes=s=>/[",\r\n]/.test(s)
const cell=v=>{
  const s=String(v)
  return needQuotes(s)?'"'+s.replaceAll('"','""')+'"':s
}
export function ordersToCsv(rows){
  if(!Array.isArray(rows)||rows.length===0)return '\uFEFF'
  const header=Object.keys(rows[0])
  const lines=[header.join(',')]
  for(const row of rows){
    lines.push(header.map(k=>cell(Object.hasOwn(row,k)?row[k]:'')).join(','))
  }
  return '\uFEFF'+lines.join('\r\n')+'\r\n'
}
`

export const VALID_CSV_TEST_MJS=String.raw`import test from 'node:test'
import assert from 'node:assert/strict'
import {ordersToCsv} from './csv.js'

test('project: BOM and CRLF basics',()=>{
  const out=ordersToCsv([{id:'P-1',customer:'a,b',item:'x"y',qty:1,total:2}])
  assert.ok(out.startsWith('\uFEFF'))
  assert.ok(out.endsWith('\r\n'))
  assert.ok(out.includes('"a,b"'))
})
`

export const VALID_INDEX_HTML=`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'none'">
<title>订单 CSV 导出</title>
<link rel="stylesheet" href="styles.css">
</head>
<body>
<main>
<h1>订单 CSV 导出</h1>
<p id="status">就绪</p>
<textarea id="order-json" rows="8">[]</textarea>
<button id="generate-csv" type="button">生成 CSV</button>
<button id="download-csv" type="button" disabled>下载 CSV</button>
<pre id="output"></pre>
</main>
<script type="module" src="app.js"></script>
</body>
</html>
`

export const VALID_APP_JS=`// Read the order JSON, render it, and download the exact CSV bytes.
import {ordersToCsv} from './csv.js'
const el=id=>document.getElementById(id)
let csv=''
el('generate-csv').addEventListener('click',()=>{
  try{
    const rows=JSON.parse(el('order-json').value||'[]')
    csv=ordersToCsv(rows)
    el('output').textContent=csv
    el('download-csv').disabled=csv.length===0
    el('status').textContent='已生成'
  }catch(err){
    csv=''
    el('download-csv').disabled=true
    el('status').textContent='输入不是合法 JSON'
  }
})
el('download-csv').addEventListener('click',()=>{
  if(!csv)return
  const blob=new Blob([csv],{type:'text/csv;charset=utf-8'})
  const url=URL.createObjectURL(blob)
  const anchor=document.createElement('a')
  anchor.href=url
  anchor.download='orders.csv'
  anchor.click()
  URL.revokeObjectURL(url)
})
`

export const VALID_STYLES_CSS=`body{font-family:system-ui,sans-serif;margin:2rem;background:#fafafa}
main{max-width:40rem}
textarea{width:100%}
`

export const VALID_README='# 订单 CSV 导出\n\n纯静态页面。任一静态服务器指向本目录即可。\n'

export function validFiles(overrides={}){
  return {
    'index.html':VALID_INDEX_HTML,
    'styles.css':VALID_STYLES_CSS,
    'app.js':VALID_APP_JS,
    'csv.js':VALID_CSV_JS,
    'csv.test.mjs':VALID_CSV_TEST_MJS,
    'README.md':VALID_README,
    ...overrides,
  }
}
export function implEnvelopeText(files){
  return JSON.stringify({files})
}

// Scripted model port: replays canned replies in order (fixture for unit tests only). Records every
// request so tests can assert on prompts. It never reads env and never performs IO.
export function fakeModel(replies=[]){
  const calls=[]
  const queue=[...replies]
  return {
    calls,
    complete:async req=>{
      calls.push(req)
      const next=queue.shift()
      if(next instanceof Error)throw next
      if(next===undefined)return {id:'resp-fixture-'+String(calls.length),model:'fixture-model',text:'{}'}
      return {id:'resp-fixture-'+String(calls.length),model:'fixture-model',
        text:typeof next==='function'?next(req):next}
    },
  }
}

export function tmpRun(t,label='sim'){
  const dir=mkdtempSync(join(tmpdir(),'tally-sim-'+label+'-'))
  t.after(()=>{try{rmSync(dir,{recursive:true,force:true})}catch{/* best effort */}})
  return dir
}

export async function fullProject(t,{model}={}){
  const {createSimulationProject}=await import('../../../../apps/tally-host/src/simulation-project/index.ts')
  const runDir=tmpRun(t,'run')
  const sim=createSimulationProject({model:model??fakeModel([specEnvelopeText()]),runDir})
  const spec=await sim.generateSpec({title:SPEC_TITLE,requirements:SPEC_REQUIREMENTS})
  if(!spec.ok)throw new Error('fixture spec failed: '+spec.reasons.join(','))
  const review=sim.reviewSpec()
  if(!review.ok)throw new Error('fixture review failed: '+review.reasons.join(','))
  return {sim,runDir}
}

// Drive a project all the way to DONE (deployed) with the valid fixture files.
export async function deployedProject(t){
  const {sim,runDir}=await fullProject(t)
  const impl=await sim.implement({files:validFiles()})
  if(!impl.ok)throw new Error('fixture implement failed: '+impl.reasons.join(','))
  const tested=await sim.runTests()
  if(!tested.ok)throw new Error('fixture runTests failed: '+tested.reasons.join(','))
  const deployed=sim.deploy()
  if(!deployed.ok)throw new Error('fixture deploy failed: '+deployed.reasons.join(','))
  return {sim,runDir,pin:deployed.artifacts.pin}
}
