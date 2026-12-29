"""Production Vite output with in-browser synthetic HTTP fixtures."""
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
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
api.update({'tasks':read(dict(kind='VISIBLE_SET'),[]),'task-count':dict(total=0,scope=dict(kind='VISIBLE_SET'))})
api.update({'shared/services':[],'cli-status':dict(items=[]),'agent-instances':dict(status='observed',rows=[
    dict(id='12@now',agent='codex',pid=12,start='2026-12-25T00:00:00Z'),
    dict(id='14@now',agent='zcode',pid=14,start='2026-12-25T00:00:00Z')])})
errors=[]
def respond(route):
    u=urlsplit(route.request.url)
    if u.path=='/api/v1/handoff/dialog' and route.request.method=='POST':
        body=route.request.post_data_json
        rev=body['expected']+1
        assert (body['projectId'],body['versionId'])==('p','v')
        keys=[dict(**phase,taskId=i) for i in ['A','B']]
        return route.fulfill(json=dict(revision=rev,confirmed=body.get('confirm',False),
            analysis=dict(done='X',progress='Y',remaining='Z',ref='dev',head='a'*40),
            evidence=dict(issues=['Missing branch'] if rev==1 else [],keys=keys)))
    if u.netloc=='localhost' and route.request.method=='GET':
        if u.path.startswith('/app/'):
            path=(dist/(u.path[5:] or 'index.html')).resolve()
            if path.is_relative_to(dist) and path.is_file():
                return route.fulfill(path=path)
        if u.path in ['/api/v1/tasks','/api/v1/task-count']:
            q=parse_qs(u.query)
            view=dict(kind='PROJECT',projectId='p',versionId=q.get('versionId',[None])[0]) if 'projectId' in q else dict(kind='VISIBLE_SET')
            return route.fulfill(json=read(view,[]) if u.path.endswith('tasks') else dict(total=0,scope=view))
        if u.path.startswith('/api/v1/') and u.path[8:] in api:
            return route.fulfill(json=api[u.path[8:]])
    errors.append(u.path)
    route.abort()

with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    p=b.new_page(viewport=dict(width=1024,height=800))
    p.set_default_timeout(4000)
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.route('**/*',respond)
    def visit(page):
        p.goto('http://localhost/app/#/'+page)
    try:
        visit('workbench')
        expect(p.locator('.task-board')).to_be_visible()
        expect(p.locator('.w01-top select')).to_have_count(0)
        visit('implementation')
        expect(p.locator('.task-board .r9-action')).to_be_visible()
        p.locator('.task-board select').first.select_option('p')
        p.locator('.task-board select').nth(1).select_option('v')
        expect(p.locator('.task-board .r9-actions > *')).to_have_count(3)
        for width in [1440,1280,1024]:
            p.set_viewport_size(dict(width=width,height=800))
            assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
            assert p.locator('.task-filters').evaluate('e=>e.scrollWidth<=e.clientWidth'),width
        p.get_by_role('link',name='任务交接').click()
        expect(p.locator('.r9-chat select').first).to_have_value('p')
        expect(p.locator('.r9-chat select').last).to_have_value('v')
        for text in ['incomplete','corrected']:
            p.get_by_label('交接提示词').fill(text)
            p.get_by_role('button',name='提交',exact=True).click()
            if text=='incomplete':
                expect(p.get_by_text('复制疑问提示词')).to_be_visible()
        expect(p.locator('.r9-chat li')).to_have_count(4)
        p.get_by_text('确认接收并继续推进').click()
        expect(p.locator('.r9-chat a')).to_have_count(2)
        visit('settings')
        p.get_by_role('button',name='Agent',exact=True).click()
        for name in ['codex','zcode']:
            expect(p.locator('.r9-element').get_by_text(name,exact=True)).to_be_visible()
        assert not errors,errors
        print('R9_ROUTES_PASS')
    except Exception:
        print(errors,p.url,p.locator('body').inner_text()[-360:])
        raise
    finally:
        b.close()
