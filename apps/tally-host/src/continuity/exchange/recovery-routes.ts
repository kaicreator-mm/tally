import {Refusal} from '../../ports/index.ts'
import type {Context, Request} from '../../ports/index.ts'
import type {Step} from '../../entry.ts'
import {RcloneAdapterError} from '../../adapters/rclone/index.ts'
import {ExchangeError} from './service.ts'
import {ExchangeOperationStoreError} from '../../storage/exchange-operation.ts'
import type {ExchangeRecoveryService} from './recovery-service.ts'

// R8.2 T07 idempotent snapshot commit/rollback, single-writer recovery, revoke-unsent, poll-stop and
// guarded reply association routes. Mounted inside exchangeRoutes under the same exchange prefix.

export const EXCHANGE_RECOVERY_ROUTE_PATHS = [
  'POST /api/v1/continuity/exchange/snapshot-commit',
  'POST /api/v1/continuity/exchange/snapshot-rollback',
  'POST /api/v1/continuity/exchange/recovery-operation',
  'POST /api/v1/continuity/exchange/revoke-unsent',
  'POST /api/v1/continuity/exchange/stop-poll',
  'POST /api/v1/continuity/exchange/reply-associate-guarded',
  'GET /api/v1/continuity/exchange/recovery-state',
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
    code: e.code, traceId: String(ctx.traceId || 'trace'), retryable: e.retryable,
    actions: e.actions.map(String), next: e.next, message: e.safeMessage,
  }
  if (e.path !== undefined) error.path = e.path
  if (e.reason !== undefined) error.reason = e.reason
  if (e.readOnly !== undefined) error.readOnly = e.readOnly
  return {status: e.status, body: {error}}
}

export function exchangeRecoveryRoutes(deps: {service: ExchangeRecoveryService}): Step[] {
  const {service} = deps
  const exact = (method: Step['method'], path: string, run: Step['run']): Step => ({
    method, path,
    pattern: new RegExp('^' + path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'),
    run: async (ctx, arg) => {
      try {
        return await run(ctx, arg)
      } catch (e) {
        if (e instanceof ExchangeError) return problemBody(ctx, e)
        if (e instanceof ExchangeOperationStoreError) {
          return problemBody(ctx, new ExchangeError(e.status, e.code, {
            ...(e.reason !== undefined ? {reason: e.reason} : {}),
            ...(e.path !== undefined ? {path: e.path} : {}),
            next: e.message,
          }))
        }
        if (e instanceof RcloneAdapterError) {
          return problemBody(ctx, new ExchangeError(e.status, e.code, {
            retryable: e.retryable, next: e.next, message: e.message, actions: e.actions.map(String),
          }))
        }
        if (e instanceof Refusal) throw e
        return {
          status: 500,
          body: {error: {code: 'INTERNAL', traceId: String(ctx.traceId || 'trace'), retryable: false, actions: ['retry'], next: '查询状态确认后再重试，或联系 Host 运维并提供 traceId。', message: 'Internal Host error.'}},
        }
      }
    },
  })

  return [
    exact('POST', '/api/v1/continuity/exchange/snapshot-commit', async ctx => ({status: 200, body: await service.commitSnapshot(ctx, ctx.request.body ?? {})})),
    exact('POST', '/api/v1/continuity/exchange/snapshot-rollback', async ctx => ({status: 200, body: await service.rollbackSnapshot(ctx, ctx.request.body ?? {})})),
    exact('POST', '/api/v1/continuity/exchange/recovery-operation', async ctx => ({status: 200, body: await service.recoverOperation(ctx, ctx.request.body ?? {})})),
    exact('POST', '/api/v1/continuity/exchange/revoke-unsent', async ctx => ({status: 200, body: await service.revokeUnsent(ctx, ctx.request.body ?? {})})),
    exact('POST', '/api/v1/continuity/exchange/stop-poll', async ctx => ({status: 200, body: await service.stopPolling(ctx, ctx.request.body ?? {})})),
    exact('POST', '/api/v1/continuity/exchange/reply-associate-guarded', async ctx => ({status: 200, body: await service.associateReplyGuarded(ctx, ctx.request.body ?? {})})),
    exact('GET', '/api/v1/continuity/exchange/recovery-state', async ctx => ({status: 200, body: await service.getOperationState(ctx, queryOf(ctx))})),
  ]
}
