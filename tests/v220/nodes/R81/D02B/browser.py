import json
import os
import sys
import urllib.parse

from playwright.sync_api import sync_playwright, expect

if len(sys.argv) < 2:
    print('usage: browser.py <spec.json>', file=sys.stderr)
    sys.exit(2)

spec_path = sys.argv[1]
with open(spec_path, 'r', encoding='utf-8') as f:
    spec = json.load(f)

origin = spec['origin']
chrome = spec.get('chrome') or os.environ.get('CHROMIUM_PATH')
out_dir = spec['out_dir']
os.makedirs(out_dir, exist_ok=True)
edit = spec['edit']
cands = spec['cands']


def emit(payload):
    print('D02B_BROWSER_JSON:' + json.dumps(payload, ensure_ascii=False), flush=True)


with sync_playwright() as pw:
    opts = {'headless': True}
    if chrome and os.path.exists(chrome):
        opts['executable_path'] = chrome
    b = pw.chromium.launch(**opts)
    try:
        ctx = b.new_context(viewport={'width': 1280, 'height': 900}, locale='zh-CN')
        p = ctx.new_page()
        p.set_default_timeout(25000)
        apply_posts = []
        apply_errors = []
        bad_writes = []
        external_urls = []
        page_errors = []

        def on_response(resp):
            try:
                if '/api/v1/continuity/apply' in resp.url and resp.status >= 400:
                    apply_errors.append(str(resp.status) + ':' + resp.text()[:500])
            except Exception:
                pass

        p.on('response', on_response)

        def on_request(r):
            try:
                u = urllib.parse.urlparse(r.url)
                if u.hostname not in ('127.0.0.1', 'localhost'):
                    external_urls.append(r.url)
                if r.method != 'GET' and u.path.startswith('/api/v1/'):
                    if u.path == '/api/v1/continuity/apply':
                        apply_posts.append(r.post_data or '')
                    if any(k in u.path for k in ('/dispatch', '/continuity/handoff', '/plan')):
                        bad_writes.append(u.path)
            except Exception as ex:
                page_errors.append('request-listener:' + str(ex))

        p.on('request', on_request)
        p.on('pageerror', lambda e: page_errors.append(str(e)))

        def open_preview():
            if p.locator('[data-testid="continuity-preview"]').count() == 0:
                p.locator('[data-testid="material-preview-classify"]').click()
            p.locator('[data-testid="continuity-preview"]').wait_for(state='visible')
            p.wait_for_function(
                "document.querySelectorAll('[data-testid=\"continuity-preview\"] [data-role=\"candidate-editor\"]').length >= 2"
            )

        def item_loc(sid):
            return p.locator('[data-testid="continuity-preview"] article[data-source-id=' + json.dumps(sid) + ']')

        def unmatched_source_ids():
            return p.locator('[data-testid="unmatched-material-item"]').evaluate_all(
                'els => els.map(e => e.getAttribute("data-source-id"))'
            )

        if spec['phase'] == 'phase1':
            p.goto(origin + '/', wait_until='domcontentloaded')
            p.locator('[data-testid="continuity-resume"]').wait_for(state='visible')
            open_preview()

            sid_a = cands['a']['sourceId']
            sid_b = cands['b']['sourceId']
            a = item_loc(sid_a)
            b_loc = item_loc(sid_b)
            assert a.count() == 1, 'candidate A article missing'
            assert 'README.md' in a.inner_text(), 'candidate A source path not shown: ' + a.inner_text()

            apply_base = len(apply_posts)
            a.locator('[data-role="candidate-title-input"]').fill(edit['title'])
            a.locator('[data-role="candidate-notes-input"]').fill(edit['notes'])
            a.locator('[data-role="candidate-confirm-unlinked"]').click()

            b_loc.locator('[data-role="candidate-ignore"]').click()

            diff = p.locator('[data-testid="candidate-diff"]')
            expect(diff).to_be_visible()
            diff_text = diff.inner_text()
            assert edit['title'] in diff_text, 'diff panel does not show edited title: ' + diff_text[:600]
            assert edit['notes'] in diff_text, 'diff panel does not show notes: ' + diff_text[:600]
            p.screenshot(path=os.path.join(out_dir, '01-diff-before-confirm.png'), full_page=True)
            assert len(apply_posts) == apply_base, 'local candidate edits must not apply before explicit confirm'

            # Cancel: closes preview, zero apply writes.
            p.locator('[data-testid="preview-cancel"]').click()
            p.locator('[data-testid="continuity-preview"]').wait_for(state='detached')
            assert len(apply_posts) == apply_base, 'cancel must not call continuity apply'

            # Re-open and confirm explicitly.
            open_preview()
            a = item_loc(sid_a)
            b_loc = item_loc(sid_b)
            a.locator('[data-role="candidate-title-input"]').fill(edit['title'])
            a.locator('[data-role="candidate-notes-input"]').fill(edit['notes'])
            a.locator('[data-role="candidate-confirm-unlinked"]').click()
            b_loc.locator('[data-role="candidate-ignore"]').click()
            p.locator('[data-testid="preview-confirm"]').click()
            try:
                p.locator('[data-testid="continuity-preview"]').wait_for(state='detached', timeout=30000)
            except Exception as ex:
                p.screenshot(path=os.path.join(out_dir, '99-phase1-apply-stuck.png'), full_page=True)
                err_txt = p.locator('body').inner_text()
                raise AssertionError('preview did not close after confirm: applyErrors=' + str(apply_errors) + ' applyCount=' + str(len(apply_posts)) + ' bodyTail=' + err_txt[-1200:]) from ex
            assert len(apply_posts) == apply_base + 1, 'expected exactly one apply POST, got ' + str(len(apply_posts))

            # Real browser reload: persisted Snapshot from Host must drive unmatched list and items.
            p.reload(wait_until='domcontentloaded')
            p.locator('[data-testid="continuity-resume"]').wait_for(state='visible')
            p.wait_for_function(
                "Array.from(document.querySelectorAll('[data-testid=\"unmatched-material-item\"]')).some(e => e.getAttribute('data-source-id') === "
                + json.dumps(cands['c']['sourceId']) + ')'
            )
            after_ids = unmatched_source_ids()
            assert sid_a not in after_ids, 'confirmed candidate A still in unmatched after reload: ' + str(after_ids)
            assert sid_b not in after_ids, 'ignored candidate B still in unmatched after reload: ' + str(after_ids)
            assert p.locator('a[href*="requirements"][href*="sourceId="]').count() >= 1, 'no requirement flow link with sourceId context on refreshed page'

            open_preview()
            a_after = item_loc(sid_a)
            assert edit['title'] in a_after.inner_text(), 'edited title not recovered after reload: ' + a_after.inner_text()
            assert edit['notes'] in a_after.inner_text(), 'edited notes not recovered after reload: ' + a_after.inner_text()
            assert item_loc(sid_b).get_attribute('data-category') == 'EXCLUDED', 'ignored item category not EXCLUDED after reload'
            p.screenshot(path=os.path.join(out_dir, '02-after-reload.png'), full_page=True)
            p.locator('[data-testid="preview-cancel"]').click()
            p.locator('[data-testid="continuity-preview"]').wait_for(state='detached')
            assert len(apply_posts) == apply_base + 1, 'reload/open/cancel preview must not add apply writes'

            assert not page_errors, 'page errors: ' + str(page_errors)
            assert not external_urls, 'external urls requested: ' + str(external_urls)
            assert not bad_writes, 'forbidden writes from browser: ' + str(bad_writes)
            emit({
                'ok': True,
                'phase': 'phase1',
                'applyPosts': len(apply_posts),
                'afterReloadUnmatchedCount': len(after_ids),
                'pageErrors': page_errors,
                'externalUrls': external_urls,
                'badWrites': bad_writes,
                'chromeVersion': b.version,
            })
        else:
            # Fresh browser context (zero cookies/storage) against restarted Host + reopened SQLite.
            p.goto(origin + '/', wait_until='domcontentloaded')
            p.locator('[data-testid="continuity-resume"]').wait_for(state='visible')
            p.wait_for_function(
                "Array.from(document.querySelectorAll('[data-testid=\"unmatched-material-item\"]')).some(e => e.getAttribute('data-source-id') === "
                + json.dumps(cands['c']['sourceId']) + ')'
            )
            after_ids = unmatched_source_ids()
            assert cands['a']['sourceId'] not in after_ids, 'A still unmatched after Host+SQLite restart'
            assert cands['b']['sourceId'] not in after_ids, 'B still unmatched after Host+SQLite restart'

            open_preview()
            sid_a = cands['a']['sourceId']
            a_after = item_loc(sid_a)
            assert edit['title'] in a_after.inner_text(), 'edited title lost after restart: ' + a_after.inner_text()
            assert edit['notes'] in a_after.inner_text(), 'edited notes lost after restart: ' + a_after.inner_text()
            assert item_loc(cands['b']['sourceId']).get_attribute('data-category') == 'EXCLUDED'
            assert item_loc(cands['c']['sourceId']).get_attribute('data-category') == 'PENDING_CLASSIFICATION'
            p.screenshot(path=os.path.join(out_dir, '03-after-restart-preview.png'), full_page=True)

            # Click real candidate requirement-flow link (no hand-typed hash navigation).
            a_after.locator('[data-testid="candidate-requirements-link"]').first.click()
            try:
                p.locator('[data-testid="requirement-candidate-context"]').wait_for(state='visible', timeout=20000)
            except Exception as ex:
                p.screenshot(path=os.path.join(out_dir, '99-phase2-link.png'), full_page=True)
                raise AssertionError('requirement context missing after link click: url=' + p.url + ' hash=' + p.evaluate('location.hash') + ' pageErrors=' + str(page_errors) + ' bootErr=' + str(p.evaluate('document.body.getAttribute("data-boot-error")')) + ' bodyHead=' + p.locator('body').inner_text()[:500]) from ex
            p.wait_for_function(
                "document.querySelector('[data-testid=\"requirement-candidate-context\"]')?.innerText.includes("
                + json.dumps(edit['title']) + ')'
            )
            req_text = p.locator('[data-testid="requirement-candidate-context"]').inner_text()
            assert '#/requirements' in p.url, 'URL did not navigate to requirements page: ' + p.url
            assert 'sourceId=' in p.url, 'candidate context sourceId missing from URL: ' + p.url
            assert '交接' in req_text or '正式任务' in req_text, 'formal task / handoff prerequisite not explained: ' + req_text
            p.screenshot(path=os.path.join(out_dir, '04-requirement-context.png'), full_page=True)

            assert not page_errors, 'page errors: ' + str(page_errors)
            assert not external_urls, 'external urls requested: ' + str(external_urls)
            assert not bad_writes, 'forbidden writes from browser: ' + str(bad_writes)
            assert len(apply_posts) == 0, 'phase2 navigation/reload must not apply new decisions'
            emit({
                'ok': True,
                'phase': 'phase2',
                'applyPosts': len(apply_posts),
                'requirementUrl': p.url,
                'pageErrors': page_errors,
                'externalUrls': external_urls,
                'badWrites': bad_writes,
                'chromeVersion': b.version,
            })
    finally:
        b.close()
