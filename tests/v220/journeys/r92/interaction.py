"""Mount production React components with isolated data and deterministic pending writes."""
import json
import os
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

web = Path('apps/tally-web').resolve()
source = """
import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {ExchangeWorkspaceDialog} from './src/features/v220/continuity/ExchangeWorkspace.tsx'
import {VersionRecord} from './src/features/v220/versions/index.tsx'
import {ProjectList} from './src/features/v220/projects/index.tsx'
import {ProjectCreateForm} from './src/features/v220/projects/ProjectCreateForm.tsx'
import {Repositories} from './src/features/v220/settings/Repositories.tsx'
import {Engineering} from './src/features/v220/engineering/index.tsx'
const projects=Array.from({length:14},(_,i)=>({projectId:'p'+i,name:'Project '+i,repository:'team/app'+i,live:null,
 versions:[{versionId:'v',name:'v1',goal:'ship',phase:'testing'}]}))
projects[0].repository=''
projects[1].versions=[]
projects[0].versions.push({versionId:'w',name:'v2',goal:'',phase:'testing'})
projects[6].name='中英文混合项目名称WithoutAnySpacesABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789超长测试名称无空格'
const snapshots=[
 {author:'Alpha',phase:'requirements',seq:1,state:'DRAFT',revision:1,digest:'a'.repeat(64),tasks:1,review:null,approval:null,graph:{nodes:['A']}},
 {author:'Beta',phase:'testing',seq:2,state:'REVIEWED',revision:1,digest:'b'.repeat(64),tasks:2,review:{actor:'Rita',reason:'ok'},approval:null,graph:{}},
 {author:'Gamma',phase:'implementation',seq:3,state:'APPROVED',revision:2,digest:'c'.repeat(64),tasks:3,review:null,approval:{actor:'Ada',reason:'yes'},graph:{}},
 {author:'Delta',phase:'operations',seq:4,state:'FROZEN',revision:1,digest:'d'.repeat(64),tasks:1,review:null,approval:null,graph:{}}
]
const record={projectId:'p0',versionId:'v',project:'Project 0',version:'v1',goal:'First\\n\\n<em>plain</em>',acceptance:'Check',
 phases:[],runtime:null,snapshots:{items:snapshots,perPhaseLimit:10,truncated:false}}
const second={...record,versionId:'v2',version:'v2',goal:'Second version',acceptance:'Checked',
 snapshots:{items:[
  {author:'Omega',phase:'testing',seq:9,state:'APPROVED',revision:1,digest:'e'.repeat(64),tasks:1,review:null,approval:null,graph:{}},
  {author:'Psi',phase:'architecture',seq:10,state:'DRAFT',revision:1,digest:'f'.repeat(64),tasks:1,review:null,approval:null,graph:{}}
 ],perPhaseLimit:10,truncated:false}}
window.recordData=record
let boundProject=projects[0]
window.bindCalls=[]
const ports={
 bind:async(id,repository)=>{
  window.bindCalls.push([id,repository])
  if(repository==='org/fail')throw Error('NETWORK')
  boundProject={...boundProject,repository}
  return boundProject
 },
 select:async()=>({projectId:'p0',versionId:'v'}),
 confirmed:()=>{},
 settings:()=>{},
 addVersion:async()=>{throw Error('UNUSED')}
}
const lang=document.documentElement.lang
const client={listMappings:async()=>[]}
function App(){
 const [open,toggle]=useState(false)
 const [which,switchVersion]=useState(0)
 const records=[record,second]
 return <>
  <ProjectList initial={projects} lang={lang} ports={ports}/>
  <button id="switch-version" type="button" onClick={()=>switchVersion(value=>1-value)}>Switch version</button>
  <VersionRecord key={records[which].versionId} data={records[which]} lang={lang==='en'?'en':'zh'}/>
  <ProjectCreateForm projects={projects} lang={lang} ports={{create:()=>new Promise((_,reject)=>{
    window.failWrite=()=>reject(Error('NETWORK'))
  })}}/>
  <Repositories en={lang==='en'} read={async()=>({login:'test',repositories:['a/one','b/two'],complete:true})}/>
  <Engineering choices={[{project:'p',version:'v',name:'UX project',goal:'Ship',acceptance:'Verified'}]}
    scope={{project:'p',version:'v'}} en={lang==='en'} view="requirements"
    initial={{domains:['engineering'],steps:['report'],rules:[],links:[],outputs:[],catalog:[],refs:[],revision:0}}
    save={async()=>{}} follow={async()=>{}} navigate={()=>{}}/>
  <button id="open" onClick={()=>toggle(true)}>Open</button>
  <ExchangeWorkspaceDialog client={client} open={open} onClose={()=>toggle(false)}
    scope={{projectId:'p',versionId:'v'}} mode="inbox" lang={lang} entryPoint="workbench"/>
 </>
}
createRoot(document.getElementById('root')).render(<App/>)
"""
long_name = '中英文混合项目名称WithoutAnySpacesABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789超长测试名称无空格'
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    evidence = Path(os.environ['R92_EVIDENCE_DIR']) if os.environ.get('R92_EVIDENCE_DIR') else None
    if evidence:
        evidence.mkdir(parents=True,exist_ok=True)
    bundle = Path(tmp)/'interaction.js'
    subprocess.run(['node','-e',"require('esbuild').buildSync({stdin:{contents:require('fs').readFileSync(0,'utf8'),loader:'tsx',resolveDir:process.cwd()},jsx:'automatic',bundle:true,outfile:process.argv[1]})",str(bundle)],
                   input=source, cwd=web, text=True, encoding='utf-8', check=True)
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    for width in [390,1280]:
        for lang,theme in [('zh-CN','light'),('en','dark')]:
            en=lang=='en'
            page=browser.new_page(viewport=dict(width=width,height=840))
            page.set_default_timeout(6000)
            errors=[]
            page.on('pageerror',lambda err:errors.append(str(err)))
            page.route('**/*',lambda r:r.fulfill(content_type='text/html',body=f'<!doctype html><html lang="{lang}" data-background="{theme}"><meta charset="utf-8"><main id="root" class="w01-main"></main></html>'))
            page.goto('http://localhost/')
            page.add_style_tag(path=str(web/'src/shell/views/shell.css'))
            page.add_style_tag(path=str(web/'src/features/v220/engineering/style.css'))
            page.add_script_tag(path=str(bundle))
            listing=page.locator('.list-page').first
            search=listing.get_by_role('searchbox')
            search.fill('app13')
            listing.get_by_role('combobox').select_option('-name')
            expect(listing.locator('tbody tr')).to_have_count(1)
            listing.get_by_role('button',name='Reset list' if en else '重置列表').click()
            expect(search).to_be_focused()
            expect(search).to_have_value('')
            expect(listing.get_by_role('combobox')).to_have_value('')
            expect(listing.locator('tbody tr')).to_have_count(12)
            expect(listing.locator('.ux-list-tools [role=status]')).to_have_text('14 results' if en else '共 14 条')
            expect(listing.locator('.ux-overview button').first).to_have_attribute('aria-pressed','true')
            expect(listing.locator('tbody')).to_contain_text(long_name)
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),f'Long project name overflows page at {width}px'
            previous=listing.get_by_role('button',name='Previous' if en else '上一页',exact=True)
            next_page=listing.get_by_role('button',name='Next' if en else '下一页',exact=True)
            expect(previous).to_be_disabled()
            expect(next_page).to_be_enabled()
            next_page.click()
            expect(listing.locator('tbody tr')).to_have_count(2)
            expect(listing.locator('tbody')).to_contain_text('Project 12')
            expect(listing.locator('tbody')).to_contain_text('Project 13')
            expect(listing.locator('.ux-list-tools')).to_contain_text('2 / 2')
            expect(previous).to_be_enabled()
            expect(next_page).to_be_disabled()
            previous.click()
            expect(listing.locator('tbody tr')).to_have_count(12)
            expect(listing.locator('tbody')).to_contain_text('Project 0')
            expect(listing.locator('.ux-list-tools')).to_contain_text('1 / 2')
            expect(previous).to_be_disabled()
            listing.locator('.ux-overview button').nth(2).click()
            expect(listing.locator('tbody tr')).to_have_count(1)
            expect(listing.locator('tbody')).to_contain_text('Project 1')
            expect(listing.locator('.ux-overview button').nth(2)).to_have_attribute('aria-pressed','true')
            listing.get_by_role('button',name='Reset list' if en else '重置列表').click()
            expect(listing.locator('tbody tr')).to_have_count(12)
            expect(search).to_be_focused()
            expect(search).to_have_value('')
            expect(listing.locator('.ux-overview button').first).to_have_attribute('aria-pressed','true')
            expect(listing.locator('.ux-overview button').nth(2)).to_have_attribute('aria-pressed','false')
            expect(listing.locator('tbody')).to_contain_text(long_name)
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),f'Long project name overflows page at {width}px'
            listing.locator('.ux-overview button').nth(1).click()
            expect(listing.locator('tbody tr')).to_have_count(1)
            expect(listing.locator('tbody')).to_contain_text('Project 0')
            expect(listing.locator('.ux-overview button').nth(1)).to_have_attribute('aria-pressed','true')
            listing.locator('.ux-overview button').first.click()
            expect(listing.locator('tbody tr')).to_have_count(12)
            expect(listing.locator('.ux-overview button').first).to_have_attribute('aria-pressed','true')
            listing.locator('.ux-overview button').nth(1).click()
            expect(listing.locator('tbody tr')).to_have_count(1)
            listing.get_by_role('button',name='Project 0',exact=True).click()
            versions=page.locator('.ux-versions')
            versions.get_by_label('v1',exact=True).check()
            versions.locator('.ux-overview button').nth(1).click()
            expect(versions.locator('tbody tr')).to_have_count(1)
            expect(versions.locator('tbody')).to_contain_text('v2')
            expect(versions.locator('.list-hint')).to_contain_text('v1')
            versions.locator('.ux-overview button').nth(2).click()
            expect(versions.locator('.ux-overview button').nth(2)).to_contain_text('With goal' if en else '已有目标')
            expect(versions.locator('tbody tr')).to_have_count(1)
            expect(versions.locator('tbody')).to_contain_text('v1')
            expect(versions.locator('tbody')).not_to_contain_text('v2')
            expect(versions.locator('.ux-overview button').nth(2)).to_have_attribute('aria-pressed','true')
            versions.get_by_role('button',name='Reset list' if en else '重置列表').click()
            expect(versions.locator('tbody tr')).to_have_count(2)
            expect(versions.locator('.ux-overview button').first).to_have_attribute('aria-pressed','true')
            expect(versions.get_by_role('searchbox')).to_be_focused()
            expect(versions.get_by_role('searchbox')).to_have_value('')
            expect(versions.get_by_label('v1',exact=True)).to_be_checked()
            versions.locator('.ux-overview button').first.click()
            expect(versions.get_by_label('v1',exact=True)).to_be_checked()
            repo_form=versions.locator('form.ux-inline')
            repo_input=repo_form.locator('input[name=repository]')
            repo_save=repo_form.get_by_role('button',name='Save' if en else '保存',exact=True)
            expect(repo_input).to_have_value('')
            repo_input.fill('org/fail')
            repo_save.click()
            expect(versions.get_by_role('alert')).to_have_text('Unconfirmed. Check session, revision and connection.' if en else '操作未确认，请核对登录、版本和连接')
            expect(repo_input).to_have_value('org/fail')
            expect(repo_save).to_be_enabled()
            assert page.evaluate('window.bindCalls.at(-1)')==['p0','org/fail']
            repo_input.fill('org/good')
            repo_save.click()
            expect(versions.get_by_text('Saved' if en else '已保存',exact=True)).to_be_visible()
            expect(versions.get_by_role('alert')).to_have_count(0)
            expect(repo_input).to_have_value('org/good')
            expect(repo_save).to_be_enabled()
            assert page.evaluate('window.bindCalls.at(-1)')==['p0','org/good']
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            page.get_by_role('button',name='Projects' if en else '项目',exact=True).click()
            expect(listing.locator('tbody tr')).to_have_count(0)
            expect(listing.locator('.list-empty')).to_contain_text('No records in this category' if en else '当前分类下暂无记录')
            listing.get_by_role('button',name='Reset list' if en else '重置列表').click()
            expect(listing.locator('tbody tr')).to_have_count(12)
            expect(listing.locator('.ux-overview button').first).to_have_attribute('aria-pressed','true')
            expect(listing.locator('tbody')).to_contain_text('org/good')
            expect(listing.locator('tbody')).to_contain_text(long_name)
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            record=page.locator('.version-record')
            expect(record.locator('.ux-brief dd').first.locator('p')).to_have_count(2)
            expect(record.locator('em')).to_have_count(0)
            snapshot_search=record.get_by_role('searchbox')
            snapshot_items=record.locator('ol li')
            snapshot_search.fill('Requirements' if en else '需求')
            expect(snapshot_items).to_have_count(1)
            expect(snapshot_items.first).to_contain_text('Alpha')
            snapshot_search.fill('Beta')
            expect(snapshot_items).to_have_count(1)
            expect(snapshot_items).to_contain_text('Beta')
            snapshot_search.fill('Reviewed' if en else '已审核')
            expect(snapshot_items).to_have_count(1)
            expect(snapshot_items).to_contain_text('Beta')
            snapshot_search.fill('Gamma')
            expect(snapshot_items).to_have_count(1)
            expect(snapshot_items).to_contain_text('Gamma')
            snapshot_search.fill('dddddddd')
            expect(snapshot_items).to_have_count(1)
            expect(snapshot_items).to_contain_text('Delta')
            snapshot_search.fill('no-such-snapshot')
            expect(snapshot_items).to_have_count(0)
            expect(record.locator('.list-empty')).to_contain_text('No matches. Try a shorter keyword or reset filters.' if en else '没有匹配项，请缩短关键词或重置筛选。')
            expect(record.locator('.ux-list-tools [role=status]')).to_have_text('0 / 4')
            record.get_by_role('button',name='Reset' if en else '重置',exact=True).click()
            expect(snapshot_search).to_have_value('')
            expect(snapshot_search).to_be_focused()
            expect(snapshot_items).to_have_count(4)
            expect(record.locator('.list-empty')).to_have_count(0)
            expect(record.locator('.ux-list-tools [role=status]')).to_have_text('4 / 4')
            snapshot_search.fill('Gamma')
            expect(snapshot_items).to_have_count(1)
            with page.expect_download() as download_info:
                record.get_by_role('button',name='Export JSON' if en else '导出 JSON',exact=True).click()
            download=download_info.value
            assert download.failure() is None
            assert download.suggested_filename=='version-record-p0-v.json'
            exported=json.loads(Path(download.path()).read_text(encoding='utf-8'))
            assert exported==page.evaluate('window.recordData')
            assert len(exported['snapshots']['items'])==4
            page.locator('#switch-version').click()
            expect(record.locator('h2')).to_have_text('Project 0 · v2')
            expect(record.get_by_role('searchbox')).to_have_value('')
            expect(record.locator('ol li')).to_have_count(2)
            expect(record.locator('ol')).to_contain_text('Omega')
            expect(record.locator('ol')).to_contain_text('Psi')
            record.get_by_role('searchbox').fill('Omega')
            expect(record.locator('ol li')).to_have_count(1)
            expect(record.locator('ol li')).to_contain_text('Omega')
            page.locator('#switch-version').click()
            expect(record.locator('h2')).to_have_text('Project 0 · v1')
            expect(record.get_by_role('searchbox')).to_have_value('')
            expect(record.locator('ol li')).to_have_count(4)
            form=page.locator('.project-create')
            name=form.locator('input[name=name]')
            name.fill('Project 1')
            submit=form.get_by_role('button')
            submit.click()
            expect(name).to_be_focused()
            expect(name).to_have_attribute('aria-invalid','true')
            expect(form.get_by_role('alert')).to_be_visible()
            name.fill('Unique')
            repo=form.locator('input[name=repository]')
            repo.fill('bad')
            submit.click()
            expect(repo).to_be_focused()
            repo.fill('org/repo')
            submit.click()
            expect(submit).to_be_disabled()
            expect(form.get_by_role('progressbar')).to_be_visible()
            page.evaluate('window.failWrite()')
            expect(submit).to_be_enabled()
            expect(form.get_by_role('progressbar')).to_have_count(0)
            expect(name).to_have_value('Unique')
            expect(repo).to_have_value('org/repo')
            page.get_by_role('button',name='Sync repositories' if en else '同步仓库').click()
            page.get_by_label('Owner' if en else '账号或组织',exact=True).select_option('b')
            expect(page.get_by_text('b/two')).to_be_visible()
            expect(page.get_by_text('a/one')).to_have_count(0)
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            trigger=page.locator('#open')
            trigger.click()
            close=page.get_by_test_id('gemini-exchange-close')
            expect(close).to_be_focused()
            page.keyboard.press('Tab')
            for key,tab in [('ArrowLeft','reply'),('Home','inbox'),('ArrowRight','outbox'),('End','reply')]:
                page.keyboard.press(key)
                button=page.get_by_test_id('exchange-tab-'+tab)
                expect(button).to_be_focused()
                expect(button).to_have_attribute('aria-selected','true')
                expect(page.get_by_role('tabpanel')).to_have_attribute('aria-labelledby','exchange-tab-'+tab)
            panel=page.get_by_test_id('gemini-exchange-panel')
            assert panel.evaluate('el=>el.scrollWidth<=el.clientWidth')
            assert panel.evaluate("""el=>{
                const probe=document.createElement('span')
                probe.style.backgroundColor='var(--t-panel)'
                el.append(probe)
                const color=getComputedStyle(probe).backgroundColor
                probe.remove()
                return color!=='rgba(0, 0, 0, 0)' && getComputedStyle(el).backgroundColor===color
            }""")
            page.keyboard.press('Escape')
            expect(trigger).to_be_focused()
            expect(page.get_by_role('dialog')).to_have_count(0)
            stages=page.locator('.eng-stages')
            expect(stages.get_by_role('button')).to_have_count(5)
            if width==390:
                for button in stages.get_by_role('button').all():
                    lines=button.evaluate("el=>{const range=document.createRange();range.selectNodeContents(el);return range.getClientRects().length}")
                    assert lines==1, f'Stage label wrapped at 390px: {button.inner_text()!r} -> {lines} lines'
            if evidence:
                page.screenshot(path=str(evidence/f'interaction-{width}-{lang}-{theme}.png'),full_page=True)
            assert not errors,errors
            print('PASS',width,lang,theme,flush=True)
            page.close()
    browser.close()
