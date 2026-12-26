# -*- coding: utf-8 -*-
# W01: real user operations only. No page.evaluate, state injection, route mocks or direct API calls.
import argparse
import json
import os
import urllib.parse
import time
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser()
parser.add_argument('--origin', required=True)
parser.add_argument('--project', required=True)
parser.add_argument('--version', required=True)
parser.add_argument('--ref', required=True)
parser.add_argument('--evidence', required=True)
parser.add_argument('--out', required=True)
parser.add_argument('--restart-dir', required=False)
args = parser.parse_args()
shots = Path(args.evidence) / 'screenshots'
shots.mkdir(parents=True, exist_ok=True)
chrome = os.environ.get('CHROMIUM_PATH') or 'C:/Program Files/Google/Chrome/Application/chrome.exe'


def main():
    requests = []
    material_responses = []
    session_responses = []
    api_responses = []
    snapshots = []
    with sync_playwright() as api:
        browser = api.chromium.launch(executable_path=chrome, headless=True)
        try:
            page = browser.new_page(viewport={'width': 1280, 'height': 900}, locale='zh-CN')
            page.set_default_timeout(20000)
            page.on('request', lambda r: requests.append({'method': r.method, 'path': urllib.parse.urlparse(r.url).path}) if '/api/v1/' in r.url else None)
            page.on('response', lambda r: material_responses.append({'status': r.status, 'path': urllib.parse.urlparse(r.url).path, 'body': r.text()[:1000]}) if '/material-' in r.url else None)
            page.on('response', lambda r: session_responses.append({'status': r.status, 'url': r.url, 'body': r.text()[:500]}) if '/api/v1/session' in r.url else None)
            page.on('response', lambda r: api_responses.append({'status': r.status, 'method': r.request.method, 'path': urllib.parse.urlparse(r.url).path}) if '/api/v1/' in r.url else None)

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

            # Optional installed-Host restart barrier; Node performs the real stop/open, never this script.
            if args.restart_dir:
                barrier = Path(args.restart_dir)
                (barrier / 'restart-request').write_text('confirmed', encoding='utf-8')
                deadline = time.monotonic() + 90
                while not (barrier / 'restart-done').exists():
                    if time.monotonic() > deadline:
                        raise AssertionError('installed Host restart barrier timed out')
                    time.sleep(0.1)

            # Reload is a real browser reload. Confirmations and branch remain, repeated confirm is blocked.
            if args.restart_dir:
                last_error = None
                for _ in range(40):
                    try:
                        page.goto('%s/app/#/workbench?projectId=%s&versionId=%s&repoId=r1&ref=%s' % (
                            args.origin, args.project, args.version, urllib.parse.quote(args.ref, safe='')))
                        last_error = None
                        break
                    except Exception as exc:
                        last_error = exc
                        if 'ERR_CONNECTION_REFUSED' not in str(exc):
                            raise
                        time.sleep(0.25)
                if last_error is not None:
                    raise last_error
            else:
                page.reload()
            login_attempted = False
            deadline = time.monotonic() + 30
            while not page.locator('.w01-shell').is_visible() and time.monotonic() < deadline:
                if page.locator('#w01-name').is_visible() and not login_attempted:
                    page.locator('#w01-name').fill('w01owner')
                    page.locator('#w01-password').fill('password-123')
                    page.locator('form.w01-login button[type="submit"]').click()
                    login_attempted = True
                elif page.get_by_text('无法连接宿主', exact=True).is_visible():
                    page.get_by_role('button', name='重试', exact=True).click()
                    login_attempted = False
                else:
                    time.sleep(0.2)
            if not page.locator('.w01-shell').is_visible():
                raise AssertionError('post-restart page did not restore shell: ' + page.locator('body').inner_text()[:2000] + ' sessions=' + str(session_responses[-8:]) + ' api=' + str(api_responses[-16:]))
            page.goto('%s/app/#/workbench?projectId=%s&versionId=%s&repoId=r1&ref=%s' % (
                args.origin, args.project, args.version, urllib.parse.quote(args.ref, safe='')))
            if page.get_by_test_id('gemini-exchange-dialog').count() == 0:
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
                'hostRestarted': bool(args.restart_dir),
                'snapshots': snapshots,
                'requests': requests,
            }
            Path(args.out).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
            print('W01_BROWSER_PASS confirmations=3 reload=PASS')
        finally:
            browser.close()


if __name__ == '__main__':
    main()
