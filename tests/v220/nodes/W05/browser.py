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
 import {TestEvidence} from './src/features/v220/quality/TestEvidence.tsx'
 import {ReleaseGate,Runtime} from './src/features/v220/delivery/index.tsx'
 const rows=['failed','passed'].map((state,i)=>({state,candidate:'c'+i,caseId:'TS-04',task:'D2',report:'r'+i,qa:'pending'}))
 root.render(<><TestEvidence rows={rows} open={(k,id)=>window.task=id}/><ReleaseGate value={{candidate:'c1',effects:[],staged:true,independent:true,eligible:true,permit:null,unknown:false,conflict:false}}/>
 <Runtime live="v1" checks={[{id:'read',healthy:false}]} inspect={v=>window.op=v}/></>)
 """)
 p.get_by_text('TS-04 · c0 · failed').click()
 btn('责任任务 D2').click()
 assert p.evaluate('window.task')=='D2'
 expect(btn('申请切换')).to_be_disabled()
 btn('回退').click()
 assert p.evaluate('window.op')=='rollback'
 b.close()
