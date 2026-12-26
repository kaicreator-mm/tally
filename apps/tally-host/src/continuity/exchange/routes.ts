import {Refusal} from '../../ports/index.ts'
import type {Context, Request} from '../../ports/index.ts'
import type {Step} from '../../entry.ts'
import {RcloneAdapterError} from '../../adapters/rclone/index.ts'
import {ExchangeError} from './service.ts'
import type {ExchangeService} from './service.ts'
import type {ExchangeInboxService} from './inbox-service.ts'
import {exchangeContextRoutes, EXCHANGE_CONTEXT_ROUTE_PATHS} from './context-routes.ts'
import {createExchangeContextService} from './context-service.ts'
import type {ExchangeContextService} from './context-service.ts'
import {exchangeOutboxRoutes, EXCHANGE_OUTBOX_ROUTE_PATHS} from './outbox-routes.ts'
import {createExchangeOutboxService} from './outbox-service.ts'
import type {ExchangeOutboxService} from './outbox-service.ts'
import {exchangeRecoveryRoutes, EXCHANGE_RECOVERY_ROUTE_PATHS} from './recovery-routes.ts'
import {createExchangeRecoveryService} from './recovery-service.ts'
import type {ExchangeRecoveryService} from './recovery-service.ts'

export {exchangeContextRoutes, EXCHANGE_CONTEXT_ROUTE_PATHS}
export {exchangeRecoveryRoutes, EXCHANGE_RECOVERY_ROUTE_PATHS}
export type {ExchangeRecoveryService}
export type {ExchangeContextService}
export {exchangeOutboxRoutes, EXCHANGE_OUTBOX_ROUTE_PATHS}
export type {ExchangeOutboxService}

// R8.2 exchange HTTP routes under /api/v1/continuity/exchange. T01 configuration/probe/bind,
// T02 inbox scan/download/poll, T04 GitHub commit context preview/verify, T05 Gemini Web outbox
// prepare/send/status/recover/download and reply association.

export const EXCHANGE_ROUTE_PATHS = [
  'POST /api/v1/continuity/exchange/probe',
  'POST /api/v1/continuity/exchange/bind',
  'GET /api/v1/continuity/exchange/mappings',
  'GET /api/v1/continuity/exchange/options',
  'POST /api/v1/continuity/exchange/scan',
  'POST /api/v1/continuity/exchange/download',
  'POST /api/v1/continuity/exchange/poll',
  ...EXCHANGE_CONTEXT_ROUTE_PATHS,
  ...EXCHANGE_OUTBOX_ROUTE_PATHS,
  ...EXCHANGE_RECOVERY_ROUTE_PATHS,
] as const

function queryOf(ctx: Context): Record<string, string> {
  const q = (ctx.request as Request & {query?: Record<string, string>}).query
  if (q && typeof q === 'object') return q
  const at = ctx.request.path.indexOf('?')
  if (at < 0) return {}
  try { return Object.fromEntries(new URLSearchParams(ctx.request.path.slice(at + 1))) } catch { return {} }
}

function problemBody(ctx: Context, e: ExchangeError): {status: number, body: unknown} {
  const error: Record<string, unknown> = {
    code: e.code,
    traceId: String(ctx.traceId || 'trace'),
    retryable: e.retryable,
    actions: e.actions.map(String),
    next: e.next,
    message: e.safeMessage,
  }
  if (e.path !== undefined) error.path = e.path
  if (e.reason !== undefined) error.reason = e.reason
  if (e.readOnly !== undefined) error.readOnly = e.readOnly
  return {status: e.status, body: {error}}
}

export function exchangeRoutes(deps: {service: ExchangeService, inbox?: ExchangeInboxService, context?: ExchangeContextService, outbox?: ExchangeOutboxService, recovery?: ExchangeRecoveryService}): Step[] {
  const {service} = deps
  const exact = (method: Step['method'], path: string, run: Step['run']): Step => ({
    method, path,
    pattern: new RegExp('^' + path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'),
    run: async (ctx, arg) => {
      try {
        return await run(ctx, arg)
      } catch (e) {
        if (e instanceof ExchangeError) return problemBody(ctx, e)
        if (e instanceof Refusal) throw e
        if (e instanceof RcloneAdapterError) {
          return problemBody(ctx, new ExchangeError(e.status, e.code, {
            retryable: e.retryable, next: e.next, message: e.message, actions: e.actions,
            ...(e.reason !== undefined ? {reason: e.reason} : {}),
            ...(e.readOnly !== undefined ? {readOnly: e.readOnly} : {}),
          }))
        }
        return {
          status: 500,
          body: {error: {code: 'INTERNAL', traceId: String(ctx.traceId || 'trace'), retryable: false, actions: ['retry'], next: 'Retry the request or contact the Host operator with the trace id.', message: 'Internal Host error.'}},
        }
      }
    },
  })

  const list: Step[] = [
    exact('POST', '/api/v1/continuity/exchange/probe', async (ctx) => ({status: 200, body: await service.probe(ctx, ctx.request.body ?? {})})),
    exact('POST', '/api/v1/continuity/exchange/bind', async (ctx) => ({status: 200, body: await service.bind(ctx, ctx.request.body ?? {})})),
    exact('GET', '/api/v1/continuity/exchange/mappings', async ctx => ({status: 200, body: await service.listMappings(ctx, queryOf(ctx))})),
    exact('GET', '/api/v1/continuity/exchange/options', async ctx => ({status: 200, body: await service.listOptions(ctx, queryOf(ctx))})),
  ]
  if (deps.inbox) {
    const inbox = deps.inbox
    list.push(
      exact('POST', '/api/v1/continuity/exchange/scan', async ctx => ({status: 200, body: await inbox.scan(ctx, ctx.request.body ?? {})})),
      exact('POST', '/api/v1/continuity/exchange/download', async ctx => ({status: 200, body: await inbox.download(ctx, ctx.request.body ?? {})})),
      exact('POST', '/api/v1/continuity/exchange/poll', async ctx => ({status: 200, body: await inbox.pollControl(ctx, ctx.request.body ?? {})})),
    )
  }
  const contextService: ExchangeContextService | undefined = deps.context ?? (service.compositionPorts ? createExchangeContextService({
    store: service.compositionPorts.store,
    projects: service.compositionPorts.projects,
    ...(service.compositionPorts.sessions ? {sessions: service.compositionPorts.sessions} : {}),
    ...(service.compositionPorts.clock ? {clock: service.compositionPorts.clock} : {}),
  }, {
    ...(service.compositionPorts.origin !== undefined ? {origin: service.compositionPorts.origin} : {}),
    enabled: true, // GitHub read-only context generation is independent of Drive rclone configuration.
  }) : undefined)
  if (contextService) list.push(...exchangeContextRoutes({service: contextService}))
  const cp = service.compositionPorts
  const outboxService: ExchangeOutboxService | undefined = deps.outbox ?? (cp && cp.adapter ? createExchangeOutboxService({
    store: cp.store,
    projects: cp.projects,
    ...(cp.sessions ? {sessions: cp.sessions} : {}),
    adapter: cp.adapter,
    ...(cp.roots ? {roots: cp.roots} : {}),
    ...(contextService ? {contextService} : {}),
    ...(cp.clock ? {clock: cp.clock} : {}),
  }, {
    ...(cp.origin !== undefined ? {origin: cp.origin} : {}),
    enabled: true,
    driveEnabled: cp.enabled !== false,
  }) : undefined)
  if (outboxService) list.push(...exchangeOutboxRoutes({service: outboxService}))
  if (deps.recovery) {
    list.push(...exchangeRecoveryRoutes({service: deps.recovery}))
  } else if (cp && cp.adapter && outboxService) {
    const recoveryService: ExchangeRecoveryService = createExchangeRecoveryService({
      store: cp.store, projects: cp.projects, adapter: cp.adapter, roots: cp.roots,
      ...(cp.sessions ? {sessions: cp.sessions} : {}),
      outboxService,
      ...(deps.inbox ? {inboxService: deps.inbox} : {}),
      ...(contextService ? {contextService} : {}),
      ...(cp.clock ? {clock: cp.clock} : {}),
    }, {
      ...(cp.origin !== undefined ? {origin: cp.origin} : {}),
      enabled: true,
    })
    list.push(...exchangeRecoveryRoutes({service: recoveryService}))
  }
  return list
}
