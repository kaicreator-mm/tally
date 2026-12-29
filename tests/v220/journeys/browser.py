# Use only with a dedicated blank loopback host. Never point a first-run test at user data.
from playwright.sync_api import sync_playwright
import os, secrets, re, sys
from urllib.parse import urlsplit
base=os.environ['TALLY_EMPTY_TEST_ORIGIN']
parsed=urlsplit(base)
if parsed.scheme!='http' or parsed.hostname!='127.0.0.1' or not parsed.port or parsed.netloc!='127.0.0.1:'+str(parsed.port) or parsed.path or parsed.query or parsed.fragment: raise ValueError('isolated loopback only')
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ["CHROMIUM_PATH"],args=['--no-sandbox','--disable-gpu','--disable-dev-shm-usage'])
 a=b.new_page(locale='zh-CN')
 a.set_default_timeout(3800)
 errors=[]
 a.on('pageerror',lambda e:errors.append(str(e)))
 a.on('response',lambda r:print(r.status,r.url.split('?')[0][:80]) if r.status>=400 else None)
 a.goto(base+'/app/#/projects')
 def click(regex):
  a.get_by_role("button",name=re.compile(regex)).first.click()
 try:
  a.fill('#w01-name','local')
  a.fill('#w01-password',secrets.token_hex(16))
  a.locator('button[type=submit]').first.click()
  a.locator('a[href="#/project-new"]').click()
  a.fill('input[name=repository]','team/orders')
  a.fill('input[name=name]','Orders')
  a.locator('form:has(input[name=repository]) button').click()
  a.fill('input[name=version]','v2.2.0')
  a.fill('input[name=goal]','Export 1248')
  a.fill('input[name=acceptance]','Export is independently verified')
  a.locator('form:has(input[name=version]) button').click()
  a.locator('input[type=radio]').check()
  click('确认选择|Confirm selection')
  a.get_by_role('link',name=re.compile('任务 DAG|Task DAG')).click()
  click('流程会话|Stage chat')
  a.fill('textarea','Recover rows')
  click('^发送$|^Send$')
  click('^完成$|^Finish$')
  def saved(interval):
   a.locator('summary').filter(has_text=interval).filter(has_text=re.compile('摘要已保存 · 未执行|Notes saved · no execution')).wait_for()
  saved('1–1')
  a.reload()
  click('流程会话|Stage chat')
  a.locator('li').filter(has_text='Recover rows').first.wait_for()
  a.fill('textarea','Next round')
  click('^发送$|^Send$')
  a.locator('li').filter(has_text='Next round').first.wait_for()
  click('^完成$|^Finish$')
  saved('2–2')
  a.reload()
  click('流程会话|Stage chat')
  saved('1–1')
  saved('2–2')
  assert a.locator('summary').count()==2
  assert a.get_by_role('button',name=re.compile('^完成$|^Finish$')).is_disabled()
  if os.getenv('TALLY_TEST_SERVICES')!='1':
   # In a normal installation, the confirmed project and conversation replace the rehearsal goal.
   a.reload()
   with a.expect_response(lambda r:r.url.endswith('/api/v1/plan') and r.request.method=='POST') as draft:
    click('生成草案|Generate draft')
   assert draft.value.status==200
   node=draft.value.json()['graph']['nodes'][0]
   assert 'Export 1248' in node['goal'] and node['executor']['adapterId']=='direct-llm'
   assert not any(x.startswith('acc-sim-') for x in node['criteria'])
   a.get_by_text(re.compile('PRD.*Export 1248')).first.wait_for()
   print('PROJECT_INTAKE_DRAFT_OK')
  if os.getenv('TALLY_TEST_SERVICES')=='1':
   requirements=a.url
   assert '#/requirements?' in requirements
   def stage(page):
    a.goto(requirements.replace('#/requirements?', '#/'+page+'?'))
   a.reload()
   click('生成草案|Generate draft')
   click('restore snapshot')
   a.get_by_text(re.compile('暂无执行记录|No runs yet')).wait_for()
   click('任务会话|Task chat')
   a.fill('textarea','First task note')
   click('^发送$|^Send$')
   a.locator('li').filter(has_text='First task note').first.wait_for()
   click('^完成$|^Finish$')
   saved('1–1')
   a.reload()
   click('设计与蓝图|Specifications')
   a.get_by_text('Orders material').wait_for()
   with a.expect_response(lambda r:r.url.endswith('/spec-action')) as receipt:
    click('提交复核|Request review')
   assert receipt.value.status==200
   click('架构方案|^Architecture$')
   a.wait_for_url(re.compile(r'#/architecture\?'))
   stage('testing')
   click('测试证据|Test evidence')
   a.locator('summary').filter(has_text='case-123').click()
   a.get_by_text('2 / 1').wait_for()
   stage('operations')
   click('交付与运行|Release and runtime')
   a.get_by_text(re.compile('fixture-v1')).wait_for()
   assert a.get_by_role('button',name=re.compile('申请切换|Request switch')).is_disabled()
   click('^回退$|^Rollback$')
   a.get_by_text('preview-rollback').wait_for()
   a.get_by_text(re.compile('只读预览|Read-only preview')).wait_for()
   stage('settings')
   click('检查连接|Test connection')
   a.get_by_text(re.compile('检查通过|Verified')).wait_for()
   a.locator('fieldset').get_by_role('button',name=re.compile('^保存$|^Save$')).click()
   a.get_by_text('LLM · r2').wait_for()
   a.reload()
   a.get_by_text('LLM · r2').wait_for()
   stage('sessions')
   a.get_by_role('button',name=re.compile('PRD')).first.click()
   a.locator('li').filter(has_text='First task note').first.wait_for()
   print("DRAFT_TASK_CHAT_DESIGN_QA_OPS_SETTINGS_HISTORY_OK")
  assert not errors,errors
  print("FIRST_RUN_PROJECT_VERSION_CHAT_REOPEN_OK")
 except Exception as e:
  print(str(e)[:480],errors[:2],a.locator('body').inner_text()[:550])
  sys.exit(1)
 finally:
  b.close()
