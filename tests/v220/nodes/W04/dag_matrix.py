import argparse,json,os,subprocess,tempfile,time
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

parser=argparse.ArgumentParser()
parser.add_argument('--evidence')
args=parser.parse_args()
root=Path('apps/tally-web').resolve()
evidence=Path(args.evidence).resolve() if args.evidence else None
if evidence:evidence.mkdir(parents=True,exist_ok=True)
results=[]

def wall(call):
 start=time.perf_counter();call()
 return round((time.perf_counter()-start)*1000,2)

with tempfile.TemporaryDirectory() as tmp,sync_playwright() as api:
 b=api.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
 try:
  p=b.new_page(viewport={'width':1280,'height':800})
  p.set_default_timeout(8000)
  file=Path(tmp,'view.js')
  source="""
 import {StageView} from './src/features/v220/tasks/StageView.tsx'
 import {flushSync} from 'react-dom'
 window.sent=window.reads=window.opened=0
 window.renderGraph=(topology,count,longText=false)=>{
  const scope={projectId:'isolated-p',versionId:'v',phase:'implementation'}
  const ids=Array.from({length:count},(_,i)=>longText&&i===0?'任务-'+'长中文标识'.repeat(18)+'-'+'TASK_ID_WITHOUT_SPACES_'.repeat(5):`T${String(i+1).padStart(3,'0')}`)
  const key=id=>({...scope,taskId:id})
  const layerSize=Math.ceil(Math.sqrt(count))
  const nodes=ids.map((id,i)=>{
   let deps=[]
   if(topology==='serial'&&i)deps=[ids[i-1]]
   if(topology==='branch_join'){
    if(i===0)deps=[]
    else if(i===count-1&&count>2)deps=ids.slice(1,-1)
    else deps=[ids[0]]
   }
   if(topology==='multilayer'&&i>=layerSize){
    const start=(Math.floor(i/layerSize)-1)*layerSize
    deps=[ids[start+i%layerSize],ids[start+(i+1)%layerSize]]
    if(deps[0]===deps[1])deps=deps.slice(0,1)
   }
   const states=['READY','RUNNING','PAUSED','CHANGED','BLOCKED'],state=states[i%5]
   return {key:key(id),goal:longText&&i===0?'无空格长英文目标_'+'EnglishGoalWithoutSpaces_'.repeat(24)+'，用于检查节点内部滚动。':'目标 '+id,
    dependsOn:deps.map(key),executor:{mode:'agent',adapterId:'controlled-codex'},state}
  })
  const status=Object.fromEntries(nodes.map((n,i)=>[n.key.taskId,{state:n.state,ready:n.state==='READY',reviewed:true,gaps:[],canPause:n.state==='RUNNING',canCancel:['RUNNING','PAUSED'].includes(n.state)}]))
  const started=performance.now()
  flushSync(()=>root.render(<StageView key={topology+'-'+count+'-'+longText} graph={{...scope,revision:1,nodes}} status={status} reviewed gaps={[]}
   action={async()=>{window.sent++}} reload={async()=>{window.reads++}} open={()=>{window.opened++}} chat={()=>{}} review={()=>{}}/>))
  return new Promise(resolve=>requestAnimationFrame(()=>resolve({renderMs:Math.round((performance.now()-started)*100)/100,articles:document.querySelectorAll('article').length})))
 }
 """
  subprocess.run(['node','-e',"require('esbuild').buildSync({stdin:{contents:require('fs').readFileSync(0,'utf8'),loader:'tsx',resolveDir:process.cwd()},jsx:'automatic',bundle:true,outfile:process.argv[1]})",str(file)],input="import {createRoot} from 'react-dom/client';const root=createRoot(document.getElementById('root'));"+source,text=True,cwd=root,check=True)
  p.set_content('<div id="root" class="w01-main"></div>')
  p.add_style_tag(path=str(root/'src/shell/views/shell.css'))
  p.add_script_tag(path=str(file))
  stage=p.locator('.task-stage')
  graph=lambda:stage.get_by_role('button',name='依赖图',exact=True)
  list_button=lambda:stage.get_by_role('button',name='列表',exact=True)
  for count in [1,10,50,100]:
   for topology in ['serial','parallel','branch_join','multilayer']:
    metric=p.evaluate('([t,n])=>window.renderGraph(t,n)',[topology,count])
    expect(stage).to_be_visible()
    graph_ms=wall(lambda:graph().click()) if graph().get_attribute('aria-pressed')=='false' else 0.0
    cards=stage.locator('article')
    expect(cards).to_have_count(count)
    edges=stage.locator('.task-canvas path').count()
    rotate=stage.get_by_role('button',name='纵向布局')
    direction_ms=wall(lambda:rotate.click())
    expect(rotate).to_have_attribute('aria-pressed','true')
    last=f'T{count:03d}'
    locate_ms=wall(lambda:stage.get_by_label('定位任务').select_option(last))
    expect(cards.last).to_be_focused()
    visible=cards.last.evaluate("e=>{const r=e.getBoundingClientRect(),c=e.closest('.task-canvas').getBoundingClientRect();return r.left<c.right&&r.right>c.left&&r.top<c.bottom&&r.bottom>c.top}")
    assert visible,(topology,count,'located card is not visible')
    result={**metric,'topology':topology,'count':count,'edges':edges,'graphClickWallMs':graph_ms,'directionWallMs':direction_ms,'locateWallMs':locate_ms,'direction':'vertical','locatedVisible':visible}
    results.append(result)
    print('DAG_SIZE_PASS',json.dumps(result,ensure_ascii=False),flush=True)
  p.evaluate('window.renderGraph("serial",10)')
  graph().click()
  cards=stage.locator('article')
  stage.get_by_label('定位任务').select_option('T005')
  expect(stage.locator('path[data-trace=true]')).to_have_count(2)
  expect(stage.locator('article[data-related=true]')).to_have_count(2)
  stage.locator('.ux-links span').first.get_by_role('button').click()
  expect(cards.nth(3)).to_be_focused()
  stage.get_by_label('定位任务').select_option('T005')
  stage.locator('.ux-links span').nth(1).get_by_role('button').click()
  expect(cards.nth(5)).to_be_focused()
  cards.nth(4).focus();p.keyboard.press('Tab')
  assert p.evaluate("document.activeElement.closest('article')===document.querySelectorAll('article')[4]")
  p.keyboard.press('Shift+Tab');expect(cards.nth(4)).to_be_focused()
  cards.nth(4).press('ArrowLeft');expect(cards.nth(3)).to_be_focused()
  stage.get_by_role('button',name='纵向布局').click()
  cards.nth(3).press('ArrowDown');expect(cards.nth(4)).to_be_focused()
  assert p.evaluate('[window.sent,window.reads,window.opened]')==[0,0,0]
  print('DAG_KEYBOARD_NO_EXECUTION_PASS',flush=True)
  p.evaluate('window.renderGraph("multilayer",10,true)')
  graph().click()
  scroll=stage.locator('article').first.evaluate('e=>({client:e.clientHeight,scroll:e.scrollHeight})')
  assert scroll['scroll']>scroll['client'],scroll
  stage.locator('article').first.evaluate('e=>{e.scrollTop=e.scrollHeight}')
  assert stage.locator('article').first.evaluate('e=>e.scrollTop')>0
  print('DAG_LONG_TEXT_NODE_SCROLL_PASS',json.dumps(scroll),flush=True)
  p.evaluate('window.renderGraph("serial",100)')
  graph().click()
  canvas=stage.locator('.task-canvas')
  assert canvas.evaluate('e=>{e.scrollLeft=e.scrollWidth;return e.scrollLeft}')>0
  stage.get_by_role('button',name='纵向布局').click()
  assert canvas.evaluate('e=>{e.scrollTop=e.scrollHeight;return e.scrollTop}')>0
  print('DAG_CANVAS_BOTH_AXES_SCROLL_PASS',flush=True)
  p.evaluate('window.renderGraph("multilayer",10)')
  search=stage.get_by_role('searchbox')
  search.fill('controlled-codex');expect(stage.locator('ol > li')).to_have_count(10)
  search.fill('RUNNING');expect(stage.locator('ol > li')).to_have_count(2)
  search.fill('T001');assert stage.locator('ol > li').count()>1
  search.fill('T004');assert stage.locator('ol > li').count()>1
  search.fill('')
  stage.get_by_label('任务状态').select_option('active');expect(stage.locator('ol > li')).to_have_count(4)
  stage.get_by_label('任务状态').select_option('blocked');expect(stage.locator('ol > li')).to_have_count(2)
  stage.get_by_label('任务状态').select_option('done');expect(stage.locator('ol > li')).to_have_count(2)
  stage.get_by_role('button',name='清除筛选').click();expect(search).to_be_focused();expect(graph()).to_have_attribute('aria-pressed','true')
  list_button().click();stage.get_by_label('任务状态').select_option('done')
  stage.get_by_role('button',name='清除筛选').click();expect(search).to_be_focused();expect(list_button()).to_have_attribute('aria-pressed','true')
  print('DAG_SEARCH_FILTERS_VIEW_RESTORE_PASS',flush=True)
  for width,height in [(390,844),(1280,800),(1920,1080)]:
   p.set_viewport_size({'width':width,'height':height})
   p.evaluate('window.renderGraph("multilayer",100)')
   graph().click()
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
   stage.get_by_label('定位任务').select_option('T100')
   expect(stage.locator('article').last).to_be_focused()
   if evidence:p.screenshot(path=str(evidence/f'dag-100-multilayer-{width}.png'),full_page=False)
   print('DAG_VIEWPORT_PASS',width,flush=True)
  assert p.evaluate('[window.sent,window.reads,window.opened]')==[0,0,0]
 finally:
  b.close()
summary={'status':'PASS','runtime':'Windows native Chrome DOM interaction; viewport emulation only for width matrix','results':results,'checks':['serial/parallel/branch_join/multilayer','1/10/50/100','horizontal/vertical','locate/arrows/Tab/ShiftTab','predecessor/successor/edge highlight','long zh/en/task id','node/canvas scroll','search/status/executor/dependencies/dependents','active/blocked/done filters','focus/view restore','keyboard no execution','390/1280/1920 overflow']}
if evidence:(evidence/'dag-matrix-summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('R924_DAG_MATRIX_PASS',flush=True)
