"""Exercise the React screens, with the network boundary supplied explicitly."""
from pathlib import Path
from tempfile import TemporaryDirectory
from subprocess import run
from playwright.sync_api import sync_playwright, expect
import os
root=Path('apps/tally-web').resolve()
source="""
import {createRoot} from 'react-dom/client'
import {Settings} from './src/features/v220/settings/Settings.tsx'
import {ProjectList} from './src/features/v220/projects/index.tsx'
const projectId='orders', initial=[{projectId,name:'Orders',repository:'org/repo',live:null,versions:[
  {versionId:'x',name:'v1',goal:'export',phase:'testing',done:1,total:3,released:false}]}]
const profiles=['LLM','Agent','CI','GitHub','SDK'].map(kind=>({projectId,kind,alias:'local',address:'localhost',port:8100,policy:'PIN',credential:'host',revision:2}))
window.confirmed=0
const ports={probe:async a=>({...a,passed:true,checkId:'probe',expires:Date.now()+5000}),
 save:async({checkId,...a})=>({...a,revision:a.revision+1}),
 select:async()=>({projectId:'wrong',versionId:'x'}),confirmed:()=>window.confirmed++}
createRoot(document.getElementById('root')).render(<><ProjectList initial={initial} ports={ports} lang="zh-CN"/>
 <Settings subject="owner" projectId={projectId} profiles={profiles} ports={ports} lang="zh-CN"/></>)
"""
with TemporaryDirectory() as d,sync_playwright() as pw:
 js=Path(d,'app.js')
 run(['node','-e',"require('esbuild').buildSync({stdin:{contents:require('fs').readFileSync(0,'utf8'),loader:'tsx',resolveDir:process.cwd()},jsx:'automatic',bundle:true,outfile:process.argv[1]})",str(js)],input=source,cwd=root,text=True,check=True)
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
 p=b.new_page()
 p.set_default_timeout(3500)
 p.set_content('<div id="root"></div>')
 p.add_script_tag(path=str(js))
 button=lambda name:p.get_by_role('button',name=name,exact=True)
 button('Agent').click()
 button('检查连接').click()
 expect(button('保存')).to_be_enabled()
 p.get_by_label('端口').fill('8101')
 expect(button('保存')).to_be_disabled()
 p.get_by_label('默认策略').select_option('OFF')
 expect(button('检查连接')).to_be_disabled()
 button('保存').click()
 expect(p.get_by_text('已保存')).to_be_visible()
 for name in ['CI','GitHub','SDK','LLM','个人设置']:button(name).click()
 button('Orders').click()
 p.get_by_label('v1').check()
 button('确认选择').click()
 expect(p.get_by_text('操作未确认',exact=False)).to_be_visible()
 assert p.evaluate('window.confirmed')==0
 b.close()
 print('W02 Chromium assertions passed')
