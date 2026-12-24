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


def stats():
    with urllib.request.urlopen(origin + '/__stats') as resp:
        return json.loads(resp.read().decode('utf-8'))


with sync_playwright() as pw:
    opts = {'headless': True}
    if chrome and os.path.exists(chrome):
        opts['executable_path'] = chrome
    b = pw.chromium.launch(**opts)
    ctx = b.new_context(viewport={'width': 1280, 'height': 900})
    p = ctx.new_page()
    p.set_default_timeout(15000)
    p.goto(origin + '/')

    # 1. Natural language report claiming all green with FAIL check + XSS + secret + local dirty changes.
    text_input = p.locator('[data-testid="receipt-text"]')
    expect(text_input).to_be_visible()
    text_input.fill(
        '已完成全部，测试全绿！\n'
        'verify:unit: FAIL\n'
        'PR https://github.com/kaicreator-mm/tally/pull/905\n'
        '<script>window.__xss=1</script> token=browserSecret777888'
    )
    p.locator('[data-testid="local-alias"]').fill('ws-b')
    p.locator('[data-testid="local-dirty"]').check()
    p.locator('[data-testid="local-paths"]').fill('src/uncommitted-file.ts')
    p.locator('[data-testid="receipt-submit"]').click()

    pv = p.locator('.continuity-preview')
    p.wait_for_function("document.querySelector('.continuity-preview')?.getAttribute('data-preview-id')?.startsWith('pv-')")
    pv_text = pv.inner_text()
    for label in ['依据', '差异', '排除', '改绑']:
        assert label in pv_text, f'missing label {label}: {pv_text[:500]}'
    assert '冲突' in pv_text and 'CLAIM_ALL_GREEN_CHECK_FAILED' in pv_text, 'claim/check conflict not displayed'
    assert '未提交' in pv_text, 'dirty uncommitted label missing'
    pv_html = pv.evaluate('el => el.outerHTML')
    assert 'browserSecret777888' not in pv_html, 'secret leaked into preview DOM HTML'
    with urllib.request.urlopen(origin + '/__cluesRaw') as resp:
        clues_raw = resp.read().decode('utf-8')
    assert 'browserSecret777888' not in clues_raw, 'secret leaked into persisted clue storage'
    assert p.evaluate('window.__xss || null') is None, 'report script executed'
    # Only the bundle script tag exists; report script tag was escaped as data text.
    assert p.locator('script').count() == 1, 'unexpected script element injected from report'

    # 2. Human decisions in Preview: exclude one item, rebind PR item to C06, then confirm decisions.
    pr_card = p.locator('.continuity-preview-item[data-source-kind="pr"]').first
    expect(pr_card).to_be_visible()
    pr_card.get_by_role('button', name='排除', exact=True).click()
    expect(pr_card).to_have_attribute('data-category', 'EXCLUDED')
    assert '已排除' in pr_card.inner_text()

    # Use PR item rebind after clearing its exclusion via selecting target C06 and clicking 改绑
    rebind_select = pr_card.locator('select[data-role="rebind-target"]')
    options = rebind_select.locator('option').all()
    target_val = None
    for o in options:
        v = o.get_attribute('value') or ''
        if v.endswith('/C06') or 'C06' in (o.inner_text() or ''):
            target_val = v
            break
    assert target_val, 'C06 option not found in rebind select'
    rebind_select.select_option(target_val)
    pr_card.get_by_role('button', name='改绑', exact=True).click()
    expect(pr_card).to_have_attribute('data-rebound', 'true')
    assert '人工' in pr_card.inner_text() or 'u1' in pr_card.inner_text(), 'human decision source traceability missing'

    s_before_confirm = stats()
    p.locator('[data-testid="preview-confirm"]').click()
    p.wait_for_function('Array.isArray(window.__confirmedDecisions) && window.__confirmedDecisions.length >= 1')
    s_after_confirm = stats()
    assert s_after_confirm['confirmLogs'] == s_before_confirm['confirmLogs'] + 1
    assert s_after_confirm['applyHits'] == 0 and s_after_confirm['dispatchHits'] == 0

    # 3. Unknown report saved as PENDING_VERIFICATION clue; repeat identical submit does not duplicate.
    text_input.fill('一条完全陌生的回交文本，没有链接也没有哈希 778899')
    p.locator('[data-testid="receipt-submit"]').click()
    clue_list = p.locator('[data-testid="pending-clue-list"]')
    expect(clue_list).to_be_visible()
    p.wait_for_function(
        "document.querySelector('[data-testid=\"pending-clue-list\"]')?.innerText.includes('778899')"
    )
    s1 = stats()
    c1 = s1['clueCount']
    r1 = s1['requestCount']
    assert c1 >= 1

    p.locator('[data-testid="receipt-submit"]').click()
    p.wait_for_timeout(300)
    s2 = stats()
    assert s2['clueCount'] == c1, f'clue duplicated on repeat import: {c1} -> {s2["clueCount"]}'
    assert s2['requestCount'] == r1, f'requestId idempotency failed on identical resubmit: {r1} -> {s2["requestCount"]}'

    # Real reload -> saved clues reloaded from Host via GET, no new preview POST or clue writes.
    p.reload()
    saved = p.locator('[data-testid="saved-clues"]')
    p.wait_for_function(
        "document.querySelector('[data-testid=\"saved-clues\"]')?.getAttribute('data-loaded') === 'true'"
    )
    expect(saved).to_contain_text('778899')
    s3 = stats()
    assert s3['clueCount'] == c1 and s3['requestCount'] == r1, s3
    assert s3['applyHits'] == 0 and s3['dispatchHits'] == 0

    # 4. Cross-project receipt rejected with locatable error, never merged into preview.
    text_input.fill(json.dumps({
        'handoffId': 'ho-foreign-p2', 'attemptId': 'att-foreign-b', 'sourceSha': None, 'treeSha': None,
        'changedPaths': [], 'checks': [], 'openItems': [], 'links': []
    }))
    p.locator('[data-testid="receipt-submit"]').click()
    err_box = p.locator('[data-testid="receipt-error"]')
    expect(err_box).to_be_visible()
    expect(err_box).to_contain_text('CROSS_PROJECT_RECEIPT')

    # 5. English locale + 390px narrow viewport.
    p.goto(origin + '/?lang=en')
    expect(p.locator('[data-testid="receipt-submit"]')).to_be_visible()
    p.locator('[data-testid="receipt-text"]').fill('https://github.com/kaicreator-mm/tally/pull/905')
    p.set_viewport_size({'width': 390, 'height': 844})
    p.locator('[data-testid="receipt-submit"]').click()
    p.wait_for_function("document.querySelector('.continuity-preview')?.getAttribute('data-preview-id')?.startsWith('pv-')")
    en_pv = p.locator('.continuity-preview').inner_text()
    assert 'Basis' in en_pv and 'Exclude' in en_pv and 'Rebind' in en_pv, en_pv[:500]
    overflow = p.evaluate('document.documentElement.scrollWidth')
    assert overflow <= 390, f'horizontal overflow at 390px: {overflow}'
    assert stats()['applyHits'] == 0 and stats()['dispatchHits'] == 0

    b.close()

print('R81 C05 Chromium assertions passed')
