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
  a.fill('input[name=repository]','team/orders')
  a.fill('input[name=name]','Orders')
  a.locator('form:has(input[name=repository]) button').click()
  a.fill('input[name=version]','v2.2.0')
  a.fill('input[name=goal]','Export 1248')
  a.locator('form:has(input[name=version]) button').click()
  a.locator('input[type=radio]').check()
  click('确认选择|Confirm selection')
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
  assert not errors,errors
  print("FIRST_RUN_PROJECT_VERSION_CHAT_REOPEN_OK")
 except Exception as e:
  print(str(e)[:480],errors[:2],a.locator('body').inner_text()[:550])
  sys.exit(1)
 finally:
  b.close()
