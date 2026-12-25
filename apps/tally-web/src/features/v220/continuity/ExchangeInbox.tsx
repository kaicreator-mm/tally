import {useRef, useState} from 'react'
import type {Lang} from '../../../i18n/v220/W02/index.ts'
import {
  INBOX_UI_STATUSES, createExchangeInboxClient, normalizeInboxScan, mergeScanPages, toggleInboxSelection,
  formatInboxStatus, formatInboxProblem, summarizeScanState,
} from './exchange-inbox.ts'
import type {InboxUiScan, ExchangeInboxBrowserClient} from './exchange-inbox.ts'

// T02 inbox & external changes panel. Explicit per-item selection only (no select-all auto-download);
// polling is off until explicitly started; partial/cancelled states explain watermark and writes.

export type ExchangeInboxProps = {
  projectId: string
  versionId: string
  repoId?: string
  branchRef?: string
  mappingId?: string
  lang: Lang
  ports?: ExchangeInboxBrowserClient
  initialScan?: unknown
}

export function ExchangeInbox({projectId, versionId, repoId, branchRef, mappingId: initialMappingId = '', lang, ports, initialScan}: ExchangeInboxProps) {
  const fallbackClient = useRef<ExchangeInboxBrowserClient | null>(null)
  if (!fallbackClient.current) fallbackClient.current = createExchangeInboxClient()
  const client = ports ?? fallbackClient.current

  const [mappingId, setMappingId] = useState(initialMappingId)
  const [scan, setScan] = useState<InboxUiScan | null>(() => initialScan !== undefined ? normalizeInboxScan(initialScan) : null)
  const [selected, setSelected] = useState<string[]>([])
  const [pollEnabled, setPollEnabled] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [problem, setProblem] = useState('')

  const scopeBase = {
    projectId, versionId,
    ...(repoId !== undefined ? {repoId} : {}), ...(branchRef !== undefined ? {ref: branchRef} : {}),
  }
  const newRequestId = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    ? crypto.randomUUID() : 'req-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10)

  async function runManualScan() {
    if (busy || !projectId || !versionId || !mappingId) return
    setBusy(true); setProblem('')
    try {
      const next = await client.scan({...scopeBase, mappingId})
      setScan(next)
      setSelected(cur => cur.filter(k => next.items.some(i => i.itemKey === k)))
    } catch (e) { setProblem(formatInboxProblem(e, lang)) }
    finally { setBusy(false) }
  }

  async function runNextPage() {
    if (busy || !scan?.nextCursor) return
    setBusy(true); setProblem('')
    try {
      const page = await client.scan({cursor: scan.nextCursor, limit: 50})
      setScan(cur => cur ? {...cur, items: mergeScanPages([cur, page]), nextCursor: page.nextCursor} : page)
    } catch (e) { setProblem(formatInboxProblem(e, lang)) }
    finally { setBusy(false) }
  }

  async function runDownloadSelected() {
    if (busy || selected.length === 0 || !mappingId) return
    setBusy(true); setProblem('')
    try {
      const res = await client.download({...scopeBase, mappingId, itemIds: selected, requestId: newRequestId()}) as {cancelled?: unknown, count?: unknown}
      if (res.cancelled === true) setNotice(lang === 'zh-CN' ? '下载已取消，未写入任何回执。' : 'Download cancelled; no receipts committed.')
      else setNotice(lang === 'zh-CN' ? `已下载 ${String(res.count ?? selected.length)} 项到私有暂存（未核实材料，未应用到任务）。` : `Downloaded ${String(res.count ?? selected.length)} item(s) to private staging (unverified, not applied).`)
      setSelected([])
    } catch (e) { setProblem(formatInboxProblem(e, lang)) }
    finally { setBusy(false) }
  }

  async function runPollToggle() {
    if (busy || !mappingId) return
    setBusy(true); setProblem('')
    try {
      const res = await client.poll({...scopeBase, mappingId, action: pollEnabled ? 'stop' : 'start'})
      setPollEnabled(res.enabled === true)
    } catch (e) { setProblem(formatInboxProblem(e, lang)) }
    finally { setBusy(false) }
  }

  return <section className="exchange-inbox" aria-label={lang === 'zh-CN' ? '收件箱与外部变化' : 'Inbox and external changes'}>
    <h3>{lang === 'zh-CN' ? '收件箱与外部变化' : 'Inbox and external changes'}</h3>
    <p>{lang === 'zh-CN'
      ? '扫描只读元数据，不会拉取未选文件或改变任务。选中后才下载到主体私有暂存；缺 READY 的包保持未完成，不降级为散件。'
      : 'Scans read metadata only and never pull unselected files or change tasks. Selected items go to subject-private staging; packages without READY stay incomplete.'}</p>
    <label>{lang === 'zh-CN' ? '映射 ID' : 'Mapping ID'}
      <input name="mappingId" value={mappingId} onChange={e => { setMappingId(e.target.value); setSelected([]) }}/></label>
    <div>
      <button type="button" disabled={busy || !mappingId} onClick={() => { void runManualScan() }}>{lang === 'zh-CN' ? '手动刷新' : 'Refresh inbox'}</button>
      <button type="button" disabled={busy || !mappingId} onClick={() => { void runPollToggle() }}>{pollEnabled ? (lang === 'zh-CN' ? '停止轮询' : 'Stop polling') : (lang === 'zh-CN' ? '启用轮询' : 'Enable polling')}</button>
      <button type="button" disabled={busy || selected.length === 0 || !mappingId} onClick={() => { void runDownloadSelected() }}>{lang === 'zh-CN' ? '下载选中项到暂存' : 'Download selected to staging'}</button>
      {scan?.nextCursor ? <button type="button" disabled={busy} onClick={() => { void runNextPage() }}>{lang === 'zh-CN' ? '加载下一页' : 'Load next page'}</button> : null}
    </div>
    <p>{lang === 'zh-CN'
      ? `轮询默认关闭；当前${pollEnabled ? '已启用（受 Host 最小间隔限制）' : '未启用'}。`
      : `Polling is off by default; currently ${pollEnabled ? 'enabled (throttled by Host minimum interval)' : 'disabled'}.`}</p>
    <ul>{INBOX_UI_STATUSES.map(s => <li key={s}>{formatInboxStatus(s, lang)}: {scan ? (s === 'NEW' ? scan.counts.new : s === 'UPDATED' ? scan.counts.updated : s === 'IMPORTED' ? scan.counts.imported : s === 'CONFLICT' ? scan.counts.conflict : scan.counts.partial) : 0}</li>)}</ul>
    {scan ? <div>
      <p role="status" data-testid="exchange-inbox-coverage">{summarizeScanState(scan, lang)}</p>
      {scan.items.length === 0 ? <p>{lang === 'zh-CN' ? '当前分类下没有项目。' : 'No items in the current categories.'}</p> : <ul>
        {scan.items.map(item => {
          const canCheck = item.downloadable && item.status !== 'IMPORTED'
          return <li key={item.itemKey} data-item-key={item.itemKey}>
            <label><input type="checkbox" name="selectedItem" value={item.itemKey}
              checked={selected.includes(item.itemKey)} disabled={busy || !canCheck}
              onChange={e => setSelected(cur => toggleInboxSelection(cur, item.itemKey, e.target.checked))}/>
              {item.name} · {formatInboxStatus(item.status, lang)} · {item.entryKind}</label>
            {item.limitExceeded ? <span>{lang === 'zh-CN' ? '（超出大小上限，仅列元数据）' : ' (over size limit; metadata only)'}</span> : null}
            {item.weakIdentity ? <span>{lang === 'zh-CN' ? '（弱身份：无稳定来源 ID）' : ' (weak identity: no stable source ID)'}</span> : null}
          </li>
        })}
      </ul>}
    </div> : <p>{lang === 'zh-CN' ? '尚未扫描。点击“手动刷新”读取外部目录元数据。' : 'Not scanned yet. Click Refresh inbox to read external metadata.'}</p>}
    {notice ? <p role="status">{notice}</p> : null}
    {problem ? <p role="alert">{problem}</p> : null}
  </section>
}

export default ExchangeInbox
