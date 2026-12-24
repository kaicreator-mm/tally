// R8.1 C04 task-detail / continuity pure handoff UI model and transport adapters.
// Plain .ts (no JSX, no node: imports): directly executable by Node strip-types, bundled by esbuild
// and typechecked by Web tsc. Clipboard failure NEVER reports fake success — callers receive the exact
// prompt text for manual copy. Downloads stay local; nothing is sent to any external agent.

import type {TaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
import type {Scope, Handoff} from '../../../../../../packages/tally-contracts/src/continuity/index.ts'
import {parseHandoff} from '../../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  renderHandoffPrompt, buildHandoffContextMarkdown, normalizeHandoffLang,
} from '../../../../../../packages/tally-engineering-business/src/continuity/handoff.ts'
import type {HandoffPackage, HandoffRenderContext, HandoffMode} from '../../../../../../packages/tally-engineering-business/src/continuity/handoff.ts'

export type HandoffUiLang = 'zh-CN' | 'en'

export function handoffUiLang(lang?: string | null): HandoffUiLang {
  return normalizeHandoffLang(lang)
}

export const handoffCopy = {
  'zh-CN': {
    title: '任务交接与外部提示词',
    generate: '生成交接',
    reload: '刷新交接',
    copyExecute: '复制执行',
    copyReview: '复制复核',
    downloadContext: '下载上下文',
    downloadJson: '下载 JSON',
    manualTitle: '手动复制交接文本',
    manualAriaLabel: '手动复制文本',
    manualCopyHint: '自动复制失败，请手动复制下方文本（Ctrl+C / Cmd+C）。导出不代表已发送、接单或执行。',
    manualDownloadHint: '浏览器下载不可用，请手动保存下方上下文文本。',
    copiedExecute: '已复制执行提示词（未发送、未接单、未执行）。',
    copiedReview: '已复制复核提示词（未发送、未接单、未执行）。',
    downloaded: '已下载交接上下文（本地文件，未发送）。',
    downloadedJson: '已下载 Handoff JSON（本地文件，未发送）。',
    generated: '交接已生成。导出成功不代表已发送、外部 Agent 已接单或已开始执行。',
    loaded: '已加载已保存的交接（同一交接 ID）。',
    exportedNotice: '交接已导出：不代表已发送、外部 Agent 已接单或已开始执行。Tally 未派发任何外部 Agent。',
    staleLabel: '基线已过期',
    refsFilteredNotice: '已过滤无权限或私有引用/证据（不显示其内容）',
    loadFailed: '交接加载失败，请重试或手动生成。',
    createFailed: '交接生成失败，请核对登录、权限、任务与基线状态后重试。',
    noHandoffYet: '当前任务尚无已保存交接。点击“生成交接”导出（不会领取租约或启动执行）。',
    loading: '正在读取已保存交接…',
    promptPreview: '交接提示词预览（纯文本）',
    jsonLabel: 'Handoff JSON (v1)',
    returnHelp: '无 Tally 回交',
  },
  en: {
    title: 'Task handoff and prompts',
    generate: 'Generate handoff',
    reload: 'Reload handoff',
    copyExecute: 'Copy execute prompt',
    copyReview: 'Copy review prompt',
    downloadContext: 'Download context',
    downloadJson: 'Download JSON',
    manualTitle: 'Manual copy handoff text',
    manualAriaLabel: 'Manual copy text',
    manualCopyHint: 'Automatic copy failed. Copy the text below manually (Ctrl+C / Cmd+C). Export does not mean sent, accepted or executed.',
    manualDownloadHint: 'Browser download is unavailable. Save the context text below manually.',
    copiedExecute: 'Execution prompt copied (not sent, accepted or executed).',
    copiedReview: 'Review prompt copied (not sent, accepted or executed).',
    downloaded: 'Handoff context downloaded (local file, not sent).',
    downloadedJson: 'Handoff JSON downloaded (local file, not sent).',
    generated: 'Handoff generated. Export success does not mean sent, accepted or executed.',
    loaded: 'Saved handoff loaded (same handoff ID).',
    exportedNotice: 'Handoff exported: this does not mean sent, accepted by an external agent or executed. Tally dispatched no external agent.',
    staleLabel: 'Stale baseline',
    refsFilteredNotice: 'Unauthorized or private references/evidence filtered out (contents hidden)',
    loadFailed: 'Failed to load handoff. Retry or generate a new one.',
    createFailed: 'Failed to create handoff. Check session, permissions, task and baseline, then retry.',
    noHandoffYet: 'No saved handoff for this task yet. Click "Generate handoff" to export (never claims a lease or starts execution).',
    loading: 'Loading saved handoff…',
    promptPreview: 'Handoff prompt preview (plain text)',
    jsonLabel: 'Handoff JSON (v1)',
    returnHelp: 'Return without Tally',
  },
} as const

export type HandoffCopyResult =
  | {ok: true, mode: 'clipboard', text: string}
  | {ok: false, mode: 'manual', text: string, reason: 'CLIPBOARD_UNAVAILABLE' | 'CLIPBOARD_FAILED'}

export async function copyHandoffText(text: string, writeText?: (text: string) => Promise<unknown>): Promise<HandoffCopyResult> {
  try {
    if (writeText) {
      await writeText(text)
      return {ok: true, mode: 'clipboard', text}
    }
    if (typeof navigator === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
      return {ok: false, mode: 'manual', text, reason: 'CLIPBOARD_UNAVAILABLE'}
    }
    // Method call preserves `this` binding required by Chromium Clipboard implementation.
    await navigator.clipboard.writeText(text)
    return {ok: true, mode: 'clipboard', text}
  } catch {
    return {ok: false, mode: 'manual', text, reason: 'CLIPBOARD_FAILED'}
  }
}

export type HandoffDownloadFile = {
  fileName: string
  name: string
  content: string
  mimeType: string
}

function safeFileStem(handoffId: string): string {
  return 'handoff-' + String(handoffId).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 96)
}

export function buildHandoffContextDownload(handoff: Handoff, context?: HandoffRenderContext, lang?: string): HandoffDownloadFile {
  const l = handoffUiLang(lang ?? context?.lang)
  const content = buildHandoffContextMarkdown(handoff, {...(context ?? {}), lang: l})
  const fileName = safeFileStem(handoff.handoffId) + '.md'
  return {fileName, name: fileName, content, mimeType: 'text/markdown;charset=utf-8'}
}

export function buildHandoffJsonDownload(handoff: Handoff): HandoffDownloadFile {
  const fileName = safeFileStem(handoff.handoffId) + '.json'
  return {fileName, name: fileName, content: JSON.stringify(handoff, null, 2), mimeType: 'application/json;charset=utf-8'}
}

export function downloadHandoffFileInBrowser(file: HandoffDownloadFile): void {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('DOWNLOAD_UNAVAILABLE')
  }
  const blob = new Blob([file.content], {type: file.mimeType})
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = file.fileName
  a.rel = 'noopener'
  a.style.display = 'none'
  document.body.appendChild(a)
  try {
    a.click()
  } finally {
    a.remove()
    setTimeout(() => { try { URL.revokeObjectURL(url) } catch { /* best effort */ } }, 1000)
  }
}

export type HandoffClientCreateInput = {
  scope: Scope
  taskKey: TaskKey
  revision: number
  requestId: string
  mode: HandoffMode
  lang: HandoffUiLang
}

export type HandoffClientReadQuery = {
  handoffId?: string
  scope?: Scope
  taskKey?: TaskKey
}

export type HandoffClientPorts = {
  create(input: HandoffClientCreateInput): Promise<unknown>
  read?(query: HandoffClientReadQuery): Promise<unknown>
  copy?(text: string): Promise<unknown>
  download?(file: HandoffDownloadFile): void | Promise<void>
}

function isObj(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

export function unwrapHandoffValue(value: unknown): {handoff: Handoff | null, pkg: Partial<HandoffPackage> | null} {
  if (value === null || value === undefined) return {handoff: null, pkg: null}
  if (isObj(value) && Object.hasOwn(value, 'items')) {
    const items = value.items
    if (Array.isArray(items)) {
      for (const item of items) {
        const r = unwrapHandoffValue(item)
        if (r.handoff) return r
      }
      return {handoff: null, pkg: null}
    }
    return unwrapHandoffValue(items)
  }
  const direct = parseHandoff(value)
  if (direct.ok) return {handoff: direct.value, pkg: null}
  if (isObj(value) && Object.hasOwn(value, 'handoff')) {
    const inner = parseHandoff(value.handoff)
    if (inner.ok) return {handoff: inner.value, pkg: value as Partial<HandoffPackage>}
  }
  return {handoff: null, pkg: null}
}

export function handoffRenderOptions(value: unknown, lang?: string): HandoffRenderContext {
  if (isObj(value) && isObj(value.renderContext)) {
    const ctx = value.renderContext as HandoffRenderContext
    return {...ctx, lang: handoffUiLang(lang ?? ctx.lang)}
  }
  const unwrapped = unwrapHandoffValue(value)
  if (unwrapped.pkg && isObj(unwrapped.pkg.renderContext)) {
    const ctx = unwrapped.pkg.renderContext
    return {...ctx, lang: handoffUiLang(lang ?? ctx.lang)}
  }
  return {lang: handoffUiLang(lang)}
}

export function handoffPromptTexts(handoff: Handoff, renderContext?: HandoffRenderContext, lang?: string): {execute: string, review: string} {
  const ctx: HandoffRenderContext = {...(renderContext ?? {}), lang: handoffUiLang(lang ?? renderContext?.lang)}
  return {
    execute: renderHandoffPrompt(handoff, 'execute', ctx),
    review: renderHandoffPrompt(handoff, 'review', ctx),
  }
}

// ---- HTTP / shell Http transport adapters ----
export type HttpLike = {
  read(path: string): Promise<unknown>
  write(path: string, body?: unknown, csrf?: string, method?: 'POST' | 'DELETE'): Promise<unknown>
}

export type FetchLike = (
  url: string,
  init?: {method?: string, headers?: Record<string, string>, body?: string, credentials?: 'same-origin'},
) => Promise<{status: number, text(): Promise<string>}>

export type HandoffHttpPortOptions = {
  http?: HttpLike
  fetchLike?: FetchLike
  baseUrl?: string
  csrfToken?: string
}

function apiRelative(path: string): string {
  return path.startsWith('/api/v1') ? path.slice('/api/v1'.length) : path
}

function unwrapShellHttpResult(res: unknown): {notFound: boolean, body: unknown} {
  if (isObj(res) && res.ok === false) {
    const failure = isObj(res.failure) ? res.failure : {}
    const code = typeof failure.code === 'string' ? failure.code : 'HANDOFF_HTTP_FAILED'
    if (code === 'NOT_FOUND' || code === 'HANDOFF_NOT_FOUND') return {notFound: true, body: null}
    throw new Error(code)
  }
  if (isObj(res) && res.ok === true && 'value' in res) return {notFound: false, body: res.value}
  return {notFound: false, body: res}
}

export function createHttpHandoffPorts(options: HandoffHttpPortOptions = {}): HandoffClientPorts {
  const baseUrl = options.baseUrl ?? '/api/v1'
  const fullPath = baseUrl.replace(/\/$/, '') + '/continuity/handoff'
  const csrfToken = options.csrfToken

  async function send(method: 'GET' | 'POST', querySuffix: string, payload?: unknown, isRead = false): Promise<{notFound: boolean, body: unknown}> {
    if (options.http) {
      const path = apiRelative(fullPath) + querySuffix
      const res = method === 'GET'
        ? await options.http.read(path)
        : await options.http.write(path, payload, csrfToken)
      return unwrapShellHttpResult(res)
    }
    const fetchFn: FetchLike = options.fetchLike ?? (async (url, init) => {
      if (typeof globalThis.fetch !== 'function') throw new Error('FETCH_UNAVAILABLE')
      const r = await globalThis.fetch(url, init)
      return {status: r.status, text: () => r.text()}
    })
    const headers: Record<string, string> = {}
    if (method === 'POST') headers['content-type'] = 'application/json'
    if (csrfToken !== undefined && method === 'POST') headers['x-csrf-token'] = csrfToken
    const res = await fetchFn(fullPath + querySuffix, {
      method,
      headers,
      ...(payload !== undefined ? {body: JSON.stringify(payload)} : {}),
      credentials: 'same-origin',
    })
    const text = await res.text()
    let parsed: unknown = undefined
    try { parsed = text ? JSON.parse(text) : undefined } catch { parsed = undefined }
    if (res.status === 404 && isRead) return {notFound: true, body: null}
    if (res.status < 200 || res.status >= 300) {
      const errCode = isObj(parsed) && isObj(parsed.error) && typeof parsed.error.code === 'string' ? parsed.error.code : 'HANDOFF_HTTP_' + res.status
      throw new Error(errCode)
    }
    return {notFound: false, body: parsed}
  }

  return {
    create: async input => {
      const scopeBody: Record<string, unknown> = {
        projectId: input.scope.projectId,
        versionId: input.scope.versionId,
        ...(input.scope.repoId ? {repoId: input.scope.repoId} : {}),
        ...(input.scope.ref ? {ref: input.scope.ref} : {}),
      }
      const payload = {
        scope: scopeBody,
        taskKey: input.taskKey,
        revision: input.revision,
        requestId: input.requestId,
        mode: input.mode,
        lang: input.lang,
      }
      const r = await send('POST', '', payload, false)
      return r.body
    },
    read: async query => {
      const params = new URLSearchParams()
      if (query.handoffId) {
        params.set('handoffId', query.handoffId)
      } else {
        const tk = query.taskKey
        const sc = query.scope
        const pid = tk?.projectId ?? sc?.projectId
        const vid = tk?.versionId ?? sc?.versionId
        if (pid) params.set('projectId', pid)
        if (vid) params.set('versionId', vid)
        if (tk?.phase) params.set('phase', tk.phase)
        if (tk?.taskId) params.set('taskId', tk.taskId)
        if (sc?.repoId) params.set('repoId', sc.repoId)
        if (sc?.ref) params.set('ref', sc.ref)
      }
      const qs = params.toString()
      const r = await send('GET', qs ? '?' + qs : '', undefined, true)
      if (r.notFound) return null
      const unwrapped = unwrapHandoffValue(r.body)
      return unwrapped.handoff ? r.body : null
    },
  }
}
