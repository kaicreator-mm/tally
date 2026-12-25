// R8.1 C09 stdio MCP server for read-only continuity queries (status, next, handoff).
// - Newline-delimited JSON-RPC 2.0 over stdin/stdout per MCP stdio transport; stdout carries ONLY protocol.
// - initialize / tools/list / tools/call (plus ping) supported; notifications never receive responses.
// - Tools run exclusively through ContinuityHostClient -> authenticated local Tally Host HTTP API.
//   handoff ONLY reads existing handoffs (GET /continuity/handoff); no create/apply/shell/dispatch exists.
// - Session/password credentials come ONLY from process environment (or non-secret --url/--timeout-ms flags).
import {createInterface} from 'node:readline'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createContinuityHostClient, ContinuityClientError} from '../../../apps/tally-host/src/continuity/client/http.ts'
import {
  MCP_TOOLS, McpInvalidParamsError, McpUnknownToolError, executeMcpTool,
} from '../../../apps/tally-host/src/continuity/client/operations.ts'

const SUPPORTED_PROTOCOL_VERSIONS = ['2024-11-05', '2025-03-26', '2025-06-18']
const FALLBACK_PROTOCOL_VERSION = '2024-11-05'

const CREDENTIAL_FLAG_NAMES = new Set([
  'password', 'passwd', 'pass', 'token', 'access-token', 'accesstoken', 'auth-token', 'authtoken',
  'refresh-token', 'secret', 'client-secret', 'clientsecret', 'api-key', 'apikey', 'key',
  'cookie', 'cookies', 'session', 'session-cookie', 'sessioncookie', 'session-token', 'sessiontoken',
  'csrf', 'csrf-token', 'csrftoken', 'authorization', 'credential', 'credentials',
])

function parseServerArgv(argv) {
  let origin
  let timeoutMs
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (typeof arg !== 'string') throw new Error('INVALID_SERVER_ARGUMENT')
    const eq = arg.indexOf('=')
    const name = (eq > 0 ? arg.slice(0, eq) : arg)
    if (name.startsWith('--') && CREDENTIAL_FLAG_NAMES.has(name.slice(2).toLowerCase())) {
      const e = new Error('CREDENTIAL_IN_ARGV')
      e.code = 'CREDENTIAL_IN_ARGV'
      throw e
    }
    if (!['--url', '--origin', '--host', '--timeout-ms'].includes(name)) throw new Error('INVALID_SERVER_ARGUMENT')
    const value = eq > 0 ? arg.slice(eq + 1) : argv[++i]
    if (value === undefined) throw new Error('INVALID_SERVER_ARGUMENT')
    if (name === '--timeout-ms') {
      if (!/^\d+$/.test(value)) throw new Error('INVALID_SERVER_ARGUMENT')
      timeoutMs = Number(value)
      if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 120000) throw new Error('INVALID_SERVER_ARGUMENT')
    } else origin = value
  }
  return {origin, timeoutMs}
}

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

export function createMcpServer({argv = [], env = process.env, input = process.stdin, output = process.stdout} = {}) {
  const serverFlags = parseServerArgv(argv)
  let cachedClient = null
  let inFlight = 0
  let stdinClosed = false
  let finished = false
  let initializeSeen = false

  function getClient() {
    if (cachedClient) return cachedClient
    const origin = serverFlags.origin ?? env.TALLY_HOST_URL ?? env.TALLY_ORIGIN ?? env.TALLY_CONTINUITY_ORIGIN ?? env.TALLY_BASE_URL
    if (typeof origin !== 'string' || !origin.trim()) throw new ContinuityClientError('HOST_URL_REQUIRED')
    const rawTimeout = env.TALLY_TIMEOUT_MS
    let timeoutMs = serverFlags.timeoutMs
    if (timeoutMs === undefined && typeof rawTimeout === 'string' && rawTimeout.trim() !== '') {
      if (!/^\d+$/.test(rawTimeout.trim())) throw new ContinuityClientError('INVALID_TIMEOUT')
      timeoutMs = Number(rawTimeout.trim())
    }
    const cookie = env.TALLY_SESSION_COOKIE ?? env.TALLY_SESSION_TOKEN
    const csrfToken = env.TALLY_CSRF_TOKEN
    const username = env.TALLY_USERNAME ?? env.TALLY_USER
    const password = env.TALLY_PASSWORD
    cachedClient = createContinuityHostClient({
      origin,
      ...(cookie ? {cookie} : {}),
      ...(csrfToken ? {csrfToken} : {}),
      ...(username ? {username} : {}),
      ...(password ? {password} : {}),
      ...(timeoutMs !== undefined ? {timeoutMs} : {}),
    })
    return cachedClient
  }

  function writeLine(obj) {
    if (finished) return
    try {
      output.write(JSON.stringify(obj) + '\n')
    } catch {
      // Never fall back to non-JSON stdout output.
    }
  }

  function sendResult(id, result) {
    writeLine({jsonrpc: '2.0', id, result})
  }

  function sendError(id, code, message) {
    writeLine({jsonrpc: '2.0', id, error: {code, message}})
  }

  function maybeFinish() {
    if (!stdinClosed || inFlight !== 0 || finished) return
    finished = true
    const exitCode = 0
    try {
      output.end(() => process.exit(exitCode))
    } catch {
      process.exit(exitCode)
    }
    setTimeout(() => process.exit(exitCode), 1000).unref()
  }

  async function handleRequest(id, method, params) {
    if (method === 'initialize') {
      if (params !== undefined && !isObj(params)) {
        sendError(id, -32602, 'Invalid params')
        return
      }
      initializeSeen = true
      const requested = params && typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : FALLBACK_PROTOCOL_VERSION
      sendResult(id, {
        protocolVersion,
        capabilities: {tools: {listChanged: false}},
        serverInfo: {
          name: 'tally-continuity-mcp',
          title: 'Tally Continuity Read-only MCP',
          version: '1.0.0',
        },
        instructions: 'Read-only local Tally continuity tools: status, next and handoff. handoff only reads already-existing handoffs. These tools never apply, restore, dispatch, run shell commands or create handoffs. Authentication is supplied by the server process environment; never pass credentials in tool arguments or prompts.',
      })
      return
    }

    if (method === 'ping') {
      sendResult(id, {})
      return
    }

    if (method === 'tools/list') {
      if (params !== undefined && !isObj(params)) {
        sendError(id, -32602, 'Invalid params')
        return
      }
      sendResult(id, {tools: MCP_TOOLS.map(t => ({name: t.name, description: t.description, inputSchema: t.inputSchema}))})
      return
    }

    if (method === 'tools/call') {
      if (!isObj(params) || typeof params.name !== 'string') {
        sendError(id, -32602, 'Invalid params')
        return
      }
      const args = params.arguments === undefined ? {} : params.arguments
      if (!isObj(args)) {
        sendError(id, -32602, 'Invalid params')
        return
      }
      try {
        const result = await executeMcpTool(getClient, params.name, args)
        sendResult(id, result)
      } catch (err) {
        if (err instanceof McpUnknownToolError) sendError(id, -32602, 'Unknown tool')
        else if (err instanceof McpInvalidParamsError) sendError(id, -32602, 'Invalid tool arguments')
        else sendError(id, -32603, 'Internal error')
      }
      return
    }

    sendError(id, -32601, 'Method not found')
  }

  function onMessageLine(line) {
    if (finished) return
    const trimmed = line.trim()
    if (!trimmed) return

    let msg
    try { msg = JSON.parse(trimmed) } catch {
      sendError(null, -32700, 'Parse error')
      return
    }
    if (!isObj(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      // Notifications that are structurally invalid JSON-RPC requests with an id get an error; never echo payload.
      if (isObj(msg) && Object.hasOwn(msg, 'id') && (typeof msg.id === 'string' || typeof msg.id === 'number' || msg.id === null)) {
        sendError(msg.id, -32600, 'Invalid Request')
      } else {
        sendError(null, -32600, 'Invalid Request')
      }
      return
    }

    // Notifications (no id member) NEVER receive a JSON-RPC response.
    if (!Object.hasOwn(msg, 'id')) {
      return
    }

    const id = msg.id
    if (typeof id !== 'string' && typeof id !== 'number' && id !== null) {
      sendError(null, -32600, 'Invalid Request')
      return
    }

    inFlight++
    handleRequest(id, msg.method, msg.params)
      .catch(() => { sendError(id, -32603, 'Internal error') })
      .finally(() => {
        inFlight--
        maybeFinish()
      })
  }

  function start() {
    const rl = createInterface({input, crlfDelay: Infinity, terminal: false})
    rl.on('line', onMessageLine)
    rl.on('close', () => {
      stdinClosed = true
      maybeFinish()
    })
    rl.on('error', () => {
      stdinClosed = true
      inFlight = 0
      maybeFinish()
    })
    input.on?.('error', () => {
      stdinClosed = true
      maybeFinish()
    })
    output.on?.('error', () => {
      // EPIPE when caller closes stdout: exit quietly without writing non-protocol data.
      process.exit(0)
    })
    return {stop: () => { stdinClosed = true; inFlight = 0; maybeFinish() }, isInitializeSeen: () => initializeSeen}
  }

  return {start}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Swallow default Node stack printing; stdout is strictly reserved for JSON-RPC protocol lines.
  process.on('uncaughtException', () => { process.exit(1) })
  process.on('unhandledRejection', () => { /* handled per request; never write non-protocol output */ })
  try {
    const server = createMcpServer({argv: process.argv.slice(2), env: process.env, input: process.stdin, output: process.stdout})
    server.start()
  } catch (err) {
    // Invalid server argv (e.g. credential flag passed on command line): refuse on stderr only, zero stdout bytes.
    const code = err && err.code === 'CREDENTIAL_IN_ARGV' ? 'CREDENTIAL_IN_ARGV' : 'INVALID_SERVER_ARGUMENT'
    process.stderr.write(code + '\n')
    process.exit(2)
  }
}
