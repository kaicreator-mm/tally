import os,subprocess,tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
root=Path('apps/tally-web').resolve()
with tempfile.TemporaryDirectory() as tmp,sync_playwright() as api:
 b=api.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
 p=b.new_page()
 p.set_default_timeout(4000)
 def mount(src):
  file=Path(tmp,'view.js')
  subprocess.run(['node','-e',"require('esbuild').buildSync({stdin:{contents:require('fs').readFileSync(0,'utf8'),loader:'tsx',resolveDir:process.cwd()},jsx:'automatic',bundle:true,outfile:process.argv[1]})",str(file)],input="import {createRoot} from 'react-dom/client';const root=createRoot(document.getElementById('root'));"+src,text=True,cwd=root,check=True)
  p.set_content('<div id="root"></div>')
  p.add_script_tag(path=str(file))
 btn=lambda title:p.get_by_role("button",name=title,exact=True)
 mount("""
 import {TaskPage} from './src/features/v220/task-detail/TaskPage.tsx'
 const target={projectId:'p',versionId:'v',phase:'testing',taskId:'D2'}
 const attempts=['failed','passed'].map((status,i)=>({status,attemptId:'a'+i,startedAt:'today',adapter:'codex',exitCode:1-i}))
 const load=async(id,g)=>({next:null,rows:(g==='logs'?['out','err']:id==='a1'?['commit1','commit2']:[]).map(label=>({attemptId:id,kind:g==='logs'?'log':'commit',label:id+label}))})
 root.render(<TaskPage target={target} status="passed" attempts={attempts} load={load}/>)
 """)
 expect(p.get_by_text('a0out')).to_be_visible()
 p.get_by_role('tab',name='Git 提交').click()
 expect(p.get_by_text('没有记录')).to_be_visible()
 btn('执行尝试 1 · 历史 · a1 · passed').click()
 expect(p.locator('li')).to_have_count(2)
 p.get_by_role('tab',name='执行日志').click()
 expect(p.get_by_text('a1err')).to_be_visible()
 search=p.get_by_role('searchbox')
 search.fill('ERR')
 expect(p.locator('li')).to_have_count(1)
 btn('重置').click()
 expect(search).to_be_focused()
 expect(p.locator('li')).to_have_count(2)
 logs_tab=p.get_by_role('tab',name='执行日志',exact=True)
 commits_tab=p.get_by_role('tab',name='Git 提交',exact=True)
 artifacts_tab=p.get_by_role('tab',name='制品',exact=True)
 expect(p.get_by_role('tab')).to_have_count(4)
 logs_tab.focus()
 expect(logs_tab).to_be_focused()
 logs_tab.press('ArrowRight')
 expect(commits_tab).to_be_focused()
 expect(commits_tab).to_have_attribute('aria-selected','true')
 expect(commits_tab).to_have_attribute('tabindex','0')
 expect(logs_tab).to_have_attribute('aria-selected','false')
 expect(logs_tab).to_have_attribute('tabindex','-1')
 expect(p.get_by_role('tabpanel')).to_have_attribute('aria-labelledby',commits_tab.get_attribute('id'))
 expect(p.get_by_text('a1commit1')).to_be_visible()
 commits_tab.press('Home')
 expect(logs_tab).to_be_focused()
 expect(logs_tab).to_have_attribute('aria-selected','true')
 expect(commits_tab).to_have_attribute('tabindex','-1')
 expect(p.get_by_text('a1err')).to_be_visible()
 logs_tab.press('End')
 expect(artifacts_tab).to_be_focused()
 expect(artifacts_tab).to_have_attribute('aria-selected','true')
 expect(artifacts_tab).to_have_attribute('tabindex','0')
 expect(logs_tab).to_have_attribute('aria-selected','false')
 expect(p.get_by_role('tabpanel')).to_have_attribute('aria-labelledby',artifacts_tab.get_attribute('id'))
 artifacts_tab.press('Home')
 expect(logs_tab).to_be_focused()
 expect(logs_tab).to_have_attribute('aria-selected','true')
 expect(artifacts_tab).to_have_attribute('aria-selected','false')
 expect(p.get_by_text('a1err')).to_be_visible()
 p.goto('about:blank')
 mount("""
 import {ResourceViewer} from './src/features/v220/task-detail/TaskPage.tsx'
 let fails=true
 const load=async(id,g,c)=>{
  if(c&&fails){fails=false;throw Error()}
  return {rows:[{attemptId:id,kind:'log',label:c?'second':'first'}],next:c?null:'cursor'}
 }
 root.render(<ResourceViewer id="attempt" group="logs" lang="en" load={load}/>)
 """)
 btn('Next').click()
 expect(p.get_by_text('first')).to_be_visible()
 btn('Retry page').click()
 expect(p.get_by_text('second')).to_be_visible()
 expect(p.get_by_text('first')).to_have_count(0)
 p.goto('about:blank')
 mount("""
 import {ResourceViewer} from './src/features/v220/task-detail/TaskPage.tsx'
 const digest='f'.repeat(64)
 const row={attemptId:'attempt',kind:'artifact',label:'Expired artifact',refId:'ref-exp',digest}
 window.opened=[]
 const load=async()=>({rows:[row],next:null})
 const open=async r=>{window.opened.push(r.label);return {attemptId:r.attemptId,refId:r.refId,digest:r.digest,expires:Date.now()-1000,allowed:true,kind:'link',value:'https://example.org/expired-secret'}}
 root.render(<ResourceViewer id="attempt" group="artifacts" lang="en" load={load} open={open}/>)
 """)
 btn('Expired artifact').click()
 expect(p.get_by_role('alert')).to_be_visible()
 assert p.evaluate('window.opened')==['Expired artifact']
 expect(p.locator('a')).to_have_count(0)
 expect(p.get_by_text('Open link',exact=True)).to_have_count(0)
 expect(p.locator('pre')).to_have_count(0)
 expect(p.get_by_text('https://example.org/expired-secret')).to_have_count(0)
 expect(btn('Retry page')).to_have_count(0)
 p.goto('about:blank')
 mount("""
 import {ResourceViewer} from './src/features/v220/task-detail/TaskPage.tsx'
 const digest='a'.repeat(64)
 const row={attemptId:'attempt',kind:'artifact',label:'Denied artifact',refId:'ref-deny',digest}
 window.opened=[]
 const load=async()=>({rows:[row],next:null})
 const open=async r=>{window.opened.push(r.label);return {attemptId:r.attemptId,refId:r.refId,digest:r.digest,expires:Date.now()+60000,allowed:false,kind:'text',value:'DENIED_PREVIEW_SECRET'}}
 root.render(<ResourceViewer id="attempt" group="artifacts" lang="en" load={load} open={open}/>)
 """)
 btn('Denied artifact').click()
 expect(p.get_by_role('alert')).to_be_visible()
 assert p.evaluate('window.opened')==['Denied artifact']
 expect(p.locator('pre')).to_have_count(0)
 expect(p.get_by_text('DENIED_PREVIEW_SECRET')).to_have_count(0)
 expect(p.locator('a')).to_have_count(0)
 expect(btn('Retry page')).to_have_count(0)
 b.close()
