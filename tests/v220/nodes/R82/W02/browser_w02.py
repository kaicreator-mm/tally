# -*- coding: utf-8 -*-
# W02: all user actions are real page interactions; no direct API, evaluate, state injection or mocks.
import argparse
import json
import os
import re
import urllib.parse
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser()
for name in ['origin', 'project', 'version', 'ref', 'evidence', 'out']:
    parser.add_argument('--' + name, required=True)
args = parser.parse_args()
shots = Path(args.evidence) / 'screenshots'
shots.mkdir(parents=True, exist_ok=True)
chrome = os.environ.get('CHROMIUM_PATH') or 'C:/Program Files/Google/Chrome/Application/chrome.exe'


def main():
    snapshots = []
    requests = []
    send_responses = []
    with sync_playwright() as api:
        browser = api.chromium.launch(executable_path=chrome, headless=True)
        try:
            page = browser.new_page(viewport={'width': 1280, 'height': 900}, locale='zh-CN')
            page.set_default_timeout(25000)
            page.on('request', lambda r: requests.append({'method': r.method, 'path': urllib.parse.urlparse(r.url).path}) if '/api/v1/' in r.url else None)
            page.on('response', lambda r: send_responses.append({'status': r.status, 'body': r.text()[:2000]}) if '/exchange/send' in r.url else None)

            def snap(name):
                page.screenshot(path=str(shots / name), full_page=False)
                snapshots.append(name)

            def attachment_row():
                return page.locator('[data-testid="exchange-outbox-attachment-row"]', has_text='notes.txt')

            def prepare():
                page.get_by_test_id('exchange-prepare-btn').click()
                expect(page.get_by_test_id('exchange-launch-text')).not_to_have_value('', timeout=90000)
                expect(page.get_by_test_id('exchange-send-btn')).to_be_enabled()

            def send_ready():
                page.get_by_test_id('exchange-send-btn').click()
                page.wait_for_timeout(1000)
                state = page.get_by_test_id('exchange-send-state').inner_text()
                if 'REJECTED' in state:
                    raise AssertionError('send rejected: %s responses=%s' % (state, send_responses))
                expect(page.get_by_test_id('exchange-send-state')).to_contain_text(re.compile('READY|WAITING_REPLY'), timeout=180000)
                return page.get_by_test_id('exchange-dialog-package-id').inner_text().strip()

            page.goto(args.origin + '/app/')
            page.locator('#w01-name').fill('w02owner')
            page.locator('#w01-password').fill('password-123')
            page.locator('form.w01-login button[type="submit"]').click()
            page.locator('.w01-shell').wait_for(state='visible')
            page.goto('%s/app/#/workbench?projectId=%s&versionId=%s&repoId=r1&ref=%s' % (
                args.origin, args.project, args.version, urllib.parse.quote(args.ref, safe='')))
            page.get_by_test_id('wb-open-inbox').click()
            page.get_by_test_id('exchange-scan-btn').click()
            item = page.locator('[data-testid="exchange-inbox-item"]', has_text='notes.txt')
            expect(item).to_be_visible(timeout=90000)
            item.locator('input[type="checkbox"]').check()
            page.get_by_test_id('exchange-download-btn').click()
            expect(page.get_by_test_id('exchange-staged-material')).to_have_count(1, timeout=90000)
            page.get_by_test_id('exchange-tab-outbox').click()
            auto_attachment = page.get_by_test_id('exchange-attachment-ids-input').input_value()
            page.get_by_test_id('exchange-gen-context-btn').click()
            expect(page.get_by_test_id('exchange-context-preview-input')).not_to_have_value('', timeout=120000)
            prepare()
            page.get_by_test_id('exchange-attachment-ids-input').fill('')
            page.get_by_test_id('exchange-notes-input').fill('预览后修改备注，旧确认必须失效')
            send_enabled_after_changes = page.get_by_test_id('exchange-send-btn').is_enabled()
            red = {'autoAttachment': auto_attachment, 'sendEnabledAfterChanges': send_enabled_after_changes}
            if auto_attachment != '' or send_enabled_after_changes:
                Path(args.out).write_text(json.dumps({'ok': False, 'red': red}, ensure_ascii=False, indent=2), encoding='utf-8')
                raise AssertionError('W02 RED reproduced: %s' % red)

            # Explicitly select then remove after a valid preview; old authorization must be unusable.
            attachment_row().locator('input[type="checkbox"]').check()
            prepare()
            attachment_row().locator('input[type="checkbox"]').uncheck()
            expect(page.get_by_test_id('exchange-send-btn')).to_be_disabled()
            expect(page.get_by_test_id('exchange-preview-stale')).to_be_visible()
            page.get_by_test_id('exchange-notes-input').fill('最终空附件包')
            expect(page.get_by_test_id('exchange-send-btn')).to_be_disabled()
            snap('01-removed-attachment-stale-preview.png')

            # Close/reopen cannot resurrect the old approval.
            page.get_by_test_id('gemini-exchange-close').click()
            page.get_by_test_id('wb-open-outbox').click()
            expect(page.get_by_test_id('exchange-send-btn')).to_be_disabled()
            assert page.get_by_test_id('exchange-attachment-ids-input').input_value() == ''
            prepare()
            empty_package = send_ready()
            snap('02-empty-selection-package-ready.png')

            # Active selection is included. Target mapping edits invalidate even a fresh preview.
            attachment_row().locator('input[type="checkbox"]').check()
            prepare()
            mapping = page.get_by_test_id('exchange-outbox-mapping-input')
            original_mapping = mapping.input_value()
            assert original_mapping != ''
            mapping.fill('other-target')
            expect(page.get_by_test_id('exchange-send-btn')).to_be_disabled()
            mapping.fill(original_mapping)
            expect(page.get_by_test_id('exchange-send-btn')).to_be_disabled()
            prepare()
            selected_package = send_ready()
            assert selected_package != empty_package
            snap('03-explicit-selection-package-ready.png')
            page.set_viewport_size({'width': 390, 'height': 844})
            snap('04-mobile-390-outbox-selection.png')

            result = {
                'ok': True,
                'autoAttachment': auto_attachment,
                'sendEnabledAfterChanges': send_enabled_after_changes,
                'emptyPackageReady': True,
                'selectedPackageReady': True,
                'emptyPackage': empty_package,
                'selectedPackage': selected_package,
                'realUserOperations': 'GUI only',
                'requests': requests,
                'snapshots': snapshots,
            }
            Path(args.out).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
            print('W02_BROWSER_PASS empty=%s selected=%s' % (empty_package, selected_package))
        finally:
            browser.close()


if __name__ == '__main__':
    main()
