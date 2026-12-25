import {Refusal} from '../../ports/index.ts'
import type {Context, Request} from '../../ports/index.ts'
import type {Step} from '../../entry.ts'
import {ExchangeError} from './service.ts'
import type {ExchangeContextService} from './context-service.ts'

// R8.2 T04 GitHub commit-bound context preview & pre-send verification HTTP routes.
// Mounted under the existing /api/v1/continuity/exchange/ prefix (T05 send/upload routes stay separate).

export const EXCHANGE_CONTEXT_ROUTE_PATHS = [
  'POST /api/v1/continuity/exchange/context-preview',
  'POST /api/v1/continuity/exchange/context-verify',
  'GET /api/v1/continuity/exchange/context-preview',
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

export function exchangeContextRoutes(deps: {service: ExchangeContextService}): Step[] {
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
        return {
          status: 500,
          body: {error: {code: 'INTERNAL', traceId: String(ctx.traceId || 'trace'), retryable: false, actions: ['retry'], next: 'Retry the request or contact the Host operator with the trace id.', message: 'Internal Host error.'}},
        }
      }
    },
  })

  return [
    exact('POST', '/api/v1/continuity/exchange/context-preview', async ctx => ({status: 200, body: await service.preview(ctx, ctx.request.body ?? {})})),
    exact('POST', '/api/v1/continuity/exchange/context-verify', async ctx => ({status: 200, body: await service.verifyBeforeSend(ctx, ctx.request.body ?? {})})),
    exact('GET', '/api/v1/continuity/exchange/context-preview', async ctx => ({status: 200, body: await service.getPreview(ctx, queryOf(ctx))})),
  ]
}
