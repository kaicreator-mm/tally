// T02 throttled poller for exchange inbox scans. Disabled until explicitly started per key;
// minimum interval floor from Host options can never be lowered by callers; never overlaps itself;
// timer handles are unref'd so Host process exit is never blocked. Injected now/setTimer/clearTimer
// make tests deterministic without real sleeps.

export type PollTickResult = {
  ran: boolean
  reason?: string
  stopped?: boolean
  error?: boolean
  result?: unknown
}

type TimerHandle = {unref?: () => void} | ReturnType<typeof setTimeout>

type Entry = {
  key: string
  run: () => Promise<unknown>
  minIntervalMs: number
  timer: TimerHandle | null
  running: boolean
  lastStartedAt: number | null
  active: boolean
}

export function createExchangePoller(options: {
  minIntervalMs?: number
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => TimerHandle
  clearTimer?: (handle: TimerHandle) => void
} = {}) {
  const floorMs = Math.max(1000, options.minIntervalMs ?? 30000)
  const now = options.now ?? (() => Date.now())
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => {
    const h = setTimeout(fn, ms)
    h.unref?.()
    return h as TimerHandle
  })
  const clearTimer = options.clearTimer ?? ((h: TimerHandle) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const entries = new Map<string, Entry>()

  const schedule = (e: Entry) => {
    if (!e.active) return
    const delay = e.lastStartedAt === null ? e.minIntervalMs : Math.max(50, e.minIntervalMs - (now() - e.lastStartedAt))
    e.timer = setTimer(() => {
      e.timer = null
      if (!e.active) return
      void tick(e.key).catch(() => { /* tick handles its own errors */ })
    }, delay)
    e.timer?.unref?.()
  }

  async function runTick(e: Entry): Promise<PollTickResult> {
    if (!e.active) return {ran: false, stopped: true, reason: 'POLL_DISABLED'}
    if (e.running) return {ran: false, reason: 'POLL_IN_FLIGHT'}
    const t = now()
    if (e.lastStartedAt !== null && t - e.lastStartedAt < e.minIntervalMs) return {ran: false, reason: 'POLL_THROTTLED'}
    e.running = true
    e.lastStartedAt = t
    try {
      const result = await e.run()
      return {ran: true, result}
    } catch (err) {
      const status = err && typeof err === 'object' ? (err as {status?: unknown}).status : undefined
      const code = err && typeof err === 'object' ? (err as {code?: unknown}).code : undefined
      // Authorization revoked or mapping removed: stop automatic polling until explicitly re-enabled.
      if (status === 401 || status === 403 || status === 404 || code === 'FORBIDDEN' || code === 'NOT_FOUND') {
        stop(e.key)
        return {ran: false, stopped: true, error: true, reason: 'POLL_AUTHORIZATION_STOPPED'}
      }
      return {ran: false, error: true, reason: typeof code === 'string' ? code : 'POLL_ERROR'}
    } finally {
      e.running = false
      schedule(e)
    }
  }

  function tick(key: string): Promise<PollTickResult> {
    const e = entries.get(key)
    if (!e || !e.active) return Promise.resolve({ran: false, stopped: true, reason: 'POLL_DISABLED'})
    return runTick(e)
  }

  function start(key: string, run: () => Promise<unknown>, minIntervalMs?: number): void {
    const existing = entries.get(key)
    const interval = Math.max(floorMs, minIntervalMs ?? floorMs)
    if (existing) {
      existing.run = run
      existing.minIntervalMs = interval
      if (existing.timer !== null) clearTimer(existing.timer)
      schedule(existing)
      return
    }
    const e: Entry = {key, run, minIntervalMs: interval, timer: null, running: false, lastStartedAt: null, active: true}
    entries.set(key, e)
    schedule(e)
  }

  function stop(key: string): void {
    const e = entries.get(key)
    if (!e) return
    e.active = false
    if (e.timer !== null) { clearTimer(e.timer); e.timer = null }
    entries.delete(key)
  }

  function stopAll(): void {
    for (const key of [...entries.keys()]) stop(key)
  }

  function status(key: string) {
    const e = entries.get(key)
    if (!e || !e.active) return {enabled: false, running: false, lastStartedAt: null, minIntervalMs: floorMs}
    return {
      enabled: true, running: e.running, lastStartedAt: e.lastStartedAt, minIntervalMs: e.minIntervalMs,
    }
  }

  return {start, stop, stopAll, tick, status}
}

export type ExchangePoller = ReturnType<typeof createExchangePoller>
