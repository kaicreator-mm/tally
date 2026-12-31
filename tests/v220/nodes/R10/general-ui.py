"""Two real local sessions against the R91 disposable Host fixture."""
import os, sys
from playwright.sync_api import sync_playwright, expect
origin, password = sys.argv[1], sys.stdin.read()
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    def session(name):
        page = browser.new_page(locale='zh-CN')
        page.set_default_timeout(15000)
        assert page.request.post(origin+'/api/v1/session', headers={'origin':origin},
                                 data=dict(name=name,password=password)).ok
        return page
    owner, reviewer = session('owner'), session('reviewer')
    def phase(page, name):
        page.goto(origin+'/app/#/'+name+'?projectId=p1&versionId=v1&view=engineering')
        return page.locator('.eng91')
    pane = phase(owner,'requirements')
    pane.locator('summary',has_text='项目类型与扩展版本').click()
    pane.locator('details select').select_option('engineering.general')
    pane.get_by_text('确认并锁定配置',exact=True).click()
    expect(pane).to_contain_text('0/12')
    i = 0
    for stage,count in [('requirements',2),('architecture',4),('implementation',3),('testing',1),('operations',2)]:
        page = reviewer if stage=='testing' else owner
        pane = phase(page,stage)
        expect(pane).to_contain_text(f'{i}/12')
        for _ in range(count):
            form = pane.locator('details[open] form').first
            form.locator('[name=note]').fill('方案 A\n方案 B')
            form.locator('[name=evidence]').fill('fixture-'+str(i))
            form.locator('button').click()
            i += 1
            expect(pane).to_contain_text(f'{i}/12')
    pane.locator('[name=label]').fill('General-report')
    pane.locator('[name=body]').fill('General delivery')
    with owner.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/engineering')) as response:
        pane.get_by_text('生成候选',exact=True).click()
    assert response.value.ok
    expect(pane).to_contain_text('已保存')
    pane=phase(reviewer,'testing')
    reviewer.reload()
    pane.locator('summary',has_text='General-report').click()
    pane.locator('[name=reason]').fill('Reviewed all steps')
    pane.get_by_text('确认交付',exact=True).click()
    expect(pane).to_contain_text('已保存')
    pane=phase(owner,'operations')
    owner.reload()
    expect(pane.locator('summary',has_text='General-report')).to_be_visible()
    browser.close()
    print('PASS general twelve steps, two sessions, delivered report')
