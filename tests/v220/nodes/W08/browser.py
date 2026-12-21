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
 p.route('**/*',lambda r:r.fulfill(body='<div id="root"></div>',content_type='text/html'))
 p.goto('http://localhost/')
 mount("""
 import {Editor} from './src/features/v220/editor/Editor.tsx'
 import {draftKey} from './src/features/v220/editor/index.ts'
 const f={subject:'a',projectId:'p',versionId:'v',phase:'implementation',taskId:'D2',path:'src/a',baseTree:'a'.repeat(40),blob:'b'.repeat(40),text:'old',writable:true}
 window.sends=0
 root.render(<Editor initial={f} drafts={new Map()} read={async()=>window.stale?{...f,blob:'c'.repeat(40),text:'new'}:f}
 save={async x=>({command:x.command,requestId:String(++window.sends),scope:draftKey(f)})}/>)
 """)
 p.get_by_label('修改后').fill('my draft')
 p.get_by_label('修订原因').fill('fix')
 btn('预览差异').click()
 p.evaluate('window.stale=true')
 btn('保存并请求重验').click()
 expect(p.get_by_role('alert')).to_be_visible()
 expect(p.get_by_label('修改后')).to_have_value('my draft')
 btn('读取最新版本').click()
 btn('重新确认并保留草稿').click()
 btn('预览差异').click()
 btn('保存并请求重验').click()
 expect(p.get_by_text('已交回原任务')).to_be_visible()
 assert p.evaluate('window.sends')==1
 b.close()
