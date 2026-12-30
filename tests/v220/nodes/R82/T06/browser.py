# -*- coding: utf-8 -*-
# T06 pure GUI black-box browser journey on the REAL production Vite bundle + real Host HTTP.
# Strictly GUI only: goto/click/fill/press/keyboard/select_option/reload/go_back/viewport resize and
# Playwright DOM assertions. NEVER page.evaluate / JS state mutation / API route mocking.

import argparse
import json
import os
import re
from collections import Counter
from pathlib import Path
import urllib.parse

from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser()
parser.add_argument('--origin', required=True)
parser.add_argument('--ref', required=True)
parser.add_argument('--project-a', required=True)
parser.add_argument('--version-a', required=True)
parser.add_argument('--project-b', required=True)
parser.add_argument('--version-b', required=True)
parser.add_argument('--evidence-dir', required=True)
parser.add_argument('--out-json', required=True)

args = parser.parse_args()
ev_dir = Path(args.evidence_dir)
shot_dir = ev_dir / 'screenshots'
dl_dir = ev_dir / 'downloads'
shot_dir.mkdir(parents=True, exist_ok=True)
dl_dir.mkdir(parents=True, exist_ok=True)

CHROME = os.environ.get('CHROMIUM_PATH') or 'C:/Program Files/Google/Chrome/Application/chrome.exe'


def main():
    steps = []
    frictions = []
    read_only_audits = []
    requests_log = []
    page_errors = []
    screenshots = []
    checks = {}

    with sync_playwright() as api:
        b = api.chromium.launch(executable_path=CHROME, headless=True) if os.path.isfile(CHROME) else api.chromium.launch(headless=True)
        try:
            ctx = b.new_context(viewport={'width': 1280, 'height': 900}, accept_downloads=True, locale='zh-CN')
            ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=args.origin)
            p = ctx.new_page()
            p.set_default_timeout(15000)
            p.on('request', lambda r: requests_log.append({
                'method': r.method,
                'path': urllib.parse.urlparse(r.url).path,
            }) if '/api/v1/' in r.url else None)
            p.on('pageerror', lambda e: page_errors.append(str(e)))

            def vp():
                return '%dx%d' % (p.viewport_size['width'], p.viewport_size['height'])

            def log_step(action, detail):
                steps.append({
                    'index': len(steps) + 1, 'action': action, 'detail': detail,
                    'viewport': vp(), 'hash': p.url.split('#', 1)[1] if '#' in p.url else '',
                })

            def snap(name):
                path = shot_dir / name
                p.screenshot(path=str(path), full_page=False)
                screenshots.append(name)

            def open_readonly_click(locator, label, expected_mode):
                start = len(requests_log)
                locator.click()
                log_step('click', label)
                dlg = p.get_by_test_id('gemini-exchange-dialog')
                expect(dlg).to_be_visible()
                expect(dlg).to_have_attribute('data-mode', expected_mode)
                seg = requests_log[start:]
                post_writes = [r for r in seg if r['method'] != 'GET']
                assert not post_writes, 'read-only open issued non-GET API calls: %s' % post_writes
                for r in seg:
                    assert not any(k in r['path'] for k in ['/send', '/apply', '/confirm', '/scan', '/prepare', '/reply-associate', '/dispatch']), 'read-only open hit mutating endpoint: %s' % r
                read_only_audits.append({'label': label, 'requests': seg})

            # 1. Real login via GUI form.
            p.goto(args.origin + '/app/')
            p.locator('#w01-name').fill('t06owner')
            p.locator('#w01-password').fill('password-123')
            p.locator('form.w01-login button[type="submit"]').click()
            p.locator('.w01-shell').wait_for(state='visible')
            log_step('login', 'GUI login form submit -> .w01-shell visible')

            # 2. Workbench on non-default branch.
            p.goto('%s/app/#/exchange?projectId=%s&versionId=%s&repoId=r1&ref=%s' % (
                args.origin, args.project_a, args.version_a, urllib.parse.quote(args.ref, safe='')))
            wb = p.get_by_test_id('exchange-workbench-panel')
            expect(wb).to_be_visible()
            expect(p.get_by_test_id('exchange-wb-inbox')).to_be_visible()
            expect(p.get_by_test_id('exchange-wb-waiting')).to_be_visible()
            expect(p.get_by_test_id('exchange-wb-issues')).to_be_visible()
            snap('01-workbench-1280-zh.png')
            log_step('goto', 'workbench non-default branch ref=%s' % args.ref)

            # 3. Open read-only inbox preview from Workbench.
            wb_inbox_btn = p.get_by_test_id('wb-open-inbox')
            open_readonly_click(wb_inbox_btn, 'wb-open-inbox', 'inbox')
            expect(p.get_by_test_id('exchange-dialog-ref')).to_contain_text(args.ref)
            snap('02-dialog-inbox-open-1280.png')

            mapping_input = p.get_by_test_id('exchange-mapping-id-input')
            expect(mapping_input).not_to_have_value('')
            p.get_by_test_id('exchange-scan-btn').click()
            log_step('click', 'exchange-scan-btn (real T02 rclone scan)')
            items = p.get_by_test_id('exchange-inbox-item')
            expect(items.first).to_be_visible(timeout=90000)
            target_item = p.locator('[data-testid="exchange-inbox-item"]', has_text='外部更新说明.md')
            if target_item.count() == 0:
                frictions.append('Inbox fixture label not matched; used first downloadable item instead.')
                target_item = items.first
            target_item.locator('input[type="checkbox"]').first.check()
            snap('03-inbox-scanned-1280.png')
            p.get_by_test_id('exchange-download-btn').click()
            log_step('click', 'exchange-download-btn (download selected into subject private staging)')
            expect(p.get_by_test_id('exchange-staged-info')).to_contain_text('1', timeout=90000)
            first_inbox_clicks = ['wb-open-inbox', 'exchange-scan-btn', 'checkbox 外部更新说明.md', 'exchange-download-btn']

            # 4. Outbox context preview + T05 prepare via GUI clicks (still no upload).
            p.get_by_test_id('exchange-tab-outbox').click()
            log_step('click', 'exchange-tab-outbox')
            p.get_by_test_id('exchange-gen-context-btn').click()
            log_step('click', 'exchange-gen-context-btn (T04 GitHub GET-only context preview)')
            ctx_input = p.get_by_test_id('exchange-context-preview-input')
            expect(ctx_input).not_to_have_value('', timeout=120000)
            notes_input = p.get_by_test_id('exchange-notes-input')
            draft_text = '第三轮草稿备注：重点核对导出测试'
            notes_input.fill(draft_text)
            p.get_by_test_id('exchange-prepare-btn').click()
            log_step('click', 'exchange-prepare-btn (T05 prepare, no upload)')
            launch_area = p.get_by_test_id('exchange-launch-text')
            expect(launch_area).not_to_have_value('', timeout=60000)
            pkg_el = p.get_by_test_id('exchange-dialog-package-id')
            expect(pkg_el).to_contain_text('pkg-')
            package_id = pkg_el.inner_text().strip()
            next_step = p.get_by_test_id('exchange-dialog-next-step').inner_text().strip()
            ref_text = p.get_by_test_id('exchange-dialog-ref').inner_text().strip()
            assert args.ref in ref_text, 'branch ref mismatch: %s' % ref_text

            assert notes_input.input_value() == draft_text
            snap('04-outbox-prepared-1280.png')
            first_outbox_clicks = ['wb-open-inbox', 'exchange-tab-outbox', 'exchange-gen-context-btn', 'exchange-prepare-btn']

            # Escape closes dialog and returns focus to trigger; draft preserved.
            p.keyboard.press('Escape')
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_have_count(0)
            expect(wb_inbox_btn).to_be_focused()
            log_step('key', 'Escape closed dialog; focus returned to wb-open-inbox')
            checks['escapeFocusReturned'] = True

            # 5. Open materials from the independent DAG.
            p.goto(p.url.replace('#/exchange?', '#/implementation?'))
            p.get_by_role('link',name='任务 DAG').click()
            p.get_by_role('link',name='交接材料').click()
            dag_panel = p.get_by_test_id('exchange-workbench-panel')
            expect(dag_panel).to_be_visible()
            dag_prepare_btn = p.get_by_test_id('wb-open-outbox')
            dag_prepare_btn.click()
            log_step('click', 'DAG -> materials -> prepare')
            expect(pkg_el).to_contain_text(package_id)
            assert p.get_by_test_id('exchange-dialog-next-step').inner_text().strip() == next_step
            assert notes_input.input_value() == draft_text, 'draft note lost between workbench and DAG'
            expect(p.get_by_test_id('exchange-dialog-ref')).to_contain_text(args.ref)
            snap('05-dag-same-package-1280.png')
            checks['dagSamePackageBranchNextDraft'] = True

            # Close via keyboard Escape and verify focus returns to DAG trigger.
            p.keyboard.press('Escape')
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_have_count(0)
            expect(dag_prepare_btn).to_be_focused()
            checks['dagEscapeFocusReturned'] = True

            # Browser Back / Forward then reload: state & draft recover from sessionStorage.
            p.go_back()
            expect(p.get_by_role('link',name='交接材料')).to_be_visible()
            log_step('browser', 'go_back -> DAG')
            p.go_forward()
            expect(dag_panel).to_be_visible()
            log_step('browser', 'go_forward -> implementation dag panel')
            p.reload()
            p.locator('.w01-shell').wait_for(state='visible')
            expect(dag_panel).to_be_visible()
            dag_prepare_btn.click()
            expect(pkg_el).to_contain_text(package_id)
            assert notes_input.input_value() == draft_text, 'draft note lost after page reload'
            snap('06-after-reload-preserved.png')
            checks['reloadPreservedPackageAndDraft'] = True
            p.keyboard.press('Escape')

            # 6. Chat entry: read-only instructions ONLY open preview (network-verified zero writes).
            p.go_back()
            p.get_by_role('button', name='流程会话', exact=True).first.click()
            p.locator('.c08-chat-view').wait_for(state='visible')
            log_step('click', '流程会话 button -> chat thread')
            p.get_by_role('link',name='交接材料').click()
            chat_entry = p.get_by_test_id('chat-exchange-entry')
            expect(chat_entry).to_be_visible(timeout=30000)
            chat_before = len(requests_log)

            open_readonly_click(p.get_by_test_id('chat-check-updates'), 'chat-check-updates', 'inbox')
            expect(pkg_el).to_contain_text(package_id)
            p.keyboard.press('Escape')

            open_readonly_click(p.get_by_test_id('chat-check-reply'), 'chat-check-reply', 'reply')
            expect(pkg_el).to_contain_text(package_id)
            p.keyboard.press('Escape')

            # Typed instruction + Enter key in Chat exchange box.
            instr = p.get_by_test_id('chat-exchange-instruction-input')
            instr.fill('请检查更新')
            instr.press('Enter')
            log_step('keyboard-type', 'typed 请检查更新 + Enter in chat exchange instruction box')
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_be_visible()
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_have_attribute('data-mode', 'inbox')
            expect(p.get_by_test_id('exchange-readonly-notice')).to_be_visible()
            expect(pkg_el).to_contain_text(package_id)
            snap('07-chat-readonly-preview-1280.png')
            p.keyboard.press('Escape')

            instr.fill('核对回报')
            p.get_by_test_id('chat-exchange-instruction-run').click()
            log_step('click', 'chat-exchange-instruction-run after typing 核对回报')
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_have_attribute('data-mode', 'reply')
            p.get_by_test_id('gemini-exchange-close').click()
            log_step('click', 'gemini-exchange-close button')

            chat_segment = requests_log[chat_before:]
            chat_non_get = [r for r in chat_segment if r['method'] != 'GET']
            assert not chat_non_get, 'Chat read-only instruction sequence issued non-GET requests: %s' % chat_non_get
            checks['chatReadonlyZeroNonGetRequests'] = True

            # 7. Real keyboard copy-paste fallback and file download via browser download event.
            p.get_by_test_id('chat-prepare-handoff').click()
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_be_visible()
            p.get_by_test_id('exchange-tab-outbox').click()
            expect(pkg_el).to_contain_text(package_id)
            launch_area.click()
            p.keyboard.press('Control+A')
            p.keyboard.press('Control+C')
            log_step('keyboard', 'Control+A / Control+C on launch text (native clipboard copy)')
            notes_input.click()
            p.keyboard.press('End')
            p.keyboard.press('Control+V')
            pasted_val = notes_input.input_value()
            assert 'START-HERE' in pasted_val or launch_area.input_value()[:24] in pasted_val, 'native Ctrl+V paste into notes failed'
            checks['nativeKeyboardCopyPaste'] = True
            notes_input.fill(draft_text)  # restore clean draft; this invalidates the edited preview by design
            p.get_by_test_id('exchange-prepare-btn').click()
            expect(launch_area).not_to_have_value('', timeout=60000)
            expect(p.get_by_test_id('exchange-send-btn')).to_be_enabled()
            package_id = pkg_el.inner_text().strip()

            with p.expect_download(timeout=60000) as dl_info:
                p.get_by_test_id('exchange-download-package').click()
            dl = dl_info.value
            zip_path = dl_dir / ('handoff-' + package_id + '.zip')
            dl.save_as(str(zip_path))
            head = zip_path.read_bytes()[:4]
            assert head == b'PK\x03\x04', 'downloaded file is not a zip: %s' % head
            log_step('download', 'exchange-download-package -> saved zip %s bytes' % zip_path.stat().st_size)
            checks['browserDownloadZipOk'] = True

            # 8. Explicit human confirmation send ONCE over real local rclone -> READY -> Workbench 等回交 shows it.
            p.get_by_test_id('exchange-send-btn').click()
            log_step('click', 'exchange-send-btn (explicit human confirm upload via local rclone)')
            send_state = p.get_by_test_id('exchange-send-state')
            expect(send_state).to_contain_text(re.compile('READY|WAITING_REPLY|UNKNOWN_REMOTE'), timeout=180000)
            final_state_text = send_state.inner_text().strip()
            assert 'WAITING_REPLY' in final_state_text or ('READY' in final_state_text and 'UNKNOWN' not in final_state_text), 'send did not reach READY: %s' % final_state_text
            snap('08-after-confirmed-send-ready.png')
            p.keyboard.press('Escape')
            p.goto('%s/app/#/exchange?projectId=%s&versionId=%s&repoId=r1&ref=%s' % (
                args.origin, args.project_a, args.version_a, urllib.parse.quote(args.ref, safe='')))
            expect(wb).to_be_visible()
            expect(p.get_by_test_id('exchange-wb-waiting')).to_contain_text(package_id, timeout=60000)
            checks['workbenchShowsWaitingReplyPackage'] = True
            snap('09-workbench-waiting-reply.png')

            # 9. 390 mobile viewport + narrow menu keyboard Escape.
            p.set_viewport_size({'width': 390, 'height': 844})
            menu_btn = p.locator('button.w01-menu')
            menu_btn.click()
            expect(menu_btn).to_have_attribute('aria-expanded', 'true')
            expect(p.locator('#w01-side nav a').first).to_be_focused()
            p.keyboard.press('Escape')
            expect(menu_btn).to_have_attribute('aria-expanded', 'false')
            log_step('keyboard', '390 narrow menu opened by click, closed by Escape')
            open_readonly_click(p.get_by_test_id('wb-open-inbox'), 'wb-open-inbox (390)', 'inbox')
            panel_box = p.get_by_test_id('gemini-exchange-panel').bounding_box()
            assert panel_box is not None
            assert panel_box['x'] >= -1 and panel_box['x'] + panel_box['width'] <= 391, 'dialog overflows 390 viewport: %s' % panel_box
            p.get_by_test_id('exchange-tab-outbox').click()
            expect(p.get_by_test_id('exchange-download-package')).to_be_visible()
            snap('10-mobile-390-zh.png')
            p.get_by_test_id('gemini-exchange-close').click()
            checks['mobile390FitsDialog'] = True

            # 10. Switch project via ScopePicker: draft isolation, project B unconfigured empty state, switch back restores A.
            p.set_viewport_size({'width': 1280, 'height': 900})
            scope_selects = p.locator('.w01-scope select')
            scope_selects.nth(0).select_option(args.project_b)
            log_step('select_option', 'ScopePicker switch to project B')
            vsel_b = scope_selects.nth(1)
            expect(vsel_b).to_be_enabled(timeout=20000)
            vsel_b.select_option(args.version_b)
            expect(p.get_by_test_id('exchange-workbench-panel')).to_be_visible()
            p.get_by_test_id('wb-open-outbox').click()
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_be_visible()
            assert package_id not in p.get_by_test_id('exchange-dialog-package-id').inner_text(), 'project A package leaked into project B dialog'
            assert p.get_by_test_id('exchange-notes-input').input_value() == '', 'project A draft leaked into project B'
            # No mapping configured on B: switch to inbox tab and scan with bogus mapping shows actionable error/notice, never crashes.
            p.get_by_test_id('exchange-tab-inbox').click()
            expect(p.get_by_test_id('exchange-mapping-id-input')).to_have_value('')
            p.get_by_test_id('exchange-mapping-id-input').fill('nonexistent-mapping')
            p.get_by_test_id('exchange-scan-btn').click()
            expect(p.get_by_test_id('exchange-dialog-error')).to_be_visible(timeout=30000)
            snap('11-project-b-unconfigured-empty.png')
            p.get_by_test_id('gemini-exchange-close').click()

            scope_selects.nth(0).select_option(args.project_a)
            vsel_a = scope_selects.nth(1)
            expect(vsel_a).to_be_enabled(timeout=20000)
            vsel_a.select_option(args.version_a)
            p.get_by_test_id('wb-open-outbox').click()
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_be_visible()
            assert package_id not in p.get_by_test_id('exchange-dialog-package-id').inner_text(), 'non-main package leaked into default main after project reselection'
            assert notes_input.input_value() == '', 'non-main draft leaked into default main after project reselection'
            p.get_by_test_id('gemini-exchange-close').click()
            p.goto('%s/app/#/exchange?projectId=%s&versionId=%s&repoId=r1&ref=%s' % (
                args.origin, args.project_a, args.version_a, urllib.parse.quote(args.ref, safe='')))
            expect(wb).to_be_visible()
            p.get_by_test_id('wb-open-outbox').click()
            expect(p.get_by_test_id('exchange-dialog-package-id')).to_contain_text(package_id)
            assert notes_input.input_value() == draft_text, 'project A original-branch draft not restored after returning to its exact scope'
            checks['projectSwitchDraftIsolatedAndRestored'] = True
            p.get_by_test_id('gemini-exchange-close').click()
            log_step('click', 'switch back to project A and version A -> draft and package restored')

            # 11. Language switch to English via real Me page Account preferences form (reloads in en).
            p.locator('.w01-account a[href*="#/me"]').first.click()
            lang_select = p.locator('select[name="language"]')
            expect(lang_select).to_be_visible(timeout=30000)
            lang_select.select_option('en')
            form = p.locator('form', has=lang_select)
            form.locator('button[type="submit"], button:not([type])').first.click()
            log_step('select_option+submit', 'Me Account language select en + save (real preference POST and reload)')
            p.locator('.w01-shell').wait_for(state='visible', timeout=60000)
            expect(p.locator('html')).to_have_attribute('lang', 'en', timeout=30000)

            p.goto('%s/app/#/exchange?projectId=%s&versionId=%s&repoId=r1&ref=%s' % (
                args.origin, args.project_a, args.version_a, urllib.parse.quote(args.ref, safe='')))
            expect(p.get_by_test_id('exchange-workbench-panel')).to_be_visible()
            p.get_by_test_id('wb-open-outbox').click()
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_be_visible()
            expect(p.get_by_test_id('exchange-dialog-package-id')).to_contain_text(package_id)
            expect(p.get_by_test_id('exchange-copy-launch')).to_contain_text('Copy')
            expect(p.get_by_test_id('exchange-download-package')).to_contain_text('Download')
            snap('12-desktop-1280-en.png')
            p.set_viewport_size({'width': 390, 'height': 844})
            snap('13-mobile-390-en.png')
            checks['englishLocaleRendered'] = True

            assert page_errors == [], 'browser page errors: %s' % page_errors
            checks['zeroPageErrors'] = True

            api_counter = Counter('%s %s' % (r['method'], r['path']) for r in requests_log)
            summary = {
                'ok': True,
                'packageId': package_id,
                'ref': ref_text,
                'nextStep': next_step,
                'viewportCoverage': ['1280x900', '390x844'],
                'locales': ['zh-CN', 'en'],
                'checks': checks,
                'firstInboxClickPath': first_inbox_clicks,
                'firstOutboxClickPath': first_outbox_clicks,
                'frictions': frictions,
                'screenshots': sorted(screenshots),
                'chatReadonlyRequestCount': len(chat_segment),
                'chatReadonlyRequests': ['%s %s' % (r['method'], r['path']) for r in chat_segment],
                'apiRequestMethodTotals': dict(Counter(r['method'] for r in requests_log)),
                'apiRequestTotalsByEndpoint': dict(sorted(api_counter.items())),
                'steps': steps,
            }
            Path(args.out_json).write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
            print('T06_BROWSER_PASS packageId=%s checks=%d screenshots=%d' % (package_id, len(checks), len(screenshots)), flush=True)
        finally:
            b.close()


if __name__ == '__main__':
    main()
