# -*- coding: utf-8 -*-
# R8.2 J10 (and shared J01 browser probe-recovery segment) pure GUI black-box journey on a REAL staged
# installed Host (stage.mjs OUT + startInstalled serving OUT/web) and real Chrome via Python Playwright.
# Strictly GUI only: goto/click/fill/press/select_option/reload/go_back/go_forward/set_viewport_size and
# Playwright DOM assertions. NEVER page.evaluate / JS state mutation / route interception or mocking.

import argparse
import json
import os
import re
import urllib.parse
from collections import Counter
from pathlib import Path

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
parser.add_argument('--arm-file', required=True)

args = parser.parse_args()
ev_dir = Path(args.evidence_dir)
shot_dir = ev_dir / 'screenshots'
dl_dir = ev_dir / 'downloads'
shot_dir.mkdir(parents=True, exist_ok=True)
dl_dir.mkdir(parents=True, exist_ok=True)

CHROME = os.environ.get('CHROMIUM_PATH') or 'C:/Program Files/Google/Chrome/Application/chrome.exe'
LOCAL_PATH_RE = re.compile(r'([A-Za-z]:[\\/])|(/home/)|(/Users/)')
SECRET_RE = re.compile(r'(password|tally_session|token=|ghp_)', re.IGNORECASE)


def main():
    steps = []
    frictions = []
    read_only_audits = []
    requests_log = []
    page_errors = []
    screenshots = []
    checks = {}
    settings_bad_alert_text = ''

    with sync_playwright() as api:
        b = api.chromium.launch(executable_path=CHROME, headless=True) if os.path.isfile(CHROME) else api.chromium.launch(headless=True)
        try:
            ctx = b.new_context(viewport={'width': 1280, 'height': 900}, accept_downloads=True, locale='zh-CN')
            ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=args.origin)
            p = ctx.new_page()
            p.set_default_timeout(20000)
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
                read_only_audits.append({'label': label, 'requests': seg})

            # 1. Real login via GUI form.
            p.goto(args.origin + '/app/')
            p.locator('#w01-name').fill('t08chromeowner')
            p.locator('#w01-password').fill('password-123')
            p.locator('form.w01-login button[type="submit"]').click()
            p.locator('.w01-shell').wait_for(state='visible')
            log_step('login', 'GUI login form submit -> .w01-shell visible')

            # Choose the project in the Drive mapping page.
            p.locator('ul.w01-nav a[href*="#/settings"]').first.click()
            p.locator('nav[aria-label="设置分组"]').wait_for(state='visible', timeout=30000)
            log_step('nav', 'ScopePicker project A -> sidebar Settings -> settings sections nav visible')

            p.get_by_role('button', name='Drive', exact=True).first.click()
            p.get_by_label('映射项目').select_option(args.project_a)
            sec = p.locator('section[aria-label="Drive 文件交换"]')
            expect(sec).to_be_visible(timeout=30000)

            rmt = sec.locator('input[name="remoteKey"]')
            rkey = sec.locator('input[name="rootKey"]')
            vin = sec.locator('input[name="versionId"]')
            rin = sec.locator('input[name="repoId"]')
            ref_in = sec.locator('input[name="ref"]')
            probe_btn = sec.get_by_role('button', name='测试连接', exact=True)
            save_btn = sec.get_by_role('button', name='保存映射', exact=True)

            # 2a. Unconfigured/wrong logical key probe failure -> sanitized actionable alert.
            rmt.fill('missing_remote_key')
            rkey.fill('missing_root_key')
            vin.fill(args.version_a)
            rin.fill('r1')
            ref_in.fill(args.ref)
            probe_btn.click()
            alert_loc = sec.locator('p[role="alert"]')
            expect(alert_loc).to_be_visible(timeout=30000)
            settings_bad_alert_text = alert_loc.inner_text().strip()
            assert len(settings_bad_alert_text) > 0, 'alert text empty'
            assert not LOCAL_PATH_RE.search(settings_bad_alert_text), 'alert leaked local path: %s' % settings_bad_alert_text
            assert not SECRET_RE.search(settings_bad_alert_text), 'alert leaked secret/token keyword: %s' % settings_bad_alert_text
            checks['settingsBadProbeAlertShown'] = True
            checks['settingsBadProbeSanitized'] = True
            snap('j10-01-settings-probe-error.png')
            log_step('click', 'Settings bad logical keys -> Test connection -> sanitized alert')

            # 2b. Corrected logical outbox keys -> probe success -> Save mapping via GUI.
            rmt.fill('drive_out')
            rkey.fill('out-root')
            vin.fill(args.version_a)
            ref_in.fill(args.ref)
            sec.locator('select[name="direction"]').select_option('outbox')
            probe_btn.click()
            expect(sec.locator('p[role="status"]')).to_contain_text('连接测试通过', timeout=120000)
            checks['settingsProbeRecoveredAfterFix'] = True
            save_btn.click()
            expect(sec.locator('ul li')).to_have_count(1, timeout=30000)
            checks['settingsOutboxBoundViaGui'] = True
            snap('j10-02-settings-outbox-bound.png')
            log_step('click', 'Settings corrected outbox keys -> probe passed -> Save mapping -> 1 mapping row')

            # 2c. Bind inbox mapping via GUI too.
            rmt.fill('drive_in')
            rkey.fill('in-root')
            vin.fill(args.version_a)
            ref_in.fill(args.ref)
            sec.locator('select[name="direction"]').select_option('inbox')
            probe_btn.click()
            expect(sec.locator('p[role="status"]')).to_contain_text('连接测试通过', timeout=120000)
            save_btn.click()
            expect(sec.locator('ul li')).to_have_count(2, timeout=30000)
            checks['settingsInboxBoundViaGui'] = True
            snap('j10-03-settings-both-mapped.png')
            log_step('click', 'Settings inbox mapping bound via GUI (2 mapping rows total)')

            # 3. Workbench on non-default branch: inbox scan/download and outbox context+prepare.
            p.goto('%s/app/#/exchange?projectId=%s&versionId=%s&repoId=r1&ref=%s' % (
                args.origin, args.project_a, args.version_a, urllib.parse.quote(args.ref, safe='')))
            wb = p.get_by_test_id('exchange-workbench-panel')
            expect(wb).to_be_visible()
            expect(p.get_by_test_id('exchange-bar-ref')).to_contain_text(args.ref)
            snap('j10-04-workbench-1280-zh-nonmain.png')

            wb_inbox_btn = p.get_by_test_id('wb-open-inbox')
            open_readonly_click(wb_inbox_btn, 'wb-open-inbox', 'inbox')
            expect(p.get_by_test_id('exchange-dialog-ref')).to_contain_text(args.ref)
            p.get_by_test_id('exchange-scan-btn').click()
            items = p.get_by_test_id('exchange-inbox-item')
            expect(items.first).to_be_visible(timeout=90000)
            target_item = p.locator('[data-testid="exchange-inbox-item"]', has_text='外部 更新 说明.txt')
            if target_item.count() == 0:
                frictions.append('Inbox fixture label not matched; used first item.')
                target_item = items.first
            target_item.locator('input[type="checkbox"]').first.check()
            p.get_by_test_id('exchange-download-btn').click()
            expect(p.get_by_test_id('exchange-staged-info')).to_contain_text('1', timeout=90000)
            checks['inboxRealLocalRcloneDownloadViaGui'] = True

            p.get_by_test_id('exchange-tab-outbox').click()
            p.get_by_test_id('exchange-gen-context-btn').click()
            ctx_input = p.get_by_test_id('exchange-context-preview-input')
            expect(ctx_input).not_to_have_value('', timeout=120000)
            notes_input = p.get_by_test_id('exchange-notes-input')
            draft_text = 'T08 安装版草稿备注：跨入口一致'
            notes_input.fill(draft_text)

            p.get_by_test_id('exchange-prepare-btn').click()
            launch_area = p.get_by_test_id('exchange-launch-text')
            expect(launch_area).not_to_have_value('', timeout=60000)
            pkg_el = p.get_by_test_id('exchange-dialog-package-id')
            expect(pkg_el).to_contain_text('pkg-')
            package_id = pkg_el.inner_text().strip()
            next_step = p.get_by_test_id('exchange-dialog-next-step').inner_text().strip()
            ref_text = p.get_by_test_id('exchange-dialog-ref').inner_text().strip()
            assert args.ref in ref_text, 'branch ref mismatch: %s' % ref_text
            checks['workbenchRefNonDefault'] = True

            # 4. Pure GUI timeout injection via shared arm flag file -> UNKNOWN_REMOTE -> recover button -> READY.
            Path(args.arm_file).write_text('arm-next-copyto-timeout', encoding='utf-8')
            p.get_by_test_id('exchange-send-btn').click()
            send_state = p.get_by_test_id('exchange-send-state')
            expect(send_state).to_contain_text('UNKNOWN_REMOTE', timeout=180000)
            checks['guiSendReachedUnknownRemote'] = True
            snap('j10-05-gui-send-unknown-remote.png')
            recover_btn = p.get_by_test_id('exchange-recover-btn')
            expect(recover_btn).to_be_visible(timeout=10000)
            recover_btn.click()
            expect(send_state).not_to_contain_text('UNKNOWN_REMOTE', timeout=180000)
            expect(send_state).to_contain_text(re.compile('READY|WAITING_REPLY'), timeout=180000)
            final_state_text = send_state.inner_text().strip()
            assert 'UNKNOWN' not in final_state_text, 'after recover state still unknown: %s' % final_state_text
            checks['guiUnknownThenRecoverReady'] = True
            snap('j10-06-gui-recovered-ready.png')
            assert pkg_el.inner_text().strip() == package_id, 'packageId changed during send/recover'
            # Next step legitimately updated from DRAFT to READY/WAITING_REPLY; anchor cross-entry consistency on settled state.
            next_step = p.get_by_test_id('exchange-dialog-next-step').inner_text().strip()
            log_step('recover', 'send timed out to UNKNOWN_REMOTE -> clicked exchange-recover-btn -> %s' % final_state_text)

            # Recover button unmounts on success; close via real GUI close button (deterministic real user action).
            p.get_by_test_id('gemini-exchange-close').click()
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_have_count(0)

            # 5. DAG/implementation: same package, same non-default branch, same next step and draft.
            p.goto(p.url.replace('#/exchange?', '#/implementation?'))
            p.get_by_role('link',name='任务 DAG').click()
            p.get_by_role('link',name='交接材料').click()
            dag_panel = p.get_by_test_id('exchange-workbench-panel')
            expect(dag_panel).to_be_visible()
            dag_prepare_btn = p.get_by_test_id('wb-open-outbox')
            dag_prepare_btn.click()
            expect(pkg_el).to_contain_text(package_id)
            assert p.get_by_test_id('exchange-dialog-next-step').inner_text().strip() == next_step
            assert notes_input.input_value() == draft_text
            expect(p.get_by_test_id('exchange-dialog-ref')).to_contain_text(args.ref)
            checks['dagSamePackageBranchNextDraft'] = True
            snap('j10-07-dag-same-branch-package.png')
            p.keyboard.press('Escape')
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_have_count(0)

            # Browser Back/Forward/reload: consistent next step, non-default branch, draft & package.
            p.go_back()
            expect(p.get_by_role('link',name='交接材料')).to_be_visible()
            p.go_forward()
            expect(dag_panel).to_be_visible()
            p.reload()
            p.locator('.w01-shell').wait_for(state='visible')
            expect(dag_panel).to_be_visible()
            dag_prepare_btn.click()
            expect(pkg_el).to_contain_text(package_id)
            assert notes_input.input_value() == draft_text
            assert p.get_by_test_id('exchange-dialog-next-step').inner_text().strip() == next_step
            expect(p.get_by_test_id('exchange-dialog-ref')).to_contain_text(args.ref)
            checks['reloadNextStepBranchPackageConsistent'] = True
            snap('j10-08-after-reload-consistent.png')
            p.keyboard.press('Escape')

            # 6. Chat entry: read-only instructions only issue GET and share package and non-default ref.
            p.go_back()
            p.get_by_role('button', name='流程会话', exact=True).first.click()
            p.locator('.c08-chat-view').wait_for(state='visible')
            p.get_by_role('link',name='交接材料').click()
            chat_entry = p.get_by_test_id('chat-exchange-entry')
            expect(chat_entry).to_be_visible(timeout=30000)
            chat_before = len(requests_log)

            open_readonly_click(p.get_by_test_id('chat-check-updates'), 'chat-check-updates', 'inbox')
            expect(pkg_el).to_contain_text(package_id)
            expect(p.get_by_test_id('exchange-dialog-ref')).to_contain_text(args.ref)
            p.keyboard.press('Escape')

            open_readonly_click(p.get_by_test_id('chat-check-reply'), 'chat-check-reply', 'reply')
            expect(pkg_el).to_contain_text(package_id)
            expect(p.get_by_test_id('exchange-dialog-ref')).to_contain_text(args.ref)
            p.keyboard.press('Escape')

            instr = p.get_by_test_id('chat-exchange-instruction-input')
            instr.fill('请检查更新')
            instr.press('Enter')
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_be_visible()
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_have_attribute('data-mode', 'inbox')
            expect(p.get_by_test_id('exchange-readonly-notice')).to_be_visible()
            expect(p.get_by_test_id('exchange-dialog-ref')).to_contain_text(args.ref)
            p.keyboard.press('Escape')

            instr.fill('核对回报')
            p.get_by_test_id('chat-exchange-instruction-run').click()
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_have_attribute('data-mode', 'reply')
            expect(p.get_by_test_id('exchange-dialog-ref')).to_contain_text(args.ref)
            snap('j10-09-chat-nonmain-branch.png')
            p.get_by_test_id('gemini-exchange-close').click()

            chat_segment = requests_log[chat_before:]
            assert all(r['method'] == 'GET' for r in chat_segment), 'Chat read-only segment non-GET: %s' % chat_segment
            checks['chatReadonlyZeroNonGetRequests'] = True
            checks['chatRefNonDefault'] = True

            # 7. Native keyboard copy/paste fallback and package zip download.
            p.get_by_test_id('chat-prepare-handoff').click()
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_be_visible()
            p.get_by_test_id('exchange-tab-outbox').click()
            with p.expect_download(timeout=60000) as dl_info:
                p.get_by_test_id('exchange-download-package').click()
            dl = dl_info.value
            zip_path = dl_dir / ('handoff-' + package_id + '.zip')
            dl.save_as(str(zip_path))
            assert zip_path.read_bytes()[:4] == b'PK\x03\x04'
            checks['browserDownloadZipOk'] = True
            p.keyboard.press('Escape')

            # Workbench 等回交 shows READY/WAITING_REPLY package after recovery.
            p.goto('%s/app/#/exchange?projectId=%s&versionId=%s&repoId=r1&ref=%s' % (
                args.origin, args.project_a, args.version_a, urllib.parse.quote(args.ref, safe='')))
            expect(wb).to_be_visible()
            expect(p.get_by_test_id('exchange-wb-waiting')).to_contain_text(package_id, timeout=60000)
            checks['workbenchShowsWaitingReplyPackage'] = True
            p.get_by_test_id('wb-open-outbox').click()
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_be_visible()
            assert p.get_by_test_id('exchange-dialog-next-step').inner_text().strip() == next_step, 'workbench next step after READY differs from DAG/reload next step'
            expect(p.get_by_test_id('exchange-dialog-ref')).to_contain_text(args.ref)
            p.get_by_test_id('gemini-exchange-close').click()
            checks['workbenchNextStepConsistentWithDagAfterReload'] = True

            # 8. 390 mobile viewport Chinese.
            p.set_viewport_size({'width': 390, 'height': 844})
            menu_btn = p.locator('button.w01-menu')
            menu_btn.click()
            expect(menu_btn).to_have_attribute('aria-expanded', 'true')
            # AppShell designed narrow-screen close control inside drawer (w01-brand covers menu button when open).
            p.locator('button.w01-close').click()
            expect(menu_btn).to_have_attribute('aria-expanded', 'false')
            menu_escape_closed = True
            open_readonly_click(p.get_by_test_id('wb-open-inbox'), 'wb-open-inbox (390)', 'inbox')
            panel_box = p.get_by_test_id('gemini-exchange-panel').bounding_box()
            assert panel_box is not None and panel_box['x'] >= -1 and panel_box['x'] + panel_box['width'] <= 391
            p.get_by_test_id('exchange-tab-outbox').click()
            expect(p.get_by_test_id('exchange-dialog-ref')).to_contain_text(args.ref)
            snap('j10-10-mobile-390-zh.png')
            p.get_by_test_id('gemini-exchange-close').click()
            checks['mobile390ZhFitsDialog'] = True
            checks['mobile390MenuOpenAndClose'] = True

            # 9. Switch project B (no mappings) -> no package/draft leak; switch back restores A draft & package.
            p.set_viewport_size({'width': 1280, 'height': 900})
            scope_selects = p.locator('.w01-scope select')
            scope_selects.nth(0).select_option(args.project_b)
            vsel_b = scope_selects.nth(1)
            expect(vsel_b).to_be_enabled(timeout=20000)
            vsel_b.select_option(args.version_b)
            expect(p.get_by_test_id('exchange-workbench-panel')).to_be_visible()
            p.get_by_test_id('wb-open-outbox').click()
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_be_visible()
            assert package_id not in p.get_by_test_id('exchange-dialog-package-id').inner_text()
            assert p.get_by_test_id('exchange-notes-input').input_value() == ''
            p.get_by_test_id('exchange-tab-inbox').click()
            expect(p.get_by_test_id('exchange-mapping-id-input')).to_have_value('')
            p.get_by_test_id('exchange-mapping-id-input').fill('nonexistent-mapping')
            p.get_by_test_id('exchange-scan-btn').click()
            expect(p.get_by_test_id('exchange-dialog-error')).to_be_visible(timeout=30000)
            snap('j10-11-project-b-unconfigured-isolated.png')
            p.get_by_test_id('gemini-exchange-close').click()

            scope_selects.nth(0).select_option(args.project_a)
            vsel_a = scope_selects.nth(1)
            expect(vsel_a).to_be_enabled(timeout=20000)
            vsel_a.select_option(args.version_a)
            p.get_by_test_id('wb-open-outbox').click()
            expect(p.get_by_test_id('exchange-notes-input')).to_have_value('')
            expect(p.get_by_test_id('exchange-dialog-package-id')).not_to_contain_text(package_id)
            p.get_by_test_id('gemini-exchange-close').click()
            p.goto('%s/app/#/exchange?projectId=%s&versionId=%s&repoId=r1&ref=%s' % (
                args.origin, args.project_a, args.version_a, urllib.parse.quote(args.ref, safe='')))
            p.get_by_test_id('wb-open-outbox').click()
            expect(p.get_by_test_id('gemini-exchange-dialog')).to_be_visible()
            expect(p.get_by_test_id('exchange-dialog-package-id')).to_contain_text(package_id)
            assert p.get_by_test_id('exchange-notes-input').input_value() == draft_text
            p.get_by_test_id('gemini-exchange-close').click()
            checks['projectSwitchDraftIsolatedAndRestored'] = True

            # 10. Switch language to English via Me preferences form and verify key actions + non-default branch at 1280/390.
            p.locator('.w01-account a[href*="#/me"]').first.click()
            lang_select = p.locator('select[name="language"]')
            expect(lang_select).to_be_visible(timeout=30000)
            lang_select.select_option('en')
            form = p.locator('form', has=lang_select)
            form.locator('button[type="submit"], button:not([type])').first.click()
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
            expect(p.get_by_test_id('exchange-dialog-ref')).to_contain_text(args.ref)
            snap('j10-12-desktop-1280-en.png')
            p.set_viewport_size({'width': 390, 'height': 844})
            snap('j10-13-mobile-390-en.png')
            # Editing notes invalidates an approved package. Check clipboard last.
            launch_area.click()
            p.keyboard.press('Control+A')
            p.keyboard.press('Control+C')
            notes_input.click()
            p.keyboard.press('End')
            p.keyboard.press('Control+V')
            assert len(notes_input.input_value()) > len(draft_text), 'native Ctrl+V paste did not append launch text'
            checks['nativeKeyboardCopyPaste'] = True
            notes_input.fill(draft_text)

            expect(p.get_by_test_id('exchange-send-btn')).to_be_disabled()
            p.get_by_test_id('gemini-exchange-close').click()
            checks['englishLocaleRenderedAndNonDefaultBranchKept'] = True

            assert page_errors == [], 'browser page errors: %s' % page_errors
            checks['zeroPageErrors'] = True
            # Downloads zip contains sanitized test package only.
            expected_shots = [
                'j10-01-settings-probe-error.png', 'j10-02-settings-outbox-bound.png',
                'j10-03-settings-both-mapped.png', 'j10-04-workbench-1280-zh-nonmain.png',
                'j10-05-gui-send-unknown-remote.png', 'j10-06-gui-recovered-ready.png',
                'j10-07-dag-same-branch-package.png', 'j10-08-after-reload-consistent.png',
                'j10-09-chat-nonmain-branch.png', 'j10-10-mobile-390-zh.png',
                'j10-11-project-b-unconfigured-isolated.png', 'j10-12-desktop-1280-en.png',
                'j10-13-mobile-390-en.png',
            ]

            api_counter = Counter('%s %s' % (r['method'], r['path']) for r in requests_log)
            summary = {
                'ok': True,
                'packageId': package_id,
                'ref': ref_text,
                'expectedRef': args.ref,
                'nextStep': next_step,
                'finalSendStateAfterRecover': final_state_text,
                'viewports': ['1280', '390'],
                'locales': ['zh-CN', 'en'],
                'checks': checks,
                'settingsBadProbeAlertText': settings_bad_alert_text,
                'frictions': frictions,
                'observations': {'mobile390DesignedCloseButtonUsed': True},
                'screenshots': sorted(screenshots),
                'expectedScreenshots': expected_shots,
                'apiRequestMethodTotals': dict(Counter(r['method'] for r in requests_log)),
                'apiRequestTotalsByEndpoint': dict(sorted(api_counter.items())),
                'steps': steps,
            }
            Path(args.out_json).write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
            print('T08_J10_BROWSER_PASS packageId=%s checks=%d screenshots=%d' % (package_id, len(checks), len(screenshots)), flush=True)
        finally:
            b.close()


if __name__ == '__main__':
    main()
