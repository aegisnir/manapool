// The History pane's drill-down: the sessions behind a day or a project.
// Pure: no `$`.  scan.py --sessions reads the rows from the transcripts when
// the pane asks (they are never kept); this file filters, merges and sorts
// them, and builds the CSV the Export button writes.

import type { SessRow } from '../types'
import { cap, dollarTxt, dur, fmt, pctTxt } from './numbers.js'

// Most rows the list draws.  The rest are counted under it and are all in
// the export.  A busy day can hold 150+ sessions, and every row is drawn
// text in a pane that redraws whole.
export const DRILL_ROWS = 25

// What the list needs from the History pane's own figures, so a session's
// share of 7D is worked out exactly as the Daily bars are.
export type DrillScale = {
  keys: string[]                  // the range's days, oldest first
  per7: number                    // weighted work units per 1% of 7D (0: unknown, show units)
  usd?: number                    // API-key mode: dollars per work unit (0 or absent: not in dollars)
  weight: (model: string) => number  // a model's measured weight (list units -> weighted)
  dayWork: Record<string, number> // each day's weighted work here, from history.json
  name: (project: string) => string  // a project as shown (Project 1, 2... when hidden)
}

export type DrillLine = {
  sid: string; project: string; start: number; end: number
  turns: number; calls: number; units: number; reread: number
  models: Record<string, number>  // weighted units per model
  top: string                     // the model that did most of the work
}

export type DrillList = {
  lines: DrillLine[]              // every session in the slice, biggest first
  units: number                   // their total
  projects: number                // distinct projects among them
  gone: string[]                  // days with work here but no logs left
}

// The slice: `day` ('' = every day of the range), `project` ('' = all) and,
// with no day, `month` ('YYYY-MM': that month's days in the range; '' = all).
// A day keeps each session's part of that day; over several days a session's
// days are added together.
export const drillList = (rows: SessRow[], scale: DrillScale, day: string, project: string, month = ''): DrillList => {
  const inSlice = (k: string) => (day ? k === day : !month || k.startsWith(`${month}-`))
  const inRange = new Set(scale.keys.filter(inSlice))
  const by = new Map<string, DrillLine>()
  const seenDays = new Set<string>()
  for (const [sid, k, proj, t0, t1, calls, turns, m, r] of rows) {
    if (!inRange.has(k)) continue
    seenDays.add(k)
    if (project && proj !== project) continue
    let ln = by.get(sid)
    if (!ln) {
      ln = { sid, project: proj, start: t0, end: t1, turns: 0, calls: 0, units: 0, reread: 0, models: {}, top: 'other' }
      by.set(sid, ln)
    }
    ln.start = Math.min(ln.start, t0)
    ln.end = Math.max(ln.end, t1)
    ln.turns += turns
    ln.calls += calls
    // The day's re-reading share is weighed by the day's mix, as historyView does.
    let lu = 0, wu = 0
    for (const [name, u] of Object.entries(m)) {
      const x = u * scale.weight(name)
      ln.models[name] = (ln.models[name] ?? 0) + x
      lu += u
      wu += x
    }
    ln.units += wu
    ln.reread += lu > 0 ? r * (wu / lu) : 0
  }
  const lines = [...by.values()]
  for (const ln of lines) ln.top = Object.entries(ln.models).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'other'
  lines.sort((a, b) => b.units - a.units || a.start - b.start)
  const days = scale.keys.filter(inSlice)
  return {
    lines,
    units: lines.reduce((a, l) => a + l.units, 0),
    projects: new Set(lines.map(l => l.project)).size,
    gone: days.filter(k => (scale.dayWork[k] ?? 0) > 0 && !seenDays.has(k)),
  }
}

// A share of 7D as the pane writes it ("~3.2%"), dollars in API-key mode
// (`usd` per unit, "~$1.40"), or work units when there is no 7D reading to
// measure against.
export const workTxt = (units: number, per7: number, usd = 0) =>
  (usd > 0 ? `~${dollarTxt(units * usd)}` : per7 > 0 ? `~${pctTxt(units / per7)}` : fmt(units))

// Times for a row: the clock alone inside one day, the date too over a range.
export const startTxt = (sec: number, oneDay: boolean) => {
  const d = new Date(sec * 1000)
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return oneDay ? time : `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${time}`
}
// From the first reply to the last.  A session of one reply is "<1m".
export const lengthTxt = (l: DrillLine) => (l.end - l.start < 60 ? '<1m' : dur((l.end - l.start) * 1000))

// The export: every session in the slice, never capped.  Project names
// follow the pane (hidden there, hidden here).  Times are local.
const MODELS = ['opus', 'sonnet', 'fable', 'mythos', 'haiku', 'other']
const stamp = (sec: number) => {
  const d = new Date(sec * 1000), p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
export const drillCsv = (list: DrillList, scale: DrillScale) => ({
  header: ['session', 'project', 'start', 'end', 'minutes', 'turns', 'calls', 'pct_of_7d', 'work_units', 'rereading_pct',
    'top_model', ...MODELS.map(m => `${m}_units`)],
  rows: list.lines.map(l => [
    l.sid, scale.name(l.project), stamp(l.start), stamp(l.end), Math.round((l.end - l.start) / 60), l.turns, l.calls,
    scale.per7 > 0 ? +(l.units / scale.per7).toFixed(3) : '', Math.round(l.units),
    l.units > 0 ? Math.round((l.reread / l.units) * 100) : 0, cap(l.top),
    ...MODELS.map(m => Math.round(l.models[m] ?? 0)),
  ]),
})

// The export's file name: the moment it was written, never a project name.
export const drillFile = (ms: number) => {
  const d = new Date(ms), p = (n: number) => String(n).padStart(2, '0')
  return `~/Documents/Mana Pool/manapool-sessions-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.csv`
}
