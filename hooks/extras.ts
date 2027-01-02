// Limit resets and credits: the free extras claude.ai lists in Settings >
// Usage (Full and Fable resets, Claude Duet credit, API credits), with their
// expiry dates.  Pure: no `$`.
//
// The plugin API reports none of this (only the 5H and 7D meters), and Mana
// Pool makes no network calls, so the user types them in with
// /manapool resets and /manapool credits.  What Mana Pool CAN see is a reset
// being used: the meter drops with the same resetsAt (scan.py marks that
// reading "rs").  Then the matching reset is counted down here.

import type { Extra, Extras, ResetUse, Sample, Win } from '../types'
import { CMD, dur, pctTxt } from './numbers.js'
import type { Pill } from './numbers.js'

export const NO_EXTRAS: Extras = { list: [] }
const DAY = 86400e3
// Reminders go out this long before something expires (once each, across sessions).
export const REMIND_MS = [3 * DAY, DAY]
// The band shows the Resets row when a banked reset expires within this long.
const SOON_MS = 7 * DAY
// An entry stays listed this long after it expired, then is dropped.
const KEEP_EXPIRED_MS = DAY
const MAX_ITEMS = 40  // a runaway list can't fill the store
const TYPES = ['full', 'fable'] as const
const typeName = (t: string) => (t === 'fable' ? 'Fable' : 'Full')

// The saved value comes back from the store: check every field before use.
// A credit needs a real amount (as `credits add` takes it: 0 or more), or a
// damaged entry would read as $0.00 instead of being dropped.
const okCredit = (e: Extra) =>
  typeof e.amount === 'number' && Number.isFinite(e.amount) && e.amount >= 0
  && (e.name == null || typeof e.name === 'string')
  && (e.every == null || e.every === 'week' || e.every === 'month')
const okReset = (e: Extra) => (e.type === 'full' || e.type === 'fable') && typeof e.count === 'number' && e.count > 0
export const loadExtras = (raw: unknown): Extras => {
  const r = raw as Partial<Extras> | null | undefined
  if (!r || !Array.isArray(r.list)) return { list: [] }
  const list = r.list.filter((e): e is Extra => !!e && typeof e === 'object'
    && typeof e.id === 'number' && Number.isFinite(e.expires)
    && (e.kind === 'credit' ? okCredit(e) : e.kind === 'reset' && okReset(e)))
  const u = r.used
  const t = u?.took
  const took = t && typeof t.id === 'number' && (t.type === 'full' || t.type === 'fable') && Number.isFinite(t.expires) ? t : undefined
  const used = u && typeof u.at === 'number' && (u.type === 'full' || u.type === 'fable') && typeof u.kind === 'string'
    && Number.isFinite(u.from) && Number.isFinite(u.to) ? { ...u, took } : undefined
  return { list: list.slice(0, MAX_ITEMS), used }
}

// Drop what expired over a day ago.
export const pruneExtras = (x: Extras, now: number): Extras => ({ ...x, list: x.list.filter(e => e.expires > now - KEEP_EXPIRED_MS) })

// "Thu, 5:00 PM" this week; "Dec 15, 5:00 PM" this year; "Mar 9, 2027, 2:59 AM" after.
export const when = (ms: number, now: number, zone = false) => {
  const d = new Date(ms), n = new Date(now)
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(zone ? { timeZoneName: 'short' } : {}) })
  if (ms > now && ms - now < 6 * DAY) return `${d.toLocaleDateString('en-US', { weekday: 'short' })}, ${time}`
  const date = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== n.getFullYear() ? { year: 'numeric' } : {}) })
  return `${date}, ${time}`
}

const nextId = (x: Extras) => x.list.reduce((m, e) => Math.max(m, e.id), 0) + 1
const live = (e: Extra, now: number) => e.expires > now
const resets = (x: Extras) => x.list.filter(e => e.kind === 'reset').sort((a, b) => a.expires - b.expires)
const credits = (x: Extras) => x.list.filter(e => e.kind === 'credit').sort((a, b) => a.expires - b.expires)

// A date and an optional time from typed words: 2026-12-10, 17:00 or 5pm or
// 5:00 pm.  Local time.  A date alone means the end of that day.  null when
// there is no date or it isn't a real one.
const DATE_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/
const TIME_RE = /^(\d{1,2})(?::(\d{2}))?(am|pm)?$/
export const parseWhen = (words: string[]): { ms: number; used: Set<number> } | null => {
  const used = new Set<number>()
  let y = 0, mo = 0, dd = 0, h = 23, mi = 59
  words.forEach((w, i) => {
    const m = DATE_RE.exec(w)
    if (m && !y) { y = +m[1]!; mo = +m[2]!; dd = +m[3]!; used.add(i) }
  })
  if (!y) return null
  words.forEach((w, i) => {
    if (used.has(i)) return
    // "5" alone is a count, not a time: a time has a colon or am/pm
    const lw = (w + (/^(am|pm)$/i.test(words[i + 1] ?? '') ? words[i + 1] : '')).toLowerCase()
    const t = TIME_RE.exec(lw)
    if (!t || (!t[2] && !t[3])) return
    let hh = +t[1]!
    if (t[3] === 'pm' && hh < 12) hh += 12
    if (t[3] === 'am' && hh === 12) hh = 0
    if (hh > 23 || +(t[2] ?? 0) > 59) return
    h = hh; mi = +(t[2] ?? 0); used.add(i)
    if (lw !== w.toLowerCase()) used.add(i + 1)
  })
  const ms = new Date(y, mo - 1, dd, h, mi).getTime()
  const back = new Date(ms)
  if (back.getFullYear() !== y || back.getMonth() !== mo - 1 || back.getDate() !== dd) return null
  return { ms, used }
}

// --- /manapool resets ---------------------------------------------------------
const resetLine = (e: Extra, now: number) =>
  `${e.count} ${typeName(e.type!)} · ${e.expires <= now ? 'expired' : 'expires'} ${when(e.expires, now, true)}`

export const resetsText = (x: Extras, now: number) => {
  const R = resets(x)
  return [
    'Limit resets',
    ...(R.length ? R.map((e, i) => `${i + 1}. ${resetLine(e, now)}`) : ['None.  Settings → Usage on claude.ai lists yours.']),
    '',
    `Add: /${CMD} resets add full 2026-12-10 5:00pm 2`,
    `Used one: /${CMD} resets used full`,
    `Remove: /${CMD} resets remove 1`,
  ].join('\n')
}

// Returns the reply and, when something changed, the new list to save.
export const resetsCommand = (args: string, x: Extras, now: number): { text: string; next?: Extras } => {
  const w = args.trim().split(/\s+/).filter(Boolean)
  const verb = (w[0] ?? '').toLowerCase()
  if (!verb) return { text: resetsText(x, now) }
  if (verb === 'add') {
    const rest = w.slice(1)
    const type = rest.map(s => s.toLowerCase()).find(s => (TYPES as readonly string[]).includes(s)) as Extra['type']
    const at = parseWhen(rest)
    if (!type || !at) return { text: `Type and date needed, e.g. /${CMD} resets add full 2026-12-10 5:00pm\nTypes: full, fable.` }
    const n = rest.map((s, i) => (at.used.has(i) ? NaN : Number(s.replace(/^x/i, '')))).find(v => Number.isInteger(v) && v > 0) ?? 1
    if (n > 20) return { text: 'At most 20 at a time.' }
    if (x.list.length >= MAX_ITEMS) return { text: 'List full.  Remove some first.' }
    const e: Extra = { id: nextId(x), kind: 'reset', type, count: n, expires: at.ms }
    const next = { ...x, list: [...x.list, e] }
    return { text: `Added: ${resetLine(e, now)}.\nReminders 3 days and 1 day before.`, next }
  }
  if (verb === 'used') {
    const type = (w[1] ?? '').toLowerCase()
    if (type && !(TYPES as readonly string[]).includes(type)) return { text: 'Types: full, fable.' }
    const next = useOne(x, now, (type || undefined) as ResetUse['type'] | undefined)
    if (!next) return { text: 'No reset of that type is listed.' }
    return { text: `Counted.  ${leftText(next, now)}`, next }
  }
  if (verb === 'remove' || verb === 'rm') {
    const i = Number(w[1]) - 1, R = resets(x)
    const e = R[i]
    if (!e) return { text: `No reset ${w[1] ?? ''} in the list.\n\n${resetsText(x, now)}` }
    return { text: `Removed: ${resetLine(e, now)}.`, next: { ...x, list: x.list.filter(o => o.id !== e.id) } }
  }
  return { text: resetsText(x, now) }
}

// Counts one reset of `type` down: the one that expires first, as claude.ai's
// own button does.  No type: the first of any type.  One that had expired by
// `now` (the moment of use) can't have been the one used, so it is taken only
// when nothing else is listed (a use is seen a little after it happens).
// `took` is the one counted down (undefined: none listed).
const takeOne = (x: Extras, now: number, type?: ResetUse['type']): { next: Extras; took: ResetUse['took'] } => {
  const R = resets(x).filter(o => !type || o.type === type)
  const e = R.find(o => live(o, now)) ?? R[0]
  if (!e) return { next: x, took: undefined }
  const list = x.list.map(o => (o.id === e.id ? { ...o, count: (o.count ?? 1) - 1 } : o)).filter(o => o.kind !== 'reset' || (o.count ?? 0) > 0)
  return { next: { ...x, list }, took: { id: e.id, type: e.type!, expires: e.expires } }
}
export const useOne = (x: Extras, now: number, type?: ResetUse['type']): Extras | null => {
  const r = takeOne(x, now, type)
  return r.took ? r.next : null
}

// Puts a counted-down reset back (its line returns if it had reached 0).
const giveBack = (x: Extras, t: NonNullable<ResetUse['took']>): Extras => {
  const e = x.list.find(o => o.id === t.id && o.kind === 'reset' && o.expires === t.expires)
  if (e) return { ...x, list: x.list.map(o => (o === e ? { ...o, count: (o.count ?? 0) + 1 } : o)) }
  const id = x.list.some(o => o.id === t.id) ? nextId(x) : t.id
  return { ...x, list: [...x.list, { id, kind: 'reset', type: t.type, count: 1, expires: t.expires }] }
}

// A use seen on the meter, counted against the list.  The same use can be
// seen twice: 5H and 7D marked in different scans.  A second mark within 15
// minutes of the first is that same use, never a second reset: a 7D mark
// re-types it (Full or Fable), giving back the wrong one counted down; a
// 5H-only mark after a 7D one changes nothing (7D tells the type apart).
// told: whether the user should hear about it.
const SAME_USE_S = 900
// Whether a use seen on the meter is still to be counted.  One no newer than
// the last counted is not: when a 5H window ends, its reset mark goes with it
// and the older 7D mark of the same use is the newest left.
export const isNewUse = (x: Extras, use: ResetUse) => !x.used || use.at > x.used.at
export const applyUse = (x: Extras, use: ResetUse): { next: Extras; told: boolean } => {
  if (!isNewUse(x, use)) return { next: x, told: false }
  const prev = x.used, now = use.at * 1000
  if (prev && use.at - prev.at <= SAME_USE_S) {
    const keep = use.kind === 'five_hour' && prev.kind === 'seven_day'
    if (keep || prev.type === use.type) return { next: { ...x, used: { ...(keep ? prev : use), at: use.at, took: prev.took } }, told: false }
    const r = takeOne(prev.took ? giveBack(x, prev.took) : x, now, use.type)
    return { next: { ...r.next, used: { ...use, took: r.took } }, told: true }
  }
  const r = takeOne(x, now, use.type)
  return { next: { ...r.next, used: { ...use, took: r.took } }, told: true }
}

const leftText = (x: Extras, now: number) => {
  const R = resets(x).filter(e => live(e, now))
  if (!R.length) return 'No resets left.'
  return R.map(e => `${e.count} ${typeName(e.type!)} left (${when(e.expires, now)})`).join(', ') + '.'
}

// --- /manapool credits --------------------------------------------------------
const money = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`
const creditLine = (e: Extra, now: number) =>
  `${e.name || 'Credit'}, ${money(e.amount ?? 0)}${e.every ? ` a ${e.every}` : ''} · ${e.every ? 'ends' : 'expires'} ${when(e.expires, now, true)}`

export const creditsText = (x: Extras, now: number) => {
  const C = credits(x)
  return [
    'Credits',
    ...(C.length ? C.map((e, i) => `${i + 1}. ${creditLine(e, now)}`) : ['None.']),
    '',
    `Add: /${CMD} credits add 500 weekly 2027-01-08 11:59pm Claude Duet`,
    `Remove: /${CMD} credits remove 1`,
    "Credits don't change the bars.",
  ].join('\n')
}

export const creditsCommand = (args: string, x: Extras, now: number): { text: string; next?: Extras } => {
  const w = args.trim().split(/\s+/).filter(Boolean)
  const verb = (w[0] ?? '').toLowerCase()
  if (!verb) return { text: creditsText(x, now) }
  if (verb === 'add') {
    const rest = w.slice(1)
    const at = parseWhen(rest)
    const ai = rest.findIndex((s, i) => !at?.used.has(i) && /^\$?\d+(\.\d{1,2})?$/.test(s))
    if (!at || ai < 0) return { text: `Amount and date needed, e.g. /${CMD} credits add 100 monthly 2027-01-05 API credits` }
    const amount = Number(rest[ai]!.replace('$', ''))
    const ei = rest.findIndex(s => /^(weekly|monthly)$/i.test(s))
    const every = ei < 0 ? undefined : (rest[ei]!.toLowerCase() === 'weekly' ? 'week' : 'month') as Extra['every']
    // The name is whatever words are left, kept short and plain.
    const name = rest.filter((_, i) => i !== ai && i !== ei && !at.used.has(i)).join(' ').replace(/[^\p{L}\p{N} .'-]/gu, '').slice(0, 40).trim()
    if (x.list.length >= MAX_ITEMS) return { text: 'List full.  Remove some first.' }
    const e: Extra = { id: nextId(x), kind: 'credit', amount, every, name: name || undefined, expires: at.ms }
    return { text: `Added: ${creditLine(e, now)}.\nReminders 3 days and 1 day before it ${every ? 'ends' : 'expires'}.`, next: { ...x, list: [...x.list, e] } }
  }
  if (verb === 'remove' || verb === 'rm') {
    const i = Number(w[1]) - 1, C = credits(x)
    const e = C[i]
    if (!e) return { text: `No credit ${w[1] ?? ''} in the list.\n\n${creditsText(x, now)}` }
    return { text: `Removed: ${creditLine(e, now)}.`, next: { ...x, list: x.list.filter(o => o.id !== e.id) } }
  }
  return { text: creditsText(x, now) }
}

// The lines /manapool resets|credits lists, in the same order, so `remove N`
// in the typeahead names the same line (typeahead.ts).
export const listLines = (x: Extras, kind: 'reset' | 'credit', now: number): string[] =>
  kind === 'reset' ? resets(x).map(e => resetLine(e, now)) : credits(x).map(e => creditLine(e, now))

// --- What a reset would give back now ---------------------------------------
// The Fable share of this 7D window's work here.  An estimate: use elsewhere
// (claude.ai, the phone) isn't split by model, so it is left out.
export const fableShare = (w7: Win | undefined) => {
  const ms = w7?.tokens.models ?? {}
  let fab = 0, all = 0
  for (const [m, t] of Object.entries(ms)) {
    all += t.units
    if (/fable|mythos/i.test(m)) fab += t.units
  }
  return all > 0 ? fab / all : 0
}

// "82% of 7D" for a Full reset, "~31% of 7D" for a Fable one (its 5H refill
// is the same for both and shown apart where there's room).
export const restoresTxt = (type: 'full' | 'fable', p7: number | undefined, w7: Win | undefined) => {
  if (p7 === undefined) return ''
  if (type === 'full') return `${pctTxt(p7)} of 7D`
  return `~${pctTxt(p7 * fableShare(w7))} of 7D`
}

// --- The band's Resets row ----------------------------------------------------
// Shown only when it matters: a banked reset expires within 7 days, or a bar
// says it runs out while one is banked.  Blue "Reset available" for the
// second; amber "Expires in N" for the first.  Null: no row.
export const bandRow = (x: Extras | undefined, now: number, p7: number | undefined, w7: Win | undefined, runsOut: boolean):
  { lead: string; rest: string; pill: Pill | null } | null => {
  const R = resets(x ?? NO_EXTRAS).filter(e => live(e, now))
  if (!R.length) return null
  const first = R[0]!
  const soon = first.expires - now <= SOON_MS
  if (!soon && !runsOut) return null
  const by = TYPES.map(t => ({ t, n: R.filter(e => e.type === t).reduce((a, e) => a + (e.count ?? 0), 0) })).filter(o => o.n > 0)
  const lead = by.map(o => `${o.n} ${typeName(o.t)}`).join(', ')
  const best = by.find(o => o.t === 'full') ?? by[0]!
  const gives = restoresTxt(best.t, p7, w7)
  const total = R.reduce((a, e) => a + (e.count ?? 0), 0)
  const rest = [gives ? `restores ${gives}` : '', `${total > 1 ? 'first ' : ''}expires ${when(first.expires, now)}`].filter(Boolean).join(' · ')
  const pill: Pill | null = runsOut
    ? { lvl: 1, label: 'Reset available', why: 'a reset would cover the gap' }
    : { lvl: 2, label: `Expires in ${dur(first.expires - now)}`, why: 'a banked reset expires soon' }
  return { lead, rest: ` · ${rest}`, pill }
}

// --- Reminders ---------------------------------------------------------------
// Each one is claimed across sessions (scan.py --claim) under `name`, so it
// goes out once.  One name per entry (claims.json keeps one value per name):
// the value moves from the 3-day step to the 1-day step, and changes if the
// expiry is edited, re-arming it.
// shortcut: claims.json keeps a line per entry ever added (a few bytes
// each); prune it if lists ever grow to hundreds.
export const dueReminders = (x: Extras, now: number, p7?: number): { name: string; value: string; text: string }[] => {
  const out: { name: string; value: string; text: string }[] = []
  for (const e of x.list) {
    const left = e.expires - now
    if (left <= 0) continue
    // the nearest threshold already passed: one reminder per step, not both at once
    const th = REMIND_MS.filter(t => left <= t).sort((a, b) => a - b)[0]
    if (th === undefined) continue
    const what = e.kind === 'reset'
      ? `${typeName(e.type!)} reset${(e.count ?? 1) > 1 ? `s (${e.count})` : ''} expire${(e.count ?? 1) > 1 ? '' : 's'} ${when(e.expires, now)}.${p7 !== undefined ? `  7D at ${Math.round(p7)}%.` : ''}`
      : `${e.name || 'Credit'} ${e.every ? 'ends' : 'expires'} ${when(e.expires, now)}.`
    out.push({ name: `extra-${e.id}`, value: `${e.expires}@${th / DAY}d`, text: what })
  }
  return out
}

// --- A used reset, seen on the meter -----------------------------------------
// The newest reset marks (rs) in the current windows, read as one use when 5H
// and 7D dropped together (within 2 minutes).  7D down to about 0: Full.  7D
// down only part way: Fable (it gives back only Fable's share).  Only 5H
// dropped: Fable if one is banked (a week with little Fable use), else Full.
export const seenUse = (samples: Sample[], wins: Win[], x: Extras): ResetUse | null => {
  const marks = samples.filter(s => s.rs !== undefined && wins.some(w => w.kind === s.kind && w.resetsAt === s.resetsAt))
  if (!marks.length) return null
  const newest = Math.max(...marks.map(s => s.at))
  const group = marks.filter(s => newest - s.at <= 120)
  const m7 = group.find(s => s.kind === 'seven_day'), m5 = group.find(s => s.kind === 'five_hour')
  const banked = resets(x).filter(e => live(e, newest * 1000))
  const type: ResetUse['type'] = m7 ? (m7.pct <= 2 ? 'full' : 'fable') : banked.some(e => e.type === 'fable') ? 'fable' : 'full'
  const m = m7 ?? m5!
  return { at: newest, type, kind: m.kind, from: m.pct + (m.rs ?? 0), to: m.pct }
}

export const useText = (u: ResetUse, x: Extras, now: number) =>
  `Limit reset used: ${u.kind === 'five_hour' ? '5H' : '7D'} ${Math.round(u.from)}% → ${Math.round(u.to)}%.  ${leftText(x, now)}`

// --- The manual's section ----------------------------------------------------
export const manualLines = (x: Extras | undefined, now: number, p7: number | undefined, p5: number | undefined, w7: Win | undefined): string[] => {
  const L: string[] = []
  const X = x ?? NO_EXTRAS
  L.push('## Limit resets and credits', '')
  L.push(`claude.ai lists free limit resets and credits under **Settings → Usage**, each with an expiry date.  Claude Code doesn't pass them to plugins, so type them in: \`/${CMD} resets add full 2026-12-10 5:00pm 2\`, \`/${CMD} credits add 500 weekly 2027-01-08 Claude Duet\`.  Mana Pool reminds you 3 days and 1 day before each expires, while a Claude Code session is open.`, '')
  const R = resets(X)
  if (R.length) {
    L.push('| Reset | Left | Expires | Restores now |', '|---|---|---|---|')
    for (const e of R) {
      const g = restoresTxt(e.type!, p7, w7)
      L.push(`| ${typeName(e.type!)} | ${e.count} | ${when(e.expires, now, true)} | ${g}${p5 !== undefined ? `${g ? ' · ' : ''}5H ${pctTxt(p5)}` : ''} |`)
    }
    L.push('')
  }
  if (X.used) L.push(`Last used: ${when(X.used.at * 1000, now)}, ${X.used.kind === 'five_hour' ? '5H' : '7D'} ${Math.round(X.used.from)}% → ${Math.round(X.used.to)}% (${typeName(X.used.type)}).`, '')
  const C = credits(X)
  if (C.length) {
    L.push('| Credit | Amount | Renews | Ends |', '|---|---|---|---|')
    for (const e of C) L.push(`| ${e.name || 'Credit'} | ${money(e.amount ?? 0)} | ${e.every === 'week' ? 'Weekly' : e.every === 'month' ? 'Monthly' : '-'} | ${when(e.expires, now, true)} |`)
    L.push('', "Credits don't change the bars: they pay for use past the limits, or for other products.", '')
  }
  L.push('**A used reset** is spotted on the meter: it drops while its reset time stays the same.  Mana Pool counts the reset down (the one expiring first, as claude.ai does) and counts pace and runway from the drop.  A window with a reset is left out of the ledger and the limit check: its percent no longer says how much work it held.', '')
  return L
}
