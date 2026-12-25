import {Refusal} from '../ports/index.ts'
import type {Context} from '../ports/index.ts'
import type {Step} from '../entry.ts'
import {ExchangeError} from './exchange/service.ts'
import {createMaterialIntakeService, materialNextForCode} from './material-service.ts'
import type {MaterialIntakeService} from './material-service.ts'

// R8.2 T03 material preview / manual classification / confirmation routes. Confirmation delegates to
// R8.1 service.apply (and clients may also call existing POST /continuity/apply directly).

export const MATERIAL_ROUTE_PATHS = [
  'POST /api/v1/continuity/exchange/material-preview',
  'POST /api/v1/continuity/exchange/material-classify',
  'POST /api/v1/continuity/exchange/material-confirm',
] as const

function errorReply(ctx: Context, e: Refusal): {status: number, body: unknown} {
  const next = e instanceof ExchangeError ? e.next : materialNextForCode(e.code)
  const message = e instanceof ExchangeError ? e.safeMessage : e.code
  const error: Record<string, unknown> = {
    code: e.code, traceId: String(ctx.traceId || 'trace'), retryable: e.retryable,
    actions: e.actions.map(String), next, message,
  }
  if (e.path !== undefined) error.path = e.path
  if (e instanceof ExchangeError && e.reason !== undefined) error.reason = e.reason
  return {status: e.status, body: {error}}
}

export function materialRoutes(deps: {service: MaterialIntakeService}): Step[] {
  const {service} = deps
  const exact = (path: string, run: (ctx: Context) => Promise<unknown>): Step => ({
    method: 'POST', path,
    pattern: new RegExp('^' + path + '$'),
    run: async (ctx) => {
      try {
        return {status: 200, body: await run(ctx)}
      } catch (e) {
        if (e instanceof Refusal || e instanceof ExchangeError) return errorReply(ctx, e as Refusal)
        return {
          status: 500,
          body: {error: {code: 'INTERNAL', traceId: String(ctx.traceId || 'trace'), retryable: false, actions: ['retry'], next: '内部预览处理失败，未改工作树；请稍后重试或联系 Host 管理员。', message: 'INTERNAL'}},
        }
      }
    },
  })
  return [
    exact('/api/v1/continuity/exchange/material-preview', ctx => service.preview(ctx, ctx.request.body ?? {})),
    exact('/api/v1/continuity/exchange/material-classify', ctx => service.manualClassify(ctx, ctx.request.body ?? {})),
    exact('/api/v1/continuity/exchange/material-confirm', ctx => service.confirm(ctx, ctx.request.body ?? {})),
  ]
}

export {createMaterialIntakeService}
