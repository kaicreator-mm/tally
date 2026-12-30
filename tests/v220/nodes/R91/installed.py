"""Exercise a fresh installation, browser and real Host. All data is disposable."""
from pathlib import Path
import hashlib, json, os, socket, subprocess, tempfile, uuid
from playwright.sync_api import sync_playwright, expect

def run():
    expect.set_options(timeout=int(os.getenv('R91_EXPECT_MS','5000')))
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        root = Path(tmp)
        evidence = Path(os.environ['R91_EVIDENCE_DIR']) if os.environ.get('R91_EVIDENCE_DIR') else root / 'evidence'
        evidence.mkdir(parents=True,exist_ok=True)
        app = root / 'install'
        built = subprocess.check_output(['node','scripts/v220/package/stage.mjs',str(app)],text=True)
        pin = json.loads(built.strip().splitlines()[-1])['pin']
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
        page = browser.new_page(locale='zh-CN',viewport={'width':1280,'height':800})
        page.set_default_timeout(int(os.getenv('R91_ACTION_MS','6000')))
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
                    sw=command('projects','createProject',{'kind':'GLOBAL'},{'name':'SoftwareTrial'})
                    sv=command('projects/'+sw+'/versions','createVersion',dict(kind='PROJECT',projectId=sw,versionId=None),{'canonicalVersion':'v1'})
                scope='?projectId='+p+'&versionId='+v+'&view=engineering'
                page.goto(origin+'/app/#/'+('requirements' if mode=='init' else 'operations')+scope)
                pane=page.locator('.eng91')
                expect(pane).to_be_visible()
                def click(name):
                    pane.get_by_role('button',name=name,exact=True).click()
                if mode=='open':
                    expect(pane).to_contain_text('fit-a')
                    expect(pane).to_contain_text('negative')
                    pane.locator('summary',has_text='fit-a').first.click()
                    expect(pane).to_contain_text('Study')
                    page.screenshot(path=str(evidence/'restart-1280.png'),full_page=True)
                    page.goto(origin+'/app/#/implementation?projectId='+sw+'&versionId='+sv+'&view=engineering')
                    pane.locator('select').select_option('QA')
                    pane.locator('input[name=label]').fill('ReviewedBuild')
                    click('生成候选')
                    expect(pane).to_contain_text('已保存')
                    click('验证')
                    pane.locator('summary',has_text='ReviewedBuild').click()
                    expect(pane).to_contain_text('candidate')
                    pane.locator('input[name=reason]').fill('Verified against independent QA')
                    click('确认交付')
                    expect(pane.locator('summary')).to_have_count(0)
                    click('成果')
                    pane.locator('summary',has_text='ReviewedBuild').click()
                    expect(pane.locator('input[name=goal]')).to_have_value('制定软件部署与回滚方案 · ReviewedBuild')
                    pane.locator('input[name=name]').fill('SoftwareOps')
                    click('基于成果创建项目')
                    expect(pane.locator('header')).to_contain_text('SoftwareOps')
                    expect(pane).to_contain_text('ReviewedBuild')
                    print('R91_SOFTWARE_QA_TO_OPERATIONS_PROJECT_PASS')
                    continue
                page.screenshot(path=str(evidence/"before-domain-setup.png"),full_page=True)
                expect(pane.locator('[aria-current=step]')).to_have_text('需求')
                page.set_viewport_size({'width':390,'height':844})
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                page.goto(origin+'/app/#/workbench')
                board=page.locator('.task-board')
                expect(board.locator('.task-count')).to_be_visible()
                board.get_by_role('searchbox').fill('no-match')
                board.get_by_role('button',name='搜索',exact=True).click()
                board.get_by_role('button',name='重置',exact=True).click()
                expect(board.get_by_role('searchbox')).to_be_focused()
                page.goto(origin+'/app/#/projects')
                projects_view=page.locator('.list-page').first
                expect(projects_view.locator('.ux-overview strong')).to_have_text(['2','2','0'])
                projects_view.get_by_role('button',name='FIT',exact=True).click()
                versions=page.locator('.ux-versions')
                expect(versions.locator('.ux-overview strong')).to_have_text(['1','1','0'])
                versions.get_by_role('button',name='版本记录',exact=True).click()
                expect(page.locator('.version-record .ux-brief')).to_be_visible()
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                page.goto(origin+'/app/#/settings')
                page.locator('.ux-settings-sections').get_by_role('button',name='个人设置').click()
                prefs=page.locator('.ux-preferences')
                control=prefs.locator('[name=agentConcurrency]')
                before=control.input_value()
                desired='4' if before!='4' else '5'
                control.select_option(desired)
                prefs.get_by_role('button',name='撤销更改').click()
                expect(control).to_have_value(before)
                control.select_option(desired)
                with page.expect_response('**/api/v1/account/preferences') as saved:
                    prefs.get_by_role('button',name='保存',exact=True).click()
                assert saved.value.ok
                page.reload()
                page.locator('.ux-settings-sections').get_by_role('button',name='个人设置').click()
                expect(control).to_have_value(desired)
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                print('R923_INSTALLED_BOARD_PROJECT_VERSION_PREFERENCES_PASS',flush=True)
                page.goto(origin+'/app/#/components')
                directory=page.locator('.element-directory')
                expect(directory.locator('summary').first).to_contain_text('R10.7')
                directory.locator('summary').first.click()
                expect(directory.get_by_role('status')).to_have_text('104 / 104')
                directory.get_by_role('searchbox').fill('progress')
                directory.get_by_role('combobox').select_option('Interaction')
                expect(directory).to_contain_text('mountProgress')
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                directory.get_by_role('button',name='重置').click()
                expect(directory.get_by_role('status')).to_have_text('104 / 104')
                page.set_viewport_size({'width':1280,'height':800})
                page.goto(origin+'/app/#/requirements'+scope)
                pane.locator('input[value=data]').check()
                pane.locator('input[value=research]').check()
                click('保存领域')
                expect(pane.locator('header')).to_contain_text('data')
                expect(pane.locator('header')).to_contain_text('research')
                page.screenshot(path=str(evidence/'requirements-1280.png'),full_page=True)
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
                with page.expect_download() as pending:
                    click('导出')
                download=pending.value
                downloaded=evidence/'fit-a.jsonl'
                download.save_as(str(downloaded))
                assert '你好' in downloaded.read_text(encoding='utf-8')
                with page.expect_download() as receipt:
                    click('下载校验清单')
                manifest=receipt.value.path().read_bytes()
                info=json.loads(manifest)
                assert info['scope']=={'projectId':p,'versionId':v}
                assert info['files'][0]['sha256']==hashlib.sha256(downloaded.read_bytes()).hexdigest()
                assert info['files'][0]['bytes']==downloaded.stat().st_size
                expect(pane).to_contain_text(hashlib.sha256(manifest).hexdigest())
                pane.locator('input[name=name]').fill('Study')
                click('基于成果创建项目')
                expect(pane.locator('header')).to_contain_text('Study')
                expect(pane).to_contain_text('fit-a')
                if not pane.get_by_role('button',name='方案',exact=True).is_disabled():
                    click('方案')
                pane.get_by_role('searchbox').fill('FIT-A')
                click('查找')
                pane.locator('li button').filter(has_text='fit-a').click()
                expect(pane.locator('select[name=source]')).to_be_focused()
                assert pane.locator('select[name=source]').input_value().endswith(':'+info['packageId'])
                click('清空')
                expect(pane.get_by_role('searchbox')).to_be_focused()
                print('R925_INSTALLED_SEARCH_MANIFEST_PASS',flush=True)
                click('需求')
                pane.locator('input[value=research]').check()
                click('保存领域')
                expect(pane.locator('header')).to_contain_text('research')
                page.goto(origin+'/app/#/operations'+scope)
                expect(pane).to_be_visible()
                pane.locator('summary',has_text='fit-a').click()
                with page.expect_download() as repeat:
                    click("下载校验清单")
                assert repeat.value.path().read_bytes()==manifest
                pane.locator('input[name=name]').fill('Study')
                click('基于成果创建项目')
                expect(pane.locator('header')).to_contain_text('Study')
                click('需求')
                expect(pane.locator('input[value=research]')).to_have_count(1)
                assert pane.locator('input[value=research]').is_checked()
                expect(pane.locator('input[value=research]')).to_be_checked()
                projects=page.request.get(origin+'/api/v1/projects')
                assert projects.ok and len(projects.json()['data'])==3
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
                for width,height in [(1024,800),(1280,800),(1440,900),(1920,1080)]:
                    page.set_viewport_size({'width':width,'height':height})
                    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                    page.screenshot(path=str(evidence/f'recipe-{width}x{height}.png'),full_page=True)
                page.set_viewport_size({'width':1280,'height':800})
                click('执行')
                pane.locator('select').select_option('model-ref')
                pane.locator('input[name=label]').fill('Model V01')
                a,b='a'*64,'b'*64
                request={'model':dict(base_digest=b,artifact_digest=a,tokenizer_digest=b),
                'evaluation':dict(role='INDEPENDENT_EVAL',namespace='application',protocol_digest=b,model_digest=a,manifest_digest=b,result_digest=b)}
                pane.locator('textarea').fill(json.dumps(request))
                click('生成候选')
                expect(pane).to_contain_text('已保存')
                click('验证')
                pane.locator('summary',has_text='Model V01').click()
                item=pane.locator('details',has=page.locator('summary',has_text='Model V01')).first
                expect(item).to_contain_text('REFERENCE_ONLY')
                item.locator('input[name=reason]').fill('Scoped reference only')
                item.get_by_role('button',name='确认交付',exact=True).click()
                expect(pane.locator('summary',has_text='Model V01')).to_have_count(0)
                click('成果')
                pane.locator('summary',has_text='Model V01').click()
                expect(pane.locator('input[name=goal]')).to_have_value('验证模型兼容性并设计部署方案 · Model V01')
                pane.locator('input[name=name]').fill('DeployV01')
                click('基于成果创建项目')
                expect(pane.locator('header')).to_contain_text('DeployV01')
                expect(pane).to_contain_text('Model V01')
                print('V01_REAL_INSTALL_MODEL_REF_DEPLOY_PROJECT_PASS',flush=True)
                page.goto(origin+'/app/#/implementation'+scope)
                expect(pane).to_be_visible()
                pane.locator('select').select_option('compare')
                pane.locator('input[name=label]').fill('negative')
                pane.locator('textarea').fill('[[10,9],[11,"bad"]]')
                click('生成候选')
                expect(pane.get_by_role('alert')).to_contain_text('第 2 组的第 2 项')
                expect(pane.locator('textarea')).to_be_focused()
                pane.locator('textarea').fill('[[10,9],[11,10]]')
                click('生成候选')
                click('验证')
                pane.locator('summary').first.click()
                expect(pane).to_contain_text('"meanDelta":-1')
                pane.locator('input[name=reason]').fill('negative result retained')
                click('确认交付')
                click('成果')
                expect(pane).to_contain_text('negative')
                page.screenshot(path=str(evidence/'research-negative-1280.png'),full_page=True)
            except Exception:
                print(page.url,page.locator('body').inner_text()[-500:])
                raise
            finally:
                proc.stdin.close()
                assert proc.wait(timeout=10)==0
            if mode=='init':
                # Only this disposable database, after clean shutdown. Use the actual
                # planner and dispatch ledger with deterministic test providers.
                subprocess.run(['node',str(Path(__file__).with_name('software.mjs')),str(root/'data'),sw,sv],
                               check=True,env={**os.environ,'R91_TEST_ROOT':str(root)})
        browser.close()
        (evidence/'receipt.json').write_text(json.dumps(dict(status='PASS',fit_download=True,research_negative=True,
            follow_up=True,repeat_follow_deduplicated=True,edited_domains_retained=True,software_qa_follow=True,model_reference_follow=True,restart=True,workspace_preferences=True,directory_104=True,pair_validation=True,viewports=['390x844','1024x800','1280x800','1440x900','1920x1080']),indent=2)+'\n',encoding='utf-8')
        print('R91_INSTALLED_FIT_FOLLOW_RESTART_PASS')
if __name__=='__main__':
    run()
