"""Build the W10 candidate and drive selection through the W01 hash route in Chromium."""
import os, pathlib, subprocess, tempfile
from playwright.sync_api import sync_playwright, expect
root=pathlib.Path('apps/tally-web').resolve()
script="""
import {createRoot} from 'react-dom/client'
import {Catalog} from './src/features/v220/components/Catalog.tsx'
const scope={projectId:'orders',versionId:'v2'}
const entries=['1','2','3'].map(version=>({name:'csv',version,digest:version.repeat(64),compatible:version!=='3',dependencies:[],source:'catalog'}))
const first={...scope,pins:[entries[0]],revision:1,previous:null,digest:'a'.repeat(64),roots:[{name:'csv',version:'1'}]}
const next={...first,pins:[entries[1]],revision:2,previous:first.digest,digest:'b'.repeat(64),roots:[{name:'csv',version:'2'}]}
let current=first
window.writes=0
const ports={
  load:async()=>({...scope,entries,lock:current,complete:true}),
  readLock:async()=>first,
  previewPin:async()=>({...next,digest:'f'.repeat(64),affected:[{...scope,taskId:'D2',phase:'testing'}]}),
  lockComponent:async(c,d)=>{
    if(d!=='f'.repeat(64)||c.version!=='2'||c.expectedRevision!==1)throw Error()
    window.writes++
    if(!window.stale)current=next
    return next
  }
}
createRoot(document.getElementById('root')).render(<Catalog subject="a" ports={ports} scope={scope}/>)
"""
with tempfile.TemporaryDirectory() as temp,sync_playwright() as pw:
    js=pathlib.Path(temp,'main.js')
    subprocess.run(['node','-e',"require('esbuild').buildSync({stdin:{contents:require('fs').readFileSync(0,'utf8'),loader:'tsx',resolveDir:process.cwd()},jsx:'automatic',bundle:true,outfile:process.argv[1]})",str(js)],input=script,cwd=root,text=True,check=True)
    browser=pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
    for stale in [True,False]:
        page=browser.new_page()
        page.route('**/*',lambda r:r.fulfill(content_type='text/html',body='<div id="root"></div>'))
        page.goto('http://localhost/#/components?projectId=orders&versionId=v2')
        page.evaluate('window.stale='+str(stale).lower())
        page.add_script_tag(path=str(js))
        page.get_by_role('link',name='csv').click()
        expect(page.get_by_text('不兼容')).to_be_visible()
        page.get_by_text('选择版本 2').click()
        page.get_by_text('预览变更').click()
        expect(page.get_by_text('testing / D2')).to_be_visible()
        page.get_by_text('取消').click()
        assert page.evaluate('window.writes')==0
        page.get_by_text('预览变更').click()
        page.get_by_text('确认锁定').click()
        if stale:
            expect(page.get_by_role('alert')).to_be_visible()
            expect(page.get_by_text('已核对新锁',exact=False)).to_have_count(0)
        else:
            expect(page.get_by_role('status')).to_contain_text('#2')
            page.get_by_role('link',name='csv').click()
            page.get_by_text('读取历史锁').click()
            expect(page.get_by_text('csv@1',exact=False)).to_be_visible()
        assert page.evaluate('window.writes')==1
        page.close()
    browser.close()
    print('W10_BROWSER_PASS')
