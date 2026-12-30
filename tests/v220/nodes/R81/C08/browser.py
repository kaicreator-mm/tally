# -*- coding: utf-8 -*-
import argparse
import json
import os
import sys
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser()
parser.add_argument('--mode', choices=['shell', 'real'], required=True)
parser.add_argument('--bundle', default='')
args = parser.parse_args()

CHROME = os.environ.get('CHROMIUM_PATH') or None
if CHROME and not Path(CHROME).is_file():
    CHROME = None

H1 = '1' * 40
H2 = '2' * 40
web = Path(__file__).resolve().parents[5] / 'apps' / 'tally-web'
web = web.resolve()


def launch_browser(api):
    kwargs = {'headless': True}
    if CHROME:
        kwargs['executable_path'] = CHROME
    return api.chromium.launch(**kwargs)


def card_ids(locator):
    return locator.evaluate_all('(els) => els.map(e => e.getAttribute("data-card-id"))')


def run_shell():
    bundle = Path(args.bundle).resolve()
    shell_css = (web / 'src' / 'shell' / 'views' / 'shell.css').resolve()
    html = ('<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/shell.css">'
            '</head><body><div id="root"></div><script src="/bundle.js"></script></body></html>')

    def route_handler(route):
        u = route.request.url
        if u.endswith('/bundle.js'):
            return route.fulfill(path=str(bundle), content_type='application/javascript')
        if u.endswith('/shell.css'):
            return route.fulfill(path=str(shell_css), content_type='text/css')
        return route.fulfill(body=html, content_type='text/html')

    with sync_playwright() as api:
        b = launch_browser(api)
        try:
            ctx = b.new_context(viewport={'width': 1280, 'height': 900})
            p = ctx.new_page()
            p.set_default_timeout(15000)
            errors = []
            p.on('pageerror', lambda e: errors.append(str(e)))
            p.route('**/*', route_handler)
            p.goto('http://localhost/app/#/project-resume?projectId=P1&versionId=V1')
            p.evaluate('(opts) => { window.__mountC08(opts); }', {'locale': 'zh-CN', 'background': 'light'})

            resume = p.get_by_test_id('continuity-resume')
            expect(resume).to_have_attribute('data-initialized', 'true')
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', '3')
            assert H1 in p.get_by_test_id('resume-baseline').inner_text()

            # 1. First-screen seven sections.
            for tid in ['resume-baseline', 'resume-external', 'resume-completed', 'resume-pending', 'resume-running', 'resume-blocked', 'resume-next']:
                expect(p.get_by_test_id(tid)).to_be_visible()

            comp_txt = p.get_by_test_id('resume-completed').inner_text()
            pend_txt = p.get_by_test_id('resume-pending').inner_text()
            run_txt = p.get_by_test_id('resume-running').inner_text()
            assert 'T_OK' in comp_txt and 'T_PART' not in comp_txt, comp_txt
            assert 'T_PART' in pend_txt and 'T_CLAIM' in pend_txt, pend_txt
            assert 'T_RUN' in run_txt and 'T_OK' not in run_txt, run_txt

            next_cards = p.get_by_test_id('resume-next-card')
            expect(next_cards.first).to_be_visible()
            wb_ids = card_ids(next_cards)
            primary_id = p.get_by_test_id('resume-primary-next').get_attribute('data-card-id')
            assert wb_ids[0] == primary_id and len(wb_ids) >= 2

            # Workbench embedded C07 ProjectActions continue_next matches Resume next cards.
            pa = resume.locator('.c08-project-actions')
            expect(pa).to_be_visible()
            pa.locator('button[data-intent="continue_next"]').click()
            expect(pa.locator('[data-testid="project-next-card"]').first).to_be_visible()
            pa_ids = card_ids(pa.locator('[data-testid="project-next-card"]'))
            assert pa_ids == wb_ids, (pa_ids, wb_ids)
            assert card_ids(p.get_by_test_id('resume-next-card')) == wb_ids

            # 2. Filter + clear filters + persistence across reload (refresh recovery).
            q_input = p.get_by_test_id('resume-filter-query')
            q_input.fill('ZZZ_NO_MATCH')
            assert 'T_OK' not in p.get_by_test_id('resume-completed').inner_text()
            p.get_by_test_id('resume-clear-filters').click()
            expect(q_input).to_have_value('')
            assert 'T_OK' in p.get_by_test_id('resume-completed').inner_text()

            q_input.fill('T_PART')
            expect(q_input).to_have_value('T_PART')
            p.reload()
            # Test bundle defines __mountC08 like main.tsx; re-boot it on fresh document (sessionStorage/history kept).
            p.evaluate('(opts) => { window.__mountC08(opts); }', {'locale': 'zh-CN', 'background': 'light'})
            expect(p.get_by_test_id('continuity-resume')).to_have_attribute('data-initialized', 'true')
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', '3')
            expect(p.get_by_test_id('resume-filter-query')).to_have_value('T_PART')
            p.get_by_test_id('resume-clear-filters').click()

            # 3. Reuse R8 DAG with real dependsOn edges and list toggle.
            p.get_by_test_id('resume-view-dag').click()
            expect(p.get_by_test_id('resume-view-dag')).to_have_attribute('aria-pressed', 'true')
            dag_box = p.get_by_test_id('resume-dag')
            expect(dag_box.locator('.task-canvas')).to_be_visible()
            assert dag_box.locator('.task-canvas path').count() >= 2, 'DAG edges from stage dependsOn rendered'
            dag_part = dag_box.locator('article[aria-label="implementation/T_PART"]')
            dag_ok = dag_box.locator('article[aria-label="implementation/T_OK"]')
            dag_next = dag_box.locator('article[aria-label="implementation/T_NEXT"]')
            dag_box.get_by_label('定位任务').select_option('T_PART')
            expect(dag_part).to_be_focused()
            expect(dag_box.locator('path[data-trace="true"]')).to_have_count(2)
            dag_part.press('Tab')
            assert p.evaluate("document.activeElement.closest('article')?.getAttribute('aria-label')") == 'implementation/T_PART'
            p.keyboard.press('Shift+Tab')
            expect(dag_part).to_be_focused()
            dag_part.press('ArrowLeft')
            expect(dag_ok).to_be_focused()
            dag_box.get_by_label('定位任务').select_option('T_PART')
            dag_box.locator('.ux-links span').first.get_by_role('button').click()
            expect(dag_ok).to_be_focused()
            dag_box.get_by_label('定位任务').select_option('T_PART')
            dag_box.locator('.ux-links span').nth(1).get_by_role('button').click()
            expect(dag_next).to_be_focused()
            p.get_by_test_id('resume-dag-phase').select_option('testing')
            testing_ok = dag_box.locator('article[aria-label="testing/T_OK"]')
            expect(testing_ok).to_contain_text('PARTIAL')
            expect(testing_ok).not_to_contain_text('VERIFIED')
            p.get_by_test_id('resume-dag-phase').select_option('implementation')
            implementation_ok = dag_box.locator('article[aria-label="implementation/T_OK"]')
            implementation_ok.focus()
            expect(implementation_ok).to_have_attribute('aria-current', 'true')
            dag_box.get_by_role('button', name='纵向布局').click()
            expect(dag_box.get_by_role('button', name='纵向布局')).to_have_attribute('aria-pressed', 'true')
            p.get_by_test_id('resume-dag-phase').select_option('testing')
            expect(dag_box.locator('article[aria-current="true"]')).to_have_count(0)
            expect(dag_box.get_by_role('button', name='纵向布局')).to_have_attribute('aria-pressed', 'false')
            p.get_by_test_id('resume-dag-phase').select_option('implementation')
            implementation_ok.focus()
            expect(implementation_ok).to_have_attribute('aria-current', 'true')
            dag_box.get_by_role('button', name='纵向布局').click()
            p.get_by_test_id('resume-version-select').select_option('V2')
            expect(resume).to_have_attribute('data-version-id', 'V2')
            expect(p.get_by_test_id('resume-view-list')).to_have_attribute('aria-pressed', 'true')
            p.get_by_test_id('resume-view-dag').click()
            expect(dag_box.locator('.task-canvas')).to_be_visible()
            expect(dag_box.locator('article[aria-current="true"]')).to_have_count(0)
            expect(dag_box.get_by_role('button', name='纵向布局')).to_have_attribute('aria-pressed', 'false')
            p.get_by_test_id('resume-version-select').select_option('V1')
            p.get_by_test_id('resume-project-select').select_option('P2')
            expect(resume).to_have_attribute('data-project-id', 'P2')
            expect(p.get_by_test_id('resume-view-list')).to_have_attribute('aria-pressed', 'true')
            p.get_by_test_id('resume-view-dag').click()
            expect(dag_box.locator('.task-canvas')).to_be_visible()
            expect(dag_box.locator('article[aria-current="true"]')).to_have_count(0)
            p.get_by_test_id('resume-project-select').select_option('P1')
            p.get_by_test_id('resume-version-select').select_option('V1')
            expect(resume).to_have_attribute('data-project-id', 'P1')
            expect(resume).to_have_attribute('data-version-id', 'V1')
            expect(p.get_by_test_id('resume-view-list')).to_have_attribute('aria-pressed', 'true')
            p.get_by_test_id('resume-view-list').click()
            expect(p.get_by_test_id('resume-view-dag')).to_have_attribute('aria-pressed', 'false')

            # 4. Slow response switch project: old P1 slow response must never overwrite P2.
            p.evaluate('window.__c08.delayStateByProject.P1 = 1400')
            p.get_by_test_id('resume-refresh').click()
            p.get_by_test_id('resume-project-select').select_option('P2')
            expect(resume).to_have_attribute('data-project-id', 'P2')
            expect(resume).to_have_attribute('data-version-id', 'VB1')
            expect(resume).to_have_attribute('data-initialized', 'true')
            expect(p.get_by_test_id('resume-baseline')).to_contain_text(H2)
            p.wait_for_timeout(1700)
            expect(resume).to_have_attribute('data-project-id', 'P2')
            expect(resume).to_have_attribute('data-version-id', 'VB1')
            base_after = p.get_by_test_id('resume-baseline').inner_text()
            assert H2 in base_after and H1 not in base_after, base_after
            next_after = p.get_by_test_id('resume-next').inner_text()
            assert 'T_P2_WORK' in next_after and 'T_PART' not in next_after, next_after
            p.evaluate('window.__c08.delayStateByProject = {}')

            # Resume scope picker also switches cleanly.
            p.get_by_test_id('resume-project-select').select_option('P1')
            p.get_by_test_id('resume-version-select').select_option('V1')
            expect(resume).to_have_attribute('data-project-id', 'P1')
            expect(resume).to_have_attribute('data-version-id', 'V1')
            expect(resume).to_have_attribute('data-initialized', 'true')
            expect(p.get_by_test_id('resume-baseline')).to_contain_text(H1)

            # 5. Failure -> keep last good data + error -> retry recovers.
            p.evaluate('window.__c08.failStateOnceFor = "P1"')
            p.get_by_test_id('resume-refresh').click()
            expect(p.get_by_test_id('resume-error')).to_be_visible()
            assert 'T_OK' in p.get_by_test_id('resume-completed').inner_text(), 'prior same-scope data kept on failed refresh'
            p.get_by_test_id('resume-retry').click()
            expect(p.get_by_test_id('resume-error')).to_have_count(0)
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', '3')

            # 6. External preview -> cancel leaves progress untouched -> preview -> confirm applies.
            p.get_by_test_id('resume-preview-open').click()
            panel = p.get_by_test_id('resume-preview-panel')
            expect(panel).to_be_visible()
            pv = panel.locator('[data-testid="continuity-preview"]')
            expect(pv).not_to_have_attribute('data-preview-id', '')
            panel.locator('[data-testid="preview-cancel"]').click()
            expect(panel).to_have_count(0)
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', '3')

            p.get_by_test_id('resume-preview-open').click()
            panel = p.get_by_test_id('resume-preview-panel')
            expect(panel).to_be_visible()
            panel.locator('[data-testid="preview-confirm"]').click()
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', '4')
            expect(panel).to_have_count(0)

            # 7. Keyboard: W01 A6 arrival focus on main; W01 A8 skip link Enter -> main + #w01-main (not a route page).
            p.goto('http://localhost/app/?fresh=1#/project-resume?projectId=P1&versionId=V1')
            p.evaluate('(opts) => { window.__mountC08(opts); }', {'locale': 'zh-CN', 'background': 'light'})
            expect(p.get_by_test_id('continuity-resume')).to_have_attribute('data-initialized', 'true')
            expect(p.locator('#w01-main')).to_be_focused()
            p.locator('a.w01-skip').focus()
            expect(p.locator('a.w01-skip')).to_be_focused()
            p.keyboard.press('Enter')
            p.wait_for_function('document.activeElement && document.activeElement.id === "w01-main" && location.hash === "#w01-main"')
            assert p.evaluate('window.__shellC08.getState().route.page') == 'project-resume', 'skip fragment must not be parsed as route page'
            p.evaluate('location.hash = "#/project-resume?projectId=P1&versionId=V1"')
            expect(p.get_by_test_id('continuity-resume')).to_be_visible()
            p.get_by_test_id('resume-view-dag').focus()
            p.keyboard.press('Enter')
            expect(p.get_by_test_id('resume-view-dag')).to_have_attribute('aria-pressed', 'true')
            p.get_by_test_id('resume-clear-filters').focus()
            p.keyboard.press('Space')
            expect(p.get_by_test_id('resume-filter-query')).to_have_value('')

            # 8. English + dark mode at 390 without horizontal overflow.
            p.set_viewport_size({'width': 390, 'height': 844})
            p.evaluate('location.hash = "#/project-resume?projectId=P1&versionId=V1"')
            p.evaluate('(opts) => window.__mountC08(opts)', {'locale': 'en', 'background': 'dark'})
            expect(p.get_by_test_id('continuity-resume')).to_have_attribute('data-initialized', 'true')
            expect(p.get_by_test_id('resume-baseline')).to_contain_text('Last baseline')
            assert p.locator('html').get_attribute('data-background') == 'dark'
            bg = p.get_by_test_id('resume-baseline').evaluate('el => getComputedStyle(el).backgroundColor')
            nums = [int(x) for x in bg.replace('rgba(', '').replace('rgb(', '').split(')') [0].split(',')[:3]]
            assert sum(nums) < 200, 'dark panel background expected, got ' + bg
            assert p.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), '390 dark/en overflow'

            # 9. Empty / uninitialized path at 390 in Chinese.
            p.evaluate('(opts) => window.__mountC08(opts)', {'locale': 'zh-CN', 'background': 'light'})
            expect(p.get_by_test_id('continuity-resume')).to_have_attribute('data-initialized', 'true')
            p.get_by_test_id('resume-project-select').select_option('P3')
            expect(p.get_by_test_id('continuity-resume')).to_have_attribute('data-project-id', 'P3')
            expect(p.get_by_test_id('continuity-resume')).to_have_attribute('data-initialized', 'false')
            expect(p.get_by_test_id('resume-baseline')).to_contain_text('CONTINUITY_UNINITIALIZED')
            assert H1 not in p.get_by_test_id('resume-baseline').inner_text()
            assert H2 not in p.get_by_test_id('resume-baseline').inner_text()
            assert 'T_OK' not in p.get_by_test_id('resume-completed').inner_text()
            assert 'T_P2_WORK' not in p.get_by_test_id('resume-completed').inner_text()
            expect(p.get_by_test_id('resume-next').locator('[data-action="reconcile-sources"]').first).to_be_visible()
            assert p.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), '390 empty overflow'

            # 10. Unselected version -> clarify -> option picks version -> dashboard recovers.
            p.get_by_test_id('resume-project-select').select_option('P1')
            expect(p.get_by_test_id('continuity-resume')).to_have_attribute('data-initialized', 'true')
            p.get_by_test_id('resume-version-select').select_option('')
            expect(p.get_by_test_id('resume-clarification')).to_be_visible()
            p.locator('[data-testid="resume-clarification"] [data-version-id="V2"]').click()
            expect(p.get_by_test_id('continuity-resume')).to_have_attribute('data-version-id', 'V2')
            expect(p.get_by_test_id('continuity-resume')).to_have_attribute('data-initialized', 'true')
            assert p.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), '390 clarify overflow'

            assert not errors, f'page errors: {errors}'
            ctx.close()
        except Exception:
            print('C08 shell browser failure url:', p.url, file=sys.stderr)
            print('pageerrors:', errors, file=sys.stderr)
            if p.get_by_test_id('resume-dag').count():
                print('resume dag:', p.get_by_test_id('resume-dag').inner_text(), file=sys.stderr)
            print('body tail:', p.locator('body').inner_text()[-1000:], file=sys.stderr)
            raise
        finally:
            b.close()
    print('C08 shell browser matrix PASS')


def http_post_json(url, timeout=60):
    req = urllib.request.Request(url, method='POST', data=b'{}', headers={'content-type': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        body = r.read().decode('utf-8')
        assert r.status == 200, f'{url} -> {r.status} {body}'
        return json.loads(body)


def apply_preview_in(p, container, expected_rev):
    # Resolve conflicts by explicit EXCLUDE clicks in the real UI if Host reports any, then confirm.
    confirm = container.locator('[data-testid="preview-confirm"]').first
    expect(confirm).to_be_visible()
    for _ in range(4):
        conflict_items = container.locator('[data-category="CONFLICT"]')
        n = conflict_items.count()
        for i in range(n):
            item = conflict_items.nth(i)
            ex = item.locator('button', has_text='排除')
            if ex.count() == 0:
                ex = item.locator('button', has_text='Exclude')
            if ex.count() and ex.first.is_enabled():
                ex.first.click()
        confirm.click()
        try:
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', str(expected_rev), timeout=4000)
            return
        except AssertionError:
            p.wait_for_timeout(300)
    raise AssertionError('preview apply did not reach revision ' + str(expected_rev) + ': ' + p.get_by_test_id('continuity-resume').inner_text()[-500:])


def run_real():
    origin = os.environ['C08_ORIGIN']
    ctrl = os.environ['C08_CTRL']
    A = json.loads(os.environ['C08_A'])
    B = json.loads(os.environ['C08_B'])
    C = json.loads(os.environ['C08_C'])

    with sync_playwright() as api:
        b = launch_browser(api)
        try:
            ctx = b.new_context(viewport={'width': 1280, 'height': 900}, locale='zh-CN')
            p = ctx.new_page()
            p.set_default_timeout(20000)
            errors = []
            responses = []
            reqs_started = []
            reqs_done = []
            p.on('request', lambda r: reqs_started.append(r.method + ' ' + r.url))
            p.on('requestfinished', lambda r: reqs_done.append(r.method + ' ' + r.url))
            p.on('requestfailed', lambda r: reqs_done.append(r.method + ' ' + r.url + ' FAILED:' + str(r.failure)))
            p.on('pageerror', lambda e: errors.append(str(e)))
            p.on('response', lambda r: responses.append((r.url, r.status)))

            wb_url = lambda o, sc: f"{o}/app/#/project-resume?projectId={sc['projectId']}&versionId={sc['versionId']}"
            print('REAL_STEP open workbench', origin, flush=True)
            try:
                p.goto(wb_url(origin, A))
            except Exception:
                pending = sorted(set(reqs_started) - set(reqs_done))
                print('PENDING REQUESTS ON GOTO TIMEOUT:', pending, file=sys.stderr, flush=True)
                raise
            p.locator('#w01-name').wait_for(state='visible')
            p.locator('#w01-name').fill('owner')
            p.locator('#w01-password').fill('password-123')
            p.locator('form.w01-login button[type="submit"]').click()
            p.locator('.w01-shell').wait_for(state='visible')

            resume = p.get_by_test_id('continuity-resume')
            # Initial real Host state is UNINITIALIZED.
            expect(resume).to_have_attribute('data-project-id', A['projectId'])
            expect(resume).to_have_attribute('data-initialized', 'false')
            expect(p.get_by_test_id('resume-baseline')).to_contain_text('CONTINUITY_UNINITIALIZED')

            # 1. Takeover via production UI: preview external/local sources -> ContinuityPreview -> apply.
            p.get_by_test_id('resume-preview-open').click()
            panel = p.get_by_test_id('resume-preview-panel')
            expect(panel).to_be_visible()
            expect(panel.locator('[data-testid="continuity-preview"]')).not_to_have_attribute('data-preview-id', '')
            apply_preview_in(p, panel, 1)
            expect(resume).to_have_attribute('data-initialized', 'true')
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', '1')
            p.evaluate('document.documentElement.dataset.c08Takeover = "1"')

            # 2. External handback via ContinuityReceipt -> unified preview -> apply r2.
            p.get_by_test_id('resume-receipt-toggle').click()
            receipt_box = resume.locator('.c08-receipt-box')
            expect(receipt_box).to_be_visible()
            receipt_box.locator('[data-testid="receipt-text"]').fill('外部回交报告：本地 Agent 部分实现，提交已记录，测试未独立复核')
            receipt_box.locator('[data-testid="receipt-submit"]').click()
            expect(receipt_box.locator('[data-testid="continuity-preview"]')).not_to_have_attribute('data-preview-id', '')
            apply_preview_in(p, receipt_box.locator('[data-testid="continuity-preview"]').first, 2)
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', '2')

            # 3. Real Host process/store restart on a new port + real browser refresh recovery.
            info = http_post_json(ctrl + '/control/restart', timeout=60)
            new_origin = info['origin']
            assert new_origin != origin and info['restarted'] is True
            with urllib.request.urlopen(new_origin + '/app/', timeout=15) as r:
                idx = r.read().decode('utf-8')
                assert r.status == 200 and '<div id="root">' in idx

            p.goto(wb_url(new_origin, A))
            p.locator('.w01-shell').wait_for(state='visible')
            expect(p.locator('#w01-name')).to_have_count(0)  # session cookie survived Host restart
            expect(resume).to_have_attribute('data-initialized', 'true')
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', '2')
            p.reload()
            expect(resume).to_have_attribute('data-initialized', 'true')
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', '2')
            origin = new_origin

            # 4. Workbench next item and Chat C07 next item on same snapshot revision are identical.
            expect(p.get_by_test_id('resume-next-card').first).to_be_visible()
            wb_ids = card_ids(p.get_by_test_id('resume-next-card'))
            wb_primary = p.get_by_test_id('resume-primary-next').get_attribute('data-card-id')
            assert wb_ids and wb_ids[0] == wb_primary

            p.locator('ul.w01-nav a[href*="#/implementation"]').first.click()
            p.locator('.task-board select').nth(0).select_option(A['projectId'])
            p.locator('.task-board select').nth(1).select_option(A['versionId'])
            p.get_by_role('link', name='任务 DAG').click()
            p.get_by_role('button', name='流程会话', exact=True).first.click()
            conv = p.locator('section.conversation')
            conv.wait_for(state='visible')
            conv.get_by_role('button', name='项目操作', exact=True).click()
            conv.locator('button[data-intent="continue_next"]').click()
            expect(conv.locator('[data-testid="project-next-card"]').first).to_be_visible()
            chat_ids = card_ids(conv.locator('[data-testid="project-next-card"]'))
            assert chat_ids == wb_ids, f'Workbench vs Chat cardIds differ: {wb_ids} vs {chat_ids}'
            assert card_ids(conv.locator('[data-testid="project-next-card"]'))[0] == wb_primary

            snap_rev = p.evaluate("""async ([pid, vid]) => {
              const r = await fetch('/api/v1/continuity/state?projectId=' + encodeURIComponent(pid) + '&versionId=' + encodeURIComponent(vid));
              const j = await r.json();
              return j.revision;
            }""", [A['projectId'], A['versionId']])
            assert snap_rev == 2, f'same snapshot revision expected 2, got {snap_rev}'

            # 5. Chat unselected version -> clarification first, draft retained, option selects version, no chat append.
            cmd = conv.get_by_label('项目操作指令')
            cmd.fill('保留这段指令草稿')
            conv.get_by_label('目标版本 ID').fill('')
            conv.locator('button[data-intent="continue_next"]').click()
            clarify = conv.get_by_test_id('project-clarification')
            expect(clarify).to_be_visible()
            expect(cmd).to_have_value('保留这段指令草稿')
            expect(clarify.locator('[data-option-id]').first).to_be_visible()
            clarify.locator('[data-version-id]').first.click()
            expect(conv.locator('[data-testid="project-next-card"]').first).to_be_visible()
            assert conv.locator('.chat-messages li').count() == 0, 'project command must not append ordinary chat messages'

            # 6. Restore entry: invalid target refused locally; valid restore to r1 creates r3 without rewriting history.
            p.goto(wb_url(origin, A))
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', '2')
            p.get_by_test_id('resume-target-revision').fill('0')
            p.get_by_test_id('resume-restore').click()
            expect(p.get_by_test_id('resume-restore-error')).to_be_visible()
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', '2')

            p.get_by_test_id('resume-target-revision').fill('1')
            p.get_by_test_id('resume-restore').click()
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', '3')
            restored = p.evaluate("""async ([pid, vid]) => {
              const r = await fetch('/api/v1/continuity/state?projectId=' + encodeURIComponent(pid) + '&versionId=' + encodeURIComponent(vid));
              return await r.json();
            }""", [A['projectId'], A['versionId']])
            assert restored['revision'] == 3 and restored['previousRevision'] == 2, restored

            # 7. Project switch on real Host: B tasks never mix with A, C uninitialized has no leftover tasks.
            p.goto(wb_url(origin, B))
            expect(resume).to_have_attribute('data-project-id', B['projectId'])
            expect(resume).to_have_attribute('data-initialized', 'true')
            b_text = resume.inner_text()
            assert 'T_B_ONLY' in b_text, 'B own task visible on B: ' + b_text[:600]
            assert 'T_A_RUN' not in b_text and 'T_A_PART' not in b_text, 'A tasks must not leak into B'

            p.goto(wb_url(origin, C))
            expect(resume).to_have_attribute('data-project-id', C['projectId'])
            expect(resume).to_have_attribute('data-initialized', 'false')
            expect(p.get_by_test_id('resume-baseline')).to_contain_text('CONTINUITY_UNINITIALIZED')
            c_text = resume.inner_text()
            assert 'T_A_RUN' not in c_text and 'T_B_ONLY' not in c_text, 'no leftover tasks in empty project C'

            # 8. 1280 keyboard + 390 layout/DAG + real preferences dark & English.
            p.goto(wb_url(origin, A))
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', '3')
            assert p.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), '1280 overflow'
            p.locator('a.w01-skip').focus()
            expect(p.locator('a.w01-skip')).to_be_focused()
            p.keyboard.press('Enter')
            p.wait_for_function('document.activeElement && document.activeElement.id === "w01-main" && location.hash === "#w01-main"')
            p.evaluate('(h) => { location.hash = h; }', '#/project-resume?projectId=' + A['projectId'] + '&versionId=' + A['versionId'])
            p.get_by_test_id('resume-refresh').focus()
            p.keyboard.press('Enter')
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', '3')

            p.set_viewport_size({'width': 390, 'height': 844})
            p.reload()
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', '3')
            assert p.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), '390 workbench overflow'
            p.get_by_test_id('resume-view-dag').click()
            expect(p.get_by_test_id('resume-dag')).to_be_visible()
            assert p.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), '390 DAG overflow'
            p.get_by_test_id('resume-view-list').click()

            p.evaluate("""async () => {
              const r0 = await fetch('/api/v1/session');
              const s = await r0.json();
              const csrf = (s.session && s.session.csrfToken) || s.csrfToken;
              const r = await fetch('/api/v1/account/preferences', {
                method: 'POST', headers: {'content-type': 'application/json', 'x-csrf-token': csrf},
                body: JSON.stringify({language: 'en', background: 'dark', agentConcurrency: 3}),
              });
              if (!r.ok) throw new Error('prefs failed ' + r.status);
            }""")
            p.reload()
            expect(p.get_by_test_id('resume-baseline')).to_have_attribute('data-revision', '3')
            expect(p.get_by_test_id('resume-baseline')).to_contain_text('Last baseline')
            assert p.locator('html').get_attribute('data-background') == 'dark'
            assert p.evaluate('document.documentElement.lang') == 'en'
            bg = p.get_by_test_id('resume-baseline').evaluate('el => getComputedStyle(el).backgroundColor')
            nums = [int(x) for x in bg.replace('rgba(', '').replace('rgb(', '').split(')')[0].split(',')[:3]]
            assert sum(nums) < 200, 'dark background expected from real Host preferences, got ' + bg
            assert p.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), '390 dark/en overflow on real Host'

            # Prove all continuity endpoints were exercised via real HTTP 200s (no synthetic route fulfillment).
            ok_paths = set()
            for url, status in responses:
                if '/api/v1/continuity/' in url and status == 200:
                    from urllib.parse import urlsplit
                    ok_paths.add(urlsplit(url).path.split('/api/v1/')[-1])
            for needed in ['continuity/state', 'continuity/preview', 'continuity/apply', 'continuity/receipt', 'continuity/next', 'continuity/restore']:
                assert needed in ok_paths, f'missing real HTTP 200 for {needed}; saw {sorted(ok_paths)}'

            assert not errors, f'page errors on real Host journey: {errors}'
            ctx.close()
        finally:
            b.close()
    print('C08 P0 real Host real Chrome journey PASS')


if __name__ == '__main__':
    if args.mode == 'shell':
        run_shell()
    else:
        run_real()
