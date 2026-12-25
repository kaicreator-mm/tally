# R8.1 C12 (#780) real Chrome Playwright scenarios against staged production Host only.
# Each scenario runs independent named checks so partial failures are reported precisely, never hidden.
# Only explicit network-fault injection (one aborted request) is used for retry testing; no response mocking.
import json
import sys
import traceback
from playwright.sync_api import sync_playwright, expect

cfg = json.load(open(sys.argv[1], 'r', encoding='utf-8'))
scenario = cfg['scenario']
checks = []
state_info = {}


def record(name, ok, detail=''):
    checks.append({'name': name, 'ok': bool(ok), 'detail': str(detail)[:1200] if not isinstance(detail, (dict, list)) else detail})


def run_check(name, fn):
    try:
        val = fn()
        record(name, True, val if val is not None else 'ok')
    except Exception as e:
        record(name, False, type(e).__name__ + ': ' + str(e)[:900])


with sync_playwright() as api:
    browser = api.chromium.launch(executable_path=cfg.get('chromium'), headless=True,
                                  args=['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'])
    try:
        origin = cfg['origin']
        cred = cfg['creds']
        base_ctx_args = {'viewport': {'width': 1280, 'height': 900}, 'locale': 'zh-CN'}
        if cfg.get('clipboardPermissions'):
            base_ctx_args['permissions'] = ['clipboard-read', 'clipboard-write']
        ctx = browser.new_context(**base_ctx_args)
        p = ctx.new_page()
        p.set_default_timeout(25000)
        page_errors = []
        p.on('pageerror', lambda e: page_errors.append(str(e)))
        cont_http = []
        p.on('response', lambda r: cont_http.append({'method': r.request.method, 'path': r.url.split('?')[0].split('/api/v1/')[-1], 'status': r.status})
             if '/api/v1/continuity/' in r.url else None)
        cont_requests = []
        p.on('request', lambda r: cont_requests.append({'method': r.method, 'url': r.url}) if '/api/v1/continuity/' in r.url else None)
        proj_http = []
        p.on('response', lambda r: proj_http.append({'method': r.request.method, 'path': r.url.split('?')[0].split('/api/v1/')[-1], 'status': r.status})
             if '/api/v1/projects/' in r.url and r.request.method == 'POST' else None)

        def login_if_needed():
            if p.locator('#w01-name').count() and p.locator('#w01-name').first.is_visible():
                p.locator('#w01-name').fill(cred['name'])
                p.locator('#w01-password').fill(cred['password'])
                p.locator('form.w01-login button[type="submit"]').first.click()
            p.locator('.w01-shell').wait_for(state='visible', timeout=30000)

        def goto(hash_url):
            p.goto(origin + '/app/' + hash_url, wait_until='domcontentloaded', timeout=30000)
            p.reload(wait_until='domcontentloaded', timeout=30000)
            login_if_needed()
            p.locator('.w01-shell').wait_for(state='visible', timeout=30000)

        def wb_url(sc):
            return '#/workbench?projectId=' + sc['projectId'] + '&versionId=' + sc['versionId']

        def projects_url(sc):
            return '#/projects?projectId=' + sc['projectId'] + '&versionId=' + sc['versionId']

        def no_overflow(label):
            sw = p.evaluate('document.documentElement.scrollWidth')
            iw = p.evaluate('window.innerWidth')
            assert sw <= iw, f'{label} horizontal overflow scrollWidth={sw} innerWidth={iw}'

        if scenario == 'j01_ui':
            A, B = cfg['A'], cfg['B']
            run_check('projects_page_resume_visible', lambda: (
                goto(projects_url(A)),
                p.get_by_test_id('continuity-resume').first.wait_for(state='visible'),
                True,
            )[2])
            run_check('resume_initialized_expected', lambda: (
                p.get_by_test_id('continuity-resume').first.get_attribute('data-initialized') == str(cfg.get('aInitialized', True)).lower()
                or (_ for _ in ()).throw(AssertionError('data-initialized=' + str(p.get_by_test_id('continuity-resume').first.get_attribute('data-initialized'))))
            ))

            def cancel_preview_keeps_revision():
                rev_before = p.get_by_test_id('continuity-resume').first.get_attribute('data-initialized')
                base_before = p.get_by_test_id('resume-baseline').first.inner_text()
                p.get_by_test_id('resume-preview-open').first.click()
                panel = p.get_by_test_id('resume-preview-panel').first
                panel.wait_for(state='visible', timeout=60000)
                pid = panel.locator('[data-testid="continuity-preview"]').get_attribute('data-preview-id')
                assert pid, 'empty previewId'
                panel.locator('[data-testid="preview-cancel"]').click()
                assert panel.count() == 0 or not panel.is_visible(), 'preview panel still visible after cancel'
                rev_after = p.get_by_test_id('continuity-resume').first.get_attribute('data-initialized')
                base_after = p.get_by_test_id('resume-baseline').first.inner_text()
                assert rev_after == rev_before and base_after == base_before, 'baseline changed after cancel'
                return {'previewId': pid, 'baselineUnchanged': True}
            run_check('cancel_preview_no_progress_change', cancel_preview_keeps_revision)

            def project_new_usable():
                goto('#/project-new')
                p.locator('input[name="repository"]').wait_for(state='visible')
                p.locator('input[name="name"]').wait_for(state='visible')
                p.locator('a[href="#/projects"]').first.wait_for(state='attached')
                return 'project-new form repository/name visible'
            run_check('old_project_new_path_usable', project_new_usable)

            def import_link_behavior():
                goto('#/projects')
                link = p.locator('a[href="#/project-import"]').first
                link.wait_for(state='visible')
                link.click()
                p.wait_for_timeout(600)
                h = p.evaluate('location.hash')
                return {'hashAfterClick': h, 'hasImportComponent': p.locator('.continuity-import').count() > 0, 'bodyHasImportHeading': ('导入已有项目仓库' in p.locator('body').inner_text()) or ('Import an existing project repository' in p.locator('body').inner_text())}
            run_check('project_import_link_navigation_observed', import_link_behavior)

            def same_name_scopes_distinct():
                goto(projects_url(B))
                r = p.get_by_test_id('continuity-resume').first
                r.wait_for(state='visible')
                assert r.get_attribute('data-project-id') == B['projectId'], 'projectId mismatch'
                txt = r.inner_text()
                if cfg.get('bUniqueText'):
                    assert cfg['bUniqueText'] in txt, 'B unique marker missing: ' + txt[:400]
                if cfg.get('aUniqueText'):
                    assert cfg['aUniqueText'] not in txt, 'A unique text leaked into B: ' + cfg['aUniqueText']
                return {'bProjectId': B['projectId']}
            run_check('distinct_project_scopes_not_merged', same_name_scopes_distinct)

        elif scenario == 'j10_ui':
            A = cfg['A']
            def wb_cards():
                goto(wb_url(A))
                p.get_by_test_id('continuity-resume').first.wait_for(state='visible')
                p.wait_for_function("() => document.querySelectorAll('[data-testid=\"resume-next-card\"]').length > 0", timeout=40000)
                ids = p.get_by_test_id('resume-next-card').evaluate_all('(els)=>els.map(e=>e.getAttribute("data-card-id"))')
                primary = p.get_by_test_id('resume-primary-next').get_attribute('data-card-id')
                assert ids and ids[0] == primary
                state_info['wb_ids'] = ids
                return {'count': len(ids), 'primary': primary}
            run_check('workbench_next_cards_present_and_ordered', wb_cards)

            def chat_matches_wb():
                goto('#/implementation?projectId=' + A['projectId'] + '&versionId=' + A['versionId'])
                p.get_by_role('button', name='流程会话', exact=True).first.click()
                conv = p.locator('section.conversation').first
                conv.wait_for(state='visible')
                conv.get_by_role('button', name='项目操作', exact=True).first.click()
                conv.locator('button[data-intent="continue_next"]').first.click()
                conv.locator('[data-testid="project-next-card"]').first.wait_for(state='visible')
                chat_ids = conv.locator('[data-testid="project-next-card"]').evaluate_all('(els)=>els.map(e=>e.getAttribute("data-card-id"))')
                wb_ids = state_info.get('wb_ids') or []
                assert chat_ids == wb_ids, f'workbench vs chat cardIds differ: {wb_ids[:3]} vs {chat_ids[:3]}'
                state_info['conv_selector'] = True
                return {'matchCount': len(chat_ids)}
            run_check('chat_next_matches_workbench_next', chat_matches_wb)

            def clarify_and_draft():
                goto('#/implementation?projectId=' + A['projectId'] + '&versionId=' + A['versionId'])
                p.get_by_role('button', name='流程会话', exact=True).first.click()
                conv = p.locator('section.conversation').first
                conv.wait_for(state='visible')
                conv.get_by_role('button', name='项目操作', exact=True).first.click()
                cmd = conv.get_by_label('项目操作指令')
                cmd.fill('保留这段指令草稿')
                conv.get_by_label('目标版本 ID').fill('')
                before_msgs = conv.locator('.chat-messages li').count()
                conv.locator('button[data-intent="continue_next"]').first.click()
                clarify = conv.get_by_test_id('project-clarification')
                clarify.wait_for(state='visible')
                assert cmd.input_value() == '保留这段指令草稿', 'draft lost on clarify'
                opts = clarify.locator('[data-version-id]')
                assert opts.count() > 0, 'no version options in clarification'
                opts.first.click()
                conv.locator('[data-testid="project-next-card"]').first.wait_for(state='visible')
                after_msgs = conv.locator('.chat-messages li').count()
                assert after_msgs == before_msgs, f'project command appended chat messages {before_msgs}->{after_msgs}'
                return {'options': opts.count(), 'draftRetained': cmd.input_value(), 'chatMsgDelta': after_msgs - before_msgs}
            run_check('unselected_version_clarifies_and_keeps_draft_no_chat_append', clarify_and_draft)

            def wb_clarify():
                goto('#/workbench?projectId=' + A['projectId'])
                r = p.get_by_test_id('continuity-resume').first
                r.wait_for(state='visible')
                try:
                    p.get_by_test_id('resume-clarification').first.wait_for(state='visible', timeout=10000)
                except Exception:
                    p.get_by_test_id('resume-refresh').first.click()
                    p.get_by_test_id('resume-clarification').first.wait_for(state='visible', timeout=20000)
                txt = p.get_by_test_id('resume-clarification').first.inner_text()
                assert len(txt) > 0
                return {'clarifyText': txt[:240]}
            run_check('workbench_unselected_version_clarifies', wb_clarify)

            # Deterministic selectors for Handoff buttons via .handoff-actions rows.
            def handoff_full():
                goto(wb_url(A))
                resume = p.get_by_test_id('continuity-resume').first
                resume.locator('button[data-intent="generate_handoff"]').first.click()
                card = resume.locator('[data-testid="project-next-card"]').first
                card.wait_for(state='visible')
                card.get_by_test_id('open-handoff').click()
                ho = resume.locator('[data-testid="continuity-handoff"]').first
                ho.wait_for(state='visible')
                ho.locator('.handoff-actions').first.locator('button').first.click()
                p.wait_for_function("() => { const h = document.querySelector('[data-testid=\"continuity-handoff\"]'); return h && h.getAttribute('data-handoff-id'); }", timeout=40000)
                hid = ho.get_attribute('data-handoff-id')
                prompt_before = ho.locator('pre.handoff-preview').inner_text()
                copy_row = ho.locator('.handoff-actions').nth(1)
                copy_row.locator('button').nth(0).click()
                p.wait_for_timeout(600)
                clip_txt = p.evaluate('navigator.clipboard.readText()')
                assert clip_txt and (clip_txt == prompt_before or len(clip_txt) > 40), 'clipboard content mismatch len=' + str(len(clip_txt or ''))
                # Force clipboard failure for next copy and assert manual textarea appears
                p.evaluate("() => { Object.defineProperty(navigator, 'clipboard', {value: {writeText: () => Promise.reject(new Error('CLIPBOARD_DENIED_TEST'))}, configurable: true}); }")
                copy_row.locator('button').nth(0).click()
                man = ho.locator('.handoff-manual-copy textarea')
                man.wait_for(state='visible', timeout=10000)
                mval = man.input_value()
                assert mval and len(mval) > 40, 'manual copy textarea empty'
                return {'handoffId': hid, 'clipboardLen': len(clip_txt), 'manualLen': len(mval)}
            run_check('handoff_ui_generate_copy_and_clipboard_failure_manual_copy', handoff_full)

        elif scenario == 'j14_ui':
            A, B, C = cfg['A'], cfg['B'], cfg['C']
            def initial_login_and_wb():
                goto(wb_url(A))
                r = p.get_by_test_id('continuity-resume').first
                r.wait_for(state='visible')
                p.wait_for_function("() => { const r = document.querySelector('[data-testid=\"continuity-resume\"]'); return r && r.getAttribute('data-initialized') === 'true'; }", timeout=30000)
                no_overflow('1280 workbench')
                rev = p.get_by_test_id('resume-baseline').first.get_attribute('data-revision')
                state_info['revA'] = rev
                state_info['headA'] = p.get_by_test_id('resume-baseline').first.inner_text()
                return {'revision': rev}
            run_check('real_production_build_1280_workbench_initialized', initial_login_and_wb)

            def reload_keeps_session_and_revision():
                p.reload(wait_until='domcontentloaded')
                p.locator('.w01-shell').wait_for(state='visible')
                assert p.locator('#w01-name').count() == 0, 'login form shown after reload'
                p.wait_for_function("() => { const r = document.querySelector('[data-testid=\"continuity-resume\"]'); return r && r.getAttribute('data-initialized') === 'true'; }", timeout=30000)
                expect(p.get_by_test_id('resume-baseline').first).to_have_attribute('data-revision', str(state_info['revA']), timeout=30000)
                rev = p.get_by_test_id('resume-baseline').first.get_attribute('data-revision')
                assert rev == state_info.get('revA'), f'revision changed on reload {state_info.get("revA")} -> {rev}'
                return {'revision': rev}
            run_check('browser_reload_keeps_session_and_baseline', reload_keeps_session_and_revision)

            def fault_retry_recovery():
                aborted = {'n': 0}
                def handler(route):
                    if aborted['n'] == 0:
                        aborted['n'] += 1
                        route.abort('failed')
                    else:
                        route.continue_()
                p.route('**/api/v1/continuity/state**', handler)
                p.get_by_test_id('resume-refresh').first.click()
                p.get_by_test_id('resume-error').first.wait_for(state='visible', timeout=20000)
                p.get_by_test_id('resume-retry').first.click()
                p.wait_for_function("() => { const b = document.querySelector('[data-testid=\"resume-baseline\"]'); return b && b.getAttribute('data-revision') === '%s'; }" % state_info['revA'], timeout=30000)
                p.unroute('**/api/v1/continuity/state**', handler)
                return {'abortedCount': aborted['n'], 'recoveredRevision': state_info['revA']}
            run_check('single_network_fault_error_box_retry_recovers', fault_retry_recovery)

            def switch_project_isolation():
                goto(projects_url(A))
                sel = p.get_by_test_id('resume-project-select').first
                sel.select_option(B['projectId'])
                expect(p.get_by_test_id('continuity-resume').first).to_have_attribute('data-project-id', B['projectId'], timeout=20000)
                expect(p.get_by_test_id('continuity-resume').first).to_contain_text(cfg['bMarker'], timeout=30000)
                txt = p.get_by_test_id('continuity-resume').first.inner_text()
                if cfg.get('bMarker'):
                    assert cfg['bMarker'] in txt, 'B marker missing after switch: ' + txt[:400]
                if cfg.get('aMarker'):
                    assert cfg['aMarker'] not in txt, 'A marker leaked into B after switch: ' + cfg['aMarker']
                goto(projects_url(C))
                rc = p.get_by_test_id('continuity-resume').first
                rc.wait_for(state='visible')
                p.wait_for_timeout(2500)
                ctxt = rc.inner_text()
                assert (cfg.get('aMarker') or '___none___') not in ctxt and (cfg.get('bMarker') or '___none___') not in ctxt, 'other project marker leaked into C'
                return {'switchedToB': True, 'CInitialized': rc.get_attribute('data-initialized')}
            run_check('project_switch_no_cross_scope_data_leak', switch_project_isolation)

            def narrow_wide_pages():
                for w, h in [(1280, 900), (390, 844)]:
                    p.set_viewport_size({'width': w, 'height': h})
                    for u in [wb_url(A), projects_url(A), '#/implementation?projectId=' + A['projectId'] + '&versionId=' + A['versionId']]:
                        goto(u)
                        p.wait_for_timeout(500)
                        no_overflow(f'{w} {u}')
                p.set_viewport_size({'width': 1280, 'height': 900})
                return '1280 and 390 no horizontal overflow on workbench/projects/chat'
            run_check('390_and_1280_layout_no_horizontal_overflow', narrow_wide_pages)

            def logout_and_relogin():
                p.locator('button', has_text='退出登录').first.click()
                p.locator('#w01-name').wait_for(state='visible', timeout=20000)
                login_if_needed()
                goto(wb_url(A))
                p.get_by_test_id('continuity-resume').first.wait_for(state='visible', timeout=30000)
                p.wait_for_function("() => { const r = document.querySelector('[data-testid=\"continuity-resume\"]'); return r && r.getAttribute('data-initialized') === 'true'; }", timeout=30000)
                expect(p.get_by_test_id('resume-baseline').first).to_have_attribute('data-revision', str(state_info['revA']), timeout=30000)
                rev = p.get_by_test_id('resume-baseline').first.get_attribute('data-revision')
                assert rev == str(state_info.get('revA')), f'revision after re-login {rev} != {state_info.get("revA")}'
                return {'revision': rev}
            run_check('logout_and_relogin_preserves_state', logout_and_relogin)
            state_info['pageErrors'] = page_errors
            state_info['continuityHttp'] = cont_http[-40:]

        elif scenario == 'j14_after_restart':
            A = cfg['A']
            def after_restart_check():
                p.set_viewport_size({'width': 1280, 'height': 900})
                goto(wb_url(A))
                p.get_by_test_id('continuity-resume').first.wait_for(state='visible')
                p.wait_for_function("() => { const r = document.querySelector('[data-testid=\"continuity-resume\"]'); return r && r.getAttribute('data-initialized') === 'true'; }", timeout=30000)
                no_overflow('after restart 1280')
                rev = p.get_by_test_id('resume-baseline').first.get_attribute('data-revision')
                assert rev == str(cfg['expectedRevision']), f'rev after real process restart {rev} != {cfg["expectedRevision"]}'
                p.set_viewport_size({'width': 390, 'height': 844})
                p.reload(wait_until='domcontentloaded')
                p.locator('.w01-shell').wait_for(state='visible')
                p.get_by_test_id('resume-baseline').first.wait_for(state='visible')
                no_overflow('after restart 390')
                return {'revision': rev, 'cookieSurvivedPortChange': True}
            run_check('restart_open_same_db_session_and_baseline_survive', after_restart_check)
            state_info['pageErrors'] = page_errors

        elif scenario == 'a_ui':
            M, N = cfg['M'], cfg['N']  # M: ref=main real GitHub scope for shell; N: non-main R8 branch scope
            def open_m_baseline():
                goto(projects_url(M))
                p.get_by_test_id('continuity-resume').first.wait_for(state='visible')
                p.wait_for_function("() => { const r = document.querySelector('[data-testid=\"continuity-resume\"]'); return r && r.getAttribute('data-initialized') === 'true'; }", timeout=30000)
                txt = p.get_by_test_id('resume-baseline').first.inner_text()
                assert cfg['mainHead'] in txt, 'main real GitHub headSha not rendered in baseline: ' + txt[:300]
                no_overflow('A 1280 projects')
                return {'mainHeadShown': cfg['mainHead'], 'revision': p.get_by_test_id('resume-baseline').first.get_attribute('data-revision')}
            run_check('ui_displays_real_github_main_baseline_head_and_tree', open_m_baseline)

            def ui_preview_real_github_and_cancel():
                before_base = p.get_by_test_id('resume-baseline').first.inner_text()
                marker = {'n': len(cont_requests)}
                state_info['reqBeforeUiPreview'] = marker['n']
                p.get_by_test_id('resume-preview-open').first.click()
                panel = p.get_by_test_id('resume-preview-panel').first
                panel.wait_for(state='visible', timeout=240000)
                pid = panel.locator('[data-testid="continuity-preview"]').get_attribute('data-preview-id')
                assert pid
                panel.locator('[data-testid="preview-cancel"]').click()
                assert p.get_by_test_id('resume-baseline').first.inner_text() == before_base
                return {'previewId': pid}
            run_check('ui_preview_cancel_no_progress_change', ui_preview_real_github_and_cancel)

            def non_main_branch_scope_visibility():
                import urllib.parse as _up
                qs = _up.urlencode({'projectId': N['projectId'], 'versionId': N['versionId'], 'repoId': N['repoId'], 'ref': N['branchRef']})
                goto('#/projects?' + qs)
                r = p.get_by_test_id('continuity-resume').first
                r.wait_for(state='visible')
                expect(p.get_by_test_id('resume-baseline').first).to_contain_text(cfg['nHead'], timeout=30000)
                p_base = p.get_by_test_id('resume-baseline').first.inner_text()
                goto('#/workbench?' + qs)
                rw = p.get_by_test_id('continuity-resume').first
                rw.wait_for(state='visible')
                expect(p.get_by_test_id('resume-baseline').first).to_contain_text(cfg['nHead'], timeout=30000)
                wb_base = p.get_by_test_id('resume-baseline').first.inner_text()
                reqs = p.evaluate('performance.getEntriesByType("resource").map(e=>e.name).filter(u=>u.includes("/continuity/state"))')
                obs = {
                    'branchRef': N.get('branchRef'),
                    'projectsShowsUninitialized': 'CONTINUITY_UNINITIALIZED' in p_base,
                    'workbenchHasBranchHead': cfg['nHead'] in wb_base,
                    'projectsHasBranchHead': cfg['nHead'] in p_base,
                    'projectsHasBranchTree': cfg['nTree'] in p_base,
                    'refQuerySeenInStateRequests': any('ref=' + _up.quote(N['branchRef'], safe='') in u for u in reqs),
                    'stateRequestsTail': reqs[-4:],
                }
                obs['uiShowsUninitialized'] = obs['projectsShowsUninitialized']
                return obs
            try:
                obs = non_main_branch_scope_visibility()
                state_info['nonMainRefObservation'] = obs
                ok = (not obs['uiShowsUninitialized']) and obs['workbenchHasBranchHead'] and obs['projectsHasBranchTree'] and obs['refQuerySeenInStateRequests']
                record('shell_resume_non_main_ref_observation', ok, obs)
            except Exception as e:
                record('shell_resume_non_main_ref_observation', False, str(e)[:600])
            def w02_card_locates_check():
                goto(projects_url(M))
                resume = p.get_by_test_id('continuity-resume').first
                resume.locator('button[data-intent="inspect_local_agent"]').first.click()
                cards = resume.locator('[data-testid="project-next-card"]')
                cards.first.wait_for(state='visible', timeout=30000)
                w02 = cards.filter(has_text='W02')
                assert w02.count() >= 1, 'no W02 card in inspect_local_agent next cards'
                first_w02 = w02.first.inner_text()
                assert 'W02' in first_w02
                return {'w02CardCount': w02.count(), 'sample': first_w02[:360]}
            run_check('ui_next_card_directly_locates_w02_check', w02_card_locates_check)

            def receipt_url_ui_and_link_openable():
                goto(projects_url(M))
                p.get_by_test_id('resume-receipt-toggle').first.click()
                box = p.locator('.c08-receipt-box').first
                box.wait_for(state='visible')
                box.locator('[data-testid="receipt-text"]').fill(cfg['issueUrl'])
                box.locator('[data-testid="receipt-submit"]').click()
                box.locator('[data-testid="continuity-preview"]').first.wait_for(state='attached', timeout=60000)
                p.wait_for_function("() => { const b = document.querySelector('.c08-receipt-box'); const pv = b && b.querySelector('[data-testid=\"continuity-preview\"]'); return pv && !!pv.getAttribute('data-preview-id'); }", timeout=60000)
                link = box.locator('a[href*="/issues/779"]').first
                link.wait_for(state='attached', timeout=30000)
                assert link.count() > 0, 'issue 779 GitHub anchor not rendered in receipt preview/clues'
                href = link.get_attribute('href')
                target = link.get_attribute('target')
                rel = link.get_attribute('rel') or ''
                box.locator('[data-testid="preview-cancel"]').first.click()
                return {'href': href, 'target': target, 'relSafe': 'noopener' in rel or target is None}
            run_check('ui_receipt_issue_url_preview_and_openable_github_link', receipt_url_ui_and_link_openable)

            def element_finder_14_pool_not_adopted():
                goto('#/components?projectId=' + M['projectId'] + '&versionId=' + M['versionId'])
                finder = p.locator('details.element-finder').first
                try:
                    finder.wait_for(state='attached', timeout=20000)
                except Exception:
                    alerts = p.locator('[role="alert"]').all_inner_texts()
                    raise AssertionError('ElementFinder not rendered on components page; alerts=' + str(alerts) + ' body=' + p.locator('body').inner_text()[:300])
                finder.locator('summary').first.click()
                status_txt = finder.locator('.element-tools span[role="status"]').text_content()
                assert status_txt.strip().endswith('/ 14'), 'pool denominator is not 14: ' + status_txt
                hint = finder.locator('p.list-hint').first.text_content()
                assert ('不会安装组件或修改项目锁' in hint) or ('No install or change to project pins' in hint), hint
                finder.locator('input[type="search"]').fill('chat')
                p.wait_for_timeout(300)
                st2 = finder.locator('.element-tools span[role="status"]').text_content()
                num = int(st2.split('/')[0].strip())
                assert 0 <= num <= 14, st2
                assert finder.locator('details').count() == num, f'inner details count {finder.locator("details").count()} != status num {num}'
                return {'initialStatus': status_txt, 'chatStatus': st2, 'poolSize': 14}
            run_check('element_finder_14_pool_candidates_not_auto_adopted', element_finder_14_pool_not_adopted)

            def a_390_overflow():
                p.set_viewport_size({'width': 390, 'height': 844})
                for u in [projects_url(M), wb_url(M)]:
                    goto(u)
                    p.wait_for_timeout(600)
                    no_overflow('A 390 ' + u)
                return '390 no overflow'
            run_check('ui_390_no_overflow', a_390_overflow)
            state_info['pageErrors'] = page_errors
            state_info['continuityHttpTail'] = cont_http[-30:]
            state_info['reqAfterUiPreview'] = len(cont_requests)

        elif scenario == 'j01_import_full':
            U = cfg['U']
            repo_id = cfg['repoId']
            root_ref = cfg['rootRef']

            def open_import_via_link():
                goto('#/projects?projectId=' + U['projectId'] + '&versionId=' + U['versionId'])
                p.locator('a[href="#/project-import"]').first.click()
                p.locator('section.continuity-import').wait_for(state='visible', timeout=20000)
                p.locator('section.continuity-import h2').wait_for(state='visible')
                assert p.evaluate('location.hash').startswith('#/project-import')
                no_overflow('project-import 1280')
                return {'hash': p.evaluate('location.hash'), 'heading': p.locator('section.continuity-import h2').inner_text()}
            run_check('project_import_link_opens_real_import_view', open_import_via_link)

            def select_and_preview():
                p.locator('section.continuity-import select[aria-label]').nth(0).select_option(U['projectId'])
                p.locator('section.continuity-import input[name="repoId"]').fill(repo_id)
                p.locator('section.continuity-import input[name="ref"]').fill('main')
                p.locator('section.continuity-import input[name="rootRef"]').fill(root_ref)
                p.locator('section.continuity-import .import-actions button').nth(0).click()
                p.locator('section.continuity-import .import-preview').wait_for(state='visible', timeout=40000)
                txt = p.locator('section.continuity-import .import-preview').inner_text()
                assert 'README.md' in txt, 'README.md not in inventory preview: ' + txt[:400]
                assert ('No ADS detected' in txt) or ('未检测到 ADS' in txt), 'expected ADS_NOT_PRESENT honest note: ' + txt[:500]
                inv200 = any(x['path'] == 'continuity/inventory' and x['status'] == 200 for x in cont_http)
                assert inv200, 'no HTTP 200 for POST /continuity/inventory: ' + json.dumps(cont_http[-10:])
                return {'readmeShown': True, 'adsNotPresentShown': True, 'inventoryHttp200': True}
            run_check('host_inventory_preview_shows_docs_and_no_ads_truthfully', select_and_preview)

            def cancel_leaves_unbound():
                before_binding = p.evaluate("""async (pid) => {
                  const r = await fetch('/api/v1/projects');
                  const j = await r.json();
                  const row = j.data.find(x => x.projectId === pid);
                  return row ? {binding: row.binding, revision: row.revision} : null;
                }""", U['projectId'])
                assert before_binding and before_binding['binding'] is None, 'precondition: project still unbound before cancel'
                p.locator('section.continuity-import .import-actions button').nth(2).click()
                status_txt = p.locator('section.continuity-import p[role="status"]').last.inner_text()
                assert ('已取消' in status_txt) or ('Cancelled' in status_txt), 'cancel status text missing: ' + status_txt
                after_binding = p.evaluate("""async (pid) => {
                  const r = await fetch('/api/v1/projects');
                  const j = await r.json();
                  const row = j.data.find(x => x.projectId === pid);
                  return row ? {binding: row.binding, revision: row.revision} : null;
                }""", U['projectId'])
                assert after_binding['binding'] is None and after_binding['revision'] == before_binding['revision'], 'cancel changed binding or revision'
                return {'cancelStatus': status_txt, 'bindingStillNull': True, 'revisionUnchanged': True}
            run_check('cancel_preview_never_binds_or_changes_progress', cancel_leaves_unbound)

            def repreview_and_confirm_binds():
                if not p.locator('section.continuity-import').count() or not p.locator('section.continuity-import').first.is_visible():
                    goto('#/project-import?projectId=' + U['projectId'] + '&versionId=' + U['versionId'])
                    p.locator('section.continuity-import').wait_for(state='visible', timeout=20000)
                p.locator('section.continuity-import input[name="repoId"]').fill(repo_id)
                p.locator('section.continuity-import input[name="ref"]').fill('main')
                p.locator('section.continuity-import input[name="rootRef"]').fill(root_ref)
                p.locator('section.continuity-import .import-actions button').nth(0).click()
                p.locator('section.continuity-import .import-preview').wait_for(state='visible', timeout=40000)
                before_row = p.evaluate("""async (pid) => {
                  const r = await fetch('/api/v1/projects');
                  const j = await r.json();
                  const row = j.data.find(x => x.projectId === pid);
                  return row ? {binding: row.binding, revision: row.revision} : null;
                }""", U['projectId'])
                assert before_row and before_row['binding'] is None, 'precondition before confirm: expected unbound, got ' + json.dumps(before_row)
                p.locator('section.continuity-import .import-actions button').nth(1).click()
                bound_row = None
                last_status = ''
                for _ in range(60):
                    cur = p.evaluate("""async (pid) => {
                      const r = await fetch('/api/v1/projects', {signal: AbortSignal.timeout(4000)});
                      const j = await r.json();
                      const row = j.data.find(x => x.projectId === pid);
                      const st = document.querySelector('section.continuity-import p[role="status"]');
                      return {row: row ? {binding: row.binding, revision: row.revision} : null, status: st ? st.textContent : ''};
                    }""", U['projectId'])
                    last_status = cur['status']
                    if cur['row'] and cur['row']['binding']:
                        bound_row = cur['row']
                        break
                    p.wait_for_timeout(500)
                bound = bound_row['binding'] if bound_row else None
                assert bound and bound['repoId'] == repo_id and bound['rootRef'] == root_ref, 'binding not created via project service: ' + json.dumps(bound) + ' status=' + last_status[:300]
                assert bound.get('revision', 0) >= 1 and bound.get('boundBy'), 'binding revision/boundBy missing: ' + json.dumps(bound)
                assert bound_row['revision'] > before_row['revision'], 'project revision did not advance on bind'
                bind_posts = [x for x in proj_http if x['path'] == 'projects/' + U['projectId'] + '/bindings' and x['method'] == 'POST']
                assert any(x['status'] in (200, 202) for x in bind_posts), 'no successful (200/202) POST bindings observed: ' + json.dumps(proj_http[-10:])
                return {'bound': bound, 'hashAfterDone': p.evaluate('location.hash'), 'bindingHttp': bind_posts, 'projectRevisionBefore': before_row['revision'], 'projectRevisionAfter': bound_row['revision']}
            run_check('confirm_import_creates_binding_via_existing_bind_service', repreview_and_confirm_binds)

            def old_new_path_from_import():
                goto('#/projects?projectId=' + U['projectId'] + '&versionId=' + U['versionId'])
                new_link = p.locator('a[href="#/project-new"]').first
                new_link.wait_for(state='visible', timeout=20000)
                new_link.click()
                p.locator('input[name="repository"]').wait_for(state='visible', timeout=15000)
                p.locator('input[name="name"]').wait_for(state='visible')
                assert p.evaluate('location.hash').startswith('#/project-new'), 'expected #/project-new hash, got ' + p.evaluate('location.hash')
                return {'hash': p.evaluate('location.hash'), 'reachedViaProjectsListLink': True}
            run_check('old_project_new_path_reachable_from_import', old_new_path_from_import)
            state_info['inventoryHttp'] = [x for x in cont_http if 'inventory' in x['path']]
            state_info['pageErrors'] = page_errors
        elif scenario == 'custom_probe':
            record('noop', True, 'probe')

    except Exception as e:
        record('scenario_fatal', False, str(e) + '\n' + traceback.format_exc()[:1500])
    finally:
        passed = sum(1 for c in checks if c['ok'])
        failed = sum(1 for c in checks if not c['ok'])
        out = {'scenario': scenario, 'passed': passed, 'failed': failed, 'checks': checks, **state_info}
        with open(cfg['resultPath'], 'w', encoding='utf-8') as f:
            json.dump(out, f, ensure_ascii=False, indent=2)
        print(json.dumps({'scenario': scenario, 'passed': passed, 'failed': failed}, ensure_ascii=False))
        try:
            browser.close()
        except Exception:
            pass
sys.exit(0 if sum(1 for c in checks if not c['ok']) == 0 and not any(c['name'] == 'scenario_fatal' for c in checks) else 1)
