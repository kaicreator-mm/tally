// R8.1 H04 GitHub adapter-local pure body excerpt helper (self-contained, zero imports).
// Kept inside adapters/github so the adapter satisfies H04's published-surface boundary:
// adapters may import only their own files, H01/H02 ports/storage and public contract roots.
// Same pure bounded, secret-redacted gap-preserving excerpt contract as business material-brief smartBodyExcerpt;
// never executes commands, never authorizes or proves task completion.

const SECRET_REPLACE = /(?:bearer\s+\S+|gh[pousr]_[A-Za-z0-9]{10,}|github_pat_\S+|\bsk-[A-Za-z0-9]{12,}|token=\S*|password=\S*|-----BEGIN [A-Z ]*PRIVATE KEY)/gi
const SECRET_TEST = /(?:bearer\s|gh[pousr]_[A-Za-z0-9]{10,}|github_pat_|\bsk-[A-Za-z0-9]{12,}|token=|password=|-----BEGIN [A-Z ]*PRIVATE KEY)/i
const GAP_LINE_RE = /(缺少|缺失|失败|缺口|未通过|不通过|未完成|ENOENT|ERR!|\bFAIL(?:ED|URE)?\b|\bmissing\b|\bfailure\b)/i
const STRONG_GAP_RE = /(?:缺少|缺失|失败|ENOENT|\bFAIL\b)/i
const STRONG_GAP_GLOBAL = /(缺少|缺失|失败|ENOENT|\bFAIL\b)/gi

function oneLineRedacted(value: unknown): string {
  if (typeof value !== 'string') return ''
  const cleaned = value.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(SECRET_REPLACE, '[redacted]').trim()
  if (!cleaned || SECRET_TEST.test(cleaned)) return cleaned ? '[redacted]' : ''
  return cleaned
}

export function smartBodyExcerpt(raw: unknown, max = 520): string {
  if (typeof raw !== 'string' || !raw.trim()) return ''
  const budget = Math.max(40, Math.min(560, Math.floor(max)))
  const collapsed = oneLineRedacted(raw)
  if (!collapsed) return ''

  const lines: {index: number, text: string, score: number}[] = []
  const rawLines = raw.split(/\r?\n| … /).slice(0, 2000)
  for (let i = 0; i < rawLines.length; i++) {
    const text = oneLineRedacted(rawLines[i])
    if (!text || !GAP_LINE_RE.test(text)) continue
    const strong = text.match(STRONG_GAP_GLOBAL)?.length ?? 1
    lines.push({index: i, text, score: strong})
  }
  if (collapsed.length <= budget && lines.every(l => collapsed.includes(l.text))) return collapsed
  if (lines.length === 0) {
    const out = collapsed.slice(0, budget).trim()
    return SECRET_TEST.test(out) ? '[redacted]' : out
  }

  const selected = [...lines]
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 3)
    .sort((a, b) => a.index - b.index)

  const windows: string[] = []
  for (const l of selected) {
    const m = STRONG_GAP_RE.exec(l.text) ?? GAP_LINE_RE.exec(l.text)
    const pos = m ? m.index : 0
    const start = Math.max(0, pos - 50)
    windows.push(l.text.slice(start, start + 240).trim())
  }

  const headLen = Math.min(collapsed.length, Math.floor(budget * 0.38))
  const fit = (head: string): string => {
    let out = head
    for (const w of windows) {
      if (!w) continue
      if (out.includes(w)) continue
      const joiner = out ? ' … ' : ''
      const candidate = out + joiner + w
      if (candidate.length <= budget) {
        out = candidate
      } else {
        const room = budget - out.length - joiner.length
        if (room >= 48) out = (out + joiner + w.slice(0, room)).trim()
      }
    }
    return out.slice(0, budget).trim()
  }

  let result = fit(collapsed.slice(0, headLen))
  if (windows.some(w => w && !result.includes(w.slice(0, 40)))) {
    result = fit(collapsed.slice(0, Math.min(60, headLen)))
  }
  result = result.replace(SECRET_REPLACE, '[redacted]').trim().slice(0, budget).trim()
  if (!result || SECRET_TEST.test(result)) return '[redacted]'
  return result
}
