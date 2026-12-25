// R8.1 C12 (#780) focused tests for the two minimal RUNTIME_GATE remediations:
// 1) inventory.ts go build/test display commands built from argv data with unchanged output contract;
// 2) runtime-gate.mjs checkWebDist exempting ONLY element catalog metadata properties package/skill/
//    browser entry, never import/require/from/dynamic loaders or any other @kaicreator/ string.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {checkWebDist,firstUnexemptSdkAt,gate} from '../../../../../scripts/v220/runtime-gate.mjs'
import {inventoryFromReader} from '../../../../../packages/tally-engineering-business/src/continuity/inventory.ts'

const root=fileURLToPath(new URL('../../../../../',import.meta.url))

test('C12 runtime gate passes on real source tree and staged Web bundle metadata',()=>{
  assert.deepEqual(gate(root),{ok:true,findings:[]})
})

test('inventory go build/test entries keep exact output contract from structured argv',()=>{
  const files={
    'go.mod':'module example.com/sample\n\ngo 1.23\n',
    'README.md':'# Sample Go repo\n',
  }
  const inv=inventoryFromReader({
    list(rel){
      if(rel!=='')return []
      return Object.keys(files).map(name=>({name,kind:'file'}))
    },
    readText(rel){return Object.hasOwn(files,rel)?files[rel]:null},
  },{repoId:'r-go',rootAlias:'ws-go',ref:'main'})
  assert.deepEqual(inv.buildEntries,[{kind:'build',name:'go',command:'go build ./...',source:'go.mod'}])
  assert.deepEqual(inv.testEntries,[{kind:'test',name:'go',command:'go test ./...',source:'go.mod'}])
  assert.ok(!inv.gaps.includes('BUILD_ENTRY_MISSING'))
  assert.ok(!inv.gaps.includes('TEST_ENTRY_MISSING'))
})

test('Web bundle element catalog metadata package/skill/browser entry are allowed (minified and quoted)',()=>{
  const positive=[
    'const e=[{id:"agent.context.window",package:"@kaicreator/de-agent",version:"0.1.0-alpha.4",symbol:"fitHistory",skill:"@kaicreator/de-agent/SKILL.md"}];',
    'const e=[{"package":"@kaicreator/de-core","skill":"@kaicreator/de-core/SKILL.md","browser":{"entry":"@kaicreator/de-ui/browser","symbol":"mountChat"}}];',
    "const e=[{'package':'@kaicreator/de-ui',browser:{symbol:'mountDag',entry:'@kaicreator/de-ui/browser'},skill:'@kaicreator/de-ui/SKILL.md'}];",
    'const e=[{"id":"x", "package": "@kaicreator/de-agent", "skill": "@kaicreator/de-agent/SKILL.md", "browser": {"entry": "@kaicreator/de-ui/browser"}}];', // pretty JSON from index.json
  ]
  for(const text of positive){
    assert.equal(firstUnexemptSdkAt(text),-1,'expected exempt: '+text)
  }
})

test('Web bundle rejects import/require/from/dynamic loaders and any non-metadata @kaicreator/ string',()=>{
  const negative=[
    'const pkg="@kaicreator/de-agent";console.log(pkg)',
    'import"@kaicreator/domain-harness"',
    'import "@kaicreator/domain-harness"',
    'import x from"@kaicreator/domain-harness"',
    'import {a} from "@kaicreator/domain-harness/sub"',
    'export * from "@kaicreator/domain-harness"',
    'const m=require("@kaicreator/domain-harness")',
    'const m=require ("@kaicreator/domain-harness")',
    'const m=await import("@kaicreator/domain-harness")',
    'const m=import( "@kaicreator/domain-harness")',
    'const u=import.meta.resolve("@kaicreator/domain-harness")',
    'const u=import.meta.resolve?.("@kaicreator/domain-harness")',
    'const s="@kaicreator/domain-harness"',
    "const s='@kaicreator/domain-harness'",
    'const arr=["@kaicreator/domain-harness"]',
    'const o={name:"@kaicreator/domain-harness"}',
    'const o={module:"@kaicreator/domain-harness"}',
    'const o={entry:"@kaicreator/not-browser"}', // entry outside browser object is not metadata exemption
    'const o={browser:{nested:{entry:"@kaicreator/de-ui/browser"}}}', // entry nested one level deeper is not direct browser entry
    'const o={browserName:{entry:"@kaicreator/de-ui/browser"}}', // key must be exactly browser
    'const o={myPackage:"@kaicreator/de-agent"}', // key must be exactly package
    'const o={skillUrl:"@kaicreator/de-agent/SKILL.md"}', // key must be exactly skill
    '// package:"@kaicreator/fake"\nimport("@kaicreator/real")', // comment spoof cannot mask a later import
    'package:"@kaicreator/fake" import("@kaicreator/real")', // only metadata literal exempt, other occurrence still caught
    'entry:"@kaicreator/not-browser" require("@kaicreator/domain-harness")',
  ]
  for(const text of negative){
    assert.ok(firstUnexemptSdkAt(text)>=0,'expected rejected: '+text)
  }
})

test('checkWebDist flags a chunk mixing valid metadata with an SDK import and passes clean metadata dist',t=>{
  const dist=mkdtempSync(join(tmpdir(),'r81-c12-gate-'))
  t.after(()=>rmSync(dist,{recursive:true,force:true}))
  mkdirSync(join(dist,'.vite'),{recursive:true})
  mkdirSync(join(dist,'assets'),{recursive:true})
  writeFileSync(join(dist,'.vite','manifest.json'),JSON.stringify({'src/app/main.tsx':{file:'assets/main.js'}}))
  const meta='const e=[{id:"ui.chat.page",package:"@kaicreator/de-ui",skill:"@kaicreator/de-ui/SKILL.md",browser:{entry:"@kaicreator/de-ui/browser",symbol:"mountChat"}}];'
  writeFileSync(join(dist,'assets','main.js'),meta+'console.log(e.length)')
  assert.deepEqual(checkWebDist(dist,dist),[])
  writeFileSync(join(dist,'assets','main.js'),meta+'import("@kaicreator/domain-harness")')
  const findings=checkWebDist(dist,dist)
  assert.equal(findings.length,1)
  assert.equal(findings[0].rule,'WEB_BUNDLE_HAS_SDK')
  assert.ok(findings[0].detail.includes('import('))
})
