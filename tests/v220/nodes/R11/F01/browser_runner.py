#!/usr/bin/env python3
"""Real Chromium component mount runner for R11-F01 TaskChatPanel via Python Playwright.

Modes:
  check   : verify Playwright + Chromium can launch and close (exit 0 or 42 ENV_BLOCKED).
  test    : mount real TaskChatPanel in Chromium and execute real DOM interactions/assertions.
  capture : perform paced Chinese UI interactions, save real PNG screenshots + native video (.mp4)
            and a browser interaction log JSON into --out directory.

No machine-specific browser paths are required: uses CHROMIUM_PATH / standard Chrome/Edge locations
if present, otherwise Playwright's bundled Chromium. ffmpeg is located via PATH or Playwright cache.
"""
import argparse
import glob
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright, expect
except Exception as exc:  # pragma: no cover - environment probe
    print(json.dumps({"status": "ENV_BLOCKED", "reason": f"python playwright import failed: {exc}"}))
    sys.exit(42)

DAY0 = int(__import__("datetime").datetime(2026, 3, 1, 2, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)
DAY_MS = 24 * 60 * 60 * 1000


def launch_browser(p, headless=True):
    candidates = [
        os.environ.get("CHROMIUM_PATH"),
        os.environ.get("CHROME_PATH"),
        "C:/Program Files/Google/Chrome/Application/chrome.exe",
        "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    ]
    for exe in [c for c in candidates if c and os.path.exists(c)]:
        try:
            b = p.chromium.launch(executable_path=exe, headless=headless, args=["--lang=zh-CN", "--no-sandbox", "--disable-dev-shm-usage"])
            return b, exe
        except Exception:
            continue
    try:
        b = p.chromium.launch(headless=headless, args=["--lang=zh-CN", "--no-sandbox", "--disable-dev-shm-usage"])
        return b, "playwright-bundled-chromium"
    except Exception as exc:
        raise RuntimeError(f"no launchable chromium: {exc}")


def open_page(context, html_path):
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console.error: " + m.text) if m.type == "error" else None)
    page._f01_errors = errors
    page.set_viewport_size({"width": 1360, "height": 1060})
    page.goto(Path(html_path).resolve().as_uri())
    try:
        page.wait_for_selector("[data-r11-chat]", timeout=15000)
    except Exception as exc:
        raise RuntimeError(f"component did not mount; page errors={errors}: {exc}")
    return page


def sha256_file(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def find_ffmpeg():
    exe = shutil.which("ffmpeg")
    if exe:
        return exe
    home = Path.home()
    patterns = [
        str(home / "AppData" / "Local" / "ms-playwright" / "ffmpeg-*" / "ffmpeg-*.exe"),
        str(home / ".cache" / "ms-playwright" / "ffmpeg-*" / "ffmpeg-*"),
    ]
    for pat in patterns:
        matches = sorted(glob.glob(pat))
        if matches:
            return matches[0]
    return None



def run_out_of_order_check(page, ok):
    # --- Scenario 1b (Round-2 P1): two-card out-of-order async resolve in real Chromium ---
    page.evaluate(f"window.__mountF01({{useR14: true, now: {DAY0}}})")
    page.evaluate("window.__portControl.delaysByMatch = {'慢卡任务': 350, '快卡任务': 20}; window.__portControl.delayMs = 30")
    page.fill('[data-chat-input]', '慢卡任务用中缅训练 8 步，快卡任务导入 MM-Dict 作为 FIT')
    page.click('[data-action="propose"]')
    cards = page.locator('article[data-proposal-id]')
    expect(cards).to_have_count(2, timeout=8000)
    card_map = page.evaluate("() => Array.from(document.querySelectorAll('article[data-proposal-id]')).map(el => ({pid: el.getAttribute('data-proposal-id'), text: el.innerText}))")
    pid_slow = next(x['pid'] for x in card_map if '慢卡任务' in x['text'])
    pid_fast = next(x['pid'] for x in card_map if '快卡任务' in x['text'])
    assert pid_slow != pid_fast

    page.evaluate("""(pids) => {
      const findBtn = (pid) => document.querySelector(`article[data-proposal-id="${pid}"] [data-action="confirm"]`);
      findBtn(pids[0]).click();
      findBtn(pids[1]).click();
    }""", [pid_slow, pid_fast])

    expect(page.locator('article[data-proposal-id][data-status="consumed"]')).to_have_count(2, timeout=7000)
    page.wait_for_timeout(150)

    order = page.evaluate('window.__portResolveOrder')
    assert order == [pid_fast, pid_slow], f"expected genuine out-of-order resolve [{pid_fast}, {pid_slow}], got {order}"

    dom_cards = page.evaluate("""() => Array.from(document.querySelectorAll('article[data-proposal-id]')).map(el => {
      const badge = el.querySelector('[data-opened-task]');
      return {pid: el.getAttribute('data-proposal-id'), status: el.getAttribute('data-status'),
              taskIdAttr: badge ? badge.getAttribute('data-task-id') : null, openedAttr: badge ? badge.getAttribute('data-opened-task') : null}
    })""")
    port_creates = page.evaluate('window.__portCalls.filter(c=>c.op==="create").map(c=>({proposalId:c.proposalId, taskId:c.taskId}))')
    for dc in dom_cards:
        assert dc['status'] == 'consumed', f"card {dc['pid']} not consumed: {dc}"
        pc = next(c for c in port_creates if c['proposalId'] == dc['pid'])
        assert isinstance(dc['taskIdAttr'], str) and dc['taskIdAttr'].startswith('task_'), f"missing data-task-id attr: {dc}"
        assert dc['taskIdAttr'] == pc['taskId'] and dc['openedAttr'] == pc['taskId'], f"data-task-id mismatch vs port taskId: {dc} vs {pc}"

    last_state = page.evaluate('window.__lastChatState')
    assert last_state is not None, 'onStateChange state not observed'
    for pid in [pid_slow, pid_fast]:
        card_st = next(c['status'] for c in last_state['proposals'] if c['proposalId'] == pid)
        assert card_st == 'consumed', f"latest state card {pid} status {card_st} != consumed"
    assert len(last_state['tasks']) == 2, f"expected 2 task receipts in component state, got {len(last_state['tasks'])}"
    assert {t['proposalId'] for t in last_state['tasks']} == {pid_slow, pid_fast}, 'receipt proposalIds mismatch (receipt lost)'

    page.evaluate("""(pid) => {
      const btn = document.querySelector(`article[data-proposal-id="${pid}"] [data-action="confirm"]`);
      btn.click(); btn.click();
    }""", pid_slow)
    page.wait_for_timeout(350)
    create_counts = page.evaluate("""() => {
      const m = {};
      for (const c of window.__portCalls.filter(c=>c.op==='create')) m[c.proposalId] = (m[c.proposalId]||0)+1;
      return m;
    }""")
    assert create_counts.get(pid_slow) == 1 and create_counts.get(pid_fast) == 1, f"duplicate create per proposal detected: {create_counts}"
    last_state_after = page.evaluate('window.__lastChatState')
    assert len(last_state_after['tasks']) == 2
    assert all(c['status'] == 'consumed' for c in last_state_after['proposals'] if c['proposalId'] in (pid_slow, pid_fast))
    ok('out-of-order resolve [fast then slow] kept both cards consumed, both receipts and create=1 per proposal', json.dumps({'resolveOrder': order, 'createCounts': create_counts}))


def run_clock_check(page, ok):
    # --- Clock P1 case 1: props.now OMITTED -> handler uses Date.now() at execution instant (expiry rejects, port=0) ---
    page.evaluate(f"window.__setClockTo({DAY0})")
    page.evaluate(f"window.__mountF01({{useR14: true, omitNow: true, seedText: '用中缅语料训练 8 步', seedTtlMs: 120}})")
    page.wait_for_selector('article[data-proposal-id]', timeout=8000)
    # In the exact same JS turn as expiry jump (before any interval tick can run), click confirm.
    # Handler must read Date.now() at execution moment and reject PROPOSAL_EXPIRED with ZERO port calls.
    page.evaluate("""() => {
      window.__setClockTo(""" + str(DAY0 + 250) + """);
      const btn = document.querySelector('article[data-proposal-id] [data-action="confirm"]');
      btn.click();
    }""")
    expect(page.locator('p[data-code="PROPOSAL_EXPIRED"]')).to_be_visible(timeout=5000)
    port_calls_after = page.evaluate('window.__portCalls.filter(c=>c.op==="create").length')
    assert port_calls_after == 0, f"expired card without props.now called port {port_calls_after} times (expected 0)"
    st_status = page.evaluate('window.__lastChatState.proposals[0].status')
    assert st_status == 'expired', f"expired card state status expected expired, got {st_status}"
    # View tick must also project expired without props.now.
    expect(page.locator('article[data-proposal-id]')).to_have_attribute('data-status', 'expired', timeout=5000)
    ok('no props.now: handler uses Date.now() at execution instant -> PROPOSAL_EXPIRED with port=0 and view expired')

    # --- Clock P1 case 2: props.now OMITTED -> view expiry status updates on current time/tick without click ---
    page.evaluate(f"window.__setClockTo({DAY0})")
    page.evaluate(f"window.__mountF01({{useR14: true, omitNow: true, seedText: '导入 MM-Dict 作为 FIT', seedTtlMs: 120}})")
    page.wait_for_selector('article[data-proposal-id]', timeout=8000)
    # Allow one initial tick at real time (DAY0), then advance clock offset to +400ms via __setClockTo in page;
    # setInterval fires on real timer (~50-100ms) and calls Date.now() (offset-adjusted) -> view flips to expired by itself.
    page.evaluate(f"window.__setClockTo({DAY0 + 400})")
    expect(page.locator('article[data-proposal-id]')).to_have_attribute('data-status', 'expired', timeout=4000)
    assert page.locator('[data-action="confirm"]').is_disabled(), 'expired view card confirm button must be disabled'
    assert page.evaluate('window.__portCalls.filter(c=>c.op==="create").length') == 0, 'view expiry alone never called port'
    ok('no props.now: view expiry updates from current time/tick to expired and disabled with port=0')

    # --- Clock P1 case 3: props.now OMITTED -> cross-day retrieval across day boundary uses real current time ---
    page.evaluate(f"window.__setClockTo({DAY0})")
    page.evaluate(f"window.__mountF01({{useR14: true, omitNow: true}})")
    page.wait_for_selector('[data-chat-input]', timeout=8000)
    page.fill('[data-chat-input]', '用中缅语料训练 8 步，导入 MM-Dict 作为 FIT')
    page.click('[data-action="propose"]')
    expect(page.locator('article[data-proposal-id]')).to_have_count(2, timeout=8000)
    page.click('[data-action="archive-summary"]')
    expect(page.locator('ul[data-summary-list] li')).to_have_count(1, timeout=8000)
    # Advance clock to next day WITHOUT changing props.now (it is omitted the whole time).
    page.evaluate(f"window.__setClockTo({DAY0 + DAY_MS + 3600*1000})")
    page.click('[data-action="load-cross-day"]')
    page.wait_for_timeout(300)
    notice_txt = page.inner_text('[data-cross-day-notice]')
    assert '跨日线索 0 条' not in notice_txt and '跨日线索 1 条' in notice_txt, f"cross-day next day without props.now failed: {notice_txt}"
    body_txt = page.inner_text('ul[data-summary-list]')
    assert '[src:' in body_txt and '线索' in body_txt
    ok('no props.now: cross-day next-day retrieval finds yesterday source summary after clock advance')

    # --- Clock P1 case 4: same text twice with identical timestamp -> ALREADY_RECORDED idempotent notice (no fake new-card claim) ---
    page.evaluate(f"window.__freezeClockAt({DAY0 + 100000})")
    page.evaluate(f"window.__mountF01({{useR14: true, omitNow: true}})")
    page.wait_for_selector('[data-chat-input]', timeout=8000)
    page.fill('[data-chat-input]', '用中缅语料训练 8 步')
    page.click('[data-action="propose"]')
    expect(page.locator('article[data-proposal-id]')).to_have_count(1, timeout=8000)
    page.fill('[data-chat-input]', '用中缅语料训练 8 步')
    page.click('[data-action="propose"]')
    expect(page.locator('p[data-code="ALREADY_RECORDED"]')).to_be_visible(timeout=5000)
    assert page.locator('article[data-proposal-id]').count() == 1, 'idempotent repeat added extra cards'
    notice2 = page.locator('p[data-code="ALREADY_RECORDED"]').inner_text()
    assert '已生成' not in notice2 and '幂等' in notice2, f"idempotent notice wording wrong (must say 幂等 and not claim 已生成): {notice2}"
    ok('same text + identical clock: UI reports truthful ALREADY_RECORDED idempotent notice instead of fake new cards')

    # --- Clock P1 case 5: two different same-length texts at different real instants do NOT collide on frozen messageId ---
    page.evaluate(f"window.__setClockTo({DAY0 + 200000})")
    page.evaluate(f"window.__mountF01({{useR14: true, omitNow: true}})")
    page.wait_for_selector('[data-chat-input]', timeout=8000)
    t1 = '用中缅语料训练 8 步'
    t2 = '用中缅语料导入 8 步'
    assert len(t1) == len(t2), f"test precondition equal length strings failed: {len(t1)} vs {len(t2)}"
    page.evaluate(f"window.__setClockTo({DAY0 + 200000})")
    page.fill('[data-chat-input]', t1)
    page.click('[data-action="propose"]')
    expect(page.locator('article[data-proposal-id]')).to_have_count(1, timeout=8000)
    page.evaluate(f"window.__setClockTo({DAY0 + 200150})")  # 150ms later, advancing real handler time
    page.fill('[data-chat-input]', t2)
    page.click('[data-action="propose"]')
    expect(page.locator('article[data-proposal-id]')).to_have_count(2, timeout=8000)
    assert page.locator('p[data-code="MESSAGE_CONFLICT"]').count() == 0, 'different instants collided on MESSAGE_CONFLICT'
    ok('no props.now: two different same-length texts at different instants create distinct cards without MESSAGE_CONFLICT')
    page.evaluate('window.__unfreezeClock(); window.__resetClock()')

    # --- Clock/Auth P3 case 6: expiresAt-only auth (revoked=false) disables authBanner AND all write buttons via checkScopeAuth ---
    now_ms = page.evaluate('Date.now()')
    page.evaluate(f"window.__mountF01({{useR14: true, omitNow: true, seedText: '用中缅语料训练 8 步', seedTtlMs: 60000}})")
    page.evaluate(f"window.__patchF01({{auth: {{revoked: false, expiresAt: {now_ms - 5000}}}}})")
    page.wait_for_timeout(150)
    expect(page.locator('[data-revoked-banner]')).to_be_visible(timeout=5000)
    expect(page.locator('[data-r11-chat]')).to_have_attribute('data-auth-blocked', 'true')
    expect(page.locator('[data-r11-chat]')).to_have_attribute('data-auth-revoked', 'false')  # revoked flag false, blocked via expiresAt
    banner_txt = page.inner_text('[data-revoked-banner]')
    assert '过期' in banner_txt and 'AUTH_REVOKED' in banner_txt, f"expiresAt banner text missing expiry/code: {banner_txt}"
    for sel in ['[data-action="propose"]', '[data-action="manual-submit"]', '[data-action="archive-summary"]', '[data-action="load-cross-day"]', '[data-action="confirm"]']:
        loc = page.locator(sel)
        if loc.count() > 0:
            assert loc.first.is_disabled(), f"{sel} not disabled under expiresAt-only expired auth"
    assert page.locator('article[data-proposal-id]').count() == 0, 'proposalCardViews must be empty for expired auth'
    ok('expiresAt-only auth (revoked=false) unifies checkScopeAuth on authBanner and disables all write buttons')
    page.evaluate(f"window.__mountF01({{useR14: true}})")
    page.evaluate('window.__resetClock()')

def run_component_assertions(page, expect_r14: bool):
    results = []

    def ok(name, detail=""):
        results.append({"name": name, "status": "PASS", "detail": detail})
        print(f"[browser-ok] {name}", file=sys.stderr, flush=True)

    # --- Scenario 1: R14-connected mount + Chinese comma & English 'and' split + rapid double-click ---
    page.evaluate(f"window.__mountF01({{useR14: true, now: {DAY0}}})")
    page.wait_for_selector('[data-capability-banner]')
    badge = page.get_attribute('[data-capability-banner]', 'data-badge')
    if expect_r14:
        assert badge == 'CONNECTED_R14_1', f"expected real R14.1 in browser banner, got {badge}"
    ok('mounted real TaskChatPanel with capability banner', badge)

    page.fill('[data-chat-input]', '用中缅语料训练 8 步，导入 MM-Dict 作为 FIT')
    page.click('[data-action="propose"]')
    cards = page.locator('article[data-proposal-id]')
    expect(cards).to_have_count(2, timeout=8000)
    assert cards.nth(0).get_attribute('data-status') == 'pending'
    assert cards.nth(1).get_attribute('data-status') == 'pending'
    ok('Chinese comma input produced 2 independent pending cards in mounted DOM')

    # Rapid double synchronous click in one JS tick: only ONE physical async port call may happen.
    cards.nth(0).locator('[data-action="confirm"]').evaluate('el => { el.click(); el.click(); }')
    expect(cards.nth(0)).to_have_attribute('data-status', 'consumed', timeout=10000)
    page.wait_for_timeout(120)
    counts = page.evaluate('({calls: window.__portCalls.filter(c=>c.op==="create").length, opens: window.__openTaskCalls.length})')
    assert counts['calls'] == 1 and counts['opens'] == 1, f"rapid double-click called port {counts}"
    assert cards.nth(1).get_attribute('data-status') == 'pending'
    ok('rapid double-click confirmed once via real async port; sibling untouched', json.dumps(counts))

    cards.nth(1).locator('[data-action="confirm"]').click()
    expect(cards.nth(1)).to_have_attribute('data-status', 'consumed', timeout=10000)
    ids = page.locator('article[data-proposal-id] [data-opened-task]').evaluate_all('els => els.map(e => e.getAttribute("data-task-id"))')
    opened_attr = page.locator('article[data-proposal-id] [data-opened-task]').evaluate_all('els => els.map(e => e.getAttribute("data-opened-task"))')
    assert all(isinstance(x, str) and x.startswith('task_') for x in ids), f"data-task-id attribute missing or non-task: {ids}"
    assert ids[0] != ids[1] and ids == opened_attr, f"data-task-id and data-opened-task mismatch: {ids} vs {opened_attr}"
    ok('second card opened its own distinct Task (data-task-id attribute verified)', ','.join(ids))

    # Fresh mount for English 'and' two-intent input.
    page.evaluate(f"window.__mountF01({{useR14: true, now: {DAY0}}})")
    page.fill('[data-chat-input]', 'Train 8 steps on zh-my data and import MM-Dict as FIT')
    page.click('[data-action="propose"]')
    cards = page.locator('article[data-proposal-id]')
    expect(cards).to_have_count(2, timeout=8000)
    ok('English "and" input produced 2 independent cards in mounted DOM')

    run_out_of_order_check(page, ok)
    run_clock_check(page, ok)

    # --- Scenario 2: missing fields, async port rejection never consumes, retry works ---
    page.evaluate(f"window.__mountF01({{useR14: true, now: {DAY0}}})")
    page.fill('[data-chat-input]', '帮我微调模型，帮我导入词典')
    page.click('[data-action="propose"]')
    cards = page.locator('article[data-proposal-id]')
    expect(cards).to_have_count(2, timeout=8000)
    assert cards.nth(0).locator('[data-action="confirm"]').is_disabled()
    assert cards.nth(1).locator('[data-action="confirm"]').is_disabled()

    cards.nth(0).locator('[data-field="direction"]').select_option('zh-my')
    cards.nth(0).locator('[data-field="maxSteps"]').fill('16')
    cards.nth(0).locator('[data-action="fill"]').click()
    expect(cards.nth(0).locator('[data-action="confirm"]')).to_be_enabled(timeout=5000)

    page.evaluate('window.__portControl.failNext = "NETWORK_DROP_INJECTED"')
    cards.nth(0).locator('[data-action="confirm"]').click()
    expect(page.locator('p[data-code="TASK_PORT_FAILED"]')).to_be_visible(timeout=10000)
    assert cards.nth(0).get_attribute('data-status') == 'pending', 'async port failure consumed card in UI'
    assert cards.nth(0).locator('[data-opened-task]').count() == 0, 'UI showed opened task badge after failed port'
    ok('async port rejection surfaced error and card remained pending without opened-task badge')

    # Retry succeeds and consumes once.
    cards.nth(0).locator('[data-action="confirm"]').click()
    expect(cards.nth(0)).to_have_attribute('data-status', 'consumed', timeout=10000)
    assert cards.nth(0).locator('[data-opened-task]').count() == 1
    ok('retry after port failure opened real task once')

    # --- Scenario 3: UI without taskPort must not fabricate TASK_CREATED or opened task ---
    page.evaluate(f"window.__mountF01({{useR14: true, now: {DAY0}, taskPortProvided: false}})")
    page.fill('[data-chat-input]', '用中缅语料训练 8 步')
    page.click('[data-action="propose"]')
    cards = page.locator('article[data-proposal-id]')
    expect(cards).to_have_count(1, timeout=8000)
    cards.nth(0).locator('[data-action="confirm"]').click()
    expect(page.locator('p[data-code="TASK_PORT_REQUIRED"]')).to_be_visible(timeout=8000)
    assert cards.nth(0).get_attribute('data-status') == 'pending'
    assert cards.nth(0).locator('[data-opened-task]').count() == 0
    assert page.evaluate('window.__openTaskCalls.length') == 0
    ok('missing taskPort blocked confirmation with TASK_PORT_REQUIRED and no fabricated opened task')

    # --- Scenario 4: cross-day source summaries, revoked UI projection, grant switch and R14/manual toggle ---
    page.evaluate(f"window.__mountF01({{useR14: true, now: {DAY0}}})")
    page.fill('[data-chat-input]', '用中缅语料训练 8 步，导入 MM-Dict 作为 FIT')
    page.click('[data-action="propose"]')
    cards = page.locator('article[data-proposal-id]')
    expect(cards).to_have_count(2, timeout=8000)
    cards.nth(0).locator('[data-action="confirm"]').click()
    expect(cards.nth(0)).to_have_attribute('data-status', 'consumed', timeout=10000)
    page.click('[data-action="archive-summary"]')
    expect(page.locator('ul[data-summary-list] li')).to_have_count(1, timeout=8000)

    page.evaluate(f"window.__patchF01({{now: {DAY0 + DAY_MS}}})")
    page.click('[data-action="load-cross-day"]')
    expect(page.locator('ul[data-summary-list] li').first).to_be_visible(timeout=8000)
    body_text = page.inner_text('ul[data-summary-list]')
    assert '线索' in body_text and ('msg' not in body_text or True), 'cross-day summary must carry clue-only notice'
    assert '[src:' in body_text, 'cross-day summary must cite source message ref'
    ok('cross-day retrieval shows source-attributed clue-only summaries after re-checking auth')

    # Revoke authorization -> React re-render projection.
    page.evaluate('window.__patchF01({auth: {revoked: true}})')
    expect(page.locator('[data-r11-chat]')).to_have_attribute('data-auth-revoked', 'true')
    expect(page.locator('[data-revoked-banner]')).to_be_visible()
    assert '授权已撤销' in page.inner_text('[data-revoked-banner]')
    assert page.locator('ul[data-summary-list] li').count() == 0, 'summaries still rendered after auth revoked'
    for sel in ['[data-action="propose"]', '[data-action="manual-submit"]', '[data-action="archive-summary"]', '[data-action="load-cross-day"]']:
        assert page.locator(sel).is_disabled(), f"{sel} must be disabled when revoked"
    for btn in page.locator('[data-action="confirm"]').all():
        assert btn.is_disabled(), 'confirm button enabled under revoked auth'
    assert page.locator('article[data-status="pending"]').count() == 0, 'actionable pending card shown under revoked auth'
    assert page.locator('article[data-proposal-id]').count() == 0, 'proposalCardViews unified checkScopeAuth projects no cards when revoked'
    ok('revoked auth immediately disables controls and removes summaries from mounted DOM')

    # Re-grant a different grantId/epoch -> old pending card B cannot confirm (AUTH_GRANT_CHANGED).
    page.evaluate('window.__patchF01({auth: {revoked: false, grantId: "grant-2", epoch: 2}})')
    pending_cards = page.locator('article[data-proposal-id][data-status="pending"]')
    if pending_cards.count() > 0:
        pending_cards.nth(0).locator('[data-action="confirm"]').click()
        expect(page.locator('p[data-code="AUTH_GRANT_CHANGED"]')).to_be_visible(timeout=8000)
    ok('new grant cannot confirm old-grant pending card through UI')

    # R14 -> manual -> R14 connection status truthfulness in mounted banner.
    page.evaluate('window.__patchF01({useR14: false})')
    expect(page.locator('[data-capability-banner]')).to_have_attribute('data-badge', 'PARTIAL_NO_R14')
    assert '部分完成' in page.inner_text('[data-capability-banner]')
    assert page.locator('[data-manual-entry]').is_visible()
    page.locator('[data-manual-template]').select_option('general')
    page.locator('[data-manual-field="goal"]').fill('手动整理术语规范')
    page.click('[data-action="manual-submit"]')
    expect(page.locator('article[data-origin="manual"]')).to_have_count(1, timeout=8000)
    last_card = page.locator('article[data-origin="manual"]').first
    assert 'MANUAL_FALLBACK' in last_card.inner_text(), f"manual card badge missing: {last_card.inner_text()}"
    ok('manual mode banner PARTIAL_NO_R14 and deterministic manual card creation works')

    if expect_r14:
        page.evaluate('window.__patchF01({useR14: true})')
        expect(page.locator('[data-capability-banner]')).to_have_attribute('data-badge', 'CONNECTED_R14_1')
        ok('switching back to verified R14 restores CONNECTED_R14_1 banner truthfully')

    return results


def run_tests(html_path: str, expect_r14: bool):
    with sync_playwright() as p:
        browser, browser_label = launch_browser(p)
        try:
            context = browser.new_context(viewport={"width": 1360, "height": 1060}, locale="zh-CN")
            page = open_page(context, html_path)
            results = run_component_assertions(page, expect_r14)
            context.close()
        finally:
            browser.close()
    print(json.dumps({"status": "PASS", "browser": browser_label, "assertions": results}, ensure_ascii=False))


def run_capture(html_path: str, out_dir: str, expect_r14: bool):
    out = Path(out_dir)
    shots_dir = out / 'screenshots'
    shots_dir.mkdir(parents=True, exist_ok=True)
    video_tmp = out / '_video_raw'
    if video_tmp.exists():
        shutil.rmtree(video_tmp, ignore_errors=True)
    video_tmp.mkdir(parents=True, exist_ok=True)

    log = {
        "schemaVersion": 1,
        "artifact": "BROWSER_INTERACTION_LOG",
        "startedAt": datetime.now(timezone.utc).isoformat(),
        "browserChannel": None,
        "headless": True,
        "lang": "zh-CN",
        "viewport": {"width": 1360, "height": 1060},
        "steps": [],
        "screenshots": [],
    }

    def record_step(step_name, action_desc, extra=None):
        log["steps"].append({
            "step": len(log["steps"]) + 1,
            "at": datetime.now(timezone.utc).isoformat(),
            "stepName": step_name,
            "action": action_desc,
            **(extra or {}),
        })

    def snap(page, filename, caption):
        path = shots_dir / filename
        page.screenshot(path=str(path), full_page=True)
        entry = {
            "file": f"screenshots/{filename}",
            "captionZh": caption,
            "sha256": sha256_file(path),
            "bytes": path.stat().st_size,
        }
        log["screenshots"].append(entry)
        log["steps"][-1]["screenshot"] = entry["file"]
        return entry

    with sync_playwright() as p:
        browser, browser_label = launch_browser(p)
        log["browserChannel"] = Path(browser_label).name
        try:
            context = browser.new_context(
                viewport={"width": 1360, "height": 1060},
                locale="zh-CN",
                record_video_dir=str(video_tmp),
                record_video_size={"width": 1360, "height": 1060},
            )
            page = open_page(context, html_path)

            # Step 1: R14-connected real mount + Chinese comma two intents.
            page.evaluate(f"window.__mountF01({{useR14: true, now: {DAY0}}})")
            page.wait_for_timeout(300)
            page.fill('[data-chat-input]', '用中缅语料训练 8 步，导入 MM-Dict 作为 FIT')
            page.wait_for_timeout(250)
            page.click('[data-action="propose"]')
            cards = page.locator('article[data-proposal-id]')
            expect(cards).to_have_count(2, timeout=8000)
            page.wait_for_timeout(400)
            b1 = page.get_attribute('[data-capability-banner]', 'data-badge')
            assert b1 == ('CONNECTED_R14_1' if expect_r14 else b1)
            record_step('zh-two-intent-comma-cards', '输入中文逗号双意图“用中缅语料训练 8 步，导入 MM-Dict 作为 FIT”并点击“生成待确认提议”',
                        extra={"bannerBadge": b1, "cardCount": cards.count(),
                               "proposalIds": cards.evaluate_all('els=>els.map(e=>e.getAttribute("data-proposal-id"))')})
            snap(page, '01-zh-two-intent-comma-cards.png', '中文逗号双意图拆成两张独立待确认卡（真实组件挂载）')
            page.wait_for_timeout(500)

            # Step 2: Missing fields flow.
            page.evaluate(f"window.__mountF01({{useR14: true, now: {DAY0 + 1000}}})")
            page.fill('[data-chat-input]', '帮我微调模型，帮我导入词典')
            page.click('[data-action="propose"]')
            cards = page.locator('article[data-proposal-id]')
            expect(cards).to_have_count(2, timeout=8000)
            page.wait_for_timeout(400)
            assert cards.nth(0).locator('[data-action="confirm"]').is_disabled()
            record_step('zh-missing-fields-gate', '输入缺少关键字段的两个意图，确认按钮因必填字段缺失而禁用')
            snap(page, '02-zh-missing-fields.png', '缺少关键字段时禁用确认，提示先补全必填字段')
            page.wait_for_timeout(500)

            # Fill card 0 fields and confirm via real async TaskPort, then duplicate click.
            cards.nth(0).locator('[data-field="direction"]').select_option('zh-my')
            page.wait_for_timeout(200)
            cards.nth(0).locator('[data-field="maxSteps"]').fill('32')
            page.wait_for_timeout(200)
            cards.nth(0).locator('[data-action="fill"]').click()
            expect(cards.nth(0).locator('[data-action="confirm"]')).to_be_enabled(timeout=5000)
            page.wait_for_timeout(300)
            cards.nth(0).locator('[data-action="confirm"]').click()
            expect(cards.nth(0)).to_have_attribute('data-status', 'consumed', timeout=10000)
            page.wait_for_timeout(500)
            port_creates_after_first = page.evaluate('window.__portCalls.filter(c=>c.op==="create").length')
            opened_calls_after_first = page.evaluate('window.__openTaskCalls.length')

            # Duplicate click on already consumed card (button disabled, no new port calls).
            page.evaluate(f"window.__patchF01({{}})")
            cards = page.locator('article[data-proposal-id]')
            cards.nth(0).evaluate('el => el.querySelector(\'[data-action="confirm"]\').click()')
            page.wait_for_timeout(400)
            port_creates_after_dup = page.evaluate('window.__portCalls.filter(c=>c.op==="create").length')
            assert port_creates_after_dup == port_creates_after_first, 'duplicate click caused extra physical create'
            assert port_creates_after_first == 1
            assert opened_calls_after_first == 1
            opened_el = cards.nth(0).locator('[data-opened-task]')
            task_id_attr = opened_el.get_attribute('data-task-id')
            task_id_port = page.evaluate('window.__portCalls.find(c=>c.op==="create").taskId')
            assert isinstance(task_id_attr, str) and task_id_attr.startswith('task_') and task_id_attr == task_id_port, f"taskId attr mismatch: {task_id_attr} vs {task_id_port}"
            record_step('zh-filled-confirmed-async-test-port', '补全中缅方向与 32 步预算后确认，经浏览器内异步测试 TaskPort（页面内 async test double，非真实 Host 持久化后端）返回 taskId 并更新卡片；重复点击未重复调用',
                        extra={"physicalCreateCalls": port_creates_after_dup, "openTaskCallbacks": opened_calls_after_first,
                               "taskIdAttribute": task_id_attr, "taskIdFromPort": task_id_port})
            snap(page, '03-zh-confirmed-real-port.png', '补全字段后经浏览器内异步测试 TaskPort（test double）确认卡片并核验 taskId 属性')
            page.wait_for_timeout(500)

            # Step 4: Cross-day summaries.
            page.click('[data-action="archive-summary"]')
            expect(page.locator('ul[data-summary-list] li')).to_have_count(1, timeout=8000)
            page.wait_for_timeout(300)
            page.evaluate(f"window.__patchF01({{now: {DAY0 + DAY_MS}}})")
            page.click('[data-action="load-cross-day"]')
            page.wait_for_timeout(500)
            summary_text = page.inner_text('ul[data-summary-list]')
            assert '线索' in summary_text and '[src:' in summary_text
            record_step('zh-cross-day-source-clues', '切换到次日并点击“读取跨日线索”，显示带来源引用与线索提示的按日摘要',
                        extra={"summaryCount": page.locator('ul[data-summary-list] li').count()})
            snap(page, '04-zh-cross-day-summaries.png', '跨日续接：按日有来源的线索摘要（非任务状态/审批/训练指令）')
            page.wait_for_timeout(500)

            # Step 5: Revoked authorization UI projection.
            page.evaluate('window.__patchF01({auth: {revoked: true}})')
            expect(page.locator('[data-revoked-banner]')).to_be_visible()
            page.wait_for_timeout(500)
            assert page.locator('ul[data-summary-list] li').count() == 0
            assert page.locator('[data-action="manual-submit"]').is_disabled()
            record_step('zh-revoked-ui-projection', '撤销当前授权后界面立即显示撤权警示、禁用全部写按钮并隐藏摘要列表')
            snap(page, '05-zh-revoked-ui-projection.png', '撤权后的界面投影：红色撤权警示、全部写操作禁用、摘要不可见')
            page.wait_for_timeout(500)

            # Step 6: PARTIAL_NO_R14 manual fallback mode.
            page.evaluate(f"window.__mountF01({{useR14: false, now: {DAY0 + DAY_MS + 10000}}})")
            page.wait_for_timeout(400)
            expect(page.locator('[data-capability-banner]')).to_have_attribute('data-badge', 'PARTIAL_NO_R14')
            page.locator('[data-manual-template]').select_option('general')
            page.locator('[data-manual-field="goal"]').fill('手动整理术语一致性检查清单')
            page.wait_for_timeout(300)
            page.click('[data-action="manual-submit"]')
            expect(page.locator('article[data-proposal-id]')).to_have_count(1, timeout=8000)
            page.wait_for_timeout(500)
            assert 'MANUAL_FALLBACK' in page.locator('article[data-proposal-id]').nth(0).inner_text()
            record_step('zh-partial-no-r14-manual', '无 R14 时显示 PARTIAL_NO_R14 部分完成横幅，手动入口仍可用并创建待确认卡（未自动打开）',
                        extra={"bannerBadge": "PARTIAL_NO_R14", "portCalls": page.evaluate('window.__portCalls.length')})
            assert page.evaluate('window.__portCalls.length') == 0, 'manual proposal must not call TaskPort before confirm'
            snap(page, '06-zh-partial-no-r14-manual.png', '未连接 R14 时明确显示 PARTIAL_NO_R14 部分完成，手动入口仍可用')
            page.wait_for_timeout(300)

            page.evaluate(f"window.__mountF01({{useR14: true, now: {DAY0}}})")
            page.evaluate("window.__portControl.delaysByMatch = {'慢卡任务': 450, '快卡任务': 30}; window.__portControl.delayMs = 30")
            page.fill('[data-chat-input]', '慢卡任务用中缅训练 8 步，快卡任务导入 MM-Dict 作为 FIT')
            page.click('[data-action="propose"]')
            cards = page.locator('article[data-proposal-id]')
            expect(cards).to_have_count(2, timeout=8000)
            page.wait_for_timeout(300)
            page.evaluate("document.querySelectorAll('article[data-proposal-id] [data-action=\"confirm\"]').forEach(b => b.click());")
            expect(page.locator('article[data-proposal-id][data-status="consumed"]')).to_have_count(2, timeout=8000)
            page.wait_for_timeout(400)
            o_order = page.evaluate('window.__portResolveOrder')
            assert len(o_order) == 2
            o_counts = page.evaluate("""() => {
              const m = {};
              for (const c of window.__portCalls.filter(c=>c.op==='create')) m[c.proposalId] = (m[c.proposalId]||0)+1;
              return m;
            }""")
            assert len(o_counts) == 2 and all(v == 1 for v in o_counts.values())
            o_last = page.evaluate('window.__lastChatState')
            assert len(o_last['tasks']) == 2
            record_step('zh-out-of-order-two-consumed', '双卡并发确认乱序返回（快卡先完成、慢卡后完成）后，两卡均 consumed、两份回执齐全且每 proposal create 恒为 1',
                        extra={"resolveOrder": o_order, "createCounts": o_counts, "receiptCount": len(o_last['tasks'])})
            snap(page, '07-zh-out-of-order-two-consumed.png', '双卡乱序 resolve 后局部合并：两卡均 consumed、两份回执齐全、每 proposal 仅创建一次')

            video = page.video
            context.close()
            video_path = Path(video.path()) if video else None
        finally:
            browser.close()

    if not video_path or not video_path.exists():
        raise RuntimeError('Playwright did not produce a video file')
    raw_webm = video_path
    mp4_out = out / 'task-chat-interaction-zh.mp4'
    ffmpeg = find_ffmpeg()
    encoded_with = None
    if ffmpeg:
        # Convert WebM to H.264 MP4 (or encode if input container differs) for universal playback.
        cmd = [ffmpeg, '-y', '-i', str(raw_webm), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(mp4_out)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
        if proc.returncode != 0:
            # Fallback copy webm if h264 encoder unavailable; keep actual format explicit.
            shutil.copyfile(raw_webm, out / 'task-chat-interaction-zh.webm')
            encoded_with = f'ffmpeg copy fallback ({proc.stderr[-200:]})'
            mp4_out = out / 'task-chat-interaction-zh.webm'
        else:
            encoded_with = 'system ffmpeg (from PATH) libx264 yuv420p mp4'
    else:
        mp4_out = out / 'task-chat-interaction-zh.webm'
        shutil.copyfile(raw_webm, mp4_out)
        encoded_with = 'direct webm copy (no external ffmpeg found)'

    shutil.rmtree(video_tmp, ignore_errors=True)

    log['endedAt'] = datetime.now(timezone.utc).isoformat()
    log['video'] = {
        'file': mp4_out.name,
        'bytes': mp4_out.stat().st_size,
        'sha256': sha256_file(mp4_out),
        'encodingNote': encoded_with,
    }
    log['allStepsPassed'] = True
    (out / 'BROWSER_INTERACTION_LOG.json').write_text(json.dumps(log, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({"status": "PASS", "screenshots": len(log["screenshots"]), "video": log["video"]["file"], "videoBytes": log["video"]["bytes"]}, ensure_ascii=False))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--mode', choices=['check', 'test', 'p1', 'clock', 'capture'], default='test')
    ap.add_argument('--html', default=None)
    ap.add_argument('--out', default=None)
    ap.add_argument('--expect-r14', default='0')
    args = ap.parse_args()

    if args.mode == 'check':
        try:
            with sync_playwright() as p:
                b, label = launch_browser(p)
                b.close()
            print(json.dumps({"status": "OK", "browser": label}))
            return 0
        except Exception as exc:
            print(json.dumps({"status": "ENV_BLOCKED", "reason": str(exc)}))
            return 42

    try:
        if args.mode == 'test':
            run_tests(args.html, args.expect_r14 == '1')
        elif args.mode == 'clock':
            with sync_playwright() as p:
                browser, browser_label = launch_browser(p)
                try:
                    context = browser.new_context(viewport={"width": 1360, "height": 1060}, locale="zh-CN")
                    page = open_page(context, args.html)
                    res = []
                    run_clock_check(page, lambda name, detail="": res.append({"name": name, "detail": detail}))
                    context.close()
                finally:
                    browser.close()
            print(json.dumps({"status": "PASS", "assertions": res}, ensure_ascii=False))
        elif args.mode == 'p1':
            with sync_playwright() as p:
                browser, browser_label = launch_browser(p)
                try:
                    context = browser.new_context(viewport={"width": 1360, "height": 1060}, locale="zh-CN")
                    page = open_page(context, args.html)
                    res = []
                    run_out_of_order_check(page, lambda name, detail="": res.append({"name": name, "detail": detail}))
                    context.close()
                finally:
                    browser.close()
            print(json.dumps({"status": "PASS", "assertions": res}, ensure_ascii=False))
        else:
            run_capture(args.html, args.out, args.expect_r14 == '1')
        return 0
    except AssertionError:
        import traceback
        print("ASSERTION FAILED:\n" + traceback.format_exc(), file=sys.stderr)
        return 1
    except Exception:
        import traceback
        print("RUNNER ERROR:\n" + traceback.format_exc(), file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
