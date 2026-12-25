# -*- coding: utf-8 -*-
import argparse
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser()
parser.add_argument('--origin', required=True)
parser.add_argument('--cookie', required=True)
parser.add_argument('--csrf', required=True)
parser.add_argument('--project', required=True)
parser.add_argument('--version', required=True)

CHROME = os.environ.get('CHROMIUM_PATH') or None
if CHROME and not Path(CHROME).is_file():
    CHROME = None


def main():
    args = parser.parse_args()
    name, value = args.cookie.split('=', 1)
    with sync_playwright() as api:
        kwargs = {'headless': True}
        if CHROME:
            kwargs['executable_path'] = CHROME
        b = api.chromium.launch(**kwargs)
        try:
            ctx = b.new_context(viewport={'width': 1280, 'height': 900}, accept_downloads=True)
            ctx.add_cookies([{'name': name, 'value': value, 'url': args.origin}])
            p = ctx.new_page()
            p.set_default_timeout(20000)
            errors = []
            bad_api = []
            p.on('pageerror', lambda e: errors.append(str(e)))
            p.on('response', lambda r: bad_api.append(f'{r.status} {r.url}') if ('/api/v1/' in r.url and r.status >= 400) else None)

            p.goto(args.origin + '/')
            props_zh = {
                'scope': {'projectId': args.project, 'versionId': args.version, 'repoId': 'r1', 'ref': 'main'},
                'lang': 'zh-CN', 'autoLoad': True, 'showActions': False, 'csrfToken': args.csrf,
            }
            p.evaluate('(props) => window.__mountC11(props)', props_zh)

            toggle = p.get_by_test_id('resume-feedback-toggle')
            expect(toggle).to_be_visible()
            expect(toggle).to_have_attribute('aria-expanded', 'false')
            assert p.get_by_test_id('feedback-panel').count() == 0, 'feedback panel lazy mounted only on open'

            # 1. Open summary from Workbench Resume.
            toggle.click()
            expect(toggle).to_have_attribute('aria-expanded', 'true')
            expect(p.get_by_test_id('feedback-panel')).to_be_visible()
            expect(p.get_by_test_id('feedback-summary')).to_be_visible()
            expect(p.get_by_test_id('feedback-empty')).to_be_visible()
            assert p.get_by_test_id('feedback-summary').get_attribute('data-total') == '0'

            # 2. Positive reuse of R8 locked 14 search (text dedup).
            p.get_by_test_id('feedback-outcome').select_option('success')
            p.get_by_test_id('feedback-element-query').fill('文本去重 重复行')
            p.get_by_test_id('feedback-retrieve').click()
            expect(p.locator('[data-testid="feedback-element-hit"][data-element-id="data.text.dedup"]')).to_have_count(1)
            assert p.locator('[data-testid="feedback-element-hit"][data-element-id="data.text.dedup"] input[type="checkbox"]').is_checked()
            meta = p.get_by_test_id('feedback-retrieval-meta').inner_text()
            assert '14' in meta and ('adopted' in meta or '未采用' in meta), meta

            p.get_by_test_id('feedback-evidence-id').fill('ev-browser-ok')
            p.get_by_test_id('feedback-source-sha').fill('a' * 40)
            p.get_by_test_id('feedback-command-id').fill('test:c11')
            p.get_by_test_id('feedback-verification-status').select_option('PASS')
            p.get_by_test_id('feedback-reason').fill('去重元件复用验证通过')
            p.get_by_test_id('feedback-applicability').fill('文本清洗场景')
            p.get_by_test_id('feedback-rollback').fill('撤回本地引用')
            p.get_by_test_id('feedback-submit').click()

            expect(p.get_by_test_id('feedback-record-status')).to_be_visible()
            expect(p.get_by_test_id('feedback-record-status')).to_have_attribute('data-deduplicated', 'false')
            expect(p.get_by_test_id('feedback-count-success')).to_contain_text('1')
            expect(p.get_by_test_id('feedback-summary')).to_have_attribute('data-total', '1')
            assert p.get_by_test_id('feedback-candidate').locator('xpath=..').count() >= 0
            expect(p.get_by_test_id('feedback-candidate').first).to_be_visible()
            expect(p.locator('[data-testid="feedback-candidate"][data-kind="reuse"]').first).to_be_visible()

            # Duplicate same evidence via form again -> still counted once.
            p.get_by_test_id('feedback-reason').fill('同一证据第二次回交不重复计数')
            p.get_by_test_id('feedback-submit').click()
            expect(p.get_by_test_id('feedback-record-status')).to_have_attribute('data-deduplicated', 'true')
            expect(p.get_by_test_id('feedback-count-success')).to_contain_text('1')
            expect(p.get_by_test_id('feedback-summary')).to_have_attribute('data-total', '1')

            # 3. No-hit retrieval -> new candidate + unconfirmed outcome.
            p.get_by_test_id('feedback-outcome').select_option('unconfirmed')
            p.get_by_test_id('feedback-element-query').fill('经验回流专属全新未覆盖能力xyz')
            p.get_by_test_id('feedback-retrieve').click()
            p.get_by_test_id('feedback-match-verdict').select_option('no-hit')
            p.get_by_test_id('feedback-evidence-id').fill('ev-browser-nohit')
            p.get_by_test_id('feedback-reason').fill('14项检索无命中，提出新增候选')
            p.get_by_test_id('feedback-submit').click()
            expect(p.get_by_test_id('feedback-count-unconfirmed')).to_contain_text('1')
            expect(p.get_by_test_id('feedback-summary')).to_have_attribute('data-total', '2')
            expect(p.locator('[data-testid="feedback-candidate"][data-kind="new"]').first).to_be_visible()

            # 4. False match on another element -> improve, never reuse. Use failure + correction on another element.
            p.get_by_test_id('feedback-outcome').select_option('failure')
            p.get_by_test_id('feedback-element-query').fill('模型输出解析 结构化')
            p.get_by_test_id('feedback-retrieve').click()
            first_hit_id = p.locator('[data-testid="feedback-element-hit"] input[type="checkbox"]:checked').first.get_attribute('value')
            assert first_hit_id, 'retrieve auto-selected first hit checkbox'
            p.get_by_test_id('feedback-evidence-id').fill('ev-browser-fail')
            p.get_by_test_id('feedback-verification-status').select_option('FAIL')
            p.get_by_test_id('feedback-reason').fill('校验失败 token=tok_secret_123456789 password=pw_secret_9988 <private>内部秘密复盘</private>')
            p.get_by_test_id('feedback-submit').click()
            expect(p.get_by_test_id('feedback-count-failure')).to_contain_text('1')
            expect(p.get_by_test_id('feedback-summary')).to_have_attribute('data-total', '3')
            expect(p.locator('[data-testid="feedback-candidate"][data-kind="improve"]').first).to_be_visible()

            # Manual correction linked via feedback-corrects selector.
            p.get_by_test_id('feedback-outcome').select_option('correction')
            expect(p.get_by_test_id('feedback-corrects')).to_be_visible()
            p.get_by_test_id('feedback-corrects').select_option(index=1)
            assert p.get_by_test_id('feedback-evidence-id').input_value() == 'ev-browser-fail', 'correction auto-links evidenceId of corrected failure'
            p.get_by_test_id('feedback-verification-status').select_option('PASS')
            p.get_by_test_id('feedback-reason').fill('人工纠正后复验通过')
            p.get_by_test_id('feedback-submit').click()
            expect(p.get_by_test_id('feedback-count-correction')).to_contain_text('1')
            expect(p.get_by_test_id('feedback-count-failure')).to_contain_text('1')
            expect(p.get_by_test_id('feedback-corrected-count')).to_contain_text('1')
            expect(p.get_by_test_id('feedback-summary')).to_have_attribute('data-total', '4')

            # Candidate cards show all 5 required facets.
            first_card = p.get_by_test_id('feedback-candidate').first
            for fid in ['feedback-candidate-source', 'feedback-candidate-applicability', 'feedback-candidate-reason',
                        'feedback-candidate-verification', 'feedback-candidate-rollback']:
                expect(first_card.get_by_test_id(fid)).to_be_visible()

            # Secrets never reach DOM.
            body_text = p.locator('body').inner_text()
            for leak in ['tok_secret_123456789', 'pw_secret_9988', '内部秘密复盘']:
                assert leak not in body_text, 'secret leaked to DOM: ' + leak

            # 5. Export candidates (JSON preview + real browser file download + Markdown).
            p.get_by_test_id('feedback-export-format').select_option('json')
            p.get_by_test_id('feedback-export-json-btn').click()
            expect(p.get_by_test_id('feedback-export-status')).to_be_visible()
            expect(p.get_by_test_id('feedback-export-status')).to_have_attribute('data-format', 'json')
            expect(p.get_by_test_id('feedback-export-preview')).to_have_attribute('data-format', 'json')
            raw_json = p.get_by_test_id('feedback-export-preview').input_value()
            doc = json.loads(raw_json)
            assert doc['candidateCount'] >= 3, 'exported candidates count: ' + str(doc.get('candidateCount'))
            assert doc['adopted'] is False and doc['published'] is False and doc['trainingAllowed'] is False
            for c in doc['candidates']:
                for k in ['source', 'applicability', 'reason', 'verification', 'rollback']:
                    assert c.get(k), f'missing export field {k}'
            for leak in ['tok_secret_123456789', 'pw_secret_9988', '内部秘密复盘']:
                assert leak not in raw_json, 'secret leaked to export: ' + leak

            expect(p.get_by_test_id('feedback-download-link')).to_be_visible()
            with p.expect_download() as dl_info:
                p.get_by_test_id('feedback-download-link').click()
            dl = dl_info.value
            assert dl.suggested_filename.endswith('.json'), dl.suggested_filename
            dl_path = dl.path()
            content = Path(dl_path).read_text(encoding='utf-8')
            assert 'candidates' in content and 'tok_secret_123456789' not in content

            # Changing format must invalidate the old JSON preview/status immediately (no stale JSON shown as Markdown).
            p.get_by_test_id('feedback-export-format').select_option('markdown')
            expect(p.get_by_test_id('feedback-export-preview')).to_have_count(0)
            expect(p.get_by_test_id('feedback-export-status')).to_have_count(0)
            p.get_by_test_id('feedback-export-btn').click()
            expect(p.get_by_test_id('feedback-export-status')).to_have_attribute('data-format', 'markdown')
            expect(p.get_by_test_id('feedback-export-preview')).to_have_attribute('data-format', 'markdown')
            md = p.get_by_test_id('feedback-export-preview').input_value()
            assert '回退' in md and '适用范围' in md, md[:400]
            assert md.lstrip().startswith('#') and not md.lstrip().startswith('{'), md[:120]

            # Explicit Markdown and JSON buttons export matching API format even when select points elsewhere.
            p.get_by_test_id('feedback-export-format').select_option('json')
            p.get_by_test_id('feedback-export-markdown-btn').click()
            expect(p.get_by_test_id('feedback-export-status')).to_have_attribute('data-format', 'markdown')
            md_btn = p.get_by_test_id('feedback-export-preview').input_value()
            assert '回退' in md_btn and '适用范围' in md_btn and md_btn.lstrip().startswith('#'), md_btn[:120]
            p.get_by_test_id('feedback-export-format').select_option('markdown')
            p.get_by_test_id('feedback-export-json-btn').click()
            expect(p.get_by_test_id('feedback-export-status')).to_have_attribute('data-format', 'json')
            json_btn = p.get_by_test_id('feedback-export-preview').input_value()
            json_doc = json.loads(json_btn)
            assert json_doc['kind'] == 'FEEDBACK_EXPORT' and json_doc['format'] == 'json' and isinstance(json_doc['candidates'], list), json_btn[:120]

            # 6. Reload browser -> persisted from real SQLite Store and reopened summary.
            p.reload()
            p.evaluate('(props) => window.__mountC11(props)', props_zh)
            p.get_by_test_id('resume-feedback-toggle').click()
            expect(p.get_by_test_id('feedback-summary')).to_have_attribute('data-total', '4')
            expect(p.get_by_test_id('feedback-count-correction')).to_contain_text('1')
            expect(p.get_by_test_id('feedback-count-success')).to_contain_text('1')

            # 7. Dark token switch on workbench feedback section.
            fb_section = p.get_by_test_id('resume-feedback')
            light_bg = fb_section.evaluate('el => getComputedStyle(el).backgroundColor')
            p.evaluate('() => { document.documentElement.setAttribute("data-background", "dark"); }')
            dark_bg = fb_section.evaluate('el => getComputedStyle(el).backgroundColor')
            assert light_bg != dark_bg, f'dark background changes: {light_bg} vs {dark_bg}'

            # 8. 390px narrow viewport + English labels + zero overflow + keyboard toggle.
            p.set_viewport_size({'width': 390, 'height': 844})
            props_en = dict(props_zh, lang='en')
            p.evaluate('(props) => window.__mountC11(props)', props_en)
            expect(p.get_by_test_id('feedback-export-btn')).to_contain_text('Export')
            overflow = p.evaluate('() => document.documentElement.scrollWidth - window.innerWidth')
            assert overflow <= 0, f'390px horizontal overflow: {overflow}'

            toggle_en = p.get_by_test_id('resume-feedback-toggle')
            toggle_en.focus()
            p.keyboard.press('Enter')
            expect(toggle_en).to_have_attribute('aria-expanded', 'false')
            p.keyboard.press('Enter')
            expect(toggle_en).to_have_attribute('aria-expanded', 'true')

            assert errors == [], 'browser page errors: ' + str(errors)
            assert bad_api == [], 'unexpected API failures: ' + str(bad_api)
            print('C11 feedback real Chrome workbench journey PASS')
        finally:
            b.close()


if __name__ == '__main__':
    main()
