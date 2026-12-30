"""Mount the production React views and shell CSS with deterministic local Host ports."""
from pathlib import Path
from tempfile import TemporaryDirectory
from subprocess import run
from playwright.sync_api import sync_playwright, expect
import os

web=Path('apps/tally-web').resolve()
source="""
import {createRoot} from 'react-dom/client'
import {ConversationPage,HistorySearch} from './src/features/v220/conversations/ConversationPage.tsx'
import {ProjectList} from './src/features/v220/projects/index.tsx'
import {StageView} from './src/features/v220/tasks/StageView.tsx'
import {ElementFinder} from './src/features/v220/components/ElementFinder.tsx'
const projects=Array.from({length:15},(_,i)=>({projectId:'p'+i,name:'Project '+i,repository:'team/app'+i,live:null,
 versions:[{versionId:'v1',name:'v1',goal:'ship',phase:'testing'},{versionId:'v2',name:'v2',goal:'',phase:'testing'}]}))
const scope={projectId:'p',versionId:'v1',phase:'testing'}
const thread={...scope,id:'my',subject:'alice',taskId:'T1',updated:10,last:1,revision:1,targetRevision:1,checkpoint:1,
 messages:[{seq:1,text:'Original'}],rounds:[{requestId:'q',fromExclusive:0,toInclusive:1,text:'Summary note'}],fields:[]}
const key=taskId=>({...scope,taskId})
const node=(id,goal,...deps)=>({key:key(id),goal,dependsOn:deps.map(key)})
const ready={state:'READY',ready:true,reviewed:true,gaps:[]}
window.calls=0
const ports={append:async(id,rev,m)=>{
 window.calls++
 return {...thread,last:2,revision:2,messages:[...thread.messages,{seq:2,text:m.event.text}]}
}}
createRoot(document.getElementById('root')).render(<>
 <ProjectList initial={projects} lang="zh-CN" ports={{completeGoal:async()=>{}}}/>
 <HistorySearch subject="alice" rows={[{...thread,rounds:1},{...thread,id:'foreign',subject:'bob',taskId:'OtherUser'}]} open={()=>{}}/>
 <StageView graph={{...scope,revision:1,nodes:[node('A','导入'),node('B','清理'),node('C','生成报告','A','B')]}}
  status={{A:ready,B:{...ready,observe:true},C:{...ready,state:'BLOCKED',gaps:['REVIEW']}}}
  gaps={[]} reviewed open={k=>window.opened=k.taskId}/>
 <ConversationPage initial={thread} ports={ports}/>
 <ElementFinder en={false}/>
</>)
"""
with TemporaryDirectory() as d,sync_playwright() as pw:
    js=Path(d,'app.js')
    run(['node','-e',"require('esbuild').buildSync({stdin:{contents:require('fs').readFileSync(0,'utf8'),loader:'tsx',resolveDir:process.cwd()},jsx:'automatic',bundle:true,outfile:process.argv[1]})",str(js)],input=source,text=True,cwd=web,check=True)
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    for width in [1280,390]:
        p=b.new_page(viewport={'width':width,'height':900})
        p.set_default_timeout(3500)
        errors=[]
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.route('**/*',lambda r:r.fulfill(content_type='text/html',body='<meta charset="utf-8"><main id="root" class="w01-main"></main>'))
        p.goto('http://localhost/')
        p.add_style_tag(path=str(web/'src/shell/views/shell.css'))
        p.add_script_tag(path=str(js))
        btn=lambda name:p.get_by_role('button',name=name,exact=True)
        btn('下一页').click()
        btn('Project 14').click()
        goal=p.locator('.version-rows input[name=goal]')
        goal.fill('offline draft')
        p.get_by_label('搜索版本、目标或流程').fill('ship')
        p.get_by_label('v1',exact=True).check()
        p.get_by_label('搜索版本、目标或流程').fill('absent')
        expect(p.get_by_text('已选版本：v1')).to_be_visible()
        p.get_by_label('搜索版本、目标或流程').fill('')
        expect(goal).to_have_value('offline draft')
        btn('项目').click()
        expect(btn('Project 14')).to_be_visible()
        p.get_by_label('搜索项目或仓库').fill('app14')
        expect(p.locator('.list-page').first.locator('tbody tr')).to_have_count(1)
        assert 'OtherUser' not in p.locator('body').inner_text()
        expect(p.locator('.task-canvas path')).to_have_count(2)
        btn('列表').click()
        expect(p.locator('.task-canvas')).to_have_count(0)
        p.get_by_label('任务状态').select_option('ready')
        expect(btn('A · 导入')).to_be_visible()
        expect(btn('B · 清理')).to_have_count(0)
        p.get_by_label('任务状态').select_option('blocked')
        expect(btn('执行')).to_be_disabled()
        p.get_by_label('搜索任务').fill('review')
        btn('C · 生成报告').click()
        assert p.evaluate('window.opened')=='C'
        btn('清除筛选').click()
        btn('依赖图').click()
        box=p.get_by_label('继续输入')
        box.fill('draft')
        search=p.get_by_label('搜索消息和摘要')
        search.fill('summary')
        expect(p.locator('.chat-messages li')).to_have_count(0)
        expect(p.get_by_text('Summary note',exact=False).last).to_be_visible()
        expect(box).to_have_value('draft')
        box.press('Enter')
        assert p.evaluate('window.calls')==0
        box.press('Control+Enter')
        expect(box).to_have_value('')
        expect(search).to_have_value('')
        expect(p.locator('.chat-messages li')).to_have_count(2)
        assert p.evaluate('window.calls')==1
        p.locator('.element-finder > summary').click()
        p.get_by_label('搜索可复用能力').fill('模型路由')
        expect(p.locator('.element-finder code').first).to_have_text('agent.llm.route')
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
        assert not errors,errors
        print(width,'PASS')
        p.close()
    b.close()
