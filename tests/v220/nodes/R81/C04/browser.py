import sys
import os
import json
import urllib.request
from playwright.sync_api import sync_playwright, expect

if len(sys.argv) < 2:
    print('usage: browser.py <origin> [chrome_path]', file=sys.stderr)
    sys.exit(2)

origin = sys.argv[1]
chrome = sys.argv[2] if len(sys.argv) > 2 else os.environ.get('CHROMIUM_PATH')

init_script = """
window.__copied = null;
window.__clipboardMode = 'ok';
Object.defineProperty(navigator, 'clipboard', {
  configurable: true,
  value: {
    writeText: async (t) => {
      if (window.__clipboardMode === 'fail') throw new Error('simulated clipboard denied');
      window.__copied = t;
    },
    readText: async () => window.__copied || ''
  }
});
"""


def stats():
    with urllib.request.urlopen(origin + '/__stats') as resp:
        return json.loads(resp.read().decode('utf-8'))


with sync_playwright() as pw:
    opts = {'headless': True}
    if chrome and os.path.exists(chrome):
        opts['executable_path'] = chrome
    b = pw.chromium.launch(**opts)
    ctx = b.new_context()
    ctx.add_init_script(init_script)
    p = ctx.new_page()
    p.set_default_timeout(10000)
    p.goto(origin + '/')

    # Initial mount auto-loads (finds none yet -> 404 handled cleanly). Generate one handoff.
    expect(p.get_by_role('button', name='生成交接', exact=True)).to_be_visible()
    p.get_by_role('button', name='生成交接', exact=True).click()
    section = p.locator('section.continuity-handoff')
    p.wait_for_function("document.querySelector('section.continuity-handoff')?.getAttribute('data-handoff-id')?.startsWith('ho-')")
    handoff_id = section.get_attribute('data-handoff-id')
    assert handoff_id and handoff_id.startswith('ho-'), handoff_id

    # Stale baseline banner and non-dispatch notice visible; secret and unauthorized ref labels absent.
    expect(p.locator('.handoff-baseline-warning')).to_be_visible()
    assert '基线已过期' in p.locator('.handoff-baseline-warning').inner_text()
    body_text = p.locator('body').inner_text()
    assert '不代表已发送' in body_text, body_text[:500]
    assert 'browserSecret999' not in body_text, 'secret leaked into DOM'
    assert 'DENIED_SECRET_REF_LABEL_9911' not in body_text, 'unauthorized ref label leaked into DOM'
    assert p.evaluate('window.__xss || null') is None, 'goal script tag must not execute'

    # Copy execute (success path via stubbed clipboard)
    p.get_by_role('button', name='复制执行', exact=True).click()
    p.wait_for_function('typeof window.__copied === "string" && window.__copied.length > 100')
    exec_text = p.evaluate('window.__copied')
    assert handoff_id in exec_text
    assert 'receipt-v1' in exec_text
    assert 'browserSecret999' not in exec_text

    # Copy review produces a different prompt containing review instructions.
    p.get_by_role('button', name='复制复核', exact=True).click()
    p.wait_for_function('t => window.__copied && window.__copied !== t', arg=exec_text)
    rev_text = p.evaluate('window.__copied')
    assert '复核' in rev_text and rev_text != exec_text

    # Clipboard failure falls back to manual copy textarea with exact prompt, never fake success.
    p.evaluate("window.__clipboardMode = 'fail'; window.__copied = 'PREVIOUS_UNCHANGED'")
    p.get_by_role('button', name='复制执行', exact=True).click()
    manual = p.get_by_label('手动复制文本', exact=True)
    expect(manual).to_be_visible()
    manual_val = manual.input_value()
    assert manual_val == exec_text, (len(manual_val), len(exec_text))
    assert '手动' in manual_val or handoff_id in manual_val
    status_txt = p.locator('.continuity-handoff [role="status"]').last.inner_text()
    assert '自动复制失败' in status_txt, status_txt
    assert p.evaluate('window.__copied') == 'PREVIOUS_UNCHANGED'
    # Restore clipboard mode
    p.evaluate("window.__clipboardMode = 'ok'")

    # Download context triggers a real file download containing Handoff JSON and receipt-v1.
    with p.expect_download() as dl_info:
        p.get_by_role('button', name='下载上下文', exact=True).click()
    dl = dl_info.value
    assert dl.suggested_filename == f'handoff-{handoff_id}.md', dl.suggested_filename
    dl_path = dl.path()
    with open(dl_path, 'r', encoding='utf-8') as f:
        downloaded = f.read()
    assert handoff_id in downloaded and 'receipt-v1' in downloaded

    # Real page reload: same handoff auto-loads from Host storage without creating a new handoff.
    s_before = stats()
    assert s_before['createPosts'] == 1, s_before
    p.reload()
    p.wait_for_function(
        "id => document.querySelector('section.continuity-handoff')?.getAttribute('data-handoff-id') === id",
        arg=handoff_id,
    )
    expect(p.get_by_role('button', name='复制执行', exact=True)).to_be_visible()
    s_after = stats()
    assert s_after['createPosts'] == 1, f'reload must not create a duplicate handoff: {s_after}'
    assert s_after['readGets'] >= 1, s_after
    assert s_after['dispatchHits'] == 0, s_after
    assert p.evaluate('window.__xss || null') is None

    # English locale after navigation also loads the SAME persisted handoff (cross-locale refresh lookup).
    p.goto(origin + '/?lang=en')
    p.wait_for_function(
        "id => document.querySelector('section.continuity-handoff')?.getAttribute('data-handoff-id') === id",
        arg=handoff_id,
    )
    expect(p.get_by_role('button', name='Copy execute prompt', exact=True)).to_be_visible()
    expect(p.get_by_role('button', name='Copy review prompt', exact=True)).to_be_visible()
    expect(p.get_by_role('button', name='Download context', exact=True)).to_be_visible()
    expect(p.locator('.handoff-baseline-warning')).to_be_visible()
    assert 'Stale baseline' in p.locator('.handoff-baseline-warning').inner_text()
    s_en = stats()
    assert s_en['dispatchHits'] == 0 and s_en['stored'] == 1, s_en

    b.close()

print('R81 C04 Chromium assertions passed')
