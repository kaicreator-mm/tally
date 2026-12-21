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
 import {SpecViewer} from './src/features/v220/specifications/SpecViewer.tsx'
 const list=['a','b'].map(x=>({path:'docs/'+x,hash:x.repeat(64),review:'a'.repeat(64),approved:true,sources:['r1'],tasks:['D2'],counterexamples:['deny '+x],content:x}))
 root.render(<SpecViewer list={list} selected={['docs/b']} frozen={true} scope="orders" revision="v1" navigate={(k,id)=>window.went=id}/>)
 """)
 btn('b').click()
 expect(p.get_by_text('deny b')).to_be_visible()
 expect(btn('发布任务')).to_be_disabled()
 btn('r1').click()
 assert p.evaluate('window.went')=='r1'
 b.close()
