"""Windows-native staged Host lifecycle, path, search and manifest validation."""
from pathlib import Path
import hashlib, http.client, json, os, socket, sqlite3, statistics, subprocess, tempfile, time, urllib.parse, uuid

ROOT = Path(__file__).resolve().parents[4]
MODULES = ['core/graph', 'core/fields', 'core/scope', 'core/kv', 'core/config',
           'core/record', 'core/search', 'exchange/manifest', 'artifact/index']
KINDS = ['dataset', 'report', 'software', 'model', 'recipe', 'milestone']


def sha(body):
    return hashlib.sha256(body.encode('utf-8')).hexdigest()


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return str(sock.getsockname()[1])


class Api:
    def __init__(self, port):
        self.origin = 'http://127.0.0.1:' + port
        self.conn = http.client.HTTPConnection('127.0.0.1', int(port), timeout=30)
        self.cookie = ''
        self.csrf = ''

    def close(self):
        self.conn.close()

    def request(self, method, path, body=None, query=None, status=200):
        if query:
            path += '?' + urllib.parse.urlencode(query)
        headers = {'Origin': self.origin}
        if self.cookie:
            headers['Cookie'] = self.cookie
        if self.csrf:
            headers['X-CSRF-Token'] = self.csrf
        payload = None
        if body is not None:
            payload = json.dumps(body).encode('utf-8')
            headers['Content-Type'] = 'application/json'
        self.conn.request(method, '/api/v1/' + path, payload, headers)
        response = self.conn.getresponse()
        raw = response.read()
        info = json.loads(raw) if raw else {}
        assert response.status == status, (method, path, response.status, info)
        cookie = response.getheader('set-cookie')
        if cookie:
            self.cookie = cookie.split(';')[0]
        if isinstance(info.get('session'), dict) and info['session'].get('csrfToken'):
            self.csrf = info['session']['csrfToken']
        return info

    def login(self, password, first=False):
        body = {'name': 'trial', 'password': password}
        if first:
            body['firstRun'] = True
        return self.request('POST', 'session', body)

    def command(self, path, action, scope, payload, revision=0):
        return self.request('POST', path, {
            'commandId': str(uuid.uuid4()), 'schemaVersion': 1,
            'expectedRevision': revision, 'action': action,
            'scope': scope, 'payload': payload}, status=202)['evidenceRefs'][0]


def run():
    assert os.name == 'nt', 'WINDOWS_ONLY'
    log = []
    running = False
    app_readonly = False
    data_readonly = False
    identity = subprocess.check_output(['whoami'], text=True).strip()
    with tempfile.TemporaryDirectory(prefix='r925-中文 空格-') as tmp:
        root = Path(tmp)
        evidence = Path(os.environ['R925_EVIDENCE_DIR']) if os.environ.get('R925_EVIDENCE_DIR') else root / 'evidence'
        evidence.mkdir(parents=True, exist_ok=True)
        app = root / '安装 目录'
        data = root / '数据 目录'
        port = free_port()
        api = None

        def execute(args, expected=0, timeout=120):
            result = subprocess.run(args, cwd=ROOT, capture_output=True, text=True,
                                    encoding='utf-8', errors='replace', timeout=timeout)
            entry = {'args': [str(x) for x in args], 'exit': result.returncode,
                     'stdout': result.stdout, 'stderr': result.stderr}
            log.append(entry)
            if expected is not None:
                assert result.returncode == expected, entry
            return result

        def ps(name, expected=0, init=False):
            args = ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
                    str(app / 'scripts/v220/package' / name), '-Out', str(app),
                    '-Data', str(data), '-Port', port, '-Pin', pin]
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

        def assert_write_denied(path):
            probe = path / 'r925-write-probe'
            try:
                probe.write_text('must not persist', encoding='utf-8')
            except PermissionError:
                return
            finally:
                if probe.exists():
                    probe.unlink()
            raise AssertionError('WRITE_NOT_DENIED:' + str(path))

        def start(init=False):
            nonlocal running, api
            result = ps('start-local.ps1', init=init)
            assert 'STARTED origin=' in result.stdout, result.stdout
            running = True
            api = Api(port)
            ps('status-local.ps1')

        def stop():
            nonlocal running, api
            if api:
                api.close()
                api = None
            if running:
                ps('stop-local.ps1')
                running = False

        def filenames(path):
            return sorted(str(p.relative_to(path)) for p in path.rglob('*') if p.is_file())

        def login(first=False):
            api.login(password, first=first)

        def check_saved():
            prefs = api.request('GET', 'account/preferences')
            assert prefs == {'language': 'en', 'background': 'dark', 'agentConcurrency': 5}
            projects = api.request('GET', 'projects')
            assert {row['projectId'] for row in projects['data']} >= {project, consumer}

        def seed(count):
            nonlocal artifact_bodies
            assert not running
            db = sqlite3.connect(data / 'tally.sqlite')
            try:
                current = db.execute('SELECT COUNT(*) FROM engineering_outputs WHERE review IS NOT NULL').fetchone()[0]
                assert current == {10: 0, 100: 10, 1000: 100}[count]
                for i in range(current, count):
                    if i < len(KINDS):
                        kind = KINDS[i]
                        body = ('{"reference":"model-fixed-id","digest":"abc"}\r\n' if kind == 'model'
                                else kind + ' 你好 မင်္ဂလာပါ Café\r\nsecond line\r\n')
                        labels = ['common 数据集 中文短词 Café', 'common ReadMe', 'common 100% [x]/C++',
                                  'common Model V01', 'common Recipe', 'common မင်္ဂလာပါ']
                        label = labels[i]
                        artifact_bodies[kind] = body
                    else:
                        kind, body, label = 'report', 'body-' + str(i), 'common item ' + str(i)
                    db.execute('INSERT INTO engineering_outputs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
                               ('bulk-' + str(i), project, version, kind, label, 'milestone', 'trial', '[]',
                                body, sha(body), '{}', '{"actor":"trial"}', '2026-01-01T00:00:00.000Z'))
                if count == 10:
                    body = '{"role":"FIT","source":"未验收"}\r\n'
                    db.execute('INSERT INTO engineering_outputs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
                               ('unaccepted', project, version, 'dataset', 'unaccepted-needle', 'screen-fit',
                                'trial', '[]', body, sha(body), '{}', None, '2026-01-01T00:00:00.000Z'))
                db.commit()
            finally:
                db.close()

        def search(term, scope=None, status=200):
            target = scope or {'projectId': consumer, 'versionId': consumer_version}
            started = time.perf_counter()
            result = api.request('GET', 'engineering', query={**target, 'search': term}, status=status)
            return result, (time.perf_counter() - started) * 1000

        def measure(count):
            samples = []
            for _ in range(8):
                result, elapsed = search('common')
                assert len(result['items']) == min(count, 50)
                assert result['more'] == (count > 50)
                assert result['limited'] is False
                samples.append(round(elapsed, 3))
            return {'count': count, 'samplesMs': samples,
                    'medianMs': round(statistics.median(samples), 3),
                    'minMs': min(samples), 'maxMs': max(samples),
                    'meanMs': round(statistics.mean(samples), 3)}

        password = str(uuid.uuid4())
        artifact_bodies = {}
        performance = []
        receipt = {'status': 'FAIL', 'platform': 'win32', 'pathCase': 'Chinese and spaces',
                   'timeouts': {'startLocalSeconds': 30, 'httpSeconds': 30}}
        try:
            built = execute(['node', 'scripts/v220/package/stage.mjs', str(app)])
            pin = json.loads(built.stdout.strip().splitlines()[-1])['pin']
            for module in MODULES:
                assert (app / 'apps/tally-host/src/elements/r108' / (module + '.mjs')).is_file(), module
            sqlite_probe = execute(['node', '--input-type=module', '-e',
                "import {DatabaseSync} from 'node:sqlite';const db=new DatabaseSync(':memory:');"
                "db.exec(\"CREATE VIRTUAL TABLE t USING fts5(x,tokenize='trigram')\");"
                "db.prepare('INSERT INTO t VALUES(?)').run('中文短 မင်္ဂလာပါ');"
                "console.log(JSON.stringify({cjk:db.prepare('SELECT count(*) n FROM t WHERE x MATCH ?').get('中文短').n,"
                "myanmar:db.prepare('SELECT count(*) n FROM t WHERE x MATCH ?').get('မင်္ဂလာပါ').n}));db.close()"])
            assert json.loads(sqlite_probe.stdout) == {'cjk': 1, 'myanmar': 1}

            acl(app, True)
            app_readonly = True
            assert_write_denied(app)
            start(init=True)
            login(first=True)
            assert api.request('GET', 'account/preferences') == {
                'language': None, 'background': 'system', 'agentConcurrency': 3}
            project = api.command('projects', 'createProject', {'kind': 'GLOBAL'}, {'name': '来源项目'})
            version = api.command('projects/' + project + '/versions', 'createVersion',
                                  {'kind': 'PROJECT', 'projectId': project, 'versionId': None}, {'canonicalVersion': 'v1'})
            consumer = api.command('projects', 'createProject', {'kind': 'GLOBAL'}, {'name': 'Consumer'})
            consumer_version = api.command('projects/' + consumer + '/versions', 'createVersion',
                                           {'kind': 'PROJECT', 'projectId': consumer, 'versionId': None}, {'canonicalVersion': 'v1'})
            assert api.request('POST', 'account/preferences', {
                'language': 'en', 'background': 'dark', 'agentConcurrency': 5,
                'token': 'preference-secret-must-not-persist'}) == {
                    'language': 'en', 'background': 'dark', 'agentConcurrency': 5}
            assert api.request('POST', 'account/preferences', {
                'language': 'zh-CN', 'background': 'light'}) == {
                    'language': 'zh-CN', 'background': 'light', 'agentConcurrency': 5}
            assert api.request('POST', 'account/preferences', {
                'language': 'en', 'background': 'dark', 'agentConcurrency': 5}) == {
                    'language': 'en', 'background': 'dark', 'agentConcurrency': 5}
            for invalid in [{'language': 'fr', 'background': 'dark'},
                            {'language': 'en', 'background': 'blue'},
                            {'language': 'en', 'background': 'dark', 'agentConcurrency': 0},
                            {'language': 'en', 'background': 'dark', 'agentConcurrency': 7}]:
                api.request('POST', 'account/preferences', invalid, status=422)
            assert 'token' not in api.request('GET', 'account/preferences')

            api.close()
            api = None
            ps('restart-local.ps1')
            api = Api(port)
            login()
            check_saved()
            stop()
            refused = ps('start-local.ps1', expected=2, init=True)
            assert 'REFUSED_INIT_REQUIRES_BRAND_NEW_DATA' in refused.stdout

            for count in [10, 100, 1000]:
                seed(count)
                start()
                login()
                check_saved()
                if count == 10:
                    expected_queries = {'中文短词': 'bulk-0', 'Cafe\u0301': 'bulk-0', 'readme': 'bulk-1',
                                        'မင်္ဂလာပါ': 'bulk-5', 'C++': 'bulk-2', '100%': 'bulk-2'}
                    for term, item_id in expected_queries.items():
                        result, _ = search(term)
                        assert [row['id'] for row in result['items']] == [item_id], term
                    result, _ = search(sha(artifact_bodies['dataset']))
                    assert [row['id'] for row in result['items']] == ['bulk-0']
                    result, _ = search('DATASET')
                    assert [row['id'] for row in result['items']] == ['bulk-0']
                    result, _ = search('no such output')
                    assert result['items'] == []
                    result, _ = search('unaccepted-needle')
                    assert result['items'] == []
                    result, _ = search('common', {'projectId': project, 'versionId': version})
                    assert result['items'] == []
                    for kind, body in artifact_bodies.items():
                        item_id = 'bulk-' + str(KINDS.index(kind))
                        query = {'projectId': project, 'versionId': version, 'manifest': item_id, 'sha': sha(body)}
                        first = api.request('GET', 'engineering', query=query)
                        second = api.request('GET', 'engineering', query=query)
                        assert first == second
                        manifest = first['manifest']
                        assert manifest['schema'] == 'domain-artifact/v2'
                        assert manifest['packageId'] == item_id
                        assert manifest['scope'] == {'projectId': project, 'versionId': version}
                        assert manifest['source']['kind'] == ('dataset' if kind == 'dataset' else 'document')
                        assert manifest['files'][0]['sha256'] == sha(body)
                        assert manifest['files'][0]['bytes'] == len(body.encode('utf-8'))
                        assert first['ref']['sha256'] == second['ref']['sha256']
                        if kind == 'model':
                            assert manifest['files'][0]['path'] == 'model.txt'
                            assert 'weight' not in json.dumps(manifest).lower()
                    api.request('GET', 'engineering', query={
                        'projectId': project, 'versionId': version, 'manifest': 'bulk-1', 'sha': '0' * 64}, status=409)
                    api.request('GET', 'engineering', query={
                        'projectId': consumer, 'versionId': consumer_version,
                        'manifest': 'bulk-1', 'sha': sha(artifact_bodies['report'])}, status=409)
                    api.request('GET', 'engineering', query={
                        'projectId': project, 'versionId': version,
                        'manifest': 'unaccepted', 'sha': sha('{"role":"FIT","source":"未验收"}\r\n')}, status=409)
                    before = api.request('GET', 'engineering', query={
                        'projectId': consumer, 'versionId': consumer_version})
                    search('common')
                    after = api.request('GET', 'engineering', query={
                        'projectId': consumer, 'versionId': consumer_version})
                    assert before['revision'] == after['revision'] == 0
                    assert after['links'] == []
                    api.request('POST', 'engineering', {
                        'projectId': consumer, 'versionId': consumer_version, 'revision': 0,
                        'action': 'configure', 'domains': ['engineering', 'data']})
                    api.request('POST', 'engineering', {
                        'projectId': consumer, 'versionId': consumer_version, 'revision': 1,
                        'action': 'link', 'source': project, 'sourceVersion': version,
                        'task': 'recipe', 'kind': 'dataset', 'id': 'unaccepted'}, status=409)
                    api.request('POST', 'engineering', {
                        'projectId': consumer, 'versionId': consumer_version, 'revision': 1,
                        'action': 'link', 'source': project, 'sourceVersion': version,
                        'task': 'recipe', 'kind': 'dataset', 'id': 'bulk-0'})
                performance.append(measure(count))
                if count == 1000:
                    before_files = filenames(data)
                    search('မင်္ဂလာပါ')
                    search('common')
                    assert filenames(data) == before_files
                    receipt['persistentSearchFiles'] = False
                stop()

            acl(data, True)
            data_readonly = True
            assert_write_denied(data)
            denied = ps('start-local.ps1', expected=1)
            assert 'START failed' in denied.stdout
            acl(data, False)
            data_readonly = False
            start()
            login()
            check_saved()
            result, _ = search('common')
            assert len(result['items']) == 50
            stop()
            acl(app, False)
            app_readonly = False
            receipt.update(status='PASS', modules=MODULES, nodeSqlite={'fts5': True, 'trigram': True},
                           installReadOnly=True, dataReadOnlyStartDenied=True, existingDataInitDenied=True,
                           restart=True, existingAccountAndProjects=True, preferencesPersisted=True,
                           searchFilesStable=True, artifactKinds=KINDS, performance=performance)
        except Exception as error:
            receipt['error'] = type(error).__name__ + ': ' + str(error)[:500]
            raise
        finally:
            try:
                stop()
            finally:
                if data_readonly:
                    acl(data, False)
                if app_readonly:
                    acl(app, False)
                if api:
                    api.close()
                (evidence / 'windows-receipt.json').write_text(
                    json.dumps(receipt, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
                (evidence / 'windows-commands.json').write_text(
                    json.dumps(log, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        print('R925_WINDOWS_NATIVE_MATRIX_PASS')
        print(json.dumps(performance, ensure_ascii=False))


if __name__ == '__main__':
    run()
