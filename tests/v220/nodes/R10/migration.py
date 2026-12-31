"""Real R9.2 to R10 staged-package migration and paired-backup rollback rehearsal."""
from pathlib import Path
import argparse, hashlib, http.client, json, os, queue, shutil, socket, sqlite3, subprocess, tempfile, threading, time, urllib.parse, uuid

ROOT = Path(__file__).resolve().parents[4]


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return str(sock.getsockname()[1])


def tree_hashes(path):
    return {str(p.relative_to(path)): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in path.rglob('*') if p.is_file()}


class Api:
    def __init__(self, port):
        self.origin = 'http://127.0.0.1:' + port
        self.port = port
        self.cookie = ''
        self.csrf = ''

    def request(self, method, path, body=None, query=None, status=200):
        if query:
            path += '?' + urllib.parse.urlencode(query)
        headers = {'Origin': self.origin, 'Cache-Control': 'no-cache'}
        if self.cookie:
            headers['Cookie'] = self.cookie
        if self.csrf:
            headers['X-CSRF-Token'] = self.csrf
        payload = None
        if body is not None:
            payload = json.dumps(body, ensure_ascii=False).encode('utf-8')
            headers['Content-Type'] = 'application/json'
        conn = http.client.HTTPConnection('127.0.0.1', int(self.port), timeout=30)
        try:
            conn.request(method, '/api/v1/' + path, payload, headers)
            response = conn.getresponse()
            raw = response.read()
            info = json.loads(raw) if raw else {}
            assert status is None or response.status == status, (method, path, response.status, info)
            cookie = response.getheader('set-cookie')
            if cookie:
                self.cookie = cookie.split(';')[0]
            if isinstance(info.get('session'), dict) and info['session'].get('csrfToken'):
                self.csrf = info['session']['csrfToken']
            return info if status is not None else {'status': response.status, 'body': info}
        finally:
            conn.close()

    def login(self, password, first=False):
        body = {'name': 'owner', 'password': password}
        if first:
            body['firstRun'] = True
        return self.request('POST', 'session', body)

    def command(self, path, action, scope, payload, revision=0):
        return self.request('POST', path, {'commandId': str(uuid.uuid4()), 'schemaVersion': 1,
            'expectedRevision': revision, 'action': action, 'scope': scope, 'payload': payload},
            status=202)['evidenceRefs'][0]

    def read(self, scope, **extra):
        return self.request('GET', 'engineering', query={
            'projectId': scope['projectId'], 'versionId': scope['versionId'], **extra})

    def write(self, scope, action, **body):
        current = self.read(scope)
        return self.request('POST', 'engineering', {
            'projectId': scope['projectId'], 'versionId': scope['versionId'],
            'revision': current['revision'], 'action': action, **body})


def run():
    parser = argparse.ArgumentParser()
    parser.add_argument('--r92-source', required=True)
    parser.add_argument('--evidence', required=True)
    args = parser.parse_args()
    r92_source = Path(args.r92_source).resolve()
    evidence = Path(args.evidence).resolve()
    evidence.mkdir(parents=True, exist_ok=True)
    password = str(uuid.uuid4())
    commands, checks = [], {}
    active = None
    receipt = {'status': 'FAIL', 'r92Baseline': 'dbb394b657009e29d714e0f9835e8d099d4af5a5',
               'checks': checks, 'isolatedCopiesOnly': True}

    def execute(argv, cwd, expected=0, timeout=240):
        result = subprocess.run([str(x) for x in argv], cwd=cwd, capture_output=True,
                                text=True, encoding='utf-8', errors='replace', timeout=timeout)
        entry = {'args': [str(x) for x in argv], 'cwd': str(cwd), 'exit': result.returncode,
                 'stdout': result.stdout, 'stderr': result.stderr}
        commands.append(entry)
        assert expected is None or result.returncode == expected, entry
        return result

    def stage(source, out):
        result = execute(['node', 'scripts/v220/package/stage.mjs', out], source)
        return json.loads(result.stdout.strip().splitlines()[-1])['pin']

    def start(source, out, data, pin, mode='open', expect_ready=True):
        nonlocal active
        port = free_port()
        proc = subprocess.Popen(['node', str(out / 'scripts/v220/package/start.mjs'), mode,
                                 str(data), port, pin], cwd=source, stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, encoding='utf-8', errors='replace')
        lines = queue.Queue()
        def read_first():
            lines.put(proc.stdout.readline())
        thread = threading.Thread(target=read_first, daemon=True)
        thread.start()
        try:
            first = lines.get(timeout=45)
        except queue.Empty:
            proc.kill()
            raise AssertionError('START_TIMEOUT')
        if not expect_ready:
            try:
                proc.stdin.close()
            except BrokenPipeError:
                pass
            proc.stdin = None
            out, err = proc.communicate(timeout=45)
            commands.append({'args': ['node', 'start.mjs', mode, str(data), port, '<PIN>'],
                             'cwd': str(source), 'exit': proc.returncode,
                             'stdout': first + out, 'stderr': err})
            assert proc.returncode != 0, (first, out, err)
            return {'refused': True, 'exit': proc.returncode, 'stdout': first + out, 'stderr': err}
        try:
            ready = json.loads(first)
            assert ready['origin'].endswith(':' + port), ready
        except Exception:
            out, err = proc.communicate(timeout=5)
            raise AssertionError({'first': first, 'stdout': out, 'stderr': err})
        commands.append({'args': ['node', 'start.mjs', mode, str(data), port, '<PIN>'],
                         'cwd': str(source), 'exit': None, 'ready': ready})
        active = (proc, first)
        return proc, port

    def stop():
        nonlocal active
        if active is None:
            return
        proc, first = active
        proc.stdin.close()
        proc.stdin = None
        out, err = proc.communicate(timeout=45)
        commands.append({'args': ['stop-via-stdin'], 'exit': proc.returncode,
                         'stdout': first + out, 'stderr': err})
        assert proc.returncode == 0, (proc.returncode, first + out, err)
        active = None

    def copy_pair(source_data, target_data):
        shutil.copytree(source_data, target_data)
        shutil.copytree(Path(str(source_data) + '.continuity'), Path(str(target_data) + '.continuity'))

    def task_operation(db_path):
        db = sqlite3.connect(db_path)
        try:
            rows = [json.loads(x[0]) for x in db.execute('SELECT body FROM dispatch_requests')]
            return next(x for x in rows if x.get('target', {}).get('key', {}).get('taskId') == 'D1')
        finally:
            db.close()

    try:
        with tempfile.TemporaryDirectory(prefix='r10-r92-migration-') as tmp:
            root = Path(tmp)
            prior = root / 'R9.2 安装'
            current = root / 'R10 安装'
            prior_pin = stage(r92_source, prior)
            current_pin = stage(ROOT, current)
            receipt['priorPin'] = prior_pin
            receipt['currentPin'] = current_pin
            original = root / '原始 R9.2 数据'
            proc, port = start(r92_source, prior, original, prior_pin, mode='init')
            api = Api(port)
            api.login(password, first=True)
            project = api.command('projects', 'createProject', {'kind': 'GLOBAL'}, {'name': 'R9.2 原始项目'})
            version = api.command('projects/' + project + '/versions', 'createVersion',
                {'kind': 'PROJECT', 'projectId': project, 'versionId': None}, {'canonicalVersion': 'v1'})
            scope = {'projectId': project, 'versionId': version}
            api.write(scope, 'configure', domains=['engineering', 'data'])
            api.write(scope, 'produce', task='report', label='r92-original', body='R9.2 original body')
            row = api.read(scope)['outputs'][0]
            api.write(scope, 'accept', id=row['id'], sha=row['sha'], reason='R9.2 original acceptance')
            original_read = api.read(scope)
            stop()

            task_key = {'projectId': project, 'versionId': version, 'phase': 'implementation', 'taskId': 'D1'}
            operation = {'target': {'kind': 'TASK', 'key': task_key}, 'state': 'FAILED'}
            db = sqlite3.connect(original / 'tally.sqlite')
            try:
                db.execute('INSERT INTO dispatch_requests VALUES(?,?,?,?,?)',
                           ['r92-task', 'r92-request', 'r92-command', 1, json.dumps(operation)])
                db.commit()
                migrations_before = [x[0] for x in db.execute('SELECT id FROM schema_migrations ORDER BY rowid')]
                output_before = db.execute('SELECT body,sha FROM engineering_outputs WHERE id=?', [row['id']]).fetchone()
            finally:
                db.close()
            assert 'extensions/1' not in migrations_before
            original_hashes = tree_hashes(original)
            continuity_hashes = tree_hashes(Path(str(original) + '.continuity'))

            backup = root / '升级前配对备份'
            copy_pair(original, backup)
            backup_hashes = tree_hashes(backup)
            upgrade = root / 'R10 升级副本'
            copy_pair(backup, upgrade)
            switched = execute(['node', ROOT / 'tests/v220/nodes/R10/cutover-helper.mjs',
                                prior, prior_pin, current, current_pin, upgrade], ROOT)
            receipt['cutover'] = json.loads(switched.stdout.strip().splitlines()[-1])
            checks['controlledGenerationSwitchFixtureOnly'] = True
            proc, port = start(ROOT, current, upgrade, current_pin)
            api = Api(port)
            api.login(password)
            upgraded_read = api.read(scope)
            assert upgraded_read['revision'] == original_read['revision']
            assert upgraded_read['domains'] == original_read['domains']
            assert upgraded_read['outputs'][0]['id'] == row['id']
            assert upgraded_read['outputs'][0]['sha'] == row['sha']
            versions = api.request('GET', 'projects/' + project + '/versions')['data']
            assert [x['versionId'] for x in versions] == [version]
            # A second writer on the same upgraded data must fail without clearing the first lock.
            second = start(ROOT, current, upgrade, current_pin, expect_ready=False)
            assert second['refused']
            stop()

            db = sqlite3.connect(upgrade / 'tally.sqlite')
            try:
                migrations_after = [x[0] for x in db.execute('SELECT id FROM schema_migrations ORDER BY rowid')]
                output_after = db.execute('SELECT body,sha FROM engineering_outputs WHERE id=?', [row['id']]).fetchone()
                tables = {x[0] for x in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            finally:
                db.close()
            assert migrations_after == migrations_before + ['extensions/1','extensions/2'], (migrations_before, migrations_after)
            assert migrations_after.count('extensions/1') == 1
            assert {'domain_plans', 'domain_lessons', 'domain_attempts'} <= tables
            assert output_after == output_before
            assert task_operation(upgrade / 'tally.sqlite') == operation
            checks['additiveMigrationOrderAndTaskKey'] = True
            checks['originalProjectVersionArtifactRetained'] = True
            checks['singleWriterDuringUpgrade'] = True

            # A cold reopen must be stable and must not repeat the migration.
            proc, port = start(ROOT, current, upgrade, current_pin)
            api = Api(port)
            api.login(password)
            assert api.read(scope)['outputs'][0]['sha'] == row['sha']
            stop()
            db = sqlite3.connect(upgrade / 'tally.sqlite')
            try:
                assert [x[0] for x in db.execute('SELECT id FROM schema_migrations ORDER BY rowid')] == migrations_after
            finally:
                db.close()
            checks['coldReopenNoRepeatedMigration'] = True

            # The old package must not silently accept a database containing the unknown migration.
            rejected = root / '旧包拒绝新库副本'
            copy_pair(upgrade, rejected)
            refused = start(r92_source, prior, rejected, prior_pin, expect_ready=False)
            receipt['oldPackageMigratedDataRefusal'] = {'exit': refused['exit'],
                'stderr': refused['stderr'][-1000:], 'stdout': refused['stdout'][-1000:]}
            checks['oldPackageRejectsMigratedCopy'] = True

            # Actual fallback uses the untouched paired pre-upgrade backup, never the migrated database.
            rollback = root / 'R9.2 回退副本'
            copy_pair(backup, rollback)
            proc, port = start(r92_source, prior, rollback, prior_pin)
            api = Api(port)
            api.login(password)
            rollback_read = api.read(scope)
            assert rollback_read['outputs'][0]['sha'] == row['sha']
            assert rollback_read['revision'] == original_read['revision']
            stop()
            assert task_operation(rollback / 'tally.sqlite') == operation
            checks['pairedBackupRollbackToR92'] = True
            assert tree_hashes(original) == original_hashes
            assert tree_hashes(Path(str(original) + '.continuity')) == continuity_hashes
            assert tree_hashes(backup) == backup_hashes
            checks['originalAndBackupByteStable'] = True
            receipt.update(status='PASS', projectId=project, versionId=version, taskKey=task_key,
                           migrationsBefore=migrations_before, migrationsAfter=migrations_after,
                           outputSha=row['sha'])
    except Exception as error:
        receipt['error'] = type(error).__name__ + ': ' + str(error)[:1000]
        raise
    finally:
        stop()
        receipt['commands'] = len(commands)
        (evidence / 'migration-receipt.json').write_text(
            json.dumps(receipt, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        (evidence / 'migration-commands.json').write_text(
            json.dumps(commands, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print('R10_R92_REAL_PACKAGE_MIGRATION_AND_ROLLBACK_PASS')
    print(json.dumps({'checks': len(checks), 'migrationsAdded': ['extensions/1','extensions/2']}, ensure_ascii=False))


if __name__ == '__main__':
    run()
