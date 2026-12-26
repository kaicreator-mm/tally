import {Refusal} from '../../ports/index.ts'
import type {Context, Request} from '../../ports/index.ts'
import type {Step} from '../../entry.ts'
import {RcloneAdapterError} from '../../adapters/rclone/index.ts'
import {ExchangeError} from './service.ts'
import type {ExchangeOutboxService} from './outbox-service.ts'

// R8.2 T05 Gemini Web outbox prepare/send/status/recover/download and reply association routes.
// Mounted inside exchangeRoutes under the existing /api/v1/continuity/exchange/ prefix.

export const EXCHANGE_OUTBOX_ROUTE_PATHS = [
  'POST /api/v1/continuity/exchange/prepare',
  'POST /api/v1/continuity/exchange/send',
  'GET /api/v1/continuity/exchange/status',
  'POST /api/v1/continuity/exchange/recover',
  'GET /api/v1/continuity/exchange/package-download',
  'POST /api/v1/continuity/exchange/reply-associate',
  'GET /api/v1/continuity/exchange/replies',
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

export function exchangeOutboxRoutes(deps: {service: ExchangeOutboxService}): Step[] {
  const {service} = deps
  const exact = (method: Step['method'], path: string, run: Step['run']): Step => ({
    method, path,
    pattern: new RegExp('^' + path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'),
    run: async (ctx, arg) => {
      try {
        return await run(ctx, arg)
      } catch (e) {
        if (e instanceof ExchangeError) return problemBody(ctx, e)
        if (e instanceof RcloneAdapterError) {
          return problemBody(ctx, new ExchangeError(e.status, e.code, {
            retryable: e.retryable, next: e.next, message: e.message, actions: e.actions.map(String),
            ...(e.reason !== undefined ? {reason: e.reason} : {}),
            ...(e.readOnly !== undefined ? {readOnly: e.readOnly} : {}),
          }))
        }
        if (e instanceof Refusal) throw e
        return {
          status: 500,
          body: {error: {code: 'INTERNAL', traceId: String(ctx.traceId || 'trace'), retryable: false, actions: ['retry'], next: '查询 status 确认操作状态后再重试，或联系 Host 运维并提供 traceId。', message: 'Internal Host error.'}},
        }
      }
    },
  })

  return [
    exact('POST', '/api/v1/continuity/exchange/prepare', async ctx => ({status: 200, body: await service.prepare(ctx, ctx.request.body ?? {})})),
    exact('POST', '/api/v1/continuity/exchange/send', async ctx => ({status: 200, body: await service.send(ctx, ctx.request.body ?? {})})),
    exact('GET', '/api/v1/continuity/exchange/status', async ctx => ({status: 200, body: await service.status(ctx, queryOf(ctx))})),
    exact('POST', '/api/v1/continuity/exchange/recover', async ctx => ({status: 200, body: await service.recover(ctx, ctx.request.body ?? {})})),
    exact('GET', '/api/v1/continuity/exchange/package-download', async ctx => ({status: 200, body: await service.download(ctx, queryOf(ctx))})),
    exact('POST', '/api/v1/continuity/exchange/reply-associate', async ctx => ({status: 200, body: await service.associateReply(ctx, ctx.request.body ?? {})})),
    exact('GET', '/api/v1/continuity/exchange/replies', async ctx => ({status: 200, body: await service.listReplies(ctx, queryOf(ctx))})),
  ]
}
