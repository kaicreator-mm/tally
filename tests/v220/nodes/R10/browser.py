"""Mount the compiled production panel with delayed fixture replies and real Elements."""
import os
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

source = """
import {createRoot} from 'react-dom/client'
import {Engineering} from './src/features/v220/engineering/index.tsx'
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
window.dataset=(en=false)=>root.render(<Engineering en={en} choices={[]} scope={{project:'p',version:'v'}}
 view="implementation" initial={{domains:['engineering','data'],steps:['screen-fit'],outputs:[],links:[],revision:1,
 extension:{plan:{locks:[{id:'data',version:'0.2.0'}]}}}} save={async x=>{window.batch=x;throw Error()}}/>)
window.model=()=>root.render(<Engineering key="model" en={false} choices={[]} scope={{project:'m',version:'v'}}
 view="implementation" initial={{domains:['engineering','model'],steps:['recipe'],outputs:[],links:[{task:'recipe',kind:'dataset',id:'1'}],revision:1,
 extension:{plan:{locks:[{id:'model',version:'0.2.0'}]}}}} save={async x=>{window.cpu=x;throw Error()}}/>)
window.study=()=>root.render(<Engineering key="study" en={false} choices={[]} scope={{project:'s',version:'v'}}
 view="implementation" initial={{domains:['engineering','research','translation'],steps:['register-study','compare'],outputs:[],links:[],revision:1,
 extension:{plan:{locks:[{id:'research',version:'0.2.0'}]}}}} save={async x=>{window.design=x;throw Error()}}/>)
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
        page.evaluate('window.dataset()')
        for name in ['label','locator','revision','license']:
            page.locator('[name='+name+']').fill('fixture')
        page.locator('[name=body]').fill('{"role":"FIT"}')
        page.locator('[name=protected]').fill('{"role":"RETENTION"}')
        page.get_by_role('button',name='生成候选',exact=True).click()
        expect(page.locator('main')).to_contain_text('未能保存')
        assert page.evaluate('JSON.parse(window.batch.body).protected[0].role')=='RETENTION'
        expect(page.locator('[name=body]')).to_have_value('{"role":"FIT"}')
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        page.locator('[name=mode]').select_option('batch')
        page.locator('[type=file]').set_input_files({'name':'input.json','mimeType':'application/json','buffer':b'{"rows":[]}'})
        expect(page.locator('[name=body]')).to_have_value('{"rows":[]}')
        assert not errors,errors
        page.evaluate('window.dataset(true)')
        expect(page.locator('main')).to_contain_text('Source and isolation')
        page.locator('[name=mode]').select_option('batch')
        expect(page.locator('main')).to_contain_text('Factory batch · local / HF / teacher')
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        assert not errors,errors
        page.evaluate('window.model()')
        page.locator('[name=label]').fill('pilot')
        page.locator('[name=body]').fill('{"role":"DEV_SELECTION"}')
        page.locator('[name=pause]').check()
        page.get_by_role('button',name='启动 CPU 训练').click()
        assert page.evaluate('JSON.parse(window.cpu.body).pause')
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        assert not errors,errors
        page.evaluate('window.study()')
        expect(page.locator('[name=hypothesis]')).to_be_visible()
        for name in ['label','hypothesis','protocol','baseline','candidate']:
            page.locator('[name='+name+']').fill(name)
        page.locator('[name=budget]').fill('10')
        page.locator('[name=minQuality]').fill('80')
        page.get_by_role('button',name='生成候选',exact=True).click()
        page.wait_for_function('window.design !== undefined')
        assert page.evaluate('JSON.parse(window.design.body).samples.map(s=>s.direction)')==['zh-my','my-zh']
        page.locator('select').first.select_option('compare')
        expect(page.get_by_role('button',name='生成候选',exact=True)).to_be_disabled()
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        assert not errors,errors
        page.close()
    browser.close()
print('PASS 390/1280 zh-CN/en mount, late preview, confirm, missing provider, fallback, remount')
