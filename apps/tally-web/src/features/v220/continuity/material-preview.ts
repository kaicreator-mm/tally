import {buildMaterialConfirmDecision, MATERIAL_CATEGORIES} from '../../../../../../packages/tally-engineering-business/src/continuity/material-intake.ts'

// R8.2 T03 browser-safe Web material preview model and HTTP client. Never renders local paths or raw
// server error strings verbatim; never executes material in browser.

const UNSAFE_KEYS = new Set(['localPath', 'rootPath', 'executable', 'argv', 'command'])

function stripUnsafe(value: unknown, depth = 0): unknown {
  if (depth > 12) return null
  if (Array.isArray(value)) return value.map(v => stripUnsafe(v, depth + 1))
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (UNSAFE_KEYS.has(k) || v === undefined) continue
      out[k] = stripUnsafe(v, depth + 1)
    }
    return out
  }
  if (typeof value === 'string') return value.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 4096)
  return value ?? null
}

export function normalizeMaterialPreview(raw: unknown): Record<string, unknown> {
  const o = stripUnsafe(raw)
  return o && typeof o === 'object' && !Array.isArray(o) ? o as Record<string, unknown> : {}
}

const CAT_LABELS: Record<string, readonly [string, string]> = {
  text: ['文本', 'Text'], document: ['文档', 'Document'], prompt: ['提示词', 'Prompt'],
  data: ['数据', 'Data'], code: ['代码', 'Code'], report: ['报告/证据材料', 'Report / evidence material'],
  binary: ['二进制附件', 'Binary attachment'], unknown: ['未识别材料', 'Unrecognized material'],
}

export function formatMaterialCategory(category: unknown, lang: 'zh-CN' | 'en'): string {
  const pair = CAT_LABELS[String(category)] ?? CAT_LABELS.unknown!
  return lang === 'en' ? pair[1] : pair[0]
}

export function formatFailureSummary(summary: unknown, lang: 'zh-CN' | 'en'): string {
  const zh = lang !== 'en'
  if (!summary || typeof summary !== 'object') return zh ? '暂无文本证据摘要。' : 'No text evidence summary.'
  const s = summary as Record<string, unknown>
  const cls = String(s.evidenceClass ?? 'unclassified')
  const top = s.topIssue && typeof s.topIssue === 'object' ? String((s.topIssue as Record<string, unknown>).text ?? '') : ''
  if (cls === 'explicit-failure' || Number(s.realFailureCount) > 0) {
    const issues = Array.isArray(s.priorityIssues) ? s.priorityIssues.map(i => i && typeof i === 'object' ? String((i as Record<string, unknown>).text ?? '') : '').filter(Boolean) : []
    const ordered = top ? [top, ...issues.filter(t => t !== top)] : issues
    return (zh ? '真实失败优先（未核实，需原验证路径核对）：' : 'Real failures first (unverified, check via verifier path): ') + ordered.slice(0, 4).join('；')
  }
  if (cls === 'completion-claim') {
    return zh ? '自报通过/零失败（仅为未核实声明，不作为验证通过证明）。' : 'Self-reported pass / zero failures (unverified claim only, not verification proof).'
  }
  if (cls === 'missing-evidence') {
    return zh ? '缺少验收证据：' + (top || '需补充原始证据') : 'Missing acceptance evidence: ' + (top || 'original evidence required')
  }
  return zh ? '文本材料仅作未核实依据，未识别到确定失败标记。' : 'Text material is unverified evidence only; no definite failure marker.'
}

export function formatDatasetSummary(data: unknown, lang: 'zh-CN' | 'en'): string {
  const zh = lang !== 'en'
  if (!data || typeof data !== 'object') return ''
  const d = data as Record<string, unknown>
  const rows = Number(d.rowCount ?? 0), dup = Number(d.duplicateCount ?? 0)
  const errs = Array.isArray(d.parseErrors) ? d.parseErrors.length : 0
  const lines = Array.isArray(d.parseErrors) ? d.parseErrors.slice(0, 5).map(e => e && typeof e === 'object' ? String((e as Record<string, unknown>).line ?? '') : '').join(', ') : ''
  return zh
    ? `行数 ${rows}，重复 ${dup} 行，坏行/解析失败 ${errs} 处${lines ? '（行号 ' + lines + '）' : ''}；不直接训练，未宣称全量验证通过。`
    : `${rows} rows, ${dup} duplicate(s), ${errs} parse failure(s)${lines ? ' (lines ' + lines + ')' : ''}; not for direct training or full validation claims.`
}

export function formatCodeSummary(code: unknown, lang: 'zh-CN' | 'en'): string {
  const zh = lang !== 'en'
  if (!code || typeof code !== 'object') return ''
  const c = code as Record<string, unknown>
  const n = Array.isArray(c.files) ? c.files.length : 0
  const base = c.baselineMatch === true ? (zh ? '基线匹配' : 'baseline matches') : c.baselineMatch === false ? (zh ? '基线不符或存在冲突' : 'baseline mismatch or conflict') : (zh ? '基线未核实' : 'baseline unverified')
  return (zh ? `静态差异预览：${n} 个文件，+${Number(c.additions ?? 0)}/-${Number(c.deletions ?? 0)}，${base}；仅静态审阅，未执行任何脚本或修改工作树。`
    : `Static diff preview: ${n} file(s), +${Number(c.additions ?? 0)}/-${Number(c.deletions ?? 0)}, ${base}; read-only static review only, nothing executed or modified.`)
}

export {buildMaterialConfirmDecision, MATERIAL_CATEGORIES}

export type MaterialPreviewBrowserClient = {
  preview: (body: unknown) => Promise<Record<string, unknown>>
  manualClassify: (body: unknown) => Promise<Record<string, unknown>>
  confirm: (body: unknown) => Promise<Record<string, unknown>>
}

function pick(src: unknown, keys: readonly string[]): Record<string, unknown> {
  const o = src && typeof src === 'object' ? src as Record<string, unknown> : {}
  const out: Record<string, unknown> = {}
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k]
  return out
}

export function createMaterialPreviewClient(options: {
  fetchLike?: (url: string, init?: RequestInit) => Promise<Response>
  baseUrl?: string
} = {}): MaterialPreviewBrowserClient {
  const baseUrl = options.baseUrl ?? '/api/v1'
  const fetchLike = options.fetchLike ?? ((url: string, init?: RequestInit) => fetch(url, init))
  let csrfCache: string | null = null

  async function csrf(): Promise<string> {
    if (csrfCache) return csrfCache
    const res = await fetchLike(baseUrl + '/session', {method: 'GET', credentials: 'same-origin'})
    const body = await res.json().catch(() => null) as unknown
    if (!res.ok || !body || typeof body !== 'object' || !(body as {session?: {csrfToken?: unknown}}).session
      || typeof (body as {session: {csrfToken?: unknown}}).session.csrfToken !== 'string') {
      throw Error('SESSION_REQUIRED')
    }
    csrfCache = (body as {session: {csrfToken: string}}).session.csrfToken
    return csrfCache
  }

  async function post(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const token = await csrf()
    const res = await fetchLike(baseUrl + path, {
      method: 'POST', credentials: 'same-origin',
      headers: {'content-type': 'application/json', 'x-csrf-token': token}, body: JSON.stringify(body),
    })
    const parsed = await res.json().catch(() => null) as unknown
    if (!res.ok || !parsed || typeof parsed !== 'object') {
      const code = parsed && typeof parsed === 'object' && (parsed as {error?: {code?: unknown}}).error && typeof (parsed as {error: {code?: unknown}}).error.code === 'string'
        ? (parsed as {error: {code: string}}).error.code : 'MATERIAL_REQUEST_FAILED'
      throw Error(code)
    }
    return parsed as Record<string, unknown>
  }

  return {
    preview: body => post('/continuity/exchange/material-preview', pick(body, ['projectId', 'versionId', 'repoId', 'ref', 'scope', 'stagingId', 'category', 'baselineCommit'])),
    manualClassify: body => post('/continuity/exchange/material-classify', pick(body, ['projectId', 'versionId', 'repoId', 'ref', 'scope', 'stagingId', 'category', 'reason', 'expectedRevision'])),
    confirm: body => post('/continuity/exchange/material-confirm', pick(body, ['projectId', 'versionId', 'repoId', 'ref', 'scope', 'previewId', 'sourceDigest', 'expectedRevision', 'requestId', 'decisions'])),
  }
}
