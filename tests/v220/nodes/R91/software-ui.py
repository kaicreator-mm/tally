"""Drive owner and reviewer through separate browser sessions with fixture providers."""
import os, sys, re
from playwright.sync_api import sync_playwright, expect

origin, password = sys.argv[1], sys.stdin.read()
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    def session(name):
        page=browser.new_page(locale='zh-CN')
        page.set_default_timeout(5000)
        assert page.request.post(origin+'/api/v1/session',headers={'origin':origin},data=dict(name=name,password=password)).ok
        page.on('pageerror',lambda e: print('page error',e))
        return page
    owner,reviewer=session('owner'),session('reviewer')
    def visit(p,phase,view='dag'):
        if p.locator('.conversation').count():
            click(p,'返回')
            expect(p.locator('.conversation')).to_have_count(0)
        p.goto(origin+'/app/#/'+phase+'?projectId=p1&versionId=v1&view='+view)
        expect(p.locator('main')).to_be_visible()
    def click(p,name):
        p.get_by_role('button',name=name,exact=True).click()
    def submit(p,button,path):
        with p.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/'+path)) as res:
            button.click()
        assert res.value.ok,(path,res.value.status,res.value.text()[:180])
        return res.value.json()
    def finish(p,text):
        p.get_by_role('textbox',name='继续输入').fill(text)
        click(p,'发送')
        submit(p,p.get_by_role('button',name='完成',exact=True),'complete')
    try:
        visit(owner,'requirements')
        click(owner,'流程会话')
        finish(owner,'图书借阅。禁止导出文件')
        for phase,tasks in [('requirements',['PRD']),('architecture',['ARCH']),('implementation',['D1','IT']),('testing',['Q1','Q2','Q3','QA'])]:
            print('phase',phase,flush=True)
            visit(owner,phase)
            submit(owner,owner.get_by_role('button',name='生成草案'),'plan')
            visit(reviewer,phase)
            for action in ['review','approve','freeze']:
                click(reviewer,'待复核')
                reviewer.locator('select[name=action]').select_option(action)
                reviewer.locator('input[name=reason]').fill('Checked against the project brief')
                submit(reviewer,reviewer.get_by_role('button',name='提交',exact=True),'review')
            for task in tasks:
                print('task',task,flush=True)
                p=reviewer if task=='QA' else owner
                visit(p,phase)
                expect(p.locator('.task-stage')).to_be_visible()
                instruction=p.locator('main code').filter(has_text='ACCEPT ').inner_text() if task=='QA' else '请执行'
                p.get_by_role('button',name=re.compile('^'+task+' ·')).click()
                click(p,'任务会话')
                finish(p,instruction)
                visit(p,phase)
                p.get_by_label('搜索任务').fill(task)
                # Direct dependencies also match search. Select by task identity, not result position.
                card=p.locator('.task-stage').get_by_role('listitem',name=re.compile('^'+re.escape(task)+' ·'))
                expect(card).to_have_count(1)
                run=card.get_by_role('button',name='执行',exact=True)
                expect(run).to_be_enabled()
                with p.expect_request(lambda r:r.method=='POST' and r.url.endswith('/dispatch')) as sent:
                    out=submit(p,run,'dispatch')
                assert sent.value.post_data_json['key']==dict(projectId='p1',versionId='v1',phase=phase,taskId=task)
                assert out['state']=='CHANGED',out
        visit(owner,'implementation','engineering')
        pane=owner.locator('.eng91')
        pane.locator('select').select_option('QA')
        pane.locator('input[name=label]').fill('UI-build')
        click(pane,'生成候选')
        expect(pane).to_contain_text('已保存')
        click(pane,'验证')
        pane.locator('summary',has_text='UI-build').click()
        expect(pane).to_contain_text('trial D1')
        pane.locator('input[name=reason]').fill('Checked build and QA')
        click(pane,'确认交付')
        expect(pane.locator('summary')).to_have_count(0)
        click(pane,'成果')
        pane.locator('summary',has_text='UI-build').click()
        pane.locator('input[name=name]').fill('UI-Ops')
        click(pane,'基于成果创建项目')
        expect(pane.locator('header')).to_contain_text('UI-Ops')
        expect(pane).to_contain_text('UI-build')
        print('R91_SOFTWARE_UI_PASS FIXTURE_MODEL FIXTURE_VERIFIER')
    except Exception:
        for tab in [owner,reviewer]:
            if tab.locator('main').count(): print(tab.locator('main').inner_text()[:600])
        raise
    finally:
        browser.close()
