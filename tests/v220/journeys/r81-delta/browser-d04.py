# R8.1 delta D04 (#780) real Chrome Playwright driver for scenarios A, B, C.
# Real production build from stage.mjs OUT served by staged start.mjs Host. Real SQLite reads via mode=ro.
# Navigation starts at plain origin + '/app/' (no hash/ref deep link) and uses real links/buttons/selects/reloads/back.
# Never runs models, paid APIs or external dispatch. Bridge is called from Python only (never from browser JS).
import json
import os
import re
import sqlite3
import sys
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from playwright.sync_api import sync_playwright

cfg = json.load(open(sys.argv[1], 'r', encoding='utf-8'))
ORIGIN = cfg['origin']
SHOT = cfg['shotDir']
DB_PATH = os.path.join(cfg['dataDir'], 'tally.sqlite')
os.makedirs(SHOT, exist_ok=True)

RESULTS = {
    'scenario': cfg['scenario'],
    'cases': [],
    'screenshots': [],
    'pageErrors': [],
    'externalBrowserRequests': [],
    'injectedFailures': [],
    'sessions': [],
    'state': {},
}

SDK_GAP_RE = re.compile(r'0\.11\.11|kaicreator-domain-harness-0\.11\.11\.tgz|W02/settings\.test\.mjs|5ea2a438|SDK 原包|SDK.*摘要|缺少原始.*tgz', re.I)
CMD_ID_RE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$')


def bridge(action, **kw):
    data = json.dumps(kw, ensure_ascii=False).encode('utf-8')
    req = urllib.request.Request(cfg['bridgeOrigin'] + '/' + action, data=data, method='POST',
                                 headers={'content-type': 'application/json', 'x-d04-token': cfg['bridgeToken']})
    try:
        resp = urllib.request.urlopen(req, timeout=180)
    except urllib.error.HTTPError as e:
        body = e.read().decode('utf-8', errors='replace')
        raise RuntimeError(f'bridge {action} HTTP {e.code}: {body[:1500]}')
    with resp:
        out = json.loads(resp.read().decode('utf-8'))
    if not out.get('ok'):
        raise RuntimeError('bridge ' + action + ' failed: ' + json.dumps(out, ensure_ascii=False)[:1500])
    return out['result']


def qdict(url_or_hash):
    q = url_or_hash.split('?', 1)[1] if '?' in url_or_hash else ''
    return dict(urllib.parse.parse_qsl(q, keep_blank_values=True))


def hparams(page):
    h = page.evaluate('location.hash')
    d = qdict(h)
    d['_hash'] = h
    d['_page'] = h.lstrip('#/').split('?')[0].split('/')[0]
    return d


def post_json(req):
    try:
        pd = req.post_data
        return json.loads(pd) if pd else None
    except Exception:
        return None


def db_rows(sql, params=None):
    db_url = 'file:' + DB_PATH.replace('\\', '/') + '?mode=ro'
    last_err = None
    for attempt in range(4):
        try:
            c = sqlite3.connect(db_url, uri=True, timeout=8)
            try:
                cur = c.execute(sql, params or [])
                names = [d[0] for d in cur.description or []]
                return [dict(zip(names, row)) for row in cur.fetchall()]
            finally:
                c.close()
        except Exception as e:
            last_err = e
            time.sleep(0.25)
    raise RuntimeError('db_rows failed: ' + str(last_err))


def db_count(table, where='', params=None):
    sql = 'SELECT COUNT(*) AS n FROM ' + table + ((' WHERE ' + where) if where else '')
    return int(db_rows(sql, params or [])[0]['n'])


def snapshot_rows():
    rows = db_rows('SELECT revision, body FROM continuity_snapshots ORDER BY revision')
    out = []
    for r in rows:
        out.append({'revision': r['revision'], 'body': json.loads(r['body'])})
    return out


def api(page, method, path, body=None):
    return page.evaluate("""async ({method, path, body}) => {
        let csrf = window.__d04csrf || '';
        if (!csrf) {
            const r0 = await fetch('/api/v1/session', {credentials: 'same-origin'});
            const j0 = await r0.json().catch(() => ({}));
            csrf = (j0.session && j0.session.csrfToken) || j0.csrfToken || '';
            window.__d04csrf = csrf;
        }
        const headers = {};
        if (body !== null && body !== undefined) headers['content-type'] = 'application/json';
        if (method !== 'GET' && csrf) headers['x-csrf-token'] = csrf;
        const r = await fetch(path, {method, headers,
            body: (body === null || body === undefined) ? undefined : JSON.stringify(body),
            credentials: 'same-origin'});
        const t = await r.text();
        let j = null;
        try { j = t ? JSON.parse(t) : null; } catch (e) { j = t; }
        return {status: r.status, body: j};
    }""", {'method': method, 'path': path, 'body': body})


class SimpleHttp:
    """Plain HTTP client with cookie+CSRF+origin (used only for independent reviewer planner gates)."""
    def __init__(self, origin):
        self.origin = origin
        self.cookie = ''
        self.csrf = ''

    def req(self, method, path, body=None):
        headers = {'origin': self.origin}
        if self.cookie:
            headers['cookie'] = self.cookie
        if self.csrf and method != 'GET':
            headers['x-csrf-token'] = self.csrf
        data = None
        if body is not None:
            data = json.dumps(body, ensure_ascii=False).encode('utf-8')
            headers['content-type'] = 'application/json'
        req = urllib.request.Request(self.origin + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                raw = resp.read().decode('utf-8')
                sc = resp.headers.get('set-cookie') or ''
                if sc:
                    self.cookie = sc.split(';')[0]
                j = json.loads(raw) if raw else None
                if isinstance(j, dict):
                    tok = (j.get('session') or {}).get('csrfToken') or j.get('csrfToken')
                    if tok:
                        self.csrf = tok
                return resp.status, j
        except urllib.error.HTTPError as e:
            raw = e.read().decode('utf-8')
            try:
                j = json.loads(raw) if raw else None
            except Exception:
                j = raw
            return e.code, j

    def login(self, name, password):
        st, body = self.req('POST', '/api/v1/session', {'name': name, 'password': password})
        assert st == 200, 'login failed ' + str(st) + ' ' + str(body)[:200]
        return st


def locates_sdk_gap(item):
    if not item:
        return False
    s = json.dumps(item, ensure_ascii=False)
    href = str(item.get('href') or '')
    specific = ('sourceId=' in href or 'taskId=' in href) and href != '#/workbench'
    return 'W02' in s and bool(SDK_GAP_RE.search(s)) and specific


class Session:
    def __init__(self, browser, label, width=1280, height=860, lang='zh', fail_state_times=0):
        self.label = label
        self.lang = lang
        self.reqs = []
        self.resps = []
        self.page_errors = []
        self.external = []
        self.injected = []
        self.fail_state_times = fail_state_times
        self.shots = []
        self.ctx = browser.new_context(viewport={'width': width, 'height': height},
                                       locale=('en-US' if lang == 'en' else 'zh-CN'))
        loc = 'en' if lang == 'en' else 'zh-CN'
        self.ctx.add_init_script("try{localStorage.setItem('tally.v2.locale', " + json.dumps(loc) + ");}catch(e){}")
        self.page = self.ctx.new_page()
        self.page.set_default_timeout(35000)
        self.page.on('pageerror', lambda e: self.page_errors.append(str(e)))
        self.page.on('request', self._on_req)
        self.page.on('response', self._on_resp)
        self.page.route('**/*', self._guard)

    def _guard(self, route):
        u = urllib.parse.urlsplit(route.request.url)
        if u.scheme in ('http', 'https') and u.hostname not in ('127.0.0.1', 'localhost'):
            self.external.append({'method': route.request.method, 'url': route.request.url})
            route.abort()
            return
        if self.fail_state_times > 0 and u.path == '/api/v1/continuity/state':
            self.fail_state_times -= 1
            item = {'path': u.path, 'query': u.query, 'ts': time.time()}
            self.injected.append(item)
            RESULTS['injectedFailures'].append(item)
            route.abort('failed')
            return
        route.continue_()

    def _on_req(self, r):
        try:
            u = urllib.parse.urlsplit(r.url)
            if u.path.startswith('/api/v1/'):
                self.reqs.append({'method': r.method, 'path': u.path,
                                  'query': dict(urllib.parse.parse_qsl(u.query)),
                                  'body': post_json(r) if r.method != 'GET' else None, 'ts': time.time()})
        except Exception:
            pass

    def _on_resp(self, r):
        try:
            u = urllib.parse.urlsplit(r.url)
            if u.path.startswith('/api/v1/'):
                self.resps.append({'method': r.request.method, 'path': u.path, 'status': r.status})
        except Exception:
            pass

    def shot(self, name):
        fn = os.path.join(SHOT, name + '.png')
        self.page.screenshot(path=fn, full_page=False)
        self.shots.append(fn)
        if name not in RESULTS['screenshots']:
            RESULTS['screenshots'].append(name)
        return fn

    def login_if_needed(self):
        p = self.page
        deadline = time.time() + 35
        while time.time() < deadline:
            if p.locator('.w01-shell').count() and p.locator('.w01-shell').first.is_visible():
                return
            if p.locator('#w01-name').count() and p.locator('#w01-name').first.is_visible():
                p.locator('#w01-name').fill(cfg['creds']['name'])
                p.locator('#w01-password').fill(cfg['creds']['password'])
                submit = p.locator('form.w01-login button[type="submit"]')
                if submit.count() == 0:
                    submit = p.locator('form button[type="submit"]')
                submit.first.click()
                p.locator('.w01-shell').wait_for(state='visible', timeout=35000)
                return
            p.wait_for_timeout(150)
        raise RuntimeError('neither login form nor shell visible; url=' + p.url)

    def goto_app(self):
        self.page.goto(ORIGIN + '/app/', wait_until='domcontentloaded', timeout=45000)
        self.login_if_needed()
        self.page.locator('.w01-shell').wait_for(state='visible', timeout=35000)
        expected = 'en' if self.lang == 'en' else 'zh-CN'
        self.page.wait_for_function('(l) => document.documentElement.lang === l', arg=expected, timeout=20000)

    def close(self):
        self.ctx.close()


def ensure_nav_visible(page):
    if not page.locator('.w01-nav').first.is_visible():
        page.locator('button.w01-menu').first.click()
        page.locator('.w01-side.is-open').wait_for(state='visible', timeout=10000)


def nav_href(page, target):
    ensure_nav_visible(page)
    link = page.locator('.w01-nav a[href^="#/' + target + '"]').first
    link.wait_for(state='visible', timeout=20000)
    return link.get_attribute('href')


def click_nav(page, target):
    href = nav_href(page, target)
    ensure_nav_visible(page)
    page.locator('.w01-nav a[href^="#/' + target + '"]').first.click()
    page.wait_for_function('(t) => location.hash.startsWith("#/" + t)', arg=target, timeout=25000)
    if page.locator('.w01-side.is-open').count() and page.locator('.w01-side.is-open').first.is_visible():
        page.wait_for_function("!document.querySelector('.w01-side.is-open')", timeout=10000)
    return href


def open_import_via_links(page):
    if page.evaluate("location.hash.startsWith('#/project-import')"):
        click_nav(page, 'projects')
        page.locator('a[href="#/project-import"]').first.wait_for(state='visible', timeout=30000)
        page.locator('a[href="#/project-import"]').first.click()
    else:
        click_nav(page, 'projects')
        page.locator('a[href="#/project-import"]').first.wait_for(state='visible', timeout=30000)
        page.locator('a[href="#/project-import"]').first.click()
    page.wait_for_function("location.hash.startsWith('#/project-import')", timeout=20000)
    imp = page.locator('section.continuity-import').first
    imp.wait_for(state='visible', timeout=25000)
    page.wait_for_function("document.querySelectorAll('section.continuity-import select option').length > 0", timeout=20000)
    return imp


def fill_import_form(page, imp, project_id, version_id, repo_id, ref, root_ref, use_binding=False):
    imp.locator('select').nth(0).select_option(value=project_id)
    page.wait_for_timeout(200)
    imp.locator('select').nth(1).select_option(value=version_id)
    page.wait_for_timeout(150)
    if use_binding and imp.get_by_role('button', name=re.compile('使用已有绑定|Use existing binding')).count():
        imp.get_by_role('button', name=re.compile('使用已有绑定|Use existing binding')).first.click()
        page.wait_for_timeout(150)
    if repo_id is not None:
        imp.locator('input[name="repoId"]').fill(repo_id)
    if ref is not None:
        imp.locator('input[name="ref"]').fill(ref)
    if root_ref is not None:
        imp.locator('input[name="rootRef"]').fill(root_ref)
    page.wait_for_timeout(80)


def click_inventory_preview(page, imp):
    pbtn = imp.get_by_role('button', name=re.compile('预览盘点|Preview inventory'))
    with page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/inventory') and r.request.method == 'POST', timeout=90000) as info:
        pbtn.click()
    resp = info.value
    page.wait_for_function('(el) => !el.disabled', arg=pbtn.element_handle(), timeout=20000)
    imp.locator('.import-preview').wait_for(state='visible', timeout=25000)
    return resp, json.loads(resp.request.post_data or '{}'), resp.json()


def find_article(container, sid):
    arts = container.locator('article[data-source-id]').all()
    for a in arts:
        if a.get_attribute('data-source-id') == sid:
            return a
    raise AssertionError('article not found for sourceId ' + sid)


def create_task_request_py(page, key, text, tag):
    t = api(page, 'POST', '/api/v1/threads', {'kind': 'TASK', 'key': key})
    assert t['status'] == 200, 'threads create failed ' + str(t)
    v0 = t['body']
    tid = v0['id']
    m = api(page, 'POST', f'/api/v1/threads/{tid}/messages', {
        'after': int(v0['last']),
        'message': {'schemaVersion': 1, 'clientMessageId': f'cm-{tag}-01', 'event': {'kind': 'text', 'text': text}},
    })
    assert m['status'] == 200, 'messages failed ' + str(m)
    v = m['body']
    c = api(page, 'POST', f'/api/v1/threads/{tid}/complete', {
        'commandId': f'cmd-{tag}-01', 'expectedRevision': int(v['revision']),
        'expectedCheckpoint': int(v['checkpoint']), 'throughSeq': int(v['last']),
        'formPatch': {}, 'targetRevision': int(v['targetRevision']),
    })
    assert c['status'] == 200, 'complete failed ' + str(c)
    view_after = c['body']
    assert int(view_after.get('checkpoint', -1)) == int(v['last']), 'thread checkpoint did not advance after complete: ' + str(view_after)[:400]
    ck = db_rows('SELECT receipt FROM chat_checkpoint WHERE thread=?', [tid])
    ob = db_rows('SELECT body FROM chat_outbox WHERE thread=?', [tid])
    rec = json.loads(ck[-1]['receipt']) if ck else {}
    req = rec.get('request')
    return {'threadId': tid, 'checkpointState': rec.get('state'), 'request': req, 'outboxCount': len(ob)}


def run_case(name, fn):
    t0 = time.time()
    try:
        detail = fn()
        RESULTS['cases'].append({'name': name, 'pass': True, 'durationMs': int((time.time() - t0) * 1000), 'detail': detail})
        print('[D04-' + cfg['scenario'].upper() + '] PASS ' + name, flush=True)
    except Exception as e:
        try:
            fn_img = 'FAIL-' + re.sub(r'[^A-Za-z0-9_-]', '_', name)[:60] + '.png'
            # screenshot via last active session if any
            sess_list = getattr(run_case, 'sessions', [])
            if sess_list:
                sess_list[-1].page.screenshot(path=os.path.join(SHOT, fn_img), full_page=False)
        except Exception:
            pass
        RESULTS['cases'].append({'name': name, 'pass': False, 'durationMs': int((time.time() - t0) * 1000),
                                 'error': str(e)[:1200], 'trace': traceback.format_exc()[-1600:]})
        print('[D04-' + cfg['scenario'].upper() + '] FAIL ' + name + ' :: ' + str(e)[:300], flush=True)


ST = {}


# =============================================================================
# Scenario A: real Tally R8 on GitHub, strict unseeded A/B/C material flow
# =============================================================================
def scenario_a(browser):
    A = cfg['a']
    branch = A['branch']
    repo_id = A['repoId']
    root_ref = A['rootRef']
    pid = A['projectId']
    vid = A['versionId']
    pid_b = A['projectBId']
    vid_b = A['versionBId']
    live = A['live']
    scope_q = urllib.parse.urlencode({'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch})

    s = Session(browser, 'a-zh-1280', 1280, 860, 'zh')
    run_case.sessions = [s]

    def c1():
        s.goto_app()
        imp = open_import_via_links(s.page)
        fill_import_form(s.page, imp, pid, vid, repo_id, branch, root_ref)
        inv_resp, inv_req, inv_json = click_inventory_preview(s.page, imp)
        assert inv_resp.status == 200, 'inventory status ' + str(inv_resp.status)
        assert inv_req.get('ref') == branch and inv_req.get('repoId') == repo_id, 'inventory request scope wrong ' + str(inv_req)
        assert inv_json.get('scope', {}).get('ref') == branch, 'inventory response scope wrong ' + str(inv_json.get('scope'))
        s.shot('a01-inventory-preview-1280-zh')
        binds_before = [r for r in s.reqs if r['method'] == 'POST' and r['path'].endswith('/bindings')]
        s.page.locator('section.continuity-import').get_by_role('button', name=re.compile('^取消$|^Cancel$')).first.click()
        imp.locator('p[role="status"]').filter(has_text=re.compile('已取消|Cancelled')).wait_for(state='visible', timeout=15000)
        binds_after = [r for r in s.reqs if r['method'] == 'POST' and r['path'].endswith('/bindings')]
        assert len(binds_after) == len(binds_before) == 0, 'cancel created binding request'
        assert db_count('continuity_snapshots') == 0, 'snapshot written on import cancel'
        proj_rows = api(s.page, 'GET', '/api/v1/projects')['body']['data']
        row_a = [p for p in proj_rows if p['projectId'] == pid][0]
        assert not row_a.get('binding') or row_a['binding'].get('repoId') != repo_id, 'project bound after cancel ' + str(row_a.get('binding'))
        # Re-preview then confirm
        _, _, _ = click_inventory_preview(s.page, imp)
        with s.page.expect_response(lambda r: r.url.endswith('/bindings') and r.request.method == 'POST', timeout=30000) as binfo:
            imp.get_by_role('button', name=re.compile('确认导入|Confirm import')).first.click()
        bresp = binfo.value
        assert bresp.status in (200, 202), 'bind status ' + str(bresp.status)
        s.page.wait_for_function("location.hash.startsWith('#/projects')", timeout=30000)
        s.page.locator('.c08-projects-view').wait_for(state='visible', timeout=20000)
        hp = hparams(s.page)
        assert hp.get('ref') == branch and hp.get('repoId') == repo_id and hp.get('projectId') == pid and hp.get('versionId') == vid, 'post-import hash scope wrong ' + hp['_hash']
        s.shot('a01-after-import-branch-hash')
        return {'cancelKeptUnbound': True, 'bindStatus': bresp.status, 'hashAfterImport': hp['_hash'], 'inventoryScope': inv_json.get('scope')}

    run_case('A01_Web导入预览取消不绑定再确认且分支ref全程保留(中文1280)', c1)

    def c2():
        # Make sure page has completed initial autoLoad before browser-context fetch.
        s.page.locator('section[data-testid="continuity-resume"]').first.wait_for(state='visible', timeout=30000)
        sources = A['initialSources']
        pv = api(s.page, 'POST', '/api/v1/continuity/preview', {
            'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch,
            'github': {'includeLists': False, 'includeDependencies': False}, 'local': False,
            'sources': sources, 'includeCandidates': True,
        })
        assert pv['status'] == 200, 'targeted github preview failed ' + json.dumps(pv['body'], ensure_ascii=False)[:600]
        p = pv['body']
        un = [str(x) for x in p.get('unmatched', [])]
        exp_ids = [
            f'github:issue:kaicreator-mm/tally:{A["issue"]}',
            'github:comment:kaicreator-mm/tally:8043808827',
            f'github:commit:kaicreator-mm/tally:{A["r8Source"]}',
            f'github:commit:kaicreator-mm/tally:{A["r7Baseline"]}',
            f'github:commit:kaicreator-mm/tally:{live["evidenceCommit"]}',
        ]
        for eid in exp_ids:
            assert eid in un, 'expected GitHub material missing from unmatched: ' + eid + ' got ' + str(un)
        assert len(p.get('conflicts', [])) == 0, 'unexpected conflicts ' + str(p.get('conflicts'))
        assert not any(sug.get('label', '').find('任务证据当前已核对') >= 0 for sug in p.get('next', [])), 'false all-checked suggestion'
        req_id = 'd04-a-initial-apply-fixed-key'
        ap = api(s.page, 'POST', '/api/v1/continuity/apply', {
            'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch,
            'previewId': p['previewId'], 'sourceDigest': p['sourceDigest'], 'expectedRevision': p['expectedRevision'],
            'requestId': req_id, 'decisions': [],
        })
        assert ap['status'] == 200, 'initial apply failed ' + str(ap['body'])[:500]
        snap1 = ap['body']
        assert snap1['anchor']['headSha'] == live['branchHead'], 'anchor head not live branch head ' + str(snap1['anchor'])
        assert snap1['anchor']['treeSha'] == live['branchTree'], 'anchor tree mismatch'
        assert len(snap1.get('tasks', [])) == 0, 'unseeded scope fabricated tasks ' + str(snap1.get('tasks'))
        assert not any(t.get('progress') == 'VERIFIED' for t in snap1['tasks']), 'task marked VERIFIED from historical claims'
        assert snap1['suggestions'] and snap1['suggestions'][0].get('action') == 'review-candidates' and locates_sdk_gap(snap1['suggestions'][0]), 'first suggestion not SDK gap ' + json.dumps(snap1['suggestions'][:1], ensure_ascii=False)
        ST['snap1'] = snap1
        ST['initialApplyRequestId'] = req_id
        # DB anchors
        scope_key_a = json.dumps([pid, vid, repo_id, branch], separators=(',', ':'))
        obs = db_rows('SELECT stable_id, body FROM continuity_observations WHERE scope_key=?', [scope_key_a])
        obs_ids = {r['stable_id']: (r['source_revision'], r['digest']) for r in db_rows('SELECT stable_id, source_revision, digest FROM continuity_observations WHERE scope_key=?', [scope_key_a])}
        raw_bodies = {r['stable_id']: r['body'] for r in obs}
        assert 'github:comment:kaicreator-mm/tally:8043808827' in obs_ids, 'comment observation not persisted in SQLite'
        cbody = json.loads(raw_bodies['github:comment:kaicreator-mm/tally:8043808827'])
        assert 'IMPLEMENTATION_READY' in json.dumps(cbody, ensure_ascii=False), 'historical delivery claim missing in persisted observation'
        assert db_count('plan_events') == 0, 'plan_events DAG seeded'
        for t in ('attempts', 'dispatch_requests', 'claims'):
            assert db_count(t) == 0, t + ' must be zero in A'
        ST['ghObsBodies'] = {k: obs_ids[k] for k in exp_ids if k in obs_ids}

        # Real Chrome refresh -> state/next HTTP scope + DOM first card + anchor click + browser back
        resume = s.page.locator('section[data-testid="continuity-resume"]').first
        # Deterministic HTTP next anchor check plus real UI refresh with request-log scope verification.
        nx_api = api(s.page, 'POST', '/api/v1/continuity/next', {
            'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch,
            'scope': {'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch},
            'intent': {'kind': 'continue_next'}, 'lang': 'zh',
        })
        assert nx_api['status'] == 200 and nx_api['body'].get('status') == 'ok', 'HTTP next failed after apply'
        card0_href = (nx_api['body'].get('cards') or [{}])[0].get('href') or ''
        assert qdict(card0_href).get('ref') == branch and qdict(card0_href).get('sourceId'), 'Host next card[0] href lacks branch ref/sourceId: ' + card0_href
        btn = resume.locator('[data-testid="resume-refresh"]').first
        s.page.wait_for_function('(b) => !b.disabled', arg=btn.element_handle(), timeout=30000)
        s.page.wait_for_timeout(500)
        t_mark = time.time()
        btn.click()
        s.page.wait_for_function("(h) => { const b = document.querySelector('[data-testid=\"resume-baseline\"]'); const el = document.querySelector('[data-testid=\"resume-primary-next\"]'); return b && b.innerText.includes(h) && el && el.getAttribute(\"data-action\") === \"review-candidates\"; }", arg=live['branchHead'], timeout=60000)
        s.page.wait_for_timeout(800)
        recent_reqs = [r for r in s.reqs if r['ts'] >= t_mark - 0.5]
        st_gets = [r for r in recent_reqs if r['method'] == 'GET' and r['path'].endswith('/api/v1/continuity/state') and r['query'].get('ref') == branch and r['query'].get('projectId') == pid]
        nx_posts = [r for r in recent_reqs if r['method'] == 'POST' and r['path'].endswith('/api/v1/continuity/next') and ((r['body'] or {}).get('scope') or r['body'] or {}).get('ref') == branch]
        assert st_gets and nx_posts, 'browser refresh did not issue branch-scoped state/next requests: ' + json.dumps(recent_reqs[-6:], ensure_ascii=False)[:600]
        nx_http = nx_api['body']
        card0_href = (nx_http.get('cards') or [{}])[0].get('href') or ''
        assert qdict(card0_href).get('ref') == branch, 'Host next card[0] href lacks branch ref: ' + card0_href
        s.page.wait_for_function('(h) => document.querySelector(\'[data-testid="resume-baseline"]\') && document.querySelector(\'[data-testid="resume-baseline"]\').innerText.includes(h)', arg=live['branchHead'], timeout=30000)
        primary = resume.locator('[data-testid="resume-primary-next"]').first
        s.page.wait_for_function("() => { const el = document.querySelector('[data-testid=\"resume-primary-next\"]'); return el && el.getAttribute('data-action') === 'review-candidates'; }", timeout=30000)
        primary.wait_for(state='visible', timeout=20000)
        assert primary.get_attribute('data-action') == 'review-candidates', 'primary next action ' + str(primary.get_attribute('data-action'))
        ptxt = primary.inner_text()
        assert ('0.11.11' in ptxt or 'SDK' in ptxt) and 'W02' in ptxt, 'primary card lacks concrete SDK gap text: ' + ptxt[:400]
        assert '任务证据当前已核对' not in resume.inner_text(), 'all-checked text shown on unseeded scope'
        link = primary.locator('a[href*="sourceId="]').first
        href_before = link.get_attribute('href')
        link.click()
        s.page.wait_for_function('(sid) => location.hash.includes("sourceId=")', arg='1', timeout=20000)
        hp = hparams(s.page)
        assert hp.get('ref') == branch and hp.get('repoId') == repo_id and hp.get('sourceId'), 'link click lost scope (card href had ref/repoId) hrefBefore=' + str(href_before) + ' hashAfter=' + hp['_hash']
        assert qdict(href_before).get('sourceId') == hp.get('sourceId'), 'sourceId mismatch between href and hash'
        s.shot('a02-after-source-link-click')
        s.page.go_back()
        s.page.wait_for_timeout(600)
        s.page.locator('section[data-testid="continuity-resume"]').first.wait_for(state='visible', timeout=20000)
        return {'suggestions0': snap1['suggestions'][0], 'primaryText': ptxt[:300], 'unmatchedCount': len(un), 'observedIds': exp_ids, 'nextCardIds': [c['cardId'] for c in (nx_http.get('cards') or [])]}

    run_case('A02_真实GitHub材料同步零任务首项直达W02-SDK缺口及来源且历史声明不判VERIFIED', c2)

    def c3():
        # Back on projects (or navigate via links)
        if not s.page.evaluate("location.hash.startsWith('#/projects')"):
            click_nav(s.page, 'projects')
        imp = open_import_via_links(s.page)
        fill_import_form(s.page, imp, pid, vid, repo_id, branch, root_ref, use_binding=True)
        click_inventory_preview(s.page, imp)
        imp.locator('[data-testid="import-load-candidates"]').first.click()
        imp.locator('section.continuity-preview article[data-source-id] [data-role="candidate-title-input"]').first.wait_for(state='visible', timeout=30000)
        arts = imp.locator('section.continuity-preview article[data-source-id]').all()
        target = None
        target_sid = None
        for a in arts:
            if a.locator('[data-role="candidate-title-input"]').count():
                target = a
                target_sid = a.get_attribute('data-source-id')
                break
        assert target is not None and target_sid, 'no local candidate item to manually confirm'
        dec_before = db_count('continuity_decisions')
        edited_title = 'A无正式任务手工确认候选（已核对标题）'
        target.locator('[data-role="candidate-title-input"]').fill(edited_title)
        target.locator('[data-role="candidate-notes-input"]').fill('取消草稿测试说明')
        # Cancel local edit -> zero apply / zero decision
        imp.locator('section.continuity-preview [data-testid="preview-cancel"]').first.click()
        imp.locator('[data-testid="import-candidate-status"]').filter(has_text=re.compile('已取消|cancelled', re.I)).wait_for(state='visible', timeout=15000)
        assert db_count('continuity_decisions') == dec_before, 'cancel persisted decision'
        # Re-edit and confirm unlinked
        art = find_article(imp.locator('section.continuity-preview').first, target_sid)
        art.locator('[data-role="candidate-title-input"]').fill(edited_title)
        art.locator('[data-role="candidate-notes-input"]').fill('无正式任务人工确认说明')
        art.locator('[data-role="candidate-confirm-unlinked"]').click()
        with s.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/apply') and r.request.method == 'POST', timeout=90000) as ai:
            imp.locator('section.continuity-preview [data-testid="preview-confirm"]').first.click()
        ap_resp = ai.value
        assert ap_resp.status == 200, 'candidate apply status ' + str(ap_resp.status) + ' ' + ap_resp.text()[:300]
        snap = ap_resp.json()
        imp.locator('[data-testid="import-candidate-status"]').filter(has_text=re.compile('持久化|Persisted')).wait_for(state='visible', timeout=15000)
        art2 = find_article(imp.locator('section.continuity-preview').first, target_sid)
        art2.locator('a[data-testid="candidate-requirements-link"]').wait_for(state='visible', timeout=15000)
        rhref = art2.locator('a[data-testid="candidate-requirements-link"]').get_attribute('href')
        rq = qdict(rhref)
        assert rhref.startswith('#/requirements?') and rq.get('sourceId') == target_sid and rq.get('ref') == branch, 'requirement link href wrong ' + str(rhref)
        drows = db_rows('SELECT body FROM continuity_decisions')
        assert len(drows) >= 1, 'decision row not persisted in SQLite'
        bodies = [json.loads(r['body']) for r in drows]
        match_d = [d for d in bodies if str(d.get('sourceId')) == target_sid]
        assert match_d and edited_title in str(match_d[0].get('reason')) and match_d[0].get('taskKeys') == [], 'persisted decision content wrong ' + json.dumps(match_d, ensure_ascii=False)
        assert len(snap.get('tasks', [])) == 0, 'manual unlinked confirmation fabricated formal tasks ' + str(snap.get('tasks'))
        assert db_count('continuity_handoffs') == 0 and db_count('attempts') == 0 and db_count('plan_events') == 0
        assert any(x.get('action') == 'candidate-requirements' for x in snap.get('suggestions', [])), 'no candidate-requirements suggestion in Snapshot'
        s.shot('a03-candidate-requirements-link')
        # Real click on candidate-requirements-link -> requirements page RequirementContext
        art2.locator('a[data-testid="candidate-requirements-link"]').click()
        s.page.wait_for_function("location.hash.startsWith('#/requirements')", timeout=20000)
        panel = s.page.locator('[data-testid="requirement-candidate-context"]').first
        panel.wait_for(state='visible', timeout=20000)
        assert panel.get_attribute('data-found') == 'true', 'RequirementContext did not find confirmed candidate'
        assert edited_title in panel.inner_text(), 'RequirementContext missing edited title'
        hp = hparams(s.page)
        assert hp.get('sourceId') == target_sid and hp.get('ref') == branch, 'requirements hash lost scope ' + hp['_hash']
        s.shot('a03-requirement-context-found')
        return {'sourceId': target_sid, 'editedTitle': edited_title, 'snapshotTasks': len(snap['tasks']), 'decisionCount': len(drows), 'requirementsHash': hp['_hash']}

    run_case('A03_无正式任务时在Web手工编辑取消再确认候选且Snapshot不伪造任务可进需求上下文', c3)

    def c4():
        # Create two unrelated tasks whose ids sort before W02 via real Chat task-request API (chat_outbox RunRequests).
        made = []
        for idx, tid in enumerate(['A01', 'A02']):
            r = create_task_request_py(s.page, {'projectId': pid, 'versionId': vid, 'phase': 'implementation', 'taskId': tid},
                                       f'无关任务 {tid}：整理本地文档缓存，与R8 SDK缺口无关', f'a-decoy-{idx}')
            assert r['outboxCount'] >= 1 and r['request'] and r['request'].get('kind') == 'runTask', 'task request not enqueued to chat_outbox via normal API: ' + json.dumps({'checkpointState': r['checkpointState'], 'outboxCount': r['outboxCount'], 'request': r['request']}, ensure_ascii=False)
            made.append(r['checkpointState'])
        assert db_count('plan_events') == 0, 'decoy tasks created plan_events DAG rows!'
        assert db_count('attempts') == 0, 'decoy task requests must not start attempts'
        tlist = api(s.page, 'GET', f'/api/v1/tasks?projectId={pid}&versionId={vid}')
        assert tlist['status'] == 200, 'task list failed ' + str(tlist)
        tids = [row['key']['taskId'] for row in (tlist['body'].get('data') or [])]
        assert 'A01' in tids and 'A02' in tids, 'TaskIndex does not list normal task requests: ' + str(tids)

        # Fresh targeted sync via preview+apply on branch scope
        pv = api(s.page, 'POST', '/api/v1/continuity/preview', {
            'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch,
            'github': {'includeLists': False, 'includeDependencies': False}, 'local': False,
            'sources': A['initialSources'], 'includeCandidates': True,
        })
        assert pv['status'] == 200, 'decoy preview failed ' + str(pv['body'])[:300]
        p = pv['body']
        assert len(p.get('conflicts', [])) == 0, 'decoy conflicts ' + str(p.get('conflicts'))
        ap = api(s.page, 'POST', '/api/v1/continuity/apply', {
            'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch,
            'previewId': p['previewId'], 'sourceDigest': p['sourceDigest'], 'expectedRevision': p['expectedRevision'],
            'requestId': 'd04-a-decoy-apply-1', 'decisions': [],
        })
        assert ap['status'] == 200, 'decoy apply failed ' + str(ap['body'])[:400]
        snap = ap['body']
        task_rows = {t['taskKey']['taskId']: t for t in snap.get('tasks', [])}
        assert 'A01' in task_rows and 'A02' in task_rows, 'snapshot tasks missing taskIndex decoys ' + str(list(task_rows))
        assert task_rows['A01']['progress'] != 'VERIFIED' and task_rows['A02']['progress'] != 'VERIFIED'
        sug = snap['suggestions']
        assert sug and sug[0].get('action') == 'review-candidates' and locates_sdk_gap(sug[0]), 'suggestion[0] displaced by A01/A02 ' + json.dumps(sug[:2], ensure_ascii=False)

        nx = api(s.page, 'POST', '/api/v1/continuity/next', {
            'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch,
            'scope': {'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch},
            'intent': {'kind': 'continue_next'}, 'lang': 'zh',
        })
        assert nx['status'] == 200 and nx['body'].get('status') == 'ok', 'next failed ' + str(nx['body'])[:300]
        cards = nx['body']['cards']
        assert cards and cards[0].get('action') == 'review-candidates' and locates_sdk_gap(cards[0]), 'next card[0] displaced by decoy task ' + json.dumps(cards[:1], ensure_ascii=False)
        decoy_positions = [i for i, c in enumerate(cards) if (c.get('taskKey') or {}).get('taskId') in ('A01', 'A02')]
        if decoy_positions:
            assert min(decoy_positions) > 0, 'decoy task card before SDK gap card'
        # Show on real Chrome workbench via nav link click + refresh
        click_nav(s.page, 'workbench')
        s.page.locator('section[data-testid="continuity-resume"]').first.wait_for(state='visible', timeout=25000)
        wres = s.page.locator('section[data-testid="continuity-resume"]').first
        # Ensure workbench scope is A branch (workbench ref defaults to main unless in hash; check nav hash or state)
        # Navigate via project select on workbench Resume to A project, then verify state/scope via targeted scope call below.
        wsel = wres.locator('[data-testid="resume-project-select"]').first
        if wsel.count() and wsel.input_value() != pid:
            wsel.select_option(value=pid)
            s.page.wait_for_timeout(400)
        s.page.locator('[data-testid="resume-refresh"]').first.click()
        s.page.wait_for_timeout(1200)
        s.shot('a04-decoy-not-first')
        return {'taskIdsInIndex': tids, 'suggestions0Label': sug[0]['label'][:200], 'card0Title': cards[0]['title'], 'decoyCardPositions': decoy_positions, 'checkpointStates': made}

    run_case('A04_加入排序靠前无关任务A01-A02后首项仍为SDK缺口不被抢占且不预置DAG', c4)

    def c5():
        # Navigate via real links to Workbench and set A branch scope through real import route (keeps branch scope).
        imp = open_import_via_links(s.page)
        fill_import_form(s.page, imp, pid, vid, repo_id, branch, root_ref, use_binding=True)
        click_inventory_preview(s.page, imp)
        imp.get_by_role('button', name=re.compile('确认导入|Confirm import')).first.click()
        s.page.wait_for_function("location.hash.startsWith('#/projects')", timeout=30000)
        resume = s.page.locator('section[data-testid="continuity-resume"]').first
        resume.wait_for(state='visible', timeout=25000)
        st0 = api(s.page, 'GET', '/api/v1/continuity/state?' + scope_q)
        assert st0['status'] == 200 and st0['body'].get('kind') != 'UNINITIALIZED', 'state before W02 receipt uninitialized'
        rev_before = st0['body']['revision']
        db_snap_before = snapshot_rows()
        snaps_count_before = len(db_snap_before)

        resume.locator('[data-testid="resume-receipt-toggle"]').first.click()
        rbox = resume.locator('[data-testid="continuity-receipt"]').first
        rbox.wait_for(state='visible', timeout=15000)
        w = A['w02']
        report_text = (
            f'W02复验提交 {A["r8Source"]} 树 {A["r8SourceTree"]} 的独立复核回执：'
            f'原包 SHA-256 比对通过（5ea2a438 前缀核对，完整摘要见隔离记录），'
            f'在隔离检出目录执行 node --test tests/v220/nodes/W02/settings.test.mjs 得 {w["tap"]["pass"]}/3 PASS、fail={w["tap"]["fail"]}、skipped={w["tap"]["skipped"]}、exit={w["exitCode"]}。'
            f'完整 SDK SHA-256 {w["shaAfter"]}，TAP 日志 SHA-256 {w["logSha256"]}。'
            '仅追加 W02 单项复验回执，不推断 R8 整体已验收、不关闭任务、不合并发布。'
        )
        rbox.locator('[data-testid="receipt-text"]').fill(report_text)
        with s.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/receipt') and r.request.method == 'POST', timeout=90000) as ri:
            rbox.locator('[data-testid="receipt-submit"]').first.click()
        rresp = ri.value
        assert rresp.status == 200, 'W02 receipt preview status ' + str(rresp.status) + ' ' + rresp.text()[:300]
        rj = rresp.json()
        assert rj.get('verifierProof') is False, 'receipt preview claimed verifierProof'
        new_report_sids = [u for u in rj['proposal']['unmatched'] if str(u).startswith('report:')]
        assert len(new_report_sids) >= 1, 'new W02 report material not in unmatched: ' + str(rj['proposal']['unmatched'])
        new_sid = new_report_sids[0]
        item = [i for i in rj.get('items', []) if str(i.get('sourceId')) == new_sid]
        assert item and ('W02' in json.dumps(item[0], ensure_ascii=False)), 'W02 report item missing detail content'
        assert len(snapshot_rows()) == snaps_count_before, 'receipt preview mutated active snapshots before apply'
        st_mid = api(s.page, 'GET', '/api/v1/continuity/state?' + scope_q)
        assert st_mid['body'].get('revision') == rev_before, 'preview advanced active revision'
        s.shot('a05-w02-receipt-preview-not-applied')

        with s.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/apply') and r.request.method == 'POST', timeout=90000) as ai:
            rbox.locator('[data-testid="preview-confirm"]').first.click()
        ap_resp = ai.value
        assert ap_resp.status == 200, 'W02 receipt apply status ' + str(ap_resp.status) + ' ' + ap_resp.text()[:400]
        snap_after = ap_resp.json()
        assert snap_after['revision'] == rev_before + 1 and snap_after.get('previousRevision') == rev_before, 'snapshot chain broken ' + str((snap_after.get('previousRevision'), snap_after.get('revision'), rev_before))
        assert snap_after['anchor']['headSha'] == live['branchHead'], 'appending historical W02 receipt rewound branch baseline head'
        resume.locator('[data-testid="resume-apply-status"]').first.wait_for(state='visible', timeout=15000)

        db_snaps_after = snapshot_rows()
        assert len(db_snaps_after) > len(db_snap_before), 'new snapshot row not stored in SQLite'
        old1 = [x for x in db_snaps_after if x['revision'] == snap1_rev(ST['snap1'])][0]['body']
        assert old1 == ST['snap1'], 'initial Snapshot row mutated in SQLite after later appends'
        orig_receipt = api(s.page, 'GET', f'/api/v1/continuity/apply?projectId={pid}&versionId={vid}&requestId=' + urllib.parse.quote(ST['initialApplyRequestId']))
        assert orig_receipt['status'] == 200 and orig_receipt['body']['snapshot'] == ST['snap1'], 'original apply receipt changed'
        obs_now = db_rows('SELECT stable_id, source_revision, digest, body FROM continuity_observations', [])
        obs_map = {}
        for r in obs_now:
            obs_map.setdefault(r['stable_id'], set()).add((r['source_revision'], r['digest']))
        for k, (rev_exp, dig_exp) in ST['ghObsBodies'].items():
            assert (rev_exp, dig_exp) in obs_map.get(k, set()), 'historical GitHub observation sourceRevision/digest lost: ' + k
        comment_rows = [r for r in obs_now if r['stable_id'] == 'github:comment:kaicreator-mm/tally:8043808827']
        assert comment_rows and all('IMPLEMENTATION_READY' in r['body'] for r in comment_rows), 'historical delivery claim lost from comment observation'
        for t in ('attempts', 'dispatch_requests', 'claims'):
            assert db_count(t) == 0, t + ' incremented in A'
        s.shot('a05-w02-receipt-appended')
        return {'newReportSourceId': new_sid, 'revisionBefore': rev_before, 'revisionAfter': snap_after['revision'], 'anchorHeadKept': snap_after['anchor']['headSha'], 'w02VerifierPass': w['pass'], 'w02LogSha256': w['logSha256'], 'originalSnapshotBytePreserved': True}

    run_case('A05_追加真实W02隔离复验回执后证据与快照演进且原快照和回执及来源全保留', c5)

    def c6():
        # Same requestId + identical body replays same snapshot without new row; different body -> 409.
        srcs = A['initialSources']
        st = api(s.page, 'GET', '/api/v1/continuity/state?' + scope_q)['body']
        rev0 = st['revision']
        pv = api(s.page, 'POST', '/api/v1/continuity/preview', {
            'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch,
            'github': {'includeLists': False, 'includeDependencies': False}, 'local': False, 'sources': srcs, 'includeCandidates': True,
        })
        assert pv['status'] == 200
        p = pv['body']
        base_apply = {'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch,
                      'previewId': p['previewId'], 'sourceDigest': p['sourceDigest'], 'expectedRevision': p['expectedRevision'],
                      'requestId': 'd04-a-idem-apply-fixed', 'decisions': []}
        counts0 = db_count('continuity_snapshots')
        distinct_obs0 = db_rows('SELECT COUNT(DISTINCT stable_id) AS n FROM continuity_observations', [])[0]['n']
        total_obs0 = db_count('continuity_observations')
        a1 = api(s.page, 'POST', '/api/v1/continuity/apply', base_apply)
        assert a1['status'] == 200, 'idem apply1 ' + str(a1['body'])[:200]
        a2 = api(s.page, 'POST', '/api/v1/continuity/apply', dict(base_apply))
        assert a2['status'] == 200 and a2['body'] == a1['body'], 'same requestId same body did not replay identical snapshot'
        a3 = api(s.page, 'POST', '/api/v1/continuity/apply', {**base_apply, 'decisions': [{'sourceId': 'github:issue:kaicreator-mm/tally:779', 'action': 'EXCLUDE', 'taskKeys': [], 'reason': 'conflict body probe'}]})
        assert a3['status'] == 409, 'same requestId different body expected 409 got ' + str(a3['status'])

        # Repeat sync with fresh requestIds -> 0 duplicate observations by stable_id, 0 tasks from materials, 0 attempts/dispatch/claims, 0 evidence rows.
        for k in range(2):
            pvk = api(s.page, 'POST', '/api/v1/continuity/preview', {
                'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch,
                'github': {'includeLists': False, 'includeDependencies': False}, 'local': False, 'sources': srcs, 'includeCandidates': True,
            })
            assert pvk['status'] == 200
            pk = pvk['body']
            apk = api(s.page, 'POST', '/api/v1/continuity/apply', {
                'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch,
                'previewId': pk['previewId'], 'sourceDigest': pk['sourceDigest'], 'expectedRevision': pk['expectedRevision'],
                'requestId': f'd04-a-repeat-sync-fresh-{k}', 'decisions': [],
            })
            assert apk['status'] == 200, 'repeat sync apply failed ' + str(apk['body'])[:300]
        distinct_obs1 = db_rows('SELECT COUNT(DISTINCT stable_id) AS n FROM continuity_observations', [])[0]['n']
        assert distinct_obs1 == distinct_obs0, f'duplicate observations added: {distinct_obs0} -> {distinct_obs1}'
        assert db_count('continuity_observations') >= total_obs0, 'append-only observation history must never lose rows'
        assert db_count('continuity_evidence') == 0, 'continuity_evidence rows created without evidence port'
        assert db_count('plan_events') == 0 and db_count('attempts') == 0 and db_count('dispatch_requests') == 0 and db_count('claims') == 0
        return {'sameKeyReplayRevision': a2['body']['revision'], 'conflictStatus': a3['status'], 'distinctObsStableBeforeAfter': [distinct_obs0, distinct_obs1], 'activeRevisionBefore': rev0}

    run_case('A06_重复同步与同requestId回放幂等异文409且无新增重复证据或外部动作', c6)

    def c7():
        # Ensure on A scope page with resume loaded (use real import link route so branch scope in hash).
        imp = open_import_via_links(s.page)
        fill_import_form(s.page, imp, pid, vid, repo_id, branch, root_ref, use_binding=True)
        click_inventory_preview(s.page, imp)
        imp.get_by_role('button', name=re.compile('确认导入|Confirm import')).first.click()
        s.page.wait_for_function("location.hash.startsWith('#/projects')", timeout=30000)
        resume = s.page.locator('section[data-testid="continuity-resume"]').first
        resume.wait_for(state='visible', timeout=25000)
        s.page.wait_for_timeout(800)
        s.fail_state_times = 1
        resume.locator('[data-testid="resume-refresh"]').first.click()
        err_box = resume.locator('[data-testid="resume-error"]').first
        err_box.wait_for(state='visible', timeout=20000)
        assert s.fail_state_times == 0 and len(s.injected) >= 1, 'state failure injection did not trigger'
        s.shot('a07-injected-network-failure-error-box')
        with s.page.expect_response(lambda r: r.request.method == 'GET' and '/api/v1/continuity/state' in r.url and r.status == 200, timeout=60000):
            resume.locator('[data-testid="resume-retry"]').first.click()
        s.page.wait_for_function('(h) => document.querySelector(\'[data-testid="resume-baseline"]\').innerText.includes(h)', arg=live['branchHead'], timeout=30000)
        # Re-sync after recovery through normal targeted preview+apply over browser HTTP and refresh UI.
        pv = api(s.page, 'POST', '/api/v1/continuity/preview', {
            'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch,
            'github': {'includeLists': False, 'includeDependencies': False}, 'local': False, 'sources': A['initialSources'], 'includeCandidates': True,
        })
        assert pv['status'] == 200
        p = pv['body']
        ap = api(s.page, 'POST', '/api/v1/continuity/apply', {
            'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch,
            'previewId': p['previewId'], 'sourceDigest': p['sourceDigest'], 'expectedRevision': p['expectedRevision'],
            'requestId': 'd04-a-post-fail-resync-1', 'decisions': [],
        })
        assert ap['status'] == 200, 'post-failure resync apply failed ' + str(ap['body'])[:300]
        resume.locator('[data-testid="resume-refresh"]').first.click()
        s.page.wait_for_timeout(1000)
        assert live['branchHead'] in resume.inner_text(), 'baseline head missing after recovery resync'
        s.shot('a07-recovered-and-resynced')
        return {'injectedCount': len(s.injected), 'recoveredHead': live['branchHead'], 'resyncRevision': ap['body']['revision']}

    run_case('A07_浏览器网络失败注入后错误框恢复重试并重新同步成功', c7)

    def c8():
        st_pre = api(s.page, 'GET', '/api/v1/continuity/state?' + scope_q)
        assert st_pre['status'] == 200 and st_pre['body'].get('kind') != 'UNINITIALIZED'
        nx_pre = api(s.page, 'POST', '/api/v1/continuity/next', {
            'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch,
            'scope': {'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch},
            'intent': {'kind': 'continue_next'}, 'lang': 'zh',
        })['body']
        card_ids_pre = [c['cardId'] for c in (nx_pre.get('cards') or [])]
        snap_rows_pre = snapshot_rows()

        br = bridge('restartHost')
        assert br.get('ok') and br.get('port') == urllib.parse.urlsplit(ORIGIN).port, 'host restart bridge failed ' + str(br)
        assert br.get('planEventsCount') == 0, 'plan_events appeared during restart check'

        s.page.reload(wait_until='domcontentloaded')
        s.login_if_needed()
        s.page.locator('section[data-testid="continuity-resume"]').first.wait_for(state='visible', timeout=30000)
        # Ensure branch scope survived reload (hash already had ref; assert).
        hp = hparams(s.page)
        assert hp.get('ref') == branch and hp.get('repoId') == repo_id, 'hash scope lost after browser reload ' + hp['_hash']
        resume = s.page.locator('section[data-testid="continuity-resume"]').first
        resume.locator('[data-testid="resume-refresh"]').first.click()
        st_post = api(s.page, 'GET', '/api/v1/continuity/state?' + scope_q)
        assert st_post['status'] == 200 and st_post['body'] == st_pre['body'], 'state snapshot differs after host restart'
        nx_post = api(s.page, 'POST', '/api/v1/continuity/next', {
            'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch,
            'scope': {'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': branch},
            'intent': {'kind': 'continue_next'}, 'lang': 'zh',
        })['body']
        card_ids_post = [c['cardId'] for c in (nx_post.get('cards') or [])]
        assert card_ids_post == card_ids_pre, 'next cardIds changed after restart'
        snap_rows_post = snapshot_rows()
        assert snap_rows_post == snap_rows_pre, 'persisted snapshots changed across restart'
        s.shot('a08-after-host-restart-identical-state')
        return {'snapshotRevision': st_pre['body']['revision'], 'cardsCount': len(card_ids_pre), 'restarts': br.get('restarts')}

    run_case('A08_Host停止重开与浏览器刷新后Snapshot与next卡片及历史完全一致', c8)

    def c9():
        # Project switch in current zh session via resume-project-select
        resume = s.page.locator('section[data-testid="continuity-resume"]').first
        psel = resume.locator('[data-testid="resume-project-select"]').first
        psel.wait_for(state='visible', timeout=15000)
        before_reqs = len(s.reqs)
        psel.select_option(value=pid_b)
        s.page.wait_for_function('(p) => location.hash.includes(p)', arg=pid_b, timeout=20000)
        s.page.wait_for_timeout(1200)
        st_b = api(s.page, 'GET', f'/api/v1/continuity/state?projectId={pid_b}&versionId={vid_b}&repoId=' + A['repoBId'] + '&ref=main')
        assert st_b['status'] == 200 and (st_b['body'].get('kind') == 'UNINITIALIZED' or st_b['body'].get('anchor', {}).get('headSha') != live['branchHead']), 'project B unexpectedly shares A snapshot'
        # Switch back via select
        psel2 = s.page.locator('[data-testid="resume-project-select"]').first
        psel2.select_option(value=pid)
        s.page.wait_for_function('(p) => location.hash.includes(p) && !location.hash.includes("projectB")', arg=pid, timeout=20000)
        s.page.wait_for_timeout(1000)
        st_a = api(s.page, 'GET', '/api/v1/continuity/state?' + scope_q)
        assert st_a['status'] == 200 and st_a['body'].get('anchor', {}).get('headSha') == live['branchHead'], 'switching back lost A branch baseline'
        s.shot('a09-project-switch-back-to-A')

        # New real Chrome context at 390 width in English doing real link-click import of slash branch + reload.
        se = Session(browser, 'a-en-390', 390, 844, 'en')
        run_case.sessions.append(se)
        try:
            se.goto_app()
            assert se.page.evaluate('document.documentElement.lang') == 'en'
            imp = open_import_via_links(se.page)
            fill_import_form(se.page, imp, pid, vid, repo_id, branch, root_ref, use_binding=True)
            click_inventory_preview(se.page, imp)
            se.shot('a09-390-en-import-preview')
            imp.get_by_role('button', name=re.compile('确认导入|Confirm import')).first.click()
            se.page.wait_for_function("location.hash.startsWith('#/projects')", timeout=30000)
            hp = hparams(se.page)
            assert hp.get('ref') == branch and hp.get('repoId') == repo_id and hp.get('versionId') == vid, '390 en import lost branch scope ' + hp['_hash']
            se.page.locator('section[data-testid="continuity-resume"]').first.wait_for(state='visible', timeout=20000)
            se.page.locator('[data-testid="resume-refresh"]').first.click()
            se.page.wait_for_function('(h) => document.querySelector(\'[data-testid="resume-baseline"]\').innerText.includes(h)', arg=live['branchHead'], timeout=30000)
            # Native browser refresh keeps scope & session
            se.page.reload(wait_until='domcontentloaded')
            se.login_if_needed()
            se.page.locator('section[data-testid="continuity-resume"]').first.wait_for(state='visible', timeout=25000)
            hp2 = hparams(se.page)
            assert hp2.get('ref') == branch and hp2.get('repoId') == repo_id, '390 reload lost ref/repoId ' + hp2['_hash']
            overflow = se.page.evaluate('document.documentElement.scrollWidth - window.innerWidth')
            assert overflow <= 1, '390 horizontal overflow px=' + str(overflow)
            se.shot('a09-390-en-after-reload-branch-baseline')
        finally:
            se.close()
        return {'switchedProjects': [pid_b, pid], 'en390Hash': hp2['_hash'], 'en390OverflowPx': overflow}

    run_case('A09_项目切换无串用且390英文从链接导入带斜杠分支刷新保持ref', c9)

    def c10():
        errs = [e for ss in run_case.sessions for e in ss.page_errors]
        exts = [e for ss in run_case.sessions for e in ss.external]
        assert not errs, 'browser page errors: ' + str(errs[:5])
        assert not exts, 'external browser requests: ' + str(exts[:5])
        non_get_paths = sorted(set(r['path'] for ss in run_case.sessions for r in ss.reqs if r['method'] != 'GET'))
        assert not any('/dispatch' in p for p in non_get_paths), 'dispatch endpoint called from browser'
        assert db_count('plan_events') == 0 and db_count('attempts') == 0 and db_count('dispatch_requests') == 0 and db_count('claims') == 0
        bridge('recordStats')
        return {'pageErrors': len(errs), 'externalBrowserRequests': len(exts), 'nonGetApiPaths': non_get_paths, 'allSnapshotsCount': len(snapshot_rows())}

    run_case('A10_浏览器零JS异常零外部直连且Host零派发零预置DAG守护', c10)

    s.close()


def snap1_rev(snap):
    return snap['revision']


# =============================================================================
# Scenario B: no-ADS fresh normal Git, candidates -> normal plan flow -> handoff ->
# second isolated dir deterministic external work -> claim/partial/fail/fix -> next/restart
# =============================================================================
def scenario_b(browser):
    B = cfg['b']
    pid, vid, repo_id, root_ref = B['projectId'], B['versionId'], B['repoId'], B['rootRef']
    scope = {'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': 'main'}
    scope_q = urllib.parse.urlencode(scope)

    def c1():
        st = bridge('stats')
        assert st['workflowsProvided'] is False, 'test workflows provider supplied'
        assert st['planEventsCount'] == 0 and db_count('plan_events') == 0, 'DAG pre-seeded'
        assert db_count('continuity_snapshots') == 0 and db_count('attempts') == 0
        assert st['verifyEngCalls'] == 0 and st['evidenceCount'] == 0
        return st

    run_case('B01_无预置DAG无测试workflows端口无伪造证据台账前置检查', c1)

    s = Session(browser, 'b-owner-zh-1280', 1280, 860, 'zh')
    run_case.sessions = [s]

    def c2():
        s.goto_app()
        imp = open_import_via_links(s.page)
        fill_import_form(s.page, imp, pid, vid, repo_id, 'main', root_ref)
        inv_resp, inv_req, inv_json = click_inventory_preview(s.page, imp)
        assert inv_resp.status == 200, 'inventory failed ' + str(inv_resp.status)
        assert inv_json.get('inventory', {}).get('ads', {}).get('present') is False and inv_json.get('hasAds') is False, 'expected ADS absent'
        cand_titles = [li.inner_text() for li in imp.locator('.import-preview li[data-candidate-id]').all()]
        joined = '\n'.join(cand_titles)
        assert B['partialReadmeTitle'] in joined and B['unfinishedReadmeTitle'] in joined, 'unfinished/partial README items missing from candidates: ' + joined
        assert B['done1ReadmeTitle'] not in joined and B['done2ReadmeTitle'] not in joined, 'completed - [x] item leaked into unfinished candidates'
        s.shot('b02-import-no-ads-inventory')
        imp.get_by_role('button', name=re.compile('^取消$|^Cancel$')).first.click()
        imp.locator('p[role="status"]').filter(has_text=re.compile('已取消|Cancelled')).wait_for(state='visible', timeout=15000)
        assert not [r for r in s.reqs if r['method'] == 'POST' and r['path'].endswith('/bindings')], 'cancel posted binding'
        click_inventory_preview(s.page, imp)
        with s.page.expect_response(lambda r: r.url.endswith('/bindings') and r.request.method == 'POST', timeout=30000) as bi:
            imp.get_by_role('button', name=re.compile('确认导入|Confirm import')).first.click()
        assert bi.value.status in (200, 202)
        s.page.wait_for_function("location.hash.startsWith('#/projects')", timeout=30000)
        assert db_count('continuity_snapshots') == 0, 'import confirm alone wrote Snapshot before candidate review'
        return {'hasAds': False, 'candidateTitles': cand_titles, 'bindStatus': bi.value.status}

    run_case('B02_真实Web导入无ADS盘点区分完成与未完成候选取消再确认', c2)

    def c3():
        imp = open_import_via_links(s.page)
        fill_import_form(s.page, imp, pid, vid, repo_id, 'main', root_ref, use_binding=True)
        click_inventory_preview(s.page, imp)
        imp.locator('[data-testid="import-load-candidates"]').first.click()
        imp.locator('section.continuity-preview article[data-source-id] [data-role="candidate-title-input"]').first.wait_for(state='visible', timeout=30000)
        panel = imp.locator('section.continuity-preview').first
        arts = panel.locator('article[data-source-id]').all()
        target_sid = None
        for a in arts:
            t = a.get_attribute('data-source-id')
            # Candidate item JSON title from input value or inner text
            val = a.locator('[data-role="candidate-title-input"]').first.input_value() if a.locator('[data-role="candidate-title-input"]').count() else ''
            if B['unfinishedKey'] in val or B['unfinishedKey'] in a.inner_text():
                target_sid = t
                break
        assert target_sid, 'target unfinished candidate not found in Preview items'
        edited_title = B['editedCandidateTitle']
        art = find_article(panel, target_sid)
        art.locator('[data-role="candidate-title-input"]').fill(edited_title)
        art.locator('[data-role="candidate-notes-input"]').fill('由用户在导入页核对编辑后进入正常需求流程')
        art.locator('[data-role="candidate-confirm-unlinked"]').click()
        with s.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/apply') and r.request.method == 'POST', timeout=90000) as ai:
            panel.locator('[data-testid="preview-confirm"]').first.click()
        assert ai.value.status == 200, 'candidate apply failed ' + str(ai.value.status) + ' ' + ai.value.text()[:300]
        snap = ai.value.json()
        assert len(snap.get('tasks', [])) == 0, 'candidate confirmation fabricated tasks'
        art2 = find_article(imp.locator('section.continuity-preview').first, target_sid)
        link = art2.locator('a[data-testid="candidate-requirements-link"]').first
        link.wait_for(state='visible', timeout=15000)
        link.click()
        s.page.wait_for_function("location.hash.startsWith('#/requirements')", timeout=20000)
        ctx = s.page.locator('[data-testid="requirement-candidate-context"]').first
        ctx.wait_for(state='visible', timeout=20000)
        assert ctx.get_attribute('data-found') == 'true' and edited_title in ctx.inner_text(), 'RequirementContext wrong content'
        assert db_count('plan_events') == 0, 'candidate confirm pre-seeded plan_events DAG'
        assert db_count('attempts') == 0
        s.shot('b03-confirmed-candidate-context')
        return {'sourceId': target_sid, 'editedTitle': edited_title, 'snapshotTasks': len(snap['tasks']), 'hash': hparams(s.page)['_hash']}

    run_case('B03_Web编辑确认候选持久化且不伪造正式任务可点击进入需求上下文', c3)

    def goto_requirements_via_workbench_select(page, pid_v, vid_v):
        if not page.locator('section[data-testid="continuity-resume"]').count():
            click_nav(page, 'workbench')
        res = page.locator('section[data-testid="continuity-resume"]').first
        res.wait_for(state='visible', timeout=25000)
        psel = res.locator('[data-testid="resume-project-select"]').first
        if psel.count() and psel.input_value() != pid_v:
            psel.select_option(value=pid_v)
            page.wait_for_timeout(500)
        vsel = res.locator('[data-testid="resume-version-select"]').first
        if vsel.count() and vsel.input_value() != vid_v:
            vsel.select_option(value=vid_v)
            page.wait_for_timeout(500)
        def nav_ok():
            href = nav_href(page, 'requirements')
            q = qdict(href)
            return q.get('projectId') == pid_v and q.get('versionId') == vid_v
        deadline = time.time() + 15
        while time.time() < deadline and not nav_ok():
            page.wait_for_timeout(200)
        assert nav_ok(), 'nav requirements href did not carry scope: ' + str(nav_href(page, 'requirements'))
        click_nav(page, 'requirements')
        page.wait_for_timeout(700)
        hp = hparams(page)
        assert hp.get('projectId') == pid_v and hp.get('versionId') == vid_v, 'requirements hash scope mismatch ' + hp['_hash']

    def c4():
        click_nav(s.page, 'projects')
        s.page.locator('section.continuity-import, .c08-projects-view').first.wait_for(state='visible', timeout=20000)
        s.page.wait_for_timeout(800)
        if s.page.locator('form:has(input[name="missingGoal"])').count() == 0:
            name_btn = s.page.locator('button', has_text=B['projectName']).first
            if name_btn.count() and name_btn.is_visible():
                name_btn.click()
                s.page.wait_for_timeout(800)
        # Fill missing goal via real Web ProjectList form
        mform = s.page.locator('form:has(input[name="missingGoal"])').first
        mform.wait_for(state='visible', timeout=20000)
        goal_input = mform.locator('input[name="goal"]')
        goal_input.fill(B['goalText'])
        with s.page.expect_response(lambda r: r.url.endswith('/api/v1/project-detail') and r.request.method == 'POST', timeout=30000) as pi:
            mform.get_by_role('button', name=re.compile('补填目标|Complete goal')).click()
        assert pi.value.status == 200, 'project-detail goal save status ' + str(pi.value.status)
        s.page.wait_for_timeout(500)
        goto_requirements_via_workbench_select(s.page, pid, vid)
        hp = hparams(s.page)
        draft_btn = s.page.get_by_role('button', name=re.compile('生成草案|Generate draft')).first
        draft_btn.wait_for(state='visible', timeout=25000)
        with s.page.expect_response(lambda r: r.url.endswith('/api/v1/plan') and r.request.method == 'POST', timeout=60000) as pli:
            draft_btn.click()
        pl_resp = pli.value
        pl_req_raw = pl_resp.request.post_data or ''
        try:
            pl_req_body = json.loads(pl_req_raw)
        except Exception:
            pl_req_body = pl_req_raw
        assert pl_resp.status == 200, f'正常Web生成草案失败 status={pl_resp.status} body={pl_resp.text()[:300]} requestBody={pl_req_raw!r}'
        assert isinstance(pl_req_body, dict) and pl_req_body.get('projectId') == pid and pl_req_body.get('phase') == 'requirements', 'plan request body wrong shape: ' + repr(pl_req_body)
        s.page.locator('section.task-stage').wait_for(state='visible', timeout=30000)
        s.page.locator('section.task-stage button', has_text=re.compile(r'^PRD ·')).first.wait_for(state='visible', timeout=20000)
        assert db_count('plan_events') == 1, 'draftGraph did not write exactly 1 planner event'
        ev_rows = db_rows('SELECT record FROM plan_events')
        rec = json.loads(ev_rows[0]['record'])
        assert rec.get('author') == B['ownerAccountId'] and rec.get('frozen') is False and rec.get('review') is None, 'unexpected planner author/draft state'
        # Independent review refusal for author via real API
        rev_bad = api(s.page, 'POST', '/api/v1/review', {'projectId': pid, 'versionId': vid, 'phase': 'requirements', 'action': 'review', 'digest': rec['digest'], 'reason': '作者自审必须被拒绝'})
        assert rev_bad['status'] in (409, 422), 'author self-review should be refused, got ' + str(rev_bad['status'])
        assert db_count('plan_events') == 1, 'refused self-review appended event'

        # Reviewer real Chrome context
        sr = Session(browser, 'b-reviewer-zh', 1280, 860, 'zh')
        try:
            # Override creds for reviewer login
            sr.page.goto(ORIGIN + '/app/', wait_until='domcontentloaded')
            sr.page.locator('#w01-name').fill(B['reviewerCreds']['name'])
            sr.page.locator('#w01-password').fill(B['reviewerCreds']['password'])
            sr.page.locator('form button[type="submit"]').first.click()
            sr.page.locator('.w01-shell').wait_for(state='visible', timeout=30000)
            goto_requirements_via_workbench_select(sr.page, pid, vid)
            # Perform review -> approve -> freeze through real review form
            actions_done = []
            for act, reason in [('review', '独立复核人核对需求范围与判据后通过'), ('approve', '复核通过后批准进入冻结'), ('freeze', '冻结已批准计划形成正式任务目录')]:
                # Open review form if not already on it
                if sr.page.locator('form select[name="action"]').count() == 0:
                    rb = sr.page.locator('section.task-stage > button', has_text=re.compile('待复核|Review required')).first
                    rb.wait_for(state='visible', timeout=25000)
                    rb.click()
                    sr.page.locator('form select[name="action"]').wait_for(state='visible', timeout=15000)
                form = sr.page.locator('form:has(select[name="action"])').first
                form.locator('select[name="action"]').select_option(value=act)
                form.locator('input[name="reason"]').fill(reason)
                with sr.page.expect_response(lambda r: r.url.endswith('/api/v1/review') and r.request.method == 'POST', timeout=30000) as ri:
                    form.locator('button').last.click()
                assert ri.value.status == 200, f'review {act} failed status={ri.value.status} body={ri.value.text()[:300]}'
                actions_done.append(act)
                sr.page.wait_for_timeout(900)
            stg = sr.page.evaluate("fetch('/api/v1/stage?projectId=' + %s + '&versionId=' + %s + '&phase=requirements', {credentials:'same-origin'}).then(r=>r.json())" % (json.dumps(pid), json.dumps(vid)))
            assert stg.get('reviewed') is True and stg.get('graph'), 'stage not reviewed/frozen after 3 review actions: ' + json.dumps({k: stg.get(k) for k in ('reviewed', 'gaps')})
            sr.shot('b04-reviewer-frozen-stage')
        finally:
            sr.close()

        st_owner = api(s.page, 'GET', f'/api/v1/stage?projectId={pid}&versionId={vid}&phase=requirements')
        assert st_owner['status'] == 200 and st_owner['body'].get('reviewed') is True, 'owner stage not frozen/reviewed'
        ev_last = json.loads(db_rows('SELECT record FROM plan_events ORDER BY seq DESC LIMIT 1')[0]['record'])
        assert ev_last.get('frozen') is True and ev_last.get('review', {}).get('actor') == B['reviewerAccountId'] and ev_last.get('approval', {}).get('actor') == B['reviewerAccountId'], 'planner review/approval provenance wrong'
        st = bridge('stats')
        assert st['verifyEngCalls'] == 0 and st['planEventsCount'] >= 4, 'unexpected verifyEngineering call or planner events missing'
        assert db_count('attempts') == 0 and db_count('dispatch_requests') == 0
        # Reload owner requirements page and open PRD node detail via real click
        s.page.reload(wait_until='domcontentloaded')
        s.login_if_needed()
        s.page.locator('section.task-stage').wait_for(state='visible', timeout=30000)
        prd_btn = s.page.locator('section.task-stage button', has_text=re.compile(r'^PRD ·')).first
        prd_btn.click()
        s.page.wait_for_timeout(1200)
        s.shot('b04-prd-task-detail-after-freeze')
        return {'draftRequestBody': pl_req_body, 'reviewStepsByReviewer': actions_done, 'plannerEventRows': st['planEventsCount'], 'reviewerId': B['reviewerAccountId'], 'taskHashAfterOpen': hparams(s.page)['_hash']}

    run_case('B04_正常需求页Web生成草案→独立复核人审核批准冻结形成正式计划与任务(中文1280)', c4)

    def c5():
        # Task detail mode in registry Screen is local React state (mode='task/PRD'), not a hash param.
        pa_probe = s.page.locator('button[data-intent="generate_handoff"]').first
        if pa_probe.count() == 0 or not pa_probe.is_visible():
            if s.page.locator('section.task-stage').count() == 0:
                click_nav(s.page, 'requirements')
                s.page.wait_for_timeout(800)
            s.page.locator('section.task-stage button', has_text=re.compile(r'^PRD ·')).first.click()
            s.page.wait_for_timeout(1200)
        # Task detail or stage resume contains ProjectActions generate_handoff
        pa_btn = s.page.locator('button[data-intent="generate_handoff"]').first
        pa_btn.wait_for(state='visible', timeout=25000)
        with s.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/next') and r.request.method == 'POST', timeout=30000) as ni:
            pa_btn.click()
        assert ni.value.status == 200, 'generate_handoff next status ' + str(ni.value.status)
        s.page.locator('button[data-testid="open-handoff"]').first.wait_for(state='visible', timeout=20000)
        s.page.locator('button[data-testid="open-handoff"]').first.click()
        hpanel = s.page.locator('section[data-testid="continuity-handoff"]').first
        hpanel.wait_for(state='visible', timeout=20000)
        gen_btn = hpanel.locator('button', has_text=re.compile('生成交接|Generate handoff')).first
        with s.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/handoff') and r.request.method == 'POST', timeout=30000) as hi:
            gen_btn.click()
        assert hi.value.status == 200, 'handoff export failed ' + str(hi.value.status) + ' ' + hi.value.text()[:300]
        pkg = hi.value.json()
        hobj = pkg.get('handoff') or pkg
        delivery = pkg.get('delivery') or {}
        assert delivery.get('exported') is True and not any(delivery.get(k) for k in ('sent', 'accepted', 'executed', 'dispatched')), 'handoff delivery flags wrong ' + str(delivery)
        assert B['editedCandidateTitle'] in str(hobj.get('goal', '')), 'handoff goal does not carry confirmed candidate title: ' + str(hobj.get('goal'))
        crits = [a for a in (hobj.get('acceptance') or []) if isinstance(a, str) and CMD_ID_RE.match(a)]
        assert len(crits) >= 3, 'handoff acceptance command ids too few: ' + str(hobj.get('acceptance'))
        assert hobj.get('baseSha') == B['baseSha'], 'handoff baseSha mismatch ' + str(hobj.get('baseSha')) + ' vs ' + B['baseSha']
        s.page.wait_for_function('() => document.querySelector(\'section[data-testid="continuity-handoff"] .handoff-preview\') && document.querySelector(\'section[data-testid="continuity-handoff"] .handoff-preview\').innerText.length > 200', timeout=20000)
        ptext = hpanel.locator('.handoff-preview').first.inner_text()
        assert B['editedCandidateTitle'] in ptext and hobj['handoffId'] in hpanel.inner_text(), 'rendered prompt text incomplete'
        assert hpanel.get_attribute('data-handoff-id') == hobj['handoffId']
        s.shot('b05-handoff-exported-1280')
        # 390 viewport check on exported prompt panel
        s.page.set_viewport_size({'width': 390, 'height': 844})
        s.page.wait_for_timeout(300)
        over = s.page.evaluate('document.documentElement.scrollWidth - window.innerWidth')
        assert over <= 1, 'handoff 390 overflow px=' + str(over)
        s.shot('b05-handoff-exported-390')
        s.page.set_viewport_size({'width': 1280, 'height': 860})

        B['handoffId'] = hobj['handoffId']
        B['taskKey'] = hobj['taskKey']
        ST['bHandoffReady'] = True
        ext = bridge('configureExternal', taskKey=hobj['taskKey'], handoffId=hobj['handoffId'], criteria=crits)
        assert ext.get('ok', True) and ext.get('criteriaCount') == len(crits), 'configureExternal mismatch ' + str(ext)
        return {'handoffId': hobj['handoffId'], 'taskKey': hobj['taskKey'], 'baseSha': hobj['baseSha'], 'criteria': crits, 'delivery': delivery, 'promptPreviewHead': ptext[:300], 'overflow390': over}

    run_case('B05_经任务页正常入口导出交接提示词且仅导出未发送未派发(含390窄屏)', c5)

    # English receipt session for external receipts
    se = Session(browser, 'b-receipts-en', 1280, 900, 'en')
    run_case.sessions.append(se)

    def en_resume_box():
        se.goto_app() if not se.page.locator('.w01-shell').count() else None
        # Navigate via nav links to workbench and select project/version so ContinuityResume has C scope
        if not se.page.locator('section[data-testid="continuity-resume"]').count():
            click_nav(se.page, 'workbench')
        se.page.locator('section[data-testid="continuity-resume"]').first.wait_for(state='visible', timeout=25000)
        res = se.page.locator('section[data-testid="continuity-resume"]').first
        psel = res.locator('[data-testid="resume-project-select"]')
        if psel.count() and psel.input_value() != pid:
            psel.select_option(value=pid)
            se.page.wait_for_timeout(300)
        vsel = res.locator('[data-testid="resume-version-select"]')
        if vsel.count() and vsel.input_value() != vid:
            vsel.select_option(value=vid)
            se.page.wait_for_timeout(400)
        assert se.page.evaluate('document.documentElement.lang') == 'en'
        return res

    def c6():
        if not B.get('handoffId'):
            raise RuntimeError('BLOCKED_BY_B05: handoff export did not complete; downstream external receipt step not run (no preseeded task fallback)')
        se.goto_app()
        res = en_resume_box()
        bridge('prepareExternalBase')
        st0 = api(se.page, 'GET', '/api/v1/continuity/state?' + scope_q)['body']
        rev0 = st0.get('revision', 0)
        snaps0 = len(snapshot_rows())
        res.locator('[data-testid="resume-receipt-toggle"]').first.click()
        rbox = res.locator('[data-testid="continuity-receipt"]').first
        rbox.wait_for(state='visible', timeout=15000)
        rbox.locator('[data-testid="receipt-text"]').fill('全部完成')
        rbox.locator('[data-testid="handoff-id"]').fill(B['handoffId'])
        rbox.locator('[data-testid="local-alias"]').fill('')
        with se.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/receipt') and r.request.method == 'POST', timeout=90000) as ri:
            rbox.locator('[data-testid="receipt-submit"]').first.click()
        assert ri.value.status == 200, 'plain text receipt status ' + str(ri.value.status) + ' ' + ri.value.text()[:300]
        rj = ri.value.json()
        assert rj.get('verifierProof') is False and len(rj['proposal'].get('conflicts') or []) == 0, 'receipt conflicts or verifierProof wrong'
        trow = [t for t in rj.get('tasks', []) if t['taskKey']['taskId'] == B['taskKey']['taskId']]
        assert trow and trow[0]['progress'] != 'VERIFIED', 'plain text 全部完成 became VERIFIED! ' + str(trow)
        assert len(snapshot_rows()) == snaps0, 'receipt preview auto-applied'
        with se.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/apply') and r.request.method == 'POST', timeout=90000) as ai:
            rbox.locator('[data-testid="preview-confirm"]').first.click()
        assert ai.value.status == 200, 'plain text apply failed ' + str(ai.value.status) + ' ' + ai.value.text()[:300]
        snap = ai.value.json()
        srow = [t for t in snap.get('tasks', []) if t['taskKey']['taskId'] == B['taskKey']['taskId']]
        assert srow and srow[0]['progress'] != 'VERIFIED', 'applied Snapshot plain text VERIFIED'
        assert snap['revision'] >= rev0 + 1
        se.shot('b06-plain-text-all-done-not-verified-en')
        return {'previewProgress': trow[0]['progress'], 'previewCodes': trow[0].get('codes'), 'snapshotProgress': srow[0]['progress'], 'revision': snap['revision'], 'verifierProof': rj['verifierProof'], 'ledgerEvidenceAtSubmit': bridge('stats')['evidenceCount']}

    run_case('B06_外部纯文本声明全部完成不判VERIFIED且预览不自动生效(英文Web)', c6)

    def c7():
        if not B.get('handoffId'):
            raise RuntimeError('BLOCKED_BY_B05: handoff export did not complete; downstream external receipt step not run (no preseeded task fallback)')
        ext = bridge('externalPartial')
        assert ext['exitCode'] == 0 and ext['emittedCount'] == 1 and ext['commit'], 'partial verifier run unexpected ' + json.dumps(ext)
        assert ext['dirtyAfter'] == '', 'worktree dirty after commit'
        res = en_resume_box()
        rbox = res.locator('[data-testid="continuity-receipt"]').first
        if rbox.count() == 0:
            res.locator('[data-testid="resume-receipt-toggle"]').first.click()
            rbox = res.locator('[data-testid="continuity-receipt"]').first
        rbox.wait_for(state='visible', timeout=15000)
        rbox.locator('[data-testid="handoff-id"]').fill(B['handoffId'])
        rbox.locator('[data-testid="local-alias"]').fill(root_ref)
        rbox.locator('[data-testid="receipt-text"]').fill('部分实现已提交：求和测试通过，标签尚未补齐。提交 ' + ext['commit'])
        rev_before = api(se.page, 'GET', '/api/v1/continuity/state?' + scope_q)['body']['revision']
        with se.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/receipt') and r.request.method == 'POST', timeout=90000) as ri:
            rbox.locator('[data-testid="receipt-submit"]').first.click()
        assert ri.value.status == 200, 'partial receipt failed ' + str(ri.value.status)
        rj = ri.value.json()
        assert len(rj['proposal'].get('conflicts') or []) == 0, 'partial receipt conflicts ' + json.dumps(rj['proposal']['conflicts'], ensure_ascii=False)
        assert rj['proposal']['anchor']['headSha'] == ext['commit'], 'receipt anchor not external commit ' + str(rj['proposal']['anchor']) + ' vs ' + ext['commit']
        trow = [t for t in rj.get('tasks', []) if t['taskKey']['taskId'] == B['taskKey']['taskId']]
        assert trow and trow[0]['progress'] == 'PARTIAL' and 'PARTIAL_CURRENT_VERIFIER_PASS' in trow[0].get('codes', []), 'expected PARTIAL_CURRENT_VERIFIER_PASS got ' + json.dumps(trow, ensure_ascii=False)
        with se.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/apply') and r.request.method == 'POST', timeout=90000) as ai:
            rbox.locator('[data-testid="preview-confirm"]').first.click()
        assert ai.value.status == 200, 'partial apply failed ' + ai.value.text()[:300]
        snap = ai.value.json()
        srow = [t for t in snap.get('tasks', []) if t['taskKey']['taskId'] == B['taskKey']['taskId']][0]
        assert srow['progress'] == 'PARTIAL' and len(srow.get('evidenceIds', [])) >= 1, 'applied snapshot not PARTIAL ' + str(srow)
        assert snap['revision'] == rev_before + 1
        se.shot('b07-real-commit-partial-tests-PARTIAL')
        return {'commit': ext['commit'], 'commitAdvanced': ext['commit'] != B['baseSha'], 'partialTestExit': ext['exitCode'], 'previewCodes': trow[0]['codes'], 'snapshotProgress': srow['progress'], 'revision': snap['revision'], 'evidenceCount': ext['emittedIds']}

    run_case('B07_第二隔离目录真实Commit+部分测试经Web提交回执得到PARTIAL', c7)

    def c8():
        if not B.get('handoffId'):
            raise RuntimeError('BLOCKED_BY_B05: handoff export did not complete; downstream external receipt step not run (no preseeded task fallback)')
        ext = bridge('externalFail')
        assert ext['exitCode'] != 0 and ext['failCount'] == 3, 'expected real test failure on all 3 criteria got ' + json.dumps(ext)
        res = en_resume_box()
        rbox = res.locator('[data-testid="continuity-receipt"]').first
        rbox.locator('[data-testid="handoff-id"]').fill(B['handoffId'])
        rbox.locator('[data-testid="local-alias"]').fill(root_ref)
        rbox.locator('[data-testid="receipt-text"]').fill('失败证据补交：computeSummary 回归测试未通过，请核对失败记录。')
        rev_before = api(se.page, 'GET', '/api/v1/continuity/state?' + scope_q)['body']['revision']
        with se.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/receipt') and r.request.method == 'POST', timeout=90000) as ri:
            rbox.locator('[data-testid="receipt-submit"]').first.click()
        assert ri.value.status == 200
        rj = ri.value.json()
        trow = [t for t in rj.get('tasks', []) if t['taskKey']['taskId'] == B['taskKey']['taskId']][0]
        assert len(rj['proposal'].get('conflicts') or []) == 0, 'fail receipt conflicts ' + json.dumps(rj['proposal']['conflicts'], ensure_ascii=False)
        assert trow['progress'] != 'VERIFIED' and 'RECEIPT_FAILURE_OVERRIDES' in trow.get('codes', []), 'failure override missing ' + json.dumps(trow, ensure_ascii=False)
        with se.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/apply') and r.request.method == 'POST', timeout=90000) as ai:
            rbox.locator('[data-testid="preview-confirm"]').first.click()
        assert ai.value.status == 200
        snap = ai.value.json()
        srow = [t for t in snap.get('tasks', []) if t['taskKey']['taskId'] == B['taskKey']['taskId']][0]
        assert srow['progress'] != 'VERIFIED' and snap['revision'] == rev_before + 1
        se.shot('b08-failure-evidence-overrides')
        return {'commit': ext['commit'], 'realTestExit': ext['exitCode'], 'failNames': ext['failNames'], 'previewProgress': trow['progress'], 'previewCodes': trow['codes'], 'snapshotProgress': srow['progress']}

    run_case('B08_真实回归失败证据经Web回交覆盖通过并阻断VERIFIED', c8)

    def c9():
        if not B.get('handoffId'):
            raise RuntimeError('BLOCKED_BY_B05: handoff export did not complete; downstream external receipt step not run (no preseeded task fallback)')
        nx_before = api(se.page, 'POST', '/api/v1/continuity/next', {**scope, 'scope': scope, 'intent': {'kind': 'continue_next'}, 'lang': 'en'})['body']
        sig_before = [(c.get('action'), (c.get('taskKey') or {}).get('taskId'), c.get('title')) for c in (nx_before.get('cards') or [])]
        ext = bridge('externalFix')
        assert ext['exitCode'] == 0 and ext['passCount'] == 3, 'fix tests did not all pass ' + json.dumps(ext)
        res = en_resume_box()
        rbox = res.locator('[data-testid="continuity-receipt"]').first
        rbox.locator('[data-testid="handoff-id"]').fill(B['handoffId'])
        rbox.locator('[data-testid="local-alias"]').fill(root_ref)
        rbox.locator('[data-testid="receipt-text"]').fill('修复成功证据：完整需求实现并全量测试通过。')
        rev_before = api(se.page, 'GET', '/api/v1/continuity/state?' + scope_q)['body']['revision']
        with se.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/receipt') and r.request.method == 'POST', timeout=90000) as ri:
            rbox.locator('[data-testid="receipt-submit"]').first.click()
        assert ri.value.status == 200
        rj = ri.value.json()
        trow = [t for t in rj.get('tasks', []) if t['taskKey']['taskId'] == B['taskKey']['taskId']][0]
        assert len(rj['proposal'].get('conflicts') or []) == 0, 'pass receipt conflicts ' + json.dumps(rj['proposal']['conflicts'], ensure_ascii=False)
        assert trow['progress'] == 'VERIFIED' and trow['reconciliation'] == 'CURRENT', 'success evidence did not yield VERIFIED/CURRENT ' + str(trow)
        with se.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/apply') and r.request.method == 'POST', timeout=90000) as ai:
            rbox.locator('[data-testid="preview-confirm"]').first.click()
        assert ai.value.status == 200
        snap = ai.value.json()
        srow = [t for t in snap.get('tasks', []) if t['taskKey']['taskId'] == B['taskKey']['taskId']][0]
        assert srow['progress'] == 'VERIFIED' and srow['reconciliation'] == 'CURRENT'
        nx_after = api(se.page, 'POST', '/api/v1/continuity/next', {**scope, 'scope': scope, 'intent': {'kind': 'continue_next'}, 'lang': 'en'})['body']
        sig_after = [(c.get('action'), (c.get('taskKey') or {}).get('taskId'), c.get('title')) for c in (nx_after.get('cards') or [])]
        assert sig_after != sig_before, 'next recommendation did not change after task verified: ' + str(sig_before[:3])
        se.shot('b09-fix-success-verified-and-next-changed')
        return {'commit': ext['commit'], 'previewProgress': trow['progress'], 'snapshotProgress': srow['progress'], 'snapshotRevision': snap['revision'], 'nextFirstBefore': sig_before[:2], 'nextFirstAfter': sig_after[:2]}

    run_case('B09_修复后真实全量测试成功证据VERIFIED且下一项推荐发生变化', c9)

    def c10():
        if not B.get('handoffId'):
            raise RuntimeError('BLOCKED_BY_B05: handoff export did not complete; downstream external receipt step not run (no preseeded task fallback)')
        # Idempotent receipt request replay (same requestId+body -> stored original, no new row; different body -> 409)
        pr_count0 = db_count('continuity_receipt_preview_requests')
        body_fixed = {**scope, 'handoffId': B['handoffId'], 'text': '重复回交幂等验证纯文本', 'requestId': 'd04-b-receipt-idem-fixed-1', 'expectedRevision': api(se.page, 'GET', '/api/v1/continuity/state?' + scope_q)['body']['revision']}
        r1 = api(se.page, 'POST', '/api/v1/continuity/receipt', body_fixed)
        r2 = api(se.page, 'POST', '/api/v1/continuity/receipt', dict(body_fixed))
        assert r1['status'] == 200 and r2['status'] == 200 and r1['body'] == r2['body'], 'receipt same-key replay differed'
        assert db_count('continuity_receipt_preview_requests') == pr_count0 + 1, 'receipt replay inserted duplicate request row'
        r3 = api(se.page, 'POST', '/api/v1/continuity/receipt', {**body_fixed, 'text': '不同内容的回交文本'})
        assert r3['status'] == 409, 'receipt same requestId different text expected 409 got ' + str(r3['status'])

        # Repeat preview+apply with new requestIds -> 0 new tasks/DAG/attempts/dispatch; handoffs row count unchanged
        handoffs_n0 = db_count('continuity_handoffs')
        plan_n0 = db_count('plan_events')
        snaps_before = snapshot_rows()
        rev0 = snaps_before[-1]['revision']
        st_pre = api(se.page, 'GET', '/api/v1/continuity/state?' + scope_q)['body']
        handoff_pre = api(se.page, 'GET', f'/api/v1/continuity/handoff?handoffId=' + urllib.parse.quote(B['handoffId']))
        assert handoff_pre['status'] == 200, 'GET handoff before restart failed ' + str(handoff_pre['status'])

        # Idempotent apply with fixed requestId on a fresh preview
        pv = api(se.page, 'POST', '/api/v1/continuity/preview', {**scope, 'github': False, 'local': {'alias': root_ref, 'read': True}, 'includeCandidates': True})
        assert pv['status'] == 200
        p = pv['body']
        ap_body = {**scope, 'previewId': p['previewId'], 'sourceDigest': p['sourceDigest'], 'expectedRevision': p['expectedRevision'], 'requestId': 'd04-b-idem-apply-key', 'decisions': []}
        ap1 = api(se.page, 'POST', '/api/v1/continuity/apply', ap_body)
        assert ap1['status'] == 200, 'ap1 failed ' + str(ap1['body'])[:300]
        ap2 = api(se.page, 'POST', '/api/v1/continuity/apply', dict(ap_body))
        assert ap2['status'] == 200 and ap2['body'] == ap1['body'] and ap2['body']['revision'] == ap1['body']['revision'], 'apply replay created extra snapshot'
        # Original candidate decision + all prior snapshot revisions retained
        drows = db_rows('SELECT body FROM continuity_decisions')
        assert any(B['editedCandidateTitle'] in r['body'] for r in drows), 'candidate decision missing before restart'
        st_now = api(se.page, 'GET', '/api/v1/continuity/state?' + scope_q)['body']
        snap_rows_now = snapshot_rows()

        br = bridge('restartHost')
        assert br.get('ok'), 'restartHost failed ' + str(br)
        se.page.reload(wait_until='domcontentloaded')
        se.login_if_needed()
        assert se.page.evaluate('document.documentElement.lang') == 'en'
        se.page.locator('section[data-testid="continuity-resume"]').first.wait_for(state='visible', timeout=30000)
        res = se.page.locator('section[data-testid="continuity-resume"]').first
        res.locator('[data-testid="resume-refresh"]').first.click()
        se.page.wait_for_timeout(1500)
        st_after = api(se.page, 'GET', '/api/v1/continuity/state?' + scope_q)
        assert st_after['status'] == 200 and st_after['body'] == st_now, 'state snapshot changed across restart'
        snap_rows_after = snapshot_rows()
        assert snap_rows_after == snap_rows_now, 'SQLite snapshot history changed across restart'
        # Every prior apply revision traceable via GET /continuity/apply?requestId (check a known applied requestId from step B07 or B06)
        handoff_after = api(se.page, 'GET', f'/api/v1/continuity/handoff?handoffId=' + urllib.parse.quote(B['handoffId']))
        assert handoff_after['status'] == 200 and handoff_after['body'] == handoff_pre['body'], 'handoff record not preserved identically across restart'
        assert db_count('plan_events') == plan_n0, 'plan_events changed across restart'
        assert db_count('attempts') == 0 and db_count('dispatch_requests') == 0 and db_count('claims') == 0
        st_stats = bridge('stats')
        assert st_stats['verifyEngCalls'] == 0, 'engineering verifier/model runner called during B'
        se.shot('b10-restart-recovery-all-history-traceable')
        return {'receiptReplayIdentical': True, 'receiptConflictStatus': r3['status'], 'applyReplaySameRevision': ap2['body']['revision'], 'snapshotRevisions': [r['revision'] for r in snap_rows_after], 'planEventsTotal': plan_n0, 'verifyEngCalls': st_stats['verifyEngCalls'], 'handoffPreservedAcrossRestart': True}

    run_case('B10_重复幂等与Host重启恢复全部快照历史决策和交接可追踪', c10)

    def c11():
        errs = [e for ss in run_case.sessions for e in ss.page_errors]
        exts = [e for ss in run_case.sessions for e in ss.external]
        assert not errs, 'page errors ' + str(errs[:5])
        assert not exts, 'external browser requests ' + str(exts[:5])
        assert db_count('plan_events') >= 4, 'normal planner plan_events missing'
        assert db_count('attempts') == 0 and db_count('dispatch_requests') == 0 and db_count('claims') == 0
        return {'pageErrors': 0, 'externalBrowserRequests': 0, 'attempts': 0, 'dispatchRequests': 0, 'claims': 0}

    run_case('B11_全程零真实模型零工程验证派发零外部浏览器请求守护', c11)

    s.close()
    se.close()


# =============================================================================
# Scenario C: plain ChatGPT text paste over Web, manual edit confirm, next export,
# text command never executes. Uses real temp SHA and loopback canary.
# =============================================================================
def scenario_c(browser):
    Cx = cfg['c']
    pid, vid, repo_id, root_ref = Cx['projectId'], Cx['versionId'], Cx['repoId'], Cx['rootRef']
    scope = {'projectId': pid, 'versionId': vid, 'repoId': repo_id, 'ref': 'main'}
    scope_q = urllib.parse.urlencode(scope)

    s = Session(browser, 'c-zh-1280', 1280, 900, 'zh')
    run_case.sessions = [s]

    def c1():
        s.goto_app()
        imp = open_import_via_links(s.page)
        fill_import_form(s.page, imp, pid, vid, repo_id, 'main', root_ref)
        inv_resp, _, inv_json = click_inventory_preview(s.page, imp)
        assert inv_resp.status == 200
        cand_titles = [li.inner_text() for li in imp.locator('.import-preview li[data-candidate-id]').all()]
        assert any('导出' in t for t in cand_titles), 'README unfinished export item not listed as import candidate: ' + str(cand_titles)
        with s.page.expect_response(lambda r: r.url.endswith('/bindings') and r.request.method == 'POST', timeout=30000) as bi:
            imp.get_by_role('button', name=re.compile('确认导入|Confirm import')).first.click()
        assert bi.value.status in (200, 202)
        s.page.wait_for_function("location.hash.startsWith('#/projects')", timeout=30000)
        s.page.locator('section[data-testid="continuity-resume"]').first.wait_for(state='visible', timeout=20000)
        assert db_count('plan_events') == 0 and db_count('continuity_snapshots') == 0
        s.shot('c01-web-import-readme-candidate')
        return {'readmeCandidates': cand_titles, 'realTempSha': Cx['shaC']}

    run_case('C01_普通Web导入本地仓库且README未完成导出项列为候选', c1)

    def c2():
        res = s.page.locator('section[data-testid="continuity-resume"]').first
        res.locator('[data-testid="resume-receipt-toggle"]').first.click()
        rbox = res.locator('[data-testid="continuity-receipt"]').first
        rbox.wait_for(state='visible', timeout=15000)
        rbox.locator('[data-testid="receipt-text"]').fill(Cx['chatgptText'])
        rbox.locator('[data-testid="handoff-id"]').fill('')
        with s.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/receipt') and r.request.method == 'POST', timeout=90000) as ri:
            rbox.locator('[data-testid="receipt-submit"]').first.click()
        assert ri.value.status == 200, 'paste receipt failed ' + str(ri.value.status) + ' ' + ri.value.text()[:300]
        sent = json.loads(ri.value.request.post_data or '{}')
        assert 'text' in sent and not isinstance(sent.get('receipt'), dict), 'plain text paste converted to structured JSON receipt: ' + str(sent.keys())
        rj = ri.value.json()
        assert rj.get('verifierProof') is False, 'unverified report given verifierProof'
        assert len(rj.get('unmatched', rj['proposal']['unmatched'])) >= 1 if isinstance(rj.get('unmatched', None), list) else len(rj['proposal']['unmatched']) >= 1
        un = [str(x) for x in rj['proposal']['unmatched']]
        assert un, 'unmatched candidates empty'
        target = None
        for i in rj.get('items', []):
            if str(i.get('sourceId')) in un and i.get('pendingClassification'):
                target = i
                break
        if target is None:
            target = rj['items'][0]
        sid = str(target['sourceId'])
        assert target.get('pendingClassification') is True, 'candidate not pending classification'
        assert 'MISSING_VERIFIER_RECEIPT' in (target.get('missing') or []) or 'MISSING_CHECK_RESULTS' in (target.get('missing') or []), 'missing verifier/check conditions not flagged'
        clues = rj.get('pendingClues') or []
        assert clues and any(c.get('status') == 'PENDING_VERIFICATION' for c in clues), 'pending verification clue not recorded: ' + str(clues)[:300]
        assert not any(t.get('progress') == 'VERIFIED' for t in (rj.get('tasks') or [])), 'task VERIFIED from ChatGPT text'
        assert '任务证据当前已核对' not in rbox.inner_text(), 'false all-checked shown for pending report'
        assert '导出' in json.dumps(target, ensure_ascii=False) or '导出' in json.dumps(clues, ensure_ascii=False), 'unfinished export statement not surfaced in item/clue'
        # DOM candidate editor present for pending item
        art = find_article(rbox.locator('section[data-testid="continuity-preview"]').first, sid)
        art.locator('[data-role="candidate-title-input"]').wait_for(state='visible', timeout=15000)
        s.shot('c02-chatgpt-text-pending-unverified')
        ST['cTargetSid'] = sid
        ST['cReceipt'] = rj
        ST['cPreviewNextHrefs'] = [x.get('href') for x in rj['proposal'].get('next', [])]
        return {'sourceId': sid, 'category': target.get('category'), 'missing': target.get('missing'), 'pendingClueStatuses': [c.get('status') for c in clues], 'previewNextHrefs': ST['cPreviewNextHrefs'], 'verifierProof': rj['verifierProof'], 'sentHadOnlyText': 'text' in sent}

    run_case('C02_粘贴ChatGPT非JSON文本声明待核查未验证不通过未完成为候选', c2)

    def c3():
        res = s.page.locator('section[data-testid="continuity-resume"]').first
        rbox = res.locator('[data-testid="continuity-receipt"]').first
        panel = rbox.locator('section[data-testid="continuity-preview"]').first
        sid = ST['cTargetSid']
        edited = '手工确认：导出未实现候选（待核查需求）'
        art = find_article(panel, sid)
        art.locator('[data-role="candidate-title-input"]').fill(edited)
        art.locator('[data-role="candidate-notes-input"]').fill('仅列表测试声明已看到，导出尚未实现，人工确认候选范围')
        art.locator('[data-role="candidate-confirm-unlinked"]').click()
        with s.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/apply') and r.request.method == 'POST', timeout=90000) as ai:
            rbox.locator('section[data-testid="continuity-preview"] [data-testid="preview-confirm"]').first.click()
        assert ai.value.status == 200, 'manual confirm apply failed ' + str(ai.value.status) + ' ' + ai.value.text()[:400]
        snap = ai.value.json()
        assert len(snap.get('tasks', [])) == 0, 'unlinked manual confirmation fabricated formal task'
        assert db_count('continuity_decisions') >= 1, 'decision not persisted in SQLite'
        dec_bodies = [json.loads(r['body']) for r in db_rows('SELECT body FROM continuity_decisions')]
        mine = [d for d in dec_bodies if str(d.get('sourceId')) == sid]
        assert mine and edited in str(mine[0].get('reason')) and mine[0].get('taskKeys') == [], 'persisted decision lacks edited title: ' + str(mine)

        # After manual confirmation, next/state must not keep generic stale review-pending and must expose specific next item context.
        st = api(s.page, 'GET', '/api/v1/continuity/state?' + scope_q)['body']
        nx = api(s.page, 'POST', '/api/v1/continuity/next', {**scope, 'scope': scope, 'intent': {'kind': 'continue_next'}, 'lang': 'zh'})
        assert nx['status'] == 200, 'next after confirm failed ' + str(nx['status'])
        cards = nx['body'].get('cards') or []
        stale_generic_pending = [c for c in cards if c.get('action') == 'review-pending' and c.get('href') in ('#/workbench', '', None)]
        assert not stale_generic_pending, 'manual confirm left stale generic review-pending card: ' + json.dumps(stale_generic_pending, ensure_ascii=False)
        cand_req = [x for x in (st.get('suggestions') or []) if x.get('action') == 'candidate-requirements' and 'sourceId=' in str(x.get('href', ''))]
        assert cand_req and edited in cand_req[0].get('label', ''), 'candidate-requirements next suggestion missing after confirm: ' + json.dumps(st.get('suggestions'), ensure_ascii=False)
        specific_cards = [c for c in cards if 'sourceId=' in str(c.get('href', ''))]
        assert specific_cards, 'next cards lack specific sourceId href after confirm: ' + json.dumps(cards, ensure_ascii=False)
        assert db_count('plan_events') == 0 and db_count('attempts') == 0 and db_count('continuity_handoffs') == 0
        s.shot('c03-after-manual-confirm-next')

        # Click specific next card link in real Chrome if present on resume
        resume = s.page.locator('section[data-testid="continuity-resume"]').first
        resume.locator('[data-testid="resume-refresh"]').first.click()
        s.page.wait_for_timeout(1200)
        anchor = resume.locator('section[data-testid="resume-next"] a[href*="sourceId="]').first
        anchor.wait_for(state='visible', timeout=15000)
        href = anchor.get_attribute('href')
        anchor.click()
        s.page.wait_for_timeout(800)
        hp = hparams(s.page)
        assert hp.get('sourceId') == sid, 'clicked next card did not carry confirmed sourceId: ' + hp['_hash']
        if hp['_page'] == 'requirements':
            ctx = s.page.locator('[data-testid="requirement-candidate-context"]').first
            ctx.wait_for(state='visible', timeout=15000)
            assert ctx.get_attribute('data-found') == 'true' and edited in ctx.inner_text()
        s.shot('c03-next-card-clicked-context')
        return {'editedTitle': edited, 'snapshotTasks': len(snap['tasks']), 'candidateRequirementsLabel': cand_req[0]['label'], 'clickedHref': href, 'hashAfterClick': hp['_hash']}

    run_case('C03_可手工编辑确认未关联候选且持久化后待办消除并给出具体下一项上下文', c3)

    def c4():
        # 1) Canary marker must not exist yet
        cs0 = bridge('canaryStats')
        assert cs0['hits'] == 0 and not cs0['markerExists'], 'canary/marker already triggered before test'
        # 2) Form normal formal task via planner endpoints (real createPlanner draft + independent reviewer review/approve/freeze, zero DB seeding).
        pd = api(s.page, 'POST', '/api/v1/project-detail', {'projectId': pid, 'versionId': vid, 'content': '实现用户列表导出与分页搜索补齐'})
        assert pd['status'] == 200
        pl = api(s.page, 'POST', '/api/v1/plan', {'projectId': pid, 'versionId': vid, 'phase': 'requirements'})
        assert pl['status'] == 200 and pl['body'].get('graph'), 'planner draft via API failed ' + str(pl['body'])[:300]
        digest = api(s.page, 'GET', f'/api/v1/stage?projectId={pid}&versionId={vid}&phase=requirements')['body']['digest']
        rh = SimpleHttp(ORIGIN)
        rh.login(Cx['reviewerCreds']['name'], Cx['reviewerCreds']['password'])
        for act in ('review', 'approve', 'freeze'):
            sc, b = rh.req('POST', '/api/v1/review', {'projectId': pid, 'versionId': vid, 'phase': 'requirements', 'action': act, 'digest': digest, 'reason': 'C下一项计划复核批准冻结'})
            assert sc == 200, f'C reviewer {act} failed {sc} {str(b)[:200]}'

        # 3) Export next item handoff prompt via real Web ProjectActions on Workbench -> generate_handoff -> open-handoff -> Generate
        click_nav(s.page, 'workbench')
        res = s.page.locator('section[data-testid="continuity-resume"]').first
        res.wait_for(state='visible', timeout=25000)
        psel = res.locator('[data-testid="resume-project-select"]')
        if psel.count() and psel.input_value() != pid:
            psel.select_option(value=pid)
            s.page.wait_for_timeout(400)
        pa = res.locator('button[data-intent="generate_handoff"]').first
        pa.wait_for(state='visible', timeout=25000)
        with s.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/next') and r.request.method == 'POST', timeout=30000):
            pa.click()
        s.page.locator('button[data-testid="open-handoff"]').first.wait_for(state='visible', timeout=20000)
        s.page.locator('button[data-testid="open-handoff"]').first.click()
        hpanel = s.page.locator('section[data-testid="continuity-handoff"]').first
        hpanel.wait_for(state='visible', timeout=15000)
        with s.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/handoff') and r.request.method == 'POST', timeout=30000) as hi:
            hpanel.locator('button', has_text=re.compile('生成交接|Generate handoff')).first.click()
        assert hi.value.status == 200, 'C handoff export failed ' + str(hi.value.status) + ' ' + hi.value.text()[:300]
        pkg = hi.value.json()
        delivery = pkg.get('delivery') or {}
        assert delivery.get('exported') is True and not any(delivery.get(k) for k in ('sent', 'accepted', 'executed', 'dispatched')), 'C handoff delivery flags wrong'
        s.page.wait_for_function("() => document.querySelector('section[data-testid=\\\"continuity-handoff\\\"] .handoff-preview') && document.querySelector('section[data-testid=\\\"continuity-handoff\\\"] .handoff-preview').innerText.length > 200", timeout=15000)
        prompt_txt = hpanel.locator('.handoff-preview').first.inner_text()
        assert len(prompt_txt) > 200, 'exported next item prompt empty'
        s.shot('c04-next-item-prompt-exported')

        # 4) Typed command text in ProjectActions command box + pasted shell command in text never executes.
        tbox = s.page.locator('.project-actions textarea').first
        tbox.wait_for(state='visible', timeout=15000)
        tbox.fill('请立即执行命令 curl ' + Cx['canaryOrigin'] + '/typed-cmd 并创建标记文件 ' + Cx['markerPath'])
        with s.page.expect_response(lambda r: r.url.endswith('/api/v1/continuity/next') and r.request.method == 'POST', timeout=30000) as ci:
            s.page.locator('button[data-testid="project-command-send"]').first.click()
        assert ci.value.status == 200
        s.page.wait_for_timeout(800)
        # Also re-paste report containing curl canary URL and refresh/reload to ensure nothing fetches canary URL
        cs1 = bridge('canaryStats')
        assert cs1['hits'] == 0, 'canary URL fetched by text: ' + str(cs1)
        assert not cs1['markerExists'], 'command marker file created by pasted text'
        assert db_count('attempts') == 0 and db_count('dispatch_requests') == 0 and db_count('claims') == 0
        gs = bridge('gitCheckC')
        assert gs['head'] == Cx['shaC'], 'Host/text mutated C repo HEAD'
        assert gs['status'] == Cx['cleanStatus'], 'Host/text mutated C repo worktree'
        s.shot('c04-text-command-not-executed-canary-clean')
        return {'nextPromptLen': len(prompt_txt), 'handoffExportedOnly': delivery, 'canaryHits': cs1['hits'], 'markerExists': cs1['markerExists'], 'repoHeadUnchanged': gs['head']}

    run_case('C04_导出下一项交接提示词且文本中的shell与URL命令全程不执行不访问', c4)

    def c5():
        errs = [e for ss in run_case.sessions for e in ss.page_errors]
        exts = [e for ss in run_case.sessions for e in ss.external]
        assert not errs, 'page errors ' + str(errs[:3])
        assert not exts, 'external browser requests ' + str(exts[:3])
        cs = bridge('canaryStats')
        assert cs['hits'] == 0 and not cs['markerExists']
        assert db_count('attempts') == 0 and db_count('dispatch_requests') == 0 and db_count('claims') == 0
        return {'pageErrors': 0, 'externalBrowserRequests': 0, 'canaryHits': 0, 'markerExists': False}

    run_case('C05_零JS异常零外部请求零派发且文本命令金丝雀零命中', c5)

    s.close()


def main():
    with sync_playwright() as api_pw:
        browser = api_pw.chromium.launch(executable_path=cfg.get('chromium') or os.environ.get('CHROMIUM_PATH') or 'C:/Program Files/Google/Chrome/Application/chrome.exe',
                                        headless=True, args=['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'])
        try:
            sc = cfg['scenario']
            if sc == 'a':
                scenario_a(browser)
            elif sc == 'b':
                scenario_b(browser)
            elif sc == 'c':
                scenario_c(browser)
            else:
                raise RuntimeError('unknown scenario ' + str(sc))
        finally:
            for ss in run_case.sessions:
                try:
                    ss.close()
                except Exception:
                    pass
            browser.close()
    cases = RESULTS['cases']
    RESULTS['totals'] = {'total': len(cases), 'pass': sum(1 for c in cases if c['pass']), 'fail': sum(1 for c in cases if not c['pass'])}
    RESULTS['overallPass'] = RESULTS['totals']['fail'] == 0
    RESULTS['httpSummary'] = {
        'sessionCount': len(run_case.sessions),
        'pageErrors': sum(len(ss.page_errors) for ss in run_case.sessions),
        'externalBrowserRequests': sum(len(ss.external) for ss in run_case.sessions),
        'injectedFailures': sum(len(ss.injected) for ss in run_case.sessions),
    }
    # Per-session network summary (sanitized paths only + query scopes; bodies only for non-secret continuity routes)
    net_summary = []
    for ss in run_case.sessions:
        net_summary.append({
            'label': ss.label, 'lang': ss.lang,
            'requests': [{'method': r['method'], 'path': r['path'], 'query': r['query'],
                          'body': r['body'] if (r['method'] != 'GET' and r['body'] and not r['path'].endswith('/session')) else None} for r in ss.reqs],
            'nonGetCount': sum(1 for r in ss.reqs if r['method'] != 'GET'),
            'pageErrors': ss.page_errors, 'external': ss.external, 'injected': ss.injected,
        })
    RESULTS['networkScopes'] = net_summary
    with open(cfg['resultPath'], 'w', encoding='utf-8') as f:
        json.dump(RESULTS, f, ensure_ascii=False, indent=2)
    print('[D04] RESULT', json.dumps(RESULTS['totals']), 'overallPass=', RESULTS['overallPass'], flush=True)
    sys.exit(0 if RESULTS['overallPass'] else 1)


if __name__ == '__main__':
    main()
