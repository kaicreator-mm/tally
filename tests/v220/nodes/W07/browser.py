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
  subprocess.run([str(root/'node_modules/.bin/esbuild'),'--bundle','--loader=tsx','--jsx=automatic','--outfile='+str(file)],input="import {createRoot} from 'react-dom/client';const root=createRoot(document.getElementById('root'));"+src,text=True,cwd=root,check=True)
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
 btn('Git 提交').click()
 expect(p.get_by_text('没有记录')).to_be_visible()
 btn('执行尝试 1 · 历史 · a1 · passed').click()
 expect(p.locator('li')).to_have_count(2)
 btn('执行日志').click()
 expect(p.get_by_text('a1err')).to_be_visible()
 b.close()
