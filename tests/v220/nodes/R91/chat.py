"""Browser client for chat.mjs. All HTTP requests go to the running Host."""
import os, sys
from playwright.sync_api import sync_playwright, expect

origin, head = sys.argv[1:]
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    page = browser.new_page(locale='zh-CN')
    try:
        login = page.request.post(origin+'/api/v1/session',headers={'origin':origin},
                                  data={'name':'owner','password':sys.stdin.read()})
        assert login.ok
        page.goto(origin+'/app/#/handoff?projectId=p1&versionId=v1')
        chat = page.locator('.r9-chat')
        expect(chat).to_be_visible()
        prompt = 'Project ID p1, version ID v1, repository acme/widgets, branch main, task T1. Done: Design. Progress: Ready. Remaining: Implement.'
        for revision, text in enumerate([prompt, prompt+' HEAD '+head+'.'],1):
            chat.get_by_label('交接提示词').fill(text)
            with page.expect_response('**/api/v1/handoff/dialog',timeout=120000) as pending:
                chat.get_by_role('button',name='提交',exact=True).click()
            assert pending.value.ok, pending.value.status
            result = pending.value.json()
            assert result['revision']==revision
            if revision==1:
                expect(chat.get_by_text('复制疑问提示词')).to_be_visible()
                expect(chat.get_by_text('确认接收并继续推进')).to_have_count(0)
            else:
                assert not result['evidence']['issues'], result['evidence']['issues']
        expect(chat.locator('li')).to_have_count(4)
        with page.expect_response('**/api/v1/handoff/dialog',timeout=120000) as confirmation:
            chat.get_by_text('确认接收并继续推进').click()
        assert confirmation.value.ok and confirmation.value.json()['confirmed']
        expect(page.get_by_role('heading',name='Project p1 / v2.2.0 / implementation / T1')).to_be_visible()
        page.get_by_role('textbox',name='继续输入').fill('R91 task resumed')
        page.get_by_role('button',name='发送',exact=True).click()
        expect(page.get_by_text('R91 task resumed',exact=True)).to_be_visible()
        page.reload()
        page.get_by_role('link',name='会话',exact=True).click()
        page.get_by_role('button',name='Project p1 / v2.2.0 / implementation / T1').click()
        expect(page.get_by_text('R91 task resumed',exact=True)).to_be_visible()
    finally:
        browser.close()
