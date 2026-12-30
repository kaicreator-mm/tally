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
function App(){
 const [prefs,setPrefs]=useState({language:'zh-CN',background:'system',agentConcurrency:3})
 const ports={
  preferences:async(language,background,agentConcurrency)=>{
   window.preferenceCalls.push([language,background,agentConcurrency])
   setPrefs({language,background,agentConcurrency})
  }
 }
 return <Settings subject="owner" accountName="owner" projectId="" profiles={[]} ports={ports}
  lang={prefs.language} background={prefs.background} agentConcurrency={prefs.agentConcurrency} initialKind="System"/>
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
    b.close()
