import {useEffect, useRef, useState} from 'react'
import type {Lang} from '../../../i18n/v220/W02/index.ts'
import {
  buildExchangeBindBody, buildExchangeProbeBody, normalizeExchangeMappings, normalizeExchangeOptions,
  formatExchangeProblem, ExchangeClientError,
} from './index.ts'
import type {ExchangeBrowserPorts, ExchangeMappingRow, ExchangeOptionRow, ExchangeDirection} from './exchange.ts'

// T01 Drive settings section. Inputs are logical keys, scope IDs and direction/policy only;
// never raw disk paths, rclone connection strings, executable paths or arbitrary commands.
type VersionRow = {versionId: string, canonicalVersion: string}

type Props = {
  projectId: string
  lang: Lang
  ports: ExchangeBrowserPorts
  repoId?: string
  onExpired?: () => void
}

export function DriveExchange({projectId, lang, ports, repoId: initialRepoId = '', onExpired}: Props) {
  const en = lang === 'en'
  const [remoteKey, setRemoteKey] = useState('')
  const [rootKey, setRootKey] = useState('')
  const [versionId, setVersionId] = useState('')
  const [repoId, setRepoId] = useState(initialRepoId)
  const [ref, setRef] = useState('main')
  const [direction, setDirection] = useState<ExchangeDirection>('outbox')
  const [pollEnabled, setPollEnabled] = useState(false)
  const [options, setOptions] = useState<ExchangeOptionRow[]>([])
  const [versions, setVersions] = useState<VersionRow[]>([])
  const [rows, setRows] = useState<ExchangeMappingRow[]>([])
  const [selectedMappingId, setSelectedMappingId] = useState<string | null>(null)
  const [selectedRevision, setSelectedRevision] = useState(0)
  const [probeSummary, setProbeSummary] = useState<{version: string, readOnly: boolean, accessMode: string, capabilities: string[]} | null>(null)
  const [status, setStatus] = useState('')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)

  useEffect(() => {
    setRepoId(initialRepoId)
    setVersionId('')
    setSelectedMappingId(null)
    setSelectedRevision(0)
    setProbeSummary(null)
    setStatus('')
    setProblem('')
    if (!projectId) return
    let live = true
    const generation = ++seq.current
    const stale = () => !live || generation !== seq.current

    void (async () => {
      try {
        const [optRaw, mapRaw] = await Promise.all([
          ports.options(projectId).catch(() => null),
          ports.mappings({projectId}).catch(() => null),
        ])
        if (stale()) return
        const opts = normalizeExchangeOptions(optRaw)
        setOptions(opts)
        if (opts[0]) {
          setRemoteKey(opts[0].remoteKey)
          setRootKey(opts[0].rootKey)
        }
        if (mapRaw !== null) setRows(normalizeExchangeMappings(mapRaw))
      } catch { /* per-call handlers surface actionable status on user action */ }

      try {
        const r = await fetch('/api/v1/projects/' + encodeURIComponent(projectId) + '/versions', {credentials: 'same-origin'})
        if (!r.ok || stale()) return
        const body = await r.json() as {data?: unknown}
        const list: VersionRow[] = Array.isArray(body.data)
          ? body.data.flatMap(x => {
              if (!x || typeof x !== 'object') return []
              const o = x as Record<string, unknown>
              return typeof o.versionId === 'string' && o.versionId
                ? [{versionId: o.versionId, canonicalVersion: typeof o.canonicalVersion === 'string' ? o.canonicalVersion : o.versionId}]
                : []
            })
          : []
        if (stale()) return
        setVersions(list)
        if (list[0]) setVersionId(cur => cur || list[0]!.versionId)
      } catch { /* manual logical versionId input stays available */ }
    })()

    return () => { live = true; seq.current++ }
  }, [projectId, initialRepoId])

  function editReset() {
    seq.current++
    setSelectedMappingId(null)
    setSelectedRevision(0)
    setProbeSummary(null)
    setStatus('')
    setProblem('')
  }

  function handleFailure(e: unknown, rev: number) {
    if (rev !== seq.current) return
    if (e instanceof ExchangeClientError && e.status === 401) onExpired?.()
    setProbeSummary(null)
    setStatus('')
    setProblem(formatExchangeProblem(e, lang))
  }

  async function refreshMappings() {
    const list = await ports.mappings({projectId})
    setRows(normalizeExchangeMappings(list))
  }

  async function runProbe() {
    if (busy || !projectId) return
    let body
    try {
      body = buildExchangeProbeBody({projectId, versionId, repoId, ref, remoteKey, rootKey})
    } catch {
      setProblem(formatExchangeProblem({code: 'INVALID_INPUT'}, lang))
      return
    }
    const rev = ++seq.current
    setBusy(true)
    setProblem('')
    setStatus(en ? 'Testing connection…' : '正在测试连接…')
    try {
      const res = await ports.probe(body) as Record<string, unknown>
      if (rev !== seq.current) return
      const policy = res && typeof res === 'object' && res.policy && typeof res.policy === 'object' ? res.policy as Record<string, unknown> : {}
      const ro = res.readOnly === true || policy.readOnly === true
      setProbeSummary({
        version: typeof res.version === 'string' ? res.version : 'unknown',
        readOnly: ro,
        accessMode: ro ? 'readonly' : 'readwrite',
        capabilities: Array.isArray(res.capabilities) ? res.capabilities.filter((x): x is string => typeof x === 'string').slice(0, 20) : [],
      })
      setStatus(en ? 'Connection verified (read-only probe; no test file written).' : '连接测试通过（只读探测，未写入测试文件）。')
    } catch (e) {
      handleFailure(e, rev)
    } finally {
      if (rev === seq.current) setBusy(false)
    }
  }

  async function runBind() {
    if (busy || !projectId) return
    let body
    try {
      const rid = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : 'req-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10)
      body = buildExchangeBindBody({
        projectId, versionId, repoId, ref, remoteKey, rootKey, direction, pollEnabled,
        requestId: rid, revision: selectedMappingId ? selectedRevision : 0,
        ...(selectedMappingId ? {mappingId: selectedMappingId} : {}),
      })
    } catch {
      setProblem(formatExchangeProblem({code: 'INVALID_INPUT'}, lang))
      return
    }
    const rev = ++seq.current
    setBusy(true)
    setProblem('')
    setStatus(en ? 'Saving mapping…' : '正在保存映射…')
    try {
      const saved = await ports.bind(body) as Record<string, unknown>
      if (rev !== seq.current) return
      if (saved && typeof saved.mappingId === 'string' && typeof saved.revision === 'number') {
        setSelectedMappingId(saved.mappingId)
        setSelectedRevision(saved.revision)
      }
      await refreshMappings()
      if (rev !== seq.current) return
      setStatus(en ? 'Mapping saved on Host. Poll preference stored; no background scan started in this step.' : '映射已保存到 Host。已记录轮询偏好；本步骤不启动后台扫描。')
    } catch (e) {
      handleFailure(e, rev)
    } finally {
      if (rev === seq.current) setBusy(false)
    }
  }

  function loadMapping(row: ExchangeMappingRow) {
    editReset()
    setRemoteKey(row.remoteKey)
    setRootKey(row.rootKey)
    setVersionId(row.scope.versionId)
    setRepoId(row.scope.repoId)
    setRef(row.scope.ref)
    setDirection(row.direction)
    setPollEnabled(row.pollEnabled)
    setSelectedMappingId(row.mappingId)
    setSelectedRevision(row.revision)
  }

  const ready = Boolean(projectId && remoteKey && rootKey && versionId && repoId && ref)
  const remoteKeys = [...new Set(options.map(o => o.remoteKey))]
  const rootKeys = [...new Set(options.map(o => o.rootKey))]

  return <section aria-label={en ? 'Drive file exchange' : 'Drive 文件交换'}>
    <h3>Drive {en ? 'file exchange' : '文件交换'} · rclone</h3>
    <p>{en
      ? 'Bind project and version scopes to Host-approved exchange roots using logical keys only. Raw paths, connection strings and commands are not accepted. Startup and existing handoff work without rclone.'
      : '仅使用逻辑键将项目与版本绑定到 Host 获准的交换根目录。不接受原始路径、连接串或任意命令。未安装 rclone 不影响启动与既有交接。'}</p>
    {!projectId ? <p role="note">{en ? 'Select a project before probing or binding an exchange root.' : '请先选择项目，再测试或绑定交换根目录。'}</p> : null}
    <form onSubmit={e => { e.preventDefault(); void runBind() }}>
      <label>{en ? 'Remote key (logical)' : '逻辑 remoteKey'}
        <input name="remoteKey" value={remoteKey} list="t01-drive-remotes" autoComplete="off"
          onChange={e => { editReset(); setRemoteKey(e.target.value) }}/></label>
      <datalist id="t01-drive-remotes">{remoteKeys.map(k => <option key={k} value={k}/>)}</datalist>
      <label>{en ? 'Root key (logical)' : '逻辑 rootKey'}
        <input name="rootKey" value={rootKey} list="t01-drive-roots" autoComplete="off"
          onChange={e => { editReset(); setRootKey(e.target.value) }}/></label>
      <datalist id="t01-drive-roots">{rootKeys.map(k => <option key={k} value={k}/>)}</datalist>
      <label>{en ? 'Version ID' : '版本 ID'}
        <input name="versionId" value={versionId} list="t01-drive-versions" autoComplete="off"
          onChange={e => { editReset(); setVersionId(e.target.value) }}/></label>
      <datalist id="t01-drive-versions">{versions.map(v => <option key={v.versionId} value={v.versionId}>{v.canonicalVersion}</option>)}</datalist>
      <label>{en ? 'Repository ID' : '仓库 ID'}
        <input name="repoId" value={repoId} autoComplete="off"
          onChange={e => { editReset(); setRepoId(e.target.value) }}/></label>
      <label>{en ? 'Branch ref' : '分支 ref'}
        <input name="ref" value={ref} autoComplete="off"
          onChange={e => { editReset(); setRef(e.target.value) }}/></label>
      <label>{en ? 'Direction' : '交换方向'}
        <select name="direction" value={direction} onChange={e => { editReset(); setDirection(e.target.value as ExchangeDirection) }}>
          <option value="outbox">{en ? 'Outbox (send from Tally)' : '发件 outbox（从 Tally 发出）'}</option>
          <option value="inbox">{en ? 'Inbox (receive / read-only source)' : '收件 inbox（接收 / 只读来源）'}</option>
        </select></label>
      <label><input type="checkbox" name="pollEnabled" checked={pollEnabled}
        onChange={e => { editReset(); setPollEnabled(e.target.checked) }}/>
        {en ? 'Poll preference (off by default; manual refresh preferred)' : '轮询偏好（默认关闭，优先手动刷新）'}</label>
      <div>
        <button type="button" disabled={busy || !ready} onClick={() => { void runProbe() }}>{en ? 'Test connection' : '测试连接'}</button>
        <button type="submit" disabled={busy || !ready}>{en ? 'Save mapping' : '保存映射'}</button>
      </div>
    </form>
    {probeSummary ? <dl>
      <div><dt>{en ? 'rclone version' : 'rclone 版本'}</dt><dd>{probeSummary.version}</dd></div>
      <div><dt>{en ? 'Access policy' : '读写策略'}</dt><dd>{probeSummary.readOnly ? (en ? 'Read-only' : '只读') : (en ? 'Read/write' : '可读写')}</dd></div>
      <div><dt>{en ? 'Capabilities' : '能力'}</dt><dd>{probeSummary.capabilities.join(', ')}</dd></div>
    </dl> : null}
    <p role="status">{status || (selectedMappingId ? (en ? `Editing mapping revision ${selectedRevision}` : `正在编辑映射修订 ${selectedRevision}`) : '')}</p>
    {problem ? <p role="alert">{problem}</p> : null}
    <h4>{en ? 'Saved mappings for this project' : '当前项目已保存的映射'}</h4>
    <p>{en ? 'References only; remote targets, credentials and local paths stay on the Host.' : '这里仅显示配置引用；远端目标、凭据与本机路径只保留在 Host。'}</p>
    {rows.length === 0 ? <p>{en ? 'No exchange mapping bound yet.' : '尚未绑定交换映射。'}</p> : <ul>
      {rows.map(row => <li key={row.mappingId}>
        <span>{row.mappingId} · r{row.revision} · {row.direction} · {row.readOnly ? (en ? 'read-only' : '只读') : (en ? 'read/write' : '可读写')} · {row.label}</span>
        <button type="button" onClick={() => loadMapping(row)}>{en ? 'Load' : '载入'}</button>
      </li>)}
    </ul>}
  </section>
}
