// Mana Pool's numbers: constants, formatting, and `derive`, which works out
// every figure the band, the /manapool reply and the alerts show.  Pure: no
// `$`, no colours.  Imports nothing from the rest of the mod.

import type { LedgerRow, Money, Sample, Session, Turn, View, Why, Win } from '../types'

// The slash command.
export const CMD = 'manapool'

// What /manapool history answers.  The pane opens on the computer the session
// runs on.  A command sent over Remote Control (origin `bridge`: the phone app
// or the web) may come from an app that shows no panes: the iPhone app showed
// none when checked on 2026-12-03, yet the reply said "History opened."  So
// from there the reply says where it opened, and doesn't claim it shows.
export const historyReply = (origin: string | undefined) =>
  origin === 'bridge' ? 'History opened on the remote computer.  This app may not show it.' : 'History opened.'

// Window lengths in seconds.  Named windows are always there; a kind read
// from data may not be, so a lookup by name can be undefined.
type ByKind = { readonly five_hour: number; readonly seven_day: number; readonly [kind: string]: number | undefined }
export const SPAN: ByKind = { five_hour: 5 * 3600, seven_day: 7 * 86400 }
// A window's totals when the scan returned none for it: zero, so the band draws.
export const NO_TOKENS = { input: 0, output: 0, cache_write: 0, cache_read: 0, messages: 0, units: 0, listUnits: 0, models: {} }
// The prompt cache keeps the conversation for an hour after each reply
// (Claude Code asks for the 1-hour kind), then the next message pays to reload it.
export const TTL_MS = 60 * 60 * 1000
// Weakest first, Haiku to Mythos, as the chart legends (LEGEND_ORDER): the
// Other models table, the session's per-model figures and the manual's model
// table.  scan.py prices the same five.
export const MODELS = ['haiku', 'sonnet', 'opus', 'fable', 'mythos']
// Units per token at list prices (1 unit = one Sonnet 5.5 input token, $2 per
// million): input, output, cache write, cache read.  scan.py sends the weights
// in use (per model version, moved toward your own meter ticks as they build
// up); this is only the fallback before the first scan.
export const LISTW: Record<string, number[]> = {
  mythos: [4, 20, 8, 0.1], fable: [4, 20, 8, 0.1], opus: [2, 10, 4, 0.1], sonnet: [1, 5, 2, 0.05], haiku: [0.05, 0.25, 0.1, 0.005],
}
// Saved per-session entries (ses:<id>, alerts:<id>) are dropped after this
// long unused.  The whole store is capped at 4 MiB by Claude Code.
export const KEEP_SESSION_MS = 7 * 86400e3
export const MAX_SESSIONS = 40
export const MAX_LEDGER = 3000
// Ledger rows built under an older accounting rule are kept for the record but
// left out of every chart and comparison: they priced work differently.  Must
// equal RULE in scan.py (a test checks).
const LEDGER_RULE = 4
export const current = (r: LedgerRow) => (r.rule ?? 0) >= LEDGER_RULE
// Work per 1% counts only the points the work here moved (scan.py here_pts:
// keep equal).  The points moved elsewhere are in the meter but not in the
// work, so leaving them in would show a window used partly in the cloud as a
// smaller limit too.  Rows keep the plain figure, so old rows are corrected
// here as well.  Under 3 points of work here, a window has no figure.
export const herePts = (r: LedgerRow) => r.pct - (r.outside ?? 0)
export const herePer1 = (r: LedgerRow) => (herePts(r) >= 3 && (r.per1 ?? 0) > 0 ? ((r.per1 as number) * r.pct) / herePts(r) : 0)
// A runway shorter than this raises one system notification per 5H window.
export const WALL_MS = 30 * 60 * 1000

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------
export const fmt = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : `${Math.round(n)}`
// Rounds down, so the last minute of a countdown read "0m" and looked stuck:
// under a minute (but not yet over) is "<1m".  "0m" is kept for none left.
export const dur = (ms: number) => {
  if (ms > 0 && ms < 60000) return '<1m'
  const m = Math.max(0, Math.floor(ms / 60000))
  return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}
export const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
export const day = (ms: number) =>
  new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
export const grp = (n: number) => Math.round(n).toLocaleString('en-US')
// Work units as Opus dollars at list price: 1 unit is $2 per million tokens
// (scan.py), and the History pane's and manual's figures are weighed to the Opus ruler.  Not
// what a subscription costs; what the same work would cost through the API.
export const UNITS_PER_USD = 5e5
export const usd = (n: number) => `$${(n / UNITS_PER_USD).toFixed(2)}`
// A dollar amount (API-key mode): cents under $100, whole dollars above.
export const dollarTxt = (x: number) => (x < 0.005 ? '<$0.01' : x < 100 ? `$${x.toFixed(2)}` : `$${Math.round(x)}`)
// A share of the 5H limit: two decimals under 0.1, one above.
export const pctTxt = (x: number) => (x < 0.005 ? '<0.01%' : x < 0.1 ? `${x.toFixed(2)}%` : x >= 100 ? `${Math.round(x)}%` : `${x.toFixed(1)}%`)
export const cap = (k: string) => k.charAt(0).toUpperCase() + k.slice(1)
export const keyOf = (id: string) => {
  const m = (id || '').toLowerCase()
  // Mythos is priced per version (5, 5.1, 5.2, as Fable); one with no listed
  // price (Mythos Preview) stays unpriced like any unknown model (scan.py key_of).
  return m.includes('mythos') ? (['5', '5.1', '5.2'].includes(verOf(id)) ? 'mythos' : '') : m.includes('fable') ? 'fable' : m.includes('opus') ? 'opus' : m.includes('haiku') ? 'haiku' : m.includes('sonnet') ? 'sonnet' : ''
}
// "claude-haiku-4-5-20251001" -> "4.5" (same rule as scan.py's ver_of)
const verOf = (id: string) => {
  const m = /(?:fable|mythos|opus|sonnet|haiku)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/.exec((id || '').toLowerCase())
  return m ? m[1] + (m[2] ? `.${m[2]}` : '') : ''
}
// The value q of the way up the list (0.75: the upper quartile), between
// neighbours where it falls between two (as scan.py quantile).
export const quant = (a: number[], q: number) => {
  if (a.length === 0) return 0
  const s = [...a].sort((x, y) => x - y)
  const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i)
  return s[lo]! + (s[hi]! - s[lo]!) * (i - lo)
}
export const median = (a: number[]) => {
  if (a.length === 0) return 0
  const s = [...a].sort((x, y) => x - y)
  const n = s.length
  return n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2
}

// ---------------------------------------------------------------------------
// Why a session costs more (scan.py's Why, on the session).  One rule for
// the band's Per turn row and the History drill-down's Main cause, checked
// in this order:
//   start-up       1.5x the usual start-up or more (an MCP server, a big CLAUDE.md)
//   long context   a peak context 2x the usual peak or more (every turn re-reads it)
//   tool results   half or more of the context past the start-up
//   cache misses   3 or more replies that paid the whole context again
//   subagents      3 or more (each pays its own start-up)
//   thinking       thinking per turn 2x the usual or more, and a quarter or
//                  more of the session's work (the effort setting drives it)
// A cause is named only when the session is past the usual range of per
// turn (the upper quartile of recent sessions): within it, it is Usual,
// whatever its parts look like.  Per turn spreads widely (in real logs the
// upper quartile was 2 to 2.5x the median), so a fixed 1.5x called 4 in 10
// sessions high.
// ---------------------------------------------------------------------------
// The usual range's top and the very-high mark, as times the median, are
// never under these floors: when every session is alike the quartiles sit
// near 1x, and 1.1x is not worth an amber pill.  They also serve a session
// saved before 0.10.0 had the quartiles.
export const WHY_HIGH = 1.5  // floor: past the upper quartile (amber, a cause is named)
export const WHY_BAD = 3     // floor: past 9 in 10 sessions (red)
export const WHY_MIN = 5     // sessions needed for a usual, as scan.py
export type WhyNums = {
  startup: number; usualStartup: number | null; peak: number; usualPeak: number | null
  trShare: number; recaches: number; subagents: number
  // thinking per turn (work units), its usual, and its share of the work (0 to 1)
  think: number; usualThink: number | null; thinkShare: number
}
export type CauseKey = 'startup' | 'long' | 'tools' | 'recache' | 'subagents' | 'thinking'
export const causesOf = (x: WhyNums): CauseKey[] => {
  const c: CauseKey[] = []
  if (x.usualStartup && x.startup >= 1.5 * x.usualStartup) c.push('startup')
  if (x.usualPeak && x.peak >= 2 * x.usualPeak) c.push('long')
  if (x.trShare >= 0.5) c.push('tools')
  if (x.recaches >= 3) c.push('recache')
  if (x.subagents >= 3) c.push('subagents')
  if (x.usualThink !== null && x.think >= 2 * x.usualThink && x.thinkShare >= 0.25) c.push('thinking')
  return c
}
// Thinking against usual: times usual, or its share of the work when the
// usual is none at all (sessions that never think).
const thinkTxt = (x: WhyNums) =>
  x.usualThink ? `${(x.think / x.usualThink).toFixed(1)}x usual` : `${Math.round(x.thinkShare * 100)}% of work`
// The drill-down's Main cause: the first cause, as a short label.
export const causeLabel = (k: CauseKey, x: WhyNums) =>
  k === 'startup' ? `Start-up ${fmt(x.startup)}` : k === 'long' ? `Long context ${fmt(x.peak)}`
    : k === 'tools' ? `Tool results ${Math.round(x.trShare * 100)}%` : k === 'recache' ? `Cache misses: ${x.recaches}`
      : k === 'subagents' ? `Subagents: ${x.subagents}`
        : `Thinking ${thinkTxt(x)}`
// Per turn against usual as a pill: Usual (green) within the usual range, the ratio
// past it (amber; red past 9 in 10 sessions), or Learning (blue) under 5 sessions.
// high / top: the usual range's top and the very-high mark as times usual.
export const perTurnPill = (ratio: number | null, why: string, high = WHY_HIGH, top = WHY_BAD): Pill =>
  ratio === null ? { lvl: 1, label: 'Learning', why }
    : ratio > top ? { lvl: 3, label: `${ratio.toFixed(1)}x usual`, why }
      : ratio > high ? { lvl: 2, label: `${ratio.toFixed(1)}x usual`, why }
        : { lvl: 0, label: 'Usual', why, fine: true }

// The band's view of a session's Why.  ctxTok: the context now as Claude Code
// reports it; the split (as of the newest reply) is scaled to it, so the bar
// and the Context row agree.
export type WhyView = {
  split: [number, number, number] | null  // start-up, conversation, tool results (tokens)
  bar: boolean                            // the Context row draws the split as a bar
  text: string                            // the Per turn row
  pill: Pill
  top: string | null                      // the optional part furthest over its usual
}
export const whyView = (w: Why, ctxTok: number): WhyView => {
  let split: [number, number, number] | null = null
  if (w.split) {
    const tot = w.split[0] + w.split[1] + w.split[2]
    const k = tot > 0 && ctxTok > 0 ? ctxTok / tot : 1
    split = [w.split[0] * k, w.split[1] * k, w.split[2] * k]
  }
  const tr = split ? split[2] : 0
  const past = split ? split[1] + split[2] : 0
  const nums: WhyNums = {
    startup: w.startup, usualStartup: w.usualStartup, peak: w.peak, usualPeak: w.usualPeak,
    trShare: past > 0 ? tr / past : 0, recaches: w.recaches, subagents: w.subagents,
    think: (w.think ?? 0) * (w.perTurn ?? 0), usualThink: w.usualThink ?? null, thinkShare: w.think ?? 0,
  }
  const ratio = w.perTurn !== null && w.usualPerTurn ? w.perTurn / w.usualPerTurn : null
  // The optional part (MCP server, CLAUDE.md, skill list) most over its usual.
  let topPart: string | null = null, gap = 0
  for (const [, name, tok, opt, usual] of w.parts) {
    if (opt && tok - (usual ?? 0) > gap) { gap = tok - (usual ?? 0); topPart = name }
  }
  // the usual range's top and the very-high mark, as times usual
  const high = w.perTurnHigh && w.usualPerTurn ? Math.max(WHY_HIGH, w.perTurnHigh / w.usualPerTurn) : WHY_HIGH
  const top = w.perTurnTop && w.usualPerTurn ? Math.max(WHY_BAD, high, w.perTurnTop / w.usualPerTurn) : WHY_BAD
  const causes = ratio !== null && ratio > high ? causesOf(nums) : []
  const bits = causes.map(k =>
    k === 'startup' ? `start-up +${fmt(w.startup - (w.usualStartup ?? 0))}${topPart ? ` (${topPart})` : ''}`
      : k === 'long' ? `long context ${fmt(w.peak)}`
        : k === 'tools' ? `tool results ${fmt(tr)}`
          : k === 'recache' ? `${w.recaches} cache misses`
            : k === 'subagents' ? `${w.subagents} subagents`
              : `thinking ${thinkTxt(nums)}`)
  // The bar shows only when there is more than start-up to see: while the
  // conversation and tool results are under 2% of the context (turn 1 is all
  // start-up), it would be one colour and a sliver.
  const bar = !!split && split[0] + split[1] + split[2] > 0 && (split[1] + split[2]) / (split[0] + split[1] + split[2]) >= 0.02
  // With no cause to name, the row says how the turns compare with usual,
  // not the sizes the Context bar already names.  Start-up stays
  // only while the bar is hidden, so it is shown once either way.
  const range = ratio === null ? 'usual after 5 sessions'
    : ratio > high ? 'no single cause'
      : `${ratio.toFixed(1)}x usual · within usual range`
  const text = bits.length ? bits.join(' · ') : [bar ? '' : `start-up ${fmt(w.startup)}`, range].filter(Boolean).join(' · ')
  const why = ratio === null
    ? `${fmt(w.perTurn ?? 0)} work units a turn; a usual needs 5 earlier sessions to compare with`
    : `${ratio.toFixed(1)}x the usual work per turn (median of ${w.n} sessions)` +
      `; start-up ${fmt(w.startup)}${w.usualStartup ? ` (usual ${fmt(w.usualStartup)})` : ''}` +
      `; largest context ${fmt(w.peak)}${w.usualPeak ? ` (usual ${fmt(w.usualPeak)})` : ''}` +
      (w.recaches ? `; ${w.recaches} cache miss${w.recaches === 1 ? '' : 'es'}` : '') +
      (w.subagents ? `; ${w.subagents} subagent${w.subagents === 1 ? '' : 's'}` : '') +
      (w.think ? `; thinking ${Math.round(w.think * 100)}% of the work` : '')
  return { split, bar, text, pill: perTurnPill(ratio, why, high, top), top: topPart }
}

// The Advisor row: calls the session made to the advisor (a stronger model
// it consults), which the reply's own token counts leave out.  Not in the
// work count: Limit check divides that by the meter, and in one account's
// logs advisor work did not move the 5H meter (see the manual).  In API-key
// mode it is billed and already inside the session's cost, so its share of
// that is shown as dollars at list price.
export const advisorText = (a: [number, number, number], money: boolean) =>
  `${a[0]} call${a[0] === 1 ? '' : 's'} · ` +
  (money ? `~${dollarTxt(a[2] / UNITS_PER_USD)} of session cost` : `${fmt(a[1])} tokens · not in work count`)

// ---------------------------------------------------------------------------
// The numbers behind every row, worked out once from the saved view so the
// band, the /manapool text and the alerts always agree.  Pure: no `$`.
// ---------------------------------------------------------------------------
// fine: a good verdict that the Full band leaves off (0.11.0), so only what
// needs a look carries a symbol.  Mini still shows it, as its summary.
export type Pill = { lvl: number; label: string; why: string; fine?: boolean }
type Runway = { r: number; text: string; bad: boolean; leftMs: number }

// One window's readings from its newest used limit reset on (all of them if
// none was used), oldest first.  A reset (rs, see types) gives the window back
// some of its percent with the same resetsAt, so readings before it say
// nothing about the meter now: the bar, pace and runway count from it.
export const sinceReset = (list: Sample[]): Sample[] => {
  const L = [...list].sort((a, b) => a.at - b.at)
  let from = 0
  L.forEach((x, i) => { if (x.rs !== undefined) from = i })
  return L.slice(from)
}

// The reading of a window that holds the most use, and that use in points.  A
// used limit reset gives points back (rs) while the window's work goes on
// counting from its start, so they are added again: 60%, reset to 0%, then
// 70% is 130 points of work, not 70.  ok: which readings may be picked (all
// count towards the points given back).  null: none.
export const mostUsed = (list: Sample[], ok: (s: Sample) => boolean = () => true): { s: Sample; pts: number } | null => {
  let back = 0, top: { s: Sample; pts: number } | null = null
  for (const s of [...list].sort((a, b) => a.at - b.at)) {
    back += s.rs ?? 0
    if (ok(s) && (!top || s.pct + back > top.pts)) top = { s, pts: s.pct + back }
  }
  return top
}
// The meter at a moment (epoch seconds): the last reading at or before it, 0
// before the first.  Not the highest so far, which a used reset makes wrong.
export const pctAt = (list: Sample[], t: number) => {
  let last: Sample | undefined
  for (const s of list) if (s.at <= t && (!last || s.at >= last.at)) last = s
  return last ? last.pct : 0
}

export const derive = (v: View, last: number | null, now: number) => {
  const w5 = v.wins.find(w => w.kind === 'five_hour')
  const w7 = v.wins.find(w => w.kind === 'seven_day')
  const ses: Session | undefined = v.session
  const W = v.weights ?? LISTW
  // Weights for a call whose prompt is `prompt` tokens long: past a model's
  // long-prompt threshold (Haiku 5.5 over 100k) its higher tier applies.
  const wAt = (k: string, prompt: number) => {
    const lg = v.long?.[k]
    return lg && prompt > lg.over ? lg.w : (W[k] ?? LISTW[k] ?? LISTW.sonnet!)
  }
  const rate = v.rate ?? 0
  // API-key mode (v.money, see register.tsx): no limit meter, so every cost
  // is in dollars at list price, scaled to agree with Claude Code's own
  // /cost.  pc() then gives dollars, and amt() writes them with a $.
  const money = v.money
  const ok = money ? true : rate > 0
  const pc = (u: number) => (money ? (u / UNITS_PER_USD) * money.scale : u * rate) // work units -> % of 5H, or $
  const amt = (x: number) => (money ? dollarTxt(x) : pctTxt(x))
  // How long the prompt cache lives: Claude Code's own figure in API-key
  // mode (often 5 minutes there), else the 1 hour Claude Code asks for.
  const ttl = money?.ttlMs ?? TTL_MS
  const turns: Turn[] = ses?.turns ?? []
  const done = turns.filter(t => !t.live)
  const lt = done[done.length - 1]
  // The last turn's cost: Claude Code's own figure in API-key mode when it
  // has one for that turn, else Mana Pool's.
  const ltCost = lt ? (money?.turns[String(lt.t)] ?? pc(lt.u)) : 0
  // your model: the one Claude Code reports, else the one the last turn ran on.
  // A reported model with no list price (Mythos today) stays itself: `me` is
  // '' and every forecast priced on it reads "unpriced" instead of borrowing
  // the price of whatever model ran before.
  const curModel = v.model ?? ''
  const me = keyOf(curModel) || (curModel ? '' : lt?.k || 'sonnet')
  const curFam = me || (/claude-([a-z]+)/.exec(curModel.toLowerCase())?.[1] ?? curModel.toLowerCase())
  const meName = cap(curFam)

  // --- the meters: hundredths, pace, runway ---
  // The meter moves in whole points.  The hundredths estimate how far toward
  // the next point you are: list units since the last real tick over the size
  // of the last three real ticks (in the same units).
  const ticksOf = (w: Win) => sinceReset(v.samples.filter(x => x.kind === w.kind && x.resetsAt === w.resetsAt))
  const est = (w: Win) => {
    const L = ticksOf(w)
    const useLu = L.length > 0 && L.every(x => typeof x.lu === 'number') && typeof w.tokens.listUnits === 'number'
    const val = (x: Sample) => (useLu ? (x.lu as number) : (x.fresh ?? 0))
    const cur = useLu ? (w.tokens.listUnits as number) : w.tokens.input + w.tokens.output + w.tokens.cache_write
    const sizes: number[] = []
    for (let i = 1; i < L.length; i++) {
      const a = L[i - 1]!, b = L[i]!
      const dp = b.pct - a.pct
      if (dp > 0 && val(b) > val(a)) sizes.push((val(b) - val(a)) / dp)
    }
    const recent = sizes.slice(-3)
    const per = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : w.pct > 0 ? cur / w.pct : 0
    const lastS = L[L.length - 1]
    if (!per || !lastS) return w.pct
    return w.pct + Math.min(0.99, Math.max(0, (cur - val(lastS)) / per))
  }
  const HORIZON: ByKind = { five_hour: 3600, seven_day: 86400 }
  const pace = (w: Win) => { // % per hour over the last hour (5H) or day (7D) of real ticks
    const nowS = now / 1000
    const L = ticksOf(w)
    if (w.kind === 'seven_day') {
      // 7D: the meter's value 24 hours ago (the last reading at or before
      // then: a reading holds until the next one), over the full 24 hours.
      // Measuring from the first reading of the last 24 hours made a busy
      // morning after time away look like a day's pace packed into a few
      // hours (a false "runs out in 1d 8h").  A window under a day old is
      // measured from its start, at 0%.
      const start = w.resetsAt ? Date.parse(w.resetsAt) / 1000 - SPAN.seven_day : nowS - SPAN.seven_day
      const from = Math.max(start, nowS - HORIZON.seven_day)
      const before = L.filter(x => x.at <= from).pop()
      // No reading from before then (none was taken: no session was open):
      // the first one after stands in, which can only make the pace lower.
      const base = from <= start ? 0 : before ? before.pct : (L.find(x => x.at > from)?.pct ?? 0)
      const hours = (nowS - from) / 3600
      // Under 3 hours into a window, one whole-point step reads as a day's
      // pace (1 point in 26 minutes = 55%/day): no pace yet.  From 3 hours a
      // single step is at most 8%/day, too little to look like running out.
      if (hours < 3) return 0
      return Math.max(0, (est(w) - base) / hours)
    }
    let i = L.findIndex(x => x.at >= nowS - (HORIZON[w.kind] ?? 0))
    if (i < 0) i = L.length - 1
    if (i > 0 && nowS - L[i]!.at < 360) i -= 1 // the anchor must be a few minutes old
    const start = w.resetsAt ? Date.parse(w.resetsAt) / 1000 - (SPAN[w.kind] ?? 0) : nowS - (SPAN[w.kind] ?? 0)
    const anchor = i >= 0 ? L[i] : null
    const hours = (nowS - (anchor ? anchor.at : start)) / 3600
    if (hours < 0.1) return 0
    return Math.max(0, (est(w) - (anchor ? anchor.pct : 0)) / hours)
  }
  const runway = (w: Win): Runway => {
    const r = pace(w)
    const resetMs = w.resetsAt ? Date.parse(w.resetsAt) - now : (SPAN[w.kind] ?? 0) * 1000
    // At 100% the limit is already reached: "runs out in 0m" said it wrong.
    if (est(w) >= 100) return { r, text: 'limit reached', bad: true, leftMs: 0 }
    if (r <= 0) return { r, text: 'no pace yet', bad: false, leftMs: Infinity }
    const leftMs = ((100 - est(w)) / r) * 3600e3
    return leftMs >= resetMs ? { r, text: 'lasts until reset', bad: false, leftMs } : { r, text: `runs out in ${dur(leftMs)}`, bad: true, leftMs }
  }

  // --- cache ---
  // A prompt cache belongs to one model.  After a switch to another model the
  // conversation is not cached for it, however recent the last reply was.
  const idle = last ? now - last : null
  // Compared by family and version ("haiku-5.5"); by family alone when either
  // side names no version.
  const curId = curFam + (verOf(curModel) ? `-${verOf(curModel)}` : '')
  const cacheId = ses?.lastModel ?? curId
  const otherModel = idle !== null && (cacheId.includes('-') && curId.includes('-') ? cacheId !== curId : cacheId.split('-')[0] !== curFam)
  const warm = idle !== null && idle < ttl && !otherModel
  const ctxTok = v.ctx?.tokens ?? lt?.ctx ?? 0
  // When the prompt cache is cold, the conversation is written to cache again instead of read.
  // null = the current model is unpriced.
  // Fast mode multiplies every price on the model it is on.  Staying on this
  // model (reload, hand-off note, the new session's start) costs that much
  // more; scan.py's per-turn figures already carry it.  Another model is
  // priced at standard speed.
  const fastX = ses?.fast && cacheId.split('-')[0] === me ? (ses.fastX ?? 2) : 1
  const wCtx0 = me ? wAt(me, ctxTok) : null
  const wCtx = wCtx0 ? wCtx0.map(x => x * fastX) : null
  const reloadU = wCtx ? ctxTok * (wCtx[2]! - wCtx[3]!) : null

  // --- Cost pill: token overhead, break-even and the cache clock ---
  const base = ses?.base ?? 0
  const ho = v.handoff ?? { extra: 15000, noteOut: 3000 }
  const recent = done.slice(-3)
  const ratio = lt && lt.f > 0 ? lt.u / lt.f : 0
  const rMed = recent.length ? median(recent.map(t => (t.f > 0 ? t.u / t.f : 1))) : 0
  const save = recent.length ? median(recent.map(t => t.u - t.f)) : 0
  // a hand-off costs once: writing the note here, then the new session storing
  // its starting context (system prompt, tools, note, a few files) in its cache
  // (the note is written on the current model: unknown when it is unpriced)
  const noteU = wCtx ? ho.noteOut * wCtx[1]! : null
  const oneTimeU = noteU !== null ? noteU + (base + ho.extra) * wAt(me, base + ho.extra)[2]! * fastX : null
  const payback = oneTimeU !== null && save > 0 ? oneTimeU / save : Infinity
  const histShare = lt && lt.u > 0 ? lt.h / lt.u : 0
  const turnsTxt = (n: number) => (!me ? 'unpriced' : n === Infinity ? 'no savings yet' : n < 1 ? 'pays back in under a turn' : `pays back in ~${Math.round(n)} turn${Math.round(n) === 1 ? '' : 's'}`)
  let cost: Pill
  const costWhy = `turns cost ${rMed.toFixed(1)}x a new session · hand-off ${turnsTxt(payback)}`
  if (!me) cost = { lvl: 0, label: 'Unpriced', why: `${meName} has no list price yet` }
  else if (!lt) cost = { lvl: 0, label: 'Keep going', why: 'no finished turn yet', fine: true }
  else if (payback <= 2 && rMed >= 2.5) cost = { lvl: 3, label: 'Hand off', why: costWhy }
  else if (payback <= 5 && rMed >= 1.5) cost = { lvl: 2, label: 'Consider handoff', why: costWhy }
  else if (idle !== null && !warm && rMed >= 1.3) cost = { lvl: 1, label: 'Good moment to switch', why: 'the prompt cache expired, so the next message here rewrites the whole conversation to cache anyway' }
  else cost = { lvl: 0, label: 'Keep going', why: costWhy, fine: true }

  // --- Context pill (how long the session is getting): context fill, auto-compact, turn count ---
  const win = v.ctx?.window ?? 0
  const pctFull = v.ctx?.percent ?? (win > 0 ? (ctxTok / win) * 100 : 0)
  const compactAt = v.compactAt ?? 0
  const grow = ses?.grow ?? 0
  const turnsLeft = compactAt > 0 && grow > 0 ? Math.max(0, (compactAt - ctxTok) / grow) : null
  // Auto-compacts only: a /compact you ran yourself is a choice, not a warning.
  const comp = ses?.compactions ?? 0
  const sumTxt = comp > 0 ? `auto-compacted ${comp === 1 ? 'once' : `${comp} times`}`
    : turnsLeft !== null ? `auto-compact in ~${Math.max(0, Math.round(turnsLeft))} turns`
    : compactAt > 0 ? `auto-compact at ${fmt(compactAt)}` : ''
  const detailWhy = [`${fmt(ctxTok)}`, win > 0 ? `${Math.round(pctFull)}% used` : '', grow > 0 ? `grows ~${fmt(grow)} a turn` : '', sumTxt].filter(Boolean).join(' · ')
  let detail: Pill
  if (comp > 0 || (turnsLeft !== null && turnsLeft <= 2)) detail = { lvl: 3, label: 'Hand off', why: detailWhy }
  else if (pctFull >= 50 || (turnsLeft !== null && turnsLeft <= 5)) detail = { lvl: 2, label: 'Getting long', why: detailWhy }
  else detail = { lvl: 0, label: 'Fine', why: detailWhy, fine: true }
  const worst = detail.lvl > cost.lvl ? detail : cost

  // --- switching models: here (reload this conversation on the other model)
  // or a new session with a hand-off note; both one-time costs ---
  // Next turn on your model: the median of your last 3 finished turns, each
  // re-priced on the model you are on NOW (they may have run on another), plus
  // re-caching the conversation once when the cache is cold (expired, or
  // made by another model).
  const fin = done.slice(-3)
  const nextU = !me ? null : fin.length ? median(fin.map(t => t.on?.[me] ?? t.u)) + (idle !== null && !warm ? (reloadU ?? 0) : 0) : 0
  // Per-turn cost on model k: your last 3 turns re-priced on k, either as they
  // ran here (old conversation re-read) or as they would run in a new session
  // after a hand-off (scan.py's `on` and `onf`).
  const perTurn = (k: string, fresh: boolean) =>
    fin.length ? pc(median(fin.map(t => ((fresh ? t.onf : t.on) ?? {})[k] ?? 0))) : 0
  // Two ways to another model, each a one-time cost plus a per-turn cost.
  // switch now: this session changes model, so the whole conversation is
  // cached on the new model once.  hand off: write a note here, start a new
  // session on that model, which caches only its small start.
  // The cheaper path is the one with the lower cost over the next 5 turns.
  const HORIZON_TURNS = 5
  const switchRows = MODELS.filter(k => k !== me).map(k => {
    const nowOnce = pc(ctxTok * wAt(k, ctxTok)[2]!)
    const nowTurn = perTurn(k, false)
    // null when the current model is unpriced (its note-writing cost is unknown)
    const hoOnce = noteU !== null ? pc(noteU + (base + ho.extra) * wAt(k, base + ho.extra)[2]!) : null
    const hoTurn = perTurn(k, true)
    const nowTotal = nowOnce + HORIZON_TURNS * nowTurn
    const hoTotal = hoOnce !== null ? hoOnce + HORIZON_TURNS * hoTurn : null
    // no pick when the two cannot be compared
    const pick = hoTotal === null ? '' : nowTotal < 0.05 && hoTotal < 0.05 ? 'tiny' : hoTotal < nowTotal ? 'handoff' : 'now'
    return { k, nowOnce, nowTurn, hoOnce, hoTurn, pick }
  })

  // --- this session ---
  const sesPct = ses ? pc(ses.since5h.units) : 0
  const allOn = MODELS.map(k => ({ k, pct: ses ? pc(ses.allOn[k] ?? 0) : 0 }))

  return {
    w5, w7, ses, me, meName, ok, pc, amt, ttl, ltCost, money, rate, turns, lt, est, pace, runway, idle, warm, otherModel, ctxTok, reloadU, base, ho,
    ratio, rMed, payback, histShare, turnsTxt, cost, detail, worst, pctFull, compactAt, grow, turnsLeft,
    switchRows, sesPct, allOn, oneTimeU, nextU, fin,
  }
}

// ---------------------------------------------------------------------------
// The plain-text summary (/manapool): runway and the pills first, so it reads
// well on a phone over Remote Control.
// ---------------------------------------------------------------------------
export const summaryText = (v: View, last: number | null, now: number): string => {
  const d = derive(v, last, now)
  const L: string[] = []
  if (d.money) L.push(moneyLine(d.money))
  for (const w of [d.w5, d.w7]) {
    if (!w) continue
    const rw = d.runway(w)
    L.push(`${w.kind === 'five_hour' ? '5H' : '7D'}  ${d.est(w).toFixed(1)}%  ${rw.text}${w.resetsAt ? `  (resets ${w.kind === 'five_hour' ? clock(Date.parse(w.resetsAt)) : day(Date.parse(w.resetsAt))})` : ''}`)
  }
  // Points of 5H moved with no work here behind them (scan.py elsewhere_ticks).
  const else5 = v.check?.outside ?? 0
  if (else5 > 0) L.push(`Elsewhere  ${else5}% of 5H  (cloud, claude.ai, phone or another computer)`)
  L.push(`Cost: ${d.cost.label}  (${d.cost.why})`)
  L.push(`Context: ${d.detail.label}  (${d.detail.why})`)
  if (d.ses?.why) {
    const wv = whyView(d.ses.why, d.ctxTok)
    if (wv.split) L.push(`Context holds: start-up ${fmt(wv.split[0])} · conversation ${fmt(wv.split[1])} · tool results ${fmt(wv.split[2])}`)
    L.push(`Per turn: ${wv.pill.label}  (${wv.text})`)
    if (d.ses.why.advisor) L.push(`Advisor: ${advisorText(d.ses.why.advisor, !!d.money)}`)
  }
  const of5 = d.money ? '' : ' of 5H'
  if (d.lt && d.ok) L.push(`Last turn ${d.amt(d.ltCost)}${of5} · in a new session ~${d.amt(d.pc(d.lt.f))} (${d.ratio.toFixed(1)}x) · ${Math.round(d.histShare * 100)}% re-reading the conversation`)
  if (d.ses && d.ok && !d.money) L.push(`This session used ${pctTxt(d.sesPct)} of 5H · ${d.ses.turnCount} turns${d.ses.share1h !== null ? ` · ${Math.round(d.ses.share1h * 100)}% of last hour's use` : ''}`)
  if (d.idle !== null) L.push(`Prompt cache ${d.warm ? `active, expires in ${dur(d.ttl - d.idle)}` : d.otherModel ? 'cold (model changed)' : 'expired'}`)
  return L.join('\n')
}
// API-key mode's first line: what this session and today cost, and whether
// Mana Pool's prices agree with Claude Code's (see Money in types).
export const moneyLine = (m: Money) =>
  [`Session ${m.session === undefined ? '-' : `~${dollarTxt(m.session)}`}`,
    m.today === undefined ? '' : `today ~${dollarTxt(m.today)} (all sessions)`,
    priceGap(m)].filter(Boolean).join(' · ')
// Mana Pool's list prices against Claude Code's own (/cost), once 3 turns
// can be compared: off by over 5% means the price table needs an update.
export const priceGap = (m: Money) =>
  m.gap !== null && Math.abs(m.gap) > 0.05 ? `prices differ from /cost by ${Math.round(Math.abs(m.gap) * 100)}%` : ''
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
