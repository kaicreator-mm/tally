# -*- coding: utf-8 -*-
# W01: real user operations only. No page.evaluate, state injection, route mocks or direct API calls.
import argparse
import json
import os
import urllib.parse
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser()
parser.add_argument('--origin', required=True)
parser.add_argument('--project', required=True)
parser.add_argument('--version', required=True)
parser.add_argument('--ref', required=True)
parser.add_argument('--evidence', required=True)
parser.add_argument('--out', required=True)
args = parser.parse_args()
shots = Path(args.evidence) / 'screenshots'
shots.mkdir(parents=True, exist_ok=True)
chrome = os.environ.get('CHROMIUM_PATH') or 'C:/Program Files/Google/Chrome/Application/chrome.exe'


def main():
    requests = []
    material_responses = []
    snapshots = []
    with sync_playwright() as api:
        browser = api.chromium.launch(executable_path=chrome, headless=True)
        try:
            page = browser.new_page(viewport={'width': 1280, 'height': 900}, locale='zh-CN')
            page.set_default_timeout(20000)
            page.on('request', lambda r: requests.append({'method': r.method, 'path': urllib.parse.urlparse(r.url).path}) if '/api/v1/' in r.url else None)
            page.on('response', lambda r: material_responses.append({'status': r.status, 'path': urllib.parse.urlparse(r.url).path, 'body': r.text()[:1000]}) if '/material-' in r.url else None)

            def snap(name):
                path = shots / name
                page.screenshot(path=str(path), full_page=False)
                snapshots.append(name)

            def confirms():
                return [r for r in requests if r['path'].endswith('/material-confirm')]

            def row(name):
                return page.locator('[data-testid="exchange-staged-material"]', has_text=name)

            page.goto(args.origin + '/app/')
            page.locator('#w01-name').fill('w01owner')
            page.locator('#w01-password').fill('password-123')
            page.locator('form.w01-login button[type="submit"]').click()
            page.locator('.w01-shell').wait_for(state='visible')
            page.goto('%s/app/#/workbench?projectId=%s&versionId=%s&repoId=r1&ref=%s' % (
                args.origin, args.project, args.version, urllib.parse.quote(args.ref, safe='')))
            page.get_by_test_id('wb-open-inbox').click()
            page.get_by_test_id('exchange-scan-btn').click()
            expect(page.get_by_test_id('exchange-inbox-item')).to_have_count(3, timeout=90000)
            for item in page.get_by_test_id('exchange-inbox-item').all():
                item.locator('input[type="checkbox"]').check()
            page.get_by_test_id('exchange-download-btn').click()
            expect(page.get_by_test_id('exchange-staged-material')).to_have_count(3, timeout=90000)
            snap('01-staged-text-data-patch-1280.png')

            # Text: cancel writes no Snapshot; reopen, reclassify and confirm once.
            row('notes.txt').get_by_test_id('exchange-material-open').click()
            expect(page.get_by_test_id('exchange-material-preview')).to_be_visible()
            before = len(confirms())
            page.get_by_test_id('material-cancel-btn').click()
            expect(page.get_by_test_id('exchange-material-preview')).to_have_count(0)
            assert len(confirms()) == before
            cancel_confirm_requests = len(confirms()) - before
            row('notes.txt').get_by_test_id('exchange-material-open').click()
            page.wait_for_timeout(1000)
            if page.get_by_test_id('material-category-select').count() == 0:
                raise AssertionError('reopened preview has no controls; status=%s error=%s requests=%s responses=%s' % (
                    page.get_by_test_id('exchange-dialog-status').all_inner_texts(),
                    page.get_by_test_id('exchange-dialog-error').all_inner_texts(), requests[-8:], material_responses))
            page.get_by_test_id('material-category-select').select_option('document')
            page.get_by_test_id('material-repreview-btn').click()
            expect(page.get_by_test_id('material-status')).to_contain_text('重新生成预览')
            page.get_by_test_id('material-confirm-btn').click()
            expect(page.get_by_test_id('material-confirm-btn')).to_be_disabled(timeout=60000)
            expect(row('notes.txt').get_by_test_id('exchange-material-snapshot')).to_contain_text('Snapshot r')
            snap('02-text-confirmed-snapshot.png')

            # Data and patch: actual classification-specific previews, then explicit confirmation.
            row('sample.csv').get_by_test_id('exchange-material-open').click()
            expect(page.get_by_text('数据概览', exact=True)).to_be_visible()
            page.get_by_test_id('material-confirm-btn').click()
            expect(page.get_by_test_id('material-confirm-btn')).to_be_disabled(timeout=60000)
            row('change.diff').get_by_test_id('exchange-material-open').click()
            expect(page.get_by_text('代码 / 补丁 / 压缩包静态预览', exact=True)).to_be_visible()
            expect(page.get_by_text('src/a.ts', exact=True)).to_be_visible()
            page.get_by_test_id('material-confirm-btn').click()
            expect(page.get_by_test_id('material-confirm-btn')).to_be_disabled(timeout=60000)
            assert len(confirms()) == 3, 'each material must be confirmed exactly once: %s' % confirms()
            snap('03-all-materials-confirmed.png')

            # Reload is a real browser reload. Confirmations and branch remain, repeated confirm is blocked.
            page.reload()
            page.locator('.w01-shell').wait_for(state='visible')
            page.get_by_test_id('wb-open-inbox').click()
            expect(page.get_by_test_id('exchange-staged-material')).to_have_count(3)
            expect(page.get_by_test_id('exchange-material-snapshot')).to_have_count(3)
            expect(page.get_by_test_id('exchange-dialog-ref')).to_contain_text(args.ref)
            row('notes.txt').get_by_test_id('exchange-material-open').click()
            expect(page.get_by_test_id('material-confirm-btn')).to_be_disabled()
            assert len(confirms()) == 3, 'reload/reopen must not issue another confirmation'
            page.set_viewport_size({'width': 390, 'height': 844})
            snap('04-mobile-390-materials-reloaded.png')

            result = {
                'ok': True,
                'realUserOperations': 'GUI only; no page.evaluate, direct HTTP or route mock',
                'materials': ['notes.txt', 'sample.csv', 'change.diff'],
                'cancelConfirmRequests': cancel_confirm_requests,
                'confirmRequests': len(confirms()),
                'confirmedAfterReload': page.get_by_test_id('exchange-material-snapshot').count(),
                'refAfterReload': page.get_by_test_id('exchange-dialog-ref').inner_text().strip(),
                'snapshots': snapshots,
                'requests': requests,
            }
            Path(args.out).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
            print('W01_BROWSER_PASS confirmations=3 reload=PASS')
        finally:
            browser.close()


if __name__ == '__main__':
    main()
