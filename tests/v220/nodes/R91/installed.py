"""Exercise a fresh installation, browser and real Host. All data is disposable."""
from pathlib import Path
import json, os, socket, subprocess, tempfile, uuid
from playwright.sync_api import sync_playwright, expect

def run():
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        root = Path(tmp)
        app = root / 'install'
        built = subprocess.check_output(['node','scripts/v220/package/stage.mjs',str(app)],text=True)
        pin = json.loads(built.strip().splitlines()[-1])['pin']
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
        page = browser.new_page(locale='zh-CN',viewport={'width':1280,'height':800})
        page.set_default_timeout(6000)
        page.on('pageerror', lambda err: print(err))
        password = str(uuid.uuid4())
        for mode in ['init','open']:
            with socket.socket() as s:
                s.bind(('127.0.0.1',0))
                port = str(s.getsockname()[1])
            proc = subprocess.Popen(['node',str(app/'scripts/v220/package/start.mjs'),mode,str(root/'data'),port,pin],
                                    stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
            try:
                origin = json.loads(proc.stdout.readline())['origin']
                def post(path,data):
                    response=page.request.post(origin+'/api/v1/'+path,data=data,headers={'origin':origin,'x-csrf-token':csrf})
                    assert response.ok, response.text()
                    return response.json()
                csrf=''
                csrf=post('session',dict(name='trial',password=password,**({'firstRun':True} if mode=='init' else {})))['session']['csrfToken']
                if mode=='init':
                    def command(path,action,scope,payload):
                        return post(path,dict(commandId=str(uuid.uuid4()),schemaVersion=1,expectedRevision=0,
                                              action=action,scope=scope,payload=payload))['evidenceRefs'][0]
                    p=command('projects','createProject',{'kind':'GLOBAL'},{'name':'FIT'})
                    v=command('projects/'+p+'/versions','createVersion',dict(kind='PROJECT',projectId=p,versionId=None),{'canonicalVersion':'v1'})
                scope='?projectId='+p+'&versionId='+v+'&view=engineering'
                page.goto(origin+'/app/#/'+('requirements' if mode=='init' else 'operations')+scope)
                pane=page.locator('.eng91')
                expect(pane).to_be_visible()
                def click(name):
                    pane.get_by_role('button',name=name,exact=True).click()
                if mode=='open':
                    expect(pane.locator('summary').first).to_contain_text('fit-a')
                    pane.locator('summary').first.click()
                    expect(pane).to_contain_text('Study')
                    continue
                pane.locator('input[value=data]').check()
                click('保存领域')
                expect(pane.locator('header')).to_contain_text('data')
                click('执行')
                pane.locator('select').select_option('screen-fit')
                pane.locator('input[name=label]').fill('fit-a')
                pane.locator('textarea').fill(json.dumps(dict(role='FIT',id='1',group='a',origin='local',direction='zh-my',source='你好',target='မင်္ဂလာပါ')))
                click('生成候选')
                expect(pane).to_contain_text('已保存')
                click('验证')
                pane.locator('summary').first.click()
                pane.locator('input[name=reason]').fill('fixture only')
                click('确认交付')
                expect(pane.locator('summary')).to_have_count(0)
                click('成果')
                pane.locator('summary').first.click()
                pane.locator('input[name=name]').fill('Study')
                click('基于成果创建项目')
                expect(pane.locator('header')).to_contain_text('Study')
                expect(pane).to_contain_text('fit-a')
                click('执行')
                pane.locator('select').select_option('recipe')
                pane.locator('input[name=label]').fill('LoRA')
                pane.locator('textarea').fill('{"rank":8,"max_steps":5,"max_new_tokens":16}')
                click('生成候选')
                expect(pane).to_contain_text('已保存')
                click('验证')
                pane.locator('summary').first.click()
                expect(pane).to_contain_text('training_authorized')
                expect(pane).to_contain_text('teacher_qualify')
                for width in [1024,1280,1440]:
                    page.set_viewport_size({'width':width,'height':800})
                    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            except Exception:
                print(page.url,page.locator('body').inner_text()[-500:])
                raise
            finally:
                proc.stdin.close()
                assert proc.wait(timeout=10)==0
        browser.close()
        print('R91_INSTALLED_FIT_FOLLOW_RESTART_PASS')
if __name__=='__main__':
    run()
