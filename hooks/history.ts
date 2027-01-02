// The History pane's charts.  Each chart is one SVG string.  Pure: no `$`.
// `HW` (chart width) lives here because historyView changes it while drawing.

import type { ByTimeCell, HistDay, LedgerRow, Sample, Sess, TrendRow, View } from '../types'
import { LISTW, SPAN, UNITS_PER_USD, WHY_HIGH, WHY_MIN, cap, causesOf, current, derive, dollarTxt, dur, esc, fmt, herePer1, herePts, keyOf, median, mostUsed, pctAt, pctTxt, quant, usd } from './numbers.js'
import { AMBER, AMBER_INK, FONT, PART_COLS, PART_OTHER, CARD, DIM, DOWN, EMPTY, GRID, HIST, HOVER_CSS, INK, ME, MODEL_COL, NEW, RED, REREAD_OP, SESS_COLS, SEVEN, STARTUP, TILE, TOOLRES, UP, duoOf, hexOk, mixV, paint, pair, palette, rgb, shiftEnd, shiftStart, tipOk } from './look.js'
import type { Ok } from './look.js'
import { partShares } from './drill.js'

// ---------------------------------------------------------------------------
// History pane.  Charts from the daily history (scan.py keeps it in
// history.json), the tick log and the ledger.  Each chart is one SVG string,
// drawn on its own card, dark in Dark and near-white in Light (0.9.0).
// Pure: no `$`.
// ---------------------------------------------------------------------------
// One colour per model, fixed (MODEL_COL, in look.ts with both modes' values).
const MODEL_ORDER = ['opus', 'sonnet', 'fable', 'mythos', 'haiku', 'other'] // bottom of a stack first
// Legends list models by strength, weakest on the left (scan.py's MODELS,
// reversed), so a model's key is always in the same place.  Stacks keep
// MODEL_ORDER: the colours were checked as neighbours in that order.
const LEGEND_ORDER = ['haiku', 'sonnet', 'opus', 'fable', 'mythos', 'other']
const byStrength = (a: string, b: string) => {
  const r = (k: string) => { const i = LEGEND_ORDER.indexOf(k); return i < 0 ? LEGEND_ORDER.length : i }
  return r(a) - r(b)
}
// Chart width inside its card.  Set by historyView from the pane's width, so
// every chart is drawn at its real size (crisp labels, aligned edges).
let HW = 408
const pad2 = (n: number) => String(n).padStart(2, '0')
export const keyOfDay = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
// One history day's hours as [the middle of the hour in epoch seconds, work],
// placed with the local calendar, so a 23- or 25-hour day lands right.  Use
// elsewhere (e) has no hour of its own: it follows the day's work, or is spread
// evenly over a day with none.  The hour the clocks go back happens twice: h
// holds both passes, and x (scan.py) how much came in the second, which is
// placed an hour later.  Without x (files from before 2026-12) both stay at
// the first pass, at most an hour early.
export const dayHours = (k: string, b: Pick<HistDay, 'h' | 'e' | 'x'>): [number, number][] => {
  const [y, mo, dy] = k.split('-').map(Number) as [number, number, number]
  const tot = b.h.reduce((a, x) => a + x, 0), e = b.e ?? 0
  const out: [number, number][] = []
  b.h.forEach((u, hr) => {
    const w = u + e * (tot > 0 ? u / tot : 1 / 24)
    if (!(w > 0)) return
    const twice = !!b.x && b.x[0] === hr
    // The hour that happens twice: its first pass is found from the hour
    // before it (which happens once), not from its own clock time, which a
    // runtime may read as either pass.
    const mid = (twice ? new Date(y, mo - 1, dy, hr - 1).getTime() / 1000 + 3600 : new Date(y, mo - 1, dy, hr).getTime() / 1000) + 1800
    const late = twice && u > 0 ? Math.min(1, Math.max(0, b.x![1] / u)) : 0
    if (late < 1) out.push([mid, w * (1 - late)])
    if (late > 0) out.push([mid + 3600, w * late])
  })
  return out
}
const dayOfKey = (k: string) => new Date(`${k}T12:00:00`)
const shortDay = (k: string) => dayOfKey(k).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const hourTxt = (h: number) => (h === 0 ? '12 AM' : h === 12 ? '12 PM' : h > 12 ? `${h - 12} PM` : `${h} AM`)
// A round axis top: 1, 2, 2.5 or 5 times a power of ten.
const niceMax = (x: number) => {
  if (!(x > 0)) return 1
  const p = 10 ** Math.floor(Math.log10(x))
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= x) return m * p
  return 10 * p
}
// hex -> OKLCH, the inverse of hexOk (same published matrices)
const okOf = (hex: string): Ok => {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const [r = 0, g = 0, b = 0] = rgb(hex).map(v => lin(v / 255))
  const l = Math.cbrt(0.4122214708 * r + 0.5363329551 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [L, Math.hypot(A, B), (Math.atan2(B, A) * 180) / Math.PI]
}
// The band's gradient on any colour: a deeper, slightly hue-turned base
// running to a lighter tip.  Vertical bars grow upward, so their base is the bottom.
// Worked out for each mode's colour (a model's Light colour is another hex).
const gradDef = (id: string, col: string, vertical: boolean) => {
  const [d, l] = duoOf(col).map(okOf)
  const dir = vertical ? 'x1="0" x2="0" y1="1" y2="0"' : 'x1="0" x2="1" y1="0" y2="0"'
  const end = (f: (o: Ok) => Ok) => pair(hexOk(f(d!)), hexOk(f(l!)))
  return `<linearGradient id="${id}" ${dir}><stop offset="0" stop-color="${end(shiftStart)}"/><stop offset="1" stop-color="${end(shiftEnd)}"/></linearGradient>`
}
// Numbers are cut to one decimal (attribute values only, never text): a
// chart with a hover target per cell runs close to the 131,072-character
// limit an Svg may have, and a tenth of a pixel is finer than any screen.
const trim = (body: string) => body.replace(/="([^"]*)"/g, (_m, v: string) => `="${v.replace(/(\d\.\d)\d+/g, '$1')}"`)
// Every chart carries the palette (both modes) and the hover classes.
const svgDoc = (h: number, body: string) => paint(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${HW + 16} ${h + 16}" width="${HW + 16}" height="${h + 16}">${palette()}${HOVER_CSS}` +
  `<rect width="${HW + 16}" height="${h + 16}" rx="10" fill="${CARD}"/><g transform="translate(8 8)" ${FONT} font-size="10">${trim(body)}</g></svg>`)
const label = (x: number, y: number, s: string, anchor = 'start', col = DIM) =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" fill="${col}">${esc(s)}</text>`
// A tooltip beside the point (x, y): the first line in ink, the rest dim.  It
// flips to the left near the right edge and stays inside the chart's height h
// (the frame clips anything outside).  Width is estimated from the text, as
// SVG cannot measure it without a script.
// A line may carry a colour key: a small square (or dash, dot, ring) in the
// colour of the mark it names, so the tooltip says which line is which.
// op: the square at that strength (a part's faded shade, see REREAD_OP),
// with an edge in the full colour.
type TipKey = { col: string; kind?: 'sq' | 'dash' | 'dot' | 'ring' | 'band'; op?: number }
type TipLine = string | { s: string; key: TipKey }
const tipText = (l: TipLine) => (typeof l === 'string' ? l : l.s)
const keyMark = (x: number, y: number, k: TipKey) =>
  k.kind === 'dash' ? `<line x1="${x}" x2="${x + 8}" y1="${y}" y2="${y}" stroke="${k.col}" stroke-width="2" stroke-dasharray="3 2"/>`
  : k.kind === 'dot' ? `<circle cx="${x + 4}" cy="${y}" r="3.5" fill="${k.col}"/>`
  : k.kind === 'ring' ? `<circle cx="${x + 4}" cy="${y}" r="3" fill="none" stroke="${k.col}" stroke-width="1.5"/>`
  // A faded square keeps a 1 px edge in the full colour: the tooltip's box is
  // not the chart's card, and on it a faded grey alone can't be seen (APCA
  // Lc 0 in Dark; with the edge 18.8, as the solid grey square has).
  : k.op ? `<rect x="${x + 0.5}" y="${y - 3.5}" width="7" height="7" rx="1.5" fill="${k.col}" fill-opacity="${k.op}" stroke="${k.col}"/>`
  : `<rect x="${x}" y="${y - 4}" width="8" height="8" rx="2" fill="${k.col}"${k.kind === 'band' ? ' fill-opacity=".45"' : ''}/>`
const tipBox = (x: number, y: number, h: number, lines: TipLine[]) => {
  const keyed = lines.some(l => typeof l !== 'string')
  const w = Math.max(...lines.map(l => tipText(l).length)) * 5.7 + 16 + (keyed ? 14 : 0), th = lines.length * 13 + 7
  let tx = x + 10
  if (tx + w > HW) tx = x - 10 - w
  tx = Math.max(-6, tx)
  const ty = Math.max(-6, Math.min(y, h - th + 6))
  // One text element, a line per tspan; colours come from the classes in HOVER_CSS.
  // A keyed line starts 14 px in, after its colour key.
  const ix = (l: TipLine) => tx + 8 + (typeof l === 'string' ? 0 : 14)
  return `<rect x="${tx}" y="${ty}" width="${w}" height="${th}" rx="5" class="b"/>` +
    lines.map((l, i) => (typeof l === 'string' ? '' : keyMark(tx + 8, ty + 11.5 + i * 13, l.key))).join('') +
    `<text x="${ix(lines[0]!)}" y="${ty + 15}">` +
    lines.map((l, i) => `<tspan${i ? ` x="${ix(l)}" dy="13"` : ''} class="${i ? 'd' : 'i'}">${esc(tipText(l))}</tspan>`).join('') + `</text>`
}
// One hover group: `hit` is the invisible area, `marks` (crosshair, ring,
// outline) and `tip` show while the pointer is over it.  The hidden state is
// also an attribute, so a surface that drops the <style> block (or draws the
// chart as a plain image) shows no stray tooltips; the CSS rule outranks it
// on hover.
const hover = (hit: string, marks: string, tip: string) => `<g class="h">${hit}<g class="hv" opacity="0">${marks}${tip}</g></g>`
const hitRect = (x: number, y: number, w: number, h: number) =>
  `<rect x="${x}" y="${y}" width="${Math.max(1, w)}" height="${Math.max(1, h)}" fill="transparent"/>`
const crossX = (x: number, y0: number, y1: number) =>
  `<line x1="${x}" x2="${x}" y1="${y0}" y2="${y1}" class="x"/>`
const ring = (x: number, y: number, col = INK) =>
  col === INK ? `<circle cx="${x}" cy="${y}" r="5.5" class="o"/>` : `<circle cx="${x}" cy="${y}" r="5.5" fill="none" stroke="${col}" stroke-width="1.5"/>`
// Hover targets for a run of n daily bars, as [first, last] index pairs:
// one per day, or one per week (counted back from today) past 45 days.  At
// 90 days a bar is about 4 px wide, too thin to aim at, and a tooltip per
// day doubles the chart's size (see HOVER_CSS).
const hoverSpans = (n: number, size = n > 45 ? 7 : 1) => {
  const out: [number, number][] = []
  for (let e = n - 1; e >= 0; e -= size) out.unshift([Math.max(0, e - size + 1), e])
  return out
}
// A moment for a tooltip: "Sat, Nov 14, 11:00 AM EST" (the computer's own time zone).
const stamp = (ms: number) =>
  new Date(ms).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
const hm = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
const longDay = (k: string) => dayOfKey(k).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
// A two-line axis label: the weekday (or hour) on top, its date (or clock
// time) under it.  y is the lower line.  Times are the computer's own zone.
const AXIS2 = 12 // the extra height a chart gives its second axis line
const tick2 = (x: number, y: number, a: string, b: string, anchor = 'middle') => label(x, y - AXIS2, a, anchor) + label(x, y, b, anchor)
const dayTick = (x: number, y: number, ms: number, anchor = 'middle') => {
  const d = new Date(ms)
  return tick2(x, y, d.toLocaleDateString('en-US', { weekday: 'short' }), d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), anchor)
}
const gridLine = (x0: number, y: number, s: string) =>
  `<line x1="${x0}" x2="${HW}" y1="${y}" y2="${y}" stroke="${GRID}"/>${label(x0 - 4, y + 3, s, 'end')}`
// A bar grown up from the baseline: top corners rounded, bottom flat.
const upBar = (x: number, y: number, w: number, h: number, fill: string, op = 1) => {
  const r = Math.min(3, w / 2, h)
  return `<path d="M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z" fill="${fill}"${op < 1 ? ` fill-opacity="${op}"` : ''}/>`
}
// A bar grown right from the axis: only its data end rounded.
const rightBar = (x: number, y: number, w: number, h: number, fill: string) => {
  const r = Math.min(4, h / 2, w)
  return `<path d="M${x},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h - r} Q${x + w},${y + h} ${x + w - r},${y + h} H${x} Z" fill="${fill}"/>`
}

export type HistRange = 7 | 30 | 90
// One row of the History pane on a surface without Svg (the terminal): a grey
// label, the key figure in main text, the rest grey (red when `bad`).
export type TextRow = { label: string; lead: string; rest: string; bad?: boolean }
export type Chart = { svg: string; alt: string; right?: string; rightBad?: boolean; legend?: { name: string; col: string; glyph?: string }[]; note?: string
  tip?: [string, string] }  // a suggestion under the chart: its title and why
// One optional start-up part over the range, for the table under Start-up
// load.  label: as shown (Hide Names: MCP 1, 2...); latest: its median on the
// newest day it was there (latestDay); first: the first stored day it shows
// up, with firstOrEarlier when that is also the first day parts were logged.
export type SuPart = { name: string; label: string; col: string; latest: number; latestDay: string; biggest: number; first: string; firstOrEarlier: boolean; days: number }
// A share in Costliest sessions, its bars and their tooltips: one decimal
// under 10% (the biggest session of a month is often only a few percent).
export const sharePct = (f: number) => (f > 0 && f < 0.0005 ? '<0.1%' : `${(f * 100).toFixed(f < 0.1 ? 1 : 0)}%`)
// One of the range's costliest sessions: the day it first worked, turns,
// largest context, work per turn as times usual, the main cause past the
// usual range ('' within it), and its share of the range's work.
// x: work per turn against the usual; null for a session with none of your
// messages in the range (its replies ran on from before it, or it only ran
// subagents that day), which has no per turn and no cause to name.
// sid: the first 8 characters of its session id (all history.json keeps),
// which is how costlyBars finds what its work went on.
export type Costly = { sid: string; day: string; turns: number; peak: number; x: number | null; cause: string; share: number }
type HistView = {
  ok: boolean; full: boolean; unit: string
  tiles: { svg: string; alt: string } | null
  daily: Chart | null; pace: Chart | null; pace7: Chart | null; windows: Chart | null; byTime: Chart | null
  projects: Chart | null; hours: Chart | null; reread: Chart | null; startup: Chart | null
  suTrend: Chart | null; perTurn: Chart | null; causes: Chart | null  // trends (0.10.0)
  suParts: SuPart[]  // every optional start-up part of the range, for the table under Start-up load
  ctxCost: Chart | null; costly: Costly[]  // Context and cost, Costliest sessions (0.10.0)
  text: TextRow[]  // the same, as rows, for a surface without Svg (the terminal)
  // For the drill-down (drill.ts), so its rows are measured as the charts are:
  per7: number                       // weighted work units per 1% of 7D (0: unknown)
  weights: Record<string, number>    // each model's measured weight
  dayWork: Record<string, number>    // each day's weighted work here
  projOrder: string[]                // every project of the range, most work first
  alias: Record<string, string>      // project -> "Project 1"... (empty unless hidden)
}

// hide: show projects as Project 1, 2... (by work in the range), for screenshots.
export const historyView = (v: View, ledger: LedgerRow[], range: HistRange, last: number | null, now: number, width = 424, hide = false, pick: string | null = null): HistView => {
  HW = Math.max(300, Math.min(1100, Math.floor(width))) - 16 // the card adds 8 px each side
  const hist = v.history
  const w7 = v.wins.find(w => w.kind === 'seven_day')
  const w5 = v.wins.find(w => w.kind === 'five_hour')
  // history.json keeps plain list-price units (a fixed yardstick).  The 7D
  // meter weighs models like 5H does (Fable ~2x Opus per list unit), so at
  // list prices a Fable day showed at about half its real share of 7D.  Each
  // day is weighed here at the measured model weights (the same as the band's
  // costs): model bars by their own weight, and the day's project, hour and
  // re-reading figures by the day's mix.  Elsewhere has no model; it takes
  // the current 7D window's mix (f7).
  // API-key mode (v.money): no meter, so work shows in dollars at list
  // price, scaled to agree with /cost (see Money in types), and the charts
  // that need a meter are left out.
  const money = v.money
  const MMw = v.fit?.MM ?? {}
  const wOf = (name: string) => MMw[name] ?? 1
  const f7 = w7 && (w7.tokens.listUnits ?? 0) > 0 && w7.tokens.units > 0 ? w7.tokens.units / (w7.tokens.listUnits as number) : 1
  const D: Record<string, HistDay> = {}
  for (const [k, b] of Object.entries(hist?.days ?? {})) {
    const m: Record<string, number> = {}
    let lu = 0, wu = 0
    for (const [n, u] of Object.entries(b.m)) { m[n] = u * wOf(n); lu += u; wu += m[n]! }
    const rr = lu > 0 ? wu / lu : 1
    const p: Record<string, number> = {}
    for (const [n, u] of Object.entries(b.p)) p[n] = u * rr
    // API-key mode has no meter, so no elsewhere and no readings: a day
    // keeps its work only (elsewhere left by a subscription is dropped).
    const base = money ? { n: b.n } : b
    D[k] = { ...base, m, p, h: b.h.map(u => u * rr), r: b.r * rr, ...(b.x ? { x: [b.x[0], b.x[1] * rr] as [number, number] } : {}),
      ...(!money && b.e !== undefined ? { e: b.e * f7 } : {}) }
  }
  const today = new Date(now)
  const keys: string[] = []
  for (let i = range - 1; i >= 0; i--) keys.push(keyOfDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)))
  const dayTotal = (b?: HistDay) => (b ? Object.values(b.m).reduce((a, x) => a + x, 0) : 0)
  const spanName = (a: number, z: number) => (a === z ? longDay(keys[a]!) : `${shortDay(keys[a]!)} to ${shortDay(keys[z]!)}`)

  // Work units -> % of the 7D limit: the current 7D window's highest reading
  // (its units over its percent, with any points a used reset gave back, weighed by the window's model mix f7), else
  // the ledger's finished 7D windows.
  const win7 = new Map<string, Sample[]>()
  for (const s of v.samples) if (s.kind === 'seven_day' && (!w7 || s.resetsAt === w7.resetsAt)) win7.set(s.resetsAt ?? '', [...(win7.get(s.resetsAt ?? '') ?? []), s])
  const tick7 = [...win7.values()].map(l => mostUsed(l, s => (s.lu ?? 0) > 0)).filter(t => !!t && t.pts >= 3)
    .sort((a, b) => b!.pts - a!.pts)[0]
  const led7 = ledger.filter(r => r.kind === 'seven_day' && herePer1(r) > 0 && current(r)).map(herePer1)
  // The reading's units are work here only, but its percent also holds use
  // elsewhere.  Add this 7D window's elsewhere units (by day, from its start
  // day), or the bars here alone would fill the meter and the hatch would
  // stack past it: the same gap shown twice.
  const w7start = w7?.resetsAt ? Date.parse(w7.resetsAt) - 7 * 86400e3 : 0
  const e7 = w7start ? Object.entries(D).filter(([k]) => dayOfKey(k).getTime() >= new Date(w7start).setHours(0, 0, 0, 0)).reduce((a, [, b]) => a + (b.e ?? 0), 0) : 0
  const per7 = money ? 0 : tick7 ? ((tick7.s.lu as number) * f7 + e7) / tick7.pts : led7.length ? median(led7) * f7 : 0
  const unit = money ? '$' : per7 > 0 ? '% of 7D' : 'work units'
  const val = (u: number) => (money ? (u / UNITS_PER_USD) * (money.day ?? money.scale) : per7 > 0 ? u / per7 : u)
  const valTxt = (u: number) => (u <= 0 ? (money ? '$0' : per7 > 0 ? '0%' : '0') : money ? `~${dollarTxt(val(u))}` : per7 > 0 ? pctTxt(val(u)) : fmt(u))
  const tick = (x: number) => (money ? `$${+x.toFixed(x < 10 ? 1 : 0)}` : per7 > 0 ? `${+x.toFixed(1)}%` : fmt(x))
  const d = derive(v, last, now)
  const text: TextRow[] = []

  // --- tiles: 7D used (with the band's gradient meter), per day left, re-reading ---
  let tiles: HistView['tiles'] = null
  {
    const tw = (HW - 16) / 3, th = 72
    // One tile: caption, big value, footnote.  `extra` draws between value and footnote.
    const box = (i: number, k: string, val_: string, sub: string, extra = '') => {
      const x = i * (tw + 8)
      return `<rect x="${x}" y="0" width="${tw}" height="${th}" rx="8" fill="${TILE}"/>` +
        label(x + 10, 16, k) + `<text x="${x + 10}" y="37" fill="${INK}" font-size="18" font-weight="600">${esc(val_)}</text>` +
        extra + label(x + 10, 63, sub)
    }
    const pct7 = w7 ? d.est(w7) : 0
    const resetMs = w7?.resetsAt ? Date.parse(w7.resetsAt) - now : 0
    const daysLeft = resetMs / 86400e3
    const tip = tipOk(pct7)
    const mw = tw - 20, mx = 10, mf = Math.max(0, Math.min(1, pct7 / 100)) * mw
    const meter = `<defs><linearGradient id="t7" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="${hexOk(shiftStart(tip))}"/><stop offset="1" stop-color="${hexOk(shiftEnd(tip))}"/></linearGradient></defs>` +
      `<rect x="${mx}" y="44" width="${mw}" height="4" rx="2" fill="${mixV(CARD, hexOk(tip), 0.24)}"/>` +
      (mf > 0 ? `<rect x="${mx}" y="44" width="${Math.max(4, mf)}" height="4" rx="2" fill="url(#t7)"/>` : '')
    const resetTxt = w7?.resetsAt ? new Date(Date.parse(w7.resetsAt)).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : ''
    const leftPct = Math.max(0, 100 - pct7)
    const perDay = daysLeft >= 1 ? leftPct / daysLeft : leftPct
    const wk = keys.slice(-7).map(k => D[k]).filter(Boolean) as HistDay[]
    const wkTot = wk.reduce((a, b) => a + dayTotal(b), 0), wkR = wk.reduce((a, b) => a + b.r, 0)
    const rr = wkTot > 0 ? wkR / wkTot : 0
    if (money) {
      // No meter: today, the last 7 days and the re-reading share.
      const tot = (ks: string[]) => ks.reduce((a, k) => a + dayTotal(D[k]), 0)
      // Today as the band says it (never below this session); the 7 days
      // take the same lift so they never fall below Today.
      const t0 = val(tot(keys.slice(-1)))
      const tDay = Math.max(t0, money.today ?? 0)
      const tWeek = val(tot(keys.slice(-7))) + (tDay - t0)
      const todayTxt = `~${dollarTxt(tDay)}`, weekTxt = `~${dollarTxt(tWeek)}`
      const body = box(0, 'Today', todayTxt, 'all sessions') +
        box(1, '7 days', weekTxt, `~${dollarTxt(tWeek / 7)} a day`) +
        box(2, 'Re-reading', `${Math.round(rr * 100)}%`, 'of work, 7 days')
      tiles = { svg: svgDoc(th, body), alt: `Today ${todayTxt}, 7 days ${weekTxt}, ${Math.round(rr * 100)}% re-reading` }
      text.push({ label: 'Today', lead: todayTxt, rest: ` · 7 days ${weekTxt} · re-reading ${Math.round(rr * 100)}%` })
    } else if (w7) {
      const body = box(0, '7D used', `${Math.round(pct7)}%`, resetTxt ? `Resets ${resetTxt}` : '', meter) +
        box(1, 'Per day left', `~${perDay < 10 ? perDay.toFixed(1) : Math.round(perDay)}%`, daysLeft >= 1 ? `${daysLeft.toFixed(1)} days to reset` : 'until reset') +
        box(2, 'Re-reading', `${Math.round(rr * 100)}%`, 'of work, 7 days')
      tiles = { svg: svgDoc(th, body), alt: `7D used ${Math.round(pct7)}%, about ${perDay.toFixed(1)}% per day left, ${Math.round(rr * 100)}% re-reading` }
      text.push({ label: '7D used', lead: `${Math.round(pct7)}%`, rest: ` · ~${perDay.toFixed(1)}% per day left · re-reading ${Math.round(rr * 100)}%` })
    }
  }

  // --- Daily: stacked bars by model ---
  let daily: Chart | null = null
  const present = MODEL_ORDER.filter(m => keys.some(k => (D[k]?.m[m] ?? 0) > 0))
  {
    // 7D: every day labelled with its weekday and date; 30D and 90D: a date every few days
    const two = keys.length <= 7
    const H = 132 + (two ? AXIS2 : 0), x0 = 34, top = 12, base = H - 16 - (two ? AXIS2 : 0)
    const totals = keys.map(k => dayTotal(D[k]))
    // Elsewhere (scan.py elsewhere_ticks): meter movement with no work on this
    // computer behind it.  Hatched on top of the day's bar, so it reads as not
    // a model, and its legend entry names it (identity never by colour alone).
    const elsew = keys.map(k => D[k]?.e ?? 0)
    const anyElse = elsew.some(e => e > 0)
    const tall = totals.map((t, i) => t + elsew[i]!)
    const max = niceMax(val(Math.max(...tall, 0)) * 1.08)
    const sy = (x: number) => base - (x / max) * (base - top)
    const sx = (HW - x0) / keys.length, gap = sx > 6 ? 2 : 1, bw = Math.max(1, sx - gap)
    let out = `<defs>${present.map(m => gradDef(`d${m}`, MODEL_COL[m]!, true)).join('')}` +
      `<pattern id="dElse" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
      `<rect width="4" height="4" fill="${CARD}"/><line x1="0" y1="0" x2="0" y2="4" stroke="${DIM}" stroke-width="1.5"/></pattern></defs>`
    out += [0, max / 2, max].map(t => gridLine(x0, sy(t), tick(t))).join('')
    let peak = -1, hv = ''
    tall.forEach((t, i) => { if (t > 0 && (peak < 0 || t > tall[peak]!)) peak = i })
    keys.forEach((k, i) => {
      const b = D[k]
      const x = x0 + i * sx + gap / 2
      const parts = present.map(m => [m, b?.m[m] ?? 0] as const).filter(p => p[1] > 0)
      let y = base, segs = ''
      const e = elsew[i]!
      parts.forEach(([m, u], j) => {
        const h = (val(u) / max) * (base - top)
        y -= h
        const isTop = j === parts.length - 1 && !(e > 0)
        // a 1px surface gap between stacked segments
        segs += isTop ? upBar(x, y, bw, Math.max(0.5, h - (j > 0 ? 1 : 0)), `url(#d${m})`)
          : `<rect x="${x}" y="${y + 1}" width="${bw}" height="${Math.max(0.5, h - 1)}" fill="url(#d${m})"/>`
      })
      if (e > 0) {
        // at least 2.5 px tall, so a small amount still shows its hatching
        const h = Math.max(2.5, (val(e) / max) * (base - top))
        y -= h
        segs += upBar(x, y, bw, Math.max(0.5, h - (parts.length ? 1 : 0)), 'url(#dElse)')
      }
      out += segs
    })
    // hover: the whole column (or week, see hoverSpans), so a thin or empty
    // day is easy to point at
    for (const [a, z] of hoverSpans(keys.length)) {
      const cx = x0 + ((a + z + 1) / 2) * sx
      const name = spanName(a, z)
      const sum = totals.slice(a, z + 1).reduce((p, q) => p + q, 0)
      const parts = present.map(m => [m, keys.slice(a, z + 1).reduce((p, k) => p + (D[k]?.m[m] ?? 0), 0)] as const).filter(q => q[1] > 0)
      const calls = keys.slice(a, z + 1).reduce((p, k) => p + (D[k]?.n ?? 0), 0)
      const es = elsew.slice(a, z + 1).reduce((p, q) => p + q, 0)
      // Elsewhere only shows between two meter readings, so a day with none
      // (no session open here, or before Mana Pool kept readings) is "not
      // measured", never a quiet zero.  A day that caught use from while no
      // session was open says since when (scan.py "es").
      const unmeasured = keys.slice(a, z + 1).filter(k => !((D[k]?.s ?? 0) > 0)).length
      const since = a === z && D[keys[a]!]?.es ? ` since ${new Date(D[keys[a]!]!.es! * 1000).toLocaleDateString('en-US', { weekday: 'short' })}` : ''
      const elseLine = money ? [] : [...(es > 0 ? [`Elsewhere ${valTxt(es)}${since}`] : []),
        ...(unmeasured === z - a + 1 ? ['Elsewhere not measured'] : unmeasured > 0 ? [`Elsewhere not measured on ${unmeasured} ${unmeasured === 1 ? 'day' : 'days'}`] : [])]
      hv += hover(hitRect(x0 + a * sx, top, (z - a + 1) * sx, base - top), a === z ? crossX(cx, top, base) : `<rect x="${x0 + a * sx}" y="${top}" width="${(z - a + 1) * sx}" height="${base - top}" fill="${INK}" fill-opacity=".07"/>`,
        tipBox(cx, top, H, sum + es > 0 ? [name, `${valTxt(sum + es)}${per7 > 0 && sum > 0 ? ` · ${fmt(sum)} units here` : ''}`,
          ...[...parts].reverse().map(([m, u]) => `${cap(m)} ${valTxt(u)}`), ...elseLine, `${calls} calls`] : [name, 'No work here', ...elseLine]))
    }
    if (peak >= 0) out += label(x0 + peak * sx + sx / 2, sy(val(tall[peak]!)) - 4, valTxt(tall[peak]!).replace('~', ''), 'middle', INK)
    const every = two ? 1 : Math.ceil(keys.length / 5)
    keys.forEach((k, i) => {
      if ((keys.length - 1 - i) % every) return
      const x = x0 + i * sx + sx / 2
      out += two ? dayTick(x, H - 2, dayOfKey(k).getTime()) : label(x, H - 2, shortDay(k), 'middle')
    })
    out += hv
    const sum = totals.reduce((a, b) => a + b, 0)
    const esum = elsew.reduce((a, b) => a + b, 0)
    daily = {
      svg: svgDoc(H, out), alt: `Daily work over ${range} days, ${valTxt(sum)} in all${esum > 0 ? `, plus ${valTxt(esum)} elsewhere` : ''}`,
      right: money ? '$ per day, list prices' : unit === '% of 7D' ? '% of 7D per day' : 'work units per day',
      legend: [...[...present].sort(byStrength).map(m => ({ name: cap(m), col: MODEL_COL[m]! })), ...(anyElse ? [{ name: 'Elsewhere', col: DIM, glyph: '▨' }] : [])],
    }
    // The last 7 days in words; the pane draws the whole range as a strip beside them.
    text.push({ label: 'Daily', lead: '', rest: keys.slice(-7).map(k => `${shortDay(k)} ${valTxt(dayTotal(D[k]))}`).join(' · ') })
    const e7 = elsew.slice(-7).reduce((a, b) => a + b, 0)
    if (e7 > 0) text.push({ label: 'Elsewhere', lead: valTxt(e7), rest: ' · 7 days' })
  }

  // --- Model colours for the pace lines (0.7.11) ---
  // Each reading of the current window carries every model's tokens since the
  // window started (scan.py sample_of).  The change from the reading before is
  // the work behind that tick; weighed at the weights in use, its biggest
  // share names the tick.  A tick with no work here (use elsewhere, or 7D's
  // rounding overnight) is 'else'.  The line keeps the meter's own heights:
  // the models only choose the colour.
  const WT = v.weights ?? LISTW
  const unitsOf = (ms: Record<string, number[]>) => {
    const o: Record<string, number> = {}
    for (const [id, t] of Object.entries(ms)) {
      const k = keyOf(id) || 'other', w = WT[k] ?? LISTW[k] ?? LISTW.sonnet!
      o[k] = (o[k] ?? 0) + t.reduce((a, x, i) => a + (x || 0) * w[i]!, 0)
    }
    return o
  }
  // The work each model added between two readings (only models that added any)
  const gainOf = (a: Record<string, number>, b: Record<string, number>) => {
    const o: Record<string, number> = {}
    for (const [k, u] of Object.entries(b)) { const dd = u - (a[k] ?? 0); if (dd > 0) o[k] = dd }
    return o
  }
  // The model that added the most, or 'else' when none added any
  const leadOf = (g: Record<string, number>) => {
    let best = 'else', most = 0
    for (const [k, u] of Object.entries(g)) if (u > most) { most = u; best = k }
    return best
  }
  const colOf = (k: string) => (k === 'else' ? DIM : MODEL_COL[k] ?? MODEL_COL.other!)
  const nameOf = (k: string) => (k === 'else' ? 'Elsewhere' : cap(k))
  const modelCol = colOf // 5H windows has its own colOf (limit colours)
  // The model behind each point of a step line: pts[0] is the window's start,
  // the last point the live estimate (its work: the window's live totals).
  // ks: the model that did most of the work behind each point.  sh: the work
  // each model did behind it (0.7.14), so a band can show a model that helped
  // but never led, such as a short Sonnet session beside a long Fable one.
  // tot: the window's live work per model, for the legend's shares.
  // null when a reading has no per-model figures (readings from before 0.7.1):
  // the chart then keeps its single colour.
  type Mix = { ks: string[]; sh: Record<string, number>[]; tot: Record<string, number> }
  const modelsOf = (ss: Sample[], live: Record<string, { input: number; output: number; cache_write: number; cache_read: number }> | undefined): Mix | null => {
    if (!ss.length || ss.some(s => !s.models) || !live) return null
    let prev: Record<string, number> = {}
    const sh = ss.map(s => { const u = unitsOf(s.models!); const g = gainOf(prev, u); prev = u; return g })
    const tot = unitsOf(Object.fromEntries(Object.entries(live).map(([id, t]) => [id, [t.input, t.output, t.cache_write, t.cache_read]])))
    const gNow = gainOf(prev, tot)
    // the live point only moves past the last reading when there was work since
    const shAll = [sh[0]!, ...sh, leadOf(gNow) === 'else' ? sh[sh.length - 1]! : gNow]
    return { ks: shAll.map(leadOf), sh: shAll, tot }
  }
  const r1 = (n: number) => Math.round(n * 10) / 10
  // Models in stacking order (unknown names last), only those with work.
  const order = (g: Record<string, number>) => [...MODEL_ORDER, ...Object.keys(g).filter(k => !MODEL_ORDER.includes(k))].filter(k => (g[k] ?? 0) > 0)
  // A step line in model colours, with the area under each flat stretch
  // filled by the rise before it, down to 0%: bands of time.  The line takes
  // the model that did most of that rise; the band under it is split by each
  // model's share of the rise (0.7.14), stacked in Daily's order, so a model
  // that never led still shows.  A stretch is the work that last moved the
  // meter (an idle night stays the evening's models, never the next
  // morning's).  Each model's bands are one fill path and runs of one line
  // colour one line path, so the chart stays inside the pane's size limits
  // however many readings there are.
  const modelSteps = (pts: [number, number][], mx: Mix, sx: (n: number) => number, sy: (p: number) => number, base: number, op = 0.3, lw = 2) => {
    const { ks, sh } = mx
    type Piece = { k: string; d: string }
    const lines: Piece[] = [], fills: Record<string, string> = {}
    const addLine = (k: string, x1: number, y1: number, x2: number, y2: number) => {
      const l = lines[lines.length - 1]
      if (l && l.k === k) l.d += ` L${x2},${y2}`
      else lines.push({ k, d: `M${x1},${y1} L${x2},${y2}` })
    }
    for (let i = 1; i < pts.length; i++) {
      const [xa, pa] = pts[i - 1]!, [xb, pb] = pts[i]!, kFlat = ks[i - 1]!, kRise = ks[i]!
      addLine(kFlat, sx(xa), sy(pa), sx(xb), sy(pa))
      if (pb !== pa) addLine(kRise, sx(xb), sy(pa), sx(xb), sy(pb))
      if (pa <= 0) continue
      // the band: one layer per model, bottom up, its height that model's share
      const g = sh[i - 1]!, sum = Object.values(g).reduce((a, b) => a + b, 0)
      const layers: [string, number][] = sum > 0 ? order(g).map(k => [k, g[k]! / sum]) : [[kFlat, 1]]
      const x1 = r1(sx(xa)), x2 = r1(sx(xb)), h = base - sy(pa)
      let y = base
      for (const [k, f] of layers) {
        const y2 = y - h * f
        if (y - y2 >= 0.05) fills[k] = (fills[k] ?? '') + `M${x1},${r1(y)}H${x2}V${r1(y2)}H${x1}Z`
        y = y2
      }
    }
    const area = Object.entries(fills).map(([k, d]) => `<path d="${d}" fill="${colOf(k)}" fill-opacity="${op}"/>`).join('')
    return area + lines.map(l => `<path d="${l.d}" fill="none" stroke="${colOf(l.k)}" stroke-width="${lw}" stroke-linejoin="round" stroke-linecap="round"/>`).join('')
  }
  // The legend (0.7.14): every model that did work here this window, with its
  // share of that work (at the weights in use), weakest model first (was
  // biggest share first), then Elsewhere when a rise had no work here.  A
  // model that never led a rise still gets its entry.
  const legendOf = (mx: Mix) => {
    const sum = Object.values(mx.tot).reduce((a, b) => a + b, 0)
    const ms = Object.entries(mx.tot).filter(([, u]) => u > 0).sort((a, b) => byStrength(a[0], b[0]))
      .map(([k, u]) => { const p = (u / sum) * 100; return { name: `${nameOf(k)} ${p < 1 ? '<1' : Math.round(p)}%`, col: colOf(k) } })
    return mx.ks.includes('else') ? [...ms, { name: nameOf('else'), col: modelCol('else') }] : ms
  }
  // The projection and the "now" dot take the last model that did work here
  // (0.7.12): the pace ahead is that model's.  Elsewhere is skipped; a window
  // with no work here at all stays grey.
  const lastModel = (ks: string[]) => [...ks].reverse().find(k => k !== 'else') ?? 'else'

  // --- Pieces shared by 5H pace and 7D pace (byWindow by 5H windows too) ---
  // Readings of one limit, grouped by the window they belong to.  A fresh map
  // on every call: 5H windows sorts its lists in place.
  const byWindow = (kind: string) => {
    const m = new Map<string, Sample[]>()
    for (const s of v.samples) if (s.kind === kind && s.resetsAt) m.set(s.resetsAt, [...(m.get(s.resetsAt) ?? []), s])
    return m
  }
  const pctGrid = (x0: number, sy: (p: number) => number) => [0, 50, 100].map(t => gridLine(x0, sy(t), `${t}%`)).join('')
  // The usual range of past windows at each grid point: the middle half as a
  // band, the middle as a line.  cols[i] holds every past window's value at grid[i].
  type Usual = { p25: number[]; p50: number[]; p75: number[] }
  const NO_USUAL: Usual = { p25: [], p50: [], p75: [] }
  const usualBand = (grid: number[], cols: number[][], sx: (t: number) => number, sy: (p: number) => number) => {
    const u: Usual = { p25: cols.map(c => quant(c, 0.25)), p50: cols.map(c => quant(c, 0.5)), p75: cols.map(c => quant(c, 0.75)) }
    const svg = `<path d="M${grid.map((t, i) => `${sx(t)},${sy(u.p75[i]!)}`).join(' L')} L${[...grid].reverse().map((t, i) => `${sx(t)},${sy(u.p25[grid.length - 1 - i]!)}`).join(' L')} Z" fill="${HIST}" opacity="0.35"/>` +
      `<path d="M${grid.map((t, i) => `${sx(t)},${sy(u.p50[i]!)}`).join(' L')}" fill="none" stroke="${HIST}" stroke-width="2"/>`
    return { u, svg }
  }
  // est: some of the past windows are estimates (7D pace), so the figures
  // carry `~`, the sign the band uses for an estimate.
  const usualTips = (u: Usual, i: number, est = false): TipLine[] => {
    const t = est ? '~' : ''
    return u.p50.length
      ? [{ s: `Usual ${t}${Math.round(u.p50[i]!)}%`, key: { col: HIST } }, { s: `Usual range ${t}${Math.round(u.p25[i]!)} to ${Math.round(u.p75[i]!)}%`, key: { col: HIST, kind: 'band' } }] : []
  }
  // Each reading holds until the next one: a step line through the points.
  const stepPath = (pts: [number, number][], sx: (t: number) => number, sy: (p: number) => number) => {
    let path = `M${sx(pts[0]![0])},${sy(pts[0]![1])}`
    for (let i = 1; i < pts.length; i++) path += ` L${sx(pts[i]![0])},${sy(pts[i - 1]![1])} L${sx(pts[i]![0])},${sy(pts[i]![1])}`
    return path
  }
  // The step line in one colour, when the readings do not say which model moved the meter.
  const oneColour = (id: string, col: string, d_: string) =>
    `<defs>${gradDef(id, col, false)}</defs><path d="${d_}" fill="none" stroke="url(#${id})" stroke-width="2" stroke-linejoin="round"/>`
  // The model behind the line at time t: the last point at or before it.
  const modelAt = (ks: string[] | null, pts: [number, number][]) => (t: number) => {
    if (!ks) return ''
    let k = ks[0]!
    pts.forEach((p, i) => { if (p[0] <= t) k = ks[i]! })
    return k
  }
  // The projection from now at the current pace, and where it runs out (red).
  const projection = (sx: (t: number) => number, sy: (p: number) => number, base: number, t: number, p: number, endT: number, endP: number, col: string, bad: boolean) =>
    `<path d="M${sx(t)},${sy(p)} L${sx(endT)},${sy(endP)}" fill="none" stroke="${col}" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round"/>` +
    (bad ? `<line x1="${sx(endT)}" x2="${sx(endT)}" y1="${sy(100)}" y2="${base}" stroke="${RED}" stroke-dasharray="2 3"/>` : '')
  // The "now" dot and its label, which flips left near the right edge.
  const nowMark = (x: number, y: number, p: number, flip: boolean, col: string, title?: string) =>
    `<circle cx="${x}" cy="${y}" r="4" fill="${col}" stroke="${CARD}" stroke-width="2"${title ? `><title>${esc(title)}</title></circle>` : '/>'}` +
    label(x + (flip ? -8 : 8), y - 8, `${Math.round(p)}% now`, flip ? 'end' : 'start', INK)
  const runwayRight = (rw: { bad: boolean; leftMs: number }, otherwise: string) =>
    rw.bad ? (rw.leftMs <= 0 ? 'Limit reached' : `Runs out in ${dur(rw.leftMs)}`) : otherwise

  // --- 5H pace: this window against the usual range of past windows ---
  // "Usual" follows the range buttons: the past windows that started in the
  // last 7, 30 or 90 days (5H readings are kept 120 days).
  let pace: Chart | null = null
  if (w5?.resetsAt) {
    const H = 124 + AXIS2, x0 = 34, top = 8, base = H - 16 - AXIS2
    const sx = (m: number) => x0 + (m / 300) * (HW - x0 - 4), sy = (p: number) => base - (Math.min(100, p) / 100) * (base - top)
    const byWin = byWindow('five_hour')
    const startOf = (ra: string) => Date.parse(ra) / 1000 - SPAN.five_hour
    const at = (ss: Sample[], st: number, m: number) => pctAt(ss, st + m * 60)
    const past = [...byWin.entries()].filter(([ra, ss]) => ra !== w5.resetsAt && Date.parse(ra) <= now && ss.length >= 2 && Math.max(...ss.map(s => s.pct)) >= 2
        && startOf(ra) * 1000 >= now - range * 86400e3)
      .sort((a, b) => Date.parse(a[0]) - Date.parse(b[0]))
    const grid = Array.from({ length: 31 }, (_, i) => i * 10)
    let out = pctGrid(x0, sy)
    const nowMin = Math.max(0, Math.min(300, (now / 1000 - startOf(w5.resetsAt)) / 60))
    const pctNow = d.est(w5)
    const band5 = past.length >= 3 ? usualBand(grid, grid.map(m => past.map(([ra, ss]) => at(ss, startOf(ra), m))), sx, sy) : null
    const usual5 = band5?.u ?? NO_USUAL
    if (band5) out += band5.svg
    // even pace: 100% at reset, the same reference line 7D pace has.  No
    // tooltip line for it (31 of them cost ~5k of the pane's size budget).
    out += `<line x1="${sx(0)}" y1="${sy(0)}" x2="${sx(300)}" y2="${sy(100)}" stroke="${DIM}" stroke-dasharray="4 4"/>`
    const curS = (byWin.get(w5.resetsAt) ?? []).filter(s => { const m = (s.at - startOf(w5.resetsAt!)) / 60; return m >= 0 && m <= nowMin }).sort((a, b) => a.at - b.at)
    const cur = curS.map(s => [(s.at - startOf(w5.resetsAt!)) / 60, s.pct] as [number, number])
    const pts: [number, number][] = [[0, 0], ...cur, [nowMin, pctNow]]
    // in model colours when the readings say which model moved the meter (else one line in the accent)
    const mx5 = modelsOf(curS, w5.tokens.models), ks5 = mx5?.ks ?? null
    out += mx5 ? modelSteps(pts, mx5, sx, sy, base) : oneColour('pl', ME, stepPath(pts, sx, sy))
    const kAt5 = modelAt(ks5, pts)
    const pc5 = ks5 ? colOf(lastModel(ks5)) : ME
    const rw = d.runway(w5)
    if (rw.r > 0 && nowMin < 300) {
      const endM = rw.bad ? Math.min(300, nowMin + rw.leftMs / 60000) : 300
      const endP = Math.min(100, pctNow + (rw.r * (endM - nowMin)) / 60)
      out += projection(sx, sy, base, nowMin, pctNow, endM, endP, pc5, rw.bad)
    }
    out += nowMark(sx(nowMin), sy(pctNow), pctNow, nowMin > 200, pc5, `Now · ${pctTxt(pctNow)}`)
    // hours into the window, and the clock time each one falls on
    {
      const st5 = startOf(w5.resetsAt)
      for (let h = 0; h <= 5; h++) out += tick2(sx(h * 60), H - 2, `${h}h`, new Date((st5 + h * 3600) * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }), h === 5 ? 'end' : 'middle')
    }
    // hover: one column per 10 minutes
    {
      const ss = byWin.get(w5.resetsAt) ?? [], st = startOf(w5.resetsAt), cw = sx(10) - sx(0)
      grid.forEach((m, i) => {
        const x = sx(m), lines: TipLine[] = [`${Math.floor(m / 60)}h ${pad2(m % 60)}m · ${hm((st + m * 60) * 1000)}`]
        let mk = crossX(x, top, base)
        if (m <= nowMin) {
          const p = m >= nowMin - 5 ? pctNow : at(ss, st, m)
          const k = kAt5(m)
          lines.push({ s: `This window ${Math.round(p)}%${k ? ` · ${nameOf(k)}` : ''}`, key: { col: k ? colOf(k) : ME } })
          mk += ring(x, sy(p), ME)
        } else if (rw.r > 0) lines.push({ s: `Projected ${Math.round(Math.min(100, pctNow + (rw.r * (m - nowMin)) / 60))}%`, key: { col: pc5, kind: 'dash' } })
        lines.push(...usualTips(usual5, i))
        out += hover(hitRect(x - cw / 2, top, cw, base - top), mk, tipBox(x, top, H, lines))
      })
    }
    const usual = past.length >= 3 ? quant(past.map(([ra, ss]) => at(ss, startOf(ra), nowMin)), 0.5) : null
    pace = {
      svg: svgDoc(H, out), alt: `5H window at ${Math.round(pctNow)}%${usual !== null ? `, usual ${Math.round(usual)}% by now` : ''}`,
      right: runwayRight(rw, usual !== null ? `Usual ${Math.round(usual)}% by now` : `${past.length} past windows`),
      rightBad: rw.bad,
      legend: [...(mx5 ? legendOf(mx5) : [{ name: 'This window', col: ME }]), ...(past.length >= 3 ? [{ name: 'Usual', col: HIST }, { name: `Usual range: middle half of ${past.length} windows, ${range}D`, col: mixV(CARD, HIST, 0.45) }] : []),
        { name: 'Dashed: even pace', col: DIM }],
    }
    text.push({ label: '5H pace', lead: `${Math.round(pctNow)}%`, rest: ` · ${pace.right}`, bad: rw.bad })
  }

  // --- Estimated weeks: past 7D weeks rebuilt from the daily history ---
  // A new install has no past 7D readings, so 7D pace had no usual range for
  // its first weeks.  The daily history reaches further back (the backfill
  // reads every transcript still on disk), so a past week is rebuilt from
  // it: each day's work (D: at the measured model weights, elsewhere
  // included) spread over its 24 hours, added up from the week's start, over
  // the work 1% of 7D holds.
  //   - Only while fewer than EST_UNTIL weeks are measured, and only enough
  //     to make EST_UNTIL in all, newest first.  Estimates reach back to
  //     before the install, often lighter weeks (on the author's data, filling
  //     12 weeks halved the usual), so measured weeks replace them one by one.
  //   - Work per 1% of 7D: measured on the same history, over finished
  //     measured weeks that reached EST_MIN% (their median), else this week's
  //     highest reading if it reached EST_MIN%.  Under that the meter's whole
  //     percents are too coarse to scale from (at 3%, ends were off by 24
  //     points typically).  None of those: no estimates.
  //   - Week edges step back from this week's reset in exact 7-day steps: a
  //     UTC instant, so daylight saving can't move them.  History hours are
  //     local and placed with the local calendar (dayHours: a 23- or 25-hour
  //     day lands right, and the hour the clocks go back is split between
  //     its two passes).
  //   - The reset time moved (a 7D reading's reset is off this week's 7-day
  //     grid): weeks before the move step back from the old reset instead,
  //     in 7-day steps from it, until an older move.  The stretch between the
  //     two grids is shorter than a week, so it is never estimated.
  //   - Use elsewhere: history only sees it once meter readings exist.  The
  //     work per 1% is measured on weeks that include it, so days without
  //     readings would read low by its share.  Their work is scaled up by the
  //     share measured on the days with readings (1x when there is none).
  //   - Left out: a week before the second history day (the first may be
  //     partly covered), one with a measured week's place (any week with
  //     readings, however late they start: see the gap fill in 7D pace), one
  //     whose own work is under EST_FLOOR% (idle) and one over EST_CAP% once
  //     scaled for use elsewhere (a bigger plan back then, or a bad scale).
  // Old work is shown at today's limit and weights: how far that week's work
  // would push today's meter.
  const EST_UNTIL = 4, EST_MIN = 10, EST_FLOOR = 5, EST_CAP = 110
  // The daily history as work per hour: work(a, b) is the work of the hours
  // whose middle falls in (a, b], in epoch seconds; unseen(a, b) the part of
  // it on days without meter readings (no use elsewhere recorded).  covered:
  // the first moment the history fully covers (the day after its first day,
  // which may be partly covered).  share: use elsewhere's share of the work
  // on days with readings.  Shared by estimated weeks and the gap fill in 7D pace.
  const hourly = (() => {
    const keys = Object.keys(D).sort()
    if (!keys.length) return null
    // every history hour as [its middle, work, work on a day without readings],
    // in time order, with running totals
    const hrs: [number, number, number][] = []
    let seenHere = 0, seenElse = 0
    for (const k of keys) {
      const b = D[k]!, read = (b.s ?? 0) > 0
      if (read) { seenHere += b.h.reduce((a, x) => a + x, 0); seenElse += b.e ?? 0 }
      for (const [t, w] of dayHours(k, b)) hrs.push([t, w, read ? 0 : w])
    }
    hrs.sort((a, b) => a[0] - b[0])
    const run: number[] = [], runU: number[] = []
    hrs.reduce((a, [, w], i) => (run[i] = a + w), 0)
    hrs.reduce((a, [, , w], i) => (runU[i] = a + w), 0)
    // how many hours have their middle at or before t
    const count = (t: number) => {
      let lo = 0, hi = hrs.length
      while (lo < hi) { const m = (lo + hi) >> 1; if (hrs[m]![0] <= t) lo = m + 1; else hi = m }
      return lo
    }
    const sum = (r: number[], a: number, b: number) => { const i = count(a), j = count(b); return (j ? r[j - 1]! : 0) - (i ? r[i - 1]! : 0) }
    const [y0, m0, d0] = keys[0]!.split('-').map(Number) as [number, number, number]
    return {
      work: (a: number, b: number) => sum(run, a, b), unseen: (a: number, b: number) => sum(runU, a, b),
      covered: new Date(y0, m0 - 1, d0 + 1).getTime() / 1000,
      share: seenHere + seenElse > 0 ? seenElse / (seenHere + seenElse) : 0,
    }
  })()
  const estWeeks = (ra7: string, seen: [string, Sample[]][], startOf: (ra: string) => number, DAY: number): ((dd: number) => number)[] => {
    const need = EST_UNTIL - seen.length
    if (need <= 0 || !hourly) return []
    const { work, unseen, covered, share } = hourly
    // Days without readings, scaled up for the use elsewhere they can't show
    // (share is under 1 whenever any work here was read).  Both sides get it:
    // a measured week can start before the install, and its percent holds
    // that stretch's use elsewhere too.
    const lift = share < 1 ? 1 / (1 - share) : 1
    const lifted = (a: number, b: number) => work(a, b) + (lift - 1) * unseen(a, b)
    // work per 1%: the top reading of a week counts its work from the week's start
    const rateOf = (wst: number, ss: Sample[]) => {
      const tp = mostUsed(ss)
      return tp && tp.pts >= EST_MIN && wst >= covered ? lifted(wst, tp.s.at) / tp.pts : 0
    }
    const rates = seen.map(([ra, ss]) => rateOf(startOf(ra), ss)).filter(r => r > 0)
    const cur = byWindow('seven_day').get(ra7) ?? []
    const per1 = rates.length ? median(rates) : cur.length ? rateOf(startOf(ra7), cur) : 0
    if (!(per1 > 0)) return []
    const est = (a: number, b: number) => lifted(a, b) / per1
    const WK = 7 * DAY, end0 = Date.parse(ra7) / 1000, oldest = end0 - 15 * WK
    const resets = [...new Set(v.samples.filter(s => s.kind === 'seven_day' && s.resetsAt).map(s => Date.parse(s.resetsAt!) / 1000))]
    // the newest reset before `anchor` that is off its 7-day grid (more than
    // an hour off): where the reset time last moved, or null
    const moveBefore = (anchor: number) => {
      const offGrid = (t: number) => { const r = (((anchor - t) % WK) + WK) % WK; return Math.min(r, WK - r) > 3600 }
      const off = resets.filter(t => t < anchor - 3600 && offGrid(t))
      return off.length ? Math.max(...off) : null
    }
    const taken = new Set(seen.map(([ra]) => Math.round(Date.parse(ra) / 1000 / 3600)))
    const out: ((dd: number) => number)[] = []
    // Weeks ending at anchor - k weeks, back to where the reset time moved;
    // then on from that reset's own grid (its own week included).
    let anchor = end0, k = 1
    for (;;) {
      const moved = moveBefore(anchor), since = Math.max(covered, moved ?? -Infinity, oldest)
      for (; out.length < need; k++) {
        const end = anchor - k * WK, wst = end - WK
        if (wst < since) break
        if (taken.has(Math.round(end / 3600))) continue
        if (work(wst, end) / per1 < EST_FLOOR || est(wst, end) > EST_CAP) continue
        out.push(dd => est(wst, wst + Math.min(7, dd) * DAY))
      }
      // each pass starts at an older reset, so this ends
      if (out.length >= need || moved === null) return out
      anchor = moved, k = 0
    }
  }

  // --- 7D pace: this week against even pace and past weeks ---
  // Drawn like 5H pace.  With 3+ past weeks it shows their middle half as a
  // band; until then last week as a grey line.  The even-pace line (100% at
  // reset) is always there: it is what "Per day left" in the tiles spreads out.
  // Until 4 weeks have been measured, estimated weeks fill in (below).
  let pace7: Chart | null = null
  if (w7?.resetsAt) {
    const H = 124 + AXIS2, x0 = 34, top = 8, base = H - 16 - AXIS2, DAY = 86400
    // 7D pace takes the look's accent, like 5H pace (dev, 2026-12-09; was
    // SEVEN grey).  SEVEN stays the "7D" line behind the 5H windows climbs,
    // where a legend names it, so it is the same in every look.
    const C7 = ME
    const sx = (dd: number) => x0 + (dd / 7) * (HW - x0 - 4), sy = (p: number) => base - (Math.min(100, p) / 100) * (base - top)
    const byWin = byWindow('seven_day')
    const startOf = (ra: string) => Date.parse(ra) / 1000 - SPAN.seven_day
    const at = (ss: Sample[], st: number, dd: number) => pctAt(ss, st + dd * DAY)
    const past = [...byWin.entries()].filter(([ra, ss]) => ra !== w7.resetsAt && Date.parse(ra) <= now && ss.length >= 2)
      .sort((a, b) => Date.parse(a[0]) - Date.parse(b[0])).slice(-12)
    // Every past week with readings counts as measured, however late its
    // first reading (until 2026-12 only those read in their first 12 hours
    // did).  Before the first reading nothing was seen, so the days before it
    // are filled: shaped like the history's work in that stretch and scaled to
    // land on the first reading, or a straight line from 0% when the history
    // has no work there (use elsewhere) or doesn't cover it.  A first reading
    // of 0% leaves nothing to fill; from it on, the readings rule.
    const measured = ([ra, ss]: [string, Sample[]]) => {
      const wst = startOf(ra), first = ss.reduce((m, s) => (s.at < m.at ? s : m), ss[0]!)
      const gap = (first.at - wst) / DAY, gw = hourly && wst >= hourly.covered ? hourly.work(wst, first.at) : 0
      return (dd: number) => dd >= gap || first.pct <= 0 ? at(ss, wst, dd)
        : first.pct * (gw > 0 ? hourly!.work(wst, wst + dd * DAY) / gw : dd / gap)
    }
    const grid = Array.from({ length: 29 }, (_, i) => i / 4) // every 6 hours
    let out = pctGrid(x0, sy)
    const st = startOf(w7.resetsAt)
    const nowD = Math.max(0, Math.min(7, (now / 1000 - st) / DAY))
    const pctNow = d.est(w7)
    // Each past week as its % at a given day into it: measured weeks from
    // their readings, then estimated ones, newest first.
    const est = estWeeks(w7.resetsAt, past, startOf, DAY)
    const weeks: ((dd: number) => number)[] = [...past.map(measured), ...est]
    const nEst = est.length, tl = nEst ? '~' : ''
    const band7 = weeks.length >= 3 ? usualBand(grid, grid.map(dd => weeks.map(f => f(dd))), sx, sy) : null
    const usual7 = band7?.u ?? NO_USUAL
    if (band7) out += band7.svg
    out += `<line x1="${sx(0)}" y1="${sy(0)}" x2="${sx(7)}" y2="${sy(100)}" stroke="${DIM}" stroke-dasharray="4 4"/>`
    const lastWk = past[past.length - 1]
    const lastPts = lastWk ? lastWk[1].map(s => [(s.at - startOf(lastWk[0])) / DAY, s.pct] as [number, number]).filter(([dd]) => dd >= 0 && dd <= 7).sort((a, b) => a[0] - b[0]) : []
    const showLast = !usual7.p50.length && lastPts.length >= 2
    if (showLast) out += `<path d="${stepPath([...lastPts, [7, lastPts[lastPts.length - 1]![1]]], sx, sy)}" fill="none" stroke="${HIST}" stroke-width="2" stroke-linejoin="round"/>`
    const ss7 = byWin.get(w7.resetsAt) ?? []
    const curS7 = ss7.filter(s => { const dd = (s.at - st) / DAY; return dd >= 0 && dd <= nowD }).sort((a, b) => a.at - b.at)
    const cur = curS7.map(s => [(s.at - st) / DAY, s.pct] as [number, number])
    const pts7: [number, number][] = [[0, 0], ...cur, [nowD, pctNow]]
    // in model colours like 5H pace; otherwise, and the dot, in the accent
    const mx7 = modelsOf(curS7, w7.tokens.models), ks7 = mx7?.ks ?? null
    out += mx7 ? modelSteps(pts7, mx7, sx, sy, base) : oneColour('p7', C7, stepPath(pts7, sx, sy))
    const kAt7 = modelAt(ks7, pts7)
    const pc7 = ks7 ? colOf(lastModel(ks7)) : C7
    const rw = d.runway(w7)
    if (rw.r > 0 && nowD < 7) {
      const endD = rw.bad ? Math.min(7, nowD + rw.leftMs / 1000 / DAY) : 7
      const endP = Math.min(100, pctNow + rw.r * (endD - nowD) * 24)
      out += projection(sx, sy, base, nowD, pctNow, endD, endP, pc7, rw.bad)
    }
    out += nowMark(sx(nowD), sy(pctNow), pctNow, nowD > 4.7, pc7)
    for (let i = 0; i <= 7; i++) out += dayTick(sx(i), H - 2, (st + i * DAY) * 1000, i === 7 ? 'end' : 'middle')
    // hover: one column per 6 hours
    const cw = sx(0.25) - sx(0)
    grid.forEach((dd, i) => {
      const x = sx(dd), lines: TipLine[] = [stamp((st + dd * DAY) * 1000)]
      let mk = crossX(x, top, base)
      if (dd <= nowD) {
        const p = dd >= nowD - 0.1 ? pctNow : at(ss7, st, dd)
        const k = kAt7(dd)
        lines.push({ s: `This week ${Math.round(p)}%${k ? ` · ${nameOf(k)}` : ''}`, key: { col: k ? colOf(k) : C7 } })
        mk += ring(x, sy(p), C7)
      } else if (rw.r > 0) lines.push({ s: `Projected ${Math.round(Math.min(100, pctNow + rw.r * (dd - nowD) * 24))}%`, key: { col: pc7, kind: 'dash' } })
      lines.push({ s: `Even pace ${Math.round((dd / 7) * 100)}%`, key: { col: DIM, kind: 'dash' } })
      if (usual7.p50.length) lines.push(...usualTips(usual7, i, nEst > 0))
      else if (showLast) {
        const lp = lastPts.filter(q => q[0] <= dd)
        lines.push({ s: lp.length ? `Last week ${Math.round(lp[lp.length - 1]![1])}%` : 'Last week: no reading yet', key: { col: HIST } })
      }
      out += hover(hitRect(x - cw / 2, top, cw, base - top), mk, tipBox(x, top, H, lines))
    })
    const even = (nowD / 7) * 100
    const usual = usual7.p50.length ? quant(weeks.map(f => f(nowD)), 0.5) : null
    pace7 = {
      svg: svgDoc(H, out), alt: `7D window at ${Math.round(pctNow)}%, even pace ${Math.round(even)}% by now${usual !== null ? `, usual ${tl}${Math.round(usual)}%` : ''}`,
      right: runwayRight(rw, usual !== null ? `Usual ${tl}${Math.round(usual)}% by now` : `Even pace ${Math.round(even)}% by now`),
      rightBad: rw.bad,
      legend: [...(mx7 ? legendOf(mx7) : [{ name: 'This week', col: C7 }]),
        ...(usual7.p50.length ? [{ name: 'Usual', col: HIST }, { name: `Usual range: middle half of ${weeks.length} weeks${nEst ? `, ${nEst} estimated` : ''}`, col: mixV(CARD, HIST, 0.45) }] : showLast ? [{ name: 'Last week', col: HIST }] : []),
        { name: 'Dashed: even pace', col: DIM }],
    }
    text.push({ label: '7D pace', lead: `${Math.round(pctNow)}%`, rest: ` · ${pace7.right}`, bad: rw.bad })
  }

  // --- 5H windows: each window's climb, and how much work 1% bought in it ---
  // Replaces Limit size (0.7.8).  Two lanes on one real timeline:
  //   top:    how far each 5H window climbed (7D: its readings as steps;
  //           30D and 90D: each day's highest climb as a bar)
  //   bottom: work per 1% in each window at the measured model weights
  //           (scan.py _limitSize), against the usual figure (the median of
  //           every solid window).  A waveform joins the dots, filled to the
  //           usual line: green above (a bigger limit), red below (a smaller one).
  // Hollow dots used under 15% here: a rough figure, so the line through them
  // is dashed and the fill skips them.  Windows under 8 points have no figure.
  let windows: Chart | null = null
  {
    const SAT = 0.1                          // full colour 10% from usual
    const adj = v.limitSize
    const DAY = 86400
    // Every 5H window known: its readings (kept 120 days) and its ledger row.
    type W5 = { ra: string; st: number; end: number; pts: [number, number][]; ss: Sample[]; peak: number; per1: number; sure: boolean; models: string[]; outside: number }
    const rows5 = new Map<string, LedgerRow>()
    for (const r of ledger) if (r.kind === 'five_hour' && current(r)) rows5.set(r.resetsAt, r)
    const reads = byWindow('five_hour')
    const all: W5[] = []
    for (const ra of new Set([...rows5.keys(), ...reads.keys()])) {
      const end = Date.parse(ra) / 1000, st = end - SPAN.five_hour, r = rows5.get(ra)
      // the climb, thinned to one point per 5 minutes (the last, so the highest):
      // every reading as a step would make the 7D drawing too big for the pane
      const thin = new Map<number, Sample>()
      for (const x of (reads.get(ra) ?? []).sort((a, b) => a.at - b.at)) thin.set(Math.floor((x.at - st) / 300), x)
      const ss = [...thin.values()], pts = ss.map(x => [x.at, x.pct] as [number, number])
      const peak = Math.max(r?.pct ?? 0, ...pts.map(q => q[1]))
      if (peak <= 0) continue
      const per1 = r ? (adj ? (adj[ra] ?? 0) : herePer1(r)) : 0
      all.push({ ra, st, end, pts, ss, peak, per1, sure: !!r && herePts(r) >= 15, models: r?.models ?? [], outside: r?.outside ?? 0 })
    }
    all.sort((a, b) => a.st - b.st)
    if (all.length) {
      // Room on the right for the $ scale: the chart draws 34 px narrower and
      // HW is put back before the card is written (svgDoc uses the full width).
      const HW_FULL = HW
      HW -= 34
      const nowS = now / 1000
      const t1 = nowS, t0 = range === 7 ? nowS - 7 * DAY : dayOfKey(keys[0]!).setHours(0, 0, 0, 0) / 1000
      const inR = all.filter(w => w.end > t0 && w.st < t1)
      const solid = all.filter(w => w.sure && w.per1 > 0)
      const med = solid.length ? median(solid.map(w => w.per1)) : 0
      const first = all[0]!.st
      // Scale: from the lowest to the highest solid dot on show, never narrower
      // than usual ±15% (so a calm week's small wobble isn't blown up).  A
      // hollow dot outside it sits on the edge; its tooltip has the number.
      const shown = inR.filter(w => w.sure && w.per1 > 0).map(w => w.per1)
      const lo = med ? Math.min(med * 0.85, ...shown) : 0, hi = med ? Math.max(med * 1.15, ...shown) : 1
      const two = range === 7 // weekday and date under every day
      const x0 = 38, top = 8, laneH = 120, gap = 26, dotTop = top + laneH + gap, dotH = 112, base = dotTop + dotH, H = base + 18 + (two ? AXIS2 : 0), pad = 5
      const sx = (t: number) => x0 + ((t - t0) / (t1 - t0)) * (HW - x0)
      const syP = (p: number) => top + laneH - (Math.min(100, p) / 100) * laneH
      const syV = (x: number) => base - pad - ((Math.min(hi, Math.max(lo, x)) - lo) / (hi - lo || 1)) * (dotH - 2 * pad)
      const colOf = (x: number) => (med ? mixV(DIM, x >= med ? UP : DOWN, Math.min(1, Math.abs(x - med) / med / SAT)) : DIM)
      const vsTxt = (x: number) => { const p = Math.round((x / med - 1) * 100); return `${p >= 0 ? '+' : '−'}${Math.abs(p)}% vs usual` }
      // A climb's strength: as today up to 50%, then stronger until solid at
      // 100%, so a window near the limit stands out without a second colour
      // (red is kept for "smaller limit").  One decimal, as trim() keeps.
      const climbOp = (pk: number) => (0.5 + 0.5 * Math.min(1, Math.max(0, (pk - 50) / 50))).toFixed(1)
      // Model colours (0.7.15), as Daily: each window's climb split by the
      // models that did the work behind it, read from the per-model figures its
      // readings carry (cumulative since the window started): the open
      // window's full figures, or a finished one's "u" (0.7.16: scan.py sends
      // finished readings slimmed, with each family's work in thousands of
      // units).  A window whose readings have neither (before 0.7.1, over 91
      // days old, or readings gone) stays the climb colour.
      const mixOf = (w: W5): Mix | null => {
        if (!w.ss.length) return null
        const cum = w.ss.every(s => s.models) ? (s: Sample) => unitsOf(s.models!) : w.ss.every(s => s.u) ? (s: Sample) => s.u! : null
        if (!cum) return null
        let prev: Record<string, number> = {}
        const sh = w.ss.map(s => { const u = cum(s); const g = gainOf(prev, u); prev = u; return g })
        const shAll = [sh[0]!, ...sh, sh[sh.length - 1]!]
        return { ks: shAll.map(leadOf), sh: shAll, tot: prev }
      }
      // A step climb in model colours, compact: one fill and one line path per
      // colour.  The stretch after reading i takes ks[i] (the model behind the
      // rise into it); a run of stretches in one colour is one shape, its
      // outline starting with the rise into the run.
      const runSteps = (pts: [number, number][], ks: string[], sx: (t: number) => number, sy: (p: number) => number, base: number, op: number) => {
        const fill: Record<string, string> = {}, line: Record<string, string> = {}
        const X = (i: number) => r1(sx(pts[i]![0])), Y = (i: number) => r1(sy(pts[i]![1]))
        let i = 0
        while (i < pts.length - 1) {
          const k = ks[i]!
          let e = i
          while (e + 1 < pts.length - 1 && ks[e + 1] === k) e++
          // stretches i..e (each from point j to j+1 at point j's height)
          let top = ''
          for (let j = i; j <= e; j++) top += `V${Y(j)}H${X(j + 1)}`
          fill[k] = (fill[k] ?? '') + `M${X(i)},${r1(base)}${top}V${r1(base)}Z`
          line[k] = (line[k] ?? '') + `M${X(i)},${i > 0 ? Y(i - 1) : r1(base)}${top}`
          i = e + 1
        }
        return Object.entries(fill).map(([k, d]) => `<path d="${d}" fill="${modelCol(k)}" fill-opacity="${op}"/>`).join('') +
          Object.entries(line).map(([k, d]) => `<path d="${d}" fill="none" stroke="${modelCol(k)}" stroke-width="1.5" stroke-linejoin="round"/>`).join('')
      }
      // the models seen on show, for the legend; 'else' when a rise had no work here
      const seen = new Set<string>()
      // Each model's share of a window's work, biggest first, for tooltips
      // (0.7.17): from its readings when they have per-model figures, else
      // the ledger's mix (scan.py _limitMix, mixed windows only).
      const sharesOf = (w: W5): [string, number][] => {
        const tot = mixOf(w)?.tot ?? {}, sum = Object.values(tot).reduce((a, b) => a + b, 0)
        if (sum > 0) return Object.entries(tot).filter(([, u]) => u > 0).map(([k, u]) => [k, (u / sum) * 100] as [string, number]).sort((a, b) => b[1] - a[1])
        const lm = v.limitMix?.[w.ra]
        return lm ? Object.entries(lm).map(([m, p]) => [m.toLowerCase(), p] as [string, number]).sort((a, b) => b[1] - a[1]) : []
      }
      const leadCol = (w: W5) => { const k = sharesOf(w)[0]?.[0]; return k ? modelCol(k) : NEW }
      const tipShares = (w: W5): TipLine[] => {
        const sh = sharesOf(w)
        if (!sh.length) return w.models.length ? [w.models.join(' + ')] : []
        return sh.map(([k, p]) => ({ s: `${nameOf(k)} ${p < 1 ? '<1' : Math.round(p)}%`, key: { col: modelCol(k) } }))
      }
      // Gradient stops as percentages and one-decimal opacities: trim() cuts
      // every number in an attribute to one decimal, so 0.064 would become 0.0.
      const off = (y: number) => `${(Math.min(1, Math.max(0, (y - dotTop) / dotH)) * 100).toFixed(1)}%`
      const wave = (id: string, a: number) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${dotTop}" y2="${base}">` +
        `<stop offset="${off(syV(med * (1 + SAT)))}" stop-color="${UP}" stop-opacity="${a}"/><stop offset="${off(syV(med))}" stop-color="${UP}" stop-opacity="0.1"/>` +
        `<stop offset="${off(syV(med))}" stop-color="${DOWN}" stop-opacity="0.1"/><stop offset="${off(syV(med * (1 - SAT)))}" stop-color="${DOWN}" stop-opacity="${a}"/></linearGradient>`
      let out = `<defs><pattern id="wIdle" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="4" stroke="${GRID}" stroke-width="1.5"/></pattern>` +
        `<pattern id="wNone" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="${HIST}" stroke-width="1" stroke-opacity="0.6"/></pattern>` +
        `<linearGradient id="wClimb" x1="0" x2="0" y1="1" y2="0"><stop offset="0" stop-color="${NEW}" stop-opacity="0.2"/><stop offset="1" stop-color="${NEW}" stop-opacity="1"/></linearGradient>` +
        (med ? wave('wFill', 0.8) + wave('wLine', 1) : '') + `</defs>`
      // lanes: grid and labels
      out += pctGrid(x0, syP)
      if (med) {
        // normal scatter: ±10% around usual, shaded
        const yA = syV(med * 1.1), yB = syV(med * 0.9)
        out += `<rect x="${x0}" y="${yA}" width="${HW - x0}" height="${yB - yA}" fill="${HIST}" fill-opacity="0.2"/>`
        // units on the left; on the right the same figure in Opus dollars
        out += [lo, med, hi].map(t => (t === med || Math.abs(syV(t) - syV(med)) >= 11 ? gridLine(x0, syV(t), fmt(t)) + label(HW + 4, syV(t) + 3, usd(t))
          : `<line x1="${x0}" x2="${HW}" y1="${syV(t)}" y2="${syV(t)}" stroke="${GRID}"/>`)).join('')
        out += `<line x1="${x0}" x2="${HW}" y1="${syV(med)}" y2="${syV(med)}" stroke="${DIM}" stroke-dasharray="4 4"/>`
      }
      out += label(x0, top + laneH + 17, '▲ Climb of each window') + label(HW, top + laneH + 17, 'Work per 1% ▼', 'end')
      // before the first known window: nothing kept
      if (first > t0) {
        const xa = sx(Math.min(first, t1))
        out += `<rect x="${x0}" y="${top}" width="${xa - x0}" height="${base - top}" fill="url(#wNone)"/>`
        if (xa - x0 > 70) out += label((x0 + xa) / 2, top + laneH / 2, 'No data', 'middle')
      }
      // 7D behind the climbs, in SEVEN dark grey on the same 0-100% scale: its readings as
      // steps, dropping to 0 where a 7D window resets.  Thinned to one reading
      // per 30 minutes (7D) or 6 hours (30D, 90D): the History pane stops
      // redrawing past ~250k characters in all (see HOVER_CSS).
      const s7 = v.samples.filter(q => q.kind === 'seven_day' && q.resetsAt).sort((a, b) => a.at - b.at)
      const p7: [number, number][] = []
      {
        const bucket = range === 7 ? 1800 : 21600, th = new Map<number, Sample>()
        let pre: Sample | undefined
        for (const q of s7) { if (q.at < t0) { pre = q; continue } if (q.at > t1) break; th.set(Math.floor(q.at / bucket), q) }
        let ra = ''
        for (const q of [...(pre ? [pre] : []), ...th.values()]) {
          const st7 = Date.parse(q.resetsAt!) / 1000 - SPAN.seven_day
          if (ra && q.resetsAt !== ra && st7 > t0) p7.push([st7, p7[p7.length - 1]![1]], [st7, 0])
          ra = q.resetsAt!
          p7.push([Math.max(t0, q.at), q.pct])
        }
      }
      // the 7D reading at a moment, for tooltips
      const at7 = (t: number) => { let p: number | null = null; for (const [a, b] of p7) { if (a > t) break; p = b } return p }
      let back7 = ''
      if (p7.length) {
        let d7 = `M${sx(p7[0]![0])},${syP(p7[0]![1])}`
        for (const [t, p] of p7.slice(1)) d7 += ` H${sx(t)} V${syP(p)}`
        d7 += ` H${sx(t1)}`
        back7 = `<path d="${d7} V${syP(0)} H${sx(p7[0]![0])} Z" fill="${SEVEN}" fill-opacity="0.2"/><path d="${d7}" fill="none" stroke="${SEVEN}" stroke-width="1.5" stroke-linejoin="round"/>`
      }
      const tip7 = (t: number): TipLine[] => { const p = at7(t); return p === null ? [] : [{ s: `7D ${Math.round(p)}%`, key: { col: SEVEN } }] }
      // the waveform's points, in time order: [x, y, solid]
      const pts: [number, number, boolean][] = []
      let dots = '', hv = ''
      const dot = (cx: number, x: number, sure: boolean, r = 4) => {
        const c = colOf(x), cy = syV(x)
        return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${sure ? c : CARD}" stroke="${sure ? CARD : c}" stroke-width="${sure ? 2 : 1.5}"/>`
      }
      if (range === 7) {
        // idle stretches between windows (over an hour): hatched in the climb lane
        let prev = Math.max(t0, first)
        for (const w of inR) { if (w.st - prev > 3600) out += `<rect x="${sx(prev)}" y="${top}" width="${sx(w.st) - sx(prev)}" height="${laneH}" fill="url(#wIdle)"/>`; prev = Math.max(prev, Math.min(t1, w.end)) }
        if (t1 - prev > 3600) out += `<rect x="${sx(prev)}" y="${top}" width="${sx(t1) - sx(prev)}" height="${laneH}" fill="url(#wIdle)"/>`
        out += back7
        for (const w of inR) {
          // a step climb from 0, held until the window resets, then back to 0
          const a = Math.max(t0, w.st), endT = Math.min(t1, w.end)
          let d = `M${sx(a)},${syP(0)}`
          for (const [t, p] of w.pts) d += ` H${sx(Math.max(t0, t))} V${syP(p)}`
          if (!w.pts.length) d += ` V${syP(w.peak)}` // readings gone: the ledger's top reading
          d += ` H${sx(endT)}`
          const mx = w.pts.length ? mixOf(w) : null
          // an opaque card-coloured silhouette first, so the 7D line behind
          // never shows through the translucent climb
          out += `<path d="${d} V${syP(0)} Z" fill="${CARD}"/>`
          if (mx) {
            // Each run of rises led by one model is one shape in its colour,
            // a little stronger as the window nears 100% (0.7.18).  5H pace's
            // per-reading split bands made this chart pass the 131,072
            // characters an Svg may have once every past window had model
            // figures, and the app then drew no History pane at all.  The
            // minority models are in the tooltip.
            const ptsW: [number, number][] = [[a, 0], ...w.pts.map(([t, p]) => [Math.max(t0, t), p] as [number, number]), [endT, w.pts[w.pts.length - 1]![1]]]
            out += runSteps(ptsW, mx.ks, sx, syP, syP(0), +(+climbOp(w.peak) * 0.7).toFixed(1))
            if (endT < t1) out += `<line x1="${sx(endT)}" x2="${sx(endT)}" y1="${syP(ptsW[ptsW.length - 1]![1])}" y2="${syP(0)}" stroke="${modelCol(lastModel(mx.ks))}" stroke-width="1.5"/>`
            mx.ks.forEach(k => seen.add(k))
          } else {
            out += `<path d="${d} V${syP(0)} Z" fill="url(#wClimb)" fill-opacity="${climbOp(w.peak)}"/><path d="${d}${endT < t1 ? ` V${syP(0)}` : ''}" fill="none" stroke="${NEW}" stroke-width="1.5" stroke-linejoin="round"/>`
            seen.add('climb')
          }
          const cx = sx((a + endT) / 2)
          if (w.per1 > 0 && med) { pts.push([cx, syV(w.per1), w.sure]); dots += dot(cx, w.per1, w.sure) }
          const lines: TipLine[] = [`${stamp(w.st * 1000).replace(/ [A-Z]{2,5}$/, '')} to ${hm(w.end * 1000)}`,
            { s: `Climbed to ${w.peak}%${w.peak >= 100 ? ' · limit reached' : ''}`, key: { col: leadCol(w) } },
            ...tip7(endT),
            w.per1 > 0 && med ? { s: `${fmt(w.per1)} (${usd(w.per1)}) per 1% · ${vsTxt(w.per1)}${w.sure ? '' : ' · low confidence'}`, key: { col: colOf(w.per1), kind: w.sure ? 'dot' : 'ring' } }
              : { s: w.end > nowS ? 'Window still open' : 'Too little work to size', key: { col: DIM, kind: 'ring' } },
            // Mixed windows: each model's share of the limit used (scan.py
            // _limitMix), so a Fable-heavy window is plain on hover.
            ...tipShares(w),
            ...(w.outside > 0 ? [`${w.outside}% elsewhere`] : [])]
          const xa = sx(a), xb = sx(endT)
          hv += hover(hitRect(xa, top, Math.max(3, xb - xa), base - top), `<rect x="${xa}" y="${top}" width="${Math.max(3, xb - xa)}" height="${base - top}" fill="${INK}" fill-opacity="0.1"/>`, tipBox((xa + xb) / 2, top, H, lines))
        }
        // a tick at each midnight; each day's weekday and date centred on its
        // part of the timeline (left out when too little of the day is on show)
        for (let t = new Date(t0 * 1000).setHours(0, 0, 0, 0) / 1000; t < t1; t = new Date((t + DAY * 1.5) * 1000).setHours(0, 0, 0, 0) / 1000) {
          const a = Math.max(t0, t), z = Math.min(t1, new Date((t + DAY * 1.5) * 1000).setHours(0, 0, 0, 0) / 1000)
          if (t >= t0) out += `<line x1="${sx(t)}" x2="${sx(t)}" y1="${base}" y2="${base + 3}" stroke="${DIM}"/>`
          if (sx(z) - sx(a) >= 34) out += dayTick((sx(a) + sx(z)) / 2, H - 2, t * 1000)
        }
      } else {
        // 30D and 90D: a column per day; the day's highest climb as a bar, the
        // middle of its windows' work per 1% as a dot, a line for their range
        const cw = (HW - x0) / keys.length, bw = Math.max(1.5, cw - (cw > 6 ? 2 : 1))
        // from midnight to the next: 23 or 25 hours when the clocks change
        const edges = (k: string): [number, number] => [dayOfKey(k).setHours(0, 0, 0, 0) / 1000, dayOfKey(k).setHours(24, 0, 0, 0) / 1000]
        const dayWins = keys.map(k => { const [a, z] = edges(k); return all.filter(w => w.st >= a && w.st < z) })
        out += back7
        keys.forEach((k, i) => {
          const x = x0 + i * cw, ws = dayWins[i]!
          if (edges(k)[1] <= first) return
          if (!ws.length) { out += `<rect x="${x}" y="${top}" width="${cw}" height="${laneH}" fill="url(#wIdle)"/>`; return }
          const pk = Math.max(...ws.map(w => w.peak))
          // the bar split by the models behind that day's highest window, in
          // Daily's order with Daily's 1px gap between segments
          const top1 = ws.find(w => w.peak === pk)!, mx = mixOf(top1)
          const g = mx ? mx.tot : {}, gs = Object.values(g).reduce((p, q) => p + q, 0)
          const hAll = Math.max(2, (pk / 100) * laneH), bx = x + (cw - bw) / 2
          out += upBar(bx, syP(pk), bw, hAll, CARD) // masks the 7D line behind
          if (gs > 0) {
            const parts = order(g)
            let y = syP(0)
            parts.forEach((m, j) => {
              const h = hAll * (g[m]! / gs); y -= h
              out += parts.length - 1 === j ? upBar(bx, y, bw, Math.max(0.5, h - (j > 0 ? 1 : 0)), modelCol(m), +climbOp(pk))
                : `<rect x="${bx}" y="${y + 1}" width="${bw}" height="${Math.max(0.5, h - 1)}" fill="${modelCol(m)}" fill-opacity="${climbOp(pk)}"/>`
              seen.add(m)
            })
          } else { out += upBar(bx, syP(pk), bw, hAll, NEW, +climbOp(pk)); seen.add('climb') }
          const vals = ws.filter(w => w.per1 > 0).map(w => w.per1)
          if (vals.length && med) {
            const m = median(vals), cx = x + cw / 2, sure = ws.some(w => w.sure && w.per1 > 0)
            if (vals.length > 1) out += `<line x1="${cx}" x2="${cx}" y1="${syV(Math.max(...vals))}" y2="${syV(Math.min(...vals))}" stroke="${colOf(m)}" stroke-width="1.5" stroke-opacity="0.6"/>`
            pts.push([cx, syV(m), sure]); dots += dot(cx, m, sure, cw > 8 ? 3.5 : 2.5)
          }
        })
        for (const [a, z] of hoverSpans(keys.length)) {
          const ws = dayWins.slice(a, z + 1).flat(), name = spanName(a, z)
          const vals = ws.filter(w => w.per1 > 0).map(w => w.per1), pk = ws.length ? Math.max(...ws.map(w => w.peak)) : 0
          const before = dayOfKey(keys[z]!).setHours(24, 0, 0, 0) / 1000 <= first
          const lines: TipLine[] = before ? [name, 'No data'] : !ws.length ? [name, 'No use'] : [name, `${ws.length} ${ws.length === 1 ? 'window' : 'windows'}`,
            { s: `Highest climb ${pk}%`, key: { col: leadCol(ws.find(w => w.peak === pk)!) } },
            ...tipShares(ws.find(w => w.peak === pk)!),
            ...tip7(Math.min(t1, dayOfKey(keys[z]!).setHours(24, 0, 0, 0) / 1000 - 1)),
            ...(vals.length && med ? [{ s: `${fmt(median(vals))} (${usd(median(vals))}) per 1% (middle) · ${vsTxt(median(vals))}`, key: { col: colOf(median(vals)), kind: 'dot' as const } },
              ...(vals.length > 1 ? [{ s: `Range ${fmt(Math.min(...vals))} to ${fmt(Math.max(...vals))}`, key: { col: DIM } }] : [])] : [])]
          const xa = x0 + a * cw, wd = (z - a + 1) * cw
          hv += hover(hitRect(xa, top, wd, base - top), `<rect x="${xa}" y="${top}" width="${wd}" height="${base - top}" fill="${INK}" fill-opacity="0.1"/>`, tipBox(xa + wd / 2, top, H, lines))
        }
        const every = Math.ceil(keys.length / 6)
        // the last label ends at the edge instead of running off it
        keys.forEach((k, i) => { if ((keys.length - 1 - i) % every === 0) { const x = x0 + i * cw + cw / 2; out += x > HW - 16 ? label(HW, H - 2, shortDay(k), 'end') : label(x, H - 2, shortDay(k), 'middle') } })
      }
      // The waveform: a smooth line through every dot (each step eases across,
      // so it never overshoots one), dashed and faint where it touches a hollow
      // dot; the fill, down to the usual line, follows the solid dots only.
      if (med && pts.length > 1) {
        const step = (p: [number, number, boolean], q: [number, number, boolean]) => { const xm = (p[0] + q[0]) / 2; return ` C${xm},${p[1]} ${xm},${q[1]} ${q[0]},${q[1]}` }
        const sol = pts.filter(p => p[2]), yM = syV(med)
        if (sol.length > 1) {
          let f = `M${sol[0]![0]},${sol[0]![1]}`
          for (let i = 1; i < sol.length; i++) f += step(sol[i - 1]!, sol[i]!)
          out += `<path d="${f} L${sol[sol.length - 1]![0]},${yM} L${sol[0]![0]},${yM} Z" fill="url(#wFill)"/>`
        }
        let line = '', guess = ''
        for (let i = 1; i < pts.length; i++) {
          const seg = `M${pts[i - 1]![0]},${pts[i - 1]![1]}` + step(pts[i - 1]!, pts[i]!)
          if (pts[i - 1]![2] && pts[i]![2]) line += seg; else guess += seg
        }
        if (line) out += `<path d="${line}" fill="none" stroke="url(#wLine)" stroke-width="2" stroke-linecap="round"/>`
        if (guess) out += `<path d="${guess}" fill="none" stroke="url(#wLine)" stroke-width="1.2" stroke-opacity="0.5" stroke-dasharray="3 3"/>`
      }
      out += dots + hv
      // Header: the trend, as Limit size had it (15% or more counts as a change)
      const conf = solid.map(w => w.per1)
      let right = `${inR.length} windows`
      if (conf.length >= 8) {
        const recent = median(conf.slice(-3)), chg = med > 0 ? (recent - med) / med : 0
        right = Math.abs(chg) < 0.15 ? `Steady · usual ${fmt(med)} per 1%` : `${chg < 0 ? 'Down' : 'Up'} ${Math.round(Math.abs(chg) * 100)}% lately`
      } else if (med) right += ` · usual ${fmt(med)} per 1%`
      const hot = inR.filter(w => w.peak >= 90).length
      HW = HW_FULL
      windows = {
        svg: svgDoc(H, out), alt: `${inR.length} 5H windows over ${range} days${hot ? `, ${hot} reached 90%` : ''}${med ? `, usual ${fmt(med)} work units per 1%` : ''}`,
        right, rightBad: right.startsWith('Down'),
        legend: [...[...LEGEND_ORDER, ...[...seen].filter(k => k !== 'else' && k !== 'climb' && !LEGEND_ORDER.includes(k))].filter(k => seen.has(k)).map(k => ({ name: nameOf(k), col: modelCol(k) })),
          ...(seen.has('else') ? [{ name: nameOf('else'), col: modelCol('else') }] : []),
          ...(seen.has('climb') ? [{ name: range === 7 ? 'Window climb' : 'Highest climb that day', col: NEW }] : []), ...(p7.length ? [{ name: '7D', col: SEVEN }] : []),
          { name: 'Bigger limit', col: UP, glyph: '●' }, { name: 'Smaller limit', col: DOWN, glyph: '●' }, { name: 'Under 15% used', col: DIM, glyph: '○' },
          ...(range === 7 ? [] : [{ name: 'Range that day', col: DIM, glyph: '│' }]),
          ...(med ? [{ name: `Usual ${fmt(med)}`, col: DIM, glyph: '┄' }, { name: 'Normal ±10%', col: mixV(CARD, HIST, 0.5) }] : []),
          { name: 'No use', col: DIM, glyph: '▨' }],
      }
      text.push({ label: '5H windows', lead: right, rest: '' })
    }
  }

  // --- Limit by time: work per 1% of 5H by weekday and 4-hour block ---
  // From scan.py's by_time(): every kept tick (180 days, so the range buttons
  // do not change it), model-adjusted.  Each cell against the usual figure
  // (all kept ticks pooled).  Same rules as 5H windows (0.7.13): green a
  // bigger limit, red a smaller one, faint at usual and full colour at 10%
  // off; the header names a slot only at 15%+ off.  A cell is an outline only,
  // too little data to trust its colour, when it pools under BT_MIN_DAYS days
  // or its 90% range is wider than 15%.  The range is measured between days
  // (scan.py), since ticks from one session are not separate evidence.
  let byTime: Chart | null = null
  {
    const bt = v.byTime
    const SAT = 0.1, TREND = 0.15, BT_MIN_DAYS = 3  // as 5H windows: full colour 10% off, header from 15%
    // older scans have no per-cell days: judge those by their range alone
    const weak = (c: ByTimeCell) => (c.days ?? BT_MIN_DAYS) < BT_MIN_DAYS || c.err / c.per1 > 0.15
    if (bt && bt.per1 > 0 && bt.grid?.some(r => r.some(Boolean))) {
      const blocks = bt.grid[0]!.length, bh = 24 / blocks
      // Each row pools every matching weekday in the kept ticks, so its right
      // edge says how many days went in (scan.py by_time "days"), not a date.
      const days = bt.days, dw = days ? 40 : 0
      const x0 = 32, cell = (HW - x0 - dw) / blocks, ch = 13, H = 7 * (ch + 2) + 14
      let out = '', hv = ''
      bt.grid.forEach((row, r) => {
        const y = r * (ch + 2)
        out += label(x0 - 6, y + 10, WEEK[r]!, 'end')
        if (days) out += label(HW, y + 10, `${days[r] ?? 0} ${days[r] === 1 ? 'day' : 'days'}`, 'end')
        row.forEach((c, b) => {
          const x = x0 + b * cell + 1, w = cell - 2
          if (!c) { out += `<rect x="${x}" y="${y}" width="${w}" height="${ch}" rx="2" fill="${EMPTY}"/>`; return }
          const diff = c.per1 / bt.per1 - 1, thin = weak(c)
          const col = mixV(EMPTY, diff >= 0 ? UP : DOWN, 0.1 + 0.9 * Math.min(1, Math.abs(diff) / SAT))
          out += thin
            ? `<rect x="${x + 0.75}" y="${y + 0.75}" width="${w - 1.5}" height="${ch - 1.5}" rx="2" fill="none" stroke="${col}" stroke-width="1.5"/>`
            : `<rect x="${x}" y="${y}" width="${w}" height="${ch}" rx="2" fill="${col}"/>`
          const sign = diff >= 0.005 ? '+' : diff <= -0.005 ? '−' : ''
          hv += hover(hitRect(x, y, w, ch), `<rect x="${x - 1}" y="${y - 1}" width="${w + 2}" height="${ch + 2}" rx="3" class="o"/>`,
            tipBox(x + w / 2, y + ch + 4, H, [`${WEEK[r]} ${hourTxt(b * bh)} to ${hourTxt(((b + 1) * bh) % 24)}`,
              `${sign}${Math.abs(Math.round(diff * 100))}% vs usual`, `${fmt(c.per1)} work units per 1%`,
              `${c.n} ticks${c.days ? ` over ${c.days} ${c.days === 1 ? 'day' : 'days'}` : ''}, ${c.pct}% moved`,
              `Likely range ±${Math.round((c.err / c.per1) * 100)}%${thin ? ', too little data to judge' : ''}`]))
        })
      })
      for (let b = 0; b < blocks; b += blocks > 6 ? 2 : 1) out += label(x0 + b * cell + 1, H - 1, hourTxt(b * bh).replace(' ', '').toLowerCase())
      // the strongest trustworthy cell, for the header
      let best: { d: number; name: string } | null = null
      bt.grid.forEach((row, r) => row.forEach((c, b) => {
        if (!c || weak(c)) return
        const d_ = c.per1 / bt.per1 - 1
        if (!best || Math.abs(d_) > Math.abs(best.d)) best = { d: d_, name: `${WEEK[r]} ${hourTxt(b * bh).replace(' ', '').toLowerCase()}` }
      }))
      const b_ = best as { d: number; name: string } | null
      const right = (b_ && Math.abs(b_.d) >= TREND ? `${b_.name} ${b_.d > 0 ? '+' : '−'}${Math.round(Math.abs(b_.d) * 100)}%` : `${bt.ticks} ticks · no clear pattern yet`)
      byTime = {
        svg: svgDoc(H, out + hv), alt: `Work per 1% of 5H by weekday and ${bh}-hour block against the usual figure of ${bt.ticks} ticks`, right,
        legend: [{ name: 'Smaller limit', col: DOWN }, { name: 'Bigger limit', col: UP }, { name: 'Outline: too little data', col: DIM }],
      }
      text.push({ label: 'Limit by time', lead: right, rest: '' })
    }
  }

  // --- Projects: where the work went ---
  // Hidden names (for screenshots): Project 1 is the range's biggest, and the
  // same number is used in the drill-down, its pickers and its export.
  const PW: Record<string, number> = {}
  for (const k of keys) for (const [p, u] of Object.entries(D[k]?.p ?? {})) PW[p] = (PW[p] ?? 0) + u
  const projOrder = Object.entries(PW).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(e => e[0])
  const alias: Record<string, string> = hide ? Object.fromEntries(projOrder.map((p, i) => [p, `Project ${i + 1}`])) : {}
  const shown = (p: string) => alias[p] ?? p
  let projects: Chart | null = null
  {
    const all = projOrder.map(p => [p, PW[p]!] as [string, number])
    if (all.length) {
      const topN = all.slice(0, 5), rest = all.slice(5).reduce((a, b) => a + b[1], 0)
      const rows = rest > 0 ? [...topN, ['Other', rest] as [string, number]] : topN
      const rowH = 22, H = rows.length * rowH, lx = 126
      const max = Math.max(...rows.map(r => r[1]))
      let out = `<defs>${gradDef('pj', ME, false)}${gradDef('po', MODEL_COL.other!, false)}</defs>`, hv = ''
      const sum = all.reduce((a, b) => a + b[1], 0)
      rows.forEach(([raw, u], i) => {
        const isRest = raw === 'Other' && i === rows.length - 1 && rest > 0
        const name = isRest ? raw : shown(raw)
        const y = i * rowH + 4, w = Math.max(2, (u / max) * (HW - lx - 52))
        const nm = name.length > 20 ? name.slice(0, 19) + '…' : name
        out += `<text x="0" y="${y + 11}" fill="${INK}" font-size="11">${esc(nm)}</text>` +
          rightBar(lx, y, w, 14, isRest ? 'url(#po)' : 'url(#pj)') +
          `<text x="${lx + w + 6}" y="${y + 11}" fill="${DIM}" font-size="11">${esc(valTxt(u))}</text>`
        hv += hover(hitRect(-4, y - 3, HW + 4, rowH), `<rect x="-4" y="${y - 3}" width="${HW + 4}" height="${rowH}" rx="4" fill="${INK}" fill-opacity=".07"/>`,
          tipBox(lx + w + 40, y - 3, Math.max(H, 48), [isRest ? `Other (${all.length - 5} folders)` : name, `${valTxt(u)} · ${Math.round((u / sum) * 100)}% of work`, `${fmt(u)} work units`]))
      })
      out += hv
      const label_ = (r: [string, number], i: number) => (rest > 0 && i === rows.length - 1 ? r[0] : shown(r[0]))
      projects = { svg: svgDoc(Math.max(H, 48), out), alt: `Top projects: ${rows.map((r, i) => `${label_(r, i)} ${valTxt(r[1])}`).join(', ')}`, right: `${unit}, ${range} days` }
      const top3 = rows.slice(0, 3).map((r, i) => `${label_(r, i)} ${valTxt(r[1])}`)
      text.push({ label: 'Projects', lead: top3[0] ?? '', rest: top3.slice(1).map(t => ` · ${t}`).join('') })
    }
  }

  // --- Start-up load (0.10.0): this session's, part by part, against the usual ---
  // What a session sends before any work (scan.py's Why): tool definitions,
  // the system prompt, MCP servers, the skill list, CLAUDE.md files.  Parts
  // you choose (MCP servers, CLAUDE.md, skills) are rose, built-in ones grey;
  // a tick marks each part's usual (the median of recent sessions).  Parts
  // under 2% of the total share one row.  Hidden names: MCP servers become
  // MCP 1, 2... by size (a server's name can say what you work on).
  let startup: Chart | null = null
  {
    const w = v.session?.why
    if (w && w.parts.length && w.startup > 0) {
      type Row = { name: string; tok: number; opt: boolean; usual: number | null }
      let mi = 0
      const nameOf = (id: string, nm: string) => (hide && id.startsWith('mcp:') ? `MCP ${++mi}` : nm)
      const big = w.parts.filter(p => p[2] >= 0.02 * w.startup)
      const small = w.parts.filter(p => p[2] < 0.02 * w.startup)
      const rows: Row[] = big.map(p => ({ name: nameOf(p[0], p[1]), tok: p[2], opt: !!p[3], usual: p[4] }))
      if (small.length) {
        rows.push({
          name: `${small.length} more`, tok: small.reduce((a, p) => a + p[2], 0), opt: small.every(p => p[3]),
          usual: small.every(p => p[4] !== null) ? small.reduce((a, p) => a + (p[4] ?? 0), 0) : null,
        })
      }
      const rowH = 22, H = rows.length * rowH, lx = 126
      const max = Math.max(...rows.map(r => Math.max(r.tok, r.usual ?? 0)), 1)
      const span = HW - lx - 52
      let out = '', hv = ''
      rows.forEach((r, i) => {
        const y = i * rowH + 4, bw = Math.max(2, (r.tok / max) * span)
        const nm = r.name.length > 20 ? r.name.slice(0, 19) + '…' : r.name
        out += `<text x="0" y="${y + 11}" fill="${INK}" font-size="11">${esc(nm)}</text>` +
          rightBar(lx, y, bw, 14, r.opt ? STARTUP : HIST) +
          (r.usual !== null && r.usual > 0 ? `<line x1="${lx + (r.usual / max) * span}" x2="${lx + (r.usual / max) * span}" y1="${y - 2}" y2="${y + 16}" stroke="${INK}" stroke-width="1.5"/>` : '') +
          `<text x="${lx + Math.max(bw, r.usual ? (r.usual / max) * span : 0) + 6}" y="${y + 11}" fill="${DIM}" font-size="11">${fmt(r.tok)}</text>`
        hv += hover(hitRect(-4, y - 3, HW + 4, rowH), `<rect x="-4" y="${y - 3}" width="${HW + 4}" height="${rowH}" rx="4" fill="${INK}" fill-opacity=".07"/>`,
          tipBox(lx + bw + 40, y - 3, Math.max(H, 48), [r.name, `${fmt(r.tok)} tokens · ${Math.round((r.tok / w.startup) * 100)}% of start-up`,
            r.usual !== null ? `Usual ${fmt(r.usual)}` : 'No usual yet', r.opt ? 'Optional' : 'Built in']))
      })
      out += hv
      startup = {
        svg: svgDoc(Math.max(H, 48), out),
        alt: `Start-up load ${fmt(w.startup)} tokens: ${rows.map(r => `${r.name} ${fmt(r.tok)}`).join(', ')}`,
        right: `${fmt(w.startup)} this session${w.usualStartup ? ` · usual ${fmt(w.usualStartup)}` : ''}`,
        legend: [{ name: 'Optional', col: STARTUP }, { name: 'Built in', col: HIST }, { name: 'Usual', col: INK, glyph: '│' }],
      }
      text.push({ label: 'Start-up parts', lead: fmt(w.startup), rest: `${w.usualStartup ? ` (usual ${fmt(w.usualStartup)})` : ''} · ${rows.slice(0, 3).map(r => `${r.name} ${fmt(r.tok)}`).join(' · ')}` })
    }
  }

  // --- Hours: weekday x hour, one hue by strength ---
  let hours: Chart | null = null
  {
    const M = WEEK.map(() => Array(24).fill(0) as number[])
    for (const k of keys) {
      const b = D[k]
      if (!b) continue
      const wd = (dayOfKey(k).getDay() + 6) % 7 // Monday first
      b.h.forEach((u, h) => { M[wd]![h] = M[wd]![h]! + u })
    }
    const max = Math.max(...M.flat())
    if (max > 0) {
      const x0 = 32, cell = (HW - x0) / 24, ch = 13, H = 7 * (ch + 2) + 14
      let out = '', hv = ''
      const all = M.flat().reduce((a, b) => a + b, 0)
      M.forEach((row, r) => {
        out += label(x0 - 6, r * (ch + 2) + 10, WEEK[r]!, 'end')
        row.forEach((u, h) => {
          const t = u / max, x = x0 + h * cell + 1, y = r * (ch + 2)
          out += `<rect x="${x}" y="${y}" width="${cell - 2}" height="${ch}" rx="2" fill="${t < 0.02 ? EMPTY : ME}" fill-opacity="${t < 0.02 ? 1 : (0.18 + t * 0.82).toFixed(2)}"/>`
          // 0.7.19: Hours was the pane's biggest chart (168 tooltips).  An
          // empty cell gets none (it only said "No work"), and the hover
          // target outlines itself on hover (class k in HOVER_CSS) instead of
          // carrying a second outline shape.
          if (u > 0) hv += hover(`<rect x="${x - 1}" y="${y - 1}" width="${cell}" height="${ch + 2}" rx="3" fill="transparent" class="k"/>`, '',
            tipBox(x + cell / 2, y + ch + 4, H, [`${WEEK[r]} ${hourTxt(h)} to ${hourTxt((h + 1) % 24)}`, valTxt(u),
              `${fmt(u)} work units · ${Math.round((u / all) * 100)}% of ${range} days`]))
        })
      })
      out += hv
      for (const h of [0, 6, 12, 18]) out += label(x0 + h * cell + 1, H - 1, hourTxt(h).replace(' ', '').toLowerCase())
      hours = { svg: svgDoc(H, out), alt: 'Work by weekday and hour of day', right: 'by hour, local time', legend: [{ name: 'Less', col: mixV(CARD, ME, 0.3) }, { name: 'More', col: ME }] }
    }
  }

  // --- Re-reading: per day, re-reading (grey) under new work (accent) ---
  let reread: Chart | null = null
  {
    const H = 100, x0 = 34, top = 8, base = H - 16
    const totals = keys.map(k => dayTotal(D[k]))
    const max = niceMax(val(Math.max(...totals, 0)) * 1.05)
    const sy = (x: number) => (x / max) * (base - top)
    const sx = (HW - x0) / keys.length, gap = sx > 6 ? 2 : 1, bw = Math.max(1, sx - gap)
    let out = `<defs>${gradDef('rn', NEW, true)}</defs>` + [0, max / 2, max].map(t => gridLine(x0, base - sy(t), tick(t))).join(''), hv = ''
    for (const [a, z] of hoverSpans(keys.length)) {
      const cx = x0 + ((a + z + 1) / 2) * sx
      const name = spanName(a, z)
      const t = totals.slice(a, z + 1).reduce((p, q) => p + q, 0)
      const r = keys.slice(a, z + 1).reduce((p, k) => p + (D[k]?.r ?? 0), 0)
      hv += hover(hitRect(x0 + a * sx, top, (z - a + 1) * sx, base - top), a === z ? crossX(cx, top, base) : `<rect x="${x0 + a * sx}" y="${top}" width="${(z - a + 1) * sx}" height="${base - top}" fill="${INK}" fill-opacity=".07"/>`,
        tipBox(cx, top, H, t > 0
          ? [name, `Re-reading ${Math.round((r / t) * 100)}% · ${valTxt(r)}`, `New work ${valTxt(t - r)}`, `Total ${valTxt(t)}`]
          : [name, 'No work']))
    }
    keys.forEach((k, i) => {
      const b = D[k], t = totals[i]!
      if (!b || t <= 0) return
      const hh = sy(val(b.r)), nh = sy(val(t - b.r)), x = x0 + i * sx + gap / 2
      out += `<rect x="${x}" y="${base - hh}" width="${bw}" height="${hh}" fill="${HIST}"/>` + upBar(x, base - hh - nh, bw, Math.max(0.5, nh - 1), 'url(#rn)')
    })
    out += label(x0 + 2, H - 2, shortDay(keys[0]!)) + label(HW, H - 2, 'Today', 'end') + hv
    const R = keys.reduce((a, k) => a + (D[k]?.r ?? 0), 0), T = totals.reduce((a, b) => a + b, 0)
    if (T > 0) {
      reread = {
        svg: svgDoc(H, out), alt: `${Math.round((R / T) * 100)}% of work re-reading the conversation over ${range} days`, right: `${Math.round((R / T) * 100)}% of work`,
        legend: [{ name: 'Re-reading the conversation', col: HIST }, { name: 'New work', col: NEW }],
      }
    }
  }

  // --- Trends (0.10.0): Start-up load, Per turn and Main causes ---
  // From each day's trend rows (scan.py "Trends"), in list units as kept:
  // Per turn and causes are ratios, so the model weights don't matter.  The
  // usual, the usual range and each session's cause are worked out here over
  // the range on screen, with the band's rule (numbers.ts causesOf), as the
  // Sessions list under the charts does: a session is counted once over the
  // range, in the week (day at 7D) it first worked.
  const rowsOf = (k: string): TrendRow[] => hist?.days?.[k]?.w ?? []
  type Ses = { id: string; u: number; n: number; su: number; pk: number; rc: number; subs: number; tr: number; th: number; first: number }
  const sess = new Map<string, Ses>()
  keys.forEach((k, i) => {
    for (const [id, u, n, su, pk, rc, subs, tr, th] of rowsOf(k)) {
      const s = sess.get(id) ?? { id, u: 0, n: 0, su: 0, pk: 0, rc: 0, subs: 0, tr: 0, th: 0, first: i }
      s.u += u; s.n += n; s.su = Math.max(s.su, su); s.pk = Math.max(s.pk, pk); s.rc += rc
      s.subs = Math.max(s.subs, subs); s.tr = tr; s.th += th * u
      sess.set(id, s)
    }
  })
  // Per turn needs a turn, so its figures use the sessions that have one.
  // A session with work but none of your messages in the range still worked:
  // it stays in Costliest sessions and in the total the shares are taken of.
  // Before 0.11.2 it was dropped from both, so a big one went unseen and
  // every other session's share read high.
  const worked = [...sess.values()].filter(s => s.u > 0)
  const all = worked.filter(s => s.n > 0)
  const pers = all.map(s => s.u / s.n)
  const usual = pers.length >= WHY_MIN ? median(pers) : 0
  const lo = usual > 0 ? quant(pers, 0.25) / usual : 0
  const high = usual > 0 ? Math.max(WHY_HIGH, quant(pers, 0.75) / usual) : WHY_HIGH
  // Hover targets: a day at 7D, a week past it.  The pane has one size limit
  // for every chart together, and these three come after the older ones.
  const trendSpans = (n: number) => hoverSpans(n, n > 7 ? 7 : 1)
  const xTxt = (x: number) => `${x < 10 ? x.toFixed(1) : Math.round(x)}x`
  const sx = (HW - 34) / keys.length, gap = sx > 6 ? 2 : 1, bw = Math.max(1, sx - gap), x0 = 34

  // Start-up load: each day's median start-up, built in under optional, the
  // optional part by part.  The six biggest parts across all stored days get
  // a colour each (PART_COLS, so a part keeps its colour when the range
  // changes); the rest share Other.  A day before parts were logged is one
  // faded bar.  `pick` (a part from the table under the chart) draws that
  // part alone, on its own scale, so a 2k part reads as clearly as a 12k one.
  let suTrend: Chart | null = null
  const suParts: SuPart[] = []
  {
    const H = 120, top = 16, base = H - 16
    const sus = keys.map(k => hist?.days?.[k]?.su)
    const allDays = Object.keys(hist?.days ?? {}).sort()
    // Hide Names numbers servers as Start-up parts does (this session's, by
    // size), so MCP 1 is the same server in both charts; others follow.
    const alias = new Map<string, string>()
    for (const p of v.session?.why?.parts ?? []) {
      if (p[0].startsWith('mcp:') && p[2] >= 0.02 * (v.session?.why?.startup ?? 0)) alias.set(p[1], `MCP ${alias.size + 1}`)
    }
    const nm = (n: string) => (hide && n.endsWith(' MCP') ? (alias.get(n) ?? (alias.set(n, `MCP ${alias.size + 1}`), alias.get(n)!)) : n)
    // The six coloured parts: biggest day across every stored day, ties by name.
    const biggest = new Map<string, number>(), firstSeen = new Map<string, string>()
    for (const k of allDays) for (const [p, t] of Object.entries(hist?.days?.[k]?.sp ?? {})) {
      biggest.set(p, Math.max(biggest.get(p) ?? 0, t))
      if (!firstSeen.has(p)) firstSeen.set(p, k)
    }
    const slots = [...biggest].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, PART_COLS.length).map(([p]) => p)
    const colOf = (p: string) => PART_COLS[slots.indexOf(p)] ?? PART_OTHER
    // The first day any part was logged: a part seen that day may be older.
    const firstLogged = allDays.find(k => (hist?.days?.[k]?.su?.[1] ?? null) !== null)
    // One day's optional parts, scaled so they add up to its optional median
    // (each part's median is its own, so their sum can run a little over).
    const dayParts = (k: string, opt: number) => {
      const sp = hist?.days?.[k]?.sp ?? {}
      const sum = Object.values(sp).reduce((a, b) => a + b, 0)
      const f = sum > opt && sum > 0 ? opt / sum : 1
      const named = slots.map(p => (sp[p] ?? 0) * f)
      return { named, other: Math.max(0, opt - named.reduce((a, b) => a + b, 0)) }
    }
    if (sus.some(s => s && s[0] > 0)) {
      // Every optional part of the range, for the table under the chart.
      const rows = new Map<string, SuPart>()
      keys.forEach(k => {
        for (const [p, t] of Object.entries(hist?.days?.[k]?.sp ?? {})) {
          const r = rows.get(p) ?? { name: p, label: nm(p), col: colOf(p), latest: 0, latestDay: k, biggest: 0, first: firstSeen.get(p) ?? k, firstOrEarlier: firstSeen.get(p) === firstLogged, days: 0 }
          r.latest = t; r.latestDay = k; r.biggest = Math.max(r.biggest, t); r.days++
          rows.set(p, r)
        }
      })
      suParts.push(...[...rows.values()].sort((a, b) => b.latestDay.localeCompare(a.latestDay) || b.latest - a.latest))
      const picked = pick && rows.has(pick) ? pick : null
      let out = '', hv = ''
      // The axis: a closer top than niceMax (start-ups sit near 100k, where
      // its next step, 200k, halves the bars); a picked part gets its own.
      const vals = picked ? keys.map(k => hist?.days?.[k]?.sp?.[picked] ?? 0) : sus.map(s => s?.[0] ?? 0)
      const top0 = Math.max(0, ...vals) * 1.08
      const p10 = 10 ** Math.floor(Math.log10(Math.max(1, top0)))
      const max = ([1, 1.2, 1.5, 2, 3, 4, 5, 6, 8, 10].find(m => m * p10 >= top0) ?? 10) * p10
      const sy = (x: number) => (x / max) * (base - top)
      out += [0, max / 2, max].map(t => gridLine(x0, base - sy(t), fmt(t))).join('')
      const drawn = new Set<string>()
      let anyOther = false
      keys.forEach((k, i) => {
        const s = sus[i]
        const x = x0 + i * sx + gap / 2
        if (picked) {
          const t = vals[i]!
          if (t > 0) out += upBar(x, base - sy(t), bw, sy(t), colOf(picked) === PART_OTHER ? TOOLRES : colOf(picked))
          return
        }
        if (!s || s[0] <= 0) return
        if (s[1] === null) { out += upBar(x, base - sy(s[0]), bw, sy(s[0]), HIST, 0.4); return }
        // built in at the base, then the six in slot order, then Other on top;
        // a hairline of card between segments keeps neighbours apart
        const segs: [number, string][] = [[s[0] - s[1], HIST]]
        const { named, other } = dayParts(k, s[1])
        named.forEach((t, j) => { if (t > 0) { segs.push([t, PART_COLS[j]!]); drawn.add(slots[j]!) } })
        if (other > 0) { segs.push([other, PART_OTHER]); anyOther = true }
        let acc = 0
        segs.forEach(([t, c], j) => {
          const h = sy(t), y = base - sy(acc) - h
          out += j === segs.length - 1 ? upBar(x, y, bw, Math.max(0.5, h - 0.8), c) : `<rect x="${x}" y="${y + 0.8}" width="${bw}" height="${Math.max(0.5, h - 0.8)}" fill="${c}"/>`
          acc += t
        })
      })
      for (const [a, z] of trendSpans(keys.length)) {
        const cx = x0 + ((a + z + 1) / 2) * sx
        const ss = sus.slice(a, z + 1).filter((s): s is [number, number | null, number] => !!s && s[0] > 0)
        const lines: TipLine[] = [spanName(a, z)]
        if (picked) {
          const t = vals.slice(a, z + 1).filter(x => x > 0)
          lines.push(t.length ? `${nm(picked)} ${fmt(median(t))}` : `No ${nm(picked)}`)
        } else if (ss.length) {
          const tok = median(ss.map(s => s[0])), n = ss.reduce((p, s) => p + s[2], 0)
          lines.push(`${fmt(tok)} start-up · ${n} session${n === 1 ? '' : 's'}`)
          const opt = ss.filter(s => s[1] !== null).map(s => s[1] as number)
          if (!opt.length) lines.push('Parts not logged')
          else {
            lines.push({ s: `Built in ${fmt(tok - median(opt))}`, key: { col: HIST } })
            // every part of the span, biggest first, with its colour
            const parts: Record<string, number[]> = {}
            for (const k of keys.slice(a, z + 1)) for (const [p, t] of Object.entries(hist?.days?.[k]?.sp ?? {})) (parts[p] ??= []).push(t)
            const list = Object.entries(parts).map(([p, t]) => [p, median(t)] as const).sort((x, y) => y[1] - x[1])
            list.slice(0, 10).forEach(([p, t]) => lines.push({ s: `${nm(p)} ${fmt(t)}`, key: { col: colOf(p) } }))
            if (list.length > 10) lines.push(`${list.length - 10} more, up to ${fmt(list[10]![1])} each`)
          }
        } else lines.push('No sessions began')
        hv += hover(hitRect(x0 + a * sx, top, (z - a + 1) * sx, base - top), a === z ? crossX(cx, top, base) : `<rect x="${x0 + a * sx}" y="${top}" width="${(z - a + 1) * sx}" height="${base - top}" fill="${INK}" fill-opacity=".07"/>`,
          tipBox(cx, top, H, lines))
      }
      out += label(x0 + 2, H - 2, shortDay(keys[0]!)) + label(HW, H - 2, 'Today', 'end') + hv
      const firstS = sus.find(s => s && s[0] > 0)!, lastS = [...sus].reverse().find(s => s && s[0] > 0)!
      const pr = picked ? rows.get(picked)! : null
      suTrend = {
        svg: svgDoc(H, out),
        alt: pr ? `${pr.label} per day, ${fmt(pr.latest)} on ${shortDay(pr.latestDay)}, at most ${fmt(pr.biggest)}`
          : `Start-up load per day, ${fmt(firstS[0])} to ${fmt(lastS[0])} tokens over ${range} days`,
        right: pr ? `${pr.label} alone` : `${fmt(firstS[0])} → ${fmt(lastS[0])}`,
        // the legend names every coloured part drawn anywhere in the range
        legend: pr ? [{ name: pr.label, col: colOf(pr.name) === PART_OTHER ? TOOLRES : colOf(pr.name) }]
          : [...slots.filter(p => drawn.has(p)).map(p => ({ name: nm(p), col: colOf(p) })),
            ...(anyOther ? [{ name: 'Other', col: PART_OTHER }] : []), { name: 'Built in', col: HIST }],
        note: pr ? 'Own scale.' : 'Median per session.',
      }
      text.push({ label: 'Start-up load', lead: `${fmt(firstS[0])} → ${fmt(lastS[0])}`, rest: ' a session' })
    }
  }

  // Per turn: each day's median session against the range's usual, on a
  // plain scale from 0 (a short bar reads as less, never as negative), with
  // the usual range shaded and 1x dashed.  Amber past the usual range.
  let perTurn: Chart | null = null
  if (usual > 0) {
    const H = 120, top = 10, base = H - 16, cap4 = 4
    const sy = (x: number) => (Math.min(cap4, x) / cap4) * (base - top)
    const dayR = keys.map(k => rowsOf(k).filter(r => r[2] > 0 && r[1] > 0).map(r => r[1] / r[2] / usual).sort((a, b) => a - b))
    let out = `<rect x="${x0}" y="${base - sy(high)}" width="${HW - x0}" height="${sy(high) - sy(lo)}" fill="${INK}" fill-opacity=".06"/>` +
      [0, 1, 2, 3, 4].map(t => `<line x1="${x0}" x2="${HW}" y1="${base - sy(t)}" y2="${base - sy(t)}" stroke="${GRID}"/>${label(x0 - 4, base - sy(t) + 3, `${t}x`, 'end')}`).join('')
    let hv = ''
    dayR.forEach((r, i) => {
      if (!r.length) return
      const med = median(r), x = x0 + i * sx + gap / 2, over = med > high
      out += upBar(x, base - Math.max(1, sy(med)), bw, Math.max(1, sy(med)), over ? AMBER : HIST) +
        (med > cap4 ? label(x + bw / 2, top - 1, '▲', 'middle', AMBER_INK) : '')
    })
    out += `<line x1="${x0}" x2="${HW}" y1="${base - sy(1)}" y2="${base - sy(1)}" stroke="${INK}" stroke-opacity=".55" stroke-dasharray="3 2"/>`
    for (const [a, z] of trendSpans(keys.length)) {
      const cx = x0 + ((a + z + 1) / 2) * sx
      const r = dayR.slice(a, z + 1).flat().sort((p, q) => p - q)
      const lines = r.length
        ? [spanName(a, z), `Median session ${xTxt(median(r))} usual`, `${r.length} session${r.length === 1 ? '' : 's'} · ${r.filter(x => x > high).length} past usual range`, `Highest ${xTxt(r[r.length - 1]!)}`]
        : [spanName(a, z), 'No turns']
      hv += hover(hitRect(x0 + a * sx, top, (z - a + 1) * sx, base - top), a === z ? crossX(cx, top, base) : `<rect x="${x0 + a * sx}" y="${top}" width="${(z - a + 1) * sx}" height="${base - top}" fill="${INK}" fill-opacity=".07"/>`,
        tipBox(cx, top, H, lines))
    }
    out += label(x0 + 2, H - 2, shortDay(keys[0]!)) + label(HW, H - 2, 'Today', 'end') + hv
    const past = all.filter(s => s.u / s.n / usual > high).length
    perTurn = {
      svg: svgDoc(H, out), alt: `Work per turn per day against the usual; ${past} of ${all.length} sessions past the usual range`,
      right: `usual range ${xTxt(lo)} to ${xTxt(high)}`,
      legend: [{ name: 'Within usual range', col: HIST }, { name: 'Past usual range', col: AMBER }, { name: 'Usual', col: INK, glyph: '┄' }],
      note: `Each day's median session, against the median of ${all.length} sessions.  ▲ past 4x.`,
    }
    text.push({ label: 'Per turn', lead: `${past} of ${all.length}`, rest: ` sessions past the usual range, ${xTxt(lo)} to ${xTxt(high)}` })
  }

  // Main causes: the sessions past the usual range, by week (day at 7D)
  // and the first cause the band's rule names, with one suggestion for the
  // most common.
  let causes: Chart | null = null, ctxCost: Chart | null = null
  const costly: Costly[] = []
  if (usual > 0) {
    const ORDER = ['long', 'tools', 'recache', 'startup', 'subagents', 'thinking', 'other'] as const
    type C = typeof ORDER[number]
    const NAMES: Record<C, string> = { long: 'Long context', tools: 'Tool results', recache: 'Cache misses', startup: 'Start-up', subagents: 'Subagents', thinking: 'Thinking', other: 'No single cause' }
    const TIPS: Record<C, [string, string]> = {
      long: ['Hand off sooner, or run /compact.', 'Every turn re-reads the whole conversation, so each turn of a long session costs more than the last.'],
      tools: ['Read parts of large files, and narrow searches.', 'Tool output stays in the context and is re-read every turn.'],
      recache: ['Hand off or run /compact before a long break.', 'Once the cache expires, the next message pays for the whole conversation again, even one that asks for a handoff.'],
      startup: ['Turn off MCP servers this project doesn’t use.', 'Every session and every subagent sends them before any work.'],
      subagents: ['Save subagents for big searches.', 'Each one sends its own start-up.'],
      thinking: ['Lower the effort level for routine work.', 'Thinking is output, the most expensive kind of token.'],
      other: ['No single habit stands out.', 'Open a week’s sessions in the Sessions list below.'],
    }
    const sus = all.map(s => s.su).filter(x => x > 0), pks = all.map(s => s.pk).filter(x => x > 0), ths = all.map(s => s.th / s.n)
    const cols = range === 7 ? 7 : Math.ceil(range / 7)
    const colOf = (i: number) => (range === 7 ? i : cols - 1 - Math.floor((keys.length - 1 - i) / 7))
    const M = ORDER.map(() => Array<number>(cols).fill(0))
    let n = 0
    for (const s of all) {
      const per = s.u / s.n
      if (per / usual <= high) continue
      const first = causesOf({
        startup: s.su, usualStartup: sus.length >= WHY_MIN ? median(sus) : null, peak: s.pk, usualPeak: pks.length >= WHY_MIN ? median(pks) : null,
        trShare: s.tr, recaches: s.rc, subagents: s.subs, think: s.th / s.n, usualThink: median(ths), thinkShare: s.th / s.u,
      })[0]
      M[ORDER.indexOf((first ?? 'other') as C)]![colOf(s.first)]! += 1
      n++
    }
    if (n > 0) {
      const lx = 92, rowH = 19, cw = (HW - lx) / cols, H = ORDER.length * rowH + 16
      const max = Math.max(1, ...M.flat())
      // A count's colour by its cell's depth, per mode: white on the deeper
      // cells, ink on the paler.  Light's ramp is mid-tone, so white starts
      // sooner there (APCA: Lc 53 or more either side of the switch).
      const [inkD, inkL] = duoOf(INK)
      const numCol = (f: number) => pair(f > 0.5 ? '#ffffff' : inkD!, f > 0.25 ? '#ffffff' : inkL!)
      const colName = (j: number) => {
        if (range === 7) return longDay(keys[j]!)
        const z = keys.length - 1 - (cols - 1 - j) * 7, a = Math.max(0, z - 6)
        return spanName(a, z)
      }
      let out = '', hv = ''
      ORDER.forEach((c, r) => {
        const y = r * rowH
        out += `<text x="0" y="${y + 13}" fill="${INK}" font-size="11">${NAMES[c]}</text>`
        M[r]!.forEach((v, j) => {
          const x = lx + j * cw
          out += `<rect x="${x + 1}" y="${y + 1}" width="${cw - 2}" height="${rowH - 2}" rx="3" fill="${v ? TOOLRES : EMPTY}"${v ? ` fill-opacity="${(0.3 + (0.7 * v) / max).toFixed(2)}"` : ''}/>` +
            (v ? label(x + cw / 2, y + 13, String(v), 'middle', numCol(v / max)) : '')
          // a tooltip on filled cells only: an empty one has nothing to say,
          // and 91 of them at 90 days would double the chart's size
          if (v) hv += hover(hitRect(x, y, cw, rowH), `<rect x="${x + 1}" y="${y + 1}" width="${cw - 2}" height="${rowH - 2}" rx="3" fill="none" stroke="${INK}" stroke-width="1.5"/>`,
            tipBox(x + cw, y, H, [colName(j), `${NAMES[c]}: ${v} session${v === 1 ? '' : 's'}`]))
        })
      })
      for (let j = range === 7 ? 0 : cols % 4; j < cols; j += range === 7 ? 2 : 4) {
        const k = range === 7 ? keys[j]! : keys[Math.max(0, keys.length - 1 - (cols - 1 - j) * 7 - 6)]!
        out += label(lx + j * cw + cw / 2, ORDER.length * rowH + 12, shortDay(k), 'middle')
      }
      out += hv
      const tot = M.map(r => r.reduce((a, b) => a + b, 0))
      const top = ORDER[tot.indexOf(Math.max(...tot))]!
      causes = {
        svg: svgDoc(H, out), alt: `Sessions past the usual range by ${range === 7 ? 'day' : 'week'} and cause; ${n} sessions, most often ${NAMES[top].toLowerCase()}`,
        right: `${n} session${n === 1 ? '' : 's'} · most often ${NAMES[top].toLowerCase()}`,
        note: `Sessions past the usual range, by ${range === 7 ? 'day' : 'week'} and cause.`,
        tip: TIPS[top],
      }
      text.push({ label: 'Main causes', lead: '', rest: ORDER.map((c, i) => (tot[i] ? `${NAMES[c]} ${tot[i]}` : '')).filter(Boolean).join(' · ') },
        { label: 'Suggestion', lead: TIPS[top][0], rest: '' })
    }
    let hv_ = ''
    // Context and cost (0.10.0): every session of the range, by its largest
    // context and its work per turn against usual, with three numbers on
    // top: how many passed 2x the usual context (the Per turn row's "long
    // context" line), their share of the work, and how often they ran past
    // the usual range against shorter ones.  Dots carry no tooltip each (500
    // of them would pass one chart's size limit); hover is by context band.
    const uPeak = pks.length >= WHY_MIN ? median(pks) : 0
    if (uPeak > 0 && all.length >= WHY_MIN) {
      const thr = 2 * uPeak, totU = all.reduce((a, s) => a + s.u, 0)
      const isLong = (s: Ses) => s.pk >= thr, past = (s: Ses) => s.u / s.n / usual > high
      const longS = all.filter(isLong), shortS = all.filter(s => !isLong(s))
      const pct = (a: number, b: number) => `${b > 0 ? Math.round((a / b) * 100) : 0}%`
      const stats: [[string, string], [string, string], [string, string]] = [
        [pct(longS.length, all.length), `of sessions passed ${fmt(thr)} context`],
        [pct(longS.reduce((a, s) => a + s.u, 0), totU), 'of the work was in them'],
        [`${pct(longS.filter(past).length, longS.length)} vs ${pct(shortS.filter(past).length, shortS.length)}`, 'past usual per turn, long vs shorter'],
      ]
      const TH = 40, top = TH + 8, H = TH + 8 + 150, base = H - 16, lx = 34
      const tw = (HW - 16) / 3
      let out = stats.map(([big, small], i) =>
        `<rect x="${i * (tw + 8)}" y="0" width="${tw}" height="${TH}" rx="6" fill="${INK}" fill-opacity=".05"/>` +
        `<text x="${i * (tw + 8) + 10}" y="18" font-size="15" font-weight="600" fill="${INK}">${esc(big)}</text>` + label(i * (tw + 8) + 10, 32, small)).join('')
      // x: largest context, from 0; y: times usual per turn on a doubling scale
      const xTop0 = Math.max(...all.map(s => s.pk)) * 1.04
      const x10 = 10 ** Math.floor(Math.log10(Math.max(1, xTop0)))
      const xMax = ([1, 1.2, 1.5, 2, 3, 4, 5, 6, 8, 10].find(m => m * x10 >= xTop0) ?? 10) * x10
      const X = (v: number) => lx + (Math.min(v, xMax) / xMax) * (HW - lx)
      const L2 = (v: number) => Math.log2(Math.max(0.125, Math.min(32, v)))
      const Y = (v: number) => base - ((L2(v) + 3) / 8) * (base - top)
      out += `<rect x="${lx}" y="${Y(high)}" width="${HW - lx}" height="${Y(lo) - Y(high)}" fill="${INK}" fill-opacity=".06"/>`
      for (const t of [0.125, 0.25, 0.5, 1, 2, 4, 8, 16, 32]) out += `<line x1="${lx}" x2="${HW}" y1="${Y(t)}" y2="${Y(t)}" stroke="${GRID}"/>` + label(lx - 4, Y(t) + 3, `${t}x`, 'end')
      out += `<line x1="${lx}" x2="${HW}" y1="${Y(1)}" y2="${Y(1)}" stroke="${INK}" stroke-opacity=".55" stroke-dasharray="3 2"/>`
      for (let t = 0; t <= xMax; t += xMax / 4) out += label(X(t), H - 2, fmt(t), t === 0 ? 'start' : t >= xMax ? 'end' : 'middle')
      out += `<line x1="${X(thr)}" x2="${X(thr)}" y1="${top}" y2="${base}" stroke="${INK}" stroke-opacity=".5" stroke-dasharray="2 2"/>` +
        label(X(thr) + 4, top + 9, `2× usual context, ${fmt(thr)}`, 'start', INK)
      // the dots, in two groups (within, past) so each circle is short
      const dot = (s: Ses) => `<circle cx="${X(s.pk)}" cy="${Y(s.u / s.n / usual)}" r="3"/>`
      out += `<g fill="${HIST}" stroke="${CARD}" stroke-width="1">${all.filter(s => !past(s)).map(dot).join('')}</g>` +
        `<g fill="${AMBER}" stroke="${CARD}" stroke-width="1">${all.filter(past).map(dot).join('')}</g>`
      const over = all.filter(s => s.u / s.n / usual > 32)
      if (over.length) out += label(HW, top + 9, `▲ ${over.length} past 32x`, 'end', AMBER_INK)
      // hover: eight context bands
      const NB = 8
      for (let b = 0; b < NB; b++) {
        const a0 = (b / NB) * xMax, a1 = ((b + 1) / NB) * xMax
        const inB = all.filter(s => s.pk >= a0 && (s.pk < a1 || (b === NB - 1 && s.pk <= a1)))
        const lines = [`${fmt(a0)} to ${fmt(a1)} context`, inB.length
          ? `${inB.length} session${inB.length === 1 ? '' : 's'} · ${inB.filter(past).length} past usual range` : 'No sessions']
        if (inB.length) lines.push(`${pct(inB.reduce((a, s) => a + s.u, 0), totU)} of the work`)
        hv_ += hover(hitRect(X(a0), top, X(a1) - X(a0), base - top), `<rect x="${X(a0)}" y="${top}" width="${X(a1) - X(a0)}" height="${base - top}" fill="${INK}" fill-opacity=".07"/>`,
          tipBox(X(a0) + (X(a1) - X(a0)) / 2, top, H, lines))
      }
      ctxCost = {
        svg: svgDoc(H, out + hv_), alt: `${all.length} sessions by largest context and work per turn; ${stats[0][0]} passed ${fmt(thr)} context and did ${stats[1][0]} of the work`,
        right: `${all.length} sessions`,
        legend: [{ name: 'Past usual range', col: AMBER }, { name: 'Within', col: HIST }],
        note: `Each dot is a session: its largest context, and its work per turn against usual.`,
      }
      text.push({ label: 'Context and cost', lead: stats[0][0], rest: ` of sessions passed ${fmt(thr)} context, ${stats[1][0]} of the work` })
    }

    // Costliest sessions (0.10.0): the eight with the most work in the range,
    // their share of it, and the Per turn row's main cause when past the
    // usual range.
    const totW = worked.reduce((a, s) => a + s.u, 0)
    for (const s of [...worked].sort((a, b) => b.u - a.u).slice(0, 8)) {
      if (s.n <= 0) {
        costly.push({ sid: s.id, day: keys[s.first]!, turns: 0, peak: s.pk, x: null, cause: '', share: totW > 0 ? s.u / totW : 0 })
        continue
      }
      const x = s.u / s.n / usual
      const first = x > high ? causesOf({
        startup: s.su, usualStartup: sus.length >= WHY_MIN ? median(sus) : null, peak: s.pk, usualPeak: pks.length >= WHY_MIN ? median(pks) : null,
        trShare: s.tr, recaches: s.rc, subagents: s.subs, think: s.th / s.n, usualThink: median(ths), thinkShare: s.th / s.u,
      })[0] ?? 'other' : null
      costly.push({ sid: s.id, day: keys[s.first]!, turns: s.n, peak: s.pk, x, cause: first ? NAMES[first as C] : '', share: totW > 0 ? s.u / totW : 0 })
    }
  } else {
    // No usual yet (under 5 sessions with a turn in the range): the biggest
    // sessions are still listed, without a per turn or a cause.  A week of a
    // few huge sessions is exactly when this table is wanted.
    const totW = worked.reduce((a, s) => a + s.u, 0)
    for (const s of [...worked].sort((a, b) => b.u - a.u).slice(0, 8)) {
      costly.push({ sid: s.id, day: keys[s.first]!, turns: s.n, peak: s.pk, x: null, cause: '', share: totW > 0 ? s.u / totW : 0 })
    }
  }

  // API-key mode: the meter's charts (pace, windows, limit by time) don't apply.
  if (money) pace = pace7 = windows = byTime = null
  const dayWork: Record<string, number> = {}
  for (const k of keys) dayWork[k] = dayTotal(D[k])
  const weights: Record<string, number> = {}
  for (const m of [...MODEL_ORDER, ...Object.keys(MMw)]) weights[m] = wOf(m)
  return { ok: Object.keys(D).length > 0, full: !!hist?.full, unit, tiles, daily, pace, pace7, windows, byTime, projects, hours, reread, startup, suTrend, perTurn, causes, suParts, ctxCost, costly, text,
    per7, weights, dayWork, projOrder, alias }
}

// --- Costliest sessions, as bars (0.11.2) ---
// One bar per row of the Costliest sessions table, as long as the session's
// share of the range's work, cut into what that work went on:
//   start-up, conversation, tool results: what its own replies were sent
//   writing, thinking: what they wrote
//   subagents: all the work its subagents did
// The first three draw in two shades: the light one was re-read from the
// cache, the solid one was sent new (SESS_COLS and REREAD_OP in look.ts).
// The rows, their order and the bar lengths are the table's own, from
// history.json.  What a session's work went on is read from its transcripts
// (scan.py --sessions "parts"), which the pane asks for when the Cost view
// opens; the two meet on the first 8 characters of the session id.  Parts
// give proportions only: the two count the same replies, but not always the
// same days, so their totals can differ.
// A session draws as an outline, with no parts, while that read is on its
// way, when its transcripts are gone, or when two sessions of the range
// start with the same 8 characters (the row could be either).
// sess: the sessions read for this range (null: not read yet).
// name: a project folder as shown (Project 1, 2... under Hide Names).
export type BarSess = Pick<Sess, 'rows' | 'parts' | 'loading' | 'error'> | null
// History keeps the first 8 characters of a session's id; the sessions read
// for the range have all of it.  fullIds: each short id's full ids there.
// fullId: the one session a short id means, null when none was read or two
// share the 8 characters (the row could be either).
export const fullIds = (rows: Sess['rows'] | undefined) => {
  const m = new Map<string, Set<string>>()
  for (const r of rows ?? []) m.set(r[0].slice(0, 8), (m.get(r[0].slice(0, 8)) ?? new Set<string>()).add(r[0]))
  return m
}
export const fullId = (ids: Map<string, Set<string>>, short: string) => {
  const s = ids.get(short)
  return s?.size === 1 ? [...s][0]! : null
}
export const costlyBars = (costly: Costly[], sess: BarSess, name: (project: string) => string, range: HistRange, width = 424): Chart | null => {
  if (!costly.length) return null
  HW = Math.max(300, Math.min(1100, Math.floor(width))) - 16 // as historyView sets it
  // Each 8-character id's full ids in the range (fullIds), and each
  // session's project (from its earliest day's row).
  const full = fullIds(sess?.rows), projOf = new Map<string, [string, string]>()
  for (const r of sess?.rows ?? []) {
    const had = projOf.get(r[0])
    if (!had || r[1] < had[0]) projOf.set(r[0], [r[1], r[2]])
  }
  const pc = sharePct
  const rowH = 22, barH = 14, lx = 126, valW = 40
  const H = Math.max(costly.length * rowH, 76) // room for the tallest tooltip (six lines)
  const barW = HW - lx - valW
  const top = Math.max(...costly.map(c => c.share))
  // Why a row has no parts, for its tooltip and (whyNote) the note under
  // the chart.  Not read is its own case: the pane can come up on this view
  // with no read under way, and then it offers a Read Sessions button.
  const why = sess?.error ? sess.error : !sess ? 'Sessions not read' : sess.loading ? 'Reading sessions…' : 'No logs left'
  const whyNote = why === 'No logs left' ? 'no logs left.' : why === 'Sessions not read' ? 'sessions not read.' : why
  // One piece of a bar: square, or with the bar's rounded data end.
  const seg = (x: number, y: number, w: number, col: string, end: boolean, op = 1) =>
    (end ? rightBar(x, y, w, barH, col) : `<rect x="${x}" y="${y}" width="${w}" height="${barH}" fill="${col}"/>`).replace('/>', op < 1 ? ` fill-opacity="${op}"/>` : '/>')
  let out = '', hv = '', bare = 0
  const alts: string[] = []
  costly.forEach((c, i) => {
    const y = i * rowH + 4
    const ids = full.get(c.sid)
    const sid = fullId(full, c.sid)
    const p = sid ? sess?.parts?.[sid] : undefined
    const sh = partShares(p)
    const proj = sid ? name(projOf.get(sid)![1]) : ''
    const w = Math.max(2, top > 0 ? (c.share / top) * barW : 0)
    const nm = proj.length > 13 ? proj.slice(0, 12) + '…' : proj
    out += `<text x="0" y="${y + 11}" fill="${DIM}" font-size="11">${esc(shortDay(c.day))}</text>` +
      (nm ? `<text x="42" y="${y + 11}" fill="${INK}" font-size="11">${esc(nm)}</text>` : '') +
      `<text x="${HW}" y="${y + 11}" text-anchor="end" fill="${DIM}" font-size="11">${pc(c.share)}</text>`
    const head = [proj || 'Session', `${longDay(c.day)} · ${pc(c.share)} of work`]
    const lit = (x0: number, x1: number) => `<rect x="${x0}" y="${y - 3}" width="${x1 - x0}" height="${rowH - 2}" rx="4" fill="${INK}" fill-opacity=".07"/>`
    if (!p || !sh) {
      // No parts: the bar's length alone, as an outline.
      bare++
      const r = Math.min(4, w)
      out += `<path d="M${lx},${y} H${lx + w - r} Q${lx + w},${y} ${lx + w},${y + r} V${y + barH - r} Q${lx + w},${y + barH} ${lx + w - r},${y + barH} H${lx} Z" fill="${INK}" fill-opacity=".05" stroke="${DIM}" stroke-opacity=".7"/>`
      hv += hover(hitRect(-4, y - 3, HW + 4, rowH), lit(-4, HW), tipBox(lx + 20, y + rowH - 2, H, [...head, ids && ids.size > 1 ? 'Two sessions share this id' : why]))
      alts.push(`${shortDay(c.day)} ${pc(c.share)}`)
      return
    }
    const part = (two: [number, number]) => (two[0] + two[1] > 0 ? two[0] / (two[0] + two[1]) : 0)
    // name, colour, share of the session, and for the three sent parts how
    // much of the part was re-read (null: not a sent part).
    const secs = ([
      ['Start-up', SESS_COLS.startup, sh.startup, part(p.su)], ['Conversation', SESS_COLS.conversation, sh.conversation, part(p.cv)],
      ['Tool results', SESS_COLS.tools, sh.tools, part(p.tr)], ['Writing', SESS_COLS.writing, sh.writing, null],
      ['Thinking', SESS_COLS.thinking, sh.thinking, null], ['Subagents', SESS_COLS.subagents, sh.subagents, null],
    ] as [string, string, number, number | null][]).filter(e => e[2] > 0)
    // A 1 px gap between parts, where the bar is long enough to spare it.
    const gap = secs.length > 1 && w >= secs.length * 3 ? 1 : 0
    const room = w - gap * (secs.length - 1)
    let x = lx
    secs.forEach(([nameOf, col, f, rr], j) => {
      const sw = room * f, last = j === secs.length - 1
      // The faded shade first, then the solid one.  A part with any new work
      // keeps at least a 1.5 px solid sliver, so its own colour is on show.
      let nw = rr === null ? sw : sw * (1 - rr)
      if (rr !== null && rr < 1) nw = Math.max(nw, Math.min(sw, 1.5))
      const lw = sw - nw
      if (lw > 0) out += seg(x, y, lw, col, last && nw <= 0, REREAD_OP)
      if (nw > 0) out += seg(x + lw, y, nw, col, last)
      const lines: TipLine[] = [{ s: nameOf, key: { col } }, `${pc(f)} of session · ${pc(f * c.share)} of work`]
      if (rr !== null) lines.push({ s: `Re-reading ${pc(f * rr)}`, key: { col, op: REREAD_OP } }, { s: `New work ${pc(f * (1 - rr))}`, key: { col } })
      if (nameOf === 'Start-up' && sh.mcp !== null && sh.skills !== null && sh.claudeMd !== null) {
        lines.push(`MCP servers ${pc(sh.mcp)} · Skills ${pc(sh.skills)}`, `CLAUDE.md ${pc(sh.claudeMd)} · Built in ${pc(Math.max(0, sh.startup - sh.mcp - sh.skills - sh.claudeMd))}`)
      }
      hv += hover(hitRect(x, y - 3, sw, rowH), `<rect x="${x - 0.5}" y="${y - 1.5}" width="${sw + 1}" height="${barH + 3}" rx="2" class="o"/>`, tipBox(x + sw / 2, y + rowH - 2, H, lines))
      x += sw + gap
    })
    // The row's own words: the whole project name, and the day.
    hv += hover(hitRect(-4, y - 3, lx + 2, rowH), lit(-4, lx - 2), tipBox(lx - 6, y + rowH - 2, H, head))
    const big = [...secs].sort((a, b) => b[2] - a[2]).slice(0, 2).map(e => `${e[0].toLowerCase()} ${pc(e[2])}`)
    alts.push(`${shortDay(c.day)}${proj ? ` ${proj}` : ''} ${pc(c.share)} (${big.join(', ')})`)
  })
  return {
    svg: svgDoc(H, out + hv), alt: `Costliest sessions by what their work went on: ${alts.join('; ')}`,
    right: `share of work, ${range} days`,
    legend: [
      { name: 'Start-up', col: SESS_COLS.startup, glyph: '◧' }, { name: 'Conversation', col: SESS_COLS.conversation, glyph: '◧' },
      { name: 'Tool results', col: SESS_COLS.tools, glyph: '◧' }, { name: 'Writing', col: SESS_COLS.writing },
      { name: 'Thinking', col: SESS_COLS.thinking }, { name: 'Subagents', col: SESS_COLS.subagents },
    ],
    note: `Faded: re-reading.  Solid: new work.${bare ? `  Outline: ${whyNote}` : ''}`,
  }
}
