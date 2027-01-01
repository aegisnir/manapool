// The History pane's drill-down: the sessions behind a day or a project.
// Pure: no `$`.  scan.py --sessions reads the rows from the transcripts when
// the pane asks (they are never kept); this file filters, merges and sorts
// them, and builds the CSV the Export button writes.

import type { SessAgent, SessParts, SessRow, SessWhy } from '../types'
import { WHY_HIGH, WHY_MIN, cap, causeLabel, causesOf, dollarTxt, dur, fmt, median, pctTxt, quant } from './numbers.js'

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

// Per turn and Main cause (0.10.0): each session's work per turn against
// the usual (the median over every session of the range, so one day's few
// sessions are still measured against many).  Past the usual range (the
// range's upper quartile) a session is high, and gets the first cause
// numbers.ts finds.  `all`: every session of the range (drillList with no
// slice); `why`: scan.py's cause numbers per session.
export type DrillWhy = { ratio: number | null; cause: string; high: boolean }
export const drillWhy = (all: DrillLine[], why: Record<string, SessWhy>): Map<string, DrillWhy> => {
  const per = (l: DrillLine) => (l.turns > 0 && l.units > 0 ? l.units / l.turns : 0)
  const pers = all.map(per).filter(x => x > 0)
  const usual = pers.length >= WHY_MIN ? median(pers) : 0
  // past the usual range: the range's upper quartile (see numbers.ts WHY_HIGH)
  const high = usual > 0 ? Math.max(WHY_HIGH, quant(pers, 0.75) / usual) : WHY_HIGH
  const ws = all.map(l => why[l.sid]).filter((x): x is SessWhy => !!x)
  const sus = ws.map(x => x[0]).filter(x => x > 0), pks = ws.map(x => x[1]).filter(x => x > 0)
  // thinking per turn: its share of the session's work times the work per turn
  const thinks = all.filter(l => why[l.sid]?.[5] !== undefined && per(l) > 0).map(l => (why[l.sid]?.[5] ?? 0) * per(l))
  const out = new Map<string, DrillWhy>()
  for (const l of all) {
    const p = per(l)
    const ratio = usual > 0 && p > 0 ? p / usual : null
    const x = why[l.sid]
    let cause = ''
    if (ratio !== null && ratio > high && x) {
      const nums = {
        startup: x[0], usualStartup: sus.length >= WHY_MIN ? median(sus) : null, peak: x[1],
        usualPeak: pks.length >= WHY_MIN ? median(pks) : null, recaches: x[2], subagents: x[3], trShare: x[4],
        think: (x[5] ?? 0) * p, usualThink: thinks.length >= WHY_MIN ? median(thinks) : null, thinkShare: x[5] ?? 0,
      }
      const first = causesOf(nums)[0]
      cause = first ? causeLabel(first, nums) : ''
    }
    out.set(l.sid, { ratio, cause, high: ratio !== null && ratio > high })
  }
  return out
}

// What a session's work went on, as shares of its work in the range (0 to
// 1).  The first six add up to 1: subagents, writing, thinking, and what the
// session's own replies were sent (start-up, conversation, tool results).
// reread: the part of the sent three that came from the cache (it overlaps
// them, so it is not one of the six).  mcp, skills, claudeMd: the start-up's
// optional parts, as shares of the session's work (null: the log does not
// say).  null for a session with no parts or no work.
export type PartShares = {
  subagents: number; writing: number; thinking: number; startup: number; conversation: number; tools: number
  reread: number; mcp: number | null; skills: number | null; claudeMd: number | null
}
// A session's work in the range, as its parts add up to it (list units).
// partShares divides by it, and the Cost view takes each subagent's share of
// it, so the list under a session and the session's bar say the same.
export const partsWork = (p: SessParts | undefined) =>
  (p ? p.sub + p.out + p.th + p.su[0] + p.su[1] + p.cv[0] + p.cv[1] + p.tr[0] + p.tr[1] : 0)
export const partShares = (p: SessParts | undefined): PartShares | null => {
  if (!p) return null
  const su = p.su[0] + p.su[1], cv = p.cv[0] + p.cv[1], tr = p.tr[0] + p.tr[1]
  const tot = partsWork(p)
  if (!(tot > 0)) return null
  const of = (i: 0 | 1 | 2) => (p.sup ? (su / tot) * p.sup[i] : null)
  return {
    subagents: p.sub / tot, writing: p.out / tot, thinking: p.th / tot, startup: su / tot, conversation: cv / tot, tools: tr / tot,
    reread: (p.su[0] + p.cv[0] + p.tr[0]) / tot, mcp: of(0), skills: of(1), claudeMd: of(2),
  }
}

// A session's subagents, as the list draws them under the session when it
// is opened (scan.py --sessions "agents"): biggest first, the AGENT_ROWS
// biggest, the rest counted under them with their total.  Each row is
// weighed as the session's own row is, by the weight of the model that did
// most of its work, so a row and its session compare.  share: of the
// session's work over the whole range (`sessUnits`): the rows cover the
// range, also when the list shows one day of a longer session.  null for a
// session with no subagent rows.
export const AGENT_ROWS = 10
export type AgentLine = { label: string; kind: string; start: number; end: number; replies: number; model: string; units: number; share: number }
export type AgentList = {
  lines: AgentLine[]   // the biggest, at most AGENT_ROWS
  count: number        // subagent logs (the rows of kind agent or workflow)
  units: number        // every row's work
  share: number        // of the session's work, 0 to 1
  more: number         // rows past the ones drawn
  moreUnits: number    // their work
  moreShare: number
}
// A row's name in the list: the short task description the subagent was
// given, or the log's file name (so it can be found on disk) when there is
// none or Hide Names is on; a workflow's agent says so in front (the end of
// a long name is cut).
const agentName = (label: string, kind: string, desc: string, hide: boolean) => {
  if (kind === 'own') return 'Session log'
  if (kind === 'other') return 'Other logs'
  const name = desc && !hide ? desc : label
  return kind === 'workflow' ? `Workflow · ${name}` : name
}
export const agentList = (rows: SessAgent[] | undefined, weight: (model: string) => number, sessUnits: number, hide = false): AgentList | null => {
  if (!rows?.length) return null
  const of = (u: number) => (sessUnits > 0 ? Math.min(1, u / sessUnits) : 0)
  const all: AgentLine[] = rows.map(([label, lu, replies, start, end, model, kind, desc = '']) => {
    const units = lu * weight(model)
    return { label: agentName(label, kind, desc, hide), kind, start, end, replies, model, units, share: of(units) }
  })
  all.sort((a, b) => b.units - a.units || a.start - b.start)
  const rest = all.slice(AGENT_ROWS)
  const units = all.reduce((a, l) => a + l.units, 0), moreUnits = rest.reduce((a, l) => a + l.units, 0)
  return {
    lines: all.slice(0, AGENT_ROWS), count: rows.filter(r => r[6] === 'agent' || r[6] === 'workflow').length,
    units, share: of(units), more: rest.length, moreUnits, moreShare: of(moreUnits),
  }
}
// A share of the session as the list writes it: whole percents, "<1%" under one.
export const shareTxt = (x: number) => (x > 0 && x < 0.01 ? '<1%' : `${Math.round(x * 100)}%`)
// The line a session with subagents gets under it, which opens the list:
// "21 subagents · 75% of session".  With only side replies in its own log
// there is no log to count.
export const agentsTxt = (a: AgentList) =>
  `${a.count > 0 ? `${a.count} ${a.count === 1 ? 'subagent' : 'subagents'}` : 'Subagents'} · ${shareTxt(a.share)} of session`

// The line under a session a voice call ran beside (scan.py --sessions
// "voice"), in the drill-down and in Costliest sessions.  Only the session's
// own work is in its numbers: the call's spoken replies are not logged.
export const VOICE_TAG = 'Voice call'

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
export const lengthTxt = (l: { start: number; end: number }) => (l.end - l.start < 60 ? '<1m' : dur((l.end - l.start) * 1000))

// The export: every session in the slice, never capped.  Project names
// follow the pane (hidden there, hidden here).  Times are local.
const MODELS = ['opus', 'sonnet', 'fable', 'mythos', 'haiku', 'other']
const stamp = (sec: number) => {
  const d = new Date(sec * 1000), p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
// Nine columns say what each session's work went on, in percent of its
// work over the whole range on screen (also when the list shows one day of a
// longer session).  The first six of them add up to 100.  voice_call (last):
// 1 when a voice call ran beside the session (`voice`, scan.py --sessions).
// New columns go at the end, so a spreadsheet built on an older export still
// lines up.
const pct1 = (x: number | null | undefined) => (x == null ? '' : +(x * 100).toFixed(1))
export const drillCsv = (list: DrillList, scale: DrillScale, why: Map<string, DrillWhy> = new Map(), parts: Record<string, SessParts> = {}, voice: Set<string> = new Set()) => ({
  header: ['session', 'project', 'start', 'end', 'minutes', 'turns', 'calls', 'pct_of_7d', 'work_units', 'rereading_pct',
    'top_model', ...MODELS.map(m => `${m}_units`), 'per_turn_x_usual', 'main_cause',
    'subagents_pct', 'writing_pct', 'thinking_pct', 'startup_pct', 'conversation_pct', 'tool_results_pct',
    'startup_mcp_pct', 'startup_skills_pct', 'startup_claude_md_pct', 'voice_call'],
  rows: list.lines.map(l => {
    const ps = partShares(parts[l.sid])
    return [
      l.sid, scale.name(l.project), stamp(l.start), stamp(l.end), Math.round((l.end - l.start) / 60), l.turns, l.calls,
      scale.per7 > 0 ? +(l.units / scale.per7).toFixed(3) : '', Math.round(l.units),
      l.units > 0 ? Math.round((l.reread / l.units) * 100) : 0, cap(l.top),
      ...MODELS.map(m => Math.round(l.models[m] ?? 0)),
      why.get(l.sid)?.ratio != null ? +why.get(l.sid)!.ratio!.toFixed(2) : '', why.get(l.sid)?.cause ?? '',
      pct1(ps?.subagents), pct1(ps?.writing), pct1(ps?.thinking), pct1(ps?.startup), pct1(ps?.conversation), pct1(ps?.tools),
      pct1(ps?.mcp), pct1(ps?.skills), pct1(ps?.claudeMd), voice.has(l.sid) ? 1 : 0,
    ]
  }),
})

// The export's file name: the moment it was written, never a project name.
export const drillFile = (ms: number) => {
  const d = new Date(ms), p = (n: number) => String(n).padStart(2, '0')
  return `~/Documents/Mana Pool/manapool-sessions-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.csv`
}
