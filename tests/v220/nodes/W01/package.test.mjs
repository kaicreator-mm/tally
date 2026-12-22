// W01 as it is written: the shell and the client take the contracts by their public roots and by
// relative path, nothing of the SDK, no credential, every message in both languages; the page loads the
// entry and the entry mounts the shell; the entry stays outside what Node can load, so it is read.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {i18nModule,web} from './fixtures.mjs'

const walk=dir=>readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?walk(join(dir,entry.name)):[join(dir,entry.name)])
const sources=[...walk(join(web,'src/shell')),...walk(join(web,'src/client'))].filter(file=>/\.(ts|tsx)$/.test(file))
const CONTRACT=/^(\.\.\/)+packages\/tally-contracts\/src\/(teams\/)?index\.ts$/
// The views are React components: they take React, and nothing else, from a package.
const VIEW=/^(react|react\/jsx-runtime)$/
const isView=file=>file.endsWith('.tsx')
const SECRET=/gh[pousr]_[A-Za-z0-9]{10,}|github_pat_|sk-[A-Za-z0-9]{8,}|xox[baprs]-|-----BEGIN|Bearer\s/

test('the shell and the client take the contracts by their public roots, by relative path, and nothing else',()=>{
  assert.ok(sources.length>=8)
  const specs=new Set()
  for(const file of sources){
    const text=readFileSync(file,'utf8')
    assert.equal(/^(?:import|export)[^'"]*from\s+['"]@/.test(text),false,'no package import in '+file)
    for(const [,spec] of text.matchAll(/from\s+['"]([^'"]+)['"]/g)){
      specs.add(spec)
      if(spec.startsWith('.'))assert.match(spec,/\.tsx?$/,file+': '+spec)
      else assert.ok(isView(file)&&VIEW.test(spec)||CONTRACT.test(spec),file+': '+spec)
    }
  }
  assert.ok([...specs].some(spec=>spec.endsWith('packages/tally-contracts/src/index.ts')))
})

test('the shell logic loads in Node as it is: erasable syntax only, no JSX outside the views',()=>{
  for(const file of sources){
    const text=readFileSync(file,'utf8')
    if(file.endsWith('.ts')){
      assert.equal(/^[^/]*\b(?:enum|namespace)\s+[A-Za-z_$][\w$]*\s*\{/m.test(text),false,'erasable syntax only: '+file)
      assert.equal(/<\/[A-Za-z]/.test(text),false,'no JSX in a .ts file: '+file)
    }
  }
  const logic=sources.filter(file=>file.endsWith('.ts')&&!file.includes(join('shell','views')))
  for(const file of logic)assert.equal(/from\s+['"]react['"]/.test(readFileSync(file,'utf8')),false,'logic stays out of React: '+file)
})

test('no source, message or manifest of W01 holds a credential, a token or a local path',()=>{
  const files=[...sources,...walk(join(web,'src/i18n/v220/W01')),join(web,'src/app/main.tsx'),join(web,'index.html'),
    join(web,'package.json'),join(web,'package-lock.json')]
  for(const file of files)assert.doesNotMatch(readFileSync(file,'utf8'),SECRET,file)
  for(const file of files.filter(file=>!file.endsWith('package-lock.json')))
    assert.equal(/[DC]:\\(?:xDev|Users)|xDev/i.test(readFileSync(file,'utf8')),false,'no local path in '+file)
})

test('the web manifest names neither the contract package nor the SDK, and keeps React 18',()=>{
  const manifest=JSON.parse(readFileSync(join(web,'package.json'),'utf8'))
  const all={...manifest.dependencies,...manifest.devDependencies}
  assert.equal(/tally-contracts|domain-harness|tally-host/.test(JSON.stringify(all)),false)
  assert.deepEqual([all.react,all['react-dom']],['18.3.1','18.3.1'])
  const lock=readFileSync(join(web,'package-lock.json'),'utf8')
  assert.equal(/tally-contracts|domain-harness/.test(lock),false)
})

test('the page loads the entry and the entry mounts the shell; the legacy shell is left alone',()=>{
  const html=readFileSync(join(web,'index.html'),'utf8')
  assert.match(html,/<script type="module" src="\.\/src\/app\/main\.tsx"><\/script>/)
  assert.match(html,/<div id="root"><\/div>/)
  const entry=readFileSync(join(web,'src/app/main.tsx'),'utf8')
  assert.match(entry,/shell\/views\/index\.tsx/)
  assert.match(entry,/createShell\(/)
  assert.match(entry,/createHashRoutePort\(/)
  assert.doesNotMatch(entry,/from\s+['"]\.\/App\.tsx['"]/)
})

test('every message of the shell exists in both languages, with the same placeholders',async()=>{
  const {W01_MESSAGES}=await i18nModule()
  const [zh,en]=['zh-CN','en'].map(locale=>W01_MESSAGES[locale])
  assert.deepEqual(Object.keys(zh).sort(),Object.keys(en).sort())
  assert.ok(Object.keys(zh).length>=30)
  const placeholders=text=>(text.match(/\{\w+\}/g)??[]).sort()
  for(const key of Object.keys(zh))assert.deepEqual(placeholders(en[key]),placeholders(zh[key]),key)
  for(const locale of ['zh-CN','en'])for(const [key,text] of Object.entries(W01_MESSAGES[locale]))
    assert.equal(typeof text==='string'&&text.trim()!=='',true,locale+' '+key)
})
