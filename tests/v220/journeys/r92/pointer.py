"""Linux Chromium pointer check with emulated DPR. Windows native evidence is verified separately."""
import os,tempfile,subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
web=Path('apps/tally-web').resolve()
src="""
import {createRoot} from 'react-dom/client'
import {StageView} from './src/features/v220/tasks/StageView.tsx'
const scope={projectId:'p',versionId:'v',phase:'testing'}
const k=taskId=>({...scope,taskId})
const deps={Q1:[],Q2:['Q1'],Q3:['Q1'],QA:['Q2','Q3']}
const nodes=Object.entries(deps).map(([id,list])=>({key:k(id),goal:'验证 testing '+id,dependsOn:list.map(k)}))
window.opens=[];window.actions=[];window.reads=0
const status=Object.fromEntries(Object.keys(deps).map(id=>[id,{state:'READY',ready:true,reviewed:true,gaps:[]}]))
createRoot(document.querySelector('main')).render(<StageView graph={{...scope,revision:1,nodes}} status={status} reviewed gaps={[]} open={key=>opens.push(key)} action={async(...args)=>actions.push(args)} reload={async()=>{window.reads++}}/>)
"""
with tempfile.TemporaryDirectory() as d,sync_playwright() as api:
 js=Path(d,'bundle.js')
 subprocess.run(['node','-e',"require('esbuild').buildSync({stdin:{contents:require('fs').readFileSync(0,'utf8'),loader:'tsx',resolveDir:process.cwd()},jsx:'automatic',bundle:true,outfile:process.argv[1]})",str(js)],input=src,text=True,cwd=web,check=True)
 b=api.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'])
 for scale in (1,1.25,1.5):
  for width in (390,1280):
   p=b.new_page(viewport={'width':width,'height':820},device_scale_factor=scale)
   p.set_default_timeout(12000)
   p.set_content('<!doctype html><main class="w01-main"></main>')
   p.add_style_tag(path=str(web/'src/shell/views/shell.css'))
   p.add_script_tag(path=str(js))
   wanted=[]
   for vertical in (False,True):
    if vertical:p.get_by_role('button',name='纵向布局').click()
    for key in ('Q1','Q2','Q3','QA'):
     el=p.locator('article button').filter(has_text=key+' ·')
     el.hover()
     before=el.locator("..").bounding_box()
     trace=p.locator('.ux-links strong')
     old=trace.all_text_contents()
     p.mouse.down()
     p.wait_for_timeout(130)
     assert before==el.locator("..").bounding_box(),(scale,width,key,before,el.locator("..").bounding_box())
     assert p.evaluate('window.opens')==wanted
     assert trace.all_text_contents()==old
     p.mouse.up()
     wanted.append(dict(projectId='p',versionId='v',phase='testing',taskId=key))
     expect(p.locator('.ux-links strong')).to_have_text(key)
     assert p.evaluate('window.opens')==wanted
     assert p.evaluate('[window.actions,window.reads]')==[[],0]
   print('PASS',scale,width,len(wanted),flush=True)
   p.close()
 b.close()
