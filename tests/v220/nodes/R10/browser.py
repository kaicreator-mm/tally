"""Mount the compiled production panel with delayed fixture replies and real Elements."""
import os
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

source = """
import {createRoot} from 'react-dom/client'
import {ExtensionPanel} from './src/features/v220/engineering/ExtensionPanel.tsx'
window.saved=[]
const root=createRoot(document.querySelector('main'))
const preview=(type,facets)=>new Promise(resolve=>setTimeout(()=>resolve({
  type,locks:[{id:type,version:'0.1.0'}],revision:3,digest:type,
  nodes:[{id:'stage-'+type}],missing:type==='model.finetune'?['training']:[]
}),type==='data.dataset'?160:10))
const projectTypes=['data.dataset','software.development','model.finetune','missing'].map(type=>({
 type,facets:[],view:type==='missing'?'unknown':'domain.summary'
}))
window.draw=key=>root.render(<ExtensionPanel key={key} extension={{projectTypes,plan:null,stale:false}}
  revision={3} en={false} preview={preview} save={async value=>window.saved.push(value)}/>)
window.draw(0)
"""
with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
    script = Path(folder)/'panel.js'
    subprocess.run(['node','-e',"""require('esbuild').buildSync({
      stdin:{contents:require('fs').readFileSync(0,'utf8'),loader:'tsx',resolveDir:process.cwd()},
      jsx:'automatic',bundle:true,outfile:process.argv[1]})""",str(script)],
      cwd='apps/tally-web',input=source,text=True,check=True)
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    for width in [390,1280]:
        page=browser.new_page(viewport={'width':width,'height':800})
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.set_content('<main></main>')
        page.add_script_tag(path=str(script))
        for key in [1,2]:
            page.locator('summary').click()
            select=page.locator('select')
            select.select_option('data.dataset')
            select.select_option('software.development')
            expect(page.locator('progress')).to_have_count(1)
            page.wait_for_timeout(200)
            expect(page.locator('main')).to_contain_text('stage-software.development')
            save=page.get_by_role('button',name='确认并锁定配置')
            save.click()
            select.select_option('model.finetune')
            expect(save).to_be_disabled()
            select.select_option('missing')
            expect(page.locator('progress')).to_have_count(0)
            expect(page.locator('main')).to_contain_text('视图不可用')
            page.evaluate('key=>window.draw(key)',key)
            expect(select).to_have_value('')
        assert not errors,errors
        assert [x['type'] for x in page.evaluate('window.saved')]==['software.development']*2
        page.close()
    browser.close()
print('PASS 390/1280 mount, late preview, confirm, missing provider, fallback, remount')
