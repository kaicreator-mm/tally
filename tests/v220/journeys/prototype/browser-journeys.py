"""Browser-driven installed JX journeys. Real UI via the provided browser-venv and system Chrome.
Server/API readback is performed with the same browser session cookies and CSRF token.
Fails are recorded per substep rather than hidden; no SQLite or product files are touched.
"""
import json
import os
import re
import sys
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright, expect

ORIGIN = os.environ['JX_ORIGIN'].rstrip('/')
JOURNEY = os.environ['JX_JOURNEY']
RESULT_FILE = os.environ.get('JX_RESULT_FILE')
COORD_FILE = os.environ.get('JX_COORD_FILE')
STATE_FILE = os.environ.get('JX_STATE_FILE')
PASSWORD = os.environ.get('JX_PASSWORD', 'jx-owner-pass-2026')
NEW_PASSWORD = os.environ.get('JX_NEW_PASSWORD', 'jx-owner-pass-2026-new')

substeps = []
data = {}
errors = []
console_errors = []
page_errors = []
network_events = []
responses = []

SENSITIVE_KEYS = {'csrftoken', 'password', 'cookie', 'set_cookie', 'set-cookie', 'authorization',
                  'accesstoken', 'refreshtoken', 'secret', 'apikey', 'api_key', 'x-csrf-token'}

def redact(value):
    if isinstance(value, dict):
        return {key: '[REDACTED]' if str(key).lower() in SENSITIVE_KEYS else redact(item)
                for key, item in value.items()}
    if isinstance(value, list):
        return [redact(item) for item in value]
    if isinstance(value, str):
        text = value
        for key in SENSITIVE_KEYS:
            text = re.sub(r'(?i)(["\']?' + re.escape(key) + r'["\']?\s*[:=]\s*["\'])[^"\']+', r'\1[REDACTED]', text)
        return text
    return value


def substep(sid, status, detail='', extra=None):
    row = redact({'id': sid, 'status': status, 'detail': detail})
    if extra is not None:
        row['data'] = redact(extra)
    substeps.append(row)
    print(f'[{status}] {sid}: {row["detail"]}', flush=True)
    return row


def mapping_update(**values):
    mapping = data.setdefault('mapping', {})
    for key, value in values.items():
        if value is not None:
            mapping[key] = value


def run_step(sid, fn):
    try:
        value = fn()
        if isinstance(value, dict) and 'status' in value:
            extra = {k: v for k, v in value.items() if k not in ('status', 'detail')}
            substep(sid, value['status'], value.get('detail', ''), extra or None)
        else:
            substep(sid, 'PASS', str(value or 'ok')[:500], value if isinstance(value, dict) else None)
        return True
    except Exception as exc:
        detail = f'{type(exc).__name__}: {exc}'
        substep(sid, 'FAIL', detail[:1200])
        errors.append({'step': sid, 'error': detail, 'trace': traceback.format_exc()[-2000:]})
        try:
            body = page.locator('body').inner_text()[:600]
            print('BODY_AT_FAILURE:', body.replace('\n', ' | '), flush=True)
        except Exception:
            pass
        return False


class Api:
    def __init__(self, page):
        self.page = page
        self.csrf = None

    def _session(self):
        res = self.page.evaluate("""async () => {
          const r = await fetch('/api/v1/session', {credentials: 'same-origin'});
          const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
          return {status: r.status, json: j};
        }""")
        if res['status'] == 200 and res.get('json', {}).get('session'):
            self.csrf = res['json']['session']['csrfToken']
        return res

    def call(self, method, path, body=None, csrf=True, omit=False):
        arg = {'method': method, 'path': path, 'body': body, 'csrf': self.csrf if csrf else None,
               'omit': bool(omit)}
        if csrf and self.csrf is None:
            self._session()
            arg['csrf'] = self.csrf
        return self.page.evaluate("""async (a) => {
          const headers = {};
          if (a.body !== null && a.body !== undefined) headers['content-type'] = 'application/json';
          if (a.csrf) headers['x-csrf-token'] = a.csrf;
          const r = await fetch('/api/v1' + a.path, {method: a.method, headers,
            body: a.body === null || a.body === undefined ? undefined : JSON.stringify(a.body),
            credentials: a.omit ? 'omit' : 'same-origin'});
          const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
          return {status: r.status, json, text: text.slice(0, 4000)};
        }""", arg)

    def ok(self, method, path, body=None):
        res = self.call(method, path, body)
        if not (200 <= res['status'] < 300):
            raise AssertionError(f'{method} {path} -> {res["status"]} {res["text"][:400]}')
        return res['json']

    def get(self, path):
        return self.ok('GET', path)

    def post(self, path, body):
        return self.ok('POST', path, body)


def raw_http(method, path, body=None, cookie=None, csrf=None):
    """Explicit-cookie request, used for rotation/revocation checks."""
    headers = {'Origin': ORIGIN}
    data_bytes = None
    if body is not None:
        headers['Content-Type'] = 'application/json'
        data_bytes = json.dumps(body).encode()
    if cookie:
        headers['Cookie'] = cookie
    if csrf:
        headers['x-csrf-token'] = csrf
    req = urllib.request.Request(ORIGIN + path, data=data_bytes, headers=headers, method=method)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(req, timeout=15) as resp:
            text = resp.read().decode('utf-8', 'replace')
            set_cookie = resp.headers.get('set-cookie')
            try:
                parsed = json.loads(text) if text else None
            except Exception:
                parsed = None
            return {'status': resp.status, 'json': parsed, 'text': text[:2000], 'set_cookie': set_cookie}
    except urllib.error.HTTPError as err:
        text = err.read().decode('utf-8', 'replace')
        try:
            parsed = json.loads(text) if text else None
        except Exception:
            parsed = None
        return {'status': err.code, 'json': parsed, 'text': text[:2000], 'set_cookie': None}


def cookie_header(page):
    cookies = [c for c in page.context.cookies() if c.get('name') == 'tally_session']
    return '; '.join(f'{c["name"]}={c["value"]}' for c in cookies)


def write_coord(update):
    if not COORD_FILE:
        return
    p = Path(COORD_FILE)
    try:
        current = json.loads(p.read_text(encoding='utf-8') or '{}')
    except Exception:
        current = {}
    projects = current.setdefault('projects', {})
    for pid, cfg in update.items():
        projects[pid] = {**projects.get(pid, {}), **cfg}
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(current, ensure_ascii=False, indent=2), encoding='utf-8')


def set_hash(page, route, **query):
    pairs = '&'.join(f'{k}={urllib.parse.quote(str(v), safe="")}' for k, v in query.items() if v is not None)
    h = f'#/{route}' + ('?' + pairs if pairs else '')
    page.evaluate('(h) => { location.hash = h; }', h)
    page.wait_for_timeout(120)


def goto_route(page, route, **query):
    pairs = '&'.join(f'{k}={urllib.parse.quote(str(v), safe="")}' for k, v in query.items() if v is not None)
    h = f'#/{route}' + ('?' + pairs if pairs else '')
    page.goto(ORIGIN + '/app/' + h)
    page.wait_for_load_state('domcontentloaded')


def wait_heading(page, regex, timeout=12000):
    expect(page.get_by_role('heading', level=1, name=re.compile(regex))).to_be_visible(timeout=timeout)


def click_button(page, regex, exact=False, timeout=12000):
    btn = page.get_by_role('button', name=regex if exact else re.compile(regex)).first
    btn.wait_for(state='visible', timeout=timeout)
    expect(btn).to_be_enabled(timeout=timeout)
    btn.click()


def setup_first_run(page, name='owner', password=PASSWORD):
    page.goto(ORIGIN + '/app/#/projects')
    expect(page.get_by_role('heading', name=re.compile(r'创建首个账户|Create the first account'))).to_be_visible()
    page.fill('#w01-name', name)
    page.fill('#w01-password', password)
    page.get_by_role('button', name=re.compile(r'创建并登录|Create and sign in')).click()
    wait_heading(page, r'^(项目|Projects)$')


def ui_login(page, name, password):
    page.goto(ORIGIN + '/app/#/projects')
    expect(page.get_by_role('heading', name=re.compile(r'登录工作空间|Sign in to your workspace'))).to_be_visible()
    page.fill('#w01-name', name)
    page.fill('#w01-password', password)
    page.get_by_role('button', name=re.compile(r'^登录$|^Sign in$')).click()
    wait_heading(page, r'^(项目|Projects)$')


def create_project(page, api, name, repo):
    page.goto(ORIGIN + '/app/#/projects')
    wait_heading(page, r'^(项目|Projects)$')
    # A project view can be open from the previous helper call; its back button returns to the list.
    back = page.get_by_role('button', name=re.compile(r'^项目$|^Projects$'))
    if back.count() and back.first.is_visible():
        back.first.click()
        page.wait_for_timeout(100)
    page.fill('input[name=name]', name)
    page.fill('input[name=repository]', repo)
    page.locator('form:has(input[name=repository]) button').click()
    expect(page.locator('fieldset legend').filter(has_text=name)).to_be_visible(timeout=10000)
    projects = api.get('/projects')['data']
    found = [p for p in projects if p['name'] == name]
    if len(found) != 1:
        raise AssertionError(f'expected one project {name}, got {len(found)}')
    return found[0]['projectId']


def back_to_projects(page):
    back = page.get_by_role('button', name=re.compile(r'^项目$|^Projects$'))
    if back.count() and back.first.is_visible():
        back.first.click()
        page.wait_for_timeout(120)


def create_version(page, api, project_id, version, goal, acceptance, select=False):
    # Ensure the project's VersionList is visible.
    if not page.locator('form:has(input[name=version])').count():
        page.goto(ORIGIN + '/app/#/projects')
        wait_heading(page, r'^(项目|Projects)$')
        page.locator('tbody').get_by_role('button', name=re.compile(r'^' + re.escape(
            next(p['name'] for p in api.get('/projects')['data'] if p['projectId'] == project_id)) + r'$')).click()
        expect(page.locator('form:has(input[name=version])')).to_be_visible()
    page.fill('input[name=version]', version)
    page.fill('form:has(input[name=version]) input[name=goal]', goal)
    page.fill('form:has(input[name=version]) input[name=acceptance]', acceptance)
    page.locator('form:has(input[name=version]) button').click()
    expect(page.locator('tbody').filter(has_text=version)).to_be_visible(timeout=10000)
    versions = api.get('/projects/' + project_id + '/versions')['data']
    found = [v for v in versions if v['canonicalVersion'] == version]
    if len(found) != 1:
        raise AssertionError(f'expected one version {version}, got {len(found)}')
    version_id = found[0]['versionId']
    if select:
        row = page.locator('tbody tr').filter(has_text=version).first
        row.locator('input[type=radio]').check()
        click_button(page, r'^确认选择$|^Confirm selection$', exact=False)
        page.wait_for_load_state('domcontentloaded')
    return version_id


def create_project_version(page, api, name, repo, version, goal, acceptance):
    project_id = create_project(page, api, name, repo)
    version_id = create_version(page, api, project_id, version, goal, acceptance, select=False)
    back_to_projects(page)
    return project_id, version_id


PHASE_LABEL = {'requirements': '需求', 'architecture': '架构', 'implementation': '实现',
               'testing': '测试', 'operations': '运维'}


def select_scope(page, project_id, version_id, reload=True):
    """Choose project and version through the real top-right scope pickers."""
    if reload or page.locator('.w01-scope select').count() == 0:
        page.goto(ORIGIN + '/app/#/projects')
        page.reload()
        wait_heading(page, r'^(项目|Projects)$')
    selects = page.locator('.w01-scope select')
    project_select = selects.nth(0)
    expect(project_select).to_be_enabled(timeout=10000)
    page.wait_for_function("""(pid) => {
      const s = document.querySelector('.w01-scope select');
      return s && [...s.options].some(o => o.value === pid);
    }""", arg=project_id, timeout=10000)
    project_select.select_option(value=project_id)
    version_select = selects.nth(1)
    expect(version_select).to_be_enabled(timeout=10000)
    page.wait_for_function("""(vid) => {
      const s = document.querySelectorAll('.w01-scope select')[1];
      return s && [...s.options].some(o => o.value === vid);
    }""", arg=version_id, timeout=10000)
    version_select.select_option(value=version_id)
    page.wait_for_timeout(200)


def go_selected(page, project_name, version_name, phase, task_id=None, project_id=None, version_id=None, reload=True):
    select_scope(page, project_id, version_id, reload=reload)
    label = PHASE_LABEL[phase]
    page.get_by_role('link', name=re.compile('^' + label + '$')).click()
    wait_heading(page, '^' + label + '$')
    if task_id:
        set_hash(page, phase, projectId=project_id, versionId=version_id, taskId=task_id)
        expect(page.locator('article h2')).to_contain_text(task_id + ' ·', timeout=10000)


def open_task_chat(page, project_name, version_name, phase, task_id, project_id, version_id, reload=True):
    go_selected(page, project_name, version_name, phase, task_id=task_id, project_id=project_id, version_id=version_id,
                reload=reload)
    click_button(page, r'^任务会话$|^Task chat$')
    expect(page.locator('textarea')).to_be_visible(timeout=10000)


def open_stage(page, page_name, project_id, version_id, task_id=None):
    q = {'projectId': project_id, 'versionId': version_id}
    if task_id:
        q['taskId'] = task_id
    set_hash(page, page_name, **q)
    wait_heading(page, r'^(' + PHASE_LABEL[page_name] + r')$')


def generate_plan(page, phase_name):
    click_button(page, r'^生成草案$|^Generate draft$')
    expect(page.get_by_role('heading', name=re.compile(r'^' + phase_name + r' · r1$'))).to_be_visible(timeout=12000)


def open_chat(page):
    click_button(page, r'^流程会话$|^Stage chat$')
    expect(page.locator('textarea')).to_be_visible(timeout=10000)
    expect(page.get_by_role('button', name=re.compile(r'^发送$|^Send$'))).to_be_visible()


def thread_for(api, project_id, version_id, phase, task_id=''):
    items = api.get('/thread-index')['items']
    found = [x for x in items if x['projectId'] == project_id and x['versionId'] == version_id
             and x['phase'] == phase and (x.get('taskId') or '') == task_id]
    return found


def send_and_finish(page, text, rounds_after=None):
    box = page.get_by_label(re.compile(r'继续输入|Continue writing'))
    box.fill(text)
    click_button(page, r'^发送$|^Send$')
    expect(page.locator('ol.chat-messages li').filter(has_text=text).first).to_be_visible(timeout=10000)
    click_button(page, r'^完成$|^Finish$')
    if rounds_after is not None:
        expect(page.locator('details')).to_have_count(rounds_after, timeout=10000)


# ---------------- JX01 ----------------
def jx01(page, api):
    def s_first_run():
        page.goto(ORIGIN + '/app/#/projects')
        before = page.evaluate("""async () => {
          const r = await fetch('/api/v1/session', {credentials: 'omit'});
          const j = await r.json().catch(() => null);
          return {status: r.status, json: j};
        }""")
        if before['status'] != 401 or before.get('json', {}).get('error', {}).get('code') != 'SESSION_REQUIRED':
            raise AssertionError(f'pre-setup session not 401 SESSION_REQUIRED: {before}')
        if 'setup' not in before['json']['error'].get('actions', []):
            raise AssertionError(f'pre-setup repair actions missing setup: {before}')
        expect(page.get_by_role('heading', name=re.compile(r'创建首个账户|Create the first account'))).to_be_visible()
        page.fill('#w01-name', 'owner')
        page.fill('#w01-password', PASSWORD)
        page.get_by_role('button', name=re.compile(r'创建并登录|Create and sign in')).click()
        wait_heading(page, r'^(项目|Projects)$')
        ses = api._session()
        if ses['status'] != 200:
            raise AssertionError(f'authenticated session after setup: {ses["status"]}')
        return {'detail': 'empty host offered first-run setup; owner created and session opened',
                'preSetup': before['status'], 'actions': before['json']['error'].get('actions'),
                'session': ses['json']['session']}

    if not run_step('JX01.first_run_setup', s_first_run):
        return

    project_id = None
    version_id = None

    def s_project():
        nonlocal project_id
        project_id = create_project(page, api, 'Orders', 'team/orders')
        mapping_update(project=project_id)
        write_coord({project_id: {'name': 'Orders', 'goal': '导出订单 CSV', 'modules': ['apps/orders'],
                                  'repo': 'team/orders', 'repoId': 101, 'specScope': 'Orders'}})
        projects = api.get('/projects')['data']
        row = [p for p in projects if p['projectId'] == project_id]
        if len(row) != 1 or row[0]['name'] != 'Orders':
            raise AssertionError('project readback failed')
        return {'detail': 'created project Orders through ProjectList', 'projectId': project_id}

    run_step('JX01.create_project', s_project)

    def s_version():
        nonlocal version_id
        version_id = create_version(page, api, project_id, 'v1.0', '导出订单 CSV',
                                    '导出的 CSV 行数等于所选订单数且字段完整', select=False)
        body = page.locator('body').inner_text()
        if '验收条件：导出的 CSV 行数等于所选订单数且字段完整' not in body:
            raise AssertionError('acceptance criteria not visible on project version list')
        row = page.locator('tbody tr').filter(has_text='v1.0').first
        row.locator('input[type=radio]').check()
        click_button(page, r'^确认选择$|^Confirm selection$')
        page.wait_for_timeout(150)
        wait_heading(page, r'^需求$')
        details = api.get('/project-detail?projectId=' + project_id)['items']
        detail = [x for x in details if x['version'] == version_id]
        if len(detail) != 1 or detail[0]['content'] != '导出订单 CSV' or detail[0]['acceptance'] != '导出的 CSV 行数等于所选订单数且字段完整':
            raise AssertionError(f'version goal/acceptance readback mismatch: {detail}')
        versions = api.get('/projects/' + project_id + '/versions')['data']
        if [v for v in versions if v['versionId'] == version_id][0]['canonicalVersion'] != 'v1.0':
            raise AssertionError('version row readback mismatch')
        mapping_update(version=version_id)
        return {'detail': 'version v1.0 created with separate goal and acceptance; selected into requirements',
                'versionId': version_id, 'goal': detail[0]['content'], 'acceptance': detail[0]['acceptance']}

    run_step('JX01.create_version_acceptance', s_version)

    def s_duplicate():
        page.goto(ORIGIN + '/app/#/projects')
        wait_heading(page, r'^(项目|Projects)$')
        page.locator('tbody').get_by_role('button', name=re.compile(r'^Orders$')).click()
        expect(page.locator('form:has(input[name=version])')).to_be_visible()
        before = len(api.get('/projects/' + project_id + '/versions')['data'])
        page.fill('input[name=version]', 'v1.0')
        page.fill('form:has(input[name=version]) input[name=goal]', '重复目标')
        page.fill('form:has(input[name=version]) input[name=acceptance]', '重复验收')
        page.locator('form:has(input[name=version]) button').click()
        expect(page.get_by_text(re.compile(r'版本已存在或格式无效|Version already exists'))).to_be_visible(timeout=10000)
        page.wait_for_timeout(150)
        after = len(api.get('/projects/' + project_id + '/versions')['data'])
        status = page.locator('fieldset p[role=status]').inner_text().strip()
        # Replay the same duplicate through the public command API to record the exact HTTP refusal.
        record = [p for p in api.get('/projects')['data'] if p['projectId'] == project_id][0]
        replay = api.call('POST', '/projects/' + project_id + '/versions', {
            'schemaVersion': 1, 'commandId': 'jx01-duplicate-version', 'expectedRevision': record.get('revision', 0),
            'action': 'createVersion', 'scope': {'kind': 'PROJECT', 'projectId': project_id, 'versionId': None},
            'payload': {'canonicalVersion': 'v1.0'}})
        if after != before:
            raise AssertionError(f'duplicate version changed count {before}->{after}')
        if replay['status'] not in (409, 422):
            raise AssertionError(f'duplicate version HTTP status unexpected: {replay["status"]} {replay["text"][:200]}')
        if 'v1.0' not in page.locator('tbody').inner_text():
            raise AssertionError('version list disappeared after refusal')
        return {'detail': f'duplicate rejected (UI: {status}; API replay HTTP {replay["status"]})',
                'httpStatus': replay['status'], 'uiStatus': status, 'count': after}

    run_step('JX01.duplicate_version_rejected', s_duplicate)

    def s_chat_form():
        goto_route(page, 'requirements', projectId=project_id, versionId=version_id)
        wait_heading(page, r'^需求$')
        open_chat(page)
        threads = thread_for(api, project_id, version_id, 'requirements', '')
        if len(threads) != 1:
            raise AssertionError(f'expected one DAG thread, got {len(threads)}')
        thread_id = threads[0]['id']
        mapping_update(requirementsThread=thread_id)
        expect(page.locator('form.chat-form')).to_be_visible()
        labels = page.locator('form.chat-form label').all_inner_texts()
        fields_view = api.get('/threads/' + thread_id)['fields']
        values = {'goal': 'form-goal-value', 'format': 'markdown', 'reason': 'form-reason-value',
                  'notes': 'form-notes-value', 'target': 'PRD', 'dependencies': 'PRD', 'name': 'N1',
                  'check': 'done', 'agent': 'codex', 'code': 'x=1'}
        for field in fields_view:
            name = field['name']
            inp = page.locator(f'form.chat-form [name={name}]')
            if not inp.count():
                raise AssertionError(f'dynamic form missing field {name}; labels={labels}')
            tag = inp.evaluate('e => e.tagName')
            if tag == 'SELECT':
                if name == 'action':
                    inp.select_option('reviseGoal')
                else:
                    opts = inp.locator('option').all_inner_texts()
                    inp.select_option(label=opts[-1])
            else:
                inp.fill(values.get(name, f'form-{name}-value'))
        page.locator('form.chat-form button[type=submit]').click()
        expect(page.locator('ol.chat-messages li').first).to_be_visible(timeout=10000)
        send_and_finish(page, '首轮需求说明：仅导出所选订单', rounds_after=1)
        view = api.get('/threads/' + thread_id)
        if len(view['messages']) != 2 or len(view['rounds']) != 1:
            raise AssertionError(f'thread readback messages={len(view["messages"])} rounds={len(view["rounds"])}')
        if view['rounds'][0]['fromExclusive'] != 0 or view['rounds'][0]['toInclusive'] != 2:
            raise AssertionError('unexpected checkpoint range')
        return {'detail': 'dynamic form fields submitted and first summary saved',
                'threadId': thread_id, 'fields': [x['name'] for x in view['fields']],
                'labels': labels, 'messages': len(view['messages']), 'rounds': len(view['rounds'])}

    run_step('JX01.requirements_dynamic_form', s_chat_form)

    thread_id = None
    if substeps and substeps[-1]['status'] == 'PASS':
        thread_id = substeps[-1].get('data', {}).get('threadId')

    def s_plan():
        leave_chat(page, r'^需求$')
        generate_plan(page, 'requirements')
        stage = api.get('/stage?projectId=' + project_id + '&versionId=' + version_id + '&phase=requirements')
        if not stage.get('graph') or stage['graph']['revision'] != 1:
            raise AssertionError(f'plan readback unexpected: {stage}')
        nodes = stage['graph']['nodes']
        if len(nodes) != 1 or nodes[0]['key']['taskId'] != 'PRD':
            raise AssertionError(f'requirements plan nodes unexpected: {[n["key"]["taskId"] for n in nodes]}')
        return {'detail': 'first DAG generated from planning provider', 'digest': stage['digest'],
                'node': nodes[0]['key']['taskId'], 'goal': nodes[0]['goal']}

    run_step('JX01.first_dag_generated', s_plan)

    def s_adjust():
        nonlocal thread_id
        click_button(page, r'^调整$|^Adjust$')
        expect(page.locator('textarea')).to_be_visible(timeout=10000)
        threads = thread_for(api, project_id, version_id, 'requirements', '')
        if len(threads) != 1 or threads[0]['id'] != thread_id:
            raise AssertionError(f'same session not reused: before={thread_id} after={[t["id"] for t in threads]}')
        send_and_finish(page, '调整目标：补充验收口径', rounds_after=2)
        view = api.get('/threads/' + thread_id)
        if len(view['rounds']) != 2 or view['messages'][-1]['text'] != '调整目标：补充验收口径':
            raise AssertionError('second round not recorded in same thread')
        leave_chat(page, r'^需求$')
        expect(page.get_by_role('heading', name=re.compile(r'^requirements · r1$'))).to_be_visible()
        page.locator('details summary').filter(has_text=re.compile('查看差异|Compare')).click()
        click_button(page, r'^确认补丁$|^Confirm patch$')
        expect(page.get_by_role('heading', name=re.compile(r'^requirements · r2$'))).to_be_visible(timeout=12000)
        stage = api.get('/stage?projectId=' + project_id + '&versionId=' + version_id + '&phase=requirements')
        node = stage['graph']['nodes'][0]
        if stage['graph']['revision'] != 2 or not node['goal'].startswith('更新目标 · 调整目标'):
            raise AssertionError(f'patched stage readback unexpected: r={stage["graph"]["revision"]} goal={node["goal"]}')
        threads2 = thread_for(api, project_id, version_id, 'requirements', '')
        if len(threads2) != 1 or threads2[0]['id'] != thread_id:
            raise AssertionError('adjustment created a different thread')
        return {'detail': 'adjustment applied in same session and same DAG thread',
                'threadId': thread_id, 'revision': stage['graph']['revision'], 'goal': node['goal']}

    run_step('JX01.adjust_reuses_same_session', s_adjust)

    def s_blueprint():
        set_hash(page, 'requirements', projectId=project_id, versionId=version_id)
        wait_heading(page, r'^需求$')
        click_button(page, r'^设计与蓝图$|^Specifications$')
        expect(page.get_by_role('heading', name=re.compile(r'约束文件|Constraints'))).to_be_visible(timeout=10000)
        body = page.locator('body').inner_text()
        if '可选领域蓝图' not in body:
            raise AssertionError('optional blueprint note missing')
        page.get_by_role('button', name=re.compile(r'^SAP\.md$')).click()
        expect(page.get_by_text(re.compile(r'未采用（可选，不参与发布）|Not adopted'))).to_be_visible()
        page.get_by_role('button', name=re.compile(r'^product\.md$')).click()
        with page.expect_response(lambda r: '/spec-action' in r.url and r.request.method == 'POST') as r1:
            click_button(page, r'^提交复核$|^Request review$')
        if r1.value.status != 200:
            raise AssertionError(f'spec review status {r1.value.status}')
        page.wait_for_timeout(200)
        # Architecture stage: bind and freeze the optional blueprint selection.
        set_hash(page, 'architecture', projectId=project_id, versionId=version_id)
        wait_heading(page, r'^架构$')
        click_button(page, r'^设计与蓝图$|^Specifications$')
        expect(page.get_by_role('heading', name=re.compile(r'约束文件|Constraints'))).to_be_visible(timeout=10000)
        page.get_by_role('button', name=re.compile(r'^DIS\.md$')).click()
        with page.expect_response(lambda r: '/spec-action' in r.url and r.request.method == 'POST') as r2:
            click_button(page, r'^关联蓝图$|^Bind blueprint$')
        if r2.value.status != 200:
            raise AssertionError(f'spec bind status {r2.value.status}')
        page.wait_for_timeout(200)
        page.get_by_role('button', name=re.compile(r'^申请冻结$|^Request freeze$')).click()
        reason = page.get_by_label(re.compile(r'申请冻结.*原因及证据|Request freeze.*Reason'))
        reason.fill('核对蓝图采用与冻结边界')
        with page.expect_response(lambda r: '/spec-action' in r.url and r.request.method == 'POST') as r3:
            click_button(page, r'^提交冻结申请$|^Submit freeze request$')
        if r3.value.status != 200:
            raise AssertionError(f'spec freeze status {r3.value.status}')
        expect(page.get_by_text(re.compile(r'已冻结|Frozen'))).to_be_visible(timeout=10000)
        spec = api.get('/specifications?projectId=' + project_id + '&versionId=' + version_id + '&phase=architecture')
        if spec.get('frozen') is not True:
            raise AssertionError('specifications readback not frozen')
        set_hash(page, 'implementation', projectId=project_id, versionId=version_id)
        wait_heading(page, r'^实现$')
        body2 = page.locator('body').inner_text()
        if '生成草案' not in body2 and 'Generate draft' not in body2:
            raise AssertionError('implementation stage not reachable with draft action')
        return {'detail': 'optional blueprint browsed, unadopted path shown, req review + arch bind/freeze accepted',
                'specRevision': spec.get('revision'), 'specFrozen': spec.get('frozen'),
                'selected': spec.get('selected'), 'implementationReached': True}

    run_step('JX01.blueprint_optional_and_spec_review', s_blueprint)

    def s_record():
        page.goto(ORIGIN + '/app/#/projects')
        wait_heading(page, r'^(项目|Projects)$')
        # Open the project's version list via the scope selection or project row.
        if not page.locator('form:has(input[name=version])').count():
            page.locator('tbody').get_by_role('button', name=re.compile(r'^Orders$')).click()
            expect(page.locator('form:has(input[name=version])')).to_be_visible()
        row = page.locator('tbody tr').filter(has_text='v1.0').first
        row.get_by_role('button', name=re.compile(r'^版本记录$|^Version record$')).click()
        expect(page.get_by_role('heading', name=re.compile(r'^Orders · v1\.0$'))).to_be_visible(timeout=10000)
        body = page.locator('body').inner_text()
        for expected in ['版本目标', '导出订单 CSV', '验收条件', '导出的 CSV 行数等于所选订单数且字段完整',
                         '流程进度', '变更与历史快照']:
            if expected not in body:
                raise AssertionError(f'version record missing text: {expected}')
        record = api.get('/version-record?projectId=' + project_id + '&versionId=' + version_id)
        req = [p for p in record['phases'] if p['phase'] == 'requirements'][0]
        if record.get('goal') != '导出订单 CSV' or record.get('acceptance') != '导出的 CSV 行数等于所选订单数且字段完整':
            raise AssertionError('version record goal/acceptance mismatch')
        if req['source'] != 'plan' or req['plan']['tasks'] != 1 or req['plan']['state'] != 'DRAFT':
            raise AssertionError(f'version record plan progress unexpected: {req}')
        if len(record['snapshots']['items']) < 2:
            raise AssertionError(f'expected immutable snapshots >=2, got {len(record["snapshots"]["items"])}')
        details = page.locator('.version-record details').count()
        if details < 2:
            raise AssertionError(f'UI snapshots details too few: {details}')
        with page.expect_download() as dl:
            page.get_by_role('button', name=re.compile(r'^导出 JSON$|^Export JSON$')).click()
        download = dl.value
        exported = json.loads(Path(download.path()).read_text(encoding='utf-8'))
        if exported.get('projectId') != project_id or exported.get('goal') != record.get('goal'):
            raise AssertionError('exported version record differs from API readback')
        return {'detail': 'version record shows goal, acceptance, plan progress, snapshots and JSON export',
                'snapshots': len(record['snapshots']['items']), 'download': download.suggested_filename}

    run_step('JX01.version_record', s_record)

    # Explicitly record the independent planner-review gate that the single-account test host cannot pass.
    substep('JX01.planner_independent_review', 'ENV_BLOCKED',
            'a fresh installed host exposes only the first-account owner; planner review/approve/freeze requires '
            'a different account (author !== reviewer) and there is no public account-provisioning API',
            {'requires': 'second authenticated account or trusted policy provider with independent principal'})


def send_round(page, api, thread_id, text):
    before = len(api.get('/threads/' + thread_id)['rounds'])
    box = page.get_by_label(re.compile(r'继续输入|Continue writing'))
    box.fill(text)
    click_button(page, r'^发送$|^Send$')
    expect(page.locator('ol.chat-messages li').filter(has_text=text).first).to_be_visible(timeout=10000)
    click_button(page, r'^完成$|^Finish$')
    deadline = time.time() + 12
    while time.time() < deadline:
        rounds = api.get('/threads/' + thread_id)['rounds']
        if len(rounds) == before + 1:
            expect(page.locator('details')).to_have_count(before + 1, timeout=10000)
            return rounds[-1]
        page.wait_for_timeout(120)
    raise AssertionError(f'round did not complete for thread {thread_id}')


def apply_stage_patch(page, before_responses):
    page.locator('details summary').filter(has_text=re.compile('查看差异|Compare')).click()
    click_button(page, r'^确认补丁$|^Confirm patch$')
    page.wait_for_timeout(250)
    new_posts = [r for r in responses[before_responses:] if r['method'] == 'POST' and '/patches' in r['url']]
    return new_posts[-1]['status'] if new_posts else None


# ---------------- JX02 ----------------
def jx02(page, api):
    setup_first_run(page, 'owner', PASSWORD)
    project_id = create_project(page, api, 'Atlas', 'team/atlas')
    version = 'v2.4.1'
    version_id = create_version(page, api, project_id, version, 'Atlas 订单导出修复', '测试与验收全部通过', select=False)
    evidence = [
        {'caseId': 'TS-04', 'task': 'D2', 'expected': '6', 'actual': '1', 'state': 'failed',
         'report': 'report-ts04-first', 'candidate': 'cand-v1', 'qa': 'pending'},
        {'caseId': 'TS-04', 'task': 'D2', 'expected': '6', 'actual': '6', 'state': 'passed',
         'report': 'report-ts04-rerun', 'candidate': 'cand-v2', 'qa': 'pending'},
        {'caseId': 'Q3', 'task': 'Q3', 'expected': '6', 'actual': '1', 'state': 'failed',
         'report': 'report-q3-first', 'candidate': 'cand-v1', 'qa': 'pending'},
        {'caseId': 'Q3', 'task': 'Q3', 'expected': '6', 'actual': '6', 'state': 'passed',
         'report': 'report-q3-rerun', 'candidate': 'cand-v2', 'qa': 'pending'},
    ]
    write_coord({project_id: {'name': 'Atlas', 'goal': 'Atlas 订单导出修复', 'modules': ['apps/atlas'],
                              'repo': 'team/atlas', 'repoId': 101, 'specScope': 'Atlas', 'evidence': evidence}})
    mapping_update(ATL=project_id, **{'ATL-101': version_id})
    substep('JX02.scope_and_fixture_evidence', 'PASS',
            'created Atlas v2.4.1 via UI; test evidence rows supplied by trusted evidence provider fixture',
            {'projectId': project_id, 'versionId': version_id, 'fixtureRows': len(evidence)})

    def s_plan():
        go_selected(page, 'Atlas', version, 'testing', project_id=project_id, version_id=version_id)
        generate_plan(page, 'testing')
        stage = api.get('/stage?projectId=' + project_id + '&versionId=' + version_id + '&phase=testing')
        nodes = {n['key']['taskId']: n for n in stage['graph']['nodes']}
        deps = {k: sorted(d['taskId'] for d in v['dependsOn']) for k, v in nodes.items()}
        if set(nodes) != {'Q1', 'Q2', 'Q3', 'QA'}:
            raise AssertionError(f'testing nodes unexpected: {sorted(nodes)}')
        if deps['Q2'] != ['Q1'] or deps['Q3'] != ['Q1'] or deps['QA'] != ['Q2', 'Q3']:
            raise AssertionError(f'testing dependencies unexpected: {deps}')
        return {'detail': 'testing plan generated with Q1,Q2,Q3,QA dependencies',
                'dependencies': deps, 'digest': stage['digest']}

    run_step('JX02.testing_plan_four_tasks', s_plan)

    def s_workbench():
        page.get_by_role('link', name=re.compile('^工作台$')).click()
        wait_heading(page, r'^工作台$')
        page.wait_for_timeout(400)
        ui_rows = page.locator('.task-grid tbody tr').count()
        rows = api.get('/tasks?projectId=' + project_id + '&versionId=' + version_id + '&phase=testing')['data']
        if len(rows) != 4 or ui_rows != 4:
            return {'status': 'FAIL',
                    'detail': f'workbench testing filter shows {len(rows)} API rows / {ui_rows} UI rows; '
                              'expected 4 planned tasks. Installed TASK chat completion is NOTES_ONLY so no '
                              'chat_outbox request or attempts row is created for the task index to project.',
                    'apiRows': len(rows), 'uiRows': ui_rows}
        return {'detail': 'workbench testing filter shows 4 rows', 'rows': len(rows)}

    run_step('JX02.workbench_testing_rows', s_workbench)

    def s_evidence():
        go_selected(page, 'Atlas', version, 'testing', project_id=project_id, version_id=version_id)
        click_button(page, r'^测试证据$|^Test evidence$')
        expect(page.locator('section.test-evidence')).to_be_visible(timeout=10000)
        expect(page.locator('details.evidence-row')).to_have_count(4, timeout=10000)
        rows = page.locator('details.evidence-row')
        rows.filter(has_text='TS-04').filter(has_text='failed').locator('summary').click()
        expect(rows.filter(has_text='TS-04').filter(has_text='failed').get_by_text('6 / 1')).to_be_visible()
        rows.filter(has_text='TS-04').filter(has_text='passed').locator('summary').click()
        expect(rows.filter(has_text='TS-04').filter(has_text='passed').get_by_text('6 / 6')).to_be_visible()
        rows.filter(has_text='Q3').filter(has_text='passed').locator('summary').click()
        expect(rows.filter(has_text='Q3').filter(has_text='passed').get_by_text('6 / 6')).to_be_visible()
        return {'status': 'PASS',
                'detail': 'evidence page renders first failure (6 / 1) and rerun pass (6 / 6) for TS-04/Q3; '
                          'these rows come from the trusted evidence provider fixture, not real CI service results'}

    run_step('JX02.evidence_first_failure_and_rerun', s_evidence)

    def s_q3_chat():
        go_selected(page, 'Atlas', version, 'testing', project_id=project_id, version_id=version_id)
        page.get_by_role('button', name=re.compile(r'^Q3 ·')).first.click()
        expect(page.locator('article h2')).to_contain_text('Q3 ·', timeout=10000)
        click_button(page, r'^任务会话$|^Task chat$')
        expect(page.locator('textarea')).to_be_visible(timeout=10000)
        threads = thread_for(api, project_id, version_id, 'testing', 'Q3')
        if len(threads) != 1:
            raise AssertionError('expected one Q3 task thread')
        tid = threads[0]['id']
        mapping_update(**{'Q3.thread': tid})
        first = send_round(page, api, tid, '补充独立验证 600 行')
        second = send_round(page, api, tid, '再次核查去重回执')
        view = api.get('/threads/' + tid)
        if len(view['rounds']) != 2 or len(view['messages']) != 2:
            raise AssertionError('Q3 incremental rounds wrong')
        if '补充独立验证 600 行' in view['rounds'][1]['text'] or '再次核查' not in view['rounds'][1]['text']:
            raise AssertionError('second summary includes prior round content')
        if view['rounds'][0]['reason'] != 'NOTES_ONLY' or view['rounds'][1]['reason'] != 'NOTES_ONLY':
            raise AssertionError(f'expected NOTES_ONLY rounds, got {[r["reason"] for r in view["rounds"]]}')
        return {'detail': 'two incremental Q3 rounds reuse one session id; second summary excludes first round; '
                          'installed mode records NOTES_ONLY (no execution)',
                'threadId': tid, 'rounds': 2, 'summaries': [r['text'] for r in view['rounds']]}

    run_step('JX02.q3_two_incremental_rounds', s_q3_chat)

    substep('JX02.target_execution_and_qa_gate', 'ENV_BLOCKED',
            'installed TASK completion is NOTES_ONLY (verified in rounds above); no public dispatch/executor provider '
            'is exposed to create an approved single-target execution, so the positive execution/QA gate cannot run')
    substep('JX02.attempt_logs_artifacts_commits', 'NOT_RUN',
            'TS-04 log, JSON artifact and D2 multiple commits require attempts/attempt_resources records; the '
            'installed host exposes no public POST API for attempts or resources, and direct SQLite writes are forbidden')


# ---------------- JX03 ----------------
def jx03(page, api):
    setup_first_run(page, 'owner', PASSWORD)
    project_id = create_project(page, api, 'Atlas', 'team/atlas')
    version = 'v2.4.2'
    version_id = create_version(page, api, project_id, version, 'Atlas 并行实现修复', '实现图调整与复核通过', select=False)
    modules = [f'apps/atlas/m{i}' for i in range(1, 6)]
    write_coord({project_id: {'name': 'Atlas', 'goal': 'Atlas 并行实现修复', 'modules': modules,
                              'repo': 'team/atlas', 'repoId': 101, 'specScope': 'Atlas'}})
    mapping_update(ATL=project_id, **{'ATL-102': version_id, 'taskIds': 'D1..D5,IT'})
    substep('JX03.scope_and_plan', 'PASS', 'created Atlas v2.4.2 with implementation module targets via UI',
            {'projectId': project_id, 'versionId': version_id, 'modules': len(modules)})
    stage0 = {}

    def s_plan():
        nonlocal stage0
        go_selected(page, 'Atlas', version, 'implementation', project_id=project_id, version_id=version_id)
        generate_plan(page, 'implementation')
        stage0 = api.get('/stage?projectId=' + project_id + '&versionId=' + version_id + '&phase=implementation')
        nodes = {n['key']['taskId'] for n in stage0['graph']['nodes']}
        if not {'D1', 'D2', 'D3', 'D4', 'D5', 'IT'} <= nodes:
            raise AssertionError(f'implementation nodes unexpected: {sorted(nodes)}')
        return {'detail': 'implementation plan generated with D1..D5 and IT',
                'nodes': sorted(nodes), 'digest': stage0['digest']}

    run_step('JX03.implementation_plan', s_plan)

    def chat_adjust(text):
        click_button(page, r'^调整$|^Adjust$')
        expect(page.locator('textarea')).to_be_visible(timeout=10000)
        threads = thread_for(api, project_id, version_id, 'implementation', '')
        if len(threads) != 1:
            raise AssertionError('expected one DAG thread')
        tid = threads[0]['id']
        mapping_update(implementationThread=tid)
        round_info = send_round(page, api, tid, text)
        leave_chat(page, r'^实现$')
        return tid, round_info

    def s_cycle():
        tid, _ = chat_adjust('deps:D1=IT')
        seen = len(responses)
        status = apply_stage_patch(page, seen)
        stage = api.get('/stage?projectId=' + project_id + '&versionId=' + version_id + '&phase=implementation')
        if status is None or status < 400:
            return {'status': 'FAIL', 'detail': f'cycle patch was not refused (HTTP {status})',
                    'httpStatus': status, 'threadId': tid}
        if stage['digest'] != stage0['digest'] or stage['graph']['revision'] != 1:
            return {'status': 'FAIL', 'detail': 'cycle refusal mutated the graph or plan digest',
                    'httpStatus': status}
        return {'detail': f'cycle D1->IT refused with HTTP {status}; graph revision and digest unchanged',
                'httpStatus': status, 'threadId': tid}

    run_step('JX03.cycle_rejection_graph_unchanged', s_cycle)

    split_ok = False

    def s_split():
        nonlocal split_ok
        tid, _ = chat_adjust('split:D3:N1:补充并发复现')
        seen = len(responses)
        status = apply_stage_patch(page, seen)
        stage = api.get('/stage?projectId=' + project_id + '&versionId=' + version_id + '&phase=implementation')
        nodes = {n['key']['taskId'] for n in stage['graph']['nodes']}
        if status == 200 and 'N1' in nodes:
            split_ok = True
            return {'detail': 'splitTask applied; child N1 added to graph', 'httpStatus': status,
                    'revision': stage['graph']['revision']}
        return {'status': 'FAIL',
                'detail': f'splitTask could not be applied via public patches API (HTTP {status}); '
                          f'graph unchanged={stage["digest"] == stage0["digest"]}; public HTTP patch route does '
                          'not supply the child NodeSpec required by applyPatch guard.specs',
                'httpStatus': status, 'graphUnchanged': stage['digest'] == stage0['digest']}

    run_step('JX03.split_task', s_split)

    def s_delete_child():
        if not split_ok:
            return {'status': 'NOT_RUN', 'detail': 'splitTask failed, so child deletion has no child to remove'}
        chat_adjust('remove:N1')
        stage = api.get('/stage?projectId=' + project_id + '&versionId=' + version_id + '&phase=implementation')
        if not stage.get('diff'):
            return {'status': 'FAIL',
                    'detail': f'remove N1 proposal was not surfaced after split: plan graph is at r'
                              f'{stage["graph"]["revision"]} but the new applyPatch proposal has no diff; '
                              'the chat request targetRevision stays on the version record revision '
                              '(1) while patch() requires cp.targetRevision === plan.graph.revision',
                    'revision': stage['graph']['revision']}
        seen = len(responses)
        status = apply_stage_patch(page, seen)
        applied = api.get('/stage?projectId=' + project_id + '&versionId=' + version_id + '&phase=implementation')
        nodes = {n['key']['taskId'] for n in applied['graph']['nodes']}
        if status == 200 and 'N1' not in nodes:
            return {'detail': 'child N1 removed', 'httpStatus': status}
        return {'status': 'FAIL', 'detail': f'child removal failed (HTTP {status})', 'httpStatus': status}

    run_step('JX03.delete_child', s_delete_child)

    def s_proposals():
        tid = thread_for(api, project_id, version_id, 'implementation', '')[0]['id']
        click_button(page, r'^调整$|^Adjust$')
        expect(page.locator('textarea')).to_be_visible(timeout=10000)
        r1 = send_round(page, api, tid, 'revise:D2:目标一')
        r2 = send_round(page, api, tid, 'revise:D2:目标二')
        r3 = send_round(page, api, tid, 'revise:D2:目标三')
        leave_chat(page, r'^实现$')
        stage = api.get('/stage?projectId=' + project_id + '&versionId=' + version_id + '&phase=implementation')
        if not stage.get('diff'):
            return {'status': 'FAIL',
                    'detail': f'three proposals produced no stage diff: plan graph is at r'
                              f'{stage["graph"]["revision"]} while chat targetRevision stayed at the version '
                              'record revision; prior rounds were recorded but cannot be surfaced/applied',
                    'revision': stage['graph']['revision'],
                    'requestIds': [r1['requestId'], r2['requestId'], r3['requestId']]}
        changes = stage['diff'].get('changes', [])
        superseded = [c for c in changes if c.startswith('SUPERSEDED ')]
        if len(superseded) < 2:
            raise AssertionError(f'expected at least 2 superseded proposals, got {changes}')
        if not all(any(rid in c for c in superseded) for rid in [r1['requestId'], r2['requestId']]):
            raise AssertionError('superseded ids do not match the earlier two rounds')
        old_rev, old_pin = stage['graph']['revision'], stage['diff']['digest']
        seen = len(responses)
        status = apply_stage_patch(page, seen)
        if status != 200:
            raise AssertionError(f'latest proposal apply failed HTTP {status}')
        expect(page.get_by_role('heading', name=re.compile(r'^implementation · r' + str(old_rev + 1) + r'$'))).to_be_visible(timeout=12000)
        applied = api.get('/stage?projectId=' + project_id + '&versionId=' + version_id + '&phase=implementation')
        d2 = [n for n in applied['graph']['nodes'] if n['key']['taskId'] == 'D2'][0]
        if d2['goal'] != '目标三':
            raise AssertionError(f'latest proposal not applied; D2 goal={d2["goal"]}')
        if applied['reviewed'] is not False:
            raise AssertionError('approval/review was not reset after graph patch')
        replay = api.call('POST', '/patches', {'projectId': project_id, 'versionId': version_id,
                                               'phase': 'implementation', 'action': 'patch',
                                               'revision': old_rev, 'pin': old_pin})
        if replay['status'] not in (409, 422):
            raise AssertionError(f'old pin replay not refused: {replay["status"]}')
        return {'detail': 'three proposals: only the last applied; earlier two marked SUPERSEDED; '
                          'D2 goal=目标三; review reset; old pin replay refused',
                'requestIds': [r1['requestId'], r2['requestId'], r3['requestId']],
                'superseded': superseded, 'replayStatus': replay['status'],
                'revision': applied['graph']['revision'], 'd2Goal': d2['goal']}

    run_step('JX03.three_proposals_last_only', s_proposals)

    substep('JX03.manual_editor_and_chat_same_session', 'NOT_RUN',
            'workspace editor provider and manual code edit round-trip are not scripted in this initial runner')
    substep('JX03.parallel_execution_auto_integration', 'NOT_RUN',
            'execution scheduling, auto dispatch and integration require dispatch/executor providers not exposed '
            'by the installed public API')


# ---------------- JX04 ----------------
def jx04(page, api):
    setup_first_run(page, 'owner', PASSWORD)
    project_id = create_project(page, api, 'Atlas', 'team/atlas')
    version = 'v2.4.3'
    version_id = create_version(page, api, project_id, version, 'Atlas 安全修复', '安全用例与回归通过', select=False)
    rows = [{'caseId': 'SEC-204', 'task': 'D2', 'expected': '6', 'actual': '4', 'state': 'failed',
             'report': 'report-sec204', 'candidate': 'cand-sec204', 'qa': 'pending'}]
    write_coord({project_id: {'name': 'Atlas', 'goal': 'Atlas 安全修复', 'modules': ['apps/atlas'],
                              'repo': 'team/atlas', 'repoId': 101, 'specScope': 'Atlas', 'evidence': rows}})
    mapping_update(ATL=project_id, **{'ATL-103': version_id, 'SEC-204.case': 'SEC-204'})
    substep('JX04.scope_and_fixture', 'PASS', 'created Atlas v2.4.3 with SEC-204 evidence fixture',
            {'projectId': project_id, 'versionId': version_id})
    stage_digest = None
    thread_id = None

    def s_prepare():
        nonlocal stage_digest, thread_id
        go_selected(page, 'Atlas', version, 'testing', project_id=project_id, version_id=version_id)
        generate_plan(page, 'testing')
        stage = api.get('/stage?projectId=' + project_id + '&versionId=' + version_id + '&phase=testing')
        stage_digest = stage['digest']
        open_chat(page)
        threads = thread_for(api, project_id, version_id, 'testing', '')
        thread_id = threads[0]['id']
        mapping_update(testingThread=thread_id)
        send_round(page, api, thread_id, '保留测试会话与图')
        leave_chat(page, r'^测试$')
        return {'detail': 'testing plan and DAG thread created before evidence return',
                'digest': stage_digest, 'threadId': thread_id}

    run_step('JX04.prepare_plan_and_thread', s_prepare)

    def s_return():
        go_selected(page, 'Atlas', version, 'testing', project_id=project_id, version_id=version_id)
        click_button(page, r'^测试证据$|^Test evidence$')
        expect(page.locator('section.test-evidence')).to_be_visible(timeout=10000)
        row = page.locator('details.evidence-row').filter(has_text='SEC-204').first
        row.locator('summary').click()
        row.get_by_role('button', name=re.compile(r'^退回缺陷$|^Return defect$')).click()
        reason = row.get_by_label(re.compile(r'退回缺陷.*原因及证据|Return defect.*Reason'))
        reason.fill('SEC-204 越权证据需退回 D2 修复并重新集成')
        seen = len(responses)
        row.get_by_role('button', name=re.compile(r'^确认退回$|^Confirm return$')).click()
        deadline = time.time() + 10
        returned = []
        while time.time() < deadline:
            posts = [r for r in responses[seen:] if r['method'] == 'POST' and '/qa-action' in r['url']]
            evidence = api.get('/evidence?projectId=' + project_id + '&versionId=' + version_id + '&phase=testing')['items']
            returned = [x for x in evidence if x['caseId'] == 'SEC-204']
            if posts and returned and returned[0]['qa'] == 'returned':
                break
            page.wait_for_timeout(120)
        posts = [r for r in responses[seen:] if r['method'] == 'POST' and '/qa-action' in r['url']]
        if not posts or posts[-1]['status'] != 200:
            raise AssertionError(f'qa-action return not accepted: {posts}')
        if len(returned) != 1 or returned[0]['qa'] != 'returned':
            raise AssertionError(f'evidence readback after return unexpected: {returned}')
        stage = api.get('/stage?projectId=' + project_id + '&versionId=' + version_id + '&phase=testing')
        thread = api.get('/threads/' + thread_id)
        if stage['digest'] != stage_digest or len(thread['rounds']) != 1:
            raise AssertionError('plan or thread not preserved after evidence return')
        return {'detail': 'SEC-204 return recorded with reason; evidence readback qa=returned; '
                          'testing plan digest and thread preserved',
                'threadId': thread_id, 'planDigest': stage['digest'], 'evidence': returned[0]}

    run_step('JX04.sec204_return_and_preserve', s_return)
    substep('JX04.recheck_reintegrate_retest_new_qa', 'NOT_RUN',
            'repair, recheck, reintegration, retest and new QA gate require execution/attempts not writable through '
            'the installed public API')


# ---------------- JX05 ----------------
def jx05(page, api):
    setup_first_run(page, 'owner', PASSWORD)
    project_id = create_project(page, api, 'Atlas', 'team/atlas')
    version = 'v2.4.4'
    version_id = create_version(page, api, project_id, version, 'Atlas 发布治理', '质量与发布门禁通过', select=False)
    rows = [{'caseId': 'QA-1', 'task': 'QA', 'expected': '6', 'actual': '5', 'state': 'failed',
             'report': 'report-qa-1', 'candidate': 'cand-v244', 'qa': 'pending'}]
    write_coord({project_id: {
        'name': 'Atlas', 'goal': 'Atlas 发布治理', 'modules': ['apps/atlas'], 'repo': 'team/atlas', 'repoId': 101,
        'specScope': 'Atlas', 'evidence': rows,
        'checks': [{'id': 'api', 'healthy': False}],
        'live': 'v2.4.3',
        'history': [{'source': 'release-1', 'decision': 'switch', 'actor': 'fixture-ops', 'time': '2026-12-22T00:00:00.000Z'}],
        'release': {'candidate': 'cand-v244', 'tree': 'a' * 40, 'artifact': 'b' * 64, 'report': 'c' * 64,
                    'target': 'staging', 'baseline': 'v2.4.3', 'eligible': False, 'independent': False,
                    'staged': False, 'conflict': False, 'unknown': False, 'permit': None, 'effects': []},
    }})
    mapping_update(ATL=project_id, **{'ATL-104': version_id, 'QA-1.case': 'QA-1', 'release.candidate': 'cand-v244'})
    substep('JX05.scope_and_fixtures', 'PASS', 'created Atlas v2.4.4 with trusted runtime/evidence fixtures',
            {'projectId': project_id, 'versionId': version_id})

    def s_acceptance_request():
        go_selected(page, 'Atlas', version, 'testing', project_id=project_id, version_id=version_id)
        generate_plan(page, 'testing')
        click_button(page, r'^测试证据$|^Test evidence$')
        expect(page.locator('section.test-evidence')).to_be_visible(timeout=10000)
        row = page.locator('details.evidence-row').filter(has_text='QA-1').first
        row.locator('summary').click()
        row.get_by_role('button', name=re.compile(r'^申请验收$|^Request acceptance$')).click()
        reason = row.get_by_label(re.compile(r'申请验收.*原因及证据|Request acceptance.*Reason'))
        reason.fill('请人工验收当前候选并核对测试报告')
        seen = len(responses)
        row.get_by_role('button', name=re.compile(r'^确认申请验收$|^Confirm acceptance request$')).click()
        deadline = time.time() + 10
        evidence = []
        while time.time() < deadline:
            posts = [r for r in responses[seen:] if r['method'] == 'POST' and '/qa-action' in r['url']]
            evidence = api.get('/evidence?projectId=' + project_id + '&versionId=' + version_id + '&phase=testing')['items']
            if posts and evidence and evidence[0]['qa'] == 'acceptance-requested':
                break
            page.wait_for_timeout(120)
        posts = [r for r in responses[seen:] if r['method'] == 'POST' and '/qa-action' in r['url']]
        if not posts or posts[-1]['status'] != 200:
            raise AssertionError(f'qa-action requestAcceptance not accepted: {posts}')
        if not evidence or evidence[0]['qa'] != 'acceptance-requested':
            raise AssertionError(f'evidence readback unexpected: {evidence}')
        return {'detail': 'QA acceptance request recorded (trusted evidence provider)', 'evidence': evidence[0]}

    run_step('JX05.qa_request_acceptance', s_acceptance_request)

    def s_delivery():
        go_selected(page, 'Atlas', version, 'operations', project_id=project_id, version_id=version_id)
        click_button(page, r'^交付与运行$|^Release and runtime$')
        expect(page.get_by_role('heading', name=re.compile(r'实际运行版本|Live version'))).to_be_visible(timeout=10000)
        body = page.locator('body').inner_text()
        if 'api ×' not in body and 'api' not in body:
            raise AssertionError('runtime unhealthy check not rendered')
        if 'cand-v244' not in body:
            raise AssertionError('release candidate not rendered')
        switch = page.get_by_role('button', name=re.compile(r'^申请切换$|^Request switch$'))
        if not switch.first.is_disabled():
            raise AssertionError('request switch must be disabled for incomplete evidence gate')
        click_button(page, r'^回退$|^Rollback$')
        expect(page.get_by_text(re.compile(r'只读预览|Read-only preview'))).to_be_visible(timeout=10000)
        body2 = page.locator('body').inner_text()
        if 'preview-rollback' not in body2:
            raise AssertionError('inspect preview effects not rendered')
        return {'detail': 'delivery gate blocks switch (evidence incomplete); unhealthy runtime exposes rollback '
                          'preview as read-only (no deployment binding)',
                'switchDisabled': True, 'preview': 'preview-rollback'}

    run_step('JX05.delivery_gate_and_readonly_preview', s_delivery)

    def s_followup():
        go_selected(page, 'Atlas', version, 'operations', project_id=project_id, version_id=version_id)
        click_button(page, r'^交付与运行$|^Release and runtime$')
        expect(page.get_by_role('heading', name=re.compile(r'治理记录|Governance history'))).to_be_visible(timeout=10000)
        create = page.get_by_role('button', name=re.compile(r'从运行记录创建跟进需求|Create follow-up'))
        if not create.count():
            return {'status': 'NOT_RUN',
                    'detail': 'runtime-record follow-up creation control is absent from this staged OUT'}
        create.first.click()
        form = page.locator('form.runtime-followup')
        expect(form).to_be_visible(timeout=10000)
        form.locator('input[name=canonicalVersion]').fill('v2.4.5')
        form.locator('textarea[name=goal]').fill('修复运行记录暴露的问题')
        form.locator('textarea[name=acceptance]').fill('跟进版本验收通过')
        form.get_by_role('button', name=re.compile(r'^创建跟进版本$|^Create follow-up version$')).click()
        expect(page.get_by_role('heading', name=re.compile(r'^Atlas · v2\.4\.5$'))).to_be_visible(timeout=10000)
        versions = api.get('/projects/' + project_id + '/versions')['data']
        created = [v for v in versions if v['canonicalVersion'] == 'v2.4.5']
        if len(created) != 1:
            raise AssertionError('follow-up version not persisted')
        record = api.get('/version-record?projectId=' + project_id + '&versionId=' + created[0]['versionId'])
        if 'source=release-1' not in (record.get('goal') or '') or record.get('acceptance') != '跟进版本验收通过':
            raise AssertionError(f'follow-up version record mismatch: {record.get("goal")} / {record.get("acceptance")}')
        mapping_update(**{'ATL-105': created[0]['versionId'], 'followup.version': 'v2.4.5'})
        return {'detail': 'follow-up version v2.4.5 created from runtime history record; goal carries source=release-1',
                'versionId': created[0]['versionId'], 'goal': record.get('goal'),
                'acceptance': record.get('acceptance')}

    run_step('JX05.followup_requirement', s_followup)

    substep('JX05.real_operations_effects', 'NOT_RUN',
            'O3/OP/O5/health failure/diagnose/recover/rollback effects require an isolated deployment target and '
            'deployment provider; only provider-backed read-only preview is exercised')
    substep('JX05.qa_reject_retest_manual_unlock', 'NOT_RUN',
            'QA rejection, supplement, manual retest and operations unlock require execution attempts and dispatch')


# ---------------- JX06 ----------------
def jx06(page, api):
    setup_first_run(page, 'owner', PASSWORD)
    project_id = create_project(page, api, 'Atlas', 'team/atlas')
    version = 'v2.4.1'
    version_id = create_version(page, api, project_id, version, 'Atlas 发布后历史', '发布后旧修订可复核', select=False)
    release = {'candidate': 'cand-released', 'tree': 'a' * 40, 'artifact': 'b' * 64, 'report': 'c' * 64,
               'target': 'prod', 'baseline': 'v2.4.0', 'eligible': True, 'independent': True, 'staged': True,
               'conflict': False, 'unknown': False, 'permit': None, 'effects': ['switch', 'health']}
    history = [{'source': 'release-record-1', 'decision': 'switch', 'actor': 'fixture-ops',
                'time': '2026-12-22T00:00:00.000Z'}]
    write_coord({project_id: {'name': 'Atlas', 'goal': 'Atlas 发布后历史', 'modules': ['apps/atlas'],
                              'repo': 'team/atlas', 'repoId': 101, 'specScope': 'Atlas',
                              'release': release, 'history': history}})
    mapping_update(ATL=project_id, **{'ATL-101': version_id, 'release.candidate': 'cand-released'})
    substep('JX06.scope_and_release_fixture', 'PASS', 'created Atlas v2.4.1 with immutable release fixture',
            {'projectId': project_id, 'versionId': version_id})
    thread_id = None

    def s_q3():
        nonlocal thread_id
        go_selected(page, 'Atlas', version, 'testing', project_id=project_id, version_id=version_id)
        generate_plan(page, 'testing')
        page.get_by_role('button', name=re.compile(r'^Q3 ·')).first.click()
        expect(page.locator('article h2')).to_contain_text('Q3 ·', timeout=10000)
        click_button(page, r'^任务会话$|^Task chat$')
        expect(page.locator('textarea')).to_be_visible(timeout=10000)
        threads = thread_for(api, project_id, version_id, 'testing', 'Q3')
        thread_id = threads[0]['id']
        mapping_update(**{'Q3.thread': thread_id})
        send_round(page, api, thread_id, '发布后打开旧 Q3 修订')
        before = api.get('/version-record?projectId=' + project_id + '&versionId=' + version_id)
        send_round(page, api, thread_id, '再次补充旧修订摘要')
        after = api.get('/version-record?projectId=' + project_id + '&versionId=' + version_id)
        if before['runtime']['release'] != after['runtime']['release']:
            raise AssertionError('release snapshot changed after old Q3 revision activity')
        if before['runtime']['release']['candidate'] != 'cand-released':
            raise AssertionError('release snapshot readback mismatch')
        view = api.get('/threads/' + thread_id)
        if len(view['rounds']) != 2 or view['projectId'] != project_id:
            raise AssertionError('old Q3 session not preserved')
        return {'detail': 'old Q3 session accepts further summary rounds; release snapshot and active candidate '
                          'remain immutable in version record readback',
                'threadId': thread_id, 'releaseCandidate': before['runtime']['release']['candidate'],
                'rounds': len(view['rounds'])}

    run_step('JX06.old_q3_revision_and_release_snapshot', s_q3)

    def s_sessions_ui():
        go_selected(page, 'Atlas', version, 'testing', project_id=project_id, version_id=version_id)
        page.get_by_role('link', name=re.compile(r'^会话$|^Sessions$')).click()
        wait_heading(page, r'^会话$')
        expect(page.locator('section.session-search')).to_be_visible(timeout=10000)
        title = page.get_by_role('button', name=re.compile(r'Q3')).first
        expect(title).to_be_visible(timeout=10000)
        title.click()
        expect(page.locator('ol.chat-messages li').filter(has_text='发布后打开旧 Q3 修订').first).to_be_visible(timeout=10000)
        return {'detail': 'global sessions opens the old Q3 revision conversation', 'threadId': thread_id}

    run_step('JX06.sessions_open_old_q3', s_sessions_ui)
    substep('JX06.new_task_execution_downstream_recheck', 'NOT_RUN',
            'new execution and downstream recheck require dispatch/executor attempts unavailable through public API')
    substep('JX06.deleted_task_history_summary_only', 'NOT_RUN',
            'deleted-task history summary semantics are not scripted in this initial runner')


# ---------------- JX07 ----------------
def jx07(page, api):
    def s_setup():
        setup_first_run(page, 'owner', PASSWORD)
        return {'detail': 'fresh owner established'}

    if not run_step('JX07.first_run_setup', s_setup):
        return

    created = {}

    def s_projects():
        relay = create_project_version(page, api, 'Relay', 'team/relay', 'v1', '串行中继交付', '串行任务列表完整')
        proc = create_project_version(page, api, 'Procurement Collaboration', 'team/procurement', 'v1',
                                      '采购协同 19 节点并行交付', '18 模块与集成任务全部可读')
        sdk = create_project_version(page, api, 'SDK Independent', 'team/sdk', 'v1', '独立 SDK 交付',
                                     '同名版本同号任务隔离')
        created.update({'RLY': relay[0], 'RLY-101': relay[1], 'PO': proc[0], 'PO-101': proc[1],
                        'SDK': sdk[0], 'SDK-101': sdk[1]})
        mapping_update(**created)
        modules = [f'apps/procurement/m{i:02d}' for i in range(1, 19)]
        write_coord({
            relay[0]: {'name': 'Relay', 'goal': '串行中继交付', 'modules': ['apps/relay'],
                       'repo': 'team/relay', 'repoId': 201, 'specScope': 'Relay'},
            proc[0]: {'name': 'Procurement Collaboration', 'goal': '采购协同 19 节点并行交付', 'modules': modules,
                      'repo': 'team/procurement', 'repoId': 202, 'specScope': 'Procurement Collaboration'},
            sdk[0]: {'name': 'SDK Independent', 'goal': '独立 SDK 交付', 'modules': ['apps/sdk'],
                     'repo': 'team/sdk', 'repoId': 203, 'specScope': 'SDK Independent'},
        })
        versions = {pid: api.get('/projects/' + pid + '/versions')['data'] for pid in [relay[0], proc[0], sdk[0]]}
        if any(len(v) != 1 or v[0]['canonicalVersion'] != 'v1' for v in versions.values()):
            raise AssertionError('same-named version readback failed')
        return {'detail': 'three projects and same-named version v1 created through UI',
                'map': {'RLY': relay[0], 'RLY-101': relay[1], 'PO': proc[0], 'PO-101': proc[1],
                        'SDK': sdk[0], 'SDK-101': sdk[1]}}

    if not run_step('JX07.projects_and_versions', s_projects):
        return

    relay_id, relay_v = created['RLY'], created['RLY-101']
    proc_id, proc_v = created['PO'], created['PO-101']
    sdk_id, sdk_v = created['SDK'], created['SDK-101']

    relay_stage0 = {}
    proc_stage0 = {}
    sdk_stage0 = {}

    def s_relay():
        nonlocal relay_stage0
        go_selected(page, 'Relay', 'v1', 'implementation', project_id=relay_id, version_id=relay_v)
        generate_plan(page, 'implementation')
        expect(page.locator('section ol > li')).to_have_count(2, timeout=10000)
        if page.locator('article').count() != 0:
            raise AssertionError('serial Relay rendered article DAG cards')
        if page.locator('svg').count() != 0:
            raise AssertionError('serial Relay rendered SVG graph')
        body = page.locator('body').inner_text()
        if 'D1' not in body or 'IT' not in body:
            raise AssertionError('serial list missing D1/IT')
        relay_stage0 = api.get('/stage?projectId=' + relay_id + '&versionId=' + relay_v + '&phase=implementation')
        nodes = {n['key']['taskId']: n for n in relay_stage0['graph']['nodes']}
        if set(nodes) != {'D1', 'IT'} or [d['taskId'] for d in nodes['IT']['dependsOn']] != ['D1']:
            raise AssertionError('Relay graph not serial D1 -> IT')
        link = page.get_by_role('button', name=re.compile(r'^D1 ·')).first
        link.press('Enter')
        expect(page.locator('article h2')).to_contain_text('D1 ·', timeout=10000)
        expect(page.get_by_text(re.compile('暂无执行记录|No runs yet'))).to_be_visible()
        return {'detail': 'Relay renders serial list only (ol/li, no SVG/cards); D1 detail reachable by keyboard',
                'nodes': list(nodes), 'digest': relay_stage0['digest']}

    run_step('JX07.relay_serial_list', s_relay)

    def s_proc():
        nonlocal proc_stage0
        go_selected(page, 'Procurement Collaboration', 'v1', 'implementation', project_id=proc_id, version_id=proc_v)
        generate_plan(page, 'implementation')
        expect(page.locator('article')).to_have_count(19, timeout=12000)
        paths = page.locator('svg path').count()
        if paths != 18:
            raise AssertionError(f'expected 18 dependency paths, got {paths}')
        if page.locator('section ol > li').count() != 0:
            raise AssertionError('parallel Procurement rendered a serial list')
        proc_stage0 = api.get('/stage?projectId=' + proc_id + '&versionId=' + proc_v + '&phase=implementation')
        nodes = {n['key']['taskId']: n for n in proc_stage0['graph']['nodes']}
        if len(nodes) != 19 or set(nodes) != ({f'D{i}' for i in range(1, 19)} | {'IT'}):
            raise AssertionError(f'Procurement graph node set unexpected: {sorted(nodes)}')
        if [d['taskId'] for d in nodes['IT']['dependsOn']] != [f'D{i}' for i in range(1, 19)]:
            raise AssertionError('IT dependencies are not the 18 module tasks')
        for i in range(1, 19):
            if nodes[f'D{i}']['dependsOn']:
                raise AssertionError(f'D{i} unexpectedly has dependencies')
        # All 19 task details are reachable under the correct scope, IT carries 18 prerequisites.
        for tid in nodes:
            detail = api.get('/tasks/' + tid + '?projectId=' + proc_id + '&versionId=' + proc_v + '&phase=implementation')
            if detail.get('key', {}).get('taskId') != tid or detail.get('key', {}).get('projectId') != proc_id:
                raise AssertionError(f'task detail scope mismatch for {tid}')
        it_detail = api.get('/tasks/IT?projectId=' + proc_id + '&versionId=' + proc_v + '&phase=implementation')
        if len(it_detail.get('planning', {}).get('dependsOn', [])) != 18:
            raise AssertionError('IT task detail does not show 18 dependencies')
        page.get_by_role('button', name=re.compile(r'^IT ·')).first.click()
        expect(page.locator('article h2')).to_contain_text('IT ·', timeout=10000)
        expect(page.get_by_text(re.compile('暂无执行记录|No runs yet'))).to_be_visible()
        dep_buttons = page.get_by_role('button', name=re.compile(r'^前置任务 '))
        expect(dep_buttons).to_have_count(18, timeout=10000)
        return {'detail': 'Procurement renders 19-node parallel DAG with 18 edges; all task details reachable',
                'nodes': 19, 'edges': 18, 'digest': proc_stage0['digest'],
                'itDependencies': [d['taskId'] for d in nodes['IT']['dependsOn']]}

    run_step('JX07.procurement_19_node_dag', s_proc)

    def s_sdk():
        nonlocal sdk_stage0
        go_selected(page, 'SDK Independent', 'v1', 'implementation', project_id=sdk_id, version_id=sdk_v)
        generate_plan(page, 'implementation')
        expect(page.locator('section ol > li')).to_have_count(2, timeout=10000)
        sdk_stage0 = api.get('/stage?projectId=' + sdk_id + '&versionId=' + sdk_v + '&phase=implementation')
        if sdk_stage0['graph']['projectId'] != sdk_id or sdk_stage0['graph']['versionId'] != sdk_v:
            raise AssertionError('SDK stage scope mismatch')
        return {'detail': 'SDK plan generated with same version name v1 and same task IDs D1/IT',
                'digest': sdk_stage0['digest']}

    run_step('JX07.sdk_same_named_version_plan', s_sdk)

    def s_task_threads():
        results = {}
        for label, pname, pid, vid, text in [('RLY', 'Relay', relay_id, relay_v, 'Relay D1 私有记录'),
                                             ('SDK', 'SDK Independent', sdk_id, sdk_v, 'SDK D1 私有记录')]:
            open_task_chat(page, pname, 'v1', 'implementation', 'D1', pid, vid)
            threads = thread_for(api, pid, vid, 'implementation', 'D1')
            if len(threads) != 1:
                raise AssertionError(f'{label}: expected one task thread, got {len(threads)}')
            tid = threads[0]['id']
            send_and_finish(page, text, rounds_after=1)
            results[label] = {'threadId': tid, 'projectId': pid, 'versionId': vid}
        if results['RLY']['threadId'] == results['SDK']['threadId']:
            raise AssertionError('same-number tasks share a thread across projects')
        relay_view = api.get('/threads/' + results['RLY']['threadId'])
        sdk_view = api.get('/threads/' + results['SDK']['threadId'])
        if len(relay_view['messages']) != 1 or relay_view['messages'][0]['text'] != 'Relay D1 私有记录':
            raise AssertionError('Relay thread readback wrong')
        if len(sdk_view['messages']) != 1 or sdk_view['messages'][0]['text'] != 'SDK D1 私有记录':
            raise AssertionError('SDK thread readback wrong or cross-read')
        if sdk_view['projectId'] != sdk_id or relay_view['projectId'] != relay_id:
            raise AssertionError('thread subject/scope mismatch')
        all_threads = api.get('/threads')['items']
        d1_threads = [t for t in all_threads if t.get('taskId') == 'D1']
        scopes = {(t['projectId'], t['versionId']) for t in d1_threads}
        if len(scopes) != 2:
            raise AssertionError(f'D1 threads share scope: {scopes}')
        return {'detail': 'D1 task threads are distinct per project; readback isolated',
                'threads': results, 'threadCount': len(all_threads)}

    run_step('JX07.same_task_thread_isolation', s_task_threads)

    def s_drafts():
        # Stay inside the SPA; reloading the page would lose the in-memory draft cache by design.
        open_task_chat(page, 'Relay', 'v1', 'implementation', 'D1', relay_id, relay_v, reload=True)
        box = page.get_by_label(re.compile(r'继续输入|Continue writing'))
        expect(box).to_be_visible()
        box.fill('Relay 未发送草稿')
        click_button(page, r'^返回$|^Back$')
        expect(page.locator('textarea')).to_have_count(0, timeout=10000)
        open_task_chat(page, 'SDK Independent', 'v1', 'implementation', 'D1', sdk_id, sdk_v, reload=False)
        box = page.get_by_label(re.compile(r'继续输入|Continue writing'))
        expect(box).to_be_visible()
        sdk_val = box.input_value()
        if sdk_val != '':
            raise AssertionError(f'SDK task chat leaked Relay draft: {sdk_val!r}')
        box.fill('SDK 未发送草稿')
        click_button(page, r'^返回$|^Back$')
        expect(page.locator('textarea')).to_have_count(0, timeout=10000)
        open_task_chat(page, 'Relay', 'v1', 'implementation', 'D1', relay_id, relay_v, reload=False)
        box = page.get_by_label(re.compile(r'继续输入|Continue writing'))
        expect(box).to_be_visible()
        relay_val = box.input_value()
        if relay_val != 'Relay 未发送草稿':
            raise AssertionError(f'Relay draft not retained: {relay_val!r}')
        click_button(page, r'^返回$|^Back$')
        expect(page.locator('textarea')).to_have_count(0, timeout=10000)
        open_task_chat(page, 'SDK Independent', 'v1', 'implementation', 'D1', sdk_id, sdk_v, reload=False)
        box = page.get_by_label(re.compile(r'继续输入|Continue writing'))
        sdk_val2 = box.input_value()
        if sdk_val2 != 'SDK 未发送草稿':
            raise AssertionError(f'SDK draft not retained: {sdk_val2!r}')
        return {'detail': 'unsent drafts stay with each task session and do not leak across projects',
                'relayDraft': relay_val, 'sdkDraft': sdk_val2}

    run_step('JX07.cross_project_draft_isolation', s_drafts)

    def s_write_isolation():
        nonlocal sdk_stage0
        go_selected(page, 'SDK Independent', 'v1', 'implementation', project_id=sdk_id, version_id=sdk_v)
        click_button(page, r'^调整$|^Adjust$')
        expect(page.locator('textarea')).to_be_visible(timeout=10000)
        send_and_finish(page, 'revise:D1:SDK 专用 D1 目标', rounds_after=1)
        leave_chat(page, r'^实现$')
        expect(page.get_by_role('heading', name=re.compile(r'^implementation · r1$'))).to_be_visible()
        page.locator('details summary').filter(has_text=re.compile('查看差异|Compare')).click()
        click_button(page, r'^确认补丁$|^Confirm patch$')
        expect(page.get_by_role('heading', name=re.compile(r'^implementation · r2$'))).to_be_visible(timeout=12000)
        sdk_stage = api.get('/stage?projectId=' + sdk_id + '&versionId=' + sdk_v + '&phase=implementation')
        d1 = [n for n in sdk_stage['graph']['nodes'] if n['key']['taskId'] == 'D1'][0]
        if sdk_stage['graph']['revision'] != 2 or d1['goal'] != 'SDK 专用 D1 目标':
            raise AssertionError(f'SDK patch not applied: {d1["goal"]}')
        relay_stage = api.get('/stage?projectId=' + relay_id + '&versionId=' + relay_v + '&phase=implementation')
        proc_stage = api.get('/stage?projectId=' + proc_id + '&versionId=' + proc_v + '&phase=implementation')
        if relay_stage['digest'] != relay_stage0['digest'] or relay_stage['graph']['revision'] != 1:
            raise AssertionError('SDK write changed Relay plan')
        if proc_stage['digest'] != proc_stage0['digest'] or proc_stage['graph']['revision'] != 1:
            raise AssertionError('SDK write changed Procurement plan')
        return {'detail': 'SDK DAG patch changed only the SDK plan; Relay/Procurement digests unchanged',
                'sdkRevision': sdk_stage['graph']['revision'], 'sdkD1Goal': d1['goal'],
                'relayUnchanged': True, 'procurementUnchanged': True}

    run_step('JX07.cross_project_write_isolation', s_write_isolation)


# ---------------- JX08 ----------------
def jx08_phase1(page, api):
    state = {}

    def s_pre_setup():
        page.goto(ORIGIN + '/app/#/projects')
        unauth_session = api.call('GET', '/session', csrf=False, omit=True)
        unauth_projects = api.call('GET', '/projects', csrf=False, omit=True)
        unauth_tasks = api.call('GET', '/tasks', csrf=False, omit=True)
        results = [unauth_session['status'], unauth_projects['status'], unauth_tasks['status']]
        if results != [401, 401, 401]:
            raise AssertionError(f'unauthenticated endpoints not 401: {results}')
        if unauth_session['json']['error']['code'] != 'SESSION_REQUIRED':
            raise AssertionError('unauthenticated session code not SESSION_REQUIRED')
        actions = unauth_session['json']['error'].get('actions', [])
        if 'setup' not in actions:
            raise AssertionError(f'first-run repair actions missing setup: {actions}')
        page.goto(ORIGIN + '/app/#/requirements?projectId=ghost&versionId=ghost')
        expect(page.get_by_role('heading', name=re.compile(r'创建首个账户|Create the first account'))).to_be_visible()
        body = page.locator('body').inner_text()
        if 'ghost' in body:
            raise AssertionError('anonymous deep link leaked scope value')
        return {'detail': 'unauthenticated session/projects/tasks return 401; deep link stays at first-run',
                'statuses': results, 'actions': actions}

    run_step('JX08.unauth_401_and_deep_link', s_pre_setup)

    def s_setup():
        setup_first_run(page, 'owner', PASSWORD)
        ses = api._session()
        if ses['status'] != 200:
            raise AssertionError(f'authenticated session status {ses["status"]}')
        state['csrf'] = ses['json']['session']['csrfToken']
        state['cookie'] = cookie_header(page)
        unauth = api.call('GET', '/session', csrf=False, omit=True)
        if unauth['status'] != 401 or 'login' not in unauth['json']['error'].get('actions', []):
            raise AssertionError('first-run closed but unauth repair not login')
        return {'detail': 'first-run account created; session 200 and unauth repair now login',
                'accountId': ses['json']['session']['accountId']}

    run_step('JX08.first_run_setup', s_setup)

    project_id = None
    version_id = None

    def s_create():
        nonlocal project_id, version_id
        project_id = create_project(page, api, 'JX08 Orders', 'team/jx08')
        version_id = create_version(page, api, project_id, 'v1.0', '离线与幂等验证', '草稿与重开均可核对', select=False)
        state.update({'projectId': project_id, 'versionId': version_id})
        return {'detail': 'project and version created for JX08', 'projectId': project_id, 'versionId': version_id}

    run_step('JX08.create_scope', s_create)

    def s_scope_guards():
        bad_version = api.call('GET', '/stage?projectId=' + project_id + '&versionId=missing&phase=requirements')
        bad_project = api.call('GET', '/stage?projectId=missing&projectId=missing&versionId=' + version_id + '&phase=requirements')
        # Malformed scope/phase and unknown version are refused without revealing other scope.
        bad_phase = api.call('GET', '/stage?projectId=' + project_id + '&versionId=' + version_id + '&phase=bogus')
        unknown_project = api.call('GET', '/tasks?projectId=missing')
        if bad_version['status'] != 404 or bad_phase['status'] != 422 or unknown_project['status'] != 404:
            raise AssertionError(f'scope guards unexpected: version={bad_version["status"]} phase={bad_phase["status"]} '
                                 f'project={unknown_project["status"]}')
        if bad_project['status'] not in (400, 403, 404):
            raise AssertionError(f'duplicate conflicting query status {bad_project["status"]}')
        return {'detail': 'wrong version/phase/project refused without cross-scope data',
                'statuses': {'version': bad_version['status'], 'phase': bad_phase['status'],
                             'project': unknown_project['status']}}

    run_step('JX08.deep_link_scope_guards', s_scope_guards)

    def s_idempotency():
        cmd = 'jx08-create-idem'
        body = {'schemaVersion': 1, 'commandId': cmd, 'expectedRevision': 0, 'action': 'createProject',
                'scope': {'kind': 'GLOBAL'}, 'payload': {'name': 'JX08 Idem'}}
        first = api.call('POST', '/projects', body)
        second = api.call('POST', '/projects', body)
        if first['status'] not in (200, 202) or second['status'] not in (200, 202):
            raise AssertionError(f'createProject replay statuses {first["status"]}/{second["status"]}')
        id1, id2 = first['json']['evidenceRefs'][0], second['json']['evidenceRefs'][0]
        if id1 != id2:
            raise AssertionError('createProject replay returned different project ids')
        rows = [p for p in api.get('/projects')['data'] if p['name'] == 'JX08 Idem']
        if len(rows) != 1:
            raise AssertionError(f'idempotent replay created {len(rows)} projects')
        # Same commandId for version creation replays without a second version.
        vbody = {'schemaVersion': 1, 'commandId': 'jx08-version-idem', 'expectedRevision': 0,
                 'action': 'createVersion', 'scope': {'kind': 'PROJECT', 'projectId': id1, 'versionId': None},
                 'payload': {'canonicalVersion': 'v1.0'}}
        v1 = api.call('POST', '/projects/' + id1 + '/versions', vbody)
        v2 = api.call('POST', '/projects/' + id1 + '/versions', vbody)
        if v1['status'] not in (200, 202) or v2['status'] not in (200, 202) or v1['json']['evidenceRefs'][0] != v2['json']['evidenceRefs'][0]:
            raise AssertionError('version command replay not idempotent')
        if len(api.get('/projects/' + id1 + '/versions')['data']) != 1:
            raise AssertionError('version replay created duplicates')
        state['idemProjectId'] = id1
        return {'detail': 'duplicate commandIds return the same project/version and write once',
                'projectId': id1, 'versionId': v1['json']['evidenceRefs'][0]}

    run_step('JX08.command_idempotency', s_idempotency)

    def s_chat_offline():
        nonlocal project_id, version_id
        go_selected(page, 'JX08 Orders', 'v1.0', 'requirements', project_id=project_id, version_id=version_id)
        open_chat(page)
        threads = thread_for(api, project_id, version_id, 'requirements', '')
        if len(threads) != 1:
            raise AssertionError('expected one requirements thread')
        thread_id = threads[0]['id']
        state['threadId'] = thread_id
        box = page.get_by_label(re.compile(r'继续输入|Continue writing'))
        draft = '离线草稿保留与重开验证'
        box.fill(draft)
        page.context.set_offline(True)
        try:
            click_button(page, r'^发送$|^Send$')
            expect(page.get_by_text(re.compile(r'未确认，已保留草稿，请重试|Unconfirmed. Draft retained'))).to_be_visible(timeout=10000)
            if box.input_value() != draft:
                raise AssertionError('draft lost after offline failure')
        finally:
            page.context.set_offline(False)
        before = api.get('/threads/' + thread_id)
        if len(before['messages']) != 0 or len(before['rounds']) != 0:
            raise AssertionError('offline send unexpectedly persisted')
        click_button(page, r'^发送$|^Send$')
        expect(page.locator('ol.chat-messages li').filter(has_text=draft).first).to_be_visible(timeout=10000)
        # Double-click Finish: the UI guard and server idempotency must leave exactly one round.
        complete_requests = []
        listener = lambda req: complete_requests.append(req.url) if req.method == 'POST' and '/complete' in req.url else None
        page.on('request', listener)
        try:
            finish = page.get_by_role('button', name=re.compile(r'^完成$|^Finish$'))
            finish.dblclick()
            expect(page.locator('details')).to_have_count(1, timeout=10000)
            page.wait_for_timeout(350)
        finally:
            page.remove_listener('request', listener)
        view = api.get('/threads/' + thread_id)
        if len(view['messages']) != 1 or len(view['rounds']) != 1:
            raise AssertionError(f'double-click created extra rounds/messages: messages={len(view["messages"])} rounds={len(view["rounds"])}')
        state['draftText'] = draft
        return {'detail': 'offline send kept draft and persisted nothing; retry saved once; double-click Finish produced one round',
                'threadId': thread_id, 'completeRequests': len(complete_requests),
                'messages': len(view['messages']), 'rounds': len(view['rounds'])}

    run_step('JX08.offline_draft_double_click', s_chat_offline)

    def s_settings():
        select_scope(page, project_id, version_id)
        page.get_by_role('link', name=re.compile('^设置$')).click()
        wait_heading(page, r'^设置$')
        expect(page.locator('fieldset').filter(has_text=re.compile(r'LLM · r1'))).to_be_visible(timeout=10000)
        field = page.locator('fieldset').filter(has_text=re.compile(r'LLM · r1'))
        field.get_by_role('button', name=re.compile(r'^检查连接$|^Test connection$')).click()
        expect(field.get_by_text(re.compile(r'检查通过|Verified'))).to_be_visible(timeout=10000)
        field.get_by_role('button', name=re.compile(r'^保存$|^Save$')).click()
        expect(page.locator('fieldset').filter(has_text=re.compile(r'LLM · r2'))).to_be_visible(timeout=10000)
        page.reload()
        wait_heading(page, r'^设置$')
        field = page.locator('fieldset').filter(has_text=re.compile(r'LLM · r2'))
        expect(field).to_be_visible(timeout=10000)
        field.locator('select').nth(1).select_option('OFF')
        field.get_by_role('button', name=re.compile(r'^保存$|^Save$')).click()
        expect(page.locator('fieldset').filter(has_text=re.compile(r'LLM · r3'))).to_be_visible(timeout=10000)
        profiles = api.get('/settings?projectId=' + project_id)['items']
        llm = [p for p in profiles if p['kind'] == 'LLM'][0]
        if llm['policy'] != 'OFF' or llm['revision'] != 3:
            raise AssertionError(f'settings readback unexpected: {llm}')
        # One-time proof cannot authorize two saves; the second write is refused.
        config = {'projectId': project_id, 'kind': 'LLM', 'alias': 'llm', 'address': 'model.example', 'port': 443,
                  'credential': 'host', 'policy': 'PIN', 'revision': llm['revision']}
        checked = api.post('/check', config)
        if not checked.get('passed') or not checked.get('checkId'):
            raise AssertionError(f'settings probe failed: {checked}')
        payload = {**config, 'checkId': checked['checkId']}
        one = api.call('POST', '/settings', payload)
        two = api.call('POST', '/settings', payload)
        if sorted([one['status'], two['status']]) != [200, 409]:
            raise AssertionError(f'one-time check reuse statuses: {one["status"]}/{two["status"]}')
        after = [p for p in api.get('/settings?projectId=' + project_id)['items'] if p['kind'] == 'LLM'][0]
        if after['policy'] != 'PIN' or after['revision'] != llm['revision'] + 1:
            raise AssertionError(f'settings single write readback unexpected: {after}')
        return {'detail': 'probe→save→reopen→OFF and one-time check replay refused; single revision increment',
                'uiRevision': after['revision'], 'policy': after['policy'],
                'replayStatuses': [one['status'], two['status']]}

    run_step('JX08.settings_probe_save_replay', s_settings)

    def s_preferences():
        good = api.post('/account/preferences', {'language': 'zh-CN', 'background': 'light', 'agentConcurrency': 1})
        if good.get('agentConcurrency') != 1:
            raise AssertionError('preference readback mismatch')
        for bad in [0, 7, 2.5, '1']:
            res = api.call('POST', '/account/preferences', {'language': 'zh-CN', 'background': 'light', 'agentConcurrency': bad})
            if res['status'] != 422:
                raise AssertionError(f'agentConcurrency {bad!r} accepted: {res["status"]}')
        persisted = api.get('/account/preferences')
        if persisted.get('agentConcurrency') != 1 or persisted.get('background') != 'light':
            raise AssertionError(f'preferences readback unexpected: {persisted}')
        return {'detail': 'bounded agentConcurrency persisted; invalid values refused',
                'preferences': persisted}

    run_step('JX08.preferences_bounds', s_preferences)

    def s_rotation():
        cookie1 = cookie_header(page)
        csrf1 = api._session()['json']['session']['csrfToken']
        rotated = raw_http('POST', '/api/v1/session', {'name': 'owner', 'password': PASSWORD}, cookie=cookie1)
        if rotated['status'] != 200 or not rotated['set_cookie']:
            raise AssertionError(f'second login failed: {rotated["status"]} {rotated["text"]}')
        cookie2 = rotated['set_cookie'].split(';')[0]
        csrf2 = rotated['json']['session']['csrfToken']
        old_cookie = raw_http('GET', '/api/v1/projects', cookie=cookie1)
        new_cookie = raw_http('GET', '/api/v1/projects', cookie=cookie2)
        if old_cookie['status'] != 401 or new_cookie['status'] != 200:
            raise AssertionError(f'old/new cookie statuses {old_cookie["status"]}/{new_cookie["status"]}')
        stale_csrf = raw_http('POST', '/api/v1/account/preferences',
                              {'language': 'zh-CN', 'background': 'light', 'agentConcurrency': 1},
                              cookie=cookie2, csrf=csrf1)
        if stale_csrf['status'] != 403:
            raise AssertionError(f'old CSRF accepted after rotation: {stale_csrf["status"]}')
        return {'detail': 'new login retires old cookie (401) and old CSRF header is refused (403)',
                'oldCookie': old_cookie['status'], 'newCookie': new_cookie['status'],
                'oldCsrf': stale_csrf['status']}

    run_step('JX08.session_rotation_revocation', s_rotation)

    def s_password_rotate():
        # Re-login through the UI because the prior step rotated the browser cookie away.
        page.goto(ORIGIN + '/app/#/projects')
        page.reload()
        expect(page.get_by_role('heading', name=re.compile(r'登录工作空间|Sign in to your workspace'))).to_be_visible()
        page.fill('#w01-name', 'owner')
        page.fill('#w01-password', PASSWORD)
        page.get_by_role('button', name=re.compile(r'^登录$|^Sign in$')).click()
        wait_heading(page, r'^(项目|Projects)$')
        ses = api._session()
        cookie_old = cookie_header(page)
        csrf_old = ses['json']['session']['csrfToken']
        rotated = raw_http('POST', '/api/v1/account/password', {'old': PASSWORD, 'next': NEW_PASSWORD},
                           cookie=cookie_old, csrf=csrf_old)
        if rotated['status'] != 200 or not rotated.get('json', {}).get('closed'):
            raise AssertionError(f'password rotation failed: {rotated["status"]} {rotated["text"]}')
        old_cookie = raw_http('GET', '/api/v1/projects', cookie=cookie_old)
        old_login = raw_http('POST', '/api/v1/session', {'name': 'owner', 'password': PASSWORD})
        new_login = raw_http('POST', '/api/v1/session', {'name': 'owner', 'password': NEW_PASSWORD})
        if old_cookie['status'] != 401 or old_login['status'] != 401 or new_login['status'] != 200:
            raise AssertionError(f'password revocation statuses cookie={old_cookie["status"]} old={old_login["status"]} new={new_login["status"]}')
        state['newPassword'] = NEW_PASSWORD
        return {'detail': 'password rotation closed sessions; old cookie 401, old password 401, new password 200',
                'cookie': old_cookie['status'], 'oldLogin': old_login['status'], 'newLogin': new_login['status']}

    run_step('JX08.password_rotation_revocation', s_password_rotate)

    substep('JX08.inflight_header_revocation', 'ENV_BLOCKED',
            'public installed HTTP surface has no controllable in-flight header/provider hook; module-level '
            'E04 header-r5 test covers recheck before send, not this installed journey')
    substep('JX08.cross_user_deep_link', 'ENV_BLOCKED',
            'a fresh installed host accepts only the first-run owner; no public account provisioning API exists '
            'to create a second identity for cross-user deep-link checks')
    substep('JX08.late_response', 'NOT_RUN',
            'delayed out-of-order response injection is covered by W01 late-response unit tests; not scripted in this initial installed runner')
    substep('JX08.concurrency_execution_limit', 'NOT_RUN',
            'agentConcurrency bounds are persisted and validated, but installed public API exposes no dispatch/executor '
            'provider to trigger simultaneous task executions and observe the runtime slot limit')
    state['projectId'] = project_id
    state['versionId'] = version_id
    state['idemProjectId'] = state.get('idemProjectId')
    state['draftText'] = state.get('draftText')
    mapping_update(project=project_id, version=version_id, idemProject=state.get('idemProjectId'),
                   requirementsThread=state.get('threadId'))
    if STATE_FILE:
        Path(STATE_FILE).write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding='utf-8')
    data.update(state)


def jx08_phase2(page, api):
    state = json.loads(Path(STATE_FILE).read_text(encoding='utf-8')) if STATE_FILE and Path(STATE_FILE).exists() else {}
    project_id = state.get('projectId')
    version_id = state.get('versionId')
    thread_id = state.get('threadId')

    def s_login_persist():
        if not project_id or not version_id or not thread_id:
            raise AssertionError('phase1 state missing')
        page.goto(ORIGIN + '/app/#/projects')
        unauth = api.call('GET', '/projects', csrf=False, omit=True)
        if unauth['status'] != 401:
            raise AssertionError(f'reopened host unauth not 401: {unauth["status"]}')
        ui_login(page, 'owner', NEW_PASSWORD)
        projects = api.get('/projects')['data']
        names = sorted(p['name'] for p in projects)
        if 'JX08 Orders' not in names or 'JX08 Idem' not in names:
            raise AssertionError(f'projects not persisted across restart: {names}')
        versions = api.get('/projects/' + project_id + '/versions')['data']
        if not any(v['versionId'] == version_id and v['canonicalVersion'] == 'v1.0' for v in versions):
            raise AssertionError('version not persisted across restart')
        view = api.get('/threads/' + thread_id)
        if len(view['messages']) != 1 or len(view['rounds']) != 1 or view['messages'][0]['text'] != state.get('draftText'):
            raise AssertionError(f'thread not persisted: messages={len(view["messages"])} rounds={len(view["rounds"])}')
        prefs = api.get('/account/preferences')
        if prefs.get('agentConcurrency') != 1 or prefs.get('background') != 'light':
            raise AssertionError(f'preferences not persisted: {prefs}')
        settings = [p for p in api.get('/settings?projectId=' + project_id)['items'] if p['kind'] == 'LLM'][0]
        if settings['policy'] != 'PIN' or settings['revision'] != 4:
            raise AssertionError(f'settings not persisted: {settings}')
        # Reopen the same UI session after restart.
        go_selected(page, 'JX08 Orders', 'v1.0', 'requirements', project_id=project_id, version_id=version_id)
        click_button(page, r'^流程会话$|^Stage chat$')
        expect(page.locator('ol.chat-messages li').filter(has_text=state.get('draftText')).first).to_be_visible(timeout=10000)
        expect(page.locator('details')).to_have_count(1, timeout=10000)
        threads = thread_for(api, project_id, version_id, 'requirements', '')
        if len(threads) != 1 or threads[0]['id'] != thread_id:
            raise AssertionError('reopened chat is not the same durable thread')
        return {'detail': 'cold restart kept session, projects, version, thread, settings and preferences; '
                          'UI reopened the same thread',
                'projects': names, 'threadId': thread_id, 'settingsRevision': settings['revision'],
                'preferences': prefs}

    run_step('JX08.cold_restart_persistence', s_login_persist)


def attach_errors(page):
    page.on('pageerror', lambda e: page_errors.append(str(e)))
    page.on('console', lambda m: console_errors.append(m.text) if m.type == 'error' else None)
    page.on('response', lambda r: responses.append({'method': r.request.method, 'url': r.url, 'status': r.status}))


def leave_chat(page, heading_regex):
    back = page.get_by_role('button', name=re.compile(r'^返回$|^Back$'))
    if back.count() and back.first.is_visible():
        back.first.click()
    else:
        page.reload()
    wait_heading(page, heading_regex)


def main():
    global page
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=os.environ['CHROMIUM_PATH'],
            args=['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'])
        context = browser.new_context(locale='zh-CN', viewport={'width': 1440, 'height': 900})
        page = context.new_page()
        page.set_default_timeout(12000)
        attach_errors(page)
        api = Api(page)
        try:
            if JOURNEY == 'JX01':
                jx01(page, api)
            elif JOURNEY == 'JX02':
                jx02(page, api)
            elif JOURNEY == 'JX03':
                jx03(page, api)
            elif JOURNEY == 'JX04':
                jx04(page, api)
            elif JOURNEY == 'JX05':
                jx05(page, api)
            elif JOURNEY == 'JX06':
                jx06(page, api)
            elif JOURNEY == 'JX07':
                jx07(page, api)
            elif JOURNEY == 'JX08_phase1':
                jx08_phase1(page, api)
            elif JOURNEY == 'JX08_phase2':
                jx08_phase2(page, api)
            else:
                raise ValueError('unknown journey ' + JOURNEY)
        finally:
            result = redact({'journey': JOURNEY, 'substeps': substeps, 'data': data, 'errors': errors,
                      'pageErrors': page_errors, 'consoleErrors': console_errors})
            if RESULT_FILE:
                Path(RESULT_FILE).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
            browser.close()
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as exc:
        errors.append({'step': 'fatal', 'error': f'{type(exc).__name__}: {exc}', 'trace': traceback.format_exc()[-3000:]})
        result = redact({'journey': JOURNEY, 'substeps': substeps, 'data': data, 'errors': errors,
                  'pageErrors': page_errors, 'consoleErrors': console_errors})
        if RESULT_FILE:
            Path(RESULT_FILE).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
        print('FATAL:', exc, flush=True)
        sys.exit(1)
