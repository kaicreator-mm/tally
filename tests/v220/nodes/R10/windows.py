"""R10.1-R10.4 Windows staged Host/Web validation with disposable synthetic data."""
from pathlib import Path
import hashlib, json, os, socket, sqlite3, subprocess, tempfile, urllib.parse, uuid
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[4]
BASE = '/api/v1/'
TYPES = ['engineering.general', 'software.development', 'data.dataset',
         'model.finetune', 'model.evaluate', 'research.study']


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return str(sock.getsockname()[1])


class Api:
    def __init__(self, page, origin):
        self.page, self.origin = page, origin
        self.csrf = ''

    def request(self, method, path, body=None, query=None, status=200):
        headers = {'origin': self.origin, 'cache-control': 'no-cache'}
        if self.csrf:
            headers['x-csrf-token'] = self.csrf
        def wire(value):
            if value is None:
                return None
            result = dict(value)
            if 'project' in result:
                result['projectId'] = result.pop('project')
            if 'version' in result:
                result['versionId'] = result.pop('version')
            return result
        response = self.page.request.fetch(
            self.origin + BASE + path, method=method, params=wire(query),
            data=wire(body), headers=headers)
        raw = response.text()
        info = json.loads(raw) if raw else {}
        assert status is None or response.status == status, (method, path, response.status, info)
        if status is None:
            return {'status': response.status, 'body': info}
        if isinstance(info.get('session'), dict) and info['session'].get('csrfToken'):
            self.csrf = info['session']['csrfToken']
        return info

    def get(self, query=None, status=200, path='engineering'):
        return self.request('GET', path, query=query, status=status)

    def post(self, body, status=200, path='engineering'):
        return self.request('POST', path, body=body, status=status)

    def login(self, name, password, first=False):
        body = {'name': name, 'password': password}
        if first:
            body['firstRun'] = True
        return self.post(body, path='session')

    def read(self, scope, status=200, **extra):
        return self.get(query={**scope, **extra}, status=status)

    def write(self, scope, action, **body):
        current = self.read(scope)
        return self.post({**scope, 'revision': current['revision'], 'action': action, **body})

    def preview(self, scope, type_id, facets=None, status=200):
        query = {**scope, 'previewType': type_id}
        if facets:
            query['facets'] = ','.join(facets)
        return self.get(query=query, status=status)

    def create_project_ui(self, name):
        self.page.goto(self.origin + '/app/#/project-new')
        form = self.page.locator('.project-create form')
        form.locator('input[name=name]').fill(name)
        form.locator('button[type=submit]').click()
        expect(self.page.locator('.project-create')).to_have_count(0)
        row = next(x for x in self.get(path='projects')['data'] if x['name'] == name)
        project_id = row['projectId']
        self.page.goto(self.origin + '/app/#/projects')
        self.page.reload()
        self.page.locator('.list-page').first.get_by_role('button', name=name, exact=True).click()
        expect(self.page.locator('.ux-versions')).to_be_visible()
        version_form = self.page.locator('.ux-version-create')
        version_form.locator('input[name=version]').fill('v1')
        version_form.locator('input[name=goal]').fill(name + ' synthetic goal')
        version_form.locator('input[name=acceptance]').fill('isolated validation only')
        version_form.locator('button[type=submit]').click()
        expect(self.page.locator('.ux-versions')).to_contain_text('已保存')
        versions = self.get(path='projects/' + project_id + '/versions')['data']
        assert len(versions) == 1
        return {'project': project_id, 'version': versions[0]['versionId']}


def run():
    assert os.name == 'nt', 'WINDOWS_ONLY'
    commands, checks = [], {}
    running = app_readonly = data_readonly = False
    initial_scale = None
    owner_account_id = None
    owner_password = str(uuid.uuid4())
    reviewer_password = str(uuid.uuid4())
    identity = subprocess.check_output(['whoami'], text=True).strip()
    evidence = Path(os.environ['R10_EVIDENCE_DIR']) if os.environ.get('R10_EVIDENCE_DIR') else None
    chrome = os.environ.get('CHROMIUM_PATH', 'C:/Program Files/Google/Chrome/Application/chrome.exe')
    scale_driver = os.environ.get('R10_SCALE_DRIVER')
    receipt = {'status': 'FAIL', 'platform': 'win32', 'syntheticData': True,
               'checks': checks, 'scale': [], 'limitations': [
                   'The short local specialization adapter has no persistent process observation; controlled recovery tests are separate evidence.']}
    with tempfile.TemporaryDirectory(prefix='r10-中文 空格-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        if evidence is None:
            evidence = root / 'evidence'
        evidence.mkdir(parents=True, exist_ok=True)
        app = root / '安装 目录'
        data = root / '数据 目录'
        port = free_port()
        origin = 'http://127.0.0.1:' + port
        browser = pw.chromium.launch(executable_path=chrome)
        owner_context = browser.new_context(locale='zh-CN', viewport={'width': 1280, 'height': 900})
        owner = owner_context.new_page()
        owner.set_default_timeout(8000)
        owner.on('pageerror', lambda error: (_ for _ in ()).throw(AssertionError(str(error))))
        api = Api(owner, origin)

        def execute(args, expected=0, timeout=180, env=None):
            result = subprocess.run([str(x) for x in args], cwd=ROOT, capture_output=True,
                                    text=True, encoding='utf-8', errors='replace', timeout=timeout,
                                    env=env)
            entry = {'args': [str(x) for x in args], 'exit': result.returncode,
                     'stdout': result.stdout, 'stderr': result.stderr}
            commands.append(entry)
            if expected is not None:
                assert result.returncode == expected, entry
            return result

        def ps(name, expected=0, init=False):
            args = ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
                    app / 'scripts/v220/package' / name, '-Out', app, '-Data', data,
                    '-Port', port, '-Pin', pin]
            if init:
                args.append('-Init')
            return execute(args, expected=expected)

        def acl(path, deny):
            args = ['icacls', str(path)]
            if deny:
                args += ['/deny', identity + ':(OI)(CI)(WD,WA)']
            else:
                args += ['/remove:d', identity]
            execute(args)

        def start(init=False):
            nonlocal running
            result = ps('start-local.ps1', init=init)
            assert 'STARTED origin=' in result.stdout, result.stdout
            running = True
            ps('status-local.ps1')

        def stop():
            nonlocal running
            if running:
                ps('stop-local.ps1')
                running = False

        def login_owner(first=False):
            nonlocal owner_account_id
            info = api.login('owner', owner_password, first=first)
            owner_account_id = info['session']['accountId']
            owner.goto(origin + '/app/')

        def extension_details(page):
            pane = page.locator('.eng91')
            details = pane.locator('details:has(select)').first
            if not details.evaluate('el=>el.open'):
                details.locator('summary').first.click()
            return details

        def follow_output(source_scope, row, name):
            owner.goto(origin + '/app/#/operations?' + urllib.parse.urlencode({
                'projectId': source_scope['project'], 'versionId': source_scope['version'], 'view': 'engineering'}))
            pane = owner.locator('.eng91')
            expect(pane).to_be_visible()
            summary = pane.locator('summary', has_text=row['label'])
            container = summary.locator('..')
            if not container.evaluate('el=>el.open'):
                summary.click()
            container.locator('input[name=name]').fill(name)
            container.get_by_role('button', name='基于成果创建项目', exact=True).click()
            expect(owner.locator('.eng91 .eng-flow')).to_be_visible()
            expect(owner.locator('.eng91 header')).to_contain_text(name)
            project_id = next(x for x in api.get(path='projects')['data'] if x['name'] == name)['projectId']
            versions = api.get(path='projects/' + project_id + '/versions')['data']
            assert len(versions) == 1
            return {'project': project_id, 'version': versions[0]['versionId']}

        def set_scale(scale):
            nonlocal initial_scale
            result = execute(['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
                              scale_driver, '-Scale', scale], timeout=60)
            info = json.loads(result.stdout.strip().splitlines()[-1])
            if initial_scale is None:
                initial_scale = info['before']
            return info

        try:
            built = execute(['node', 'scripts/v220/package/stage.mjs', app])
            pin = json.loads(built.stdout.strip().splitlines()[-1])['pin']
            checks['chineseSpacesPackage'] = True
            acl(app, True)
            app_readonly = True
            start(init=True)
            checks['installReadonlyStart'] = True
            login_owner(first=True)
            data_scope = api.create_project_ui('合成 数据 项目')
            model_scope = api.create_project_ui('合成 Model 项目')
            checks['browserProjectVersionCreate'] = True

            # Seed the second login only while the Host writer is stopped.
            stop()
            env = dict(os.environ, R10_REVIEWER_PASSWORD=reviewer_password)
            hashed = execute(['node', '--input-type=module', '-e',
                "import{scryptHasher}from './apps/tally-host/src/session/index.ts';"
                "console.log(scryptHasher().hash(process.env.R10_REVIEWER_PASSWORD))"], env=env).stdout.strip()
            db = sqlite3.connect(data / 'tally.sqlite')
            try:
                db.execute('INSERT INTO accounts VALUES(?,?,?,?,?,?)',
                           ['reviewer', 'reviewer', hashed, '[]', 0, '2026-12-31T00:00:00.000Z'])
                for scope in [data_scope, model_scope]:
                    db.execute('INSERT INTO grants VALUES(?,?,?)', [scope['project'], 'reviewer', 'write'])
                db.commit()
            finally:
                db.close()
            start()
            login_owner()
            reviewer_context = browser.new_context(locale='zh-CN', viewport={'width': 1280, 'height': 900})
            reviewer = reviewer_context.new_page()
            reviewer_api = Api(reviewer, origin)
            reviewer_api.login('reviewer', reviewer_password)
            reviewer.goto(origin + '/app/')
            checks['independentLoginsAndSingleWriterSeed'] = True

            def goto_requirements(scope, page=owner):
                page.goto(origin + '/app/#/requirements?' + urllib.parse.urlencode({
                    'projectId': scope['project'], 'versionId': scope['version'], 'view': 'engineering'}))
                expect(page.locator('.eng91')).to_be_visible()

            # Real installed Web: all six project types, facets, keyboard and no-write previews.
            goto_requirements(data_scope)
            preview_digests = {}
            for type_id in TYPES:
                details = extension_details(owner)
                select = details.locator('select').first
                select.focus()
                select.select_option(type_id)
                save = details.get_by_role('button', name='确认并锁定配置', exact=True)
                expect(save).to_be_visible()
                preview_revision = api.read(data_scope)['revision']
                proposal = api.preview(data_scope, type_id)
                preview_digests[type_id] = proposal['digest']
                assert 'engineering' in [x['id'] for x in proposal['locks']]
                assert api.read(data_scope)['revision'] == preview_revision
                if type_id.startswith('model.'):
                    assert proposal['missing'] == []
                    expect(save).to_be_enabled()
                    continue
                if type_id == 'engineering.general':
                    save.evaluate('el=>{el.click();el.click()}')
                else:
                    save.click()
                expect(owner.locator('.eng91')).to_contain_text(type_id)
                locked = api.read(data_scope)['extension']['plan']
                assert locked['digest'] == proposal['digest']
                assert api.read(data_scope)['revision'] == preview_revision + 1
                if type_id == 'engineering.general':
                    checks['repeatConfirmSingleCommit'] = True
                assert 'engineering' in [x['id'] for x in locked['locks']]
                details = extension_details(owner)
                details.get_by_role('button', name='解除锁定，保留历史', exact=True).click()
                expect(owner.locator('.eng91')).to_contain_text('未锁定')
            checks['sixTypesPreviewAndConfirm'] = True
            checks['previewHasNoPersistentWrite'] = True
            checks['engineeringAlwaysPresent'] = True
            checks['cpuProviderPreview'] = True

            owner.set_viewport_size({'width': 390, 'height': 844})
            goto_requirements(data_scope)
            extension_details(owner)
            assert owner.evaluate('document.documentElement.scrollWidth<=innerWidth')
            owner.screenshot(path=str(evidence / 'narrow-390-requirements.png'), full_page=True)
            owner.set_viewport_size({'width': 1280, 'height': 900})
            checks['installedNarrow390NoOverflow'] = True

            api.request('POST', 'account/preferences', {'language': 'en', 'background': 'light'})
            owner.reload()
            details = extension_details(owner)
            expect(details).to_contain_text('Primary type')
            expect(details.locator('select').first).to_be_visible()
            api.request('POST', 'account/preferences', {'language': 'zh-CN', 'background': 'light'})
            owner.reload()
            extension_details(owner)
            checks['installedEnglishChinese'] = True

            owner.goto(origin + '/app/#/implementation?' + urllib.parse.urlencode({
                'projectId': data_scope['project'], 'versionId': data_scope['version'], 'view': 'engineering'}))
            expect(owner.locator('.eng91')).to_be_visible()
            goto_requirements(data_scope)
            details = extension_details(owner)
            details.locator('select').first.select_option('data.dataset')
            expect(details.get_by_role('button', name='确认并锁定配置', exact=True)).to_be_visible()
            checks['installedUnmountRemount'] = True

            details = extension_details(owner)
            details.locator('select').first.select_option('data.dataset')
            plain = api.preview(data_scope, 'data.dataset')['digest']
            details.get_by_label('research', exact=True).focus()
            owner.keyboard.press('Space')
            expect(details.get_by_label('research', exact=True)).to_be_checked()
            combined = api.preview(data_scope, 'data.dataset', ['research'])
            assert combined['digest'] != plain
            assert {x['id'] for x in combined['locks']} == {'engineering', 'data', 'research'}
            details.get_by_label('research', exact=True).focus()
            owner.keyboard.press('Space')
            expect(details.get_by_label('research', exact=True)).not_to_be_checked()
            api.preview(data_scope, 'missing.type', status=422)
            api.preview(data_scope, 'data.dataset', ['data'], status=422)
            current_data = api.read(data_scope)
            api.post({**data_scope, 'revision': current_data['revision'], 'action': 'configure',
                      'domains': ['engineering', 'unknown']}, status=422)
            checks['facetComposition'] = True
            checks['keyboardFacetToggle'] = True

            # Two independent windows race the same Host revision through browser fetch.
            second_context = browser.new_context(locale='zh-CN', viewport={'width': 1100, 'height': 800})
            second = second_context.new_page()
            second_api = Api(second, origin)
            second_api.login('owner', owner_password)
            goto_requirements(data_scope, second)
            race_scope = data_scope
            race_revision = api.read(race_scope)['revision']
            race_digest = api.preview(race_scope, 'data.dataset', ['translation'])['digest']
            body = {'projectId': race_scope['project'], 'versionId': race_scope['version'],
                    'revision': race_revision, 'action': 'pin', 'type': 'data.dataset',
                    'facets': ['translation'], 'digest': race_digest, 'confirm': True}

            def begin_pin(page, csrf):
                page.evaluate("""body=>{window.__r10pin=fetch('/api/v1/engineering',{
                    method:'POST',headers:{'content-type':'application/json',origin:location.origin,
                    'x-csrf-token':body.csrf},body:JSON.stringify(body.body)}).then(async r=>
                    ({status:r.status,body:await r.json()}))}""", {'body': body, 'csrf': csrf})

            goto_requirements(data_scope)
            begin_pin(owner, api.csrf)
            begin_pin(second, second_api.csrf)
            results = [owner.evaluate('window.__r10pin'), second.evaluate('window.__r10pin')]
            assert sorted(x['status'] for x in results) == [200, 409], results
            assert api.read(data_scope)['extension']['plan']['digest'] == race_digest
            checks['twoWindowSingleRevisionCAS'] = True

            # Unlock and restore append history without changing the restored digest.
            api.write(data_scope, 'unpin', digest=race_digest, confirm=True)
            history = api.read(data_scope, history='plans')['items']
            target = next(x for x in history if x['digest'] == race_digest)
            api.write(data_scope, 'restorePlan', targetRevision=target['revision'],
                      digest=race_digest, confirm=True)
            assert api.read(data_scope)['extension']['plan']['digest'] == race_digest
            checks['unlockRestoreHistory'] = True

            goto_requirements(model_scope)
            expect(owner.locator('.eng91 header')).to_contain_text('合成 Model 项目')
            expect(owner.locator('.eng91')).not_to_contain_text('data.dataset ·')
            goto_requirements(data_scope)
            expect(owner.locator('.eng91 header')).to_contain_text('合成 数据 项目')
            expect(owner.locator('.eng91')).to_contain_text('data.dataset')
            checks['rapidProjectSwitchKeepsScope'] = True

            pane = owner.locator('.eng91')
            owner.get_by_role('button', name='方案', exact=True).click()
            expect(pane.locator('.eng-flow')).to_contain_text('来源与用途')
            expect(pane.locator('.eng-flow')).to_contain_text('样本族与划分')
            expect(pane.locator('.eng-flow')).to_contain_text('筛选中缅 FIT 数据')
            expect(pane.locator('.eng-flow')).to_contain_text('质量与隔离复核')
            expect(pane.locator('.eng-flow')).to_contain_text('冻结版本')
            checks['dataArchitectureJourney'] = True

            # Invalid FIT, recovery, valid candidate and duplicate submission.
            owner.goto(origin + '/app/#/implementation?' + urllib.parse.urlencode({
                'projectId': data_scope['project'], 'versionId': data_scope['version'], 'view': 'engineering'}))
            owner.reload()
            pane = owner.locator('.eng91')
            pane.locator('select').first.select_option('screen-fit')
            pane.locator('input[name=label]').fill('fit1')
            for field, value in [('locator','fixture'),('revision','1'),('license','CC0')]:
                pane.locator(f'input[name={field}]').fill(value)
            pane.locator('textarea[name=body]').fill('{}')
            with owner.expect_response(lambda r: '/api/v1/engineering' in r.url and r.request.method == 'POST') as denied:
                pane.get_by_role('button', name='生成候选', exact=True).click()
            assert denied.value.status == 409
            expect(pane).to_contain_text('未能保存')
            sample = {'id': '1', 'role': 'FIT', 'group': 'a', 'origin': 'local',
                      'source': '你好', 'target': 'မင်္ဂလာပါ', 'direction': 'zh-my'}
            raw = json.dumps(sample, ensure_ascii=False)
            pane.locator('textarea[name=body]').fill(raw)
            pane.get_by_role('button', name='生成候选', exact=True).click()
            expect(pane).to_contain_text('已保存')
            data_read = api.read(data_scope)
            row = next(x for x in data_read['outputs'] if x['label'] == 'fit1')
            assert row['kind'] == 'dataset' and row['review'] is None
            checks['invalidFitRejectedThenRecovered'] = True

            api.write(model_scope, 'configure', domains=['engineering', 'model'])
            # The unaccepted source and wrong kind are both refused by the real Host.
            current_model = api.read(model_scope)
            api.post({**model_scope, 'revision': current_model['revision'], 'action': 'link',
                      'source': data_scope['project'], 'sourceVersion': data_scope['version'],
                      'id': row['id'], 'kind': 'dataset', 'task': 'recipe'}, status=409)
            checks['unacceptedArtifactRejected'] = True

            pane.get_by_role('button', name='验证', exact=True).click()
            pane.locator('summary', has_text='fit1').click()
            pane.locator('input[name=reason]').fill('synthetic FIT rows checked')
            pane.get_by_role('button', name='确认交付', exact=True).click()
            expect(pane).to_contain_text('已保存')
            accepted = next(x for x in api.read(data_scope)['outputs'] if x['id'] == row['id'])
            assert accepted['review'] is not None
            data_coverage = json.loads(accepted['proof'])['evidence']['coverage']
            assert data_coverage == [{'direction': 'zh-my', 'count': 1, 'families': 1},
                                     {'direction': 'my-zh', 'count': 0, 'families': 0}]
            checks['dataTranslationCoverageAttached'] = True
            current_model = api.read(model_scope)
            api.post({**model_scope, 'revision': current_model['revision'], 'action': 'link',
                      'source': data_scope['project'], 'sourceVersion': data_scope['version'],
                      'id': row['id'], 'kind': 'recipe', 'task': 'recipe'}, status=409)
            checks['wrongArtifactUseRejected'] = True

            pane.get_by_role('button', name='成果', exact=True).click()
            delivered = pane.locator('summary', has_text='fit1')
            delivered.click()
            expect(pane).to_contain_text('已交付成果')
            expect(pane).to_contain_text(accepted['sha'])
            expect(pane).to_contain_text('输入与验证证据')
            expect(pane).to_contain_text('可进入 FIT 验收')
            checks['dataOperationsJourney'] = True

            model_scope = follow_output(data_scope, accepted, '合成 Model Follow 项目')
            linked = api.read(model_scope)
            link = next(x for x in linked['links'] if x['task'] == 'recipe')
            assert link == {'project': data_scope['project'], 'version': data_scope['version'],
                            'kind': 'dataset', 'id': row['id'], 'task': 'recipe'}
            catalog_row = next(x for x in linked['catalog'] if x['id'] == row['id'])
            assert catalog_row['sha'] == hashlib.sha256(accepted['body'].encode('utf-8')).hexdigest()
            checks['acceptedArtifactBindingIdentity'] = True
            checks['followDatasetAutomaticallyBoundRecipe'] = True

            model_proposal = api.preview(model_scope, 'model.finetune', ['translation'])
            assert model_proposal['missing'] == []
            api.write(model_scope, 'pin', type='model.finetune', facets=['translation'],
                      digest=model_proposal['digest'], confirm=True)
            current_model = api.read(model_scope)
            api.post({**model_scope, 'revision': current_model['revision'], 'action': 'produce',
                      'task': 'recipe', 'label': 'must-not-run', 'body': '{}'}, status=409)
            checks['invalidCpuRecipeCannotDispatch'] = True

            # Real installed Chrome + Host + Python: half run, restart, resume and continuous control.
            dev = {'id': 'dev1', 'role': 'DEV_SELECTION', 'group': 'dev1', 'origin': 'local',
                   'source': '早安', 'target': 'မင်္ဂလာပါ', 'direction': 'zh-my'}
            dev_jsonl = json.dumps(dev, ensure_ascii=False)
            retention = {'id': 'held1', 'role': 'RETENTION', 'group': 'held1', 'origin': 'local',
                         'source': '晚安', 'target': 'မင်္ဂလာပါ', 'direction': 'zh-my'}
            retention_jsonl = json.dumps(retention, ensure_ascii=False)
            spec = {'base': 'copy-prior-v1', 'tokenizer': 'unicode-char-v1', 'device': 'cpu',
                    'steps': 8, 'rank': 2, 'seed': 42, 'recovery': True, 'dev': [dev],
                    'retention': [retention]}

            def goto_model_execution():
                owner.goto(origin + '/app/#/implementation?' + urllib.parse.urlencode({
                    'projectId': model_scope['project'], 'versionId': model_scope['version'],
                    'view': 'engineering'}))
                expect(owner.locator('.eng91')).to_be_visible()
                owner.reload()
                expect(owner.locator('.eng91')).to_be_visible()
                return owner.locator('.eng91')

            api.request('POST', 'account/preferences', {'language': 'en', 'background': 'light'})
            pane = goto_model_execution()
            expect(pane).to_contain_text('CPU pilot training')
            expect(pane.get_by_role('button', name='Start CPU training', exact=True)).to_be_visible()
            owner.set_viewport_size({'width': 390, 'height': 844})
            assert owner.evaluate('document.documentElement.scrollWidth<=innerWidth')
            owner.screenshot(path=str(evidence / 'model-training-390-en.png'), full_page=True)
            owner.set_viewport_size({'width': 1280, 'height': 900})
            owner.screenshot(path=str(evidence / 'model-training-1280-en.png'), full_page=True)
            api.request('POST', 'account/preferences', {'language': 'zh-CN', 'background': 'light'})
            pane = goto_model_execution()
            owner.reload()
            pane = owner.locator('.eng91')
            expect(pane).to_contain_text('CPU 小样本训练')
            owner.set_viewport_size({'width': 390, 'height': 844})
            assert owner.evaluate('document.documentElement.scrollWidth<=innerWidth')
            owner.screenshot(path=str(evidence / 'model-training-390-zh.png'), full_page=True)
            owner.set_viewport_size({'width': 1280, 'height': 900})
            checks['modelTrainingBilingualNarrowWide'] = True

            pane.locator('select').first.select_option('recipe')
            pane.locator('input[name=label]').fill('pause-cpu')
            pane.locator('input[name=steps]').fill('8')
            pane.locator('input[name=rank]').fill('2')
            pane.locator('input[name=seed]').fill('42')
            pane.locator('input[name=recovery]').check()
            pane.locator('input[name=pause]').check()
            pane.locator('textarea[name=body]').fill(dev_jsonl)
            pane.locator('textarea[name=retention]').fill(retention_jsonl)
            pane.get_by_role('button', name='启动 CPU 训练', exact=True).click()
            expect(pane).to_contain_text('已保存')
            paused = next(x for x in api.read(model_scope)['outputs'] if x['label'] == 'pause-cpu')
            paused_body = json.loads(paused['body'])
            assert paused['kind'] == 'recipe' and paused_body['state'] == 'paused'
            assert paused_body['step'] == 4 and paused_body['digest']
            assert paused_body['lock']['fit'] and paused_body['lock']['dev']
            current_model = api.read(model_scope)
            api.post({**model_scope, 'revision': current_model['revision'], 'action': 'accept',
                      'id': paused['id'], 'sha': paused['sha'], 'reason': 'checkpoint is not final'}, status=409)
            receipt['cpuCheckpoint'] = {'state': paused_body['state'], 'step': paused_body['step'],
                                        'pin': paused_body['pin'], 'digest': paused_body['digest'],
                                        'acceptPausedStatus': 409, 'weightsArchived': False}
            checks['realCpuHalfTrainingAndPausedAcceptDenied'] = True

            model_plan_before_resume = api.read(model_scope)['extension']['plan']['digest']
            stop()
            start()
            login_owner()
            assert api.read(model_scope)['extension']['plan']['digest'] == model_plan_before_resume
            pane = goto_model_execution()
            pane.locator('input[name=label]').fill('resume-cpu')
            pane.locator('input[name=steps]').fill('8')
            pane.locator('input[name=rank]').fill('2')
            pane.locator('input[name=seed]').fill('42')
            pane.locator('input[name=recovery]').check()
            pane.locator('input[name=pause]').uncheck()
            pane.locator('select[name=resume]').select_option(paused['id'])
            pane.locator('textarea[name=body]').fill(dev_jsonl)
            pane.locator('textarea[name=retention]').fill(retention_jsonl)
            pane.get_by_role('button', name='启动 CPU 训练', exact=True).click()
            expect(pane).to_contain_text('已保存')
            trained = next(x for x in api.read(model_scope)['outputs'] if x['label'] == 'resume-cpu')
            trained_body = json.loads(trained['body'])
            assert trained['kind'] == 'model' and trained_body['state'] == 'complete'
            assert trained_body['resumedAt'] == 4 and trained_body['scope'] == 'CPU_FIXTURE'
            assert trained_body['deployment_authorized'] is False
            assert len(trained_body['E1']) == 2
            assert trained_body['export']['artifact_digest'] == trained_body['E2']['candidate']
            assert trained_body['adapter']['base'] == 'copy-prior-v1'
            assert trained_body['adapter']['tokenizer'] == 'unicode-char-v1'
            assert json.loads(trained['proof'])['evidence']['direction'] == 'zh-my'
            checks['modelTranslationDirectionAttached'] = True
            checks['restartResumeRealCpuTraining'] = True

            api.write(model_scope, 'produce', task='recipe', label='continuous-cpu',
                      body=json.dumps(spec, ensure_ascii=False))
            continuous = next(x for x in api.read(model_scope)['outputs'] if x['label'] == 'continuous-cpu')
            continuous_body = json.loads(continuous['body'])
            assert trained_body['E1'] == continuous_body['E1']
            current_model = api.read(model_scope)
            api.post({**model_scope, 'revision': current_model['revision'], 'action': 'produce',
                      'task': 'recipe', 'label': 'duplicate-resume',
                      'body': json.dumps({**spec, 'dev': dev_jsonl, 'resume': paused['id']},
                                         ensure_ascii=False)}, status=409)
            checks['resumeMatchesContinuousAndCheckpointSingleUse'] = True
            receipt['cpuTraining'] = {'scope': trained_body['scope'], 'resumedAt': trained_body['resumedAt'],
                                      'E1EqualsContinuous': True, 'E1': trained_body['E1'],
                                      'E2': trained_body['E2'], 'D2': trained_body['D2'],
                                      'comparison': trained_body['comparison'],
                                      'deploymentAuthorized': trained_body['deployment_authorized']}

            pane.get_by_role('button', name='验证', exact=True).click()
            review_details = pane.locator('summary', has_text='resume-cpu')
            review_details.click()
            review_form = review_details.locator('..')
            review_form.locator('input[name=reason]').fill('real installed CPU resume and reload checked')
            review_form.get_by_role('button', name='确认交付', exact=True).click()
            expect(pane).to_contain_text('已保存')
            accepted_model = next(x for x in api.read(model_scope)['outputs'] if x['id'] == trained['id'])
            assert accepted_model['review'] is not None
            checks['modelAdapterAccepted'] = True

            pane.get_by_role('button', name='成果', exact=True).click()
            export_details = pane.locator('summary', has_text='resume-cpu')
            export_details.click()
            with owner.expect_download() as download_info:
                export_details.locator('..').get_by_role('button', name='导出', exact=True).click()
            download = download_info.value
            exported_path = root / 'synthetic-model-adapter.txt'
            download.save_as(exported_path)
            exported_text = exported_path.read_text(encoding='utf-8')
            assert exported_text == accepted_model['body']
            exported_body = json.loads(exported_text)
            assert exported_body['export']['artifact_digest'] == exported_body['E2']['candidate']
            receipt['modelExport'] = {'bodyMatchesAcceptedArtifact': True,
                                      'sha256': hashlib.sha256(exported_text.encode('utf-8')).hexdigest(),
                                      'bytes': len(exported_text.encode('utf-8')),
                                      'artifactDigest': exported_body['export']['artifact_digest'],
                                      'rawWeightsArchived': False}
            checks['modelExportDownloadMatchesAcceptedBody'] = True

            score_scope = follow_output(model_scope, accepted_model, '合成 Score Follow 项目')
            score_link = next(x for x in api.read(score_scope)['links'] if x['task'] == 'score-dev')
            assert score_link['id'] == trained['id'] and score_link['kind'] == 'model'
            checks['followModelAutomaticallyBoundScoreDev'] = True
            score_proposal = api.preview(score_scope, 'model.evaluate')
            assert score_proposal['missing'] == []
            api.write(score_scope, 'pin', type='model.evaluate', facets=[],
                      digest=score_proposal['digest'], confirm=True)
            owner.goto(origin + '/app/#/implementation?' + urllib.parse.urlencode({
                'projectId': score_scope['project'], 'versionId': score_scope['version'], 'view': 'engineering'}))
            pane = owner.locator('.eng91')
            pane.locator('select').first.select_option('score-dev')
            pane.locator('input[name=label]').fill('score-after-export')
            pane.locator('textarea[name=body]').fill(json.dumps([dev], ensure_ascii=False))
            pane.get_by_role('button', name='生成候选', exact=True).click()
            expect(pane).to_contain_text('已保存')
            score = next(x for x in api.read(score_scope)['outputs'] if x['label'] == 'score-after-export')
            score_body = json.loads(score['body'])
            assert score_body['selection'] == trained_body['E2']
            expected_loss = next(x['loss'] for x in trained_body['E1']
                                 if x['label'] == trained_body['E2']['label'])
            assert score_body['loss'] == expected_loss
            receipt['modelRescore'] = {'scope': score_body['scope'], 'loss': score_body['loss'],
                                       'tokens': score_body['tokens'], 'selection': score_body['selection'],
                                       'matchesOriginalEvaluation': True}
            checks['independentProjectReloadAndOriginalDevRescore'] = True
            api.write(score_scope, 'accept', id=score['id'], sha=score['sha'],
                      reason='original DEV reload and selection checked')

            replay_request = {'replay': {'dev': [dev], 'retention': [retention]}}
            api.write(score_scope, 'produce', task='score-dev', label='full-cpu-replay',
                      body=json.dumps(replay_request, ensure_ascii=False))
            replay = next(x for x in api.read(score_scope)['outputs'] if x['label'] == 'full-cpu-replay')
            replay_body = json.loads(replay['body'])
            assert replay_body['scope'] == 'FULL_CPU_REPLAY'
            assert replay_body['arms'] == trained_body['E1']
            assert replay_body['selection'] == trained_body['E2']
            assert replay_body['recovery'] == trained_body['recovery']
            for protected in [retention['id'], retention['group'], retention['source']]:
                assert protected not in replay['body']
            api.write(score_scope, 'accept', id=replay['id'], sha=replay['sha'],
                      reason='authorized FIT DEV RETENTION full CPU replay matched')
            receipt['fullCpuReplay'] = {
                'scope': replay_body['scope'], 'bothArmsMatch': True, 'retentionLossesMatch': True,
                'decision': replay_body['recovery']['receipt']['decision'],
                'protectedRowsArchived': False, 'originalPoolsArchived': False}
            checks['authorizedFullCpuReplayAndProtectedRedaction'] = True

            model_plan = api.read(model_scope)['extension']['plan']['digest']
            score_plan = api.read(score_scope)['extension']['plan']['digest']
            stop()
            start()
            login_owner()
            assert api.read(model_scope)['extension']['plan']['digest'] == model_plan
            assert api.read(score_scope)['extension']['plan']['digest'] == score_plan
            reloaded_score = next(x for x in api.read(score_scope)['outputs'] if x['id'] == score['id'])
            assert json.loads(reloaded_score['body']) == score_body
            checks['secondRestartModelAndEvaluationStable'] = True

            research_scope = follow_output(score_scope, replay, '合成 Research Follow 项目')
            research_link = next(x for x in api.read(research_scope)['links'] if x['task'] == 'compare')
            assert research_link['id'] == replay['id'] and research_link['kind'] == 'report'
            checks['followEvaluationAutomaticallyBoundCompare'] = True
            research_proposal = api.preview(research_scope, 'research.study', ['translation'])
            api.write(research_scope, 'pin', type='research.study', facets=['translation'],
                      digest=research_proposal['digest'], confirm=True)
            research_plan = api.read(research_scope)['extension']['plan']
            assert {x['id'] for x in research_plan['locks']} == {'engineering', 'research', 'translation'}
            checks['researchStudyLockedWithTranslation'] = True

            research_design = {
                'hypothesis': '候选模型在两个方向均不降低质量并减少资源消耗',
                'protocol': 'study-v1', 'baseline': 'baseline', 'candidate': 'candidate',
                'budget': 10, 'minQuality': 80, 'maxFailures': 1,
                'samples': [
                    {'id': 'poi-1', 'scenario': '车站', 'direction': 'zh-my', 'terms': ['ရန်ကုန်']},
                    {'id': 'poi-2', 'scenario': '车站', 'direction': 'my-zh', 'terms': ['仰光']}
                ]
            }
            research_runs = []
            for research_sample in research_design['samples']:
                for arm in ['baseline', 'candidate']:
                    research_runs.append({'sample': research_sample['id'], 'arm': arm, 'protocol': 'study-v1',
                                          'budget': 10, 'quality': 80, 'ms': 20, 'mib': 30,
                                          'output': research_sample['terms'][0]})

            def goto_research_execution():
                owner.goto(origin + '/app/#/implementation?' + urllib.parse.urlencode({
                    'projectId': research_scope['project'], 'versionId': research_scope['version'],
                    'view': 'engineering'}))
                owner.reload()
                expect(owner.locator('.eng91')).to_be_visible()
                return owner.locator('.eng91')

            api.request('POST', 'account/preferences', {'language': 'en', 'background': 'light'})
            pane = goto_research_execution()
            expect(pane).to_contain_text('Register study')
            owner.set_viewport_size({'width': 390, 'height': 844})
            assert owner.evaluate('document.documentElement.scrollWidth<=innerWidth')
            owner.screenshot(path=str(evidence / 'research-preregistration-390-en.png'), full_page=True)
            owner.set_viewport_size({'width': 1280, 'height': 900})
            owner.screenshot(path=str(evidence / 'research-preregistration-1280-en.png'), full_page=True)
            api.request('POST', 'account/preferences', {'language': 'zh-CN', 'background': 'light'})
            pane = goto_research_execution()
            expect(pane).to_contain_text('实验预注册')
            owner.set_viewport_size({'width': 390, 'height': 844})
            assert owner.evaluate('document.documentElement.scrollWidth<=innerWidth')
            owner.screenshot(path=str(evidence / 'research-preregistration-390-zh.png'), full_page=True)
            owner.set_viewport_size({'width': 1280, 'height': 900})
            checks['researchPreregistrationBilingualNarrowWide'] = True

            for field, value in [('label', 'research-design'), ('hypothesis', research_design['hypothesis']),
                                 ('protocol', 'study-v1'), ('baseline', 'baseline'), ('candidate', 'candidate')]:
                pane.locator(f'[name={field}]').fill(value)
            pane.locator('[name=budget]').fill('10')
            pane.locator('[name=minQuality]').fill('80')
            pane.locator('[name=maxFailures]').fill('1')
            pane.locator('[name=samples]').fill(json.dumps(research_design['samples'], ensure_ascii=False))
            pane.get_by_role('button', name='生成候选', exact=True).click()
            expect(pane).to_contain_text('已保存')
            prereg = next(x for x in api.read(research_scope)['outputs'] if x['label'] == 'research-design')
            current_research = api.read(research_scope)
            api.post({**research_scope, 'revision': current_research['revision'], 'action': 'produce',
                      'task': 'compare', 'registration': prereg['id'], 'label': 'unaccepted-design-run',
                      'body': json.dumps(research_runs, ensure_ascii=False)}, status=409)
            pane.locator('select').first.select_option('compare')
            expect(pane.get_by_role('button', name='生成候选', exact=True)).to_be_disabled()
            checks['unacceptedPreregistrationRejectedAndDisabled'] = True

            pane.get_by_role('button', name='验证', exact=True).click()
            review_details = pane.locator('summary', has_text='research-design')
            review_details.click()
            review_form = review_details.locator('..')
            review_form.locator('input[name=reason]').fill('协议、预算、双向样本和停止条件已冻结')
            review_form.get_by_role('button', name='确认交付', exact=True).click()
            expect(pane).to_contain_text('已保存')
            accepted_prereg = next(x for x in api.read(research_scope)['outputs'] if x['id'] == prereg['id'])
            assert accepted_prereg['review'] is not None

            pane = goto_research_execution()
            pane.locator('select').first.select_option('compare')
            pane.locator('input[name=label]').fill('paired-qualified')
            expect(pane).to_contain_text('配对记录')
            qualities = [80, 90, 80, 91]
            durations = [20, 15, 22, 17]
            memory = [30, 25, 32, 26]
            for i, research_sample in enumerate(research_design['samples']):
                for j, arm in enumerate(['baseline', 'candidate']):
                    index = 2 * i + j
                    prefix = f'{i}-{j}-'
                    for field, value in [('quality', qualities[index]), ('ms', durations[index]),
                                         ('mib', memory[index]), ('output', research_sample['terms'][0])]:
                        pane.locator(f'[name="{prefix}{field}"]').fill(str(value))
            owner.set_viewport_size({'width': 390, 'height': 844})
            assert owner.evaluate('document.documentElement.scrollWidth<=innerWidth')
            owner.screenshot(path=str(evidence / 'research-paired-runs-390-zh.png'), full_page=True)
            owner.set_viewport_size({'width': 1280, 'height': 900})
            model_outputs_before_study = len(api.read(model_scope)['outputs'])
            pane.get_by_role('button', name='生成候选', exact=True).click()
            expect(pane).to_contain_text('已保存')
            research_report = next(x for x in api.read(research_scope)['outputs'] if x['label'] == 'paired-qualified')
            research_body = json.loads(research_report['body'])
            assert research_body['status'] == 'QUALIFIED'
            assert research_body['automaticPromotion'] is False
            assert [x['direction'] for x in research_body['comparison']] == ['zh-my', 'my-zh']
            assert all(x['eligible'] and x['resources'] for x in research_body['comparison'])
            assert research_body['sources'][0]['sha'] == replay['sha']
            assert len(api.read(model_scope)['outputs']) == model_outputs_before_study
            assert api.read(model_scope)['extension']['plan']['digest'] == model_plan
            checks['pairedDirectionsQualifiedWithoutRecipePromotion'] = True

            pane.get_by_role('button', name='验证', exact=True).click()
            report_details = pane.locator('summary', has_text='paired-qualified')
            report_details.click()
            report_form = report_details.locator('..')
            report_form.locator('input[name=reason]').fill('双向配对质量、术语、场景与资源证据完整')
            report_form.get_by_role('button', name='确认交付', exact=True).click()
            expect(pane).to_contain_text('已保存')
            accepted_research = next(x for x in api.read(research_scope)['outputs'] if x['id'] == research_report['id'])
            pane.get_by_role('button', name='成果', exact=True).click()
            export_details = pane.locator('summary', has_text='paired-qualified')
            export_details.click()
            with owner.expect_download() as research_download_info:
                export_details.locator('..').get_by_role('button', name='导出', exact=True).click()
            research_export = root / 'synthetic-research-report.txt'
            research_download_info.value.save_as(research_export)
            assert research_export.read_text(encoding='utf-8') == accepted_research['body']
            owner.set_viewport_size({'width': 390, 'height': 844})
            assert owner.evaluate('document.documentElement.scrollWidth<=innerWidth')
            owner.screenshot(path=str(evidence / 'research-direction-results-390-zh.png'), full_page=True)
            owner.set_viewport_size({'width': 1280, 'height': 900})
            api.request('POST', 'account/preferences', {'language': 'en', 'background': 'light'})
            owner.reload()
            pane = owner.locator('.eng91')
            export_details = pane.locator('summary', has_text='paired-qualified')
            export_details.click()
            expect(pane).to_contain_text('Report only, no recipe changes')
            expect(pane).to_contain_text('zh-my')
            expect(pane).to_contain_text('my-zh')
            api.request('POST', 'account/preferences', {'language': 'zh-CN', 'background': 'light'})
            checks['researchReportAcceptedExportedAndDirectionalUX'] = True

            independent_scope = api.create_project_ui('合成 独立 Research 项目')
            api.write(independent_scope, 'configure', domains=['engineering', 'research'])
            independent_proposal = api.preview(independent_scope, 'research.study')
            api.write(independent_scope, 'pin', type='research.study', facets=[],
                      digest=independent_proposal['digest'], confirm=True)
            independent_design = {'hypothesis': '独立研究不依赖模型成果', 'protocol': 'plain-v1',
                                  'baseline': 'a', 'candidate': 'b', 'budget': 1, 'minQuality': 90,
                                  'maxFailures': 1,
                                  'samples': [{'id': 's', 'scenario': 'general', 'direction': 'all', 'terms': []}]}
            api.write(independent_scope, 'produce', task='register-study', label='independent-design',
                      body=json.dumps(independent_design, ensure_ascii=False))
            independent_prereg = next(x for x in api.read(independent_scope)['outputs']
                                      if x['label'] == 'independent-design')
            api.write(independent_scope, 'accept', id=independent_prereg['id'], sha=independent_prereg['sha'],
                      reason='independent protocol accepted')
            negative_runs = [{'sample': 's', 'arm': arm, 'protocol': 'plain-v1', 'budget': 1,
                              'quality': quality, 'ms': 2, 'mib': 1, 'output': ''}
                             for arm, quality in [('a', 95), ('b', 80)]]
            api.write(independent_scope, 'produce', task='compare', registration=independent_prereg['id'],
                      label='independent-negative', body=json.dumps(negative_runs))
            negative = next(x for x in api.read(independent_scope)['outputs']
                            if x['label'] == 'independent-negative')
            assert json.loads(negative['body'])['status'] == 'NEGATIVE'
            api.write(independent_scope, 'accept', id=negative['id'], sha=negative['sha'],
                      reason='negative result retained without recipe promotion')
            api.write(independent_scope, 'produce', task='register-study', label='stop-design',
                      body=json.dumps(independent_design, ensure_ascii=False))
            stop_prereg = next(x for x in api.read(independent_scope)['outputs'] if x['label'] == 'stop-design')
            api.write(independent_scope, 'accept', id=stop_prereg['id'], sha=stop_prereg['sha'],
                      reason='stop after one failure')
            failure = [{'sample': 's', 'arm': 'a', 'protocol': 'plain-v1', 'budget': 1,
                        'failure': 'synthetic timeout'}]
            api.write(independent_scope, 'produce', task='compare', registration=stop_prereg['id'],
                      label='independent-stopped', body=json.dumps(failure))
            stopped = next(x for x in api.read(independent_scope)['outputs']
                           if x['label'] == 'independent-stopped')
            assert json.loads(stopped['body'])['status'] == 'STOPPED'
            current_independent = api.read(independent_scope)
            api.post({**independent_scope, 'revision': current_independent['revision'], 'action': 'produce',
                      'task': 'compare', 'registration': stop_prereg['id'], 'label': 'stopped-retry',
                      'body': json.dumps(failure)}, status=409)
            api.write(independent_scope, 'accept', id=stopped['id'], sha=stopped['sha'],
                      reason='stopped report retained with complete failure record')
            assert api.read(independent_scope)['links'] == []
            checks['independentNegativeAndStoppedWithoutModel'] = True

            owner.goto(origin + '/app/#/operations?' + urllib.parse.urlencode({
                'projectId': independent_scope['project'], 'versionId': independent_scope['version'],
                'view': 'engineering'}))
            owner.reload()
            pane = owner.locator('.eng91')
            negative_details = pane.locator('summary', has_text='independent-negative')
            negative_details.click()
            with owner.expect_download() as negative_download_info:
                negative_details.locator('..').get_by_role('button', name='导出', exact=True).click()
            negative_export = root / 'synthetic-negative-report.txt'
            negative_download_info.value.save_as(negative_export)
            assert negative_export.read_text(encoding='utf-8') == negative['body']
            stopped_details = pane.locator('summary', has_text='independent-stopped')
            stopped_details.click()
            expect(pane).to_contain_text('NEGATIVE')
            expect(pane).to_contain_text('STOPPED')
            expect(pane).to_contain_text('仅报告，不自动更改配方')
            owner.set_viewport_size({'width': 390, 'height': 844})
            assert owner.evaluate('document.documentElement.scrollWidth<=innerWidth')
            owner.screenshot(path=str(evidence / 'research-negative-stopped-390-zh.png'), full_page=True)
            owner.set_viewport_size({'width': 1280, 'height': 900})
            checks['negativeAndStoppedAcceptedExportedWithUX'] = True

            stable_scopes = [data_scope, model_scope, score_scope, research_scope, independent_scope]
            stable = {scope['version']: api.read(scope) for scope in stable_scopes}
            stop()
            start()
            login_owner()
            for scope in stable_scopes:
                before = stable[scope['version']]
                after = api.read(scope)
                assert after['links'] == before['links']
                assert after['extension']['plan']['digest'] == before['extension']['plan']['digest']
                assert {x['id']: (x['sha'], x['body']) for x in after['outputs']} == {
                    x['id']: (x['sha'], x['body']) for x in before['outputs']}
            checks['restartAllCrossDomainReferencesAndArtifactsStable'] = True
            receipt['research'] = {
                'qualifiedDirections': [x['direction'] for x in research_body['comparison']],
                'negativeAccepted': True, 'stoppedAccepted': True, 'independentWithoutModel': True,
                'automaticPromotion': False,
                'reportSha256': hashlib.sha256(accepted_research['body'].encode('utf-8')).hexdigest()}
            links_before_revoke = api.read(model_scope)['links']
            research_links_before_revoke = api.read(research_scope)['links']

            current_data = api.read(data_scope)
            api.post({**data_scope, 'revision': current_data['revision'], 'action': 'produce',
                      'task': 'screen-fit', 'label': 'fit1', 'body': json.dumps({
                          'source': {'kind': 'local', 'locator': 'fixture', 'revision': '1', 'license': 'CC0', 'purpose': 'FIT'},
                          'rows': [sample], 'protected': []}, ensure_ascii=False)}, status=409)
            assert len([x for x in api.read(data_scope)['outputs'] if x['label'] == 'fit1']) == 1
            checks['duplicateProduceDoesNotDuplicateArtifact'] = True

            # One approved lesson and one unreviewed counterexample from independent users.
            approved_note = 'ApprovedUnicode经验-' + uuid.uuid4().hex[:8]
            pending_note = 'Unreviewed反例-' + uuid.uuid4().hex[:8]
            approved = api.write(data_scope, 'lesson', domain='data', note=approved_note,
                                 limit='synthetic approved lesson only')
            api.write(data_scope, 'lesson', domain='data', note=pending_note,
                      limit='unreviewed counterexample')
            current_data = api.read(data_scope)
            api.post({**data_scope, 'revision': current_data['revision'],
                      'action': 'reviewLesson', 'id': approved['id']}, status=403)
            before = api.preview(data_scope, 'data.dataset')['digest']
            reviewer_current = reviewer_api.read(data_scope)
            reviewer_api.post({**data_scope, 'revision': reviewer_current['revision'],
                               'action': 'reviewLesson', 'id': approved['id']})
            after = api.preview(data_scope, 'data.dataset')['digest']
            assert before != after
            assert api.read(data_scope)['extension']['plan']['digest'] == race_digest
            api.write(data_scope, 'unpin', digest=race_digest, confirm=True)
            api.write(data_scope, 'pin', type='data.dataset', facets=[], digest=after, confirm=True)
            approved_context = api.read(data_scope, knowledge=approved_note)
            pending_context = api.read(data_scope, knowledge=pending_note)
            assert approved_context['status'] == 'MATCH'
            assert pending_context['status'] == 'MISS'
            old_history = api.read(data_scope, history='plans')['items']
            assert any(x['digest'] == race_digest for x in old_history)
            checks['lessonAuthorCannotSelfReview'] = True
            checks['reviewedLessonNewPreviewOnly'] = True
            checks['unreviewedLessonExcluded'] = True

            # A governed project remains usable through its own plan steps.
            api.write(data_scope, 'produce', task='screen-fit', label='old-project-still-operable',
                      body=json.dumps({'source': {'kind': 'local', 'locator': 'fixture',
                                                  'revision': '1', 'license': 'CC0', 'purpose': 'FIT'},
                                       'rows': [sample], 'protected': []}, ensure_ascii=False))
            operable = next(x for x in api.read(data_scope)['outputs']
                            if x['label'] == 'old-project-still-operable')
            assert operable['kind'] == 'dataset' and operable['task'] == 'screen-fit'
            checks['oldProjectReadableOperable'] = True
            data_plan = api.read(data_scope)['extension']['plan']['digest']
            model_plan = api.read(model_scope)['extension']['plan']['digest']
            stop()
            start()
            login_owner()
            assert api.read(data_scope)['extension']['plan']['digest'] == data_plan
            assert api.read(model_scope)['extension']['plan']['digest'] == model_plan
            checks['restartPlansAndConfigurationStable'] = True

            # Real ACL denial on the existing data directory, then clean recovery.
            stop()
            acl(data, True)
            data_readonly = True
            denied = ps('start-local.ps1', expected=1)
            assert 'START failed' in denied.stdout
            acl(data, False)
            data_readonly = False
            start()
            login_owner()
            checks['dataDirectoryDenyAndRecovery'] = True

            # Actual Windows Settings scale, not Playwright deviceScaleFactor.
            if scale_driver:
                for scale in [100, 125, 150]:
                    set_scale(scale)
                    native = pw.chromium.launch(executable_path=chrome, headless=False)
                    try:
                        page = native.new_page(no_viewport=True, locale='zh-CN')
                        native_api = Api(page, origin)
                        native_api.login('owner', owner_password)
                        page.goto(origin + '/app/#/requirements?' + urllib.parse.urlencode({
                            'projectId': data_scope['project'], 'versionId': data_scope['version'],
                            'view': 'engineering'}))
                        expect(page.locator('.eng91')).to_be_visible()
                        details = extension_details(page)
                        expect(details.locator('select').first).to_be_visible()
                        display = page.evaluate("""({devicePixelRatio,innerWidth,innerHeight,
                            screenWidth:screen.width,screenHeight:screen.height})""")
                        assert display['devicePixelRatio'] == scale / 100, display
                        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                        shot = evidence / ('scale%d-requirements.png' % scale)
                        page.screenshot(path=str(shot), full_page=True)
                        receipt['scale'].append({'requested': scale, 'display': display,
                                                 'noViewport': True, 'overflow': False,
                                                 'screenshot': shot.name, 'status': 'PASS'})
                    finally:
                        native.close()
                checks['nativeScale100125150'] = True

            # Revoke the source grant only while stopped; both source and consumer reads fail closed.
            stop()
            db = sqlite3.connect(data / 'tally.sqlite')
            try:
                receipt['grantsBeforeRevoke'] = db.execute(
                    'SELECT project_id,account_id,access FROM grants ORDER BY project_id,account_id').fetchall()
                db.execute('DELETE FROM grants WHERE project_id=? AND account_id=?',
                           [data_scope['project'], owner_account_id])
                db.commit()
                receipt['grantsAfterRevoke'] = db.execute(
                    'SELECT project_id,account_id,access FROM grants ORDER BY project_id,account_id').fetchall()
            finally:
                db.close()
            start()
            login_owner()
            api.read(data_scope, status=403)
            api.read(model_scope, status=403)
            api.read(score_scope, status=403)
            api.read(research_scope, status=403)
            independent_after_revoke = api.read(independent_scope)
            assert json.loads(next(x for x in independent_after_revoke['outputs']
                                   if x['id'] == negative['id'])['body'])['status'] == 'NEGATIVE'
            api.read(model_scope, status=403, manifest=trained['id'], sha=trained['sha'])
            api.read(research_scope, status=403, manifest=research_report['id'], sha=research_report['sha'])
            receipt['revocationReadback'] = {'links': links_before_revoke,
                                             'consumerRead': 403, 'transitiveEvaluationRead': 403,
                                             'researchRead': 403, 'independentResearchRead': 200,
                                             'manifest': 403, 'researchManifest': 403}
            assert links_before_revoke, 'consumer link disappeared before revocation check'
            fresh_context = browser.new_context(locale='zh-CN')
            fresh_page = fresh_context.new_page()
            fresh_api = Api(fresh_page, origin)
            fresh_api.login('owner', owner_password)
            source_after = fresh_api.read(data_scope, status=None)
            consumer_after = fresh_api.preview(model_scope, 'model.finetune', status=None)
            model_after = fresh_api.read(model_scope, status=None)
            score_after = fresh_api.read(score_scope, status=None)
            research_after = fresh_api.read(research_scope, status=None)
            independent_after = fresh_api.read(independent_scope, status=None)
            receipt['freshRevocation'] = {'source': source_after['status'],
                                          'consumerPreview': consumer_after['status'],
                                          'consumerOutputs': model_after['status'],
                                          'evaluationOutputs': score_after['status'],
                                          'researchOutputs': research_after['status'],
                                          'independentResearch': independent_after['status']}
            assert source_after['status'] == 403, source_after
            assert consumer_after['status'] == 403, consumer_after
            assert model_after['status'] == 403, model_after
            assert score_after['status'] == 403, score_after
            assert research_after['status'] == 403, research_after
            assert independent_after['status'] == 200, independent_after
            checks['revokedSourceAccessDenied'] = True
            stop()

            db = sqlite3.connect(data / 'tally.sqlite')
            try:
                db.execute('INSERT INTO grants VALUES(?,?,?)', [data_scope['project'], owner_account_id, 'write'])
                db.commit()
            finally:
                db.close()
            start()
            login_owner()
            for scope in [data_scope, model_scope, score_scope, research_scope, independent_scope]:
                assert api.read(scope)['revision'] >= 0
            restored_research = api.read(research_scope)
            assert restored_research['links'] == research_links_before_revoke
            restored_report = next(x for x in restored_research['outputs'] if x['id'] == research_report['id'])
            assert restored_report['sha'] == research_report['sha']
            assert json.loads(restored_report['body'])['sources'][0]['sha'] == replay['sha']
            assert json.loads(restored_report['body'])['status'] == 'QUALIFIED'
            receipt['grantRestoration'] = {'allLinkedProjectsReadable': True,
                                           'historicalReferencesAccurate': True,
                                           'researchReportSha256': restored_report['sha']}
            checks['grantRestoredWithAccurateHistoricalReferences'] = True
            stop()

            receipt.update(status='PASS', projectTypes=TYPES, previewDigests=preview_digests,
                           sourceArtifact={'kind': 'dataset', 'role': 'FIT', 'purpose': 'recipe',
                                           'sha256': catalog_row['sha']})
        except Exception as error:
            receipt['error'] = type(error).__name__ + ': ' + str(error)[:1000]
            raise
        finally:
            try:
                stop()
            finally:
                if data_readonly:
                    acl(data, False)
                if app_readonly:
                    acl(app, False)
                if scale_driver and initial_scale:
                    try:
                        execute(['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
                                 scale_driver, '-Scale', initial_scale.rstrip('%')], timeout=60)
                        receipt['restoredDisplayScale'] = initial_scale
                    except Exception as restore_error:
                        receipt['scaleRestoreError'] = str(restore_error)
                browser.close()
                receipt['commands'] = len(commands)
                (evidence / 'windows-receipt.json').write_text(
                    json.dumps(receipt, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
                (evidence / 'windows-commands.json').write_text(
                    json.dumps(commands, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print('R10_WINDOWS_INSTALLED_HOST_WEB_PASS')
    print(json.dumps({'checks': len(checks), 'scale': receipt.get('scale', [])}, ensure_ascii=False))


if __name__ == '__main__':
    run()
