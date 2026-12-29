# -*- coding: utf-8 -*-
# W03: branch switching and delayed responses are exercised through the real page only.
import argparse
import json
import os
import re
import urllib.parse
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser()
for name in ['origin', 'project', 'version', 'ref-a', 'ref-b', 'evidence', 'out']:
    parser.add_argument('--' + name, required=True)
args = parser.parse_args()
shots = Path(args.evidence) / 'screenshots'
shots.mkdir(parents=True, exist_ok=True)
chrome = os.environ.get('CHROMIUM_PATH') or 'C:/Program Files/Google/Chrome/Application/chrome.exe'


def main():
    snapshots, send_refs = [], []
    with sync_playwright() as api:
        browser = api.chromium.launch(executable_path=chrome, headless=True)
        try:
            page = browser.new_page(viewport={'width': 1280, 'height': 900}, locale='zh-CN')
            page.set_default_timeout(25000)

            def on_request(request):
                if '/api/v1/continuity/exchange/send' not in request.url:
                    return
                try:
                    send_refs.append(request.post_data_json.get('ref'))
                except Exception:
                    send_refs.append(None)
            page.on('request', on_request)

            def snap(name):
                page.screenshot(path=str(shots / name), full_page=False)
                snapshots.append(name)

            def scope_url(ref):
                return '%s/app/#/exchange?projectId=%s&versionId=%s&repoId=r1&ref=%s' % (
                    args.origin, args.project, args.version, urllib.parse.quote(ref, safe=''))

            def open_outbox():
                if page.get_by_test_id('gemini-exchange-dialog').count() == 0:
                    page.get_by_test_id('wb-open-outbox').click()
                page.get_by_test_id('exchange-tab-outbox').click()

            def goto_scope(ref):
                page.goto(scope_url(ref))
                page.locator('.w01-shell').wait_for(state='visible')
                open_outbox()

            def generate_context():
                page.get_by_test_id('exchange-gen-context-btn').click()
                expect(page.get_by_test_id('exchange-context-preview-input')).not_to_have_value('', timeout=120000)

            def prepare():
                page.get_by_test_id('exchange-prepare-btn').click()
                expect(page.get_by_test_id('exchange-launch-text')).not_to_have_value('', timeout=90000)
                expect(page.get_by_test_id('exchange-send-btn')).to_be_enabled()
                return page.get_by_test_id('exchange-dialog-package-id').inner_text().strip()

            def send_ready():
                page.get_by_test_id('exchange-send-btn').click()
                expect(page.get_by_test_id('exchange-send-state')).to_contain_text(re.compile('READY|WAITING_REPLY'), timeout=180000)

            page.goto(args.origin + '/app/')
            page.locator('#w01-name').fill('w03owner')
            page.locator('#w01-password').fill('password-123')
            page.locator('form.w01-login button[type="submit"]').click()
            page.locator('.w01-shell').wait_for(state='visible')

            # Branch A: real inbox download, explicit selection, context, package and local send.
            page.goto(scope_url(args.ref_a))
            page.get_by_test_id('wb-open-inbox').click()
            page.get_by_test_id('exchange-scan-btn').click()
            item = page.locator('[data-testid="exchange-inbox-item"]', has_text='branch-a.txt')
            expect(item).to_be_visible(timeout=90000)
            item.locator('input[type="checkbox"]').check()
            page.get_by_test_id('exchange-download-btn').click()
            expect(page.get_by_test_id('exchange-staged-material')).to_have_count(1, timeout=90000)
            page.get_by_test_id('exchange-tab-outbox').click()
            generate_context()
            page.locator('[data-testid="exchange-outbox-attachment-row"]', has_text='branch-a.txt').locator('input[type="checkbox"]').check()
            page.get_by_test_id('exchange-notes-input').fill('A draft')
            package_a = prepare()
            send_ready()
            snap('01-branch-a-ready.png')

            # Same P/V, branch B: no A package, staging, attachment or note can appear.
            goto_scope(args.ref_b)
            b_saw_package_a = package_a in page.get_by_test_id('exchange-dialog-package-id').inner_text()
            b_saw_staging_a = page.locator('[data-testid="exchange-outbox-attachment-row"]', has_text='branch-a.txt').count() > 0
            assert not b_saw_package_a and not b_saw_staging_a
            assert page.get_by_test_id('exchange-notes-input').input_value() == ''
            expect(page.get_by_test_id('exchange-send-btn')).to_be_disabled()
            generate_context()
            page.get_by_test_id('exchange-notes-input').fill('B draft')
            package_b = prepare()
            assert package_b != package_a
            send_ready()
            snap('02-branch-b-isolated-ready.png')

            # Direct reload restores B only.
            page.reload()
            page.locator('.w01-shell').wait_for(state='visible')
            open_outbox()
            b_reload_restored = package_b in page.get_by_test_id('exchange-dialog-package-id').inner_text() and page.get_by_test_id('exchange-notes-input').input_value() == 'B draft'
            assert b_reload_restored

            # Return A restores its own package and draft. DAG shares exactly the same A scope.
            goto_scope(args.ref_a)
            a_restored = package_a in page.get_by_test_id('exchange-dialog-package-id').inner_text() and page.get_by_test_id('exchange-notes-input').input_value() == 'A draft'
            assert a_restored
            page.get_by_test_id('gemini-exchange-close').click()
            page.goto(scope_url(args.ref_a).replace('#/exchange?', '#/implementation?'))
            page.get_by_role('link',name='任务 DAG').click()
            page.get_by_role('link',name='交接材料').click()
            open_outbox()
            dag_shared_a = package_a in page.get_by_test_id('exchange-dialog-package-id').inner_text() and page.get_by_test_id('exchange-notes-input').input_value() == 'A draft'
            assert dag_shared_a
            snap('03-dag-same-a-scope.png')

            # Delay a real prepare response, edit A and switch to B. Late A data must not land on B.
            goto_scope(args.ref_a)
            cdp = page.context.new_cdp_session(page)
            cdp.send('Network.enable')
            cdp.send('Network.emulateNetworkConditions', {'offline': False, 'latency': 1400, 'downloadThroughput': 0, 'uploadThroughput': 0})
            page.get_by_test_id('exchange-prepare-btn').click()
            page.get_by_test_id('exchange-notes-input').fill('A changed during delayed prepare')
            page.goto(scope_url(args.ref_b))
            cdp.send('Network.emulateNetworkConditions', {'offline': False, 'latency': 0, 'downloadThroughput': 0, 'uploadThroughput': 0})
            page.wait_for_timeout(2500)
            open_outbox()
            late_response_discarded = package_b in page.get_by_test_id('exchange-dialog-package-id').inner_text() and page.get_by_test_id('exchange-notes-input').input_value() == 'B draft'
            assert late_response_discarded, 'late A prepare response overwrote B scope'
            snap('04-late-a-response-discarded-on-b.png')

            # A retains the edited draft but not the superseded authorization/package.
            goto_scope(args.ref_a)
            assert page.get_by_test_id('exchange-notes-input').input_value() == 'A changed during delayed prepare'
            expect(page.get_by_test_id('exchange-send-btn')).to_be_disabled()
            assert package_a not in page.get_by_test_id('exchange-dialog-package-id').inner_text()
            page.set_viewport_size({'width': 390, 'height': 844})
            snap('05-mobile-390-a-stale-after-late-response.png')

            result = {
                'ok': True, 'packageA': package_a, 'packageB': package_b,
                'bSawPackageA': b_saw_package_a, 'bSawStagingA': b_saw_staging_a,
                'aRestored': a_restored, 'bReloadRestored': b_reload_restored,
                'dagSharedA': dag_shared_a, 'lateResponseDiscarded': late_response_discarded,
                'aReady': True, 'bReady': True, 'sendRefs': send_refs,
                'realUserOperations': 'GUI only; CDP latency changes timing, not responses',
                'snapshots': snapshots,
            }
            Path(args.out).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
            print('W03_BROWSER_PASS A=%s B=%s late=DISCARDED' % (package_a, package_b))
        finally:
            browser.close()


if __name__ == '__main__':
    main()
