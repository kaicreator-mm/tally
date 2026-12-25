// R8.1 C09 shared MCP read-only tool catalog, JSON Schema argument validation and operation routing.
// Pure orchestration over ContinuityHostClient: both MCP tools and CLI flags reach the same Host client.
// - MCP exposes ONLY status, next and read-only handoff (no preview/apply/restore/receipt/shell/dispatch).
// - handoff routes exclusively to client.readHandoff (GET continuity/handoff) and never createHandoff.
// - All schema/argument errors are raised BEFORE touching the client and never echo argument values.
import {serializeClientError} from './http.ts'
import type {ContinuityHostClient, RequestOptions} from './http.ts'

export class McpInvalidParamsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'McpInvalidParamsError'
  }
}

export class McpUnknownToolError extends McpInvalidParamsError {
  constructor() {
    super('Unknown tool')
    this.name = 'McpUnknownToolError'
  }
}

type JsonSchema = {
  type?: string
  properties?: Record<string, JsonSchema>
  required?: readonly string[]
  additionalProperties?: boolean
  items?: JsonSchema
  enum?: readonly unknown[]
  anyOf?: readonly JsonSchema[]
  minimum?: number
  maximum?: number
  minLength?: number
  maxLength?: number
  maxItems?: number
}

const strProp = (maxLength = 200): JsonSchema => ({type: 'string', minLength: 1, maxLength})
const intNonNeg = (min = 0, max = 120000): JsonSchema => ({type: 'integer', minimum: min, maximum: max})
const timeoutProp = (): JsonSchema => intNonNeg(50, 120000)

const taskKeySchema: JsonSchema = {
  type: 'object',
  properties: {projectId: strProp(), versionId: strProp(), phase: strProp(50), taskId: strProp()},
  required: ['projectId', 'versionId', 'phase', 'taskId'],
  additionalProperties: false,
}

const scopeSchema = (extra?: Record<string, JsonSchema>): JsonSchema => ({
  type: 'object',
  properties: {
    projectId: strProp(), versionId: strProp(), repoId: strProp(128), ref: strProp(255),
    ...(extra ?? {}),
  },
  additionalProperties: false,
})

export const MCP_TOOL_NAMES = ['status', 'next', 'handoff'] as const
export type McpToolName = (typeof MCP_TOOL_NAMES)[number]

const TOOL_DESCRIPTIONS: Record<McpToolName, string> = {
  status: 'Read-only project continuity Snapshot or UNINITIALIZED status from the authenticated local Tally Host (GET /api/v1/continuity/state). Never writes, applies, dispatches or runs shell commands.',
  next: 'Read-only project next-step suggestions from the authenticated local Tally Host (POST /api/v1/continuity/next). Returns suggestions and safe navigation targets only; never claims, dispatches or executes.',
  handoff: 'Read-only lookup of an ALREADY EXISTING continuity handoff from the authenticated local Tally Host (GET /api/v1/continuity/handoff). Never creates, exports or sends a handoff; returns NOT_FOUND when none exists. Never pass credentials in arguments.',
}

export const MCP_TOOLS: readonly {name: McpToolName, description: string, inputSchema: JsonSchema}[] = [
  {
    name: 'status',
    description: TOOL_DESCRIPTIONS.status,
    inputSchema: {
      type: 'object',
      properties: {
        projectId: strProp(), versionId: strProp(), repoId: strProp(128), ref: strProp(255),
        scope: scopeSchema(),
        bindingRevision: intNonNeg(0, 1_000_000), timeoutMs: timeoutProp(),
      },
      additionalProperties: false,
    },
  },
  {
    name: 'next',
    description: TOOL_DESCRIPTIONS.next,
    inputSchema: {
      type: 'object',
      properties: {
        projectId: strProp(), versionId: strProp(), repoId: strProp(128), ref: strProp(255),
        scope: scopeSchema(),
        intent: {anyOf: [{type: 'string'}, {type: 'object'}]},
        lang: {type: 'string', maxLength: 20}, locale: {type: 'string', maxLength: 20},
        revision: intNonNeg(0, 1_000_000), expectedRevision: intNonNeg(0, 1_000_000),
        taskKey: taskKeySchema, bindingRevision: intNonNeg(0, 1_000_000),
        candidateVersions: {type: 'array', items: {type: 'string', maxLength: 200}, maxItems: 100},
        requestId: {type: 'string', minLength: 1, maxLength: 200},
        entry: {enum: ['project-operation', 'project-action']},
        timeoutMs: timeoutProp(),
      },
      additionalProperties: false,
    },
  },
  {
    name: 'handoff',
    description: TOOL_DESCRIPTIONS.handoff,
    inputSchema: {
      type: 'object',
      properties: {
        handoffId: strProp(), projectId: strProp(), versionId: strProp(), repoId: strProp(128), ref: strProp(255),
        taskId: strProp(), phase: strProp(50), taskKey: taskKeySchema,
        scope: scopeSchema(),
        timeoutMs: timeoutProp(),
      },
      additionalProperties: false,
    },
  },
]

const ALIAS_TO_TOOL: Record<string, McpToolName> = {
  status: 'status', next: 'next', handoff: 'handoff',
  continuity_status: 'status', continuity_next: 'next', continuity_handoff: 'handoff',
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

function safeKeyLabel(key: string): string {
  return /^[A-Za-z0-9_.-]{1,40}$/.test(key) ? key : '(field)'
}

export function validateJsonSchema(value: unknown, schema: JsonSchema, path = 'arguments'): string | null {
  if (schema.enum && !schema.enum.some(e => e === value)) return path + ' is not an allowed value'
  if (schema.anyOf) {
    if (!schema.anyOf.some(s => validateJsonSchema(value, s, path) === null)) return path + ' does not match any allowed shape'
    return null
  }
  if (schema.type === 'object') {
    if (!isObj(value)) return path + ' must be an object'
    for (const req of schema.required ?? []) {
      if (!Object.hasOwn(value, req) || value[req] === undefined) return path + '.' + safeKeyLabel(req) + ' is required'
    }
    if (schema.additionalProperties === false) {
      for (const k of Object.keys(value)) {
        if (!schema.properties || !Object.hasOwn(schema.properties, k)) return path + ' contains unsupported field ' + safeKeyLabel(k)
      }
    }
    if (schema.properties) {
      for (const [k, sub] of Object.entries(schema.properties)) {
        if (value[k] !== undefined) {
          const err = validateJsonSchema(value[k], sub, path + '.' + safeKeyLabel(k))
          if (err) return err
        }
      }
    }
    return null
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) return path + ' must be an array'
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return path + ' has too many items'
    if (schema.items) {
      for (let i = 0; i < value.length; i++) {
        const err = validateJsonSchema(value[i], schema.items, path + '[' + i + ']')
        if (err) return err
      }
    }
    return null
  }
  if (schema.type === 'string') {
    if (typeof value !== 'string') return path + ' must be a string'
    if (schema.minLength !== undefined && value.length < schema.minLength) return path + ' is too short'
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return path + ' is too long'
    return null
  }
  if (schema.type === 'integer') {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) return path + ' must be an integer'
    if (schema.minimum !== undefined && value < schema.minimum) return path + ' is below minimum'
    if (schema.maximum !== undefined && value > schema.maximum) return path + ' is above maximum'
    return null
  }
  if (schema.type === 'boolean') return typeof value === 'boolean' ? null : path + ' must be a boolean'
  return null
}

export type McpToolResult = {
  content: {type: 'text', text: string}[]
  isError: boolean
}

export type McpClientSource = ContinuityHostClient | (() => ContinuityHostClient | Promise<ContinuityHostClient>)

export function resolveMcpToolName(name: unknown): McpToolName {
  if (typeof name !== 'string' || !Object.hasOwn(ALIAS_TO_TOOL, name)) throw new McpUnknownToolError()
  const resolved = ALIAS_TO_TOOL[name]
  if (!resolved) throw new McpUnknownToolError()
  return resolved
}

function nonEmpty(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined
}

export async function executeMcpTool(source: McpClientSource, name: unknown, args: unknown): Promise<McpToolResult> {
  const tool = resolveMcpToolName(name)
  if (!isObj(args)) throw new McpInvalidParamsError('arguments must be an object')
  const def = MCP_TOOLS.find(t => t.name === tool)
  if (!def) throw new McpUnknownToolError()
  const schemaErr = validateJsonSchema(args, def.inputSchema)
  if (schemaErr) throw new McpInvalidParamsError(schemaErr)

  const opts: RequestOptions | undefined = typeof args.timeoutMs === 'number' ? {timeoutMs: args.timeoutMs} : undefined

  // Prepare exact read-only inputs BEFORE try/client so caller argument errors are -32602, never tool writes.
  let run: (client: ContinuityHostClient) => Promise<unknown>
  if (tool === 'status') {
    const scopeObj = isObj(args.scope) ? args.scope : {}
    const projectId = args.projectId ?? scopeObj.projectId
    const versionId = args.versionId ?? scopeObj.versionId
    const repoId = args.repoId ?? scopeObj.repoId
    const ref = args.ref ?? scopeObj.ref
    if (nonEmpty(projectId) === undefined || nonEmpty(versionId) === undefined) {
      throw new McpInvalidParamsError('projectId and versionId are required')
    }
    const input: Record<string, unknown> = {
      projectId, versionId,
      ...(nonEmpty(repoId) !== undefined ? {repoId} : {}),
      ...(nonEmpty(ref) !== undefined ? {ref} : {}),
      ...(args.bindingRevision !== undefined ? {bindingRevision: args.bindingRevision} : {}),
    }
    run = client => client.state(input, opts)
  } else if (tool === 'next') {
    const scopeRaw: Record<string, unknown> = isObj(args.scope) ? {...args.scope} : {}
    for (const k of ['projectId', 'versionId', 'repoId', 'ref'] as const) {
      if (args[k] !== undefined) scopeRaw[k] = args[k]
    }
    const hasScope = Object.keys(scopeRaw).length > 0
    const input: Record<string, unknown> = {
      ...(hasScope ? {scope: scopeRaw} : {}),
      intent: args.intent !== undefined ? args.intent : 'continue_next',
      ...(args.lang !== undefined ? {lang: args.lang} : {}),
      ...(args.locale !== undefined ? {locale: args.locale} : {}),
      ...(args.revision !== undefined ? {revision: args.revision} : {}),
      ...(args.expectedRevision !== undefined ? {expectedRevision: args.expectedRevision} : {}),
      ...(args.taskKey !== undefined ? {taskKey: args.taskKey} : {}),
      ...(args.bindingRevision !== undefined ? {bindingRevision: args.bindingRevision} : {}),
      ...(args.candidateVersions !== undefined ? {candidateVersions: args.candidateVersions} : {}),
      ...(args.requestId !== undefined ? {requestId: args.requestId} : {}),
      ...(args.entry !== undefined ? {entry: args.entry} : {}),
    }
    run = client => client.next(input, opts)
  } else {
    // handoff: read-only lookup of already-existing handoffs ONLY.
    const scopeObj = isObj(args.scope) ? args.scope : {}
    const handoffId = args.handoffId !== undefined ? args.handoffId : undefined
    const projectId = args.projectId ?? scopeObj.projectId ?? (isObj(args.taskKey) ? args.taskKey.projectId : undefined)
    const versionId = args.versionId ?? scopeObj.versionId ?? (isObj(args.taskKey) ? args.taskKey.versionId : undefined)
    const repoId = args.repoId ?? scopeObj.repoId
    const ref = args.ref ?? scopeObj.ref
    const taskKeyObj = isObj(args.taskKey) ? args.taskKey : null
    const taskId = args.taskId ?? taskKeyObj?.taskId
    const phase = args.phase ?? taskKeyObj?.phase

    if (handoffId === undefined && projectId === undefined) {
      throw new McpInvalidParamsError('handoff requires handoffId or projectId/versionId')
    }
    if (taskId !== undefined && phase === undefined) {
      throw new McpInvalidParamsError('phase is required when taskId is given')
    }
    if (taskId !== undefined && versionId === undefined) {
      throw new McpInvalidParamsError('versionId is required when taskId is given')
    }

    const query: Record<string, unknown> = {
      ...(handoffId !== undefined ? {handoffId} : {}),
      ...(projectId !== undefined ? {projectId} : {}),
      ...(versionId !== undefined ? {versionId} : {}),
      ...(repoId !== undefined ? {repoId} : {}),
      ...(ref !== undefined ? {ref} : {}),
      ...(phase !== undefined ? {phase} : {}),
      ...(taskId !== undefined ? {taskId} : {}),
    }
    run = client => client.readHandoff(query, opts)
  }

  try {
    const client = typeof source === 'function' ? await source() : source
    const value = await run(client)
    return {content: [{type: 'text', text: JSON.stringify(value, null, 2)}], isError: false}
  } catch (err) {
    return {
      content: [{type: 'text', text: JSON.stringify({ok: false, error: serializeClientError(err)}, null, 2)}],
      isError: true,
    }
  }
}
