"""Production Vite output with read-only, in-browser synthetic HTTP fixtures."""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright,expect
import os

dist=Path('apps/tally-web/dist').resolve()
scope=dict(projectId='p',versionId='v')
phase=dict(**scope,phase='testing')
def read(kind,data):
    return dict(data=data,scope=kind,revision=1,observedAt='2026-12-25T00:00:00.000Z',
                completeness=dict(status='complete'),allowedActions=[])
def task(taskId,deps):
    return dict(key=dict(**phase,taskId=taskId),goal=taskId,dependsOn=[dict(**phase,taskId=i) for i in deps])
thread=dict(**phase,id='one',taskId='A',subject='demo',last=1,checkpoint=0,updated=10,revision=1,targetRevision=1)
api={
 'session':dict(session=dict(sessionId='demo',accountId='demo',name='demo',roles=['owner'],csrfToken='fixture',expiresAt='2099-01-01T00:00:00Z')),
 'account/preferences':dict(language='zh-CN',background='light',agentConcurrency=3),
 'projects':read(dict(kind='VISIBLE_SET'),[dict(projectId='p',name='Alpha',revision=1,access='write',binding=None)]),
 'projects/p/versions':read(dict(kind='PROJECT',projectId='p',versionId=None),[dict(versionId='v',canonicalVersion='v1.0.0',revision=1)]),
 'project-detail':dict(items=[dict(version='v',content='ship')]),
 'thread-index':dict(items=[dict(**thread,rounds=0)],after=None),
 'threads/one':dict(**thread,messages=[dict(seq=1,text='hello')],fields=[],rounds=[]),
 'stage':dict(graph=dict(**phase,nodes=[task('A',[]),task('B',[]),task('C',['A','B'])],revision=1),status={},gaps=[],reviewed=False),
 'components':dict(**scope,entries=[],lock=None,complete=True)
}
errors=[]
def respond(route):
    u=urlsplit(route.request.url)
    if u.netloc=='localhost' and route.request.method=='GET':
        if u.path.startswith('/app/'):
            path=(dist/(u.path[5:] or 'index.html')).resolve()
            if path.is_relative_to(dist) and path.is_file():
                return route.fulfill(path=path)
        if u.path.startswith('/api/v1/') and u.path[8:] in api:
            return route.fulfill(json=api[u.path[8:]])
    errors.append(u.path)
    route.abort()

with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    p=b.new_page()
    p.set_default_timeout(4000)
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.route('**/*',respond)
    def visit(page):
        p.goto('http://localhost/app/#/'+page)
    try:
        visit('projects')
        p.get_by_label('搜索项目或仓库').fill('alpha')
        p.get_by_role('button',name='Alpha',exact=True).click()
        p.get_by_label('搜索版本、目标或流程').fill('ship')
        expect(p.get_by_text('v1.0.0',exact=True).first).to_be_visible()
        visit('sessions')
        p.locator('.list-page tbody button').first.click()
        p.get_by_label('搜索消息和摘要').fill('hello')
        expect(p.locator('.chat-messages li')).to_have_count(1)
        visit('testing?projectId=p&versionId=v&view=dag')
        expect(p.locator('.task-canvas article')).to_have_count(3)
        p.get_by_label('任务状态').select_option('ready')
        expect(p.get_by_text('没有匹配的任务')).to_be_visible()
        visit('components?projectId=p&versionId=v')
        p.locator('.element-finder > summary').click()
        p.get_by_label('搜索可复用能力').fill('ui.chat.page')
        expect(p.locator('.element-finder code').first).to_have_text('ui.chat.page')
        assert not errors,errors
        print('PRODUCTION_ROUTES_PASS')
    except Exception:
        print(errors,p.url,p.locator('body').inner_text()[-360:])
        raise
    finally:
        b.close()
