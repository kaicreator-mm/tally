"""Regression for controlled preference edits moving between System and Agent."""
from pathlib import Path
from tempfile import TemporaryDirectory
from subprocess import run
from playwright.sync_api import sync_playwright, expect
import os

root = Path('apps/tally-web').resolve()
source = """
import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Settings} from './src/features/v220/settings/Settings.tsx'
window.preferenceCalls=[]
window.preferenceAttempts=[]
window.peerCalls=[]
window.failNext=false
function App(){
 const [prefs,setPrefs]=useState({language:'zh-CN',background:'system',agentConcurrency:3})
 const [peer,showPeer]=useState(false)
 const [shared,showShared]=useState(false)
 const [peerPrefs,setPeerPrefs]=useState({language:'zh-CN',background:'system',agentConcurrency:3})
 const ports={
  preferences:async(language,background,agentConcurrency)=>{
   window.preferenceAttempts.push([language,background,agentConcurrency])
   if(window.failNext){window.failNext=false;throw Error('NETWORK')}
   window.preferenceCalls.push([language,background,agentConcurrency])
   setPrefs({language,background,agentConcurrency})
  }
 }
 const peerPorts={
  preferences:async(language,background,agentConcurrency)=>{
   window.peerCalls.push([language,background,agentConcurrency])
   setPeerPrefs({language,background,agentConcurrency})
  }
 }
 return <>
  <div id="primary">
   <Settings subject="owner" accountName="owner" projectId="" profiles={[]} ports={ports}
    lang={prefs.language} background={prefs.background} agentConcurrency={prefs.agentConcurrency} initialKind="System"/>
  </div>
  <button id="peer-toggle" type="button" onClick={()=>showPeer(true)}>Mount peer</button>
  {peer&&<div id="peer">
   <Settings subject="reader" accountName="reader" projectId="" profiles={[]} ports={peerPorts}
    lang={peerPrefs.language} background={peerPrefs.background} agentConcurrency={peerPrefs.agentConcurrency} initialKind="System"/>
  </div>}
  <button id="shared-toggle" type="button" onClick={()=>showShared(true)}>Mount shared</button>
  {shared&&<div id="shared">
   <Settings shared subject="owner" projectId="" profiles={[{projectId:'@services',kind:'Agent',alias:'shared',address:'localhost',port:8100,policy:'OFF',credential:'host',revision:1}]}
    ports={ports} lang="zh-CN" initialKind="Agent"/>
  </div>}
 </>
}
createRoot(document.getElementById('root')).render(<App/>)
"""
with TemporaryDirectory() as d, sync_playwright() as pw:
    js = Path(d, 'app.js')
    run(['node','-e',"require('esbuild').buildSync({stdin:{contents:require('fs').readFileSync(0,'utf8'),loader:'tsx',resolveDir:process.cwd()},jsx:'automatic',bundle:true,outfile:process.argv[1]})",str(js)], input=source, cwd=root, text=True, check=True)
    b = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    p = b.new_page()
    p.set_default_timeout(4000)
    p.set_content('<div id="root"></div>')
    p.add_script_tag(path=str(js))
    button = lambda name: p.get_by_role('button', name=name, exact=True)

    p.get_by_label('背景').select_option('light')
    expect(p.get_by_text('更改尚未保存')).to_be_visible()
    button('撤销更改').click()
    expect(p.get_by_label('背景')).to_have_value('system')
    assert p.evaluate('window.preferenceCalls.length') == 0
    p.get_by_label('语言').select_option('en')
    p.get_by_label('背景').select_option('dark')
    button('保存').click()
    expect(p.get_by_text('已保存', exact=True)).to_be_visible()
    expect(p.get_by_label('Language')).to_have_value('en')
    assert p.evaluate('window.preferenceCalls.at(-1)') == ['en', 'dark', 3]
    print('SYSTEM_LANGUAGE_BACKGROUND_SAVE_PASS')

    button('Agent').click()
    concurrency = p.get_by_label('Max concurrent tasks')
    concurrency.select_option('5')
    button('Save concurrency').click()
    expect(p.get_by_text('Saved', exact=True)).to_be_visible()
    expect(concurrency).to_have_value('5')
    assert p.evaluate('window.preferenceCalls.at(-1)') == ['en', 'dark', 5]
    print('AGENT_CONCURRENCY_SAVE_WITHOUT_TAB_RESET_PASS')

    button('Account').click()
    expect(p.get_by_label('Language')).to_have_value('en')
    expect(p.get_by_label('Background')).to_have_value('dark')
    expect(p.get_by_label('Max concurrent tasks')).to_have_value('5')
    button('Save').click()
    expect(p.get_by_text('Saved', exact=True)).to_be_visible()
    assert p.evaluate('window.preferenceCalls.at(-1)') == ['en', 'dark', 5]
    assert p.evaluate('window.preferenceCalls.length') == 3
    print('SYSTEM_RESAVE_PRESERVES_AGENT_CONCURRENCY_PASS')

    p.get_by_label('Max concurrent tasks').select_option('4')
    button('Save').click()
    expect(p.get_by_text('Saved', exact=True)).to_be_visible()
    button('Agent').click()
    expect(p.get_by_label('Max concurrent tasks')).to_have_value('4')
    assert p.evaluate('window.preferenceCalls.at(-1)') == ['en', 'dark', 4]
    assert p.evaluate('window.preferenceCalls.length') == 4
    print('SYSTEM_TO_AGENT_USES_LATEST_CONCURRENCY_PASS')

    button('Account').click()
    expect(p.get_by_label('Language')).to_have_value('en')
    expect(p.get_by_label('Background')).to_have_value('dark')
    expect(p.get_by_label('Max concurrent tasks')).to_have_value('4')
    p.get_by_label('Language').select_option('zh-CN')
    p.get_by_label('Background').select_option('light')
    p.get_by_label('Max concurrent tasks').select_option('6')
    expect(p.get_by_text('Unsaved changes')).to_be_visible()
    assert p.get_by_role('button', name='Discard changes', exact=True).count() == 1
    assert p.evaluate('window.preferenceCalls.length') == 4
    button('Discard changes').click()
    expect(p.get_by_label('Language')).to_have_value('en')
    expect(p.get_by_label('Background')).to_have_value('dark')
    expect(p.get_by_label('Max concurrent tasks')).to_have_value('4')
    expect(p.get_by_text('Unsaved changes')).to_have_count(0)
    assert p.evaluate('window.preferenceCalls.length') == 4
    print('MULTI_FIELD_UNSAVED_ONE_CLICK_UNDO_PASS')

    p.get_by_label('Language').select_option('zh-CN')
    p.get_by_label('Background').select_option('light')
    p.get_by_label('Max concurrent tasks').select_option('6')
    expect(p.get_by_text('Unsaved changes')).to_be_visible()
    p.evaluate('window.failNext=true')
    button('Save').click()
    expect(p.get_by_text('Unconfirmed. Check session, revision and connection.', exact=True)).to_be_visible()
    expect(p.get_by_label('Language')).to_have_value('zh-CN')
    expect(p.get_by_label('Background')).to_have_value('light')
    expect(p.get_by_label('Max concurrent tasks')).to_have_value('6')
    expect(p.get_by_text('Unsaved changes')).to_be_visible()
    assert p.evaluate('window.preferenceCalls.length') == 4
    assert p.evaluate('window.preferenceAttempts.at(-1)') == ['zh-CN', 'light', 6]
    button('Save').click()
    expect(p.get_by_text('Saved', exact=True)).to_be_visible()
    expect(p.get_by_label('语言')).to_have_value('zh-CN')
    expect(p.get_by_label('背景')).to_have_value('light')
    expect(p.get_by_label('最大并发任务数')).to_have_value('6')
    expect(p.get_by_text('更改尚未保存')).to_have_count(0)
    assert p.evaluate('window.preferenceCalls.at(-1)') == ['zh-CN', 'light', 6]
    assert p.evaluate('window.preferenceCalls.length') == 5
    print('PREFERENCES_FAILURE_RETAINS_DRAFT_AND_RETRY_PASS')

    p.get_by_label('语言').select_option('en')
    p.get_by_label('背景').select_option('dark')
    p.get_by_label('最大并发任务数').select_option('5')
    expect(p.get_by_text('更改尚未保存')).to_be_visible()
    assert p.evaluate('window.preferenceCalls.length') == 5
    p.locator('#peer-toggle').click()
    owner = p.locator('#primary')
    reader = p.locator('#peer')
    expect(reader.get_by_role('heading', name='系统账户', exact=True)).to_be_visible()
    expect(owner.locator('dl dd').last).to_have_text('owner')
    expect(reader.locator('dl dd').last).to_have_text('reader')
    expect(reader.get_by_label('语言')).to_have_value('zh-CN')
    expect(reader.get_by_label('背景')).to_have_value('system')
    expect(reader.get_by_label('最大并发任务数')).to_have_value('3')
    expect(reader.get_by_text('更改尚未保存')).to_have_count(0)
    expect(owner.get_by_label('语言')).to_have_value('en')
    expect(owner.get_by_label('背景')).to_have_value('dark')
    expect(owner.get_by_label('最大并发任务数')).to_have_value('5')
    expect(owner.get_by_text('更改尚未保存')).to_be_visible()
    reader.get_by_label('语言').select_option('en')
    reader.get_by_label('背景').select_option('light')
    reader.get_by_label('最大并发任务数').select_option('2')
    expect(reader.get_by_text('更改尚未保存')).to_be_visible()
    expect(owner.get_by_label('语言')).to_have_value('en')
    expect(owner.get_by_label('背景')).to_have_value('dark')
    expect(owner.get_by_label('最大并发任务数')).to_have_value('5')
    expect(owner.get_by_text('更改尚未保存')).to_be_visible()
    reader.get_by_role('button', name='保存', exact=True).click()
    expect(reader.get_by_text('已保存', exact=True)).to_be_visible()
    expect(reader.get_by_label('Language')).to_have_value('en')
    expect(reader.get_by_label('Background')).to_have_value('light')
    expect(reader.get_by_label('Max concurrent tasks')).to_have_value('2')
    assert p.evaluate('window.peerCalls') == [['en', 'light', 2]]
    assert p.evaluate('window.preferenceCalls.length') == 5
    expect(owner.get_by_label('语言')).to_have_value('en')
    expect(owner.get_by_label('背景')).to_have_value('dark')
    expect(owner.get_by_label('最大并发任务数')).to_have_value('5')
    expect(owner.get_by_text('更改尚未保存')).to_be_visible()
    owner.get_by_role('button', name='撤销更改', exact=True).click()
    expect(owner.get_by_label('语言')).to_have_value('zh-CN')
    expect(owner.get_by_label('背景')).to_have_value('light')
    expect(owner.get_by_label('最大并发任务数')).to_have_value('6')
    expect(owner.get_by_text('更改尚未保存')).to_have_count(0)
    expect(reader.get_by_label('Language')).to_have_value('en')
    expect(reader.get_by_label('Background')).to_have_value('light')
    expect(reader.get_by_label('Max concurrent tasks')).to_have_value('2')
    assert p.evaluate('window.preferenceCalls.length') == 5
    print('TWO_SUBJECT_DRAFT_ISOLATION_PASS')
    p.locator('#shared-toggle').click()
    shared = p.locator('#shared')
    expect(shared.locator('h2')).to_have_text('共享服务与账户')
    expect(shared.locator('fieldset legend')).to_contain_text('Agent · r1')
    expect(shared.get_by_text('请先选择项目', exact=False)).to_have_count(0)
    expect(owner.locator('h2').first).to_have_text('项目设置')
    print('SHARED_AND_PROJECT_CONFIGURATION_SCOPE_PASS')
    b.close()
