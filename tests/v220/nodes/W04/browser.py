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
 import {StageView} from './src/features/v220/tasks/StageView.tsx'
 const phases=['requirements','architecture','implementation','testing','operations']
 root.render(<>{phases.map(phase=>{
 const scope={projectId:'p',versionId:'v',phase},key=taskId=>({...scope,taskId})
 const n=(id,...d)=>({key:key(id),dependsOn:d.map(key),goal:id,inputs:[],expected:['out'],criteria:['test'],rev:1,executor:{mode:'agent',adapterId:'codex',profileRevision:1,writeSet:['src/'+id],capabilities:['edit']}})
 return <StageView key={phase} graph={{...scope,nodes:[n('A'),n('B'),n('C','A','B')],revision:1,policyRevision:1,upstreamDigests:[]}}
 status={{A:{state:'READY',ready:true,reviewed:true,gaps:[]},B:{state:'PAUSE_REQUESTED',ready:false,gaps:[]}}}
 gaps={['A>C']} reviewed={true} open={k=>window.opened=k.phase}/>
 })}</>)
 """)
 expect(btn('调整')).to_have_count(5)
 expect(p.get_by_text('暂停请求待确认')).to_have_count(5)
 expect(btn('执行').first).to_be_disabled()
 btn('A · A').nth(3).press('Enter')
 assert p.evaluate('window.opened')=='testing'
 b.close()
