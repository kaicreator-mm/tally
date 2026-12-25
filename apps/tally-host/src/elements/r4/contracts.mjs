// Single serializable contract registry shared by build tools, CLI and tests.
// The interpreter deliberately supports only the declared array/object/scalar,
// enum, anyOf and bounded row-mapping constructs; it is not a general evaluator.
const PAIR = {type:'object',properties:{source:{type:'string'},target:{type:'string'}},
  required:['source','target'],additionalProperties:false}
const SCALAR = {anyOf:[{type:'string'},{type:'boolean'},{type:'integer'}]}
const ROW = {type:'row',minKeys:1,maxKeys:16,values:SCALAR}
const OBSERVATION = {type:'object',properties:{row:ROW,expected:{type:'boolean'},
  observed:{anyOf:[{type:'boolean'},{enum:['NON_BOOLEAN']}]}},
  required:['row','expected','observed'],additionalProperties:false}
const DECISION = {type:'object',properties:{row:ROW,accept:{type:'boolean'}},
  required:['row','accept'],additionalProperties:false}
const BOUNDARY = {type:'object',properties:{field:{type:'string'},left:DECISION,right:DECISION},
  required:['field','left','right'],additionalProperties:false}
const arrayOf = (items,maxItems) => ({type:'array',items,maxItems})
const both = schema => ({input:schema,output:schema})

const string={type:'string'},bool={type:'boolean'},integer={type:'integer'}
const record=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false})
const strings=arrayOf(string,128)
const fields={type:'row',minKeys:0,maxKeys:128,values:string}
const row={type:'row',minKeys:1,maxKeys:64,values:SCALAR}
const messages=arrayOf(record({id:string,role:{enum:['user','assistant','system']},text:string}),5000)
const tasks=arrayOf(record({id:string,label:string,dependsOn:strings,status:{enum:['pending','running','done','failed']}}),1000)
const profiles=arrayOf(record({id:string,enabled:bool,approved:bool,available:bool,tools:bool,limit:integer}),128)
const turns=arrayOf(record({user:string,assistant:string,cost:integer}),2048)
export const CONTRACTS = {
  'chat-query-v1':both(record({messages,query:string})),
  'chat-view-v1':both(record({visible:messages,total:integer})),
  'task-graph-v1':both(tasks),
  'dag-view-v1':both(record({layers:arrayOf(arrayOf(string,1000),1000),ready:arrayOf(string,1000),blocked:arrayOf(string,1000)})),
  'list-query-v1':both(record({rows:arrayOf(row,50000),columns:strings,query:string,sort:string,descending:bool,page:integer,size:integer})),
  'list-view-v1':both(record({visible:arrayOf(row,200),page:integer,pages:integer,total:integer})),
  'draft-v1':both(record({text:string,form:fields,fields:strings,revision:integer})),
  'draft-sync-v1':both(record({text:string,form:fields,pruned:strings,revision:integer})),
  'flat-row-v1':both(row),
  'string-v1':both(string),
  'policy-v1':both(record({mode:{enum:['pin','inherit','off']},pin:string,profiles,inputTokens:integer,tools:bool})),
  'selection-v1':both(record({id:string,reason:string})),
  'reply-v1':both(record({raw:string,fields:strings})),
  'string-fields-v1':both(fields),
  'history-budget-v1':both(record({turns,budget:integer,reserved:integer})),
  'recent-turns-v1':both(record({turns,used:integer,dropped:integer})),
  'text-lines-v1': both(arrayOf({type:'string'},50000)),
  'parallel-pairs-v1': both(arrayOf(PAIR,50000)),
  'observations-v1': both(arrayOf(OBSERVATION,4096)),
  'decisions-v1': both(arrayOf(DECISION,4096)),
  'boundary-pairs-v1': both(arrayOf(BOUNDARY,4096))
}
const INPUT_ERRORS = {
  'text-lines-v1':'EXPECTED_TEXT_ARRAY',
  'parallel-pairs-v1':'EXPECTED_PAIRS_ARRAY',
  'observations-v1':'EXPECTED_OBSERVATIONS_ARRAY',
  'decisions-v1':'EXPECTED_DECISIONS_ARRAY',
  'boundary-pairs-v1':'EXPECTED_BOUNDARY_PAIRS_ARRAY'
}
const PROTOTYPE_KEYS = new Set(['__proto__','prototype','constructor'])

export function reject(code) { throw Object.assign(new Error(code),{code}) }

export function matchesSchema(schema,value) {
  if (schema.anyOf) return schema.anyOf.some(option => matchesSchema(option,value))
  if (schema.enum) return schema.enum.includes(value)
  if (schema.type === 'string') return typeof value === 'string'
  if (schema.type === 'boolean') return typeof value === 'boolean'
  if (schema.type === 'integer') return Number.isSafeInteger(value)
  if (schema.type === 'array')
    return Array.isArray(value) && (schema.maxItems === undefined || value.length <= schema.maxItems) &&
      (!schema.items || Array.from(value).every(item => matchesSchema(schema.items,item)))
  if (schema.type === 'row') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) return false
    const keys = Object.keys(value)
    return keys.length >= schema.minKeys && keys.length <= schema.maxKeys &&
      keys.every(key => key.length > 0 && !PROTOTYPE_KEYS.has(key) && matchesSchema(schema.values,value[key]))
  }
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) return false
    const keys = Object.keys(value)
    const properties = schema.properties ?? {}
    if (keys.some(key => PROTOTYPE_KEYS.has(key))) return false
    if (schema.additionalProperties === false && keys.some(key => !Object.hasOwn(properties,key))) return false
    if (!(schema.required ?? []).every(key => Object.hasOwn(value,key))) return false
    // Validate every declared property present on the value, not only required keys,
    // so optional typed fields cannot bypass contract validation.
    return keys.every(key => !Object.hasOwn(properties,key) || matchesSchema(properties[key],value[key]))
  }
  return false
}

export function assertContract(name,value,direction = 'input') {
  const contract = CONTRACTS[name]
  if (!contract || (direction !== 'input' && direction !== 'output')) reject('UNKNOWN_CONTRACT')
  if (!matchesSchema(contract[direction],value))
    reject(direction === 'output' ? 'OUTPUT_CONTRACT' : (INPUT_ERRORS[name] ?? 'CONTRACT_INPUT'))
  return value
}

// R4 exchange capability contracts. Normal enumerable properties on CONTRACTS; all
// object nodes set additionalProperties:false so undeclared keys never bypass types.
const nullable = schema => ({anyOf: [schema, {enum: [null]}]})
const optRecord = properties => ({type: 'object', properties, required: [], additionalProperties: false})
const reqRecord = (properties, required) => ({type: 'object', properties, required, additionalProperties: false})
const listOf = (items, maxItems) => ({type: 'array', items, maxItems})

const R4_SCOPE = record({projectId: string, versionId: string, repoId: string, ref: string})
const R4_SOURCE = record({repository: string, commit: string, tree: string})
const R4_FILE_DESC = record({path: string, bytes: integer, sha256: string})
const R4_MANIFEST_FILE = record({path: string, kind: string, bytes: integer, sha256: string})
const R4_MANIFEST_OBJ = record({
  schema: string, packageId: string, direction: {enum: ['outbox', 'inbox']}, peer: string,
  handoffId: string, replyTo: nullable(string), scope: R4_SCOPE, source: R4_SOURCE,
  files: listOf(R4_MANIFEST_FILE, 10000)
})
const R4_MANIFEST_INPUT_HEADER = reqRecord({
  schema: string, packageId: string, direction: {enum: ['outbox', 'inbox']}, peer: string,
  handoffId: string, replyTo: nullable(string), scope: R4_SCOPE, source: R4_SOURCE
}, ['packageId', 'direction', 'peer', 'handoffId', 'scope', 'source'])

const R4_RCLONE_ENTRY = record({
  id: nullable(string), name: string, type: {enum: ['file', 'dir']}, size: integer,
  modTime: nullable(string), hashes: optRecord({md5: string, sha1: string, sha256: string}), weakIdentity: bool
})
const R4_RCLONE_LIMITS_OUT = record({maxBytes: integer, maxEntries: integer, maxStdoutBytes: integer})
const R4_RCLONE_PLAN = record({
  operation: {enum: ['probe', 'list', 'pull', 'put']}, executable: string, argv: listOf(string, 64),
  shell: bool, timeoutMs: integer, maxStdoutBytes: integer, maxStderrBytes: integer,
  limits: R4_RCLONE_LIMITS_OUT, remote: string, local: nullable(string), stagingRoot: nullable(string)
})
const R4_RCLONE_RESULT = {anyOf: [
  R4_RCLONE_PLAN,
  record({operation: {enum: ['probe']}, entry: R4_RCLONE_ENTRY}),
  record({operation: {enum: ['list']}, entries: listOf(R4_RCLONE_ENTRY, 10000), total: integer, truncated: bool}),
  reqRecord({
    operation: {enum: ['pull', 'put']},
    transfer: reqRecord({
      relativePath: string, completed: bool, hashChecked: bool, bytes: integer, sha256: string
    }, ['relativePath', 'completed', 'hashChecked'])
  }, ['operation', 'transfer'])
]}
const R4_RCLONE_REQUEST = reqRecord({
  operation: {enum: ['probe', 'list', 'pull', 'put']},
  remoteKey: string,
  relativePath: string,
  stagingKey: string,
  timeoutMs: integer,
  limits: optRecord({maxBytes: integer, maxEntries: integer, maxStdoutBytes: integer}),
  expect: optRecord({id: string, size: integer, modTime: string, sha256: string}),
  executable: string,
  remotes: {type: 'row', minKeys: 0, maxKeys: 128, values: string},
  staging: {type: 'row', minKeys: 0, maxKeys: 128, values: {anyOf: [
    string, optRecord({root: string, readOnly: bool})
  ]}},
  outcome: optRecord({
    exitCode: nullable(integer), stdout: string, stderr: string, timedOut: bool, aborted: bool,
    spawnCode: string, bytes: integer, sha256: string, outputLimit: bool
  })
}, ['operation', 'remoteKey'])

const R4_MANIFEST_REQUEST = reqRecord({
  operation: {enum: ['build', 'verify']},
  header: R4_MANIFEST_INPUT_HEADER,
  files: listOf(reqRecord({
    path: string, kind: string, data: string, bytes: integer, sha256: string,
    type: string, symlink: bool, reparsePoint: bool
  }, ['path']), 10000),
  manifest: {anyOf: [string, R4_MANIFEST_OBJ]},
  expectedManifestHash: string,
  limits: optRecord({maxFiles: integer, maxFileBytes: integer, maxTotalBytes: integer, maxManifestBytes: integer}),
  strict: bool
}, ['operation'])
const R4_MANIFEST_RESULT = {anyOf: [
  record({
    manifest: R4_MANIFEST_OBJ, json: string, manifestSha256: string,
    byteLength: integer, fileCount: integer, totalBytes: integer
  }),
  record({
    verified: bool, verifiedFrom: {enum: ['bytes', 'descriptors', 'mixed']},
    manifestSha256: string, manifestHashMatched: nullable(bool), headerMismatch: bool,
    controlFiles: listOf(string, 10000), missing: listOf(string, 10000), unexpected: listOf(string, 10000),
    mismatch: listOf(record({
      path: string, expectedBytes: integer, actualBytes: integer, expectedSha256: string, actualSha256: string
    }), 10000)
  })
]}

const R4_IDENTITY = reqRecord({
  tenant: string, principal: string, scope: R4_SCOPE,
  mappingVersion: {anyOf: [string, integer]}, direction: {enum: ['outbox', 'inbox']},
  peer: string, packageId: string
}, ['tenant', 'principal', 'scope', 'mappingVersion', 'direction', 'peer', 'packageId'])

const R4_EFFECT = reqRecord({
  type: string,
  idempotencyKey: string,
  mode: string,
  attempt: integer,
  items: {anyOf: [listOf(R4_FILE_DESC, 2000), listOf(string, 2000)]},
  includeManifest: bool,
  writeReady: bool,
  exclude: listOf(string, 16),
  manifestSha256: nullable(string),
  control: string,
  packageId: string,
  via: listOf(string, 8),
  includeReady: bool,
  target: string,
  privateStaging: bool,
  stagingId: string,
  maxTextBytes: integer,
  dedupeKey: string,
  expectManifestSha256: nullable(string)
}, ['type', 'idempotencyKey'])

const R4_STEP_RECEIPT = record({
  kind: {enum: ['step']}, packageId: string, idempotencyKey: string,
  manifestSha256: nullable(string), status: string, reason: string, attempt: integer
})
const R4_PACKAGE_RECEIPT = record({
  kind: {enum: ['package']}, packageId: string, idempotencyKey: string,
  manifestSha256: nullable(string), status: string, attempt: integer
})
const R4_LOOSE_RECEIPT = record({
  kind: {enum: ['loose']}, itemId: string,
  disposition: {enum: ['reused', 'new-revision', 'created']}, trust: {enum: ['unverified']},
  weakIdentity: bool, limitations: listOf(string, 8), sourceId: nullable(string),
  contentSha256: string, revision: string
})
const R4_RECEIPT = {anyOf: [R4_STEP_RECEIPT, R4_PACKAGE_RECEIPT, R4_LOOSE_RECEIPT]}

const R4_PACKAGE_LEDGER = record({
  kind: {enum: ['package']}, idempotencyKey: string, manifestSha256: nullable(string),
  status: string, receipt: R4_PACKAGE_RECEIPT
})
const R4_LOOSE_LEDGER = record({
  kind: {enum: ['loose']}, itemId: string, sourceId: nullable(string), name: nullable(string),
  relativePath: string, revision: string, contentSha256: string, trust: {enum: ['unverified']},
  weakIdentity: bool, limitations: listOf(string, 8), receipt: R4_LOOSE_RECEIPT
})
const R4_LEDGER_ENTRY = {anyOf: [R4_PACKAGE_LEDGER, R4_LOOSE_LEDGER]}

const R4_STATE_PROPS = {
  status: string,
  direction: {enum: ['outbox', 'inbox']},
  pending: nullable(string),
  pendingEffect: nullable(R4_EFFECT),
  attempt: integer,
  idempotencyKey: string,
  identity: R4_IDENTITY,
  manifestSha256: nullable(string),
  files: listOf(R4_FILE_DESC, 1000),
  confirmed: listOf(string, 2000),
  missing: listOf(string, 2000),
  partial: bool,
  readyWritten: bool,
  stagingId: nullable(string),
  previewValid: bool,
  remoteSource: nullable(record({remoteId: string, name: string})),
  resumeStatus: nullable(string),
  resumePending: nullable(string),
  receipt: nullable(R4_RECEIPT),
  committedReceipt: nullable(R4_RECEIPT),
  receipts: {type: 'row', minKeys: 0, maxKeys: 512, values: record({digest: string, retryable: bool, reason: string, receipt: R4_RECEIPT})},
  ledger: listOf(R4_LEDGER_ENTRY, 512),
  history: listOf(record({from: string, to: string, event: string, attempt: integer}), 64),
  retryable: bool,
  reason: nullable(string)
}
const R4_STATE_OUT = record(R4_STATE_PROPS)
const R4_STATE_IN = reqRecord(R4_STATE_PROPS, ['status'])
const R4_INSPECTED_ITEM = reqRecord({
  path: string, bytes: integer, size: integer, sha256: string,
  hashes: optRecord({md5: string, sha1: string, sha256: string})
}, ['path'])

const R4_E01_ERROR = reqRecord({code: string, retryable: bool, next: string}, ['code'])
const R4_E01_OUTCOME = {anyOf: [
  reqRecord({ok: {enum: [false]}, error: R4_E01_ERROR}, ['ok', 'error']),
  reqRecord({ok: {enum: [true]}, result: R4_RCLONE_RESULT}, ['ok'])
]}

const R4_EXCHANGE_EVENT = reqRecord({
  type: string, requestId: string, at: string, timestamp: string, attempt: integer,
  identity: R4_IDENTITY, manifestSha256: string, packageId: string,
  report: optRecord({
    verified: bool, missing: listOf(string, 2000), unexpected: listOf(string, 2000),
    mismatch: listOf(optRecord({
      path: string, expectedBytes: integer, actualBytes: integer, expectedSha256: string, actualSha256: string
    }), 2000)
  }),
  error: R4_E01_ERROR,
  outcome: R4_E01_OUTCOME,
  items: listOf(R4_INSPECTED_ITEM, 2000),
  files: listOf(reqRecord({path: string, bytes: integer, sha256: string}, ['path']), 1000),
  bytes: integer, sha256: string,
  ready: optRecord({present: bool, manifestSha256: string, packageId: string}),
  found: bool, present: bool, approved: bool,
  preview: {anyOf: [string, record({})]},
  cause: string, remoteId: string, name: string, sourceId: string,
  revision: {anyOf: [string, integer]}, contentSha256: string, relativePath: string,
  explicitSelection: bool, loose: bool, complete: bool, manifestPresent: bool, control: string
}, ['type'])
const R4_EXCHANGE_REQUEST = reqRecord({
  state: {anyOf: [string, R4_STATE_IN]}, event: R4_EXCHANGE_EVENT,
  identity: R4_IDENTITY, attempt: integer
}, ['state', 'event'])
const R4_EXCHANGE_RESULT = record({
  newState: R4_STATE_OUT, nextState: R4_STATE_OUT, status: string,
  effects: listOf(R4_EFFECT, 1), effect: nullable(R4_EFFECT),
  retryable: bool, reason: string, receipt: nullable(R4_RECEIPT)
})

const R4_HANDOFF_BINDINGS = record({
  replyPath: string, handoffId: string, replyTo: nullable(string), packageId: string, peer: string,
  direction: {enum: ['outbox', 'inbox']}, scope: nullable(R4_SCOPE), source: nullable(R4_SOURCE)
})
const R4_HANDOFF_REQUEST = reqRecord({
  operation: {enum: ['render', 'inspect']},
  context: nullable(optRecord({
    goal: string, background: string, acceptance: listOf(string, 64), allowedScope: listOf(string, 64),
    unfinished: listOf(string, 64), expectedOutput: string, taskKey: nullable(string), notes: string
  })),
  artifacts: listOf(reqRecord({path: string, content: string, kind: string}, ['path', 'content']), 128),
  replyPath: string, locale: {enum: ['zh-CN', 'zh', 'en']}, packageId: string, handoffId: string,
  replyTo: nullable(string), peer: string, direction: {enum: ['outbox', 'inbox']},
  scope: nullable(R4_SCOPE), source: nullable(R4_SOURCE),
  limits: optRecord({maxArtifacts: integer, maxArtifactBytes: integer, maxTotalBytes: integer, maxContextBytes: integer}),
  manifest: {anyOf: [string, R4_MANIFEST_OBJ]},
  files: listOf(reqRecord({
    path: string, kind: string, data: string, content: string, bytes: integer, sha256: string
  }, ['path']), 10000),
  ready: {anyOf: [string, optRecord({packageId: string, manifestSha256: string}), {enum: [null]}]},
  expectedManifestHash: string
}, ['operation'])
const R4_HANDOFF_RESULT = {anyOf: [
  record({
    operation: {enum: ['render']},
    files: listOf(record({path: string, kind: string, bytes: integer, sha256: string, content: string}), 256),
    launchText: string,
    manifestInput: record({
      header: reqRecord({
        schema: string, packageId: string, direction: {enum: ['outbox', 'inbox']}, peer: string,
        handoffId: string, replyTo: nullable(string), scope: nullable(R4_SCOPE), source: nullable(R4_SOURCE)
      }, ['schema', 'packageId', 'direction', 'peer', 'handoffId', 'replyTo', 'scope', 'source']),
      files: listOf(R4_MANIFEST_FILE, 256)
    }),
    references: listOf(string, 256), warnings: listOf(string, 32), bindings: R4_HANDOFF_BINDINGS
  }),
  record({
    operation: {enum: ['inspect']},
    references: listOf(string, 10000), warnings: listOf(string, 32),
    trust: {enum: ['unverified']}, executable: bool, verified: bool,
    verifiedFrom: {enum: ['bytes', 'descriptors', 'mixed']}, manifestSha256: string,
    manifestHashMatched: nullable(bool), readyPresent: bool, readyMatched: nullable(bool),
    missing: listOf(string, 10000), unexpected: listOf(string, 10000), mismatchCount: integer,
    bindings: R4_HANDOFF_BINDINGS
  })
]}

// Normal enumerable assignment on public CONTRACTS (enumerable:true by default).
Object.assign(CONTRACTS, {
  'rclone-request-v1': {input: R4_RCLONE_REQUEST, output: R4_RCLONE_RESULT},
  'rclone-result-v1': {input: R4_RCLONE_RESULT, output: R4_RCLONE_RESULT},
  'manifest-request-v1': {input: R4_MANIFEST_REQUEST, output: R4_MANIFEST_RESULT},
  'manifest-result-v1': {input: R4_MANIFEST_RESULT, output: R4_MANIFEST_RESULT},
  'exchange-request-v1': {input: R4_EXCHANGE_REQUEST, output: R4_EXCHANGE_RESULT},
  'exchange-result-v1': {input: R4_EXCHANGE_RESULT, output: R4_EXCHANGE_RESULT},
  'handoff-request-v1': {input: R4_HANDOFF_REQUEST, output: R4_HANDOFF_RESULT},
  'handoff-result-v1': {input: R4_HANDOFF_RESULT, output: R4_HANDOFF_RESULT}
})
