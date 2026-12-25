# -*- coding: utf-8 -*-
import argparse
import os
import sys
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser()
parser.add_argument('--origin', required=True)
parser.add_argument('--cookie', required=True)
parser.add_argument('--csrf', required=True)
args = parser.parse_args()

CHROME = os.environ.get('CHROMIUM_PATH') or None
if CHROME and not Path(CHROME).is_file():
    CHROME = None


def ids(locator):
    return locator.evaluate_all('(els) => els.map(e => e.getAttribute("data-task-id"))')


def main():
    name, value = args.cookie.split('=', 1)
    with sync_playwright() as api:
        kwargs = {'headless': True}
        if CHROME:
            kwargs['executable_path'] = CHROME
        b = api.chromium.launch(**kwargs)
        try:
            ctx = b.new_context(viewport={'width': 1280, 'height': 900})
            ctx.add_cookies([{'name': name, 'value': value, 'url': args.origin}])
            p = ctx.new_page()
            p.set_default_timeout(20000)
            errors = []
            bad_api = []
            p.on('pageerror', lambda e: errors.append(str(e)))
            p.on('response', lambda r: bad_api.append(f'{r.status} {r.url}') if ('/api/v1/continuity/' in r.url and r.status >= 400) else None)

            p.goto(args.origin + '/')
            props_zh = {
                'scope': {'projectId': 'p1', 'versionId': 'v1', 'repoId': 'r1', 'ref': 'main'},
                'lang': 'zh-CN', 'autoLoad': True, 'showActions': False, 'csrfToken': args.csrf,
            }
            p.evaluate('(props) => window.__mountC10(props)', props_zh)

            coord = p.get_by_test_id('resume-coordination')
            expect(coord).to_be_visible()
            par = p.get_by_test_id('resume-parallel-task')
            expect(par).to_have_count(2)
            assert ids(par) == ['T_CPU1', 'T_CPU2'], 'initial parallel ids: ' + str(ids(par))
            assert coord.get_attribute('data-agent-concurrency') == '4', coord.get_attribute('data-agent-concurrency')

            restricted = p.get_by_test_id('resume-restricted-tasks')
            for tid, code in [('T_GPU', 'GPU_BUSY'), ('T_LEASED', 'ACTIVE_LEASE'), ('T_HO', 'UNKNOWN_EXECUTION')]:
                row = restricted.locator(f'[data-task-id="{tid}"]')
                expect(row).to_have_count(1)
                assert code in row.inner_text(), f'{tid} row shows blocker {code}: ' + row.inner_text()
            expect(p.get_by_test_id('resume-handoff-recheck')).to_be_visible()

            # Explicit refresh re-reads real HTTP next with identical result.
            p.get_by_test_id('resume-refresh').click()
            expect(par).to_have_count(2)
            assert ids(par) == ['T_CPU1', 'T_CPU2']

            # Server-side passive GPU state flips to idle; refresh now includes GPU task in parallel list.
            req = urllib.request.Request(args.origin + '/__test/gpu', data=b'idle', method='POST')
            with urllib.request.urlopen(req, timeout=10) as resp:
                assert resp.status == 200
            p.get_by_test_id('resume-refresh').click()
            expect(par).to_have_count(3)
            assert ids(par) == ['T_CPU1', 'T_CPU2', 'T_GPU'], 'parallel after GPU idle: ' + str(ids(par))
            expect(restricted.locator('[data-task-id="T_GPU"]')).to_have_count(0)

            # Dark mode token switch.
            light_bg = coord.evaluate('el => getComputedStyle(el).backgroundColor')
            p.evaluate('() => { document.documentElement.setAttribute("data-background", "dark"); }')
            dark_bg = coord.evaluate('el => getComputedStyle(el).backgroundColor')
            assert light_bg != dark_bg, f'background changes with dark token: {light_bg} vs {dark_bg}'

            # Narrow 390px viewport has no horizontal overflow and English copy renders.
            p.set_viewport_size({'width': 390, 'height': 844})
            props_en = dict(props_zh, lang='en')
            p.evaluate('(props) => window.__mountC10(props)', props_en)
            expect(par).to_have_count(3)
            assert ids(par) == ['T_CPU1', 'T_CPU2', 'T_GPU']
            txt = coord.inner_text()
            assert 'Parallel independent' in txt and 'Restricted' in txt, txt[:400]
            overflow = p.evaluate('() => document.documentElement.scrollWidth - window.innerWidth')
            assert overflow <= 0, f'390px horizontal overflow: {overflow}'

            assert errors == [], 'browser page errors: ' + str(errors)
            assert bad_api == [], 'unexpected continuity API failures: ' + str(bad_api)
            print('C10 Resume real Chrome coordination journey PASS')
        finally:
            b.close()


if __name__ == '__main__':
    try:
        main()
    except Exception as e:
        print('C10 browser failure:', repr(e), file=sys.stderr)
        raise
