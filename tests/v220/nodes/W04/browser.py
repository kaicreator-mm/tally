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
  subprocess.run(['node','-e',"require('esbuild').buildSync({stdin:{contents:require('fs').readFileSync(0,'utf8'),loader:'tsx',resolveDir:process.cwd()},jsx:'automatic',bundle:true,outfile:process.argv[1]})",str(file)],input="import {createRoot} from 'react-dom/client';const root=createRoot(document.getElementById('root'));"+src,text=True,cwd=root,check=True)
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
 p.set_viewport_size(dict(width=390,height=820))
 p.add_style_tag(path=str(root/'src/shell/views/shell.css'))
 p.locator('#root').evaluate("e=>e.className='w01-main'")
 stage=p.locator('.task-stage').first
 stage.get_by_label('定位任务').select_option('C')
 cards=stage.locator('article')
 expect(cards.nth(2)).to_be_focused()
 expect(stage.locator('path[data-trace=true]')).to_have_count(2)
 cards.nth(2).press('ArrowLeft')
 expect(cards.first).to_be_focused()
 stage.get_by_role('button',name='纵向布局').click()
 cards.first.press('ArrowRight')
 expect(cards.nth(1)).to_be_focused()
 cards.nth(1).press('ArrowDown')
 expect(cards.nth(2)).to_be_focused()
 stage.locator('.ux-links button').first.click()
 expect(cards.first).to_be_focused()
 assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
 stage.get_by_label('任务状态').select_option('active')
 expect(stage.locator('ol > li')).to_have_count(1)
 stage.get_by_role('button',name='清除筛选').click()
 expect(stage.get_by_role('searchbox')).to_be_focused()
 assert p.evaluate('window.opened')=='testing'
 # A trace must not expand underneath a pressed task button before pointer release.
 target=btn('A · A').first
 target.hover()
 box=target.bounding_box()
 p.mouse.move(box['x']+box['width']/2,box['y']+box['height']/2)
 p.mouse.down()
 p.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
 assert p.evaluate("window.opened")=='testing'
 expect(target).to_be_focused()
 assert stage.locator('.ux-links strong').count()==0
 p.mouse.up()
 expect(stage.locator('.ux-links strong')).to_have_text('A')
 assert p.evaluate('window.opened')=='requirements'
 p.goto('about:blank')
 mount("""
 import {StageView} from './src/features/v220/tasks/StageView.tsx'
 const scope={projectId:'p',versionId:'v',phase:'implementation'}
 window.sent=window.reads=0
 root.render(<StageView lang="en" graph={{...scope,revision:1,nodes:[{key:{...scope,taskId:'A'},goal:'Build',dependsOn:[]}]}}
  status={{A:{state:'READY',ready:true,reviewed:true,gaps:[]}}} reviewed gaps={[]}
  action={()=>{window.sent++;return new Promise((_,reject)=>window.rejectRun=reject)}} reload={async()=>{window.reads++}}/>)
 """)
 btn('Run').dblclick()
 expect(btn('Run')).to_be_disabled()
 expect(p.locator('.ux-pending progress')).to_be_visible()
 assert p.evaluate('window.sent')==1
 p.evaluate('window.rejectRun()')
 btn('Reload status').click()
 expect(btn('Run')).to_be_disabled()
 assert p.evaluate('[window.sent,window.reads]')==[1,1]
 p.goto('about:blank')
 mount("""
 import {StageView} from './src/features/v220/tasks/StageView.tsx'
 const scope={projectId:'p',versionId:'v',phase:'implementation'}
 const graph={...scope,revision:1,nodes:[{key:{...scope,taskId:'A'},goal:'Build',dependsOn:[]}]}
 window.sent=window.reads=0
 const render=status=>root.render(<StageView lang="en" graph={graph} status={{A:status}} reviewed gaps={[]}
  action={async()=>{window.sent++;throw new Error('response lost')}} reload={async()=>{window.reads++;render({state:'RUNNING',ready:false,reviewed:true,gaps:[],canPause:true})}}/>)
 render({state:'READY',ready:true,reviewed:true,gaps:[]})
 """)
 btn('Run').click()
 btn('Reload status').click()
 expect(btn('Request pause')).to_be_enabled()
 assert p.evaluate('[window.sent,window.reads]')==[1,1]
 p.goto('about:blank')
 mount("""
 import {StageView} from './src/features/v220/tasks/StageView.tsx'
 const scope={projectId:'p',versionId:'v',phase:'implementation'}
 const key={...scope,taskId:'A'}
 const graph={...scope,revision:7,nodes:[{key,goal:'Controlled build',dependsOn:[]}]}
 const running={state:'RUNNING',ready:false,reviewed:true,gaps:[],observe:true,canPause:true,canCancel:true}
 const queue=[
  {state:'RUNNING',ready:false,reviewed:true,gaps:[],observe:true,canPause:true,canCancel:true},
  {state:'PAUSED',ready:false,reviewed:true,gaps:[],observe:true,canCancel:true},
  {state:'CANCELLED',ready:false,reviewed:true,gaps:[],observe:false,canPause:false,canCancel:false}
 ]
 window.calls=[];window.reads=0;window.states=[running.state]
 const view=status=>root.render(<StageView lang="en" graph={graph} status={{A:status}} reviewed gaps={[]}
  action={async(name,revision,k)=>{window.calls.push({name,revision,key:k})}}
  reload={async()=>{window.reads++;const next=queue.shift();if(next){window.states.push(next.state);view(next)}await new Promise(r=>setTimeout(r,0))}}/>)
 view(running)
 """)
 task_key={'projectId':'p','versionId':'v','phase':'implementation','taskId':'A'}
 expect(p.get_by_text('RUNNING',exact=True)).to_be_visible()
 btn('Check status').click()
 expect(btn('Request pause')).to_be_enabled()
 expect(p.locator('.ux-pending')).to_have_count(0)
 expect(p.get_by_text('RUNNING',exact=True)).to_be_visible()
 assert p.evaluate('window.calls')==[{'name':'observe','revision':7,'key':task_key}]
 assert p.evaluate('[window.reads,window.states]')==[1,['RUNNING','RUNNING']]
 btn('Request pause').click()
 expect(p.get_by_text('PAUSED',exact=True)).to_be_visible()
 expect(p.locator('.ux-pending')).to_have_count(0)
 assert p.evaluate('window.calls')==[
  {'name':'observe','revision':7,'key':task_key},
  {'name':'pause','revision':7,'key':task_key},
 ]
 assert p.evaluate('[window.reads,window.states]')==[2,['RUNNING','RUNNING','PAUSED']]
 btn('Cancel run').click()
 expect(p.get_by_text('CANCELLED',exact=True)).to_be_visible()
 expect(p.locator('.ux-pending')).to_have_count(0)
 assert p.evaluate('window.calls')==[
  {'name':'observe','revision':7,'key':task_key},
  {'name':'pause','revision':7,'key':task_key},
  {'name':'cancel','revision':7,'key':task_key},
 ]
 assert p.evaluate('[window.reads,window.states]')==[3,['RUNNING','RUNNING','PAUSED','CANCELLED']]
 expect(btn('Request pause')).to_have_count(0)
 expect(btn('Cancel run')).to_have_count(0)
 expect(btn('Run')).to_be_disabled()
 expect(p.get_by_role('alert')).to_have_count(0)
 b.close()
