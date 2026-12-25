// R8.1 C09 external JSON CLI (status, preview, handoff, receipt, next) over the authenticated local Host.
// - Spawns no daemon, writes no database directly and never runs shell/apply/dispatch/restore.
// - stdout carries exactly ONE JSON document (the Host result on success, or {ok:false,error} on failure).
// - Credentials are accepted ONLY via environment (TALLY_SESSION_COOKIE or TALLY_USERNAME/TALLY_PASSWORD,
//   optional TALLY_CSRF_TOKEN). Credential flags in argv are refused without echoing their values.
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {
  createContinuityHostClient, ContinuityClientError, serializeClientError,
} from '../../../apps/tally-host/src/continuity/client/http.ts'

const ALLOWED_COMMANDS = ['status', 'preview', 'handoff', 'receipt', 'next']

const CREDENTIAL_FLAG_NAMES = new Set([
  'password', 'passwd', 'pass', 'token', 'access-token', 'accesstoken', 'auth-token', 'authtoken',
  'refresh-token', 'secret', 'client-secret', 'clientsecret', 'api-key', 'apikey', 'key',
  'cookie', 'cookies', 'session', 'session-cookie', 'sessioncookie', 'session-token', 'sessiontoken',
  'csrf', 'csrf-token', 'csrftoken', 'authorization', 'credential', 'credentials',
  'github-token', 'gh-token', 'private-key', 'privatekey',
])

// Boolean flags vs value flags. Every flag maps to a canonical field name; no secret flag exists.
const BOOLEAN_FLAGS = new Map([
  ['--read', 'read'], ['--existing', 'read'], ['--create', 'create'],
  ['--clues', 'clues'], ['--list-clues', 'clues'],
  ['--no-github', 'noGithub'], ['--no-local', 'noLocal'],
  ['--stdin', 'stdin'], ['--help', 'help'], ['-h', 'help'], ['--json', 'json'],
])

const VALUE_FLAGS = new Map([
  ['--url', 'origin'], ['--origin', 'origin'], ['--host', 'origin'], ['--base-url', 'origin'],
  ['--timeout-ms', 'timeoutMs'], ['--timeout', 'timeoutMs'],
  ['--input', 'inputJson'], ['--input-file', 'inputFile'], ['--file', 'inputFile'],
  ['--project-id', 'projectId'], ['--project', 'projectId'],
  ['--version-id', 'versionId'], ['--version', 'versionId'],
  ['--repo-id', 'repoId'], ['--repo', 'repoId'], ['--ref', 'ref'],
  ['--binding-revision', 'bindingRevision'],
  ['--task-key', 'taskKeyJson'], ['--task-id', 'taskId'], ['--phase', 'phase'],
  ['--mode', 'mode'], ['--lang', 'lang'], ['--request-id', 'requestId'],
  ['--revision', 'revision'], ['--expected-revision', 'expectedRevision'],
  ['--sources', 'sourcesJson'], ['--source', 'sourceJson'],
  ['--local', 'localJson'], ['--local-alias', 'localAlias'], ['--root-ref', 'rootRef'],
  ['--github', 'githubArg'], ['--decisions', 'decisionsJson'], ['--repository', 'repository'],
  ['--handoff-id', 'handoffId'],
  ['--text', 'text'], ['--report', 'report'], ['--receipt-url', 'receiptUrl'], ['--urls', 'urlsJson'],
  ['--branch', 'branch'], ['--commit', 'commit'], ['--pr', 'pr'], ['--issue', 'issue'], ['--comment', 'comment'],
  ['--lookup', 'lookup'], ['--apply-receipt', 'lookup'],
  ['--intent', 'intent'], ['--intent-json', 'intentJson'], ['--candidate-versions', 'candidateVersions'], ['--entry', 'entry'],
])

export class CliUsageError extends Error {
  constructor(code, path) {
    super(code)
    this.name = 'CliUsageError'
    this.code = code
    this.path = path
  }
}

function isCredentialFlagName(rawName) {
  const lower = rawName.toLowerCase()
  return CREDENTIAL_FLAG_NAMES.has(lower)
}

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

export function parseCliArgv(argv) {
  const flags = {}
  const positionals = []

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (typeof arg !== 'string') throw new CliUsageError('INVALID_ARGUMENT')
    if (arg === '--') {
      for (let j = i + 1; j < argv.length; j++) positionals.push(argv[j])
      break
    }
    if (arg.startsWith('--') || arg === '-h') {
      const eq = arg.indexOf('=')
      const name = eq > 0 ? arg.slice(0, eq) : arg
      if (name.startsWith('--') && isCredentialFlagName(name.slice(2))) {
        throw new CliUsageError('CREDENTIAL_IN_ARGV')
      }
      if (BOOLEAN_FLAGS.has(name)) {
        if (eq > 0) throw new CliUsageError('INVALID_ARGUMENT')
        const key = BOOLEAN_FLAGS.get(name)
        if (flags[key] !== undefined) throw new CliUsageError('INVALID_ARGUMENT')
        flags[key] = true
        continue
      }
      if (!VALUE_FLAGS.has(name)) throw new CliUsageError('INVALID_ARGUMENT')
      const key = VALUE_FLAGS.get(name)
      if (flags[key] !== undefined) throw new CliUsageError('INVALID_ARGUMENT')
      let value
      if (eq > 0) value = arg.slice(eq + 1)
      else {
        value = argv[i + 1]
        // Never consume a credential-looking token as another flag's value without validating.
        if (value === undefined) throw new CliUsageError('INVALID_ARGUMENT')
        i++
      }
      if (value.startsWith('--') && eq < 0) {
        // Missing value: do not leak the next token.
        const nextName = value.split('=')[0]
        if (nextName.startsWith('--') && isCredentialFlagName(nextName.slice(2))) {
          throw new CliUsageError('CREDENTIAL_IN_ARGV')
        }
        throw new CliUsageError('INVALID_ARGUMENT')
      }
      flags[key] = value
      continue
    }
    // Any bare positional that looks like a credential assignment (tally_session=..., password=...) is refused without echo.
    if (/^(?:tally_session|password|token|cookie|csrf)\s*=/i.test(arg)) {
      throw new CliUsageError('CREDENTIAL_IN_ARGV')
    }
    positionals.push(arg)
  }

  if (flags.help) return {help: true, flags, command: null}

  const command = positionals.length > 0 ? positionals[0] : null
  if (positionals.length > 2 || (positionals.length === 2 && !positionals[1].trim().startsWith('{'))) {
    throw new CliUsageError('INVALID_ARGUMENT', 'positional')
  }
  if (positionals.length === 2) flags.positionalJson = positionals[1]
  if (!command) throw new CliUsageError('INVALID_COMMAND')
  if (!ALLOWED_COMMANDS.includes(command)) throw new CliUsageError('INVALID_COMMAND')

  return {help: false, flags, command}
}

function parseStrictJson(text, what) {
  if (typeof text !== 'string') throw new CliUsageError('INVALID_JSON_INPUT', what)
  try { return JSON.parse(text) } catch { throw new CliUsageError('INVALID_JSON_INPUT', what) }
}

function parseIntStrict(v, field, min, max) {
  const str = typeof v === 'number' ? String(v) : v
  if (typeof str !== 'string' || !/^\d+$/.test(str)) throw new CliUsageError('INVALID_ARGUMENT', field)
  const n = Number(str)
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new CliUsageError('INVALID_ARGUMENT', field)
  return n
}

function readAllStdin() {
  return new Promise(resolvePromise => {
    let data = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', chunk => { data += chunk })
    process.stdin.on('end', () => resolvePromise(data))
    process.stdin.on('error', () => resolvePromise(''))
    process.stdin.resume()
  })
}

async function mergedParams(flags) {
  const out = {}
  if (flags.stdin) {
    const text = (await readAllStdin()).trim()
    const obj = text ? parseStrictJson(text, 'stdin') : {}
    if (!isObj(obj)) throw new CliUsageError('INVALID_JSON_INPUT', 'stdin')
    Object.assign(out, obj)
  }
  if (flags.inputFile !== undefined) {
    let text
    try { text = readFileSync(resolve(flags.inputFile), 'utf8') } catch { throw new CliUsageError('INVALID_INPUT_FILE', 'inputFile') }
    const obj = parseStrictJson(text, 'inputFile')
    if (!isObj(obj)) throw new CliUsageError('INVALID_JSON_INPUT', 'inputFile')
    Object.assign(out, obj)
  }
  if (flags.positionalJson !== undefined) {
    const obj = parseStrictJson(flags.positionalJson, 'positionalJson')
    if (!isObj(obj)) throw new CliUsageError('INVALID_JSON_INPUT', 'positionalJson')
    Object.assign(out, obj)
  }
  if (flags.inputJson !== undefined) {
    const obj = parseStrictJson(flags.inputJson, 'input')
    if (!isObj(obj)) throw new CliUsageError('INVALID_JSON_INPUT', 'input')
    Object.assign(out, obj)
  }
  return out
}

function resolveOrigin(flags, env) {
  const origin = flags.origin ?? env.TALLY_HOST_URL ?? env.TALLY_ORIGIN ?? env.TALLY_CONTINUITY_ORIGIN ?? env.TALLY_BASE_URL
  if (typeof origin !== 'string' || !origin.trim()) throw new ContinuityClientError('HOST_URL_REQUIRED')
  return origin
}

function resolveTimeoutMs(flags, env) {
  const raw = flags.timeoutMs ?? env.TALLY_TIMEOUT_MS
  if (raw === undefined) return undefined
  return parseIntStrict(raw, 'timeoutMs', 50, 120000)
}

function makeClient(flags, env) {
  const origin = resolveOrigin(flags, env)
  const timeoutMs = resolveTimeoutMs(flags, env)
  const cookie = env.TALLY_SESSION_COOKIE ?? env.TALLY_SESSION_TOKEN
  const csrfToken = env.TALLY_CSRF_TOKEN
  const username = env.TALLY_USERNAME ?? env.TALLY_USER
  const password = env.TALLY_PASSWORD
  return createContinuityHostClient({
    origin,
    ...(cookie ? {cookie} : {}),
    ...(csrfToken ? {csrfToken} : {}),
    ...(username ? {username} : {}),
    ...(password ? {password} : {}),
    ...(timeoutMs !== undefined ? {timeoutMs} : {}),
  })
}

function buildOperationInput(command, flags, base) {
  const p = {...base}
  const strKeys = [
    ['projectId', 'projectId'], ['versionId', 'versionId'], ['repoId', 'repoId'], ['ref', 'ref'],
    ['taskId', 'taskId'], ['phase', 'phase'], ['mode', 'mode'], ['lang', 'lang'], ['requestId', 'requestId'],
    ['rootRef', 'rootRef'], ['repository', 'repository'], ['handoffId', 'handoffId'], ['text', 'text'],
    ['report', 'report'], ['branch', 'branch'], ['commit', 'commit'],
  ]
  for (const [flagKey, paramKey] of strKeys) {
    if (flags[flagKey] !== undefined) p[paramKey] = flags[flagKey]
  }
  if (flags.revision !== undefined) p.revision = parseIntStrict(flags.revision, 'revision', 0, Number.MAX_SAFE_INTEGER)
  if (flags.expectedRevision !== undefined) p.expectedRevision = parseIntStrict(flags.expectedRevision, 'expectedRevision', 0, Number.MAX_SAFE_INTEGER)
  if (flags.bindingRevision !== undefined) p.bindingRevision = parseIntStrict(flags.bindingRevision, 'bindingRevision', 0, Number.MAX_SAFE_INTEGER)

  if (flags.taskKeyJson !== undefined) {
    const tk = parseStrictJson(flags.taskKeyJson, 'taskKey')
    if (!isObj(tk)) throw new CliUsageError('INVALID_ARGUMENT', 'taskKey')
    p.taskKey = tk
  }
  if (flags.sourcesJson !== undefined) {
    const arr = parseStrictJson(flags.sourcesJson, 'sources')
    if (!Array.isArray(arr)) throw new CliUsageError('INVALID_ARGUMENT', 'sources')
    p.sources = arr
  }
  if (flags.sourceJson !== undefined) {
    const s = flags.sourceJson.trim().startsWith('{') ? parseStrictJson(flags.sourceJson, 'source') : flags.sourceJson
    p.source = s
  }
  if (flags.localJson !== undefined) {
    if (flags.localJson === 'false') p.local = false
    else {
      const l = parseStrictJson(flags.localJson, 'local')
      if (!isObj(l)) throw new CliUsageError('INVALID_ARGUMENT', 'local')
      p.local = l
    }
  }
  if (flags.localAlias !== undefined) p.local = {...(isObj(p.local) ? p.local : {}), alias: flags.localAlias, read: true}
  if (flags.noLocal) p.local = false
  if (flags.githubArg !== undefined) {
    if (flags.githubArg === 'false') p.github = false
    else if (flags.githubArg === 'true') p.github = {}
    else {
      const g = parseStrictJson(flags.githubArg, 'github')
      if (!isObj(g)) throw new CliUsageError('INVALID_ARGUMENT', 'github')
      p.github = g
    }
  }
  if (flags.noGithub) p.github = false
  if (flags.decisionsJson !== undefined) {
    const d = parseStrictJson(flags.decisionsJson, 'decisions')
    if (!Array.isArray(d)) throw new CliUsageError('INVALID_ARGUMENT', 'decisions')
    p.decisions = d
  }
  if (flags.receiptUrl !== undefined) p.url = flags.receiptUrl
  if (flags.urlsJson !== undefined) {
    const raw = flags.urlsJson.trim()
    const arr = raw.startsWith('[') ? parseStrictJson(raw, 'urls') : [flags.urlsJson]
    if (!Array.isArray(arr)) throw new CliUsageError('INVALID_ARGUMENT', 'urls')
    p.urls = arr
  }
  for (const k of ['pr', 'issue', 'comment']) {
    if (flags[k] !== undefined) p[k] = /^\d+$/.test(flags[k]) ? Number(flags[k]) : flags[k]
  }
  if (flags.read) p.read = true
  if (flags.existing) p.read = true
  if (flags.create) p.create = true
  if (flags.clues) p.clues = true
  if (flags.lookup !== undefined) p.lookup = flags.lookup

  if (flags.intentJson !== undefined) {
    p.intent = parseStrictJson(flags.intentJson, 'intent')
  } else if (flags.intent !== undefined) {
    const trimmed = flags.intent.trim()
    p.intent = trimmed.startsWith('{') ? parseStrictJson(trimmed, 'intent') : flags.intent
  }
  if (flags.candidateVersions !== undefined) {
    const trimmed = flags.candidateVersions.trim()
    p.candidateVersions = trimmed.startsWith('[') ? parseStrictJson(trimmed, 'candidateVersions') : flags.candidateVersions.split(',').map(s => s.trim()).filter(Boolean)
  }
  if (flags.entry !== undefined) p.entry = flags.entry
  return p
}

export async function executeCliCommand(command, flags, env) {
  const base = await mergedParams(flags)
  const p = buildOperationInput(command, flags, base)
  const client = makeClient(flags, env)

  if (command === 'status') {
    const scope = isObj(p.scope) ? p.scope : {}
    const projectId = p.projectId ?? scope.projectId
    const versionId = p.versionId ?? scope.versionId
    if (typeof projectId !== 'string' || !projectId || typeof versionId !== 'string' || !versionId) {
      throw new CliUsageError('INVALID_ARGUMENT', !projectId ? 'projectId' : 'versionId')
    }
    return client.state({
      projectId, versionId,
      ...(p.repoId !== undefined ? {repoId: p.repoId} : {}),
      ...(p.ref !== undefined ? {ref: p.ref} : {}),
      ...(p.bindingRevision !== undefined ? {bindingRevision: p.bindingRevision} : {}),
    })
  }

  if (command === 'preview') {
    const scope = isObj(p.scope) ? p.scope : {}
    if (typeof (p.projectId ?? scope.projectId) !== 'string' || typeof (p.versionId ?? scope.versionId) !== 'string') {
      throw new CliUsageError('INVALID_ARGUMENT', 'projectId/versionId')
    }
    return client.preview(p)
  }

  if (command === 'handoff') {
    const wantRead = p.read === true || (p.create !== true && p.handoffId !== undefined && p.taskId === undefined && p.taskKey === undefined)
    if (wantRead) {
      const scope = isObj(p.scope) ? p.scope : {}
      const projectId = p.projectId ?? scope.projectId
      const versionId = p.versionId ?? scope.versionId
      if (p.handoffId === undefined && projectId === undefined) throw new CliUsageError('INVALID_ARGUMENT', 'handoffId')
      if (p.taskId !== undefined && p.phase === undefined && p.taskKey === undefined) throw new CliUsageError('INVALID_ARGUMENT', 'phase')
      return client.readHandoff({
        ...(p.handoffId !== undefined ? {handoffId: p.handoffId} : {}),
        ...(projectId !== undefined ? {projectId} : {}),
        ...(versionId !== undefined ? {versionId} : {}),
        ...(p.repoId !== undefined ? {repoId: p.repoId} : {}),
        ...(p.ref !== undefined ? {ref: p.ref} : {}),
        ...(p.phase !== undefined ? {phase: p.phase} : {}),
        ...(p.taskId !== undefined ? {taskId: p.taskId} : {}),
        ...(p.taskKey !== undefined ? {taskKey: p.taskKey} : {}),
      })
    }
    const scope = isObj(p.scope) ? p.scope : {}
    const projectId = p.projectId ?? scope.projectId
    const versionId = p.versionId ?? scope.versionId
    if (typeof projectId !== 'string' || !projectId || typeof versionId !== 'string' || !versionId) {
      throw new CliUsageError('INVALID_ARGUMENT', 'projectId/versionId')
    }
    if (p.taskKey === undefined && (typeof p.taskId !== 'string' || !p.taskId)) {
      throw new CliUsageError('INVALID_ARGUMENT', 'taskKey')
    }
    return client.createHandoff({
      scope: {
        projectId, versionId,
        ...(p.repoId !== undefined ? {repoId: p.repoId} : {}),
        ...(p.ref !== undefined ? {ref: p.ref} : {}),
      },
      ...(p.taskKey !== undefined ? {taskKey: p.taskKey} : {}),
      ...(p.taskId !== undefined ? {taskId: p.taskId} : {}),
      ...(p.phase !== undefined ? {phase: p.phase} : {}),
      ...(p.revision !== undefined ? {revision: p.revision} : {}),
      ...(p.requestId !== undefined ? {requestId: p.requestId} : {}),
      ...(p.mode !== undefined ? {mode: p.mode} : {}),
      ...(p.lang !== undefined ? {lang: p.lang} : {}),
    })
  }

  if (command === 'receipt') {
    const scope = isObj(p.scope) ? p.scope : {}
    const projectId = p.projectId ?? scope.projectId
    const versionId = p.versionId ?? scope.versionId
    if (typeof projectId !== 'string' || !projectId || typeof versionId !== 'string' || !versionId) {
      throw new CliUsageError('INVALID_ARGUMENT', 'projectId/versionId')
    }
    if (p.clues) {
      return client.receiptClues({
        projectId, versionId,
        ...(p.repoId !== undefined ? {repoId: p.repoId} : {}),
        ...(p.ref !== undefined ? {ref: p.ref} : {}),
      })
    }
    if (p.lookup !== undefined) {
      if (typeof p.lookup !== 'string' || !p.lookup.trim()) throw new CliUsageError('INVALID_ARGUMENT', 'requestId')
      return client.getApplyReceipt({projectId, versionId, requestId: p.lookup})
    }
    return client.receipt(p)
  }

  // next
  const scopeObj = isObj(p.scope) ? {...p.scope} : {}
  for (const k of ['projectId', 'versionId', 'repoId', 'ref']) if (p[k] !== undefined) scopeObj[k] = p[k]
  const nextBody = {
    ...(Object.keys(scopeObj).length > 0 ? {scope: scopeObj} : {}),
    intent: p.intent !== undefined ? p.intent : 'continue_next',
    ...(p.lang !== undefined ? {lang: p.lang} : {}),
    ...(p.revision !== undefined ? {revision: p.revision} : {}),
    ...(p.taskKey !== undefined ? {taskKey: p.taskKey} : {}),
    ...(p.candidateVersions !== undefined ? {candidateVersions: p.candidateVersions} : {}),
    ...(p.requestId !== undefined ? {requestId: p.requestId} : {}),
    ...(p.entry !== undefined ? {entry: p.entry} : {}),
  }
  return client.next(nextBody)
}

function cliErrorEnvelope(err) {
  if (err instanceof CliUsageError) {
    return {
      body: {ok: false, error: {code: err.code, message: safeCliCodeMessage(err.code), ...(err.path ? {path: err.path} : {})}},
      exitCode: 2,
    }
  }
  const serialized = serializeClientError(err)
  const clientSideCodes = new Set(['INVALID_HOST_URL', 'HOST_URL_REQUIRED', 'INVALID_SESSION_COOKIE', 'INVALID_TIMEOUT', 'INVALID_INPUT', 'CREDENTIAL_IN_ARGV'])
  const exitCode = clientSideCodes.has(serialized.code) ? 2 : 1
  return {body: {ok: false, error: serialized}, exitCode}
}

function safeCliCodeMessage(code) {
  switch (code) {
    case 'CREDENTIAL_IN_ARGV': return 'Credentials must not be passed via command-line arguments or positional values; use TALLY_SESSION_COOKIE or TALLY_USERNAME/TALLY_PASSWORD environment'
    case 'INVALID_COMMAND': return 'Unknown or missing command; allowed commands: ' + ALLOWED_COMMANDS.join(', ')
    case 'INVALID_JSON_INPUT': return 'JSON input is invalid or is not an object where required'
    case 'INVALID_INPUT_FILE': return 'Cannot read input JSON file'
    default: return 'Invalid command-line arguments'
  }
}

function usageDoc() {
  return {
    ok: true,
    tool: 'tally-continuity-cli',
    protocol: 'json-stdout',
    commands: {
      status: 'GET /continuity/state (projectId, versionId, optional repoId/ref/bindingRevision)',
      preview: 'POST /continuity/preview (scope, sources/local/github, revision/expectedRevision, decisions) — stages preview only, never applies',
      handoff: 'POST /continuity/handoff to export an explicit handoff package (taskKey/taskId+phase, mode, lang); use --handoff-id or --read for read-only GET of existing handoff',
      receipt: 'POST /continuity/receipt external return into unified preview (never auto-applied); --clues lists pending clues; --lookup <requestId> reads an apply receipt',
      next: 'POST /continuity/next read-only suggestions (scope/projectId/versionId, intent, lang)',
    },
    auth: {
      originEnv: 'TALLY_HOST_URL (loopback http(s) origin only; or --url)',
      sessionEnv: ['TALLY_SESSION_COOKIE', 'TALLY_USERNAME + TALLY_PASSWORD', 'optional TALLY_CSRF_TOKEN'],
      credentialsInArgv: 'forbidden and never echoed',
      timeoutEnv: 'TALLY_TIMEOUT_MS (or --timeout-ms, default 15000)',
    },
    forbiddenOperations: ['apply', 'restore', 'shell', 'exec', 'dispatch'],
  }
}

export async function runCliMain(argv = process.argv.slice(2), env = process.env) {
  let payload
  let exitCode = 0
  try {
    const parsed = parseCliArgv(argv)
    if (parsed.help) {
      payload = usageDoc()
      exitCode = 0
    } else {
      const value = await executeCliCommand(parsed.command, parsed.flags, env)
      payload = value
      exitCode = 0
    }
  } catch (err) {
    const mapped = cliErrorEnvelope(err)
    payload = mapped.body
    exitCode = mapped.exitCode
  }

  return new Promise(resolvePromise => {
    const text = JSON.stringify(payload) + '\n'
    let finished = false
    const done = () => {
      if (finished) return
      finished = true
      resolvePromise(exitCode)
    }
    process.stdout.write(text, done)
    setTimeout(done, 1500).unref()
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let exited = false
  const exitOnce = code => {
    if (exited) return
    exited = true
    process.exitCode = code
    setImmediate(() => process.exit(code))
  }
  process.on('uncaughtException', () => {
    if (!exited) {
      try { process.stdout.write(JSON.stringify({ok: false, error: {code: 'INTERNAL_ERROR', message: 'CLI internal error'}}) + '\n', () => exitOnce(1)) } catch { exitOnce(1) }
    }
  })
  process.on('unhandledRejection', () => {
    if (!exited) {
      try { process.stdout.write(JSON.stringify({ok: false, error: {code: 'INTERNAL_ERROR', message: 'CLI internal error'}}) + '\n', () => exitOnce(1)) } catch { exitOnce(1) }
    }
  })
  runCliMain().then(exitOnce, () => exitOnce(1))
}
