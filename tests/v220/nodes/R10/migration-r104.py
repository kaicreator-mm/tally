"""Real Windows staged-package R10.4 to current R10 migration and paired-backup rollback rehearsal."""
from pathlib import Path
from contextlib import closing
import argparse, hashlib, http.client, json, os, queue, shutil, socket, sqlite3, subprocess, sys, tempfile, threading, traceback, urllib.parse, uuid

ROOT = Path(__file__).resolve().parents[4]
R104_HEAD = '3256db6b136dc088b94525c0906b3066b5587975'
PASS_LINE = 'R10_4_TO_CURRENT_REAL_PACKAGE_MIGRATION_AND_ROLLBACK_PASS'
FAIL_LINE = 'R10_4_TO_CURRENT_REAL_PACKAGE_MIGRATION_FAIL'
D1_ROW_ID = 'r104-d1-task'
PROJECT_NAME = 'R10.4 原始软件项目'
ORIGINAL_BODY = 'R10.4 原始交付正文：保留锁定计划、候选与验收证据'
ORIGINAL_REASON = 'R10.4 原始验收通过'


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return str(sock.getsockname()[1])


def tree_hashes(path):
    return {str(p.relative_to(path)): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in path.rglob('*') if p.is_file()}


def sha256_file(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def continuity_dir(data):
    return Path(str(data) + '.continuity')


def copy_pair(source_data, target_data):
    assert not target_data.exists(), ('TARGET_EXISTS', str(target_data))
    assert source_data.is_dir() and continuity_dir(source_data).is_dir(), str(source_data)
    shutil.copytree(source_data, target_data)
    shutil.copytree(continuity_dir(source_data), continuity_dir(target_data))


def software_nodes(nodes):
    return [{'id': n['id'], 'phase': n['phase'], 'parents': n['parents']}
            for n in nodes if n['skill'].startswith('software.')]


def edges_of(sw):
    return sorted((n['id'], p) for n in sw for p in n['parents'])


def lock_versions(locks):
    return {l['id']: l['version'] for l in locks}


def close_stdin(proc):
    try:
        if proc.stdin is not None:
            proc.stdin.close()
    except (BrokenPipeError, OSError, ValueError):
        pass
    proc.stdin = None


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


def migrations_of(db_path):
    with closing(sqlite3.connect(str(db_path))) as db:
        return [x[0] for x in db.execute('SELECT id FROM schema_migrations ORDER BY rowid')]


def tables_of(db_path):
    with closing(sqlite3.connect(str(db_path))) as db:
        return {x[0] for x in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}


def task_operation(db_path):
    with closing(sqlite3.connect(str(db_path))) as db:
        rows = [json.loads(x[0]) for x in db.execute('SELECT body FROM dispatch_requests')]
    return next(x for x in rows if x.get('target', {}).get('key', {}).get('taskId') == 'D1')


def dispatch_dump(db_path):
    with closing(sqlite3.connect(str(db_path))) as db:
        return db.execute('SELECT id,attempt,operation,rev,body FROM dispatch_requests ORDER BY id').fetchall()


def generation_state(db_path):
    with closing(sqlite3.connect(str(db_path))) as db:
        row = db.execute('SELECT body FROM generation_history ORDER BY seq DESC LIMIT 1').fetchone()
    return json.loads(row[0]) if row else None


def find_output(read_body, output_id):
    return next(o for o in read_body['outputs'] if o['id'] == output_id)


def run():
    assert os.name == 'nt', 'WINDOWS_ONLY'
    parser = argparse.ArgumentParser()
    parser.add_argument('--r104-source', required=True)
    parser.add_argument('--evidence', required=True)
    parser.add_argument('--node', default=None)
    args = parser.parse_args()
    r104_source = Path(args.r104_source).resolve()
    evidence = Path(args.evidence).resolve()
    evidence.mkdir(parents=True, exist_ok=True)
    assert r104_source.is_dir() and r104_source != ROOT

    password = str(uuid.uuid4())
    commands, checks, http_rejections = [], {}, []
    active = None
    node_bin = None
    child_env = dict(os.environ)
    receipt = {'status': 'FAIL', 'platform': sys.platform, 'osName': os.name,
               'r104Baseline': R104_HEAD, 'r104Source': str(r104_source), 'candidateRoot': str(ROOT),
               'checks': checks, 'isolatedCopiesOnly': True, 'workRootRetainedNotDeleted': True,
               'neverDeletesOriginalOrBackupEvidence': True}
    receipt_path = evidence / 'migration-receipt.json'
    commands_path = evidence / 'migration-commands.json'

    def execute(argv, cwd, expected=0, timeout=240, env=None):
        run_env = dict(child_env)
        if env:
            run_env.update(env)
        result = subprocess.run([str(x) for x in argv], cwd=str(cwd), capture_output=True,
                                text=True, encoding='utf-8', errors='replace', timeout=timeout,
                                env=run_env)
        entry = {'args': [str(x) for x in argv], 'cwd': str(cwd), 'exit': result.returncode,
                 'stdout': result.stdout, 'stderr': result.stderr}
        commands.append(entry)
        assert expected is None or result.returncode == expected, {
            'args': entry['args'], 'exit': result.returncode,
            'stdoutTail': result.stdout[-1500:], 'stderrTail': result.stderr[-1500:]}
        return result

    def git_state(repo):
        head = execute(['git', 'rev-parse', 'HEAD'], repo).stdout.strip()
        porcelain = execute(['git', 'status', '--porcelain'], repo).stdout
        return head, porcelain

    def stage(source, out):
        result = execute([node_bin, 'scripts/v220/package/stage.mjs', out], source, timeout=600)
        return json.loads(result.stdout.strip().splitlines()[-1])['pin']

    def start(source, out, data, pin, mode='open', expect_ready=True):
        nonlocal active
        if expect_ready:
            assert active is None, 'NESTED_SERVER'
        port = free_port()
        argv = [str(node_bin), str(Path(out) / 'scripts/v220/package/start.mjs'), mode, str(data), port, pin]
        proc = subprocess.Popen(argv, cwd=str(source), stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, encoding='utf-8', errors='replace', env=dict(child_env))
        entry = {'args': argv, 'cwd': str(source), 'exit': None, 'stdout': '', 'stderr': ''}
        commands.append(entry)
        lines = queue.Queue()

        def read_first():
            lines.put(proc.stdout.readline())

        thread = threading.Thread(target=read_first, daemon=True)
        thread.start()
        try:
            first = lines.get(timeout=60)
        except queue.Empty:
            proc.kill()
            out_s, err_s = proc.communicate(timeout=30)
            entry.update(exit=proc.returncode, stdout=out_s, stderr=err_s, timedOut=True)
            raise AssertionError('START_TIMEOUT')
        if not expect_ready:
            close_stdin(proc)
            timed_out = False
            try:
                out_s, err_s = proc.communicate(timeout=60)
            except subprocess.TimeoutExpired:
                timed_out = True
                proc.kill()
                out_s, err_s = proc.communicate(timeout=30)
            entry.update(exit=proc.returncode, stdout=first + out_s, stderr=err_s, timedOut=timed_out)
            return {'refused': proc.returncode != 0 and not timed_out, 'exit': proc.returncode,
                    'stdout': first + out_s, 'stderr': err_s, 'timedOut': timed_out}
        if not first:
            out_s, err_s = proc.communicate(timeout=30)
            entry.update(exit=proc.returncode, stdout=first + out_s, stderr=err_s)
            raise AssertionError({'startExitedBeforeReady': True, 'exit': proc.returncode,
                                  'stdout': out_s[-1500:], 'stderr': err_s[-1500:]})
        try:
            ready = json.loads(first)
            assert ready['origin'].endswith(':' + port), ready
            assert ready.get('pin') == pin, ready
        except Exception:
            close_stdin(proc)
            proc.kill()
            out_s, err_s = proc.communicate(timeout=30)
            entry.update(exit=proc.returncode, stdout=first + out_s, stderr=err_s)
            raise AssertionError({'badReady': first, 'stdout': out_s[-1500:], 'stderr': err_s[-1500:]})
        entry['ready'] = ready
        active = (proc, first, entry)
        return proc, port

    def stop():
        nonlocal active
        if active is None:
            return None
        proc, first, entry = active
        active = None
        close_stdin(proc)
        try:
            out_s, err_s = proc.communicate(timeout=60)
        except subprocess.TimeoutExpired:
            proc.kill()
            out_s, err_s = proc.communicate(timeout=30)
            entry.update(exit=proc.returncode, stdout=first + out_s, stderr=err_s, stopTimedOut=True)
            raise AssertionError('STOP_TIMEOUT')
        entry.update(exit=proc.returncode, stdout=first + out_s, stderr=err_s, stoppedViaStdin=True)
        assert proc.returncode == 0, (proc.returncode, entry['stdout'][-1500:], entry['stderr'][-1500:])
        return proc.returncode

    def eng_post(api, scope, action, expected_status, **body):
        current = api.read(scope)
        result = api.request('POST', 'engineering', {
            'projectId': scope['projectId'], 'versionId': scope['versionId'],
            'revision': current['revision'], 'action': action, **body}, status=None)
        http_rejections.append({'action': action, 'expected': expected_status, 'status': result['status'],
                                'body': result['body']})
        assert result['status'] == expected_status, (action, result)
        return result

    def check_lock_versions(locks, expected_version):
        got = lock_versions(locks)
        assert got == {'engineering': expected_version, 'software': expected_version}, got

    def check_software_graph_preservation(new_nodes, old_nodes):
        old_sw, new_sw = software_nodes(old_nodes), software_nodes(new_nodes)
        assert len(old_sw) == 8 and len(new_sw) == 8, (len(old_sw), len(new_sw))
        old_by, new_by = {n['id']: n for n in old_sw}, {n['id']: n for n in new_sw}
        assert set(old_by) == set(new_by) == {'PRD', 'ARCH', 'D1', 'IT', 'Q1', 'Q2', 'Q3', 'QA'}
        assert old_by['IT']['phase'] == 'testing' and new_by['IT']['phase'] == 'implementation'
        for node_id, old_node in old_by.items():
            new_node = new_by[node_id]
            if node_id != 'IT':
                assert new_node['phase'] == old_node['phase'], (node_id, old_node, new_node)
            assert new_node['parents'] == old_node['parents'], (node_id, old_node, new_node)
        assert edges_of(old_sw) == edges_of(new_sw)
        return sorted(old_by)

    try:
        candidates = [args.node, shutil.which('node'),
                      str(Path(os.environ.get('APPDATA', '')) / 'fnm' / 'node-versions' / 'v24.21.0' / 'installation' / 'node.exe'),
                      str(Path.home() / 'AppData/Roaming/fnm/node-versions/v24.21.0/installation/node.exe')]
        for candidate in candidates:
            if not candidate or not Path(candidate).is_file():
                continue
            probe = execute([candidate, '-v'], ROOT, expected=None, timeout=30)
            if probe.returncode == 0 and probe.stdout.strip() == 'v24.21.0':
                node_bin = str(Path(candidate).resolve())
                break
        assert node_bin is not None, 'NODE_24_21_0_NOT_FOUND'
        child_env['PATH'] = str(Path(node_bin).parent) + os.pathsep + child_env.get('PATH', '')
        receipt['nodeVersion'] = 'v24.21.0'
        receipt['nodeExecutable'] = node_bin

        head, porcelain = git_state(r104_source)
        assert head == R104_HEAD and porcelain.strip() == '', (head, porcelain[:500])
        candidate_head, _ = git_state(ROOT)
        receipt['candidateHead'] = candidate_head
        checks['r104SourceExactHeadClean'] = True

        work_root = Path(os.path.realpath(tempfile.mkdtemp(prefix='r10-r104-migration-'))).resolve()
        receipt['workRoot'] = str(work_root)
        prior = work_root / 'R10.4 安装'
        current = work_root / '当前 安装'
        prior_pin = stage(r104_source, prior)
        current_pin = stage(ROOT, current)
        assert prior_pin != current_pin
        receipt['priorPin'] = prior_pin
        receipt['currentPin'] = current_pin
        checks['node24210StagedPackagesVerified'] = True

        # Create real R10.4 project/version and lock software.development 0.1.0 via preview + explicit pin.
        original = work_root / '原始 R10.4 数据'
        _, port = start(r104_source, prior, original, prior_pin, mode='init')
        api = Api(port)
        api.login(password, first=True)
        project = api.command('projects', 'createProject', {'kind': 'GLOBAL'}, {'name': PROJECT_NAME})
        version = api.command('projects/' + project + '/versions', 'createVersion',
            {'kind': 'PROJECT', 'projectId': project, 'versionId': None}, {'canonicalVersion': 'v1'})
        scope = {'projectId': project, 'versionId': version}
        projects_data = api.request('GET', 'projects')['data']
        assert any(p['projectId'] == project and p['name'] == PROJECT_NAME for p in projects_data)
        versions = api.request('GET', 'projects/' + project + '/versions')['data']
        assert [x['versionId'] for x in versions] == [version]
        checks['r104ProjectVersionCreated'] = True

        base_read = api.read(scope)
        rev_initial = base_read['revision']
        assert base_read['extension']['plan'] is None
        preview01 = api.read(scope, previewType='software.development')
        assert preview01['type'] == 'software.development'
        check_lock_versions(preview01['locks'], '0.1.0')
        assert next(n for n in preview01['nodes'] if n['id'] == 'IT')['phase'] == 'testing'
        eng_post(api, scope, 'pin', 422, type='software.development', facets=[],
                 digest=preview01['digest'], confirm=False)
        eng_post(api, scope, 'pin', 409, type='software.development', facets=[],
                 digest='0' * 64, confirm=True)
        after_neg_pin = api.read(scope)
        assert after_neg_pin['extension']['plan'] is None and after_neg_pin['revision'] == rev_initial

        api.write(scope, 'pin', type='software.development', facets=[],
                  digest=preview01['digest'], confirm=True)
        pinned01 = api.read(scope)
        assert pinned01['extension']['stale'] is False
        assert pinned01['extension']['plan']['digest'] == preview01['digest']
        assert pinned01['extension']['plan']['nodes']
        check_lock_versions(pinned01['extension']['plan']['locks'], '0.1.0')
        assert next(n for n in pinned01['extension']['plan']['nodes'] if n['id'] == 'IT')['phase'] == 'testing'
        original_plan_digest = preview01['digest']
        original_plan_nodes = pinned01['extension']['plan']['nodes']
        original_plan_locks = pinned01['extension']['plan']['locks']
        checks['software010PreviewAndExplicitPinOnly'] = True

        produced = api.write(scope, 'produce', task='report', label='r104-original', body=ORIGINAL_BODY)
        out_row = find_output(api.read(scope), produced['id'])
        assert out_row['sha'] == hashlib.sha256(ORIGINAL_BODY.encode('utf-8')).hexdigest()
        api.write(scope, 'accept', id=out_row['id'], sha=out_row['sha'], reason=ORIGINAL_REASON)
        original_read = api.read(scope)
        original_out = find_output(original_read, out_row['id'])
        assert original_out['review'] and original_out['sha'] == out_row['sha']
        review_obj = json.loads(original_out['review'])
        assert review_obj['sha'] == out_row['sha'] and review_obj['reason'] == ORIGINAL_REASON
        original_revision = original_read['revision']
        original_output_sha = original_out['sha']
        original_review = original_out['review']
        stop()

        # Complete D1 TaskKey (exact contract fields) in a terminal state so cutover and later unpin are allowed.
        task_key = {'projectId': project, 'versionId': version, 'phase': 'implementation', 'taskId': 'D1'}
        assert set(task_key) == {'projectId', 'versionId', 'phase', 'taskId'}
        parse_script = (
            "const {parseTaskKey}=await import(process.env.TASK_KEY_MODULE_URL);"
            "const r=parseTaskKey(JSON.parse(process.env.TASK_KEY_JSON));"
            "if(!r.ok){console.error(JSON.stringify(r));process.exit(1)}"
            "console.log(JSON.stringify(r.value));")
        parsed_key = execute([node_bin, '--input-type=module', '-e', parse_script], ROOT,
            env={'TASK_KEY_MODULE_URL': (prior / 'packages/tally-contracts/src/index.ts').as_uri(),
                 'TASK_KEY_JSON': json.dumps(task_key)})
        assert json.loads(parsed_key.stdout.strip()) == task_key
        operation = {'target': {'kind': 'TASK', 'key': task_key}, 'state': 'FAILED'}
        original_db = original / 'tally.sqlite'
        with closing(sqlite3.connect(str(original_db))) as db:
            dispatch_count_before = db.execute('SELECT COUNT(*) FROM dispatch_requests').fetchone()[0]
            db.execute('INSERT INTO dispatch_requests VALUES(?,?,?,?,?)',
                       [D1_ROW_ID, 'r104-d1-attempt', 'r104-d1-operation', 1,
                        json.dumps(operation, ensure_ascii=False)])
            db.commit()
        assert task_operation(original_db) == operation
        assert len(dispatch_dump(original_db)) == dispatch_count_before + 1
        dispatch_rows_before = dispatch_dump(original_db)

        migrations_before = migrations_of(original_db)
        assert 'extensions/1' in migrations_before and migrations_before.count('extensions/1') == 1
        assert 'extensions/2' not in migrations_before
        with closing(sqlite3.connect(str(original_db))) as db:
            output_db_before = db.execute(
                'SELECT body,sha,review,proof FROM engineering_outputs WHERE id=?', [out_row['id']]).fetchone()
            plan_rows_before = db.execute(
                'SELECT revision,plan FROM domain_plans WHERE project=? AND version=? ORDER BY revision',
                [project, version]).fetchall()
            profile_row_before = db.execute(
                'SELECT revision,domains,links FROM engineering_profiles WHERE project=? AND version=?',
                [project, version]).fetchone()
        assert output_db_before == (original_out['body'], original_output_sha, original_review, original_out['proof'])
        assert len(plan_rows_before) == 1 and plan_rows_before[0][0] < original_revision
        original_plan_revision = plan_rows_before[0][0]
        plan_json_before = plan_rows_before[0][1]
        assert json.loads(plan_json_before)['planDigest'] == original_plan_digest
        assert json.loads(plan_json_before)['nodes'] == original_plan_nodes
        assert profile_row_before is not None and profile_row_before[0] == original_revision
        assert generation_state(original_db)['build'] == prior_pin and generation_state(original_db)['mode'] == 'ACTIVE'

        original_hashes = tree_hashes(original)
        continuity_hashes = tree_hashes(continuity_dir(original))
        assert (original / 'tally.sqlite').is_file()
        assert (continuity_dir(original) / 'tally.continuity.json').is_file()
        checks['originalArtifactAcceptanceAndCompleteD1TaskKey'] = True

        # Untouched paired pre-upgrade backup of DATA and DATA.continuity (never opened by any package).
        backup = work_root / '升级前 配对备份'
        copy_pair(original, backup)
        backup_hashes = tree_hashes(backup)
        backup_continuity_hashes = tree_hashes(continuity_dir(backup))
        assert backup_hashes == original_hashes and backup_continuity_hashes == continuity_hashes
        checks['pairedBackupOfDataAndContinuity'] = True
        receipt.update(projectId=project, versionId=version, taskKey=task_key,
                       migrationsBefore=migrations_before, originalPlanDigest=original_plan_digest,
                       originalPlanNodes=original_plan_nodes, originalPlanLocks=original_plan_locks,
                       originalRevision=original_revision, originalPlanRevision=original_plan_revision,
                       originalOutputSha=original_output_sha)

        # Direct current open on an isolated pre-switch copy must be FENCED and apply nothing.
        pre_switch = work_root / '未切换直开副本'
        copy_pair(backup, pre_switch)
        pre_db = pre_switch / 'tally.sqlite'
        pre_ev = continuity_dir(pre_switch) / 'tally.continuity.json'
        with closing(sqlite3.connect(str(pre_db))) as db:
            store_rev_before_open = db.execute('SELECT revision FROM store_state').fetchone()[0]
        migs_before_open = migrations_of(pre_db)
        tables_before_open = tables_of(pre_db)
        assert migs_before_open == migrations_before
        pre_ev_before_open = tree_hashes(continuity_dir(pre_switch))
        db_sha_before_open = sha256_file(pre_db)
        ev_sha_before_open = sha256_file(pre_ev)

        refused = start(ROOT, current, pre_switch, current_pin, mode='open', expect_ready=False)
        migs_after_open = migrations_of(pre_db)
        tables_after_open = tables_of(pre_db)
        gen_after_open = generation_state(pre_db)
        with closing(sqlite3.connect(str(pre_db))) as db:
            store_rev_after_open = db.execute('SELECT revision FROM store_state').fetchone()[0]
        db_sha_after_open = sha256_file(pre_db)
        ev_sha_after_open = sha256_file(pre_ev)
        pre_ev_after_open = tree_hashes(continuity_dir(pre_switch))
        pre_switch_evidence = {
            'path': str(pre_switch), 'exit': refused['exit'], 'timedOut': refused['timedOut'],
            'migrationsBefore': migs_before_open, 'migrationsAfterAttempt': migs_after_open,
            'migrationsAddedByFailedOpen': [m for m in migs_after_open if m not in migs_before_open],
            'generalHistoryBefore': 'general_history' in tables_before_open,
            'generalHistoryAfterAttempt': 'general_history' in tables_after_open,
            'storeRevisionBefore': store_rev_before_open, 'storeRevisionAfterAttempt': store_rev_after_open,
            'generationStateAfterAttempt': gen_after_open,
            'databaseSha256Before': db_sha_before_open, 'databaseSha256AfterAttempt': db_sha_after_open,
            'continuityEvidenceSha256Before': ev_sha_before_open,
            'continuityEvidenceSha256AfterAttempt': ev_sha_after_open,
            'continuityTreeUnchanged': pre_ev_after_open == pre_ev_before_open,
            'databaseUnchanged': db_sha_after_open == db_sha_before_open and migs_after_open == migs_before_open,
            'taskKeyUnchanged': task_operation(pre_db) == operation,
            'stdoutTail': refused['stdout'][-1500:], 'stderrTail': refused['stderr'][-1500:]}
        receipt['preSwitchDirectCurrentOpen'] = pre_switch_evidence

        assert refused['refused'] and refused['exit'] is not None and refused['exit'] != 0
        assert not refused['timedOut']
        assert 'FENCED' in (refused['stdout'] + refused['stderr']), refused['stderr'][-500:]
        checks['directCurrentOpenPreSwitchFencedNonzeroExit'] = True
        try:
            assert migs_after_open == migrations_before, ('SILENT_MIGRATION_IDS', migs_before_open, migs_after_open)
            assert 'general_history' not in tables_after_open, 'SILENT_GENERAL_HISTORY_TABLE'
            assert store_rev_after_open == store_rev_before_open, ('SILENT_STORE_REVISION_CHANGE', store_rev_before_open, store_rev_after_open)
            assert gen_after_open['build'] == prior_pin and gen_after_open['mode'] == 'ACTIVE'
            assert db_sha_after_open == db_sha_before_open, 'SILENT_DATABASE_BYTES_CHANGED'
            assert ev_sha_after_open == ev_sha_before_open and pre_ev_after_open == pre_ev_before_open, 'SILENT_CONTINUITY_EVIDENCE_CHANGED'
            assert task_operation(pre_db) == operation
        except AssertionError as defect_error:
            checks['directCurrentOpenPreSwitchNoSilentMigration'] = False
            receipt.setdefault('defects', []).append({
                'id': 'DIRECT_CURRENT_OPEN_MIGRATES_PRE_SWITCH_COPY_BEFORE_FENCE',
                'summary': 'Current start.mjs open exited nonzero with FENCED after openKnown already committed missing '
                           'migrations (extensions/2) and continuity evidence on an unswitched R10.4 copy; the verifier-runs/1 '
                           'guard in start.mjs does not run because verifier-runs/1 is already applied on R10.4.',
                'assertion': str(defect_error), 'evidence': pre_switch_evidence})
            raise
        checks['directCurrentOpenPreSwitchNoSilentMigration'] = True

        # Controlled fixture-only generation switch on a different copy.
        upgrade = work_root / '受控切换升级副本'
        assert upgrade != pre_switch
        copy_pair(backup, upgrade)
        switched = execute([node_bin,
                            ROOT / 'tests/v220/nodes/R10/cutover-helper.mjs',
                            prior, prior_pin, current, current_pin, upgrade], ROOT, timeout=300)
        cutover_info = json.loads(switched.stdout.strip().splitlines()[-1])
        assert cutover_info['cutover'] == 'FIXTURE_ONLY'
        assert cutover_info['priorPin'] == prior_pin and cutover_info['nextPin'] == current_pin
        assert cutover_info['active'] == 'ACTIVE' and cutover_info['generation'] == 2
        receipt['cutover'] = cutover_info
        receipt['migrationsAfterCutover'] = migrations_of(upgrade / 'tally.sqlite')
        checks['controlledFixtureOnlyCutoverSwitch'] = True

        # Open with current package: additive migration and preservation checks, plus second writer refusal.
        proc, port = start(ROOT, current, upgrade, current_pin)
        api = Api(port)
        api.login(password)
        upgraded_read = api.read(scope)
        assert upgraded_read['revision'] == original_revision
        assert upgraded_read['domains'] == original_read['domains']
        assert upgraded_read['extension']['stale'] is False
        assert upgraded_read['extension']['plan']['digest'] == original_plan_digest
        assert upgraded_read['extension']['plan']['nodes'] == original_plan_nodes
        assert upgraded_read['extension']['plan']['locks'] == original_plan_locks
        assert next(n for n in upgraded_read['extension']['plan']['nodes'] if n['id'] == 'IT')['phase'] == 'testing'
        projects_up = api.request('GET', 'projects')['data']
        assert any(p['projectId'] == project and p['name'] == PROJECT_NAME for p in projects_up)
        versions_up = api.request('GET', 'projects/' + project + '/versions')['data']
        assert [x['versionId'] for x in versions_up] == [version]
        up_out = find_output(upgraded_read, out_row['id'])
        assert up_out['sha'] == original_output_sha and up_out['body'] == original_out['body']
        assert up_out['review'] == original_review

        writer_lock = upgrade / 'writer.lock'
        assert writer_lock.is_file() and writer_lock.read_text(encoding='utf-8').strip() == str(proc.pid)
        second = start(ROOT, current, upgrade, current_pin, mode='open', expect_ready=False)
        receipt['secondWriterRefusal'] = {'exit': second['exit'],
            'stdoutTail': second['stdout'][-1000:], 'stderrTail': second['stderr'][-1000:]}
        assert second['refused'] and second['exit'] is not None and second['exit'] != 0
        assert 'EEXIST' in (second['stdout'] + second['stderr']), second['stderr'][-500:]
        assert writer_lock.read_text(encoding='utf-8').strip() == str(proc.pid)
        still_ok = api.read(scope)
        assert still_ok['extension']['plan']['digest'] == original_plan_digest
        assert still_ok['revision'] == original_revision
        checks['secondWriterRefusedWhileFirstWriterAlive'] = True
        stop()

        upgrade_db = upgrade / 'tally.sqlite'
        migrations_after = migrations_of(upgrade_db)
        assert migrations_after == migrations_before + ['extensions/2'], (migrations_before, migrations_after)
        assert migrations_after.count('extensions/1') == 1
        assert migrations_after.index('extensions/1') == migrations_before.index('extensions/1')
        assert 'general_history' in tables_of(upgrade_db)
        with closing(sqlite3.connect(str(upgrade_db))) as db:
            general_cols = [r[1] for r in db.execute('PRAGMA table_info(general_history)')]
            general_count_s1 = db.execute('SELECT COUNT(*) FROM general_history').fetchone()[0]
            output_db_after = db.execute(
                'SELECT body,sha,review,proof FROM engineering_outputs WHERE id=?', [out_row['id']]).fetchone()
            plan_rows_s1 = db.execute(
                'SELECT revision,plan FROM domain_plans WHERE project=? AND version=? ORDER BY revision',
                [project, version]).fetchall()
            profile_row_s1 = db.execute(
                'SELECT revision,domains,links FROM engineering_profiles WHERE project=? AND version=?',
                [project, version]).fetchone()
        assert general_cols == ['project', 'version', 'pin', 'revision', 'journal'], general_cols
        assert output_db_after == output_db_before
        assert plan_rows_s1 == plan_rows_before
        assert profile_row_s1 == profile_row_before
        assert task_operation(upgrade_db) == operation and dispatch_dump(upgrade_db) == dispatch_rows_before
        assert generation_state(upgrade_db)['build'] == current_pin and generation_state(upgrade_db)['mode'] == 'ACTIVE'
        receipt['migrationsAfter'] = migrations_after
        checks['additiveMigrationExtensions2AndGeneralHistory'] = True
        checks['currentOpenPreservesProjectArtifactApprovalPlanAndTaskKey'] = True

        # Cold restart must not repeat migration or mutate plan/profile state.
        _, port = start(ROOT, current, upgrade, current_pin)
        api = Api(port)
        api.login(password)
        cold_read = api.read(scope)
        assert cold_read['revision'] == original_revision
        assert cold_read['extension']['plan']['digest'] == original_plan_digest
        assert cold_read['extension']['plan']['nodes'] == original_plan_nodes
        assert find_output(cold_read, out_row['id'])['sha'] == original_output_sha
        assert find_output(cold_read, out_row['id'])['review'] == original_review
        stop()
        assert migrations_of(upgrade_db) == migrations_after
        assert 'general_history' in tables_of(upgrade_db)
        with closing(sqlite3.connect(str(upgrade_db))) as db:
            general_count_s2 = db.execute('SELECT COUNT(*) FROM general_history').fetchone()[0]
            plan_rows_s2 = db.execute(
                'SELECT revision,plan FROM domain_plans WHERE project=? AND version=? ORDER BY revision',
                [project, version]).fetchall()
            profile_row_s2 = db.execute(
                'SELECT revision,domains,links FROM engineering_profiles WHERE project=? AND version=?',
                [project, version]).fetchone()
        assert general_count_s2 == general_count_s1
        assert plan_rows_s2 == plan_rows_s1 and profile_row_s2 == profile_row_s1
        assert task_operation(upgrade_db) == operation and dispatch_dump(upgrade_db) == dispatch_rows_before
        checks['coldRestartDoesNotRepeatMigration'] = True

        # Explicit unpin and preview/pin software 0.2.0: revision changes only via these explicit actions.
        _, port = start(ROOT, current, upgrade, current_pin)
        api = Api(port)
        api.login(password)
        revision_trace = [('originalR104', original_revision), ('afterMigrationOpen', upgraded_read['revision']),
                          ('afterColdReopen', cold_read['revision'])]
        p02_preview = api.read(scope, previewType='software.development')
        assert p02_preview['type'] == 'software.development'
        check_lock_versions(p02_preview['locks'], '0.2.0')
        check_software_graph_preservation(p02_preview['nodes'], original_plan_nodes)
        mid_read = api.read(scope)
        assert mid_read['revision'] == original_revision
        assert mid_read['extension']['plan']['digest'] == original_plan_digest
        revision_trace.append(('afterPreview020', mid_read['revision']))
        checks['software020PreviewChangesItOnlyAndPreservesSevenNodesAndEdges'] = True

        eng_post(api, scope, 'pin', 422, type='software.development', facets=[],
                 digest=p02_preview['digest'], confirm=False)
        eng_post(api, scope, 'pin', 409, type='software.development', facets=[],
                 digest='0' * 64, confirm=True)
        eng_post(api, scope, 'unpin', 409, digest=original_plan_digest, confirm=False)
        eng_post(api, scope, 'unpin', 409, digest='0' * 64, confirm=True)
        after_rejected = api.read(scope)
        assert after_rejected['revision'] == original_revision
        assert after_rejected['extension']['plan']['digest'] == original_plan_digest
        revision_trace.append(('afterRejectedMutations', after_rejected['revision']))

        unpinned = api.write(scope, 'unpin', digest=original_plan_digest, confirm=True)
        assert unpinned['revision'] == original_revision + 1
        after_unpin = api.read(scope)
        assert after_unpin['revision'] == original_revision + 1 and after_unpin['extension']['plan'] is None
        revision_trace.append(('afterExplicitUnpin', after_unpin['revision']))

        p02_unpinned_preview = api.read(scope, previewType='software.development')
        assert p02_unpinned_preview['digest'] == p02_preview['digest']
        eng_post(api, scope, 'pin', 409, type='software.development', facets=[],
                 digest='0' * 64, confirm=True)
        after_prev_neg = api.read(scope)
        assert after_prev_neg['revision'] == original_revision + 1 and after_prev_neg['extension']['plan'] is None
        revision_trace.append(('afterPreviewAfterUnpinAndRejectedPin', after_prev_neg['revision']))

        pinned02_resp = api.write(scope, 'pin', type='software.development', facets=[],
                                  digest=p02_unpinned_preview['digest'], confirm=True)
        assert pinned02_resp['revision'] == original_revision + 2
        after02 = api.read(scope)
        assert after02['revision'] == original_revision + 2
        assert after02['extension']['stale'] is False
        assert after02['extension']['plan']['digest'] == p02_unpinned_preview['digest'] != original_plan_digest
        check_lock_versions(after02['extension']['plan']['locks'], '0.2.0')
        check_software_graph_preservation(after02['extension']['plan']['nodes'], original_plan_nodes)
        assert next(n for n in after02['extension']['plan']['nodes'] if n['id'] == 'IT')['phase'] == 'implementation'
        out02 = find_output(after02, out_row['id'])
        assert out02['sha'] == original_output_sha and out02['review'] == original_review
        revision_trace.append(('afterExplicitPin020', after02['revision']))

        expected_revs = [original_revision, original_revision, original_revision, original_revision,
                         original_revision, original_revision + 1, original_revision + 1, original_revision + 2]
        assert [r for _, r in revision_trace] == expected_revs, revision_trace

        history = api.read(scope, history='plans')['items']
        assert len(history) == 3, history
        assert [h['revision'] for h in history] == [original_revision + 2, original_revision + 1, original_plan_revision]
        assert history[0]['digest'] == p02_unpinned_preview['digest']
        assert history[1]['digest'] is None and history[1]['type'] is None
        assert history[2]['digest'] == original_plan_digest and history[2]['type'] == 'software.development'
        check_lock_versions(history[2]['locks'], '0.1.0')
        checks['oldPlanRetainedInHistory'] = True
        stop()

        assert migrations_of(upgrade_db) == migrations_after
        with closing(sqlite3.connect(str(upgrade_db))) as db:
            plan_rows_final = db.execute(
                'SELECT revision,plan FROM domain_plans WHERE project=? AND version=? ORDER BY revision',
                [project, version]).fetchall()
            output_db_final = db.execute(
                'SELECT body,sha,review,proof FROM engineering_outputs WHERE id=?', [out_row['id']]).fetchone()
        assert len(plan_rows_final) == 3
        by_rev = {r[0]: r[1] for r in plan_rows_final}
        assert by_rev[original_plan_revision] == plan_json_before
        assert json.loads(by_rev[original_revision + 1]) is None
        assert json.loads(by_rev[original_revision + 2])['planDigest'] == p02_unpinned_preview['digest']
        assert json.loads(by_rev[original_plan_revision])['nodes'] == original_plan_nodes
        assert output_db_final == output_db_before
        assert task_operation(upgrade_db) == operation and dispatch_dump(upgrade_db) == dispatch_rows_before
        receipt['upgradedPlanDigest020'] = p02_unpinned_preview['digest']
        receipt['revisionTrace'] = [{'step': label, 'revision': rev} for label, rev in revision_trace]
        receipt['softwareGraph020'] = software_nodes(after02['extension']['plan']['nodes'])
        checks['explicitUnpinAndPin020RevisionOnlyViaExplicitActions'] = True

        # Roll back using a fresh copy of the untouched paired pre-upgrade backup opened by R10.4.
        rollback = work_root / 'R10.4 回滚副本'
        assert not rollback.exists()
        copy_pair(backup, rollback)
        assert tree_hashes(rollback) == original_hashes
        _, port = start(r104_source, prior, rollback, prior_pin, mode='open')
        api = Api(port)
        api.login(password)
        rb_read = api.read(scope)
        assert rb_read['revision'] == original_revision and rb_read['domains'] == original_read['domains']
        assert rb_read['extension']['stale'] is False
        assert rb_read['extension']['plan']['digest'] == original_plan_digest
        assert rb_read['extension']['plan']['nodes'] == original_plan_nodes
        assert rb_read['extension']['plan']['locks'] == original_plan_locks
        assert next(n for n in rb_read['extension']['plan']['nodes'] if n['id'] == 'IT')['phase'] == 'testing'
        rb_out = find_output(rb_read, out_row['id'])
        assert rb_out['sha'] == original_output_sha and rb_out['body'] == original_out['body']
        assert rb_out['review'] == original_review
        rb_versions = api.request('GET', 'projects/' + project + '/versions')['data']
        assert [x['versionId'] for x in rb_versions] == [version]
        stop()
        rollback_db = rollback / 'tally.sqlite'
        assert migrations_of(rollback_db) == migrations_before
        assert 'general_history' not in tables_of(rollback_db)
        assert task_operation(rollback_db) == operation and dispatch_dump(rollback_db) == dispatch_rows_before
        with closing(sqlite3.connect(str(rollback_db))) as db:
            rb_plans = db.execute(
                'SELECT revision,plan FROM domain_plans WHERE project=? AND version=? ORDER BY revision',
                [project, version]).fetchall()
            rb_output = db.execute(
                'SELECT body,sha,review,proof FROM engineering_outputs WHERE id=?', [out_row['id']]).fetchone()
            rb_profile = db.execute(
                'SELECT revision,domains,links FROM engineering_profiles WHERE project=? AND version=?',
                [project, version]).fetchone()
        assert rb_plans == plan_rows_before and rb_output == output_db_before and rb_profile == profile_row_before
        checks['rollbackToR104FromPairedBackupRestoresDataPlanTaskKey'] = True

        # Original and paired backup (DATA and DATA.continuity) remain byte-identical and retained.
        assert tree_hashes(original) == original_hashes
        assert tree_hashes(continuity_dir(original)) == continuity_hashes
        assert tree_hashes(backup) == backup_hashes
        assert tree_hashes(continuity_dir(backup)) == backup_continuity_hashes
        assert backup_hashes == original_hashes and backup_continuity_hashes == continuity_hashes
        for kept in [original / 'tally.sqlite', continuity_dir(original) / 'tally.continuity.json',
                     backup / 'tally.sqlite', continuity_dir(backup) / 'tally.continuity.json']:
            assert kept.is_file(), str(kept)
        checks['originalAndBackupDataContinuityByteUnchangedAndRetained'] = True

        end_head, end_porcelain = git_state(r104_source)
        assert end_head == R104_HEAD and end_porcelain.strip() == '', (end_head, end_porcelain[:500])
        checks['r104SourceReadOnlyCleanAtEnd'] = True
        receipt.update(status='PASS', passLine=PASS_LINE)
    except Exception as error:
        receipt['status'] = 'FAIL'
        receipt['error'] = type(error).__name__ + ': ' + str(error)[:2000]
        receipt['traceback'] = traceback.format_exc()
    finally:
        try:
            stop()
        except Exception as stop_error:
            receipt['status'] = 'FAIL'
            receipt['stopError'] = type(stop_error).__name__ + ': ' + str(stop_error)[:1000]
        try:
            exit_head, exit_porcelain = git_state(r104_source)
            receipt['r104SourceHeadAtExit'] = exit_head
            receipt['r104SourceCleanAtExit'] = exit_head == R104_HEAD and exit_porcelain.strip() == ''
        except Exception as git_error:
            receipt['r104SourceGitCheckError'] = type(git_error).__name__ + ': ' + str(git_error)[:500]
        receipt['commandCount'] = len(commands)
        receipt['commandExits'] = [{'args': c['args'], 'exit': c['exit']} for c in commands]
        receipt['checkCount'] = len(checks)
        receipt['checksPassed'] = sum(1 for v in checks.values() if v)
        receipt['failedChecks'] = [k for k, v in checks.items() if not v]
        receipt['httpRejections'] = http_rejections
        receipt_path.write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        commands_path.write_text(json.dumps(commands, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

    if receipt['status'] != 'PASS':
        print(receipt.get('traceback', receipt.get('error', '')), file=sys.stderr)
        print(FAIL_LINE, file=sys.stderr)
        print(json.dumps({'status': 'FAIL', 'checksPassedSoFar': receipt['checksPassed'],
                          'failedChecks': receipt['failedChecks'],
                          'error': receipt.get('error'), 'receipt': str(receipt_path)}, ensure_ascii=False),
              file=sys.stderr)
        sys.exit(1)
    print(json.dumps({'status': 'PASS', 'checks': receipt['checksPassed'], 'commandCount': len(commands),
                      'migrationsAdded': ['extensions/2'],
                      'originalPlanDigest': receipt['originalPlanDigest'],
                      'planDigest020': receipt['upgradedPlanDigest020'],
                      'workRoot': receipt['workRoot']}, ensure_ascii=False))
    print(PASS_LINE)


if __name__ == '__main__':
    run()
