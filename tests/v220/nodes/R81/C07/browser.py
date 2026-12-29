import os
import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect

web = Path(__file__).resolve().parents[5] / 'apps' / 'tally-web'
web = web.resolve()

cache_parent = web / 'node_modules' / '.cache'
cache_parent.mkdir(parents=True, exist_ok=True)
with TemporaryDirectory(prefix='c07-browser-', dir=str(cache_parent)) as tmp:
    tmp_path = Path(tmp)
    entry_tsx = tmp_path / 'entry.tsx'
    bundle_js = tmp_path / 'bundle.js'
    conv_path = (web / 'src' / 'features' / 'v220' / 'conversations' / 'ConversationPage.tsx').as_posix()
    entry_source = r"""
import {createRoot} from 'react-dom/client'
import {ConversationPage} from __CONV_PATH__

let root = null
window.__state = null
window.__chatView = null

function makeOkResult(req) {
  const scope = {
    projectId: (req.scope && req.scope.projectId) || 'p1',
    versionId: (req.scope && req.scope.versionId) || 'v1',
    repoId: (req.scope && req.scope.repoId) || 'r1',
    ref: (req.scope && req.scope.ref) || 'main',
  }
  const kind = (req.intent && req.intent.kind) || 'continue_next'
  const isHandoff = kind === 'generate_handoff'
  const href = '#/workbench?projectId=' + encodeURIComponent(scope.projectId) + '&versionId=' + encodeURIComponent(scope.versionId)
  const tk = {projectId: scope.projectId, versionId: scope.versionId, phase: 'implementation', taskId: 'T1'}
  const card = {
    cardId: 'card-' + kind + '-1', kind, intent: kind, action: isHandoff ? 'generate-handoff' : 'continue-next',
    title: kind + ' target', summary: 'summary for ' + kind, scope,
    ...(isHandoff ? {taskKey: tk} : {}),
    priority: 2, ready: true, basis: ['snapshot.revision=1'], reasons: ['依据：快照 revision=1'], evidenceRefs: ['ev-1'], gaps: ['SAMPLE_GAP'],
    href, target: {kind: isHandoff ? 'handoff' : 'workbench', href, projectId: scope.projectId, versionId: scope.versionId, ...(isHandoff ? {taskKey: tk} : {})},
    links: [], c06: {method: isHandoff ? 'POST' : 'GET', path: isHandoff ? '/api/v1/continuity/handoff' : '/api/v1/continuity/state', scope, revision: 1, ...(isHandoff ? {taskKey: tk} : {}), intent: kind},
    nextSuggestion: {action: isHandoff ? 'generate-handoff' : 'continue-next', label: kind + ' target', href},
    executable: false, autoApplicable: false, executionRoute: 'existing-claim-dispatch',
  }
  return {
    schemaVersion: 1, kind: 'NEXT_RECOMMENDATION', status: 'ok', intent: kind, intentLabel: kind,
    scope, revision: 1, requestedRevision: req.revision ?? null, initialized: true, anchor: null,
    suggestions: [card.nextSuggestion], next: [card.nextSuggestion], cards: [card], basis: ['snapshot.revision=1'], gaps: ['SAMPLE_GAP'],
    href, target: card.target, prs: [], handoff: isHandoff ? {taskKey: tk, mode: 'execute', href} : null, clarification: null,
    traceId: 'tr-1', ...(req.requestId ? {requestId: req.requestId} : {}), readOnly: true, dispatched: false, executed: false,
  }
}

function makeClarify(req) {
  return {
    schemaVersion: 1, kind: 'NEXT_CLARIFICATION', status: 'clarify', reason: 'MULTIPLE_VERSIONS',
    questions: ['请选择要继续推进的版本'], options: [
      {id: 'v:v1', label: 'v2.2.0 (v1)', versionId: 'v1'},
      {id: 'v:v2', label: 'v2.3.0 (v2)', versionId: 'v2'},
    ],
    scopeInput: {projectId: (req.scope && req.scope.projectId) || 'p1'}, cards: [], suggestions: [], next: [], gaps: ['MULTIPLE_VERSIONS'],
    href: '#/workbench', target: {kind: 'versions', href: '#/workbench'},
    clarification: {reason: 'MULTIPLE_VERSIONS', questions: ['请选择要继续推进的版本'], options: [
      {id: 'v:v1', label: 'v2.2.0 (v1)', versionId: 'v1'},
      {id: 'v:v2', label: 'v2.3.0 (v2)', versionId: 'v2'},
    ]},
    traceId: 'tr-clarify', readOnly: true, dispatched: false, executed: false,
  }
}

window.__mount = (opts) => {
  const st = {
    appendCalls: [], nextCalls: [], handoffCreates: [], failNext: false, failCode: 'SESSION_REQUIRED', nextMode: 'normal',
  }
  window.__state = st
  const baseView = {
    id: 's-c07', subject: 'alice', projectId: 'p1', versionId: 'v1', phase: 'implementation', taskId: 'T1',
    updated: 1000, last: 0, checkpoint: 0, revision: 1, targetRevision: 1, messages: [], fields: [], rounds: [],
  }
  window.__chatView = baseView
  if (!window.__drafts || opts.freshDrafts !== false) window.__drafts = new Map()
  const continuity = {
    next: async (req) => {
      st.nextCalls.push(JSON.parse(JSON.stringify(req)))
      await new Promise(r => setTimeout(r, 10))
      if (st.failNext) throw new Error(st.failCode)
      if (st.nextMode === 'multi-version' && (!req.scope || req.scope.versionId !== 'v2')) return makeClarify(req)
      return makeOkResult(req)
    },
    handoff: {
      create: async (input) => {
        st.handoffCreates.push(JSON.parse(JSON.stringify(input)))
        const tk = input.taskKey
        return {
          schemaVersion: 1, handoffId: 'ho-c07-1', scope: {projectId: input.scope.projectId, versionId: input.scope.versionId, repoId: input.scope.repoId || 'r1', ref: input.scope.ref || 'main'},
          taskKey: tk, baseSha: 'a'.repeat(40), planDigest: 'b'.repeat(64), goal: 'Do task T1', writeSet: ['src/a.ts'], acceptance: ['verify:unit'],
          sourceRefs: [], previousAttempts: [], gaps: [], returnFormat: 'receipt-v1',
        }
      },
    },
  }
  const ports = {
    append: async (id, rev, m) => {
      st.appendCalls.push(JSON.parse(JSON.stringify(m)))
      await new Promise(r => setTimeout(r, 10))
      const v = window.__chatView
      const next = {...v, revision: v.revision + 1, last: v.last + 1, messages: m.event.kind === 'text' ? [...v.messages, {seq: v.last + 1, text: m.event.text, clientMessageId: m.clientMessageId}] : v.messages}
      window.__chatView = next
      return next
    },
    finish: async (id, c) => window.__chatView,
  }
  if (root) root.unmount()
  root = createRoot(document.getElementById('root'))
  root.render(
    <main className="w01-main">
      <ConversationPage
        initial={baseView} ports={ports} drafts={window.__drafts} lang={opts.lang || 'zh'}
        continuity={continuity} initialComposerMode={opts.initialComposerMode || 'chat'}
      />
    </main>
  )
}
"""
    entry_tsx.write_text(entry_source.replace('__CONV_PATH__', json.dumps(conv_path)), encoding='utf-8')

    build_code = """
const esbuild = require('esbuild');
const path = require('path');
esbuild.buildSync({
  entryPoints: [process.argv[1]],
  outfile: process.argv[2],
  bundle: true,
  write: true,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  logLevel: 'silent',
  absWorkingDir: process.cwd(),
  nodePaths: [path.join(process.cwd(), 'node_modules')],
});
"""
    subprocess.run(['node', '-e', build_code, str(entry_tsx), str(bundle_js)], cwd=str(web), check=True)

    with sync_playwright() as api:
        b = api.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        try:
            for width in (1280, 390):
                p = b.new_page(viewport={'width': width, 'height': 900})
                p.set_default_timeout(8000)
                errors = []
                p.on('pageerror', lambda e: errors.append(str(e)))
                p.route('**/*', lambda r: r.fulfill(body='<meta charset="utf-8"><div id="root"></div>', content_type='text/html'))
                p.goto('http://localhost/')
                p.add_style_tag(path=str(web / 'src' / 'shell' / 'views' / 'shell.css'))
                p.add_script_tag(path=str(bundle_js))
                p.evaluate("(opts) => window.__mount(opts)", {'lang': 'zh', 'freshDrafts': True})

                # 1. Ordinary conversation mode: exact command words still go to original chat append.
                box = p.get_by_label('继续输入')
                box.fill('继续推进')
                box.press('Enter')
                assert p.evaluate('window.__state.appendCalls.length') == 0, 'plain Enter in ordinary chat must not auto-send (R8 semantics)'
                box.press('Control+Enter')
                p.wait_for_function('window.__state.appendCalls.length === 1')
                assert p.evaluate('window.__state.nextCalls.length') == 0, 'ordinary chat never calls continuity next'
                box.fill('ordinary draft keep')

                # 2. Explicit project operation entry; paste never dispatches; Enter sends command.
                p.get_by_role('button', name='项目操作', exact=True).click()
                cmd = p.get_by_label('项目操作指令')
                expect(cmd).to_be_visible()
                p.evaluate("""() => {
                  const el = document.querySelector('textarea[aria-label="项目操作指令"]')
                  el.focus()
                  const dt = new DataTransfer()
                  dt.setData('text/plain', '继续推进')
                  el.dispatchEvent(new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData: dt}))
                }""")
                expect(cmd).to_have_value('继续推进')
                assert p.evaluate('window.__state.nextCalls.length') == 0, 'paste must never auto-dispatch'

                cmd.press('Enter')
                p.wait_for_function('window.__state.nextCalls.length === 1')
                assert p.evaluate('window.__state.nextCalls[0].intent.text') == '继续推进'
                assert p.evaluate('window.__state.appendCalls.length') == 1, 'command did not touch ordinary chat append'
                expect(p.locator('[data-testid="project-next-card"]').first).to_be_visible()
                first_card = p.locator('[data-testid="project-next-card"]').first
                assert '依据' in first_card.inner_text() and '缺口' in first_card.inner_text()
                href = first_card.locator('a').first.get_attribute('href')
                assert href and (href.startswith('#/') or href.startswith('/'))

                # Shift+Enter inserts newline without sending.
                cmd.fill('第一行')
                cmd.press('Shift+Enter')
                cmd.press('x')
                expect(cmd).to_have_value('第一行\nx')
                assert p.evaluate('window.__state.nextCalls.length') == 1

                # 3. Failure preserves draft, retry reuses requestId, then clears draft.
                p.evaluate('window.__state.failNext = true')
                cmd.fill('查看阻塞')
                cmd.press('Enter')
                expect(p.locator('[data-testid="project-action-error"]')).to_be_visible()
                expect(cmd).to_have_value('查看阻塞')
                failed_req_id = p.evaluate('window.__state.nextCalls.at(-1).requestId')
                assert failed_req_id, 'command request carries traceable requestId'
                p.evaluate('window.__state.failNext = false')
                p.locator('[data-testid="project-action-retry"]').click()
                expect(p.locator('[data-testid="project-action-error"]')).to_have_count(0)
                p.wait_for_function('window.__state.nextCalls.length === 3')
                assert p.evaluate('window.__state.nextCalls.at(-1).requestId') == failed_req_id, 'retry reuses requestId'
                expect(cmd).to_have_value('')

                # 4. Ordinary and command drafts are independent and survive tab switches.
                p.get_by_role('button', name='普通对话', exact=True).click()
                expect(p.get_by_label('继续输入')).to_have_value('ordinary draft keep')
                p.get_by_role('button', name='项目操作', exact=True).click()
                p.get_by_label('项目操作指令').fill('未发送指令草稿')
                p.get_by_role('button', name='普通对话', exact=True).click()
                p.get_by_role('button', name='项目操作', exact=True).click()
                expect(p.get_by_label('项目操作指令')).to_have_value('未发送指令草稿')

                # 5. Multi-version clarification options select a version and re-run.
                p.evaluate("window.__state.nextMode = 'multi-version'")
                p.locator('button[data-intent="view_blockers"]').click()
                clarify = p.locator('[data-testid="project-clarification"]')
                expect(clarify).to_be_visible()
                expect(p.locator('[data-testid="project-next-card"]')).to_have_count(0)
                assert '请选择' in clarify.inner_text()
                p.locator('[data-option-id="v:v2"]').click()
                p.locator('[data-testid="project-next-card"]').first.wait_for(state='visible')
                assert p.evaluate('window.__state.nextCalls.at(-1).scope.versionId') == 'v2'
                assert 'v2' in p.locator('.project-scope-summary').inner_text()
                p.evaluate("window.__state.nextMode = 'normal'")

                # 6. Handoff intent -> card opens C06 handoff panel only on explicit human click.
                p.locator('button[data-intent="generate_handoff"]').click()
                p.locator('[data-testid="open-handoff"]').first.wait_for(state='visible')
                assert p.evaluate('window.__state.handoffCreates.length') == 0, 'next and card expansion never create handoff implicitly'
                p.locator('[data-testid="open-handoff"]').first.click()
                panel = p.locator('[data-testid="continuity-handoff"]').first
                expect(panel).to_be_visible()
                assert p.evaluate('window.__state.handoffCreates.length') == 0, 'ContinuityHandoff mounted with autoLoad=false'
                panel.get_by_role('button', name='生成交接', exact=True).click()
                p.wait_for_function('window.__state.handoffCreates.length === 1')
                assert p.evaluate('window.__state.handoffCreates[0].taskKey.taskId') == 'T1'
                assert p.evaluate('window.__state.appendCalls.length') == 1

                # 7. Anonymous-style failure code surfaced, draft kept, manual retry recovers.
                p.evaluate("window.__state.failNext = true; window.__state.failCode = 'SESSION_REQUIRED'")
                p.get_by_label('项目操作指令').fill('检查本地 Agent 成果')
                p.get_by_label('项目操作指令').press('Enter')
                expect(p.locator('[data-testid="project-action-error"]')).to_be_visible()
                assert 'SESSION_REQUIRED' in p.locator('[data-testid="project-action-error"]').inner_text()
                expect(p.get_by_label('项目操作指令')).to_have_value('检查本地 Agent 成果')

                # No horizontal overflow from project action section at target viewport.
                p.evaluate('window.__state.failNext = false')
                sec = p.locator('section.project-actions').first.bounding_box()
                assert sec is not None and sec['width'] <= width + 1, f'section overflow at {width}: {sec}'
                assert not errors, f'page errors at {width}: {errors}'

                # 8. English entry labels and Enter-to-send for English free text.
                p.evaluate("(opts) => window.__mount(opts)", {'lang': 'en', 'freshDrafts': True})
                p.get_by_role('button', name='Project operation', exact=True).click()
                for label in ['Continue', 'Check local agent results', 'View blockers', 'Generate handoff', 'Recent PRs']:
                    expect(p.get_by_role('button', name=label, exact=True)).to_be_visible()
                en_cmd = p.get_by_label('Project operation command')
                en_cmd.fill('show blockers')
                en_cmd.press('Enter')
                p.wait_for_function("window.__state.nextCalls.some(x => x.intent && x.intent.text === 'show blockers')")
                assert p.evaluate('window.__state.appendCalls.length') == 0
                p.close()
        finally:
            b.close()

print('C07 browser scenarios PASS at 1280 and 390')
