import {sqlitePorts} from '../../../../../apps/tally-host/src/storage/index.ts'
import {createRcloneAdapter} from '../../../../../apps/tally-host/src/adapters/rclone/index.ts'
import {createExchangeContextService} from '../../../../../apps/tally-host/src/continuity/exchange/context-service.ts'
import {createExchangeOutboxService} from '../../../../../apps/tally-host/src/continuity/exchange/outbox-service.ts'
import {createExchangeInboxService} from '../../../../../apps/tally-host/src/continuity/exchange/inbox-service.ts'
import {createExchangeRecoveryService} from '../../../../../apps/tally-host/src/continuity/exchange/recovery-service.ts'
import {createExchangeOperationStore} from '../../../../../apps/tally-host/src/storage/exchange-operation.ts'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'

export function buildServiceSet(fixture, storeHandle, opts = {}) {
  const sp = sqlitePorts(storeHandle)
  const baseRcloneAdapter = opts.baseRcloneAdapter ?? createRcloneAdapter(fixture.r.adapterOptions)
  const adapter = opts.adapter ?? baseRcloneAdapter
  const inboxAdapter = opts.inboxAdapter ?? baseRcloneAdapter
  const nowMs = opts.nowMs
  const t04 = opts.contextService ?? createExchangeContextService({
    store: storeHandle, projects: sp.projects, repositories: sp.repositories, githubTransport: fixture.fakeGh.transport,
  }, {origin: fixture.origin})
  const outbox = opts.outboxService ?? createExchangeOutboxService({
    store: storeHandle, projects: sp.projects, repositories: sp.repositories, adapter, roots: fixture.r.roots,
    contextService: t04, ...(nowMs ? {nowMs} : {}),
  }, {origin: fixture.origin, driveEnabled: opts.driveEnabled !== false, ...(opts.outboxOptions ?? {})})
  const inbox = opts.inboxService ?? createExchangeInboxService({
    store: storeHandle, projects: sp.projects, adapter: inboxAdapter, roots: fixture.r.roots,
    clock: () => new Date().toISOString(),
  }, {
    origin: fixture.origin,
    stagingBaseDir: join(fixture.r.work, 't02-inbox-staging-' + randomUUID().slice(0, 8)),
    ...(opts.pollMinIntervalMs !== undefined ? {pollMinIntervalMs: opts.pollMinIntervalMs} : {}),
    ...(opts.pollNow ? {pollNow: opts.pollNow} : {}),
  })
  const opStore = createExchangeOperationStore(storeHandle)
  const recovery = createExchangeRecoveryService({
    store: storeHandle, projects: sp.projects, repositories: sp.repositories, adapter, roots: fixture.r.roots,
    outboxService: outbox, inboxService: inbox, contextService: t04,
    ...(nowMs ? {nowMs} : {}),
    ...(opts.faults ? {faults: opts.faults} : {}),
  }, {origin: fixture.origin, ...(opts.recoveryOptions ?? {})})
  return {sp, baseRcloneAdapter, adapter, outbox, inbox, t04, opStore, recovery}
}
