import sys
import os
from playwright.sync_api import sync_playwright, expect

if len(sys.argv) < 2:
    print('usage: browser.py <bundle.js>', file=sys.stderr)
    sys.exit(2)

bundle = sys.argv[1]
chrome = sys.argv[2] if len(sys.argv) > 2 else os.environ.get('CHROMIUM_PATH')

with sync_playwright() as pw:
    opts = {'headless': True}
    if chrome and os.path.exists(chrome):
        opts['executable_path'] = chrome
    b = pw.chromium.launch(**opts)
    p = b.new_page()
    p.set_default_timeout(5000)
    p.set_content('<div id="root"></div>')
    p.add_script_tag(path=bundle)

    # Two distinct projects share display name 'Atlas' and must remain two options.
    options = p.get_by_label('项目', exact=True).locator('option')
    expect(options).to_have_count(2)
    values = options.evaluate_all('els => els.map(e => e.value)')
    assert values == ['p1', 'p2'], values

    # Unbound project guidance is visible; confirming before preview binds nothing.
    expect(p.get_by_text('未绑定', exact=False).first).to_be_visible()
    p.get_by_role('button', name='确认导入', exact=True).click()
    assert p.evaluate('window.bindCalls.length') == 0

    # Preview works without ADS and shows docs, build/test entries, gaps and candidates.
    p.get_by_label('仓库标识', exact=True).fill('r1')
    p.get_by_role('button', name='预览盘点', exact=True).click()
    expect(p.get_by_text('README.md', exact=False).first).to_be_visible()
    expect(p.get_by_text('npm run build', exact=False).first).to_be_visible()
    expect(p.get_by_text('node --test', exact=False).first).to_be_visible()
    expect(p.get_by_text('ADS_NOT_PRESENT', exact=False).first).to_be_visible()
    expect(p.get_by_text('Import candidate', exact=False).first).to_be_visible()
    assert p.evaluate('window.bindCalls.length') == 0

    # Cancel produces no binding.
    p.get_by_role('button', name='取消', exact=True).click()
    expect(p.get_by_text('已取消', exact=False).first).to_be_visible()
    assert p.evaluate('window.bindCalls.length') == 0
    assert p.evaluate('window.cancelCalls') == 1

    # Preview again, then confirm: exactly one bind and done callback for the selected scope.
    p.get_by_role('button', name='预览盘点', exact=True).click()
    expect(p.get_by_text('Import candidate', exact=False).first).to_be_visible()
    p.get_by_role('button', name='确认导入', exact=True).click()
    expect(p.get_by_text('导入完成', exact=False).first).to_be_visible()
    assert p.evaluate('window.bindCalls.length') == 1
    assert p.evaluate('window.doneCalls') == [['p1', 'v1']], p.evaluate('window.doneCalls')

    # Selecting the other project by id and using its existing binding keeps repos separate.
    p.get_by_label('项目', exact=True).select_option('p2')
    p.get_by_role('button', name='使用已有绑定', exact=True).click()
    assert p.get_by_label('仓库标识', exact=True).input_value() == 'r2'
    b.close()

print('R81 C01 Chromium assertions passed')
