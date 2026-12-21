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
 import {ConversationPage} from './src/features/v220/conversations/ConversationPage.tsx'
 let v={subject:'a',id:'session',projectId:'orders',versionId:'v2',taskId:'D2',last:0,revision:1,targetRevision:2,checkpoint:0,rounds:[],messages:[],fields:[]}
 const ports={append:async(id,rev,m)=>{
  if(!window.sent){window.sent=m.clientMessageId;throw Error()}
  if(!v.last&&window.sent!==m.clientMessageId)throw Error()
  return v={...v,last:v.last+1,revision:rev+1,messages:[...v.messages,{seq:v.last+1,text:m.event.text}]}
 },finish:async(id,c)=>v={...v,revision:v.revision+1,checkpoint:v.last,rounds:[...v.rounds,{requestId:c.commandId,text:'summary',fromExclusive:c.expectedCheckpoint,toInclusive:c.throughSeq}]}}
 root.render(<ConversationPage initial={v} ports={ports}/>)
 """)
 box=p.get_by_label('继续输入')
 box.fill('first')
 btn('发送').click()
 expect(box).to_have_value('first')
 btn('发送').click()
 btn('完成').click()
 box.fill('second')
 btn('发送').click()
 btn('完成').click()
 expect(p.locator('summary')).to_have_count(2)
 expect(box).to_be_enabled()
 b.close()
