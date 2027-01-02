// Band tests: run with `claude plugin test .` from the repository root.
// Each test seeds the mod's saved numbers (the `view` value) as a scan would
// leave them, draws the band above the prompt, and reads its words back.
// No scan runs: nothing here reads transcripts or starts Python.
import { expect, test } from 'claude-code/testing'
import type { Mounted } from 'claude-code/testing'
import { lookFromScene, lookOf, mixV, paint, setLook, swatchSvg } from '../hooks/look.js'
import { advisorText, dur, historyReply, sinceReset } from '../hooks/numbers.js'
import { AGENT_ROWS, DRILL_ROWS, agentList, agentsTxt, drillCsv, drillList, drillWhy, partShares, shareTxt } from '../hooks/drill.js'
import { costlyBars, dayHours, historyView, keyOfDay } from '../hooks/history.js'
import { rowsFor } from '../hooks/typeahead.js'
import { applyUse, bandRow, creditsCommand, dueReminders, isNewUse, loadExtras, parseWhen, resetsCommand, seenUse, useOne } from '../hooks/extras.js'
import { dataStatus } from '../hooks/manual.js'

const NOW = Date.now()
// The calendar day n days before NOW, at noon.  NOW - n * 86400e3 lands a day
// late in the last hour before midnight when the clocks went back in between.
const dayBack = (n: number) => { const d = new Date(NOW); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - n, 12) }
const iso = (ms: number) => new Date(ms).toISOString()
const tok = { input: 0, output: 0, cache_write: 0, cache_read: 0, messages: 0, units: 0, listUnits: 0, models: {} }

const viewOf = (p5: number, p7: number, extra: Record<string, unknown> = {}) => ({
  wins: [
    { kind: 'five_hour', pct: p5, resetsAt: iso(NOW + 2 * 3600e3), tokens: tok },
    { kind: 'seven_day', pct: p7, resetsAt: iso(NOW + 3 * 86400e3), tokens: tok },
  ],
  samples: [], updatedAt: Math.floor(NOW / 1000), rate: 0.001,
  ...extra,
})

// A call on `$` is answered { value: <its result> }; state.get's result is
// itself { value, version }, and a shaped atom's value carries its tag.
// seedState(on, { key: [shape, value] }) answers those saved values; any other is unset.
const seedState = (on: any, keys: Record<string, [string, unknown]>) =>
  on('state.get', (_: unknown, e: any) => {
    const k = keys[e.key]
    return k ? { value: { value: { shape: k[0], value: k[1] }, version: 1 } } : { value: { value: undefined, version: 0 } }
  })
const seed = (on: any, view: unknown, mode = 'full') => seedState(on, { view: ['view-3', view], mode: ['mode-3', mode] })
// The History pane, drawn on the desktop from `view` at `range` days, with
// `ledger` in the store and any `more` saved values.
const openHistory = ($: any, on: any, view: unknown, range = 7, ledger: unknown[] = [], more: Record<string, [string, unknown]> = {}, surface = 'desktop') => {
  seedState(on, { hist: ['hist-1', view], range: ['range-1', range], ...more })
  on('store.get', (_: unknown, e: any) => ({ value: e?.key === 'ledger' ? ledger : [] }))
  return $.ui.mount({ plugin: 'manapool', component: 'Pane', requestId: 'manapool-history', surface,
    props: { title: 'Mana Pool History', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
}

const BAND = (surface: 'terminal' | 'desktop') =>
  ({ plugin: 'manapool', component: 'AbovePrompt', surface, props: { bodyColumns: 120, hasSurvey: false } }) as any

test('the band draws', async ($, on) => {
  seed(on, viewOf(12, 30))
  const ui = await $.ui.mount(BAND('terminal'))
  const row = await ui.find({ type: 'Text', text: /Mana Pool/ })
  expect(row?.text).toBe('Mana Pool')
  await ui.unmount()
})

// Every Text the band drew, joined, so a test can look for words anywhere.
// Every word on screen: Text runs, then words drawn as images (status words
// on the desktop, by their alt text).
const words = async (ui: any) => [
  ...((await ui.findAll({ type: 'Text' })) as any[]).map(t => t.text),
  ...((await ui.findAll({ type: 'Svg' })) as any[]).map(x => x.props?.alt).filter(Boolean),
].join(' | ')
// A status word drawn as an image: its source, by the word.
const wordSvg = async (ui: any, re: RegExp) =>
  String((((await ui.findAll({ type: 'Svg' } as any)) as any[]).find(x => re.test(String(x.props?.alt ?? '')))?.props?.source) ?? '')
// The Dark and Light fill an image word carries.
const fills = (dark: string, light: string) => `.w{fill:${dark}}@media (prefers-color-scheme:light){.w{fill:${light}}}`
const CHECK = { per1: null, pct: 4, herePct: 1, lo: null, hi: null, n: 0, weights: 'list', outside: 3 }
const SESSION = {
  since5h: { input: 0, output: 0, cache_write: 0, cache_read: 0, messages: 0, units: 0 }, allOn: {},
  base: 20000, grow: 0, turns: [], turnCount: 0, turnsIn5h: 0, share1h: null, hourUnits: 0,
  compactions: 0, compactionsAll: 1, lastCompact: null, lastSeen: null, subagentCalls: 0, lastModel: null,
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: Mini shows elsewhere when above 0`, async ($, on) => {
    seed(on, viewOf(12, 30, { check: CHECK }), 'mini')
    const ui = await $.ui.mount(BAND(surface))
    expect(await words(ui)).toMatch(/Elsewhere .*3%/)
    await ui.unmount()
  })
  test(`${surface}: Full shows elsewhere with no past windows to compare`, async ($, on) => {
    seed(on, viewOf(12, 30, { check: CHECK }))
    const ui = await $.ui.mount(BAND(surface))
    const w = await words(ui)
    expect(w).toMatch(/Limit check/)
    expect(w).toMatch(/3% elsewhere/)
    expect(w).not.toMatch(/buys/)
    await ui.unmount()
  })
}

test('Full without elsewhere or past windows has no Limit check row', async ($, on) => {
  seed(on, viewOf(12, 30, { check: { ...CHECK, outside: 0 } }))
  const ui = await $.ui.mount(BAND('terminal'))
  expect(await words(ui)).not.toMatch(/Limit check/)
  await ui.unmount()
})

test('7D pace after time away: from the value 24 hours ago, not a false runs-out', async ($, on) => {
  const ra = iso(NOW + 3 * 86400e3), s = NOW / 1000
  // 20% three days ago, nothing since (away), then a busy 3 hours to 26%
  const samples = [
    { at: s - 3 * 86400, kind: 'seven_day', pct: 20, resetsAt: ra },
    { at: s - 3 * 3600, kind: 'seven_day', pct: 20, resetsAt: ra },
    { at: s - 60, kind: 'seven_day', pct: 26, resetsAt: ra },
  ]
  seed(on, viewOf(12, 26, { samples }))
  const ui = await $.ui.mount(BAND('terminal'))
  const w = await words(ui)
  // 6 points over 24 hours is 6%/day: lasts.  Measured from the first reading
  // of the last day it read 48%/day and "runs out in 1d 13h".
  expect(w).toMatch(/7D/)
  expect(w).not.toMatch(/runs out/)
  await ui.unmount()
})

test('a 7D window under 3 hours old has no pace yet', async ($, on) => {
  const ra = iso(NOW + 7 * 86400e3 - 3600e3), s = NOW / 1000
  // 0% half an hour ago, 1% now: one whole-point step, not 48%/day
  seed(on, viewOf(12, 1, { samples: [{ at: s - 1800, kind: 'seven_day', pct: 0, resetsAt: ra }, { at: s - 60, kind: 'seven_day', pct: 1, resetsAt: ra }],
    wins: [{ kind: 'seven_day', pct: 1, resetsAt: ra, tokens: tok }] }))
  const ui = await $.ui.mount(BAND('terminal'))
  const w = await words(ui)
  expect(w).not.toMatch(/pace/)
  expect(w).not.toMatch(/runs out/)
  await ui.unmount()
})

test('a /compact you ran does not turn the Context pill red', async ($, on) => {
  seed(on, viewOf(12, 30, { session: SESSION }))
  const ui = await $.ui.mount(BAND('terminal'))
  const w = await words(ui)
  // Fine is a green verdict, left off Full (0.11.0): no Hand off either
  expect(w).not.toMatch(/Hand off|Fine/)
  expect(w).not.toMatch(/auto-compacted/)
  await ui.unmount()
})

test('desktop: a "<0.01%" label is escaped inside the pill drawing', async ($, on) => {
  const turn = { t: NOW / 1000 - 600, u: 1, h: 0, f: 1, n: 1, subs: 0, out: 10, ctx: 1000, k: 'sonnet', on: { sonnet: 1 }, onf: { sonnet: 1 } }
  // 60% of the context used: Getting long, so Last turn draws its status symbol (0.11.0)
  seed(on, viewOf(12, 30, { session: { ...SESSION, compactionsAll: 0, turns: [turn], turnCount: 1 }, ctx: { percent: 60, window: 1e6 } }), 'mini')
  const ui = await $.ui.mount(BAND('desktop'))
  const svgs = (await ui.findAll({ type: 'Svg' })) as any[]
  const src = svgs.map(x => String(x.props?.source ?? x.source ?? '')).join('\n')
  expect(src).toMatch(/<svg/)
  expect(src).toMatch(/&lt;0\.01%/)
  expect(src).not.toMatch(/><0\.01%/)
  await ui.unmount()
})

// Real time (the test's own), for work the mod starts on its timers.
const wait = (ms: number) => new Promise(r => (globalThis as any).setTimeout(r, ms))

// S3: a session that never draws the band (claude -p, agent and workflow
// sessions) starts no timer and runs no scan; the first draw starts them.
test('headless: no scan until the band is drawn', async ($, on) => {
  const runs: string[][] = []
  on('process.run', (_: unknown, e: any) => { runs.push([...(e.argv ?? [])]); return { value: { exitCode: 1, stdout: '', stderr: 'test' } } as any })
  on('command.register', () => ({ value: { command: 'manapool' } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'test-session' }))
  on('session.usage', () => ({ value: { rateLimits: [{ kind: 'five_hour', percentUsed: 12, resetsAt: iso(NOW + 2 * 3600e3) }] } }) as any)
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('fs.read', () => ({ value: '{"version":"0.0.0"}' }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.keys', () => ({ value: [] }))
  on('clock.now', () => ({ value: Date.now() }))
  on('clock.sleep', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('state.set', (_: unknown, e: any) => ({ value: { isSet: true, version: 2 } }))
  seed(on, viewOf(12, 30))
  await $.session.start({ cwd: '/', surface: null, isInteractive: false } as any)
  await wait(200)
  expect(runs.length).toBe(0)
  const ui = await $.ui.mount(BAND('desktop'))
  await wait(300)
  expect(runs.length).toBeGreaterThan(0)
  await ui.unmount()
})

// A3: a store that refuses every write (full) must not fail the refresh.
// The band still gets this scan's numbers, with a note that some were not saved.
test('a full store does not stop the refresh', async ($, on) => {
  const views: any[] = []
  on('process.run', (_: unknown, e: any) => {
    const argv = [...(e.argv ?? [])] as string[]
    // the Python check, then the scan (which reports nothing much: no work yet)
    const out = argv.includes('-c') ? '3' : JSON.stringify({ _samples: [], _check: null })
    return { value: { exitCode: 0, stdout: out, stderr: '' } } as any
  })
  on('command.register', () => ({ value: { command: 'manapool' } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'test-session' }))
  on('session.usage', () => ({ value: { rateLimits: [{ kind: 'five_hour', percentUsed: 12, resetsAt: iso(NOW + 2 * 3600e3) }] } }) as any)
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('fs.read', () => ({ value: '{"version":"0.0.0"}' }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ deny: 'store full' }) as any)  // refused, as a full store refuses
  on('store.keys', () => ({ value: [] }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.now', () => ({ value: Date.now() }))
  on('clock.sleep', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('state.set', (_: unknown, e: any) => {
    if (e.key === 'view') views.push(e.value?.value)
    return { value: { isSet: true, version: 2 } }
  })
  seed(on, viewOf(12, 30))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as any)
  await wait(400)
  // (the seeded state.get keeps answering the seeded view, so each write is
  // looked at on its own: the scan's view, then the note)
  const written = views.filter(Boolean)
  expect(written.some(v => v.wins?.length === 1 && !v.error)).toBe(true)
  expect(written.some(v => /storage is full/.test(String(v.error)))).toBe(true)
  expect(written.some(v => /Error/.test(String(v.error)))).toBe(false)
})

// A4: at 100% the 5H limit is reached; it never says "runs out in 0m".
for (const mode of ['full', 'mini'] as const) {
  test(`${mode}: at 100% it says limit reached`, async ($, on) => {
    const ra = iso(NOW + 2 * 3600e3), s = NOW / 1000
    seed(on, viewOf(100, 30, { samples: [{ at: s - 1800, kind: 'five_hour', pct: 90, resetsAt: ra }, { at: s - 60, kind: 'five_hour', pct: 100, resetsAt: ra }] }), mode)
    const ui = await $.ui.mount(BAND('terminal'))
    const w = await words(ui)
    expect(w).toMatch(/limit reached/)
    expect(w).not.toMatch(/0m/)
    await ui.unmount()
  })
}

// Mythos 5.2 is priced: on it, the Cost pill is not "Unpriced".
test('Mythos 5.2 is priced on the band', async ($, on) => {
  seed(on, viewOf(12, 30, { model: 'claude-mythos-5-2' }))
  const ui = await $.ui.mount(BAND('terminal'))
  expect(await words(ui)).not.toMatch(/Unpriced|unpriced/)
  await ui.unmount()
})

// B: History's % of 7D weighs each model.  The 7D reading says 100,000 list
// units bought 10% (so 10,000 per 1%, mix weight 1.0).  Today Fable did
// 100,000 list units, and the meter weighs Fable 2x: 20% of 7D, not 10%.
test('History: a Fable day shows at its weighed share of 7D', async ($, on) => {
  const d = new Date(), key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const ra = iso(NOW + 3 * 86400e3)
  const view = viewOf(12, 10, {
    wins: [{ kind: 'seven_day', pct: 10, resetsAt: ra, tokens: { ...tok, units: 100000, listUnits: 100000 } }],
    samples: [{ at: NOW / 1000 - 600, kind: 'seven_day', pct: 10, lu: 100000, resetsAt: ra }],
    fit: { source: 'fit-windows', ticks: 0, K: [1, 1, 1, 1], MM: { fable: 2, opus: 1 }, model_windows: {} },
    history: { full: true, days: { [key]: { m: { fable: 100000 }, p: { x: 100000 }, h: Array(24).fill(0), r: 0, n: 1 } } },
  })
  const ui = await openHistory($, on, view)
  // the Daily chart's peak label and tooltip carry the day's share
  const src = ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.source ?? x.source ?? '')).join('\n')
  expect(src).toMatch(/>20\.0%</)
  expect(src).not.toMatch(/>10\.0%</)
  await ui.unmount()
})

// Estimated weeks: until 4 weeks are measured, 7D pace fills its usual range
// with past weeks rebuilt from the daily history.  The set-up: this week
// started 4 days ago and reads 20%; every day did 1,000,000 units at noon.
// So 1% of 7D holds 200,000 units (4 noons / 20) and every past week comes to
// 35%.  ds: how many days of history; work(i): the work i days ago.
// late: the measured weeks' first reading comes this many days in, at 15%.
// elsewhere: this week's days (read by the meter) also carry this much use
// elsewhere each.  moved: one measured week on an older reset grid, ending
// this many days before last week's end (the reset time moved since).
const est7 = (ds: number, opts: { pct?: number; measured?: number; work?: (i: number) => number; late?: number; elsewhere?: number; moved?: number } = {}) => {
  const ra7 = iso(NOW + 3 * 86400e3), pct = opts.pct ?? 20, pad = (n: number) => String(n).padStart(2, '0')
  const days: Record<string, unknown> = {}
  for (let i = 0; i <= ds; i++) {
    const d = dayBack(i), u = (opts.work ?? (() => 1e6))(i), h = Array(24).fill(0)
    h[12] = u
    const read = opts.elsewhere && i < 4 ? { e: opts.elsewhere, s: 1 } : {}
    days[`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`] = { m: { opus: u }, p: { x: u }, h, r: 0, n: 1, ...read }
  }
  // measured past weeks: a reading an hour in, and 35% an hour before the end
  const samples: any[] = [{ at: NOW / 1000 - 1, kind: 'seven_day', pct, resetsAt: ra7 }]
  for (let k = 1; k <= (opts.measured ?? 0); k++) {
    const end = (NOW + 3 * 86400e3 - k * 7 * 86400e3) / 1000, ra = iso(end * 1000)
    const first = opts.late ? { at: end - 7 * 86400 + opts.late * 86400, pct: 15 } : { at: end - 7 * 86400 + 3600, pct: 1 }
    samples.push({ ...first, kind: 'seven_day', resetsAt: ra }, { at: end - 3600, kind: 'seven_day', pct: 35, resetsAt: ra })
  }
  if (opts.moved) {
    const end = (NOW + 3 * 86400e3 - 7 * 86400e3 - opts.moved * 86400e3) / 1000, ra = iso(end * 1000)
    samples.push({ at: end - 7 * 86400 + 3600, kind: 'seven_day', pct: 1, resetsAt: ra }, { at: end - 3600, kind: 'seven_day', pct: 35, resetsAt: ra })
  }
  return viewOf(12, pct, { wins: [{ kind: 'seven_day', pct, resetsAt: ra7, tokens: tok }], samples, history: { full: true, days } })
}
const histText = async (ui: any) => JSON.stringify(await ui.findAll({} as any))

test('7D pace: a new install gets a usual range from estimated weeks', async ($, on) => {
  const ui = await openHistory($, on, est7(40))
  const all = await histText(ui)
  expect(all).toContain('Usual range: middle half of 4 weeks, 4 estimated')
  // every past week is 35%; the figures carry the estimate sign
  expect(all).toMatch(/Usual ~\d+% by now/)
  expect(all).toContain('Usual range ~35 to 35%')
  await ui.unmount()
})

// One pane per test (the harness seeds state once), so each case is its own test.
const EST_CASES: [string, () => any, string[], string[]][] = [
  ['2 measured: estimates fill in up to 4 weeks', () => est7(40, { measured: 2 }), ['Usual range: middle half of 4 weeks, 2 estimated'], []],
  ['4 measured: no estimates', () => est7(40, { measured: 4 }), ['Usual range: middle half of 4 weeks'], ['estimated', 'Usual ~']],
]
for (const [name, view, has, hasNot] of EST_CASES) {
  test(`7D pace, ${name}`, async ($, on) => {
    const ui = await openHistory($, on, view())
    const all = await histText(ui)
    for (const x of has) expect(all).toContain(x)
    for (const x of hasNot) expect(all).not.toContain(x)
    await ui.unmount()
  })
}

test('7D pace: no estimates while this week is under 10% and none has finished', async ($, on) => {
  const ui = await openHistory($, on, est7(40, { pct: 6 }))
  const all = await histText(ui)
  expect(all).not.toContain('estimated')
  expect(all).not.toContain('Usual range')
  await ui.unmount()
})

// A week first read late (day 5, already at 15%) still counts as measured.
// The days before its first reading are filled: shaped like the history's
// work and scaled to land on 15% (4 of 5 noons by now: 12%), or a straight
// line when there is no history (4/5 of 15%: also 12%).  Before 2026-12 such
// weeks were dropped, so there was no usual range at all.
const LATE_CASES: [string, () => any][] = [
  ['late first readings: the gap is filled from history', () => est7(40, { measured: 4, late: 5 })],
  ['late first readings, no history: a straight line', () => est7(-1, { measured: 4, late: 5 })],
]
for (const [name, view] of LATE_CASES) {
  test(`7D pace, ${name}`, async ($, on) => {
    const ui = await openHistory($, on, view())
    const all = await histText(ui)
    expect(all).toContain('Usual range: middle half of 4 weeks')
    expect(all).not.toContain('estimated')
    expect(all).toContain('Usual 12% by now')
    await ui.unmount()
  })
}

// Use elsewhere: this week's days were read by the meter and carry 250,000
// units elsewhere each (a fifth of their work), so 1% holds 250,000.  The
// past weeks have no readings, so their work is scaled up by the same fifth:
// still 35% (without it, 28%).
test('7D pace: estimated weeks are scaled for use elsewhere', async ($, on) => {
  const ui = await openHistory($, on, est7(40, { elsewhere: 250000 }))
  const all = await histText(ui)
  expect(all).toContain('Usual range: middle half of 4 weeks, 4 estimated')
  expect(all).toContain('Usual range ~35 to 35%')
  await ui.unmount()
})

// The reset time moved: one measured week sits on an older grid, ending 9
// days ago.  The stretch between the grids (shorter than a week) is skipped,
// and older weeks step back from that reset: 3 estimated.  Before 2026-12 no
// week before the move was estimated, so there was no usual range.
test('7D pace: after the reset time moved, older weeks follow the old grid', async ($, on) => {
  const ui = await openHistory($, on, est7(40, { moved: 2 }))
  const all = await histText(ui)
  expect(all).toContain('Usual range: middle half of 4 weeks, 3 estimated')
  await ui.unmount()
})

// The hour the clocks go back: x moves its second pass an hour later.
test('History: the repeated fall-back hour is split between its passes', () => {
  const h = Array(24).fill(0)
  h[12] = 1000
  const noon = new Date(2026, 5, 10, 12).getTime() / 1000 + 1800
  expect(dayHours('2026-06-10', { h })).toEqual([[noon, 1000]])
  expect(dayHours('2026-06-10', { h, x: [12, 300] })).toEqual([[noon, 700], [noon + 3600, 300]])
  // elsewhere follows the day's work, in the same split
  expect(dayHours('2026-06-10', { h, e: 500, x: [12, 300] })).toEqual([[noon, 1050], [noon + 3600, 450]])
  // Where 1 Nov 2026 is 25 hours long (New York time), the two passes of
  // 1 AM land at 1:30 EDT and 1:30 EST, whichever pass the runtime gives a
  // clock time that happens twice.
  if (new Date(2026, 10, 2).getTime() - new Date(2026, 10, 1).getTime() === 25 * 3600e3) {
    const h1 = Array(24).fill(0)
    h1[1] = 300
    expect(dayHours('2026-11-01', { h: h1, x: [1, 100] }).map(([t]) => new Date(t * 1000).toISOString()))
      .toEqual(['2026-11-01T05:30:00.000Z', '2026-11-01T06:30:00.000Z'])
  }
})

// Estimates need whole weeks of history (the first day may be partly
// covered), and skip a week that did almost nothing.
const COVER_CASES: [string, () => any, string | null][] = [
  ['32 days of history: 3 whole weeks', () => est7(32), 'middle half of 3 weeks, 3 estimated'],
  ['24 days: only 2 weeks, too few for a range', () => est7(24), null],
  // the week before last did under 5%: without the skip this would be 4 weeks
  ['33 days, an idle week: left out', () => est7(33, { work: i => (i >= 11 && i <= 18 ? 1e3 : 1e6) }), 'middle half of 3 weeks, 3 estimated'],
  ['40 days, an idle week: an older one fills in', () => est7(40, { work: i => (i >= 11 && i <= 18 ? 1e3 : 1e6) }), 'middle half of 4 weeks, 4 estimated'],
]
for (const [name, view, legend] of COVER_CASES) {
  test(`7D pace, ${name}`, async ($, on) => {
    const ui = await openHistory($, on, view())
    const all = await histText(ui)
    if (legend) expect(all).toContain(legend)
    else expect(all).not.toContain('Usual range')
    await ui.unmount()
  })
}

// 0.7.8: 5H windows replaces Limit size.  85 days of busy 5H windows (three a
// day, a reading every 2 minutes) must stay inside the pane's limits at every
// range: one Svg under 131,072 characters, all charts together under about
// 250k (past that the desktop app stops redrawing the pane).  The pace charts
// say "Usual range", not "Middle half".
const busyHistory = (withModels = false) => {
  const samples: any[] = [], ledger: any[] = [], limitSize: Record<string, number> = {}
  const day0 = Math.floor(NOW / 1000) - 85 * 86400
  for (let d = 0; d < 85; d++) for (const h of [8, 14, 19]) {
    const st = day0 + d * 86400 + h * 3600, ra = iso((st + 5 * 3600) * 1000)
    if (st + 5 * 3600 > NOW / 1000) continue
    for (let i = 1; i <= 150; i++) samples.push({ at: st + i * 120, kind: 'five_hour', pct: Math.min(100, Math.round(i * 0.4 + (d % 5))), resetsAt: ra,
      // 0.7.18: models that trade the lead every few readings, the worst case for size
      ...(withModels ? { u: { opus: i * 500, fable: Math.floor(i / 7) * 900, sonnet: Math.floor(i / 11) * 100 } } : {}) })
    const pct = Math.min(100, Math.round(150 * 0.4 + (d % 5)))
    ledger.push({ kind: 'five_hour', resetsAt: ra, start: st, end: st + 5 * 3600, pct, seen: st + 18000, units: pct * 700000, per1: 700000,
      tokens: [0, 0, 0, 0], models: ['Opus'], outside: 0, weights: 'list', at: st + 18000, readings: 150, rule: 4, orule: 3 })
    limitSize[ra] = 700000 * (1 + ((d * 7 + h) % 13 - 6) / 100)
  }
  return { samples, ledger, limitSize }
}
for (const range of [7, 30, 90] as const) {
  test(`History ${range}D: 5H windows replaces Limit size, and stays inside the pane's size limits`, async ($, on) => {
    const { samples, ledger, limitSize } = busyHistory()
    const view = viewOf(40, 30, { samples, limitSize })
    const ui = await openHistory($, on, view, range, ledger)
    const w = await words(ui)
    expect(w).toMatch(/5H windows/)
    expect(w).not.toMatch(/Limit size/)
    const svgs = ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.source ?? x.source ?? ''))
    const all = svgs.join('\n')
    expect(all).toMatch(/Climb of each window/)
    expect(all).toMatch(/Usual range/)
    expect(all).not.toMatch(/Middle half/)
    // trim() keeps one decimal, so an opacity written 0.07 became 0.0 and
    // the hover highlight vanished.  No drawing may carry a zero opacity.
    expect(all).not.toMatch(/opacity="0\.0"/)
    // 0.9.0: every colour worked out per mode became a class (paint), even at
    // this size: one left as light-dark() would draw black
    expect(all).not.toContain('light-dark(')
    expect(all).toContain('@media (prefers-color-scheme:light)')
    // A climb near the limit is a stronger violet, never red (red means a smaller limit).
    expect(all).not.toMatch(/stroke="#fc094c" stroke-width="1\.5" stroke-linejoin/)
    if (range === 7) expect(all).toMatch(/url\(#wClimb\)" fill-opacity="0\.6"/)
    // Work per 1% in units on the left and Opus dollars on the right (700k units = $1.40)
    expect(all).toMatch(/>\$1\.40</)
    expect(all).toMatch(/700k \(\$1\.40\) per 1%/)
    for (const s of svgs) expect(s.length).toBeLessThan(131072)
    expect(svgs.reduce((a, s) => a + s.length, 0)).toBeLessThan(255000)
    await ui.unmount()
  })
}

// 0.7.11: the pace lines take Daily's model colours.  Each rise is the model
// that did most of the work since the reading before (readings carry every
// model's tokens since the window started); a rise with no work here is
// Elsewhere.  A 5H window that switches model every few readings must still
// stay inside the per-Svg size limit (one path per run of a colour).
test('History: pace lines in model colours, with Elsewhere', async ($, on) => {
  const now = NOW / 1000, ra7 = iso(NOW + 3 * 86400e3), ra5 = iso(NOW + 2 * 3600e3)
  const M = (o: number, f: number) => ({ 'claude-opus-5-5': [0, o, 0, 0], 'claude-fable-5-2': [0, f, 0, 0] })
  const samples: any[] = [
    { at: now - 3.5 * 86400, kind: 'seven_day', pct: 5, resetsAt: ra7, models: M(1e6, 0) },
    { at: now - 2.5 * 86400, kind: 'seven_day', pct: 15, resetsAt: ra7, models: M(1e6, 1e6) },
    { at: now - 2 * 86400, kind: 'seven_day', pct: 16, resetsAt: ra7, models: M(1e6, 1e6) },
  ]
  // 5H: a reading every 2 minutes for 3 hours, the model switching every 3 readings
  let o = 0, f = 0
  for (let i = 1; i <= 90; i++) {
    if (Math.floor(i / 3) % 2) f += 5e4; else o += 5e4
    samples.push({ at: now - 3 * 3600 + i * 120, kind: 'five_hour', pct: Math.round(i / 3), resetsAt: ra5, models: M(o, f) })
  }
  const live = (a: number, b: number) => ({ 'claude-opus-5-5': { input: 0, output: a, cache_write: 0, cache_read: 0, units: 0 }, 'claude-fable-5-2': { input: 0, output: b, cache_write: 0, cache_read: 0, units: 0 } })
  const view = viewOf(30, 16, {
    wins: [{ kind: 'five_hour', pct: 30, resetsAt: ra5, tokens: { ...tok, models: live(o, f) } },
      { kind: 'seven_day', pct: 16, resetsAt: ra7, tokens: { ...tok, models: live(1e6, 1e6) } }],
    samples,
  })
  const ui = await openHistory($, on, view)
  const w = await words(ui)
  expect(w).toMatch(/Opus/)
  expect(w).toMatch(/Fable/)
  expect(w).toMatch(/Elsewhere/)
  expect(w).not.toMatch(/This week/)
  const svgs = ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.source ?? x.source ?? ''))
  const all = svgs.join('\n')
  expect(all).toMatch(/fill="var\(--m-fable\)" fill-opacity="0\.3"/) // a Fable band
  expect(all).toMatch(/This week \d+% · Fable/)
  expect(all).toMatch(/This week \d+% · Elsewhere/)
  // 0.7.12: projection and dot take the last model that did work here.  7D:
  // Fable, not Elsewhere's grey (no 7D projection here: too few readings for a
  // runway).  5H: its last switch was to Opus.
  expect(all).toMatch(/r="4" fill="var\(--m-fable\)"/)
  expect(all).toMatch(/stroke="var\(--m-opus\)" stroke-width="2" stroke-dasharray="2 4"/)
  for (const s of svgs) expect(s.length).toBeLessThan(131072)
  await ui.unmount()
})

// 0.7.14: a model that helped but never led a rise still shows, as its share
// of a split band and as a legend entry with its share of the window.
test('History: a minority model gets a band slice and a legend share', async ($, on) => {
  const now = NOW / 1000, ra7 = iso(NOW + 3 * 86400e3), ra5 = iso(NOW + 2 * 3600e3)
  const M = (f: number, s: number) => ({ 'claude-fable-5-2': [0, f, 0, 0], 'claude-sonnet-5-5': [0, s, 0, 0] })
  // Fable leads every rise; Sonnet adds a third as much on one of them
  const samples: any[] = [
    { at: now - 3 * 3600, kind: 'five_hour', pct: 5, resetsAt: ra5, models: M(1e6, 0) },
    { at: now - 2 * 3600, kind: 'five_hour', pct: 10, resetsAt: ra5, models: M(2e6, 1.5e6) },
    { at: now - 1 * 3600, kind: 'five_hour', pct: 15, resetsAt: ra5, models: M(3e6, 1.5e6) },
  ]
  const live = { 'claude-fable-5-2': { input: 0, output: 3e6, cache_write: 0, cache_read: 0, units: 0 }, 'claude-sonnet-5-5': { input: 0, output: 1.5e6, cache_write: 0, cache_read: 0, units: 0 } }
  const view = viewOf(15, 10, { wins: [{ kind: 'five_hour', pct: 15, resetsAt: ra5, tokens: { ...tok, models: live } },
    { kind: 'seven_day', pct: 10, resetsAt: ra7, tokens: tok }], samples })
  const ui = await openHistory($, on, view)
  const w = await words(ui)
  // Fable output at 4x Sonnet's list price: 60M vs 7.5M units
  expect(w).toMatch(/Fable 89%/)
  expect(w).toMatch(/Sonnet 11%/)
  const all = ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.source ?? x.source ?? '')).join('\n')
  expect(all).toMatch(/fill="var\(--m-sonnet\)" fill-opacity="0\.3"/) // a Sonnet slice
  expect(all).not.toMatch(/stroke="var\(--m-sonnet\)"/) // but no Sonnet line: it never led
  await ui.unmount()
})

// 0.7.15: 5H windows splits each climb by model, as Daily does.
test('History 7D: 5H windows climbs in model colours', async ($, on) => {
  const now = NOW / 1000, ra7 = iso(NOW + 3 * 86400e3), raOld = iso(NOW - 20 * 3600e3)
  const M = (f: number, o: number) => ({ 'claude-fable-5-2': [0, f, 0, 0], 'claude-opus-5-5': [0, o, 0, 0] })
  // a past window: Opus first, then Fable
  const samples: any[] = [
    { at: now - 24 * 3600, kind: 'five_hour', pct: 10, resetsAt: raOld, models: M(0, 2e6) },
    { at: now - 23 * 3600, kind: 'five_hour', pct: 40, resetsAt: raOld, models: M(3e6, 2e6) },
  ]
  const view = viewOf(0, 10, { wins: [{ kind: 'five_hour', pct: 0, resetsAt: iso(NOW + 2 * 3600e3), tokens: tok },
    { kind: 'seven_day', pct: 10, resetsAt: ra7, tokens: tok }], samples })
  const ui = await openHistory($, on, view)
  const svgs = ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.source ?? x.source ?? ''))
  const win = svgs.find(s => s.includes('Climb of each window')) ?? ''
  expect(win).toMatch(/stroke="var\(--m-fable\)"/) // a Fable rise
  expect(win).toMatch(/stroke="var\(--m-opus\)"/) // an Opus rise
  expect(win).not.toMatch(/url\(#wClimb\)"/) // no single-colour climb left
  await ui.unmount()
})

// 0.7.16: finished windows arrive slimmed, with each family's work as "u"
// (thousands of units, cumulative); the climbs still split by model.
test('History 7D: a finished window colours by model from slimmed readings', async ($, on) => {
  const now = NOW / 1000, ra7 = iso(NOW + 3 * 86400e3), raOld = iso(NOW - 20 * 3600e3)
  const samples: any[] = [
    { at: now - 24 * 3600, kind: 'five_hour', pct: 10, resetsAt: raOld, u: { opus: 900 } },
    { at: now - 23 * 3600, kind: 'five_hour', pct: 40, resetsAt: raOld, u: { opus: 900, fable: 2800 } },
  ]
  const view = viewOf(0, 10, { wins: [{ kind: 'five_hour', pct: 0, resetsAt: iso(NOW + 2 * 3600e3), tokens: tok },
    { kind: 'seven_day', pct: 10, resetsAt: ra7, tokens: tok }], samples })
  const ui = await openHistory($, on, view)
  const svgs = ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.source ?? x.source ?? ''))
  const win = svgs.find(s => s.includes('Climb of each window')) ?? ''
  expect(win).toMatch(/stroke="var\(--m-fable\)"/) // the Fable rise
  expect(win).toMatch(/stroke="var\(--m-opus\)"/) // the Opus rise
  // 0.7.17: the tooltip breaks the window down by model, biggest first
  expect(win).toMatch(/Fable 76%[\s\S]*Opus 24%/)
  await ui.unmount()
})

// 0.7.18: with model figures on every past reading (0.7.16), the 7D 5H windows
// chart passed 131,072 characters and the app drew no History pane at all.
for (const range of [7, 30, 90] as const) {
  test(`History ${range}D: 5H windows in model colours stays inside the pane's size limits`, async ($, on) => {
    const { samples, ledger, limitSize } = busyHistory(true)
    const view = viewOf(40, 30, { samples, limitSize })
    const ui = await openHistory($, on, view, range, ledger)
    const svgs = ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.source ?? x.source ?? ''))
    const win = svgs.find(s => s.includes('Climb of each window')) ?? ''
    expect(win).toMatch(/var\(--m-fable\)/) // Fable shows
    for (const s of svgs) expect(s.length).toBeLessThan(131072)
    expect(svgs.reduce((a, s) => a + s.length, 0)).toBeLessThan(255000)
    await ui.unmount()
  })
}

// /manapool close, mini and full: the panes' close and the band's ∨/∧ from the
// prompt, for when a click does nothing.  (From aueibu's fork.)
test('/manapool close closes both panes', async ($, on) => {
  const closed: string[] = []
  on('ui.close', (_: unknown, e: any) => { closed.push(e.id); return { value: undefined } })
  seed(on, viewOf(12, 30))
  const r: any = await ($ as any).command.run({ command: 'manapool', args: 'close' })
  expect(String(r?.text)).toMatch(/panes closed/)
  expect(closed).toContain('manapool')
  expect(closed).toContain('manapool-history')
})

for (const size of ['mini', 'full'] as const) {
  test(`/manapool ${size} sets the band's size`, async ($, on) => {
    const writes: unknown[] = []
    on('state.set', (_: unknown, e: any) => {
      if (e.key === 'mode') writes.push(e.value?.value ?? e.value)
      return { value: { isSet: true, version: 2 } }
    })
    seed(on, viewOf(12, 30), size === 'mini' ? 'full' : 'mini')
    const r: any = await ($ as any).command.run({ command: 'manapool', args: size })
    expect(String(r?.text)).toMatch(size === 'mini' ? /Mini/ : /Full/)
    expect(writes).toContain(size)
  })
}

// The refresh spinner turns without redrawing the band, so a click on ⊞, ⓘ or
// ∨/∧ is never lost to a redraw.  Terminal: its own region on its own clock.
test('terminal: the spinner turns in its own region', async ($, on) => {
  seed(on, viewOf(12, 30, { refreshing: true }))
  // Typed as a terminal drawing: `advance` (a Client's clock) exists only on
  // surfaces whose tables have a Client, and BAND's surface is a variable.
  const ui = (await $.ui.mount(BAND('terminal'))) as Mounted<'terminal'>
  // the header's spinner region (each 7D/5H percent has its own too)
  const glyph = async () => (await ui.find({ type: 'Text', in: 'spin' } as any))?.text
  expect(await ui.find({ type: 'Client' } as any)).toBeDefined()
  const first = await glyph()
  expect(first).toBe('⠋')
  await ui.advance(160)
  expect(await glyph()).toBe('⠙')
  await ui.unmount()
})

// Desktop: an SVG that animates itself, every frame on one 1.6 s cycle.
test('desktop: the spinner is a self-animating SVG', async ($, on) => {
  seed(on, viewOf(12, 30, { refreshing: true }))
  const ui = await $.ui.mount(BAND('desktop'))
  const svgs = ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.source ?? x.source ?? ''))
  const spin = svgs.find(s => s.includes('@keyframes s')) ?? ''
  expect(spin).toMatch(/animation:s 1600ms step-end infinite/)
  expect(spin.match(/<text /g)?.length).toBe(10)
  expect(spin).toMatch(/prefers-reduced-motion/)
  await ui.unmount()
})

// No refresh, no spinner.
test('no spinner once the refresh is done', async ($, on) => {
  seed(on, viewOf(12, 30))
  const ui = await $.ui.mount(BAND('terminal'))
  expect(await ui.find({ type: 'Client' } as any)).toBeUndefined()
  await ui.unmount()
})

// Every place the band draws the spinner, on every surface and size, while a
// refresh runs: a tree the surface refuses would blank the band each refresh.
for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
  for (const size of ['mini', 'full'] as const) {
    for (const empty of [false, true]) {
      test(`${surface} ${size}${empty ? ' (first read)' : ''}: the band draws while refreshing`, async ($, on) => {
        const v = empty ? { wins: [], samples: [], updatedAt: 0, refreshing: true } : viewOf(12, 30, { refreshing: true })
        seed(on, v, size)
        const ui = await $.ui.mount({ plugin: 'manapool', component: 'AbovePrompt', surface, props: { bodyColumns: 120, hasSurvey: false } } as any)
        expect(await ui.find({ type: 'Text', text: /Mana Pool/ })).toBeDefined()
        await ui.unmount()
      })
    }
  }
}


// The phone app and VS Code each have their own rules for what a mod may
// draw.  The Full band with every row filled, the manual and the History
// pane must come out on both: a tree a surface refuses shows nothing there.
// This checks those rules, not how it looks on a real phone.
for (const surface of ['vscode', 'mobile'] as const) {
  const pane = (requestId: string, title: string) => ({ plugin: 'manapool', component: 'Pane', requestId, surface,
    props: { title, isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } }) as any
  test(`${surface}: the Full band draws with every row filled`, async ($, on) => {
    seed(on, viewOf(12, 30, { check: CHECK, session: SESSION }))
    const ui = await $.ui.mount({ plugin: 'manapool', component: 'AbovePrompt', surface, props: { bodyColumns: 120, hasSurvey: false } } as any)
    const all = JSON.stringify(await ui.findAll({} as any))
    for (const row of ['Mana Pool', 'Last turn', 'Context', 'Cache', 'Other models']) expect(all).toContain(row)
    await ui.unmount()
  })
  test(`${surface}: the manual pane draws`, async ($, on) => {
    seed(on, viewOf(12, 30, { check: CHECK, session: SESSION }))
    on('store.get', () => ({ value: [] }))
    const ui = await $.ui.mount(pane('manapool', 'Mana Pool'))
    const all = JSON.stringify(await ui.findAll({} as any))
    expect(all).toContain('# Mana Pool: user manual')
    expect(all).toContain('/manapool share')
    await ui.unmount()
  })
  test(`${surface}: the History pane draws`, async ($, on) => {
    // with the trends (0.10.0) and their suggestion, at 30 days
    seedState(on, { hist: ['hist-1', { ...viewOf(12, 30, { check: CHECK, session: SESSION }), history: trendDays() }], range: ['range-1', 30], hview: ['hview-1', 'cost'] })
    on('store.get', () => ({ value: [] }))
    const ui = await $.ui.mount(pane('manapool-history', 'Mana Pool History'))
    const all = JSON.stringify(await ui.findAll({} as any))
    for (const part of ['History', 'Theme', '7D', '30D', '90D', 'Main causes', 'Hand off sooner']) expect(all).toContain(part)
    await ui.unmount()
  })
}


// Safety net for the register.tsx split (2026-12-01).  Colours live in one
// file and are read by others; these prove a chosen look still reaches both
// the band and the History pane, and that the manual and /manapool reply
// still come out whole.
const RUBY = { card: '#130808', ink: '#f5e9ea', dim: '#a29898', hist: '#736969', sep: '#4e4545', tipBg: '#3c3333' }
// The same roles in Onyx (the default look) and Amethyst (the values the
// greys hold before any look is applied): neither may show under Ruby.
const NOT_RUBY = ['#0b0b0b', '#ececec', '#9a9a9a', '#6b6b6b', '#474747', '#353535',
  '#0b0a14', '#edebf4', '#9b99a1', '#6c6a72', '#48464d', '#36343b']
test('colour: Ruby reaches the desktop band', async ($, on) => {
  seedState(on, { view: ['view-3', viewOf(12, 30, { check: CHECK, session: SESSION })], look: ['look-1', 'ruby'] })
  const ui = await $.ui.mount(BAND('desktop'))
  const all = JSON.stringify(await ui.findAll({} as any))
  for (const c of [RUBY.ink, RUBY.dim, RUBY.hist, RUBY.sep]) expect(all).toContain(c)
  for (const c of NOT_RUBY) expect(all).not.toContain(c)
  await ui.unmount()
})

test('colour: Ruby reaches the History pane, tooltips included', async ($, on) => {
  const d = new Date(), key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const ra = iso(NOW + 3 * 86400e3)
  const hist = viewOf(12, 10, {
    wins: [{ kind: 'seven_day', pct: 10, resetsAt: ra, tokens: { ...tok, units: 100000, listUnits: 100000 } }],
    samples: [{ at: NOW / 1000 - 600, kind: 'seven_day', pct: 10, lu: 100000, resetsAt: ra }],
    history: { full: true, days: { [key]: { m: { opus: 100000 }, p: { x: 100000 }, h: Array(24).fill(0), r: 0, n: 1 } } },
  })
  const ui = await openHistory($, on, hist, 7, [], { look: ['look-1', 'ruby'] })
  const src = ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.source ?? x.source ?? '')).join('\n')
  expect(src).toContain(RUBY.card)   // the chart cards
  expect(src).toContain(RUBY.tipBg)  // the tooltip box, from the rebuilt hover CSS
  for (const c of NOT_RUBY) expect(src).not.toContain(c)
  await ui.unmount()
})

// 0.8.1: the spinner was built once at load, so it kept Amethyst's grey
// whatever the look.  It now follows the look like every other grey.
test('colour: the desktop spinner follows the look', async ($, on) => {
  seedState(on, { view: ['view-3', viewOf(12, 30, { check: CHECK, session: SESSION, refreshing: true })], look: ['look-1', 'ruby'] })
  const ui = await $.ui.mount(BAND('desktop'))
  const svgs = ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.source ?? x.source ?? ''))
  const spin = svgs.find(x => x.includes('⠋'))
  expect(spin).toBeDefined()
  expect(spin).toContain(RUBY.dim)
  expect(spin).not.toContain('#9b99a1') // Amethyst's caption grey
  await ui.unmount()
})

// Sync with Runenir (0.8.1): on by default; with Runenir here the look is
// the last colour Runenir set, else Mana Pool's own.
const V = () => ['view-3', viewOf(12, 30, { check: CHECK, session: SESSION })] as [string, unknown]
test('Sync draws the colour Runenir set', async ($, on) => {
  seedState(on, { view: V(), look: ['look-1', 'sapphire'], runenir: ['runenir-1', 'ruby'], runenirHere: ['runenirhere-1', true] })
  const ui = await $.ui.mount(BAND('desktop'))
  const all = JSON.stringify(await ui.findAll({} as any))
  for (const c of [RUBY.ink, RUBY.dim, RUBY.hist, RUBY.sep]) expect(all).toContain(c)
  for (const c of NOT_RUBY) expect(all).not.toContain(c)
  await ui.unmount()
})

for (const [name, keys] of [
  ['Sync off', { sync: ['sync-1', false], runenirHere: ['runenirhere-1', true] }],
  ['Without Runenir', {}],
] as const) {
  test(`${name}: Mana Pool keeps its own colour`, async ($, on) => {
    seedState(on, { view: V(), look: ['look-1', 'onyx'], runenir: ['runenir-1', 'ruby'], ...(keys as any) })
    const ui = await $.ui.mount(BAND('desktop'))
    const all = JSON.stringify(await ui.findAll({} as any))
    expect(all).toContain('#ececec') // Onyx's text
    for (const c of [RUBY.ink, RUBY.dim]) expect(all).not.toContain(c)
    await ui.unmount()
  })
}

// The theme.set hook can't be raised from a test (the kit's `$` has no
// `theme` noun), so its two decisions are tested here directly: which scenes
// are Runenir's, and which look is drawn.
test("Runenir's scene names map to looks; others do not", () => {
  expect(lookFromScene('runenir-ruby')).toBe('ruby')
  expect(lookFromScene('runenir-rosequartz')).toBe('rosequartz')
  expect(lookFromScene('runenir-plaid')).toBeUndefined()
  expect(lookFromScene('lagoon')).toBeUndefined()
  expect(lookFromScene(undefined)).toBeUndefined()
  expect(lookOf('sapphire', 'ruby', true)).toBe('ruby')      // synced: Runenir's
  expect(lookOf('sapphire', '', true)).toBe('sapphire')      // synced, none seen yet: own
  expect(lookOf('sapphire', 'ruby', false)).toBe('sapphire') // not synced: own
  expect(lookOf('nonsense', '', false)).toBe('onyx')
})

// The theme command and the menu, synced and not.  `look` and `sync` are left
// to the kit's own state so the writes land (a seeded read refuses writes);
// `runs` collects the /runenir commands Mana Pool runs for you.
const themeHarness = (on: any, here: boolean, extra: Record<string, [string, unknown]> = {}) => {
  const stored: any[] = [], runs: any[] = []
  on('store.set', (_: unknown, e: any) => { stored.push(e); return { value: undefined } })
  on('command.run', (_: unknown, e: any) => { runs.push(e); return { value: { text: 'ok' } } })
  const keep: Record<string, [string, unknown]> = { runenir: ['runenir-1', 'ruby'], runenirHere: ['runenirhere-1', here], ...extra }
  // A seeded value stands in only until the mod writes that key (version 0 =
  // never written), so its writes land and are read back.
  on('state.get', async (_: unknown, e: any, next: any) => {
    const r: any = await next(e)
    const k = keep[e.key]
    const ver = r?.value?.version ?? r?.version ?? 0
    return k && !ver ? { value: { value: { shape: k[0], value: k[1] }, version: 0 } } : r
  })
  return { stored, runs }
}
const syncButton = async (ui: any) =>
  ((await ui.findAll({ type: 'Button' } as any)) as any[]).find(b => b.props?.label === 'Sync')
const runTheme = async ($: any, args: string) => String(((await $.command.run({ command: 'manapool', args })) as any)?.text)

// Synced, the command points to /runenir: a command can't run another
// command (the engine refuses: the second would wait on the first).
test('/manapool theme, synced: lists, and points a pick to /runenir', async ($, on) => {
  const { stored, runs } = themeHarness(on, true)
  const list = await runTheme($, 'theme')
  expect(list).toMatch(/^Mana Pool theme$/m)
  expect(list).toMatch(/^● Ruby$/m)
  expect(list).toMatch(/^Sync with Runenir: On$/m)
  expect(await runTheme($, 'theme rose quartz')).toBe('Sync with Runenir is on: /runenir rosequartz changes both.')
  expect(runs.filter(r => r.command === 'runenir')).toEqual([])
  expect(stored.filter(x => x.key === 'look')).toEqual([])
  expect(await runTheme($, 'theme plaid')).toMatch(/^No theme "plaid"\.  Options: Onyx, /)
})

test('/manapool theme sync off keeps the colour and stops driving Runenir', async ($, on) => {
  const { stored, runs } = themeHarness(on, true)
  expect(await runTheme($, 'theme sync off')).toBe('Sync with Runenir: Off')
  // the colour on screen (Runenir's Ruby) becomes Mana Pool's own
  expect(stored.filter(x => x.key === 'look').map(x => x.value)).toEqual(['ruby'])
  expect(stored.filter(x => x.key === 'sync').map(x => x.value)).toEqual([false])
  expect(await runTheme($, 'theme')).toMatch(/^● Ruby$/m)
  expect(await runTheme($, 'theme citrine')).toBe('Mana Pool theme: Citrine')
  expect(runs.filter(r => r.command === 'runenir')).toEqual([])
  expect(await runTheme($, 'theme sync')).toBe('Sync with Runenir: On')
})

test('/manapool theme without Runenir picks for Mana Pool alone', async ($, on) => {
  const { runs } = themeHarness(on, false)
  const list = await runTheme($, 'theme')
  expect(list).toMatch(/^● Onyx$/m)
  expect(list).toMatch(/^Sync with Runenir: Runenir not installed$/m)
  expect(await runTheme($, 'theme ruby')).toBe('Mana Pool theme: Ruby')
  expect(runs.filter(r => r.command === 'runenir')).toEqual([])
})

const openThemePane = (ui$: any) => ui$.mount({ plugin: 'manapool', component: 'Pane', requestId: 'manapool-history', surface: 'desktop',
  props: { title: 'Mana Pool History', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)

test('History pane: Theme menu and Sync button, synced', async ($, on) => {
  on('store.get', () => ({ value: [] }))
  const { stored, runs } = themeHarness(on, true, { hist: ['hist-1', viewOf(12, 10)], range: ['range-1', 7] })
  const ui: any = await openThemePane($.ui)
  const menu: any = await ui.find({ type: 'Select' } as any)
  expect(menu?.props?.label).toBe('Theme')
  expect(menu?.props?.value).toBe('ruby')
  expect(menu?.props?.options?.length).toBe(9)
  // On the desktop, Sync is Runenir's switch (switch.tsx), not a button.
  expect(await syncButton(ui)).toBeUndefined()
  // The switch is the pane's SVG; the click lands on the Client over it.
  const sw = async () => ((await ui.findAll({ type: 'Svg' })) as any[]).find(x => String(x.props?.alt).startsWith('Sync with Runenir'))?.props
  expect((await sw())?.alt).toBe('Sync with Runenir: On')
  expect((await sw())?.source).toContain('#e71340') // on: Runenir 0.2.0's accent fill for Ruby
  expect((await sw())?.source).not.toContain('@keyframes') // no slide without a click
  await ui.select({ key: 'look', value: 'emerald' })
  expect(runs.filter(r => r.command === 'runenir').map(r => r.args)).toEqual(['emerald'])
  expect((await ui.find({ type: 'Select' } as any))?.props?.value).toBe('emerald') // shown at once
  await ui.pointer({ type: 'down', x: 1, y: 0, button: 'left', in: 'sync' })
  await ui.pointer({ type: 'up', x: 1, y: 0, button: 'left', in: 'sync' })
  expect(stored.filter(x => x.key === 'sync').map(x => x.value)).toEqual([false])
  expect((await sw())?.alt).toBe('Sync with Runenir: Off')
  expect((await sw())?.source).toContain('@keyframes k') // the knob slides after a click
  // after one click it takes the keyboard: Return flips it back
  await ui.key({ key: 'return', in: 'sync' })
  expect(stored.filter(x => x.key === 'sync').map(x => x.value)).toEqual([false, true])
  await ui.unmount()
})

test('History pane in a terminal: Sync is a button', async ($, on) => {
  on('store.get', () => ({ value: [] }))
  const { stored } = themeHarness(on, true, { hist: ['hist-1', viewOf(12, 10)], range: ['range-1', 7] })
  const ui: any = await $.ui.mount({ plugin: 'manapool', component: 'Pane', requestId: 'manapool-history', surface: 'terminal',
    props: { title: 'Mana Pool History', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
  expect((await syncButton(ui))?.props?.variant).toBe('primary')
  await ui.press({ key: 'sync' })
  expect(stored.filter(x => x.key === 'sync').map(x => x.value)).toEqual([false])
  expect((await syncButton(ui))?.props?.variant).toBeUndefined()
  await ui.unmount()
})

test('History pane: no Sync button without Runenir', async ($, on) => {
  on('store.get', () => ({ value: [] }))
  const { runs } = themeHarness(on, false, { hist: ['hist-1', viewOf(12, 10)], range: ['range-1', 7] })
  const ui: any = await openThemePane($.ui)
  expect(await syncButton(ui)).toBeUndefined()
  await ui.select({ key: 'look', value: 'emerald' })
  expect(runs).toEqual([])
  await ui.unmount()
})

// 0.9.0: /runenir off.  Runenir's /runenir command stays listed after it
// clears its theme, so "here" alone said Runenir was on: Sync kept following
// its last colour, and a Theme menu pick ran /runenir and turned it back on.
// Now a cleared theme marks Runenir off (theme.clear hook; the kit can't
// raise it, so the state it leaves is seeded here).
const OFF = { runenirOff: ['runeniroff-1', true] as [string, unknown] }
test('/manapool theme with Runenir off picks for Mana Pool alone', async ($, on) => {
  const { stored, runs } = themeHarness(on, true, OFF)
  const list = await runTheme($, 'theme')
  expect(list).toMatch(/^Sync with Runenir: On \(Runenir is off\)$/m)
  expect(list).toMatch(/^● Onyx$/m) // its own colour, not Runenir's last (Ruby)
  expect(await runTheme($, 'theme citrine')).toBe('Mana Pool theme: Citrine')
  expect(stored.filter(x => x.key === 'look').map(x => x.value)).toEqual(['citrine'])
  expect(runs.filter(r => r.command === 'runenir')).toEqual([])
})

test('History pane with Runenir off: no Sync switch, and a pick leaves Runenir off', async ($, on) => {
  on('store.get', () => ({ value: [] }))
  const { runs } = themeHarness(on, true, { ...OFF, hist: ['hist-1', viewOf(12, 10)], range: ['range-1', 7] })
  const ui: any = await openThemePane($.ui)
  expect((await ui.find({ type: 'Select' } as any))?.props?.value).toBe('onyx')
  const svgs = ((await ui.findAll({ type: 'Svg' })) as any[])
  expect(svgs.find(x => String(x.props?.alt).startsWith('Sync with Runenir'))).toBeUndefined()
  await ui.select({ key: 'look', value: 'emerald' })
  expect(runs).toEqual([])
  await ui.unmount()
})

// 0.9.0: Light mode.  Every chart and band SVG carries both palettes: Dark
// values, then Light ones under prefers-color-scheme, so it follows the app.
const LIGHT_RUBY = { card: '#fef9f9', ink: '#2d1d1d', dim: '#6e5f5f' }
test('colour: the History charts carry the Light palette', async ($, on) => {
  const ui = await openHistory($, on, viewOf(12, 10), 7, [], { look: ['look-1', 'ruby'] })
  const charts = ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.source ?? '')).filter(x => x.includes('rx="10"'))
  expect(charts.length).toBeGreaterThan(0)
  for (const c of charts) {
    const light = c.slice(c.indexOf('@media (prefers-color-scheme:light)'))
    expect(light.length).toBeGreaterThan(40)
    for (const v of Object.values(LIGHT_RUBY)) expect(light).toContain(v)
    // Greys and model colours only as variables: a raw Dark grey would stay dark in Light.
    expect(c).not.toMatch(/(fill|stroke)="#(130808|1f1011|f5e9ea|a29898)"/)
    // no light-dark() left: paint() turned each pair into a class
    expect(c).not.toContain('light-dark(')
  }
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  // Status words: on the desktop they are images in Runenir's status colours
  // (red words its danger-text) in Dark, a step darker in Light, so no Text
  // carries a status colour there; the terminal keeps the theme's keys.
  test(`colour: band words use the theme colours, red words danger-text on the desktop (${surface})`, async ($, on) => {
    seedState(on, { view: ['view-3', viewOf(88, 30, { check: CHECK, session: SESSION })], look: ['look-1', 'ruby'] })
    const ui = await $.ui.mount(BAND(surface))
    // A model's ■ key in the terminal's Other models row is the model's own
    // colour, the same in every theme (as the History pane's), so it is left out.
    const texts = ((await ui.findAll({ type: 'Text' } as any)) as any[]).filter(t => !String(t.text).startsWith('■')).map(t => t.props?.color).filter(Boolean)
    // the terminal's turn strip keeps the Dark violet and grey (a Text can't follow the mode)
    const hex = texts.filter((c: string) => c.startsWith('#') && !(surface === 'terminal' && /^#(a38df8|736969)$/.test(c)))
    expect(hex).toEqual([])
    if (surface === 'terminal') expect(texts).toContain('error') // 88% of 5H: three steps, the top one
    else {
      expect(texts).not.toContain('error')
      const svgs = ((await ui.findAll({ type: 'Svg' } as any)) as any[]).map(x => String(x.props?.source ?? ''))
      expect(svgs.some(x => x.includes(fills('#fe5166', '#bf0037')))).toBe(true)
    }
    await ui.unmount()
  })
}

// A chart's red heading ("Runs out in", "Limit reached") is the
// one red word, not the theme's red.
test('colour: History 5H pace heading in danger-text when it runs out', async ($, on) => {
  const ui = await openHistory($, on, viewOf(100, 30))
  const src = await wordSvg(ui, /^(Limit reached|Runs out in)/)
  expect(src).toContain(fills('#fe5166', '#bf0037'))
  expect(src).toContain('M4.4 4.4 8.6 8.6M8.6 4.4 4.4 8.6') // the cross symbol in front
  await ui.unmount()
})

test('colour: band SVGs follow the mode', async ($, on) => {
  seedState(on, { view: ['view-3', viewOf(12, 30, { check: CHECK, session: SESSION })], look: ['look-1', 'ruby'] })
  const ui = await $.ui.mount(BAND('desktop'))
  const svgs = ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.source ?? ''))
  // pills and tracks are see-through, so they take the band's ground in either mode
  expect(svgs.join('')).not.toContain('#262626')
  for (const s of svgs.filter(x => x.includes('var(--'))) expect(s).toContain('@media (prefers-color-scheme:light)')
  await ui.unmount()
})

test('paint turns light-dark() pairs into classes with a Light override', () => {
  setLook('ruby')
  const c = mixV('var(--empty)', '#35d399', 0.5)
  expect(c).toMatch(/^light-dark\(#[0-9a-f]{6},#[0-9a-f]{6}\)$/)
  const [, d, l] = /\(#(\w+),#(\w+)\)/.exec(c)!
  // the Dark colour stays the attribute (drawn if a surface drops <style>); the class carries Light
  expect(paint(`<svg x="1"><rect fill="${c}"/><text class="i" fill="${c}" stroke="${c}">x</text></svg>`)).toBe(
    `<svg x="1"><style>@media (prefers-color-scheme:light){.qf${d}${l}{fill:#${l}}.qs${d}${l}{stroke:#${l}}}</style>` +
    `<rect fill="#${d}" class="qf${d}${l}"/><text class="i qf${d}${l} qs${d}${l}" fill="#${d}" stroke="#${d}">x</text></svg>`)
  expect(paint('<svg><rect fill="#fff"/></svg>')).toBe('<svg><rect fill="#fff"/></svg>')
  // a legend key holds its own two colours
  const sw = swatchSvg('var(--m-fable)')
  expect(sw).toContain('#f0c45e')
  expect(sw).toContain('fill="#f0c45e"')
  expect(sw).toMatch(/prefers-color-scheme:light\)\{\.qff0c45ef0bc31\{fill:#f0bc31\}/)
  setLook('onyx')
})

test('the manual pane draws the whole manual', async ($, on) => {
  seed(on, viewOf(12, 30, { check: CHECK, session: SESSION }))
  on('store.get', () => ({ value: [] }))
  const ui = await $.ui.mount({ plugin: 'manapool', component: 'Pane', requestId: 'manapool', surface: 'desktop',
    props: { title: 'Mana Pool', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
  const all = JSON.stringify(await ui.findAll({} as any))
  expect(all).toContain('# Mana Pool: user manual')
  expect(all).toContain('/manapool history')
  await ui.unmount()
})

test('the manual shows the model weights measured on windows', async ($, on) => {
  // _fit as scan.py 0.8.0 left it on real data (2026-12-01), trimmed to three models
  const fit = {
    source: 'fit-windows', ticks: 20, K: [1, 1, 1, 1], windows: 82, anchor: 'opus', kept: 1933,
    per1: { units: 958000, lo: 936000, hi: 980000 },
    MM: { mythos: 2.611, fable: 2.506, opus: 1, sonnet: 1.471, haiku: 1 },
    model_windows: { mythos: 3, fable: 25, opus: 76, sonnet: 8, haiku: 0 },
    measured: {
      fable: { x: 2.51, windows: 25, used: 2.506, trust: 1, lo: 2.4, hi: 2.619 },
      opus: { x: 1, windows: 76, used: 1, trust: 1, lo: 1, hi: 1 },
      mythos: { x: 2.737, windows: 3, used: 2.611, trust: 0.95, lo: 2.036, hi: 3.345 },
    },
  }
  seed(on, viewOf(12, 30, { check: CHECK, session: SESSION, fit }))
  on('store.get', () => ({ value: [] }))
  const ui = await $.ui.mount({ plugin: 'manapool', component: 'Pane', requestId: 'manapool', surface: 'desktop',
    props: { title: 'Mana Pool', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
  const all = JSON.stringify(await ui.findAll({} as any))
  expect(all).toContain('| Model | Measured | Windows | Used | 90% range |')
  expect(all).toContain('| Fable | 2.51x | 25 | 2.51x | 2.40x to 2.62x |')
  expect(all).toContain('| Mythos | 2.74x | 3 | 2.61x | 2.04x to 3.35x |')
  expect(all).toContain('| Haiku | - | 0 | 1.00x | needs 2 windows |')
  expect(all).toContain('| Opus | Reference | 76 | 1.00x | - |')
  expect(all).toContain('1% of 5H ≈ **$1.92** of Opus work at API prices (958k units; 90% range 936k to 980k).')
  expect(all).toContain('82 windows measured.')
  await ui.unmount()
})

// Data status: the accuracy check from scan.py plus what the numbers rest on.
const SEC = Math.floor(NOW / 1000)
const STATUS_SAMPLES = [
  { at: SEC - 30 * 86400, kind: 'five_hour', pct: 3 },
  { at: SEC - 120, kind: 'five_hour', pct: 4 },
  { at: SEC - 600, kind: 'seven_day', pct: 41 },
]
const statusFit = (score: Record<string, unknown>) => ({
  source: 'fit-windows', ticks: 20, K: [1, 1, 1, 1], windows: 101, anchor: 'opus', kept: 2420,
  MM: { mythos: 2.5, fable: 2.4, opus: 1, sonnet: 1.5, haiku: 1 }, model_windows: {},
  span: [SEC - 33 * 86400, SEC - 3600], score,
})

test('the manual shows Data status with the accuracy check', async ($, on) => {
  const fit = statusFit({ level: 'high', n: 30, need: 10, of: 30, miss: 0.0688, list: 0.3253, better: 28 })
  const history = { full: true, from: '2026-09-08', days: { '2026-11-01': { m: {}, p: {}, h: [], r: 0, n: 0 }, '2026-12-08': { m: {}, p: {}, h: [], r: 0, n: 0 } } }
  seed(on, viewOf(12, 30, { check: CHECK, session: SESSION, fit, samples: STATUS_SAMPLES, history, unpriced: { 'claude-mythos-preview': 12 }, unreadable: 3 }))
  on('store.get', () => ({ value: [] }))
  const ui = await $.ui.mount({ plugin: 'manapool', component: 'Pane', requestId: 'manapool', surface: 'desktop',
    props: { title: 'Mana Pool', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
  const all = JSON.stringify(await ui.findAll({} as any))
  expect(all).toContain('## Data status')
  expect(all).toContain('| Accuracy | **High** |')
  expect(all).toContain('| Average miss | 6.9% |')
  expect(all).toContain('| Without weights | 32.5% |')
  expect(all).toContain('| Better in | 28 of 30 windows |')
  expect(all).toMatch(/\| Last reading \| (Today|\w{3} \d+) at \d+:\d\d [AP]M \(2m ago\) \|/)
  expect(all).toMatch(/\| Weights from \| 101 windows, \w{3} \d+ to \w{3} \d+ \|/)
  expect(all).toContain('| History | Sep 8 to Dec 8 |')
  expect(all).toContain('| Unpriced models | claude-mythos-preview, 12 calls (last 29 days) |')
  expect(all).toContain('| Unreadable replies | 3 (last 29 days) |')
  // listed once, in Data status: the old "Not priced" line is gone
  expect(all).not.toContain('**Not priced:**')
  // Data status sits just before the weights it vouches for
  expect(all.indexOf('## Data status')).toBeLessThan(all.indexOf('## Model cost on this meter'))
  await ui.unmount()
})

test('Data status: learning, same as list, low and no 5H meter', () => {
  const base = viewOf(12, 30, { samples: STATUS_SAMPLES }) as any
  const at = (score: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    dataStatus({ ...base, fit: statusFit(score), ...extra }, NOW).join('\n')
  // too few windows scored: no figures yet
  const learning = at({ level: 'learning', n: 4, need: 10, of: 30, miss: 0.08, list: 0.3, better: 3 })
  expect(learning).toContain('| Accuracy | **Learning** (4 of 10 windows) |')
  expect(learning).not.toContain('Average miss')
  // every weight 1.0x: one forecast, so one figure and no comparison
  const list = at({ level: 'list', n: 30, need: 10, of: 30, miss: 0.074, list: 0.074, better: 0 })
  expect(list).toContain('| Accuracy | **Same as list prices** (one model) |')
  expect(list).toContain('| Average miss | 7.4% |')
  expect(list).not.toContain('Without weights')
  // weights no better than list prices: said plainly
  const low = at({ level: 'low', n: 30, need: 10, of: 30, miss: 0.142, list: 0.129, better: 11 })
  expect(low).toContain('| Accuracy | **Low** |')
  expect(low).toContain('| Better in | 11 of 30 windows |')
  expect(low).toContain('| Unpriced models | None (last 29 days) |')
  expect(low).toContain('| Unreadable replies | None (last 29 days) |')
  // only 7D readings: no 5H meter, so no weights and no accuracy check
  const none = at({ level: 'none', n: 0, need: 10, of: 30 }, { samples: [{ at: SEC - 120, kind: 'seven_day', pct: 41 }] })
  expect(none).toContain('| Accuracy | **No 5H meter** |')
  expect(none).toMatch(/\| Last reading \| .* \(7D, 2m ago\) \|/)
  expect(none).toContain('(7D only)')
  expect(none).toContain('| Weights from | Needs 5H readings |')
  expect(none).not.toContain('Average miss: the last')
  // no readings at all yet: a fresh install as scan.py reports it, and an older scan with no score
  for (const fit of [{ score: { level: 'learning', n: 0, need: 10, of: 30 } }, undefined]) {
    const fresh = dataStatus({ ...base, samples: [], fit } as any, NOW).join('\n')
    expect(fresh).toContain('| Accuracy | **Learning** (0 of 10 windows) |')
    expect(fresh).toContain('| Last reading | None yet |')
    expect(fresh).toContain('| Weights from | None yet |')
  }
  // the quick-start view holds only the current windows' readings: all 7D
  // right after a 5H reset, which must not read as "no 5H meter"
  const reset = at({ level: 'high', n: 30, need: 10, of: 30, miss: 0.07, list: 0.3, better: 28 }, { samples: [{ at: SEC - 120, kind: 'seven_day', pct: 41 }] })
  expect(reset).toContain('| Accuracy | **High** |')
  expect(reset).not.toContain('7D only')
})

// /manapool share: the mod passes the ledger and its own versions to scan.py
// (which writes the file) and answers with what's in it and where to post it.
test('/manapool share writes the file and says nothing was sent', async ($, on) => {
  const argvs: string[][] = []
  let stdin = ''
  on('process.run', (_: unknown, e: any) => {
    const argv = [...(e.argv ?? [])] as string[]
    argvs.push(argv)
    if (argv.includes('-c')) return { value: { exitCode: 0, stdout: '3', stderr: '' } } as any
    if (argv.some(a => a.startsWith('--share='))) {
      stdin = String(e.init?.stdin ?? '')
      return { value: { exitCode: 0, stdout: JSON.stringify({ shared: '/Users/u/Documents/Mana Pool/manapool-share.json', windows: 87, first: '2026-W45', last: '2026-W49' }), stderr: '' } } as any
    }
    return { value: { exitCode: 0, stdout: JSON.stringify({ _samples: [], _check: null }), stderr: '' } } as any
  })
  on('command.register', () => ({ value: { command: 'manapool' } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'test-session' }))
  on('session.usage', () => ({ value: { rateLimits: [{ kind: 'five_hour', percentUsed: 12, resetsAt: iso(NOW + 2 * 3600e3) }] } }) as any)
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.version', () => ({ value: { version: '2.1.333', base: '2.1.333', builtAt: '' } }) as any)
  on('fs.read', () => ({ value: '{"version":"9.9.9"}' }))
  on('store.get', (_: unknown, e: any) => ({ value: e?.key === 'ledger' ? [{ kind: 'five_hour', start: 1 }] : undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.keys', () => ({ value: [] }))
  on('clock.now', () => ({ value: Date.now() }))
  on('clock.sleep', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('state.set', () => ({ value: { isSet: true, version: 2 } }))
  seed(on, viewOf(12, 30, { fit: { source: 'fit-windows', ticks: 0, K: [1, 1, 1, 1], MM: { fable: 2.5, opus: 1 } } }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as any)
  await wait(300)
  const r: any = await ($ as any).command.run({ command: 'manapool', args: 'share' })
  const text = String(r?.text)
  // The path is in backticks, so markdown leaves a Windows path's backslashes alone.
  expect(text).toMatch(/^Saved 87 windows \(weeks 2026-W45 to 2026-W49\) to `.*manapool-share\.json`$/m)
  expect(text).toMatch(/^Nothing was sent\.$/m)
  // The form is a markdown link, so the reply draws it coloured and clickable.
  expect(text).toContain('[Share usage data](https://github.com/aegisnir/manapool/issues/new?template=share.yml) form on GitHub.')
  expect(text).toMatch(/^Anything posted there is public\.$/m)
  expect(argvs.some(a => a.includes('--share=~/Documents/Mana Pool/manapool-share.json'))).toBe(true)
  const sent = JSON.parse(stdin)
  expect(sent.meta).toEqual({ manapool: '9.9.9', claudeCode: '2.1.333', weights: { fable: 2.5, opus: 1 } })
  expect(sent.ledger).toEqual([{ kind: 'five_hour', start: 1 }])
})

// Sent from the phone app (over Remote Control), /manapool history must not
// claim a pane the phone never shows: it says where the pane opened.
test('/manapool history from a phone says where it opened', () => {
  expect(historyReply('bridge')).toBe('History opened on the remote computer.  This app may not show it.')
  expect(historyReply('composer')).toBe('History opened.')
  expect(historyReply(undefined)).toBe('History opened.')
})

// The words /manapool takes show dim after its name while it's typed, as
// /runenir's colours do.
test('/manapool lists its options as the hint', async ($, on) => {
  let spec: any
  on('command.register', (_: unknown, e: any) => { spec = e; return { value: { command: 'manapool' } } })
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as any)
  expect(spec?.name).toBe('manapool')
  expect(spec?.argumentHint).toBe('history | resets | credits | theme | names | mini | full | export | share | close | test-notify')
})

test('/manapool answers with the plain-text summary', async ($, on) => {
  on('ui.open', () => ({ value: { isPlaced: true } })); on('clock.now', () => ({ value: Date.now() }))
  seed(on, viewOf(12, 30, { check: CHECK, session: SESSION }))
  const r: any = await ($ as any).command.run({ command: 'manapool', args: '' })
  const text = String(r?.text)
  expect(text).toMatch(/^5H {2}\d/m)
  expect(text).toMatch(/^7D {2}\d/m)
  expect(text).toMatch(/^Elsewhere {2}3% of 5H/m)
  expect(text).toMatch(/^Cost: /m)
  expect(text).toMatch(/^Context: /m)
})


// API-key mode: no limit meter, so the band, History, manual and /manapool
// show dollars.  `money` is what register.tsx builds from /cost; the last
// turn's cost here is Claude Code's own figure for it ($0.42).
const KEY_TURN = { t: Math.floor(NOW / 1000) - 600, u: 50000, h: 0, f: 10000, n: 1, subs: 0, out: 10, ctx: 1000, k: 'sonnet', on: { sonnet: 1 }, onf: { sonnet: 1 } }
const keyView = (extra: Record<string, unknown> = {}): any => ({
  wins: [], samples: [], updatedAt: Math.floor(NOW / 1000),
  money: { scale: 1, gap: 0.12, turns: { [String(KEY_TURN.t)]: 0.42 }, session: 4.12, today: 11.8, ttlMs: 300000 },
  session: { ...SESSION, compactionsAll: 0, turns: [KEY_TURN], turnCount: 1 },
  ...extra,
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: API key: Full shows dollars, no 5H`, async ($, on) => {
    seed(on, keyView())
    const ui = await $.ui.mount(BAND(surface))
    const all = JSON.stringify(await ui.findAll({} as any))
    expect(all).toContain('API key')
    expect(all).toContain('$4.12')
    expect(all).toContain('$0.42')
    expect(all).toMatch(/prices differ from \/cost by 12%/)
    expect(all).not.toContain('of 5H')
    expect(all).not.toContain('Waiting for the first reply')
    await ui.unmount()
  })
  test(`${surface}: API key: Mini shows the session cost`, async ($, on) => {
    seed(on, keyView(), 'mini')
    const ui = await $.ui.mount(BAND(surface))
    const all = JSON.stringify(await ui.findAll({} as any))
    expect(all).toContain('$4.12')
    expect(all).not.toContain('of 5H')
    await ui.unmount()
  })
}

test('API key: History shows Today and 7 days in dollars, no pace charts', async ($, on) => {
  const d = new Date(), key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  // 500,000 list units is $1.00; elsewhere (e) is a subscription figure and is dropped
  // Whole days are scaled by `day` (1.5: /cost's side calls), so $1.50.
  const days = { [key]: { m: { opus: 500000 }, p: { x: 500000 }, h: Array(24).fill(0), r: 0, n: 1, e: 900000 } }
  const view = keyView({ history: { full: true, days } })
  view.money = { ...view.money, day: 1.5, today: 0.5 }
  const ui = await openHistory($, on, view)
  const all = JSON.stringify(await ui.findAll({} as any))
  expect(all).toMatch(/Today ~\$1\.50/)
  expect(all).toMatch(/7 days ~\$1\.50/)
  expect(all).not.toContain('7D used')
  expect(all).not.toContain('5H windows')
  expect(all).not.toMatch(/Elsewhere/)
  await ui.unmount()
})

// The live test: Today showed $0.05 under a $0.07 session (/cost counts
// side calls the transcript never has).  Today is never below the session,
// and the 7 days never below Today.
test('API key: History Today is never below this session', async ($, on) => {
  const d = new Date(), key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const view = keyView({ history: { full: true, days: { [key]: { m: { opus: 25000 }, p: { x: 25000 }, h: Array(24).fill(0), r: 0, n: 1 } } } })
  view.money = { ...view.money, day: 1, today: 0.07 }
  const ui = await openHistory($, on, view)
  const all = JSON.stringify(await ui.findAll({} as any))
  expect(all).toMatch(/Today ~\$0\.07/)
  expect(all).toMatch(/7 days ~\$0\.07/)
  await ui.unmount()
})

test('API key: the manual explains the dollar figures', async ($, on) => {
  seed(on, keyView())
  on('store.get', () => ({ value: [] }))
  const ui = await $.ui.mount({ plugin: 'manapool', component: 'Pane', requestId: 'manapool', surface: 'desktop',
    props: { title: 'Mana Pool', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
  const all = JSON.stringify(await ui.findAll({} as any))
  expect(all).toContain('## API key')
  expect(all).not.toContain('Limit audit')
  await ui.unmount()
})

test('API key: /manapool answers with the session cost', async ($, on) => {
  on('ui.open', () => ({ value: { isPlaced: true } })); on('clock.now', () => ({ value: Date.now() }))
  seed(on, keyView())
  const r: any = await ($ as any).command.run({ command: 'manapool', args: '' })
  const text = String(r?.text)
  expect(text).toMatch(/Session ~\$4\.12/)
  expect(text).toMatch(/\$0\.42/)
  expect(text).not.toMatch(/of 5H/)
  expect(text).not.toMatch(/Waiting for the first reply/)
})

// After a reload `paid` is empty, but /cost above 0 with no reading still
// says API key: the band stays in dollars instead of waiting again.
test('API key: a reload stays in dollars', async ($, on) => {
  const views: any[] = []
  on('process.run', (_: unknown, e: any) => {
    const argv = [...(e.argv ?? [])] as string[]
    if (argv.includes('-c')) return { value: { exitCode: 0, stdout: '3', stderr: '' } } as any
    return { value: { exitCode: 0, stdout: JSON.stringify({ _samples: [], _check: null, _session: SESSION }), stderr: '' } } as any
  })
  on('command.register', () => ({ value: { command: 'manapool' } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'test-session' }))
  on('session.usage', () => ({ value: { startedAt: Date.now() - 600e3, rateLimits: [], cost: { usd: 0.07 } } }) as any)
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('fs.read', () => ({ value: '{"version":"0.0.0"}' }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.keys', () => ({ value: [] }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.now', () => ({ value: Date.now() }))
  on('clock.sleep', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('state.set', (_: unknown, e: any) => {
    if (e.key === 'view') views.push(e.value?.value)
    return { value: { isSet: true, version: 2 } }
  })
  seed(on, { wins: [], samples: [], updatedAt: 0 })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as any)
  await wait(400)
  const written = views.filter(Boolean)
  expect(written.some(v => v.money?.session === 0.07)).toBe(true)
  expect(written.some(v => /Waiting for the first reply/.test(String(v.error)))).toBe(false)
})

// A subscription session resumed after a restart: /cost above 0 and no
// reading until its first reply, like an API key after a reload.  A 7D
// window saved from a subscription reading is still running, so it waits
// for the reply instead of drawing dollars (and handing them to History).
test('subscription: a resumed session waits for its reading, no dollars', async ($, on) => {
  const views: any[] = [], hists: any[] = []
  on('process.run', (_: unknown, e: any) => {
    const argv = [...(e.argv ?? [])] as string[]
    if (argv.includes('-c')) return { value: { exitCode: 0, stdout: '3', stderr: '' } } as any
    return { value: { exitCode: 0, stdout: JSON.stringify({ _samples: [], _check: null, _session: SESSION }), stderr: '' } } as any
  })
  on('command.register', () => ({ value: { command: 'manapool' } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'test-session' }))
  on('session.usage', () => ({ value: { startedAt: Date.now() - 600e3, rateLimits: [], cost: { usd: 0.07 } } }) as any)
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('fs.read', () => ({ value: '{"version":"0.0.0"}' }))
  const saved = { wins: [{ kind: 'seven_day', pct: 20, resetsAt: iso(NOW + 3 * 86400e3), tokens: {} }], samples: [], updatedAt: 0 }
  on('store.get', (_: unknown, e: any) => ({ value: e?.key === 'last' ? saved : undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.keys', () => ({ value: [] }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.now', () => ({ value: Date.now() }))
  on('clock.sleep', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('state.set', (_: unknown, e: any) => {
    if (e.key === 'view') views.push(e.value?.value)
    if (e.key === 'hist') hists.push(e.value?.value)
    return { value: { isSet: true, version: 2 } }
  })
  seed(on, { wins: [], samples: [], updatedAt: 0 })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as any)
  await wait(400)
  expect(views.filter(Boolean).some(v => v.money)).toBe(false)
  expect(hists.filter(Boolean).some(v => v.money)).toBe(false)
  expect(views.filter(Boolean).some(v => /Waiting for the first reply/.test(String(v.error)))).toBe(true)
})

// API-key mode end to end: no reading and nothing paid says "Waiting for
// the first reply"; a turn that /cost charged switches to dollars, with the scan run at
// list prices and that turn's cost paired to the scan's turn; a reading
// (a subscription) switches back to the meter.
test('API key: detection, pairing and the switch back to the meter', async ($, on) => {
  const views: any[] = [], scans: string[][] = []
  let usd = 0, limits: any[] = [], startAt = Date.now()
  const began = Date.now()
  on('process.run', (_: unknown, e: any) => {
    const argv = [...(e.argv ?? [])] as string[]
    if (argv.includes('-c')) return { value: { exitCode: 0, stdout: '3', stderr: '' } } as any
    scans.push(argv)
    const turn = { ...KEY_TURN, t: Math.round(startAt / 1000) }
    // since5h: this session's transcript at list price, 50,000 units = $0.10
    const out = { _samples: [], _check: null, _session: { ...SESSION, since5h: { ...SESSION.since5h, units: 50000 }, turns: [turn], turnCount: 1 } }
    return { value: { exitCode: 0, stdout: JSON.stringify(out), stderr: '' } } as any
  })
  on('command.register', () => ({ value: { command: 'manapool' } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'test-session' }))
  on('session.usage', () => ({ value: { startedAt: began, rateLimits: limits, cost: { usd }, promptCache: { isWarm: true, ttl: '5m' } } }) as any)
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('fs.read', () => ({ value: '{"version":"0.0.0"}' }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.keys', () => ({ value: [] }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.now', () => ({ value: Date.now() }))
  on('clock.sleep', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('state.set', (_: unknown, e: any) => {
    if (e.key === 'view') views.push(e.value?.value)
    return { value: { isSet: true, version: 2 } }
  })
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId ?? 'k' }))
  on('turn.complete', () => ({ text: '' }))
  on('ui.toast', () => ({ value: undefined }))
  seed(on, { wins: [], samples: [], updatedAt: 0 })
  // (the seeded state.get keeps answering the seeded view, so other writes
  // repeat it: each phase looks at what was written during that phase)
  const since = (n: number) => views.slice(n).filter(Boolean)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as any)
  await wait(400)
  expect(since(0).some(v => /Waiting for the first reply/.test(String(v.error)))).toBe(true)
  expect(since(0).some(v => v.money)).toBe(false)

  // one paid turn: /cost goes from $0 to $0.12
  let mark = views.length
  startAt = Date.now()
  await ($ as any).turn.start({ turnId: 'k1', text: 'hi' })
  usd = 0.12
  await ($ as any).turn.complete({ turnId: 'k1', text: '', answer: '', reason: 'answer' })
  await wait(400)
  expect(scans.at(-1)).toContain('--list')
  const paidView = since(mark).find(v => v.money)
  expect(paidView?.wins).toEqual([])
  expect(paidView?.error).toBeFalsy()
  expect(paidView?.money?.session).toBe(0.12)
  expect(paidView?.money?.ttlMs).toBe(300000)
  expect(Math.abs((paidView?.money?.turns[String(Math.round(startAt / 1000))] ?? 0) - 0.12) < 1e-9).toBe(true)
  // counted from this process's start, as /cost is
  expect(scans.at(-1)).toContain(`--since5h=${began / 1000}`)
  // whole days: /cost $0.12 over the transcript's $0.10 = 1.2
  expect(Math.abs((paidView?.money?.day ?? 0) - 1.2) < 1e-9).toBe(true)
  // no history yet, so Today is the session itself, never less
  expect(paidView?.money?.today).toBe(0.12)

  // a reading arrives: back to the meter, no dollars
  mark = views.length
  limits = [{ kind: 'five_hour', percentUsed: 12, resetsAt: iso(NOW + 2 * 3600e3) }]
  await ($ as any).turn.start({ turnId: 'k2', text: 'hi' })
  await ($ as any).turn.complete({ turnId: 'k2', text: '', answer: '', reason: 'answer' })
  await wait(400)
  expect(scans.at(-1)).not.toContain('--list')
  expect(since(mark).some(v => v.wins?.length === 1)).toBe(true)
  expect(since(mark).some(v => v.money)).toBe(false)
})

// ---------------- History drill-down and Hide Names ----------------
const dayKeyOf = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const TODAY = dayKeyOf(NOW)
const YESTERDAY = dayKeyOf(+dayBack(1))
const R7 = iso(NOW + 3 * 86400e3)
// A 7D reading: 100,000 list units bought 10%, so 10,000 units per 1%.  Fable
// weighs 2x.  Today: three projects; yesterday: work, but its logs are gone.
const drillView = () => viewOf(12, 10, {
  wins: [{ kind: 'seven_day', pct: 10, resetsAt: R7, tokens: { ...tok, units: 100000, listUnits: 100000 } }],
  samples: [{ at: NOW / 1000 - 600, kind: 'seven_day', pct: 10, lu: 100000, resetsAt: R7 }],
  fit: { source: 'fit-windows', ticks: 0, K: [1, 1, 1, 1], MM: { fable: 2, opus: 1 }, model_windows: {} },
  history: { full: true, days: {
    [TODAY]: { m: { opus: 30000, fable: 5000 }, p: { 'secret-client': 30000, 'acme-internal': 5000 }, h: Array(24).fill(0), r: 0, n: 3 },
    [YESTERDAY]: { m: { opus: 8000 }, p: { 'secret-client': 8000 }, h: Array(24).fill(0), r: 0, n: 1 },
  } },
})
const t0 = Math.floor(NOW / 1000) - 3600
// scan.py --sessions rows: [id, day, project, first, last, calls, turns, {model: list units}, re-reading]
const drillRows = (): any[] => [
  ['s-big', TODAY, 'secret-client', t0, t0 + 1800, 40, 12, { opus: 20000 }, 9000],
  ['s-fab', TODAY, 'acme-internal', t0 + 60, t0 + 600, 5, 2, { fable: 5000 }, 0],
  ['s-small', TODAY, 'secret-client', t0 + 120, t0 + 125, 1, 1, { opus: 10000 }, 0],
]
const sessOf = (rows: any[], range = 7) => ({ from: dayKeyOf(+dayBack(range - 1)), to: TODAY, at: NOW, rows })
const svgText = async (ui: any) => ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.source ?? x.source ?? '') + ' ' + String(x.props?.alt ?? '')).join('\n')

test('Hide Names: Projects shows Project 1, 2 by work, never the names', async ($, on) => {
  const ui = await openHistory($, on, drillView(), 7, [], { hideNames: ['names-1', true], hview: ['hview-1', 'activity'] })
  const all = (await svgText(ui)) + (await words(ui))
  expect(all).toContain('Project 1')
  expect(all).toContain('Project 2')
  expect(all).not.toContain('secret-client')
  expect(all).not.toContain('acme-internal')
  // the switch says it is on
  expect(all).toContain('Hide project names: On')
  await ui.unmount()
})

test('Hide Names off: the real names, and the drill-down pickers in Activity', async ($, on) => {
  const ui = await openHistory($, on, drillView(), 7, [], { hview: ['hview-1', 'activity'] })
  expect(await svgText(ui)).toContain('secret-client')
  const sels = (await ui.findAll({ type: 'Select' })) as any[]
  const labels = sels.map(x => (x.props?.options ?? x.options ?? []).map((o: any) => o.label).join(','))
  expect(labels.some(l => l.startsWith('Choose a Day'))).toBe(true)
  expect(labels.some(l => l.startsWith('Choose a Project') && l.includes('secret-client'))).toBe(true)
  await ui.unmount()
})

test('Drill-down: a day lists its sessions biggest first, in % of 7D, with Back and Export', async ($, on) => {
  const ui = await openHistory($, on, drillView(), 7, [], { drill: ['drill-1', { day: TODAY, project: '' }], sess: ['sess-1', sessOf(drillRows())] })
  const w = await words(ui)
  expect(w).toMatch(/3 sessions · ~4\.0% of 7D · 2 projects/)
  // s-big 20,000 units = 2.0%; s-fab 5,000 Fable at 2x = 1.0%; s-small 1.0%
  expect(w.indexOf('~2.0%')).toBeLessThan(w.indexOf('~1.0%'))
  expect(w).toContain('secret-client')
  expect(w).toContain('<1m')  // s-small: one reply
  expect(w).not.toContain('Daily')  // the charts gave way to the list
  const buttons = ((await ui.findAll({ type: 'Button' })) as any[]).map(b => String(b.props?.label ?? b.label ?? ''))
  expect(buttons).toContain('‹ History')
  expect(buttons).toContain('Export CSV')
  await ui.unmount()
})

// API-key mode: the list is in dollars (list price times the whole-day
// scale), never work units or % of 7D.
test('Drill-down in API-key mode: sessions in dollars', async ($, on) => {
  const view: any = { ...keyView(), history: (drillView() as any).history }
  view.money = { ...view.money, day: 2 }
  const ui = await openHistory($, on, view, 7, [], { drill: ['drill-1', { day: TODAY, project: '' }], sess: ['sess-1', sessOf(drillRows())] })
  const w = await words(ui)
  // 35,000 list units = $0.07, times 2; s-big 20,000 = $0.08
  expect(w).toMatch(/3 sessions · ~\$0\.14 · 2 projects/)
  expect(w).toContain('~$0.08')
  expect(w).not.toContain('work units')
  expect(w).not.toContain('of 7D')
  await ui.unmount()
})

test('Drill-down with Hide Names: the list and its pickers use the same numbers as Projects', async ($, on) => {
  const ui = await openHistory($, on, drillView(), 7, [], {
    drill: ['drill-1', { day: TODAY, project: '' }], sess: ['sess-1', sessOf(drillRows())], hideNames: ['names-1', true] })
  const w = await words(ui)
  const opts = ((await ui.findAll({ type: 'Select' })) as any[]).flatMap(x => (x.props?.options ?? x.options ?? []).map((o: any) => o.label)).join(',')
  expect(w + opts).not.toContain('secret-client')
  expect(w).toContain('Project 1')  // secret-client: the most work in the range
  expect(opts).toContain('Project 2')
  await ui.unmount()
})

test('Drill-down: a day with work but no logs left says so', async ($, on) => {
  const ui = await openHistory($, on, drillView(), 7, [], { drill: ['drill-1', { day: YESTERDAY, project: '' }], sess: ['sess-1', sessOf(drillRows())] })
  expect(await words(ui)).toMatch(/deleted this day.s logs/)
  await ui.unmount()
})

test('Drill-down: a quiet day says No sessions', async ($, on) => {
  const ui = await openHistory($, on, drillView(), 7, [], { drill: ['drill-1', { day: dayKeyOf(+dayBack(3)), project: '' }], sess: ['sess-1', sessOf(drillRows())] })
  expect(await words(ui)).toMatch(/No sessions\./)
  await ui.unmount()
})

test('Drill-down: a busy day draws 25 rows and counts the rest', async ($, on) => {
  const many = Array.from({ length: 160 }, (_, i) => [`s${i}`, TODAY, `p${i % 7}`, t0 + i, t0 + i + 300, 2, 1, { opus: 100 + i }, 0])
  const ui = await openHistory($, on, drillView(), 7, [], { drill: ['drill-1', { day: TODAY, project: '' }], sess: ['sess-1', sessOf(many)] })
  const w = await words(ui)
  expect(w).toContain(`${160 - DRILL_ROWS} more, smaller.  All in the export.`)
  expect(w).toMatch(/160 sessions/)
  await ui.unmount()
})

test('Drill-down: a project over the range adds up each session across days', async ($, on) => {
  const rows = [...drillRows(), ['s-big', YESTERDAY, 'secret-client', t0 - 86400, t0 - 86000, 3, 1, { opus: 8000 }, 0]]
  const ui = await openHistory($, on, drillView(), 7, [], { drill: ['drill-1', { day: '', project: 'secret-client' }], sess: ['sess-1', sessOf(rows)] })
  const w = await words(ui)
  expect(w).toMatch(/2 sessions · ~3\.8% of 7D · 7 days/)  // 20,000 + 8,000 + 10,000 units
  expect(w).toContain('~2.8%')  // s-big over both days
  expect(w).toContain('13')     // its turns: 12 + 1
  await ui.unmount()
})

// The list's rows are measured as the Daily bars are: a day's sessions add
// up to its bar, at the same weights.  The export holds every row and
// follows Hide Names.
test('Drill-down rows add up to the Daily bar, and the export follows Hide Names', () => {
  const v: any = drillView()
  const hv = historyView(v, [], 7, null, NOW, 424, true)
  const scale = { keys: Object.keys(hv.dayWork), per7: hv.per7, weight: (m: string) => hv.weights[m] ?? 1, dayWork: hv.dayWork, name: (p: string) => hv.alias[p] ?? p }
  const list = drillList(drillRows() as any, scale, TODAY, '')
  expect(Math.abs(list.units - hv.dayWork[TODAY]!)).toBeLessThan(1e-6)
  expect(list.gone).toEqual([])
  const all = drillList(drillRows() as any, scale, '', '')
  expect(all.gone).toEqual([YESTERDAY])
  const csv = drillCsv(all, scale)
  expect(csv.rows.length).toBe(3)
  expect(JSON.stringify(csv)).not.toContain('secret-client')
  expect(csv.rows[0]![1]).toBe('Project 1')
  expect(csv.header[0]).toBe('session')
})

// What a session's work went on (scan.py --sessions "parts"): six shares
// that add up to 1, re-reading beside them, and the start-up's optional
// parts as shares of the session's work.  In the export they are the nine
// columns before voice_call, in percent, blank for a session the scan gave
// no parts for.
test('A session\'s parts become shares, and the last columns of the export', () => {
  const parts = { sub: 500, out: 100, th: 50, su: [40, 160], cv: [30, 20], tr: [60, 40], sup: [0.5, 0.1, 0.05] } as any
  const ps = partShares(parts)!
  expect(Math.abs(ps.subagents + ps.writing + ps.thinking + ps.startup + ps.conversation + ps.tools - 1)).toBeLessThan(1e-9)
  expect(Math.abs(ps.subagents - 0.5)).toBeLessThan(1e-9)       // 500 of 1,000
  expect(Math.abs(ps.startup - 0.2)).toBeLessThan(1e-9)         // 40 + 160
  expect(Math.abs(ps.reread - 0.13)).toBeLessThan(1e-9)         // 40 + 30 + 60 from the cache
  expect(Math.abs(ps.mcp! - 0.1)).toBeLessThan(1e-9)             // half of the start-up's 20%
  expect(partShares({ ...parts, sup: undefined })!.mcp).toBe(null)
  expect(partShares(undefined)).toBe(null)
  expect(partShares({ sub: 0, out: 0, th: 0, su: [0, 0], cv: [0, 0], tr: [0, 0] })).toBe(null)

  const v: any = drillView()
  const hv = historyView(v, [], 7, null, NOW, 424, true)
  const scale = { keys: Object.keys(hv.dayWork), per7: hv.per7, weight: (m: string) => hv.weights[m] ?? 1, dayWork: hv.dayWork, name: (p: string) => hv.alias[p] ?? p }
  const all = drillList(drillRows() as any, scale, '', '')
  const first = all.lines[0]!.sid
  const csv = drillCsv(all, scale, new Map(), { [first]: parts })
  expect(csv.header.slice(-10, -1)).toEqual(['subagents_pct', 'writing_pct', 'thinking_pct', 'startup_pct', 'conversation_pct', 'tool_results_pct', 'startup_mcp_pct', 'startup_skills_pct', 'startup_claude_md_pct'])
  expect(csv.rows.every(r => r.length === csv.header.length)).toBe(true)
  expect(csv.rows[0]!.slice(-10, -1)).toEqual([50, 10, 5, 20, 5, 10, 10, 2, 1])
  expect(csv.rows[1]!.slice(-10, -1)).toEqual(['', '', '', '', '', '', '', '', ''])
  // the columns an older export had stay where they were
  expect(csv.header.indexOf('main_cause')).toBe(drillCsv(all, scale).header.indexOf('main_cause'))
})

// A voice call beside a session (scan.py --sessions "voice"): "Voice call"
// under its row, nowhere else, and 1 in the export's last column.
test('Drill-down: a session a voice call ran beside is tagged, in the list and the export', async ($, on) => {
  const ui = await openHistory($, on, drillView(), 7, [], { drill: ['drill-1', { day: TODAY, project: '' }], sess: ['sess-1', { ...sessOf(drillRows()), voice: ['s-fab'] }] })
  const w = await words(ui)
  expect(w.split('Voice call').length - 1).toBe(1)
  // under s-fab's row (Fable), after s-big's (the biggest, listed first)
  expect(w.indexOf('Voice call')).toBeGreaterThan(w.indexOf('Fable'))
  await ui.unmount()

  const hv = historyView(drillView() as any, [], 7, null, NOW, 424, true)
  const scale = { keys: Object.keys(hv.dayWork), per7: hv.per7, weight: (m: string) => hv.weights[m] ?? 1, dayWork: hv.dayWork, name: (p: string) => hv.alias[p] ?? p }
  const all = drillList(drillRows() as any, scale, '', '')
  const csv = drillCsv(all, scale, new Map(), {}, new Set(['s-fab']))
  expect(csv.header.at(-1)).toBe('voice_call')
  expect(Object.fromEntries(csv.rows.map(r => [r[0], r.at(-1)]))).toEqual({ 's-big': 0, 's-fab': 1, 's-small': 0 })
  // without the list (an older read): every session 0
  expect(drillCsv(all, scale).rows.every(r => r.at(-1) === 0)).toBe(true)
})

// A session's subagents (scan.py --sessions "agents") as the list draws them
// under the session: biggest first by weighted work, the ten biggest, the
// rest counted with their total, and each one's share of the session.
test('A session\'s subagents: biggest first, ten rows, the rest counted', () => {
  const weight = (m: string) => (m === 'fable' ? 2 : 1)
  // twelve logs of 100..1,200 list units; the 600 one ran on Fable (2x), and one row is the session's own log
  const rows: any[] = Array.from({ length: 12 }, (_, i) => [`agent-${i}`, (i + 1) * 100, i + 1, 1000 + i, 2000 + i, i === 5 ? 'fable' : 'opus', i === 0 ? 'workflow' : 'agent'])
  rows.push(['In the session\'s own log', 50, 1, 900, 900, 'opus', 'own'])
  const a = agentList(rows, weight, 20000)!
  expect(a.lines.length).toBe(AGENT_ROWS)
  expect(a.lines.map(l => l.units).slice(0, 3)).toEqual([1200, 1200, 1100])   // 600 on Fable counts 1,200
  expect(a.lines[0]!.label).toBe('agent-5')                                   // the tie goes to the one that started first
  expect(a.count).toBe(12)                                                     // logs: the own-log row is not one
  expect(a.more).toBe(3)
  expect(a.moreUnits).toBe(100 + 200 + 50)
  expect(Math.abs(a.units - (7800 + 600 + 50))).toBeLessThan(1e-9)
  expect(Math.abs(a.share - 8450 / 20000)).toBeLessThan(1e-9)
  expect(Math.abs(a.lines[0]!.share - 0.06)).toBeLessThan(1e-9)
  expect(agentsTxt(a)).toBe('12 subagents · 42% of session')
  // names: a workflow's agent says so in front; the own log's row has its own
  const small = agentList([rows[0], rows[12]], weight, 150)!
  expect(small.lines.map(l => l.label)).toEqual(['Workflow · agent-0', 'Session log'])
  expect(agentsTxt(small)).toBe('1 subagent · 100% of session')
  expect(agentsTxt(agentList([rows[12]], weight, 5000)!)).toBe('Subagents · 1% of session')
  expect([shareTxt(0.004), shareTxt(0), shareTxt(0.256)]).toEqual(['<1%', '0%', '26%'])
  // a share never reads past the whole session, and no rows means no list
  expect(agentList([rows[11]], weight, 600)!.share).toBe(1)
  expect(agentList([], weight, 100)).toBe(null)
  expect(agentList(undefined, weight, 100)).toBe(null)
})

// A row is named by the task description beside its log; with none, or with
// Hide Names on, by the file name.  A workflow's agent keeps its prefix.
test('A session\'s subagents: named by task description, the file name when none or hidden', () => {
  const weight = () => 1
  const rows: any[] = [
    ['agent-one', 300, 1, 10, 20, 'opus', 'agent', 'Check the sample list'],
    ['agent-two', 200, 1, 11, 21, 'opus', 'agent', ''],
    ['agent-thr', 100, 1, 12, 22, 'opus', 'workflow', 'Run the sample step'],
    ['agent-fou', 50, 1, 13, 23, 'opus', 'workflow'],
    ['In the session\'s own log', 40, 1, 14, 24, 'opus', 'own', 'Not shown'],
    ['Other logs', 30, 1, 15, 25, 'opus', 'other', 'Not shown'],
  ]
  expect(agentList(rows, weight, 1000)!.lines.map(l => l.label)).toEqual([
    'Check the sample list', 'agent-two', 'Workflow · Run the sample step', 'Workflow · agent-fou', 'Session log', 'Other logs'])
  expect(agentList(rows, weight, 1000, true)!.lines.map(l => l.label)).toEqual([
    'agent-one', 'agent-two', 'Workflow · agent-thr', 'Workflow · agent-fou', 'Session log', 'Other logs'])
  // a row from an older scan, with no 8th field, still has its file name
  expect(agentList([rows[0].slice(0, 7)], weight, 1000)!.lines[0]!.label).toBe('agent-one')
})

// In the list, a session that ran subagents has a line under it that opens
// them: a click lists them under the session, biggest first, a second click
// closes them.  A session without subagents has no such line.
test('Drill-down: a click on a session\'s subagents line lists them under it', async ($, on) => {
  const sess = { ...sessOf(drillRows()), agents: { 's-big': [
    ['agent-aaa', 4000, 3, t0 + 10, t0 + 70, 'opus', 'agent'],
    ['agent-bbb', 8000, 5, t0 + 20, t0 + 400, 'opus', 'workflow'],
  ] } }
  const keep: Record<string, [string, unknown]> = { hist: ['hist-1', drillView()], range: ['range-1', 7], drill: ['drill-1', { day: TODAY, project: '' }], sess: ['sess-1', sess] }
  // A seeded value stands in only until the mod writes that key, so the click's write is read back.
  on('state.get', async (_: unknown, e: any, next: any) => {
    const r: any = await next(e)
    const k = keep[e.key]
    const ver = r?.value?.version ?? r?.version ?? 0
    return k && !ver ? { value: { value: { shape: k[0], value: k[1] }, version: 0 } } : r
  })
  on('store.get', () => ({ value: [] }))
  const ui: any = await $.ui.mount({ plugin: 'manapool', component: 'Pane', requestId: 'manapool-history', surface: 'desktop',
    props: { title: 'Mana Pool History', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
  const labels = async () => ((await ui.findAll({ type: 'Button' })) as any[]).map(b => String(b.props?.label ?? b.label ?? ''))
  // closed: one line under s-big (12,000 of its 20,000 units), none under the others
  expect((await labels()).filter(l => l.includes('of session'))).toEqual(['▸ 2 subagents · 60% of session'])
  expect(await words(ui)).not.toContain('agent-aaa')
  await ui.press({ key: 'agents-s-big' })
  expect(await labels()).toContain('▾ 2 subagents · 60% of session')
  const w = await words(ui)
  expect(w).toContain('Subagent')
  expect(w).toContain('Workflow · agent-bbb')
  expect(w.indexOf('Workflow · agent-bbb')).toBeLessThan(w.indexOf('agent-aaa'))  // biggest first
  expect(w).toContain('40%')
  expect(w).toContain('20%')
  expect(w).toContain('~0.8%')  // 8,000 units, as the session's own 20,000 reads ~2.0%
  await ui.press({ key: 'agents-s-big' })
  expect(await words(ui)).not.toContain('agent-aaa')
  expect(await labels()).toContain('▸ 2 subagents · 60% of session')
  await ui.unmount()
})

// The Sessions list names a subagent by its task description and keeps its
// Start column; Hide Names shows the file names instead, the description
// nowhere (not in a word, an image, or a button).
const DESC_A = 'Check the sample list', DESC_B = 'Run the sample step'
for (const hidden of [false, true]) {
  test(`Drill-down: subagents are named by description${hidden ? ', file names with Hide Names on' : ''}`, async ($, on) => {
    const sess = { ...sessOf(drillRows()), agents: { 's-big': [
      ['agent-aaa', 4000, 3, t0 + 10, t0 + 70, 'opus', 'agent', DESC_A],
      ['agent-bbb', 8000, 5, t0 + 20, t0 + 400, 'opus', 'workflow', DESC_B],
    ] } }
    const keep: Record<string, [string, unknown]> = { hist: ['hist-1', drillView()], range: ['range-1', 7], drill: ['drill-1', { day: TODAY, project: '', open: 's-big' }], sess: ['sess-1', sess] }
    if (hidden) keep.hideNames = ['names-1', true]
    on('state.get', async (_: unknown, e: any, next: any) => {
      const r: any = await next(e)
      const k = keep[e.key]
      const ver = r?.value?.version ?? r?.version ?? 0
      return k && !ver ? { value: { value: { shape: k[0], value: k[1] }, version: 0 } } : r
    })
    on('store.get', () => ({ value: [] }))
    const ui: any = await $.ui.mount({ plugin: 'manapool', component: 'Pane', requestId: 'manapool-history', surface: 'desktop',
      props: { title: 'Mana Pool History', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
    const w = await words(ui)
    const cells = ((await ui.findAll({ type: 'Text' })) as any[]).map(t => t.text)
    expect(cells).toContain('Start')   // the Sessions list keeps its Start column
    if (hidden) {
      const buttons = ((await ui.findAll({ type: 'Button' })) as any[]).map(b => String(b.props?.label ?? b.label ?? '')).join('\n')
      const all = w + '\n' + buttons + '\n' + (await svgText(ui))
      for (const d of [DESC_A, DESC_B]) expect(all).not.toContain(d)
      expect(w).toContain('agent-aaa')
      expect(w).toContain('Workflow · agent-bbb')
    } else {
      expect(w).toContain(DESC_A)
      expect(w).toContain(`Workflow · ${DESC_B}`)
      expect(w).not.toContain('agent-aaa')
    }
    await ui.unmount()
  })
}

test('/manapool names hide and show set Hide Names', async ($, on) => {
  on('clock.now', () => ({ value: Date.now() }))
  let saved: unknown
  on('store.set', (_: unknown, e: any) => { if (e?.key === 'hideNames') saved = e.value; return { value: undefined } })
  let r: any = await ($ as any).command.run({ command: 'manapool', args: 'names hide' })
  expect(String(r?.text)).toBe('Project names in History: Hidden (Project 1, 2...)')
  expect(saved).toBe(true)
  r = await ($ as any).command.run({ command: 'manapool', args: 'names show' })
  expect(String(r?.text)).toBe('Project names in History: Shown')
  expect(saved).toBe(false)
  r = await ($ as any).command.run({ command: 'manapool', args: 'names maybe' })
  expect(String(r?.text)).toMatch(/^No option "maybe"/)
})

// The app refuses the whole pane over a Select with more than 64 options.  At
// 90D with work every day (and 80 projects) the menus keep 64, and an old day
// or small project already picked stays in them.
const busy90 = () => {
  const days: Record<string, unknown> = {}, rows: any[] = []
  for (let d = 0; d < 90; d++) {
    const k = dayKeyOf(+dayBack(d)), p = `proj-${d % 80}`
    days[k] = { m: { opus: 1000 - d * 10 }, p: { [p]: 1000 - d * 10 }, h: Array(24).fill(0), r: 0, n: 1 }
    rows.push([`s-${d}`, k, p, t0 - d * 86400, t0 - d * 86400 + 60, 1, 1, { opus: 1000 - d * 10 }, 0])
  }
  return { view: { ...drillView(), history: { full: true, days } }, rows }
}
const oldDay = dayKeyOf(+dayBack(85)), oldMonth = oldDay.slice(0, 7)
const options = (s: any) => (s.props?.options ?? s.options) as { value: string; label: string }[]
const menus = async (ui: any) => Object.fromEntries(((await ui.findAll({ type: 'Select' })) as any[]).map(s => [s.props?.label ?? s.label, s]))
for (const drill of [null, { day: oldDay, project: 'proj-79' }, { day: '', month: oldMonth, project: '' }]) {
  test(`Drill-down at 90D${drill ? (drill.day ? ', an old day picked' : ', a month picked') : ''}: every menu stays within 64 options`, async ($, on) => {
    const { view, rows } = busy90()
    const ui = await openHistory($, on, view, 90, [], { ...(drill ? { drill: ['drill-1', drill] } : {}), sess: ['sess-1', sessOf(rows, 90)] })
    const sels = (await ui.findAll({ type: 'Select' })) as any[]
    for (const s of sels) expect(options(s).length).toBeLessThanOrEqual(64)
    if (drill) {
      const vals = sels.map(s => options(s).map(o => o.value))
      expect(vals.some(v => v.includes(oldMonth))).toBe(true)
      if (drill.day) expect(vals.some(v => v.includes(oldDay))).toBe(true)
      if (drill.project) expect(vals.some(v => v.includes('proj-79'))).toBe(true)
    }
    await ui.unmount()
  })
}

// Month, then Day (90D): under Daily, the last 30 days then each older month;
// in the list, a Month menu, then that month's days.
test('Drill-down at 90D: Choose a Day lists the last 30 days, then older months', async ($, on) => {
  const { view, rows } = busy90()
  const ui = await openHistory($, on, view, 90, [], { sess: ['sess-1', sessOf(rows, 90)] })
  const day = options((await ui.findAll({ type: 'Select' }) as any[]).find(s => options(s)[0]?.label === 'Choose a Day'))
  const days = day.filter(o => o.value.length === 10), months = day.filter(o => o.value.length === 7)
  expect(days.length).toBe(30)
  expect(days[0]!.value).toBe(TODAY)
  expect(months.map(o => o.value)).toContain(oldMonth)
  expect(months[0]!.label).toMatch(/^[A-Z][a-z]+$/) // "October", a month's name
  // no month listed whose days are all in the last 30
  expect(months.map(o => o.value)).not.toContain(TODAY.slice(0, 7))
  await ui.unmount()
})

test('Drill-down at 90D: a month lists its sessions, with Month and Day menus', async ($, on) => {
  const { view, rows } = busy90()
  const ui = await openHistory($, on, view, 90, [], { drill: ['drill-1', { day: '', month: oldMonth, project: '' }], sess: ['sess-1', sessOf(rows, 90)] })
  const m = await menus(ui)
  expect(m.Month.props?.value ?? m.Month.value).toBe(oldMonth)
  expect(options(m.Month)[0]!.label).toBe('All 90 Days')
  const dayVals = options(m.Day).map(o => o.value)
  expect(dayVals[0]).toBe('*')
  expect(dayVals.slice(1).every(v => v.startsWith(`${oldMonth}-`))).toBe(true)
  // one session a day: the month's sessions are its days in the range
  const inMonth = rows.filter(r => r[1].startsWith(`${oldMonth}-`)).length
  expect(dayVals.length - 1).toBe(inMonth)
  expect(await words(ui)).toContain(`${inMonth} sessions`)
  await ui.unmount()
})

test('Drill-down at 90D: All 90 Days hides the Day menu', async ($, on) => {
  const { view, rows } = busy90()
  const ui = await openHistory($, on, view, 90, [], { drill: ['drill-1', { day: '', project: '' }], sess: ['sess-1', sessOf(rows, 90)] })
  const m = await menus(ui)
  expect(m.Month).toBeTruthy()
  expect(m.Day).toBeUndefined()
  await ui.unmount()
})

test('Drill-down at 7D: no Month menu, the Day menu lists the days', async ($, on) => {
  const ui = await openHistory($, on, drillView(), 7, [], { drill: ['drill-1', { day: TODAY, project: '' }], sess: ['sess-1', sessOf(drillRows())] })
  const m = await menus(ui)
  expect(m.Month).toBeUndefined()
  expect(options(m.Day).map(o => o.value)).toContain(TODAY)
  await ui.unmount()
})

test('drillList: a month keeps only its days, and adds up to them', () => {
  const k = (d: number) => dayKeyOf(+dayBack(d))
  const keys = Array.from({ length: 90 }, (_, i) => k(89 - i))
  const rows: any[] = keys.map((day, i) => [`s${i}`, day, 'p', 0, 60, 1, 1, { opus: 100 }, 0])
  const scale = { keys, per7: 0, weight: () => 1, dayWork: {}, name: (p: string) => p }
  const m = k(60).slice(0, 7)
  const list = drillList(rows, scale, '', '', m)
  expect(list.lines.length).toBe(keys.filter(d => d.startsWith(`${m}-`)).length)
  expect(list.units).toBe(100 * list.lines.length)
  expect(drillList(rows, scale, '', '').lines.length).toBe(90)
})

test('Drill-down: a picked project the range no longer holds shows all projects', async ($, on) => {
  const ui = await openHistory($, on, drillView(), 7, [], {
    drill: ['drill-1', { day: '', project: 'gone-at-7d' }], sess: ['sess-1', sessOf(drillRows())], hideNames: ['names-1', true] })
  const w = await words(ui)
  expect(w).toContain('All 7 days')
  expect(w).not.toContain('Project 0')
  expect(w).toMatch(/3 sessions/)
  await ui.unmount()
})

// The terminal: the pickers and the list draw there too.
const openTerminal = ($: any, on: any, view: unknown, more: Record<string, [string, unknown]> = {}) => {
  seedState(on, { hist: ['hist-1', view], range: ['range-1', 7], ...more })
  on('store.get', () => ({ value: [] }))
  return $.ui.mount({ plugin: 'manapool', component: 'Pane', requestId: 'manapool-history', surface: 'terminal',
    props: { title: 'Mana Pool History', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
}
test('terminal: the Sessions pickers, names hidden', async ($, on) => {
  const ui = await openTerminal($, on, drillView(), { hideNames: ['names-1', true] })
  const sels = ((await ui.findAll({ type: 'Select' })) as any[]).filter(x => (x.props?.label ?? x.label) === 'Sessions')
  expect(sels.length).toBe(2)
  const opts = sels.flatMap(x => (x.props?.options ?? x.options ?? []).map((o: any) => o.label)).join(',')
  expect(opts).toContain('Project 1')
  expect(opts + (await words(ui))).not.toContain('secret-client')
  await ui.unmount()
})
test('terminal: the drill-down list draws', async ($, on) => {
  const ui = await openTerminal($, on, drillView(), { drill: ['drill-1', { day: TODAY, project: '' }], sess: ['sess-1', sessOf(drillRows())] })
  const w = await words(ui)
  expect(w).toMatch(/3 sessions/)
  expect(w).toContain('secret-client')
  await ui.unmount()
})

// Limit resets.  A used reset drops a window's percent with the same resetsAt;
// scan.py saves that reading marked rs.  Everything on the band counts from it.
test('sinceReset keeps a window\'s readings from its newest reset on', () => {
  const r = 'x'
  const L = [{ at: 3, kind: 'seven_day', pct: 4, resetsAt: r, rs: 76 }, { at: 1, kind: 'seven_day', pct: 80, resetsAt: r }, { at: 5, kind: 'seven_day', pct: 6, resetsAt: r }]
  expect(sinceReset(L).map(x => x.pct)).toEqual([4, 6])
  expect(sinceReset(L.slice(1, 2)).map(x => x.pct)).toEqual([80])
})

test('after a used reset, 7D pace counts from the reset, not from the old high', async ($, on) => {
  const ra = iso(NOW + 3 * 86400e3), s = NOW / 1000
  const samples = [
    { at: s - 2 * 86400, kind: 'seven_day', pct: 70, resetsAt: ra },
    { at: s - 6 * 3600, kind: 'seven_day', pct: 80, resetsAt: ra },
    { at: s - 3600, kind: 'seven_day', pct: 2, resetsAt: ra, rs: 78 },
    { at: s - 60, kind: 'seven_day', pct: 3, resetsAt: ra },
  ]
  seed(on, viewOf(12, 3, { samples }))
  const ui = await $.ui.mount(BAND('terminal'))
  const w = await words(ui)
  // 2% at the reset to 3% now over the last day: 1%/day.  Counted from the
  // 80% before it, the pace was negative and the band showed none.
  expect(w).toMatch(/pace ~1\.0%\/day/)
  expect(w).not.toMatch(/runs out/)
  await ui.unmount()
})

test('a reading scan.py calls stale after a reset does not bring the old percent back', async ($, on) => {
  const views: any[] = []
  const ra = iso(NOW + 3 * 86400e3), s = NOW / 1000
  const smp = [{ at: s - 7200, kind: 'seven_day', pct: 80, resetsAt: ra }, { at: s - 600, kind: 'seven_day', pct: 4, resetsAt: ra, rs: 76 }]
  on('process.run', (_: unknown, e: any) => {
    const argv = [...(e.argv ?? [])] as string[]
    const out = argv.includes('-c') ? '3' : JSON.stringify({ _samples: smp, _stale: [`seven_day|${ra}`], _check: null })
    return { value: { exitCode: 0, stdout: out, stderr: '' } } as any
  })
  on('command.register', () => ({ value: { command: 'manapool' } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'test-session' }))
  // this session last heard 80% (before the reset)
  on('session.usage', () => ({ value: { rateLimits: [{ kind: 'seven_day', percentUsed: 80, resetsAt: ra }] } }) as any)
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('fs.read', () => ({ value: '{"version":"0.0.0"}' }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.keys', () => ({ value: [] }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.now', () => ({ value: Date.now() }))
  on('clock.sleep', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('state.set', (_: unknown, e: any) => {
    if (e.key === 'view') views.push(e.value?.value)
    return { value: { isSet: true, version: 2 } }
  })
  seed(on, viewOf(12, 30))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as any)
  await wait(400)
  const got = views.filter(Boolean).find(v => v.wins?.length === 1)
  expect(got?.wins[0].pct).toBe(4)
})

// Limit resets and credits typed in with /manapool resets|credits (extras.ts).
// Local times, so the tests pass in any time zone.
const T0 = new Date(2026, 11, 8, 12, 0).getTime()  // Tue Dec 8 2026, noon
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime()
const HR = 3600e3, DY = 86400e3

test('extras: dates and times are read as typed', () => {
  expect(parseWhen(['2026-12-10', '5:00pm'])?.ms).toBe(at(10, 17))
  expect(parseWhen(['2026-12-10', '5', 'pm'])?.ms).toBe(at(10, 17))
  expect(parseWhen(['2026-12-10', '17:30'])?.ms).toBe(at(10, 17, 30))
  expect(parseWhen(['2026-12-10'])?.ms).toBe(at(10, 23, 59))  // a date alone: the end of that day
  expect(parseWhen(['2026-12-10', '2'])?.ms).toBe(at(10, 23, 59)) // "2" is a count, not a time
  expect(parseWhen(['2026-02-30'])).toBe(null)
  expect(parseWhen(['tomorrow'])).toBe(null)
})

test('extras: /manapool resets adds, counts down and removes', () => {
  const a = resetsCommand('add full 2026-12-10 5:00pm 2', loadExtras(undefined), T0)
  expect(a.next?.list).toEqual([{ id: 1, kind: 'reset', type: 'full', count: 2, expires: at(10, 17) }])
  expect(a.text).toMatch(/^Added: 2 Full · expires Thu, 5:00/)
  const b = resetsCommand('add FABLE 2027-03-09 2:59am', a.next!, T0)
  expect(b.next?.list[1]).toMatchObject({ id: 2, type: 'fable', count: 1 })
  expect(resetsCommand('add 2026-12-10', a.next!, T0).next).toBeUndefined()  // no type
  expect(resetsCommand('add full', a.next!, T0).next).toBeUndefined()        // no date
  const c = resetsCommand('used full', b.next!, T0)
  expect(c.next?.list.find(e => e.id === 1)?.count).toBe(1)
  expect(c.text).toMatch(/^Counted\.  1 Full left/)
  // the list is shown soonest first, so 2 is the Fable one
  const d = resetsCommand('remove 2', c.next!, T0)
  expect(d.next?.list.map(e => e.id)).toEqual([1])
  expect(resetsCommand('remove 9', d.next!, T0).next).toBeUndefined()
})

test('extras: /manapool credits keeps the name as typed', () => {
  const a = creditsCommand('add 500 weekly 2027-01-08 11:59pm Claude Duet', loadExtras(undefined), T0)
  expect(a.next?.list[0]).toMatchObject({ kind: 'credit', amount: 500, every: 'week', name: 'Claude Duet', expires: new Date(2027, 0, 8, 23, 59).getTime() })
  expect(a.text).toMatch(/^Added: Claude Duet, \$500 a week · ends Jan 8, 2027/)
  expect(creditsCommand('add Duet 2027-01-08', loadExtras(undefined), T0).next).toBeUndefined()  // no amount
  expect(creditsCommand('remove 1', a.next!, T0).next?.list).toEqual([])
})

test('extras: a saved list with bad entries keeps only the good ones', () => {
  const x = loadExtras({ list: [
    { id: 1, kind: 'reset', type: 'full', count: 2, expires: T0 },
    { id: 2, kind: 'reset', type: 'weekly', count: 1, expires: T0 },  // no such type
    { id: 3, kind: 'reset', type: 'full', count: 0, expires: T0 },    // none left
    { id: 4, kind: 'credit', amount: 5, expires: 'soon' },
    { id: 5, kind: 'credit', expires: T0 },                          // no amount: not shown as $0.00
    { id: 6, kind: 'credit', amount: '5', expires: T0 },             // amount not a number
    { id: 7, kind: 'credit', amount: 5, every: 'year', expires: T0 }, // no such repeat
    { id: 8, kind: 'credit', amount: 0.5, every: 'month', name: 'API credits', expires: T0 },
    null, 'x',
  ], used: { at: 'x' } })
  expect(x.list.map(e => e.id)).toEqual([1, 8])
  expect(x.used).toBeUndefined()
  expect(loadExtras('junk')).toEqual({ list: [] })
})

test('extras: a used reset counts down the one that expires first', () => {
  const x = loadExtras({ list: [
    { id: 1, kind: 'reset', type: 'full', count: 1, expires: at(20, 9) },
    { id: 2, kind: 'reset', type: 'full', count: 1, expires: at(10, 17) },
    { id: 3, kind: 'reset', type: 'fable', count: 1, expires: at(9, 17) },
  ] })
  expect(useOne(x, T0, 'full')?.list.map(e => e.id)).toEqual([1, 3])
  expect(useOne(x, T0, 'fable')?.list.map(e => e.id)).toEqual([1, 2])
  expect(useOne(x, T0)?.list.map(e => e.id)).toEqual([1, 2])  // no type: the first of any
  expect(useOne(loadExtras(undefined), T0, 'full')).toBe(null)
})

test('extras: the band row shows only when a reset expires soon or a bar runs out', () => {
  const far = loadExtras({ list: [{ id: 1, kind: 'reset', type: 'full', count: 2, expires: at(30, 17) }] })
  expect(bandRow(far, T0, 60, undefined, false)).toBe(null)
  const run = bandRow(far, T0, 60, undefined, true)
  expect(run?.pill?.label).toBe('Reset available')
  expect(run?.lead).toBe('2 Full')
  expect(run?.rest).toMatch(/restores 60\.0% of 7D · first expires Dec 30/)
  const soon = loadExtras({ list: [{ id: 1, kind: 'reset', type: 'full', count: 1, expires: at(10, 17) }] })
  const r = bandRow(soon, T0, 60, undefined, false)
  expect(r?.pill?.label).toMatch(/^Expires in 2d/)
  expect(r?.rest).toMatch(/expires Thu, 5:00/)
  expect(bandRow(soon, at(11, 0), 60, undefined, true)).toBe(null)  // expired: nothing to offer
  expect(bandRow(undefined, T0, 60, undefined, true)).toBe(null)
})

test('extras: reminders 3 days and 1 day before, one name per entry', () => {
  const x = loadExtras({ list: [
    { id: 1, kind: 'reset', type: 'full', count: 2, expires: T0 + 2 * DY },
    { id: 2, kind: 'credit', amount: 500, every: 'week', name: 'Claude Duet', expires: T0 + 12 * HR },
    { id: 3, kind: 'reset', type: 'fable', count: 1, expires: T0 + 5 * DY },
  ] })
  const r = dueReminders(x, T0, 41)
  expect(r.map(o => [o.name, o.value])).toEqual([['extra-1', `${T0 + 2 * DY}@3d`], ['extra-2', `${T0 + 12 * HR}@1d`]])
  expect(r[0]!.text).toMatch(/^Full resets \(2\) expire .*7D at 41%\.$/)
  expect(r[1]!.text).toMatch(/^Claude Duet ends /)
  // a day later the reset reaches the 1-day step: same name, new value
  expect(dueReminders(x, T0 + DY + HR, 41)[0]).toMatchObject({ name: 'extra-1', value: `${T0 + 2 * DY}@1d` })
})

test('extras: a reset seen on the meter is told apart as Full or Fable', () => {
  const r5 = 'a', r7 = 'b'
  const wins = [{ kind: 'five_hour', pct: 0, resetsAt: r5 }, { kind: 'seven_day', pct: 1, resetsAt: r7 }] as any
  const none = loadExtras(undefined)
  const fab = loadExtras({ list: [{ id: 1, kind: 'reset', type: 'fable', count: 1, expires: T0 + DY }] })
  // 5H and 7D dropped together, 7D to about 0: Full
  const full = [{ at: 1000, kind: 'five_hour', pct: 0, resetsAt: r5, rs: 70 }, { at: 1030, kind: 'seven_day', pct: 1, resetsAt: r7, rs: 79 }]
  expect(seenUse(full as any, wins, none)).toEqual({ at: 1030, type: 'full', kind: 'seven_day', from: 80, to: 1 })
  // 7D down only part way: Fable
  const part = [{ at: 1000, kind: 'seven_day', pct: 50, resetsAt: r7, rs: 30 }]
  expect(seenUse(part as any, wins, none)?.type).toBe('fable')
  // only 5H dropped: Fable if one is banked, else Full
  const only5 = [{ at: 1000, kind: 'five_hour', pct: 0, resetsAt: r5, rs: 70 }]
  expect(seenUse(only5 as any, wins, fab)?.type).toBe('fable')
  expect(seenUse(only5 as any, wins, none)?.type).toBe('full')
  // a mark from a finished window is not a new use
  expect(seenUse([{ at: 1000, kind: 'five_hour', pct: 0, resetsAt: 'old', rs: 70 }] as any, wins, none)).toBe(null)
})

test('extras: one use seen in two scans counts one reset, of the right type', () => {
  // Full x2 and Fable x1 banked, as on the Usage page
  const x = loadExtras({ list: [
    { id: 1, kind: 'reset', type: 'full', count: 2, expires: at(10, 17) },
    { id: 2, kind: 'reset', type: 'fable', count: 1, expires: new Date(2027, 2, 9, 2, 59).getTime() },
  ] })
  const left = (e: any) => e.list.map((o: any) => `${o.type}${o.count}`).join(' ')
  // the 5H mark first (5H only, a Fable banked: read as Fable) ...
  const a = applyUse(x, { at: 1000, type: 'fable', kind: 'five_hour', from: 70, to: 0 })
  expect(left(a.next)).toBe('full2')
  // ... then the 7D mark, 10 minutes later, says Full: the Fable comes back
  const b = applyUse(a.next, { at: 1600, type: 'full', kind: 'seven_day', from: 80, to: 1 })
  expect(b.told).toBe(true)
  expect(left(b.next)).toBe('full1 fable1')
  // the other order: 7D first says Full, a later 5H-only mark changes nothing
  const c = applyUse(x, { at: 1000, type: 'full', kind: 'seven_day', from: 80, to: 1 })
  const d = applyUse(c.next, { at: 1300, type: 'fable', kind: 'five_hour', from: 70, to: 0 })
  expect(d.told).toBe(false)
  expect(left(d.next)).toBe('full1 fable1')
  expect(d.next.used).toMatchObject({ at: 1300, type: 'full', kind: 'seven_day' })
  // a second use an hour later is a second reset
  expect(left(applyUse(c.next, { at: 1000 + 3600, type: 'full', kind: 'seven_day', from: 50, to: 0 }).next)).toBe('fable1')
})

test('a reset seen on the meter counts one down, once across sessions', async ($, on) => {
  const ra5 = iso(NOW + 2 * 3600e3), ra7 = iso(NOW + 3 * 86400e3), s = Math.floor(NOW / 1000)
  const smp = [
    { at: s - 7200, kind: 'seven_day', pct: 80, resetsAt: ra7 },
    { at: s - 600, kind: 'five_hour', pct: 0, resetsAt: ra5, rs: 60 },
    { at: s - 590, kind: 'seven_day', pct: 1, resetsAt: ra7, rs: 79 },
  ]
  const claims: string[] = [], saved: any[] = [], toasts: string[] = []
  on('process.run', (_: unknown, e: any) => {
    const argv = [...(e.argv ?? [])] as string[]
    const c = argv.find(a => a.startsWith('--claim='))
    if (c) claims.push(c)
    const out = argv.includes('-c') ? '3' : c ? JSON.stringify({ claimed: true }) : JSON.stringify({ _samples: smp, _check: null })
    return { value: { exitCode: 0, stdout: out, stderr: '' } } as any
  })
  on('command.register', () => ({ value: { command: 'manapool' } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'test-session' }))
  on('session.usage', () => ({ value: { rateLimits: [
    { kind: 'five_hour', percentUsed: 0, resetsAt: ra5 }, { kind: 'seven_day', percentUsed: 1, resetsAt: ra7 }] } }) as any)
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('fs.read', () => ({ value: '{"version":"0.0.0"}' }))
  on('store.get', (_: unknown, e: any) => ({ value: e?.key === 'extras'
    ? { list: [{ id: 1, kind: 'reset', type: 'full', count: 2, expires: NOW + 2 * DY }] } : undefined }))
  on('store.set', (_: unknown, e: any) => { if (e?.key === 'extras') saved.push(e.value); return { value: undefined } })
  on('store.keys', () => ({ value: [] }))
  on('store.delete', () => ({ value: undefined }))
  on('ui.toast', (_: unknown, e: any) => { toasts.push(String(e?.text ?? e?.message ?? JSON.stringify(e))); return { value: undefined } })
  on('clock.now', () => ({ value: NOW }))
  on('clock.sleep', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('state.set', () => ({ value: { isSet: true, version: 2 } }))
  seed(on, viewOf(12, 30))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as any)
  await wait(400)
  expect(claims).toContain(`--claim=resetUsed|${s - 590}`)
  expect(saved.at(-1)?.list[0]?.count).toBe(1)
  expect(saved.at(-1)?.used).toMatchObject({ type: 'full', kind: 'seven_day', from: 80, to: 1 })
  expect(toasts.some(t => /Limit reset used: 7D 80% → 1%\.  1 Full left/.test(t))).toBe(true)
})

test('desktop: the Resets row draws its pill', async ($, on) => {
  seed(on, viewOf(12, 5, { extras: { list: [{ id: 1, kind: 'reset', type: 'full', count: 2, expires: NOW + 2 * DY + HR }] } }))
  const ui = await $.ui.mount(BAND('desktop'))
  const all = JSON.stringify(await ui.findAll({} as any))
  expect(all).toContain('2 Full')
  expect(all).toMatch(/Expires in 2d/)
  await ui.unmount()
})

test('the band shows a reset that expires within a week', async ($, on) => {
  // 7D at 5%: no bar runs out, so the pill is the expiry, not "Reset available"
  seed(on, viewOf(12, 5, { extras: { list: [{ id: 1, kind: 'reset', type: 'full', count: 2, expires: NOW + 2 * DY + HR }] } }))
  const ui = await $.ui.mount(BAND('terminal'))
  const w = await words(ui)
  expect(w).toMatch(/Resets/)
  expect(w).toMatch(/2 Full/)
  expect(w).toMatch(/Expires in 2d/)
  await ui.unmount()
})

test('/manapool resets add saves the reset', async ($, on) => {
  const saved: any[] = []
  on('clock.now', () => ({ value: T0 }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', (_: unknown, e: any) => { if (e?.key === 'extras') saved.push(e.value); return { value: undefined } })
  seed(on, viewOf(12, 30))
  const r: any = await ($ as any).command.run({ command: 'manapool', args: 'resets add full 2026-12-10 5:00pm 2' })
  expect(String(r?.text)).toMatch(/^Added: 2 Full/)
  expect(saved[0]?.list).toEqual([{ id: 1, kind: 'reset', type: 'full', count: 2, expires: at(10, 17) }])
  const l: any = await ($ as any).command.run({ command: 'manapool', args: 'credits' })
  expect(String(l?.text)).toMatch(/^Credits\nNone\./)
})

test('a reset expiring in 2 days sends one reminder, claimed across sessions', async ($, on) => {
  const ra5 = iso(NOW + 2 * 3600e3), exp = NOW + 2 * DY
  const claims: string[] = [], toasts: string[] = [], notes: string[] = []
  on('process.run', (_: unknown, e: any) => {
    const argv = [...(e.argv ?? [])] as string[]
    const c = argv.find(a => a.startsWith('--claim='))
    if (c) claims.push(c)
    const out = argv.includes('-c') ? '3' : c ? JSON.stringify({ claimed: true }) : JSON.stringify({ _samples: [], _check: null })
    return { value: { exitCode: 0, stdout: out, stderr: '' } } as any
  })
  on('command.register', () => ({ value: { command: 'manapool' } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'test-session' }))
  on('session.usage', () => ({ value: { rateLimits: [{ kind: 'five_hour', percentUsed: 12, resetsAt: ra5 }] } }) as any)
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('fs.read', () => ({ value: '{"version":"0.0.0"}' }))
  on('store.get', (_: unknown, e: any) => ({ value: e?.key === 'extras'
    ? { list: [{ id: 1, kind: 'reset', type: 'full', count: 2, expires: exp }] } : undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.keys', () => ({ value: [] }))
  on('store.delete', () => ({ value: undefined }))
  on('ui.toast', (_: unknown, e: any) => { toasts.push(JSON.stringify(e)); return { value: undefined } })
  on('ui.notify', (_: unknown, e: any) => { notes.push(JSON.stringify(e)); return { value: { isSent: true, channel: 'client' as const } } })
  on('clock.now', () => ({ value: NOW }))
  on('clock.sleep', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('state.set', () => ({ value: { isSet: true, version: 2 } }))
  seed(on, viewOf(12, 30))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as any)
  await wait(400)
  expect(claims).toContain(`--claim=extra-1|${exp}@3d`)
  expect(toasts.some(t => /Full resets \(2\) expire/.test(t))).toBe(true)
  expect(notes.some(t => /Full resets \(2\) expire/.test(t))).toBe(true)
})

test('the manual lists the resets and credits with what a reset gives back', async ($, on) => {
  seed(on, viewOf(12, 30, { check: CHECK, session: SESSION, extras: { list: [
    { id: 1, kind: 'reset', type: 'full', count: 2, expires: NOW + 2 * DY },
    { id: 2, kind: 'credit', amount: 500, every: 'week', name: 'Claude Duet', expires: NOW + 30 * DY },
  ] } }))
  on('store.get', () => ({ value: [] }))
  const ui = await $.ui.mount({ plugin: 'manapool', component: 'Pane', requestId: 'manapool', surface: 'desktop',
    props: { title: 'Mana Pool', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
  const all = JSON.stringify(await ui.findAll({} as any))
  expect(all).toContain('## Limit resets and credits')
  expect(all).toMatch(/\| Full \| 2 \| [A-Z][a-z]{2}, [^|]+ \| 30\.0% of 7D · 5H 12\.0% \|/)
  expect(all).toMatch(/\| Claude Duet \| \$500 \| Weekly \| /)
  await ui.unmount()
})

test('/manapool resets add on a full store says it was not saved', async ($, on) => {
  on('clock.now', () => ({ value: T0 }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ deny: 'store full' }) as any)
  seed(on, viewOf(12, 30))
  const r: any = await ($ as any).command.run({ command: 'manapool', args: 'resets add full 2026-12-10 5:00pm' })
  expect(String(r?.text)).toBe('Not saved: Mana Pool storage is full.')
})

// Typeahead: the rows under the prompt box while a /manapool word is typed.
const ta = (before: string, token: string, x?: any) => rowsFor(before, token, x, T0)
const words2 = (r: { text: string }[]) => r.map(o => o.text)

test('typeahead: the first word offers the commands that start with it', () => {
  expect(words2(ta('/manapool ', 'r'))).toEqual(['resets'])
  expect(words2(ta('/manapool ', 'c'))).toEqual(['credits', 'close'])
  expect(ta('/manapool ', 'h')[0]).toEqual({ text: 'history', description: 'History pane' })
  expect(ta('/other ', 'r')).toEqual([])
  expect(ta('hello ', 'r')).toEqual([])
})

test('typeahead: resets add walks type, date, time and count', () => {
  expect(ta('/manapool resets ', 'a')[0]?.description).toBe('full|fable YYYY-MM-DD [time] [count]')
  expect(words2(ta('/manapool resets add ', 'f'))).toEqual(['full', 'fable'])
  expect(ta('/manapool resets add full ', '2')).toEqual([{ text: '2', label: 'Date', description: 'YYYY-MM-DD' }])
  expect(ta('/manapool resets add full 2026-12-10 ', '5')[0]?.label).toBe('Time')
  expect(ta('/manapool resets add full 2026-12-10 5:00pm ', '2')[0]?.label).toBe('Count')
  expect(ta('/manapool resets add full 2026-12-10 5:00pm 2 ', 'x')).toEqual([])  // nothing more
  expect(words2(ta('/manapool resets used ', 'f'))).toEqual(['full', 'fable'])
})

test('typeahead: remove lists the saved lines by number', () => {
  const x = loadExtras({ list: [
    { id: 1, kind: 'reset', type: 'fable', count: 1, expires: new Date(2027, 2, 9, 2, 59).getTime() },
    { id: 2, kind: 'reset', type: 'full', count: 2, expires: at(10, 17) },
  ] })
  // soonest first, as /manapool resets lists them
  expect(ta('/manapool resets remove ', '1', x)).toEqual([{ text: '1', description: expect.stringMatching(/^2 Full · expires Thu, 5:00/) }])
  expect(ta('/manapool resets remove ', '2', x)[0]?.description).toMatch(/^1 Fable · expires Mar 9, 2027/)
  expect(ta('/manapool resets remove ', '1', loadExtras(undefined))[0]).toMatchObject({ label: 'Number', description: 'None listed' })
})

test('typeahead: credits add takes weekly or goes straight to the date', () => {
  expect(ta('/manapool credits add ', '5')[0]?.label).toBe('Amount')
  expect(words2(ta('/manapool credits add 500 ', 'w'))).toEqual(['weekly'])
  expect(ta('/manapool credits add 500 ', '2')[0]?.label).toBe('Date')
  expect(ta('/manapool credits add 500 weekly ', '2')[0]?.label).toBe('Date')
  expect(ta('/manapool credits add 500 2027-01-08 ', '1')[0]?.label).toBe('Time')
  expect(ta('/manapool credits add 500 weekly 2027-01-08 ', '1')[0]?.label).toBe('Time')
})

test('typeahead: theme offers the colours and sync on|off', () => {
  expect(ta('/manapool theme ', 'r')).toEqual([{ text: 'ruby', description: 'Ruby' }, { text: 'rosequartz', description: 'Rose Quartz' }])
  expect(words2(ta('/manapool theme sync ', 'o'))).toEqual(['on', 'off'])
  expect(ta('/manapool theme ruby ', 'x')).toEqual([])
})

test('typeahead: the rows join the engine\'s own, only for /manapool', async ($, on) => {
  on('clock.now', () => ({ value: T0 }))
  on('store.get', () => ({ value: undefined }))
  on('prompt.autocomplete', () => ({ suggestions: [{ text: 'engine-row' }] }))
  const r: any = await ($ as any).prompt.autocomplete({ text: '/manapool res', cursor: 13, token: 'res', start: 10 })
  expect(r.suggestions.map((o: any) => o.text)).toEqual(['engine-row', 'resets'])
  const o: any = await ($ as any).prompt.autocomplete({ text: 'hello res', cursor: 9, token: 'res', start: 6 })
  expect(o.suggestions.map((x: any) => x.text)).toEqual(['engine-row'])
})

// 2026-12-08: the band in a plain terminal.  Pills were coloured brackets
// around plain words; now the words and brackets take the level colour, bold.
test('terminal: a pill is its words and brackets in the level colour', async ($, on) => {
  // 60% of the context used: Getting long (amber)
  seed(on, viewOf(12, 30, { session: SESSION, ctx: { percent: 60, window: 1e6 } }))
  const ui = await $.ui.mount(BAND('terminal'))
  const long = ((await ui.findAll({ type: 'Text' } as any)) as any[]).find(t => t.text === '[Getting long]')
  expect(long?.props?.color).toBe('warning')
  expect(long?.props?.weight).toBe('bold')
  await ui.unmount()
})

// Desktop Full (0.11.0): a status symbol and the words, no box; Mini keeps its pill.
test('desktop Full: a row needing a look ends in a status symbol', async ($, on) => {
  seed(on, viewOf(12, 30, { session: SESSION, ctx: { percent: 60, window: 1e6 } }))
  const ui = await $.ui.mount(bandAt('desktop', 113))
  const svgs = (await ui.findAll({ type: 'Svg' } as any)) as any[]
  const long = svgs.find(x => x.props?.alt === 'Getting long')
  const src = String(long?.props?.source ?? '')
  // Runenir's amber circle with a glow in its own colour, no shadow or edge
  expect(src).toContain('r="6.5" fill="#fbbf25"')
  expect(src).toContain('radialGradient')
  expect(src).not.toContain('class="en"')
  expect(src).not.toContain('feDropShadow')
  expect(src).toContain('text-anchor="end"')
  // the words are amber too, as every status word is: Runenir's in Dark, a step darker in Light
  expect(src).toContain('.pw{fill:#fbbf25}')
  expect(src).toContain('.pw{fill:#805f06}')
  expect(src).toContain('class="pw"')
  expect(src).not.toContain('<rect')
  // green verdicts are left off
  expect(svgs.some(x => /^(Keep going|Fine|Usual)$/.test(String(x.props?.alt)))).toBe(false)
  await ui.unmount()
})

// Claude Code draws its own [-] (hide the band) beside a terminal band, so
// Mana Pool's Mini and Full are triangles there.  The desktop draws ⊞ ⓘ ∨ ∧,
// each at its own size step so the three read as one set.
for (const surface of ['terminal', 'desktop'] as const) {
  for (const size of ['full', 'mini'] as const) {
    test(`${surface} ${size}: the three buttons`, async ($, on) => {
      seed(on, viewOf(12, 30), size)
      const ui: any = await $.ui.mount(BAND(surface))
      const sizeKey = size === 'full' ? 'Collapse' : 'Expand'
      const glyph = async (key: string) => {
        const b = await ui.find({ type: 'Button', key } as any)
        if (surface === 'terminal') return b?.props?.label
        const t = ((await ui.findAll({ type: 'Text' } as any)) as any[]).find(x => ['⊞', 'ⓘ', '∨', '∧'].includes(x.text) && b && JSON.stringify(b).includes(x.text))
        return t?.text
      }
      const want = surface === 'terminal'
        ? ['▤', 'ⓘ', size === 'full' ? '▾' : '▴']
        : ['⊞', 'ⓘ', size === 'full' ? '∨' : '∧']
      expect([await glyph('History'), await glyph('Manual'), await glyph(sizeKey)]).toEqual(want)
      await ui.unmount()
    })
  }
}

test('terminal: Other models carry a ■ in each model colour', async ($, on) => {
  seed(on, viewOf(12, 30, { session: SESSION }))
  const ui = await $.ui.mount(BAND('terminal'))
  const keys = ((await ui.findAll({ type: 'Text' } as any)) as any[]).filter(t => t.text === '■ ')
  expect(keys.length).toBeGreaterThan(2)
  for (const k of keys) expect(String(k.props?.color)).toMatch(/^#[0-9a-f]{6}$/)
  await ui.unmount()
})

// The cache clock rounded down, so its last minute read "expires in 0m".
test('dur: under a minute is <1m, none left is 0m', () => {
  expect(dur(30e3)).toBe('<1m')
  expect(dur(1)).toBe('<1m')
  expect(dur(0)).toBe('0m')
  expect(dur(-5e3)).toBe('0m')
  expect(dur(60e3)).toBe('1m')
  expect(dur(3 * 3600e3 + 5 * 60e3)).toBe('3h 5m')
})

// The History pane in a terminal: its charts drew nothing there, so it was
// headings over blank space.  Now each chart's figures are a row of text.
test('History pane in a terminal: rows, not empty charts', async ($, on) => {
  const d = new Date(), key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const view = viewOf(12, 10, {
    history: { full: true, days: { [key]: { m: { opus: 100000 }, p: { manapool: 100000 }, h: Array(24).fill(0), r: 0, n: 1 } } },
  })
  const ui: any = await openHistory($, on, view, 7, [], {}, 'terminal')
  expect(await ui.findAll({ type: 'Svg' })).toEqual([])
  const w = await words(ui)
  expect(w).toMatch(/7D used/)
  expect(w).toMatch(/Daily/)
  expect(w).toMatch(/Projects/)
  expect(w).toMatch(/manapool/)
  expect(w).toMatch(/[▁▂▃▄▅▆▇█]/) // Daily's strip
  expect(w).not.toMatch(/Hours|Re-reading /)
  // the range and the Sessions menus still work in text
  expect(await ui.find({ type: 'Button', key: 'range30' } as any)).toBeDefined()
  expect(await ui.find({ type: 'Select', key: 'dayPick' } as any)).toBeDefined()
  await ui.unmount()
})

test('History pane in a terminal, no daily history yet: the pace rows still show', async ($, on) => {
  const ui: any = await openHistory($, on, viewOf(12, 10), 7, [], {}, 'terminal')
  const w = await words(ui)
  expect(w).toMatch(/No history yet/)
  expect(w).toMatch(/7D used/)
  await ui.unmount()
})

test('History pane in a terminal: a picked day lists its sessions', async ($, on) => {
  const ui: any = await openHistory($, on, drillView(), 7, [], { drill: ['drill-1', { day: TODAY, project: '' }], sess: ['sess-1', sessOf(drillRows())] }, 'terminal')
  const w = await words(ui)
  expect(w).toMatch(/3 sessions/)
  expect(w).toContain('secret-client')
  expect(await ui.findAll({ type: 'Svg' })).toEqual([])
  const buttons = ((await ui.findAll({ type: 'Button' })) as any[]).map(b => String(b.props?.label ?? ''))
  expect(buttons).toContain('Export CSV')
  await ui.unmount()
})

// The desktop band at the three chat widths (Settings → Appearance →
// Transcript width): about 72, 87 and 113 cells.  Mini keeps Cache at every
// width (its bars and pill shrink first), and its bars grow and gain the
// reset time when there is room.  Full drops a row's last parts rather than
// ending it in "…".
const TURN = { t: NOW / 1000 - 600, u: 2000, h: 0, f: 2000, n: 1, subs: 0, out: 10, ctx: 1000, k: 'sonnet', on: { sonnet: 1 }, onf: { sonnet: 1 } }
const WIDE_VIEW = () => viewOf(12, 30, { session: { ...SESSION, compactionsAll: 0, turns: [TURN], turnCount: 1, lastSeen: NOW / 1000 - 60 } })
const bandAt = (surface: 'terminal' | 'desktop', cols: number) =>
  ({ plugin: 'manapool', component: 'AbovePrompt', surface, props: { bodyColumns: cols, hasSurvey: false } }) as any
const svgAlts = async (ui: any) => ((await ui.findAll({ type: 'Svg' } as any)) as any[]).map(x => String(x.props?.alt ?? ''))

for (const cols of [72, 87, 113]) {
  test(`desktop Mini at ${cols} cells: Last turn and Cache both show`, async ($, on) => {
    seed(on, WIDE_VIEW(), 'mini')
    const ui = await $.ui.mount(bandAt('desktop', cols))
    const w = await words(ui)
    expect(w).toMatch(/Last turn/)
    expect(w).toMatch(/Cache/)
    await ui.unmount()
  })
}

test('desktop Mini, wide: the bars grow and carry the reset time', async ($, on) => {
  seed(on, WIDE_VIEW(), 'mini')
  const ui = await $.ui.mount(bandAt('desktop', 113))
  // The words inside each bar: the reset time, or when it runs out first.
  const bars = ((await ui.findAll({ type: 'Svg' } as any)) as any[]).filter(x => /resets in|runs out in/.test(String(x.props?.alt ?? '')))
  expect(bars.length).toBe(2)
  for (const b of bars) expect(Number(b.props?.width)).toBeGreaterThan(92)
  await ui.unmount()
})

test('desktop Mini, narrow: the bars hold just the percent', async ($, on) => {
  seed(on, WIDE_VIEW(), 'mini')
  const ui = await $.ui.mount(bandAt('desktop', 72))
  const alts = await svgAlts(ui)
  expect(alts).toContain('30.0%')
  expect(alts).toContain('12.0%')
  expect(alts.some(a => /resets|runs out/.test(a))).toBe(false)
  await ui.unmount()
})

// A drawing sits in a box rounded up to whole cells: one a hair over n cells
// would take n + 1 and leave a gap after it, so the even gaps would not be.
for (const cols of [72, 87, 113]) {
  // Last turn is its words (with a symbol when it needs a look) since 0.11.0, not a pill sized to the bars.
  test(`desktop Mini at ${cols} cells: the bars fill whole cells`, async ($, on) => {
    seed(on, WIDE_VIEW(), 'mini')
    const ui = await $.ui.mount(bandAt('desktop', cols))
    const svgs = ((await ui.findAll({ type: 'Svg' } as any)) as any[]).filter(x => Number(x.props?.width) > 30 && /%/.test(String(x.props?.alt)))
    expect(svgs.length).toBeGreaterThanOrEqual(2)
    for (const x of svgs) {
      const w = Number(x.props?.width)
      expect(Math.ceil(w / 8.8) * 8.8 - w).toBeLessThan(1)
    }
    await ui.unmount()
  })
}

test('terminal Mini: the groups stay packed left, bars as before', async ($, on) => {
  seed(on, WIDE_VIEW(), 'mini')
  const ui = await $.ui.mount(bandAt('terminal', 113))
  const w = await words(ui)
  expect(w).toMatch(/12\.0%/)
  expect(w).not.toMatch(/resets in/)
  await ui.unmount()
})

test('desktop Full: Last turn drops its last parts when narrow, keeps them when wide', async ($, on) => {
  seed(on, WIDE_VIEW())
  let ui = await $.ui.mount(bandAt('desktop', 113))
  expect(await words(ui)).toMatch(/hand-off/)
  await ui.unmount()
  ui = await $.ui.mount(bandAt('desktop', 60))
  const w = await words(ui)
  expect(w).toMatch(/Last turn/)
  expect(w).not.toMatch(/hand-off/)
  await ui.unmount()
})

// The prompt cache (0.11.0): green while active, amber once expired.
// Status words: on the desktop Runenir's green and amber, with the status
// symbol before the word (check, triangle); the terminal uses the theme's
// keys.  Mini and Full match.
const cacheView = (agoS: number) => viewOf(12, 30, { session: { ...SESSION, compactionsAll: 0, turns: [TURN], turnCount: 1, lastSeen: NOW / 1000 - agoS } })
for (const surface of ['desktop', 'terminal'] as const) for (const size of ['mini', 'full'] as const) {
  test(`${surface} ${size}: an active cache is green`, async ($, on) => {
    seed(on, cacheView(60), size)
    const ui = await $.ui.mount(bandAt(surface, 113))
    if (surface === 'terminal') {
      const t = ((await ui.findAll({ type: 'Text' } as any)) as any[]).find(x => /^(Active|\d+m|<1m)$/.test(String(x.text)))
      expect(t?.props?.color).toBe('success')
    } else {
      // one image: the symbol, then the word in its Dark and Light colour
      const src = await wordSvg(ui, /^(Active|\d+m|<1m)$/)
      expect(src).toContain(fills('#35d399', '#00724e'))
      expect(src.includes('M3.65 6.6 5.65 8.6 9.35 4.4')).toBe(true) // the check symbol
    }
    await ui.unmount()
  })
  test(`${surface} ${size}: an expired cache is amber`, async ($, on) => {
    seed(on, cacheView(7200), size)
    const ui = await $.ui.mount(bandAt(surface, 113))
    if (surface === 'terminal') {
      const t = ((await ui.findAll({ type: 'Text' } as any)) as any[]).find(x => /^(Expired|Cold|Model changed)$/.test(String(x.text)))
      expect(t?.props?.color).toBe('warning')
    } else {
      // one image: the symbol, then the word in its Dark and Light colour
      const src = await wordSvg(ui, /^(Expired|Cold|Model changed)$/)
      expect(src).toContain(fills('#fbbf25', '#805f06'))
      expect(src.includes('M6.5 3.9 9.3 8.9H3.7Z')).toBe(true) // the triangle symbol
    }
    await ui.unmount()
  })
}

// ---------------- why a session costs more (0.10.0) ----------------
// scan.py's Why on the session: a heavy one (3x usual per turn, a start-up
// twice its usual, mostly from one MCP server) and a usual one.
const WHY_HEAVY = {
  startup: 96000, usualStartup: 41000,
  parts: [['tools', 'Built-in tools', 33000, 0, 14000], ['mcp:x', 'Firecrawl MCP', 30000, 1, 0], ['md:User', 'CLAUDE.md (user)', 6000, 1, 6000], ['other', 'Other', 27000, 0, 21000]],
  perTurn: 90000, usualPerTurn: 30000, split: [96000, 31000, 58000],
  recaches: 0, subagents: 0, peak: 185000, usualPeak: 150000, n: 30,
}
const WHY_USUAL = { ...WHY_HEAVY, startup: 41000, perTurn: 30000, split: [41000, 19000, 8000], peak: 68000 }
const withWhy = (why: unknown) => viewOf(12, 30, { session: { ...SESSION, why }, ctx: { tokens: 185000, window: 1000000 } })

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: Per turn names the cause and the ratio`, async ($, on) => {
    seed(on, withWhy(WHY_HEAVY))
    const ui = await $.ui.mount(BAND(surface))
    // the desktop draws pills as pictures: their words are in the alt text
    const alts = ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.alt ?? x.alt ?? '')).join(' | ')
    const w = `${await words(ui)} | ${alts}`
    expect(w).toMatch(/Per turn/)
    expect(w).toMatch(/start-up \+55k \(Firecrawl MCP\)/)
    expect(w).toMatch(/3\.0x usual/)
    // the tools cause, in the row (and in the desktop bar's alt text)
    expect(w).toMatch(/tool results 58k/)
    await ui.unmount()
  })
}
// Green verdicts are left off Full (0.11.0): only what needs a look shows.
test('a usual session leaves Usual off and names no cause', async ($, on) => {
  seed(on, withWhy(WHY_USUAL))
  const ui = await $.ui.mount(BAND('terminal'))
  const w = await words(ui)
  expect(w).toMatch(/Per turn/)
  expect(w).not.toMatch(/Usual|Keep going|Fine/)
  expect(w).not.toMatch(/\+\d+k/)
  await ui.unmount()
})
// Per turn doesn't repeat the Context bar: with no cause it compares the
// turns with usual, and names start-up only while the bar is hidden.
for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: Per turn leaves the bar's sizes to the bar`, async ($, on) => {
    seed(on, withWhy(WHY_USUAL))
    const ui = await $.ui.mount(BAND(surface))
    const alts = ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.alt ?? x.alt ?? '')).join(' | ')
    const w = await words(ui)
    expect(w).toMatch(/1\.0x usual · within usual range/)
    expect(w).not.toMatch(/start-up 41k · /)
    // the bar is there (scaled to the 185k context): the desktop's picture,
    // the terminal's start-up cells (too short for the names to fit)
    if (surface === 'desktop') expect(alts).toMatch(/Start-up 112k, conversation 52k, tool results 22k/)
    else expect(((await ui.findAll({ type: 'Box' } as any)) as any[]).some(x => x.props?.backgroundColor === '#4a373f')).toBe(true)
    await ui.unmount()
  })
}
test('turn 1 (all start-up): no Context bar, and Per turn names start-up', async ($, on) => {
  seed(on, withWhy({ ...WHY_USUAL, split: [41000, 300, 0] }))
  const ui = await $.ui.mount(BAND('desktop'))
  const alts = ((await ui.findAll({ type: 'Svg' })) as any[]).map(x => String(x.props?.alt ?? x.alt ?? '')).join(' | ')
  expect(alts).not.toMatch(/Start-up .*conversation/)
  expect(await words(ui)).toMatch(/start-up 41k · 1\.0x usual/)
  await ui.unmount()
})
test('past the usual range with no single cause says so', async ($, on) => {
  seed(on, withWhy({ ...WHY_USUAL, perTurn: 150000 }))
  const ui = await $.ui.mount(BAND('terminal'))
  expect(await words(ui)).toMatch(/no single cause/)
  await ui.unmount()
})
test('under 5 sessions to compare: Learning', async ($, on) => {
  seed(on, withWhy({ ...WHY_HEAVY, usualPerTurn: null }))
  const ui = await $.ui.mount(BAND('terminal'))
  expect(await words(ui)).toMatch(/Learning/)
  await ui.unmount()
})
// Advisor: its own row, only when the session used it; tokens on a plan,
// its share of the session's cost in API-key mode.
for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: Advisor row when the session used it`, async ($, on) => {
    seed(on, withWhy({ ...WHY_USUAL, advisor: [3, 640000, 1200000] }))
    const ui = await $.ui.mount(BAND(surface))
    expect(await words(ui)).toMatch(/Advisor \| 3 calls · 640k tokens · not in work count/)
    await ui.unmount()
  })
}
test('no advisor calls: no Advisor row', async ($, on) => {
  seed(on, withWhy({ ...WHY_USUAL, advisor: null }))
  const ui = await $.ui.mount(BAND('terminal'))
  expect(await words(ui)).not.toMatch(/Advisor/)
  await ui.unmount()
})
test('Advisor in API-key mode: dollars at list price, one call', () => {
  expect(advisorText([1, 5200, 24000], true)).toBe('1 call · ~$0.05 of session cost')
})
test('no Why (an older scan): no Per turn row', async ($, on) => {
  seed(on, viewOf(12, 30, { session: SESSION }))
  const ui = await $.ui.mount(BAND('terminal'))
  expect(await words(ui)).not.toMatch(/Per turn/)
  await ui.unmount()
})
test('History: Start-up load, and Hide Names hides MCP servers', async ($, on) => {
  const v = withWhy(WHY_HEAVY)
  const shown = historyView(v as any, [], 7, null, NOW, 424, false).startup
  expect(shown?.alt).toMatch(/Firecrawl MCP 30k/)
  const hidden = historyView(v as any, [], 7, null, NOW, 424, true).startup
  expect(hidden?.svg).not.toMatch(/Firecrawl/)
  expect(hidden?.alt).toMatch(/MCP 1 30k/)
})
// Trends (0.10.0): 30 days of history with trend rows.  Five usual sessions
// a day; every third day one more at 5x per turn with a long context.  From
// day 20 the start-up gains an MCP server.
const trendDays = (withRows = true, n = 30) => {
  const days: Record<string, unknown> = {}
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(NOW), k = keyOfDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() - i))
    const late = i < 10
    const rows: unknown[] = [0, 1, 2, 3, 4].map(j => [`s${i}-${j}`, 1000, 10, late ? 90000 : 40000, 100000, 0, 0, 0.2, 0.05])
    if (i % 3 === 0) rows.push([`h${i}`, 5000, 10, 40000, 400000, 0, 0, 0.2, 0.05])
    const tot = rows.reduce((a: number, r: any) => a + r[1], 0)
    days[k] = { m: { opus: tot }, p: { p: tot }, h: Array(24).fill(0), r: 0, n: 5,
      ...(withRows ? { tv: 1, w: rows, su: [late ? 90000 : 40000, late ? 50000 : 0, 5], sp: late ? { 'Firecrawl MCP': 50000 } : {} } : {}) }
  }
  return { full: true, days }
}
test('History trends: start-up steps, per turn, main causes and a suggestion', () => {
  const v: any = { ...withWhy(WHY_USUAL), history: trendDays() }
  const hv = historyView(v, [], 30, null, NOW, 424, false)
  expect(hv.suTrend?.right).toBe('40k → 90k')
  expect(hv.suTrend?.legend?.map(l => l.name)).toEqual(['Firecrawl MCP', 'Built in'])
  expect(hv.suParts.map(p => [p.name, p.latest, p.days, p.firstOrEarlier])).toEqual([['Firecrawl MCP', 50000, 10, false]])
  expect(hv.perTurn?.right).toMatch(/^usual range /)
  expect(hv.causes?.right).toBe('10 sessions · most often long context')
  expect(hv.causes?.tip?.[0]).toBe('Hand off sooner, or run /compact.')
  expect(hv.text.find(r => r.label === 'Main causes')?.rest).toMatch(/Long context 10/)
  // Hide Names: the legend, tooltips and table name MCP 1, never the server
  const hidden = historyView(v, [], 30, null, NOW, 424, true)
  expect(hidden.suTrend?.svg).not.toMatch(/Firecrawl/)
  expect(hidden.suTrend?.svg).toMatch(/MCP 1/)
  expect(hidden.suTrend?.legend?.[0]?.name).toBe('MCP 1')
  expect(hidden.suParts[0]?.label).toBe('MCP 1')
  const hiddenPick = historyView(v, [], 30, null, NOW, 424, true, 'Firecrawl MCP')
  expect(hiddenPick.suTrend?.right).toBe('MCP 1 alone')
  expect(JSON.stringify(hiddenPick.suTrend)).not.toMatch(/Firecrawl/)
  // every chart fits its size limit at 90 days
  const h90 = historyView(v, [], 90, null, NOW, 424, false)
  for (const c of [h90.suTrend, h90.perTurn, h90.causes]) expect((c?.svg.length ?? 0) < 131072).toBe(true)
})
test('History trends: days kept before trends draw nothing and throw nothing', () => {
  const v: any = { ...withWhy(WHY_USUAL), history: trendDays(false) }
  const hv = historyView(v, [], 30, null, NOW, 424, false)
  expect([hv.suTrend, hv.perTurn, hv.causes]).toEqual([null, null, null])
})
test('History pane: the trends and their suggestion draw', async ($, on) => {
  seedState(on, { hist: ['hist-1', { ...viewOf(12, 30, { check: CHECK, session: SESSION }), history: trendDays() }], range: ['range-1', 30], hview: ['hview-1', 'cost'] })
  on('store.get', () => ({ value: [] }))
  const ui = await $.ui.mount({ plugin: 'manapool', component: 'Pane', requestId: 'manapool-history', surface: 'desktop',
    props: { title: 'Mana Pool History', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
  const w = await words(ui)
  for (const t of ['Start-up load', 'Per turn', 'Main causes', 'Hand off sooner, or run /compact.']) expect(w).toContain(t)
  await ui.unmount()
})
test('drill-down: a session at 3x its usual per turn names its main cause', () => {
  const line = (sid: string, units: number, turns: number) => ({ sid, project: 'p', start: 0, end: 0, turns, calls: 1, units, reread: 0, models: {}, top: 'opus' })
  const all = [line('a', 100, 10), line('b', 100, 10), line('c', 100, 10), line('d', 100, 10), line('e', 100, 10), line('h', 300, 10)]
  const why: Record<string, [number, number, number, number, number]> = Object.fromEntries(all.map(l => [l.sid, [40000, 100000, 0, 0, 0.2]]))
  why.h = [40000, 100000, 6, 0, 0.2]
  const m = drillWhy(all, why)
  expect(m.get('h')?.ratio).toBe(3)
  expect(m.get('h')?.cause).toBe('Cache misses: 6')
  expect(m.get('a')?.cause).toBe('')
})
test('drill-down: thinking 2x usual and a quarter of the work is the cause', () => {
  const line = (sid: string, units: number, turns: number) => ({ sid, project: 'p', start: 0, end: 0, turns, calls: 1, units, reread: 0, models: {}, top: 'opus' })
  const all = [line('a', 100, 10), line('b', 100, 10), line('c', 100, 10), line('d', 100, 10), line('e', 100, 10), line('h', 300, 10)]
  const why: Record<string, [number, number, number, number, number, number?]> = Object.fromEntries(all.map(l => [l.sid, [40000, 100000, 0, 0, 0.2, 0.05]]))
  why.h = [40000, 100000, 0, 0, 0.2, 0.5]  // 15 a turn of thinking against a usual 0.5
  expect(drillWhy(all, why).get('h')?.cause).toBe('Thinking 30.0x usual')
  // a list saved before thinking was recorded: no thinking cause, no error
  const old: Record<string, [number, number, number, number, number]> = Object.fromEntries(all.map(l => [l.sid, [40000, 100000, 0, 0, 0.2]]))
  expect(drillWhy(all, old).get('h')?.cause).toBe('')
})
test('Per turn names thinking when it drives the session', async ($, on) => {
  seed(on, withWhy({ ...WHY_USUAL, perTurn: 90000, think: 0.4, usualThink: 6000 }))
  const ui = await $.ui.mount(BAND('terminal'))
  expect(await words(ui)).toMatch(/thinking 6\.0x usual/)
  await ui.unmount()
})

// History's three views (0.10.0): each draws only its own charts, so each has
// the pane's whole size budget.
const viewWords = async ($: any, on: any, hview: string) => {
  const ui = await openHistory($, on, { ...viewOf(12, 30, { check: CHECK, session: SESSION }), history: trendDays() }, 30, [], { hview: ['hview-1', hview] })
  const w = await words(ui)
  const buttons = ((await ui.findAll({ type: 'Button' })) as any[]).map(b => String(b.props?.label ?? b.label ?? ''))
  await ui.unmount()
  for (const b of ['Limits', 'Activity', 'Cost']) expect(buttons).toContain(b)
  return w
}
test('History view Limits: meters and pace, no Projects or causes', async ($, on) => {
  const w = await viewWords($, on, 'limits')
  expect(w).toContain('Daily'); expect(w).not.toContain('Main causes'); expect(w).not.toContain('Hours')
})
test('History view Activity: Projects, no Daily or causes', async ($, on) => {
  const w = await viewWords($, on, 'activity')
  expect(w).toContain('Projects'); expect(w).not.toContain('Daily'); expect(w).not.toContain('Main causes')
})
test('History view Cost: Re-reading and the trends, no Projects', async ($, on) => {
  const w = await viewWords($, on, 'cost')
  expect(w).toContain('Re-reading'); expect(w).toContain('Main causes'); expect(w).not.toContain('Projects')
  for (const t of ['Context and cost', 'Costliest sessions', 'Per turn', 'Share', 'Cause']) expect(w).toContain(t)
})

// Start-up load by part with more parts than colours: the six biggest across
// every stored day get a colour, the rest are Other, and a colour stays with
// its part when the range changes.  A picked part draws alone.
test('Start-up load: ten parts, six colours and Other; a pick draws one part', () => {
  const v: any = { ...withWhy(WHY_USUAL), history: trendDays() }
  const names = ['A MCP', 'B MCP', 'C MCP', 'D MCP', 'E MCP', 'F MCP', 'G MCP', 'H MCP', 'I MCP', 'J MCP']
  const ks = Object.keys(v.history.days).sort()
  ks.forEach((k, i) => {
    const d = v.history.days[k]
    d.su = [90000, 50000, 5]
    // J is the biggest, but only 20 days ago: in the 7-day range it is gone, and keeps its colour
    d.sp = Object.fromEntries(names.map((n, j) => [n, n === 'J MCP' ? (i === ks.length - 20 ? 9000 : 0) : 8000 - j * 500]).filter(([, t]) => (t as number) > 0))
  })
  const hv = historyView(v, [], 30, null, NOW, 424, false)
  expect(hv.suTrend?.legend?.map(l => l.name)).toEqual(['J MCP', 'A MCP', 'B MCP', 'C MCP', 'D MCP', 'E MCP', 'Other', 'Built in'])
  expect(hv.suParts.length).toBe(10)
  const colA = hv.suParts.find(p => p.name === 'A MCP')!.col
  expect(hv.suParts.find(p => p.name === 'G MCP')!.col).toMatch(/3f3f3f/)  // Other's grey
  const h7 = historyView(v, [], 7, null, NOW, 424, false)
  expect(h7.suParts.find(p => p.name === 'A MCP')!.col).toBe(colA)
  expect(h7.suParts.some(p => p.name === 'J MCP')).toBe(false)
  const picked = historyView(v, [], 30, null, NOW, 424, false, 'H MCP')
  expect(picked.suTrend?.right).toBe('H MCP alone')
  expect(picked.suTrend?.legend?.length).toBe(1)
  expect(picked.suTrend?.note).toBe('Own scale.')
  // a pick the range no longer holds is ignored
  expect(historyView(v, [], 7, null, NOW, 424, false, 'J MCP').suTrend?.right).not.toMatch(/alone/)
})
test('History view Cost: the parts table, and a part as a button', async ($, on) => {
  const ui = await openHistory($, on, { ...viewOf(12, 30, { check: CHECK, session: SESSION }), history: trendDays() }, 30, [], { hview: ['hview-1', 'cost'] })
  const w = await words(ui)
  const buttons = ((await ui.findAll({ type: 'Button' })) as any[]).map(b => String(b.props?.label ?? b.label ?? ''))
  await ui.unmount()
  for (const t of ['Part', 'Latest', 'Biggest', 'First seen', 'Days']) expect(w).toContain(t)
  expect(buttons).toContain('Firecrawl MCP')
})

// Context and cost: long sessions (2x the usual largest context) and their
// share of the work.  trendDays: 10 of 160 sessions at 400k against a usual
// 100k, each 5x the work of the rest.
test('Context and cost: long sessions, their share, and the costliest list', () => {
  const v: any = { ...withWhy(WHY_USUAL), history: trendDays() }
  const hv = historyView(v, [], 30, null, NOW, 424, false)
  expect(hv.ctxCost?.right).toBe('160 sessions')
  expect(hv.ctxCost?.alt).toMatch(/6% passed 200k context and did 25% of the work/)
  expect(hv.costly.length).toBe(8)
  expect(hv.costly[0]?.cause).toBe('Long context')
  expect(hv.costly[0]?.turns).toBe(10)
  // A session with work but none of your messages in the range (its replies
  // ran on from before it) is still the costliest, with no per turn and no
  // cause, and its work is in the total the shares are taken of.
  const v2: any = { ...withWhy(WHY_USUAL), history: trendDays() }
  const k2 = Object.keys(v2.history.days).sort().pop()!
  v2.history.days[k2].w.push(['quiet-1', 500000, 0, 40000, 300000, 0, 0, 0.2, 0.05])
  v2.history.days[k2].m.opus += 500000
  const hq = historyView(v2, [], 30, null, NOW, 424, false)
  expect(hq.costly.length).toBe(8)
  expect([hq.costly[0]?.turns, hq.costly[0]?.x, hq.costly[0]?.cause]).toEqual([0, null, ''])
  expect(hq.costly[0]!.share).toBeGreaterThan(0.5)
  expect(hq.costly[1]!.share).toBeLessThan(hv.costly[0]!.share)  // the others' shares no longer read high
  expect(hq.perTurn?.right).toBe(hv.perTurn?.right)             // per turn is untouched: it has no turn to count
  // Under 5 sessions there is no usual, but the biggest are still listed.
  const v3: any = { ...withWhy(WHY_USUAL), history: trendDays() }
  for (const d of Object.values(v3.history.days) as any[]) d.w = []
  v3.history.days[k2].w = [['big-1', 900000, 4, 40000, 300000, 0, 0, 0.2, 0.05], ['small-1', 1000, 2, 40000, 50000, 0, 0, 0.2, 0.05]]
  const hf = historyView(v3, [], 30, null, NOW, 424, false)
  expect(hf.costly.map(c => [c.turns, c.x, c.cause])).toEqual([[4, null, ''], [2, null, '']])
  expect(hf.costly[0]!.share).toBeGreaterThan(0.99)
  for (const w of [424, 890]) for (const r of [7, 30, 90] as const) expect((historyView(v, [], r, null, NOW, w, false).ctxCost?.svg.length ?? 0) < 131072).toBe(true)
})

// Costliest sessions as bars (0.11.2): the table's rows, each as long as its
// share of the work and cut into what that work went on.  The rows come from
// history.json; the parts from the sessions read for the range, found by the
// first 8 characters of the id.  A row with no parts draws as an outline.
const BAR_A = 'aaaaaaaa-1111-4111-8111-111111111111', BAR_B = 'bbbbbbbb-1111-4111-8111-111111111111'
const BAR_C1 = 'cccccccc-1111-4111-8111-111111111111', BAR_C2 = 'cccccccc-2222-4222-8222-222222222222'
const barView = () => {
  const v: any = { ...withWhy(WHY_USUAL), history: trendDays() }
  for (const d of Object.values(v.history.days) as any[]) d.w = []
  const k = Object.keys(v.history.days).sort().pop()!
  // four sessions today: 900k, 300k, 100k and 50k list units
  v.history.days[k].w = [['aaaaaaaa', 900000, 4, 40000, 300000, 0, 0, 0.2, 0.05], ['bbbbbbbb', 300000, 2, 40000, 50000, 0, 0, 0.2, 0.05],
    ['cccccccc', 100000, 2, 40000, 50000, 0, 0, 0.2, 0.05], ['dddddddd', 50000, 2, 40000, 50000, 0, 0, 0.2, 0.05]]
  return { v, k }
}
// A: every part (1,000 units: half subagents; a start-up of 200, 40 of it
// re-read).  B: read, but with no work to split.  C: two sessions start with
// the same 8 characters.  D: no logs left.
const barSess = (k: string) => ({
  rows: [[BAR_A, k, 'secret-client', 0, 0, 5, 4, { opus: 900000 }, 0], [BAR_B, k, 'p', 0, 0, 5, 2, { opus: 300000 }, 0],
    [BAR_C1, k, 'p', 0, 0, 5, 2, { opus: 100000 }, 0], [BAR_C2, k, 'p', 0, 0, 5, 2, { opus: 100 }, 0]],
  parts: {
    [BAR_A]: { sub: 500, out: 100, th: 50, su: [40, 160], cv: [30, 20], tr: [60, 40], sup: [0.5, 0.1, 0.05] },
    [BAR_B]: { sub: 0, out: 0, th: 0, su: [0, 0], cv: [0, 0], tr: [0, 0] },
    [BAR_C1]: { sub: 0, out: 100, th: 0, su: [0, 0], cv: [0, 0], tr: [0, 0] }, [BAR_C2]: { sub: 0, out: 100, th: 0, su: [0, 0], cv: [0, 0], tr: [0, 0] },
  },
}) as any
test('Costliest sessions: bars of what each session\'s work went on', () => {
  const { v, k } = barView()
  const hv = historyView(v, [], 30, null, NOW, 424, false)
  expect(hv.costly.map(c => c.sid)).toEqual(['aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'dddddddd'])
  expect(costlyBars([], null, p => p, 30)).toBe(null)
  // Not read yet: every bar an outline, no part named.
  const none = costlyBars(hv.costly, null, p => p, 30)!
  expect(none.note).toBe('Faded: re-reading.  Solid: new work.  Outline: sessions not read.')
  expect(none.svg).toContain('Sessions not read')                  // each outline's tooltip
  expect(none.svg).not.toContain('Tool results')
  expect(none.right).toBe('share of work, 30 days')
  // Read.  Project names go through the caller's alias (Hide Names).
  const c = costlyBars(hv.costly, barSess(k), p => (p === 'secret-client' ? 'Project 1' : p), 30)!
  expect(c.legend!.map(l => [l.name, l.glyph ?? ''])).toEqual([['Start-up', '◧'], ['Conversation', '◧'], ['Tool results', '◧'], ['Writing', ''], ['Thinking', ''], ['Subagents', '']])
  // A is two thirds of the work (900k of 1,350k), and half of it subagents.
  expect(c.svg).toContain('50% of session · 33% of work')
  // Its start-up: 20% of the session, 4 points of it re-read, and its parts.
  for (const t of ['Start-up', 'Re-reading 4.0%', 'New work 16%', 'MCP servers 10% · Skills 2.0%', 'CLAUDE.md 1.0% · Built in 7.0%']) expect(c.svg).toContain(t)
  for (const t of ['Conversation', 'Tool results', 'Writing', 'Thinking', 'Subagents']) expect(c.svg).toContain(t)
  // The Re-reading line's square is faded, with an edge in the full colour
  // (a faded grey alone can't be seen on the tooltip's box).
  expect(c.svg).toMatch(/<rect x="[\d.]+" y="[\d.]+" width="7" height="7" rx="1.5" fill="[^"]+" fill-opacity="0.4" stroke="[^"]+"/)
  expect(c.svg).toContain('Project 1')
  expect(c.svg + c.alt).not.toContain('secret-client')
  expect(c.alt).toMatch(/Project 1 67% \(subagents 50%, start-up 20%\)/)
  // B, C and D have no parts to draw: outlines, each saying why.
  expect(c.note).toBe('Faded: re-reading.  Solid: new work.  Outline: no logs left.')
  expect(c.svg).toContain('Two sessions share this id')
  expect(c.svg.split('No logs left').length - 1).toBe(2)           // B and D
  // Still reading: the rows it already has draw, the rest say so.
  expect(costlyBars(hv.costly, { ...barSess(k), loading: true }, p => p, 30)!.note).toMatch(/Outline: Reading sessions…$/)
  expect(costlyBars(hv.costly, { rows: [], error: 'Sessions could not be read.' } as any, p => p, 30)!.note).toMatch(/Outline: Sessions could not be read\.$/)
  // Every part's own colour is on show, and nothing is not a number.
  expect(c.svg).not.toMatch(/NaN|undefined|Infinity/)
  // A full table at both widths stays under one chart's size limit.
  const full: any = { ...withWhy(WHY_USUAL), history: trendDays() }
  const hf = historyView(full, [], 30, null, NOW, 890, false)
  const fk = Object.keys(full.history.days).sort()
  const rows = hf.costly.map((x, i) => [`${x.sid}-full`, fk[0], `project-${i}`, 0, 0, 5, 4, { opus: 1 }, 0])
  const parts = Object.fromEntries(rows.map(r => [r[0], barSess(k).parts[BAR_A]]))
  for (const w of [424, 890]) expect(costlyBars(hf.costly, { rows, parts } as any, p => p, 30, w)!.svg.length < 131072).toBe(true)
})
// In the pane: the bars sit over the table.  (One mount per test: the
// saved values are seeded before the pane first draws.)
const costWords = async ($: any, on: any, sess?: unknown) => {
  const { v } = barView()
  const ui = await openHistory($, on, v, 30, [], { hview: ['hview-1', 'cost'], ...(sess ? { sess: ['sess-1', sess] as [string, unknown] } : {}) })
  const w = await words(ui), svgs = await svgText(ui)
  const buttons = ((await ui.findAll({ type: 'Button' })) as any[]).map(b => String(b.props?.label ?? b.label ?? ''))
  await ui.unmount()
  return { w, svgs, buttons }
}
test('History view Cost: session bars before the sessions are read', async ($, on) => {
  const { w, buttons } = await costWords($, on)
  expect(w).toContain('Costliest sessions by what their work went on')
  expect(w).toContain('Outline: sessions not read.')
  expect(w).not.toContain('Voice call')  // known only once the sessions are read
  expect(buttons).toContain('Read Sessions')
  for (const t of ['Share', 'Cause']) expect(w).toContain(t)       // the table stays under the bars
})
test('History view Cost: session bars once the sessions are read', async ($, on) => {
  const k = barView().k
  const { w, svgs, buttons } = await costWords($, on, { ...sessOf(barSess(k).rows, 30), parts: barSess(k).parts })
  expect(w).toContain('secret-client 67% (subagents 50%, start-up 20%)')
  expect(svgs).toContain('Re-reading 4.0%')
  expect(buttons).not.toContain('Read Sessions')
  for (const name of ['Start-up', 'Conversation', 'Tool results', 'Writing', 'Thinking', 'Subagents']) expect(w).toContain(name)
  for (const t of ['Share', 'Cause']) expect(w).toContain(t)
})

// Costliest sessions: a session a voice call ran beside says so under its
// row, as in the drill-down.  Not C1 (its 8 characters could be C2's too).
// (Before the sessions are read: see the test above.)
test('History view Cost: a voice call session is tagged under its row', async ($, on) => {
  const k = barView().k
  const { w } = await costWords($, on, { ...sessOf(barSess(k).rows, 30), parts: barSess(k).parts, voice: [BAR_A, BAR_C1] })
  expect(w.split('Voice call').length - 1).toBe(1)
})

// Costliest sessions: a session that ran subagents has the drill-down's line
// under its row, and a click lists them there.  Shares are of the session's
// parts and nothing is weighed by model, so the line says what the bar's
// Subagents part says (A: 500 of 1,000 units).  No line for B (no subagents),
// C (two sessions share its 8 characters) or D (no logs left).
test('History view Cost: a click on a session\'s subagents line lists them under its row', async ($, on) => {
  const { v, k } = barView()
  const sess = { ...sessOf(barSess(k).rows, 30), parts: barSess(k).parts, agents: {
    [BAR_A]: [['agent-aaa', 100, 3, t0 + 10, t0 + 70, 'opus', 'agent'], ['agent-bbb', 400, 5, t0 + 20, t0 + 400, 'haiku', 'workflow']],
    [BAR_C1]: [['agent-ccc', 50, 1, t0, t0 + 5, 'opus', 'agent']],
  } }
  const keep: Record<string, [string, unknown]> = { hist: ['hist-1', v], range: ['range-1', 30], hview: ['hview-1', 'cost'], sess: ['sess-1', sess] }
  // A seeded value stands in only until the mod writes that key, so the click's write is read back.
  on('state.get', async (_: unknown, e: any, next: any) => {
    const r: any = await next(e)
    const kept = keep[e.key]
    const ver = r?.value?.version ?? r?.version ?? 0
    return kept && !ver ? { value: { value: { shape: kept[0], value: kept[1] }, version: 0 } } : r
  })
  on('store.get', () => ({ value: [] }))
  const ui: any = await $.ui.mount({ plugin: 'manapool', component: 'Pane', requestId: 'manapool-history', surface: 'desktop',
    props: { title: 'Mana Pool History', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
  const labels = async () => ((await ui.findAll({ type: 'Button' })) as any[]).map(b => String(b.props?.label ?? b.label ?? ''))
  expect((await labels()).filter(l => l.includes('of session'))).toEqual(['▸ 2 subagents · 50% of session'])
  expect(await svgText(ui)).toContain('50% of session · 33% of work')   // the bar's Subagents part, the same share
  expect(await words(ui)).not.toContain('agent-aaa')
  await ui.press({ key: `cagents-${BAR_A}` })
  expect(await labels()).toContain('▾ 2 subagents · 50% of session')
  const w = await words(ui)
  expect(w).toContain('Subagent')
  expect(w.indexOf('Workflow · agent-bbb')).toBeLessThan(w.indexOf('agent-aaa'))  // biggest first
  // bbb: 40% of the session, and 27% of the range's work (A is two thirds of it); aaa: 10% and 6.7%
  for (const t of ['40%', '27%', '10%', '6.7%']) expect(w).toContain(t)
  expect(w).not.toContain('agent-ccc')
  await ui.press({ key: `cagents-${BAR_A}` })
  expect(await words(ui)).not.toContain('agent-aaa')
  await ui.unmount()
})

// Costliest sessions: the opened list names subagents by task description and
// leaves out the Start column (the name gets the room); Hide Names shows the
// file names, the description nowhere.
for (const hidden of [false, true]) {
  test(`History view Cost: subagents are named by description, no Start column${hidden ? ', file names with Hide Names on' : ''}`, async ($, on) => {
    const { v, k } = barView()
    const sess = { ...sessOf(barSess(k).rows, 30), parts: barSess(k).parts, agents: {
      [BAR_A]: [['agent-aaa', 100, 3, t0 + 10, t0 + 70, 'opus', 'agent', DESC_A], ['agent-bbb', 400, 5, t0 + 20, t0 + 400, 'haiku', 'workflow', DESC_B]],
    } }
    const keep: Record<string, [string, unknown]> = { hist: ['hist-1', v], range: ['range-1', 30], hview: ['hview-1', 'cost'], sess: ['sess-1', sess] }
    if (hidden) keep.hideNames = ['names-1', true]
    on('state.get', async (_: unknown, e: any, next: any) => {
      const r: any = await next(e)
      const kept = keep[e.key]
      const ver = r?.value?.version ?? r?.version ?? 0
      return kept && !ver ? { value: { value: { shape: kept[0], value: kept[1] }, version: 0 } } : r
    })
    on('store.get', () => ({ value: [] }))
    const ui: any = await $.ui.mount({ plugin: 'manapool', component: 'Pane', requestId: 'manapool-history', surface: 'desktop',
      props: { title: 'Mana Pool History', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
    await ui.press({ key: `cagents-${BAR_A}` })
    const w = await words(ui)
    const cells = ((await ui.findAll({ type: 'Text' })) as any[]).map(t => t.text)
    for (const h of ['Length', 'Subagent', 'Model', 'Share', 'Work']) expect(cells).toContain(h)
    expect(cells).not.toContain('Start')
    if (hidden) {
      const buttons = ((await ui.findAll({ type: 'Button' })) as any[]).map(b => String(b.props?.label ?? b.label ?? '')).join('\n')
      const all = w + '\n' + buttons + '\n' + (await svgText(ui))
      for (const d of [DESC_A, DESC_B]) expect(all).not.toContain(d)
      expect(w).toContain('agent-aaa')
      expect(w).toContain('Workflow · agent-bbb')
    } else {
      expect(w).toContain(DESC_A)
      expect(w).toContain(`Workflow · ${DESC_B}`)
      expect(w).not.toContain('agent-aaa')
    }
    await ui.unmount()
  })
}

// The band fits its slot (0.10.0): Other models shows only when the whole
// band fits in maxRows, so it never scrolls for it.
test('band: Other models shows when there is room, and goes when there is not', async ($, on) => {
  seed(on, viewOf(12, 30, { check: CHECK, session: SESSION }))
  for (const [rows, shown] of [[40, true], [10, false]] as const) {
    const ui = await $.ui.mount({ plugin: 'manapool', component: 'AbovePrompt', surface: 'desktop', props: { bodyColumns: 120, hasSurvey: false, maxRows: rows } } as any)
    expect(await words(ui)).toMatch(shown ? /Other models/ : /^(?!.*Other models)/s)
    await ui.unmount()
  }
})

// Each view fits the pane's size budget (register.tsx PANE_MAX, 255,000
// characters of charts) at 90 days, with ten start-up parts and 30 projects
// a day, at the widest pane.
test('History views: each fits the pane at 90 days on a busy account', () => {
  const v: any = { ...withWhy(WHY_USUAL), history: trendDays(true, 90) }
  for (const d of Object.values(v.history.days) as any[]) {
    d.su = [90000, 50000, 5]
    d.sp = Object.fromEntries(Array.from({ length: 10 }, (_, j) => [`Server ${j} MCP`, 9000 - j * 700]))
    d.p = Object.fromEntries(Array.from({ length: 30 }, (_, j) => [`project-${j}`, 100 + j]))
    d.h = Array.from({ length: 24 }, (_, h) => h * 10)
  }
  const hv = historyView(v, [], 90, null, NOW, 1100, false)
  const views = { limits: [hv.tiles, hv.daily, hv.pace, hv.pace7, hv.windows, hv.byTime], activity: [hv.projects, hv.hours],
    cost: [hv.reread, hv.startup, hv.suTrend, hv.perTurn, hv.causes, hv.ctxCost] }
  for (const charts of Object.values(views)) {
    const used = charts.reduce((a, c: any) => a + (c?.svg.length ?? 0) + (c?.legend?.length ?? 0) * 200, 6000)
    expect(used).toBeLessThan(255000)
    for (const c of charts) expect(c?.svg.length ?? 0).toBeLessThan(131072)
  }
})

// The Cost tables fit a narrow pane (the 424 px default, about 48 cells),
// and Hide Names reaches the whole Cost view: words, buttons and pictures.
test('History view Cost: narrow, and with Hide Names', async ($, on) => {
  seedState(on, { hist: ['hist-1', { ...viewOf(12, 30, { check: CHECK, session: SESSION }), history: trendDays() }], range: ['range-1', 30], hview: ['hview-1', 'cost'], hideNames: ['names-1', true] })
  on('store.get', () => ({ value: [] }))
  const ui = await $.ui.mount({ plugin: 'manapool', component: 'Pane', requestId: 'manapool-history', surface: 'desktop',
    props: { title: 'Mana Pool History', isFocused: false, bodyColumns: 48, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
  const w = await words(ui)
  const buttons = ((await ui.findAll({ type: 'Button' })) as any[]).map(b => String(b.props?.label ?? b.label ?? ''))
  const all = w + buttons.join(' ') + (await svgText(ui))
  await ui.unmount()
  expect(buttons).toContain('MCP 1')
  expect(w).toMatch(/First seen.*Nov|First seen.*Dec|First seen.*Oct/s)
  expect(all).not.toContain('Firecrawl')
})

// A long error stays a Text in the band's ink, so it can wrap; the red ✕ in
// front carries the colour (status words are images, which can't wrap).
test('desktop: an error is ink text with the red cross in front', async ($, on) => {
  seed(on, { ...viewOf(12, 30), error: 'Could not read the transcripts folder' } as any)
  const ui = await $.ui.mount(BAND('desktop'))
  const t = ((await ui.findAll({ type: 'Text' } as any)) as any[]).find(x => String(x.text).startsWith('Could not read'))
  expect(t).toBeTruthy()
  expect(t?.props?.color).toBeUndefined()
  const svgs = ((await ui.findAll({ type: 'Svg' } as any)) as any[]).map(x => String(x.props?.source ?? ''))
  expect(svgs.some(x => x.includes('M4.4 4.4 8.6 8.6M8.6 4.4 4.4 8.6'))).toBe(true)
  await ui.unmount()
})

// ---------------- bug hunt (0.11.3) ----------------
test('extras: PM in capitals after a space is read as typed', () => {
  expect(parseWhen(['2026-12-10', '5:00', 'PM'])?.ms).toBe(at(10, 17))
  expect(parseWhen(['2026-12-10', '5:00', 'AM'])?.ms).toBe(at(10, 5))
  // "5 PM" is a time, not five resets
  expect(resetsCommand('add full 2026-12-10 5 PM', loadExtras(undefined), T0).next?.list[0]).toMatchObject({ count: 1, expires: at(10, 17) })
  expect(creditsCommand('add 500 weekly 2027-01-08 11:59 PM Claude Duet', loadExtras(undefined), T0).next?.list[0]).toMatchObject({ name: 'Claude Duet', expires: new Date(2027, 0, 8, 23, 59).getTime() })
})

test('extras: a used reset is never one that had expired, unless nothing else is listed', () => {
  const x = loadExtras({ list: [
    { id: 1, kind: 'reset', type: 'full', count: 1, expires: T0 - HR },
    { id: 2, kind: 'reset', type: 'full', count: 1, expires: T0 + 9 * DY },
    { id: 3, kind: 'reset', type: 'fable', count: 1, expires: T0 - HR },
  ] })
  expect(useOne(x, T0, 'full')?.list.map(e => e.id)).toEqual([1, 3])
  expect(useOne(x, T0, 'fable')?.list.map(e => e.id)).toEqual([1, 2])
  expect(applyUse(x, { at: T0 / 1000, type: 'full', kind: 'seven_day', from: 80, to: 0 }).next.list.map(e => e.id)).toEqual([1, 3])
  // an expired Fable reset doesn't make a 5H-only drop read as Fable
  const m5 = [{ at: T0 / 1000, kind: 'five_hour', pct: 0, resetsAt: 'a', rs: 70 }]
  expect(seenUse(m5 as any, [{ kind: 'five_hour', pct: 0, resetsAt: 'a' }] as any, x)?.type).toBe('full')
})

test('extras: one use counts once after its 5H window has ended', () => {
  const m7 = { at: 1000, kind: 'seven_day', pct: 1, resetsAt: 'w', rs: 79 }, m5 = { at: 1060, kind: 'five_hour', pct: 0, resetsAt: 'a', rs: 60 }
  const wins = (r5: string) => [{ kind: 'five_hour', pct: 0, resetsAt: r5 }, { kind: 'seven_day', pct: 1, resetsAt: 'w' }]
  let x = loadExtras({ list: [{ id: 1, kind: 'reset', type: 'full', count: 3, expires: T0 }] }), claims = 0
  const scan = (samples: unknown[], r5: string) => {
    const use = seenUse(samples as any, wins(r5) as any, x)
    if (use && isNewUse(x, use)) { claims++; x = applyUse(x, use).next }
  }
  scan([m7], 'a')        // 7D drops first ...
  scan([m7, m5], 'a')    // ... then 5H: the same use
  scan([m7, m5], 'b')    // the 5H window ends, and its mark with it
  expect(x.list[0]?.count).toBe(2)
  expect(claims).toBe(2)
  // applyUse alone refuses it too (another session counted it meanwhile)
  expect(applyUse(x, { at: 1000, type: 'full', kind: 'seven_day', from: 80, to: 1 })).toEqual({ next: x, told: false })
})

// A 7D window at 100,000 units per 1%: 60%, a used reset, then 70%.
const RESET7 = iso(NOW + 2 * 86400e3), S0 = NOW / 1000
const reset7 = (more: unknown[] = []) => viewOf(5, 70, {
  wins: [{ kind: 'seven_day', pct: 70, resetsAt: RESET7, tokens: { ...tok, units: 13e6, listUnits: 13e6 } },
    { kind: 'five_hour', pct: 5, resetsAt: iso(NOW + 3600e3), tokens: { ...tok, units: 1e6, listUnits: 1e6 } }],
  samples: [{ at: S0 - 4 * 86400, kind: 'seven_day', pct: 60, lu: 6e6, resetsAt: RESET7 },
    { at: S0 - 3 * 86400, kind: 'seven_day', pct: 0, lu: 6e6, resetsAt: RESET7, rs: 60 },
    { at: S0 - 60, kind: 'seven_day', pct: 70, lu: 13e6, resetsAt: RESET7 }, ...more],
  history: trendDays(),
}) as any
// The words of a chart's tooltips: [first line, every other line] each.
const tipsOf = (svg: string) => [...svg.matchAll(/<text[^>]*>((?:<tspan[^>]*>[^<]*<\/tspan>)+)<\/text>/g)].map(m => [...m[1]!.matchAll(/>([^<]*)<\/tspan>/g)].map(t => t[1]!))

test('History: after a used reset, % of 7D counts the points it gave back', () => {
  expect(Math.round(historyView(reset7(), [], 7, null, NOW).per7)).toBe(100000)
})

test('7D pace: estimated weeks are measured past a used reset', () => {
  // this week: 20% by now.  The same work with a reset at 12% on the way.
  const plain = est7(40), ra = plain.wins[0]!.resetsAt
  const used = { ...plain, wins: [{ ...plain.wins[0]!, pct: 14 }], samples: [
    { at: S0 - 2 * 86400, kind: 'seven_day', pct: 6, resetsAt: ra }, { at: S0 - 86400, kind: 'seven_day', pct: 0, resetsAt: ra, rs: 6 },
    { at: S0 - 1, kind: 'seven_day', pct: 14, resetsAt: ra }] }
  const usual = (v: any) => tipsOf(historyView(v, [], 30, null, NOW).pace7!.svg).map(t => t.find(l => /^Usual ~/.test(l)))
  expect(usual(used)).toEqual(usual(plain))
})

test('Pace tooltips: after a used reset, the reading, not the old high', () => {
  const ra5 = iso(NOW + 3600e3), st5 = S0 - 4 * 3600
  const hv = historyView(reset7([
    { at: st5 + 1800, kind: 'five_hour', pct: 80, resetsAt: ra5 }, { at: st5 + 3600, kind: 'five_hour', pct: 0, resetsAt: ra5, rs: 80 },
    { at: st5 + 7200, kind: 'five_hour', pct: 5, resetsAt: ra5 }]), [], 7, null, NOW)
  const t5 = tipsOf(hv.pace!.svg).filter(t => /^1h 30m/.test(t[0]!)).flat()
  expect(t5.find(l => l.startsWith('This window'))).toMatch(/^This window 0%/)
  // 7D: 60% two and a half days... 60% until day 2, then 0% until just now
  const t7 = tipsOf(hv.pace7!.svg).map(t => t.find(l => l.startsWith('This week'))).filter(Boolean)
  expect(t7[7]).toMatch(/^This week 60%/)   // day 1.75
  expect(t7[12]).toMatch(/^This week 0%/)   // day 3
})

// Only where the clocks change on these days (New York); CI runs in UTC.
test('5H windows at 30D: each window on its own day when the clocks change', () => {
  const led = (start: number) => ({ kind: 'five_hour', resetsAt: iso((start + 18000) * 1000), start, end: start + 18000, pct: 50, seen: 0, units: 5e6, per1: 1e5,
    tokens: [0, 0, 0, 0], models: ['Opus'], outside: 0, weights: 'list', at: start, readings: 2, rule: 4, orule: 3 })
  const days = (y: number, m: number, d: number, h: number, mi: number) => {
    const t = new Date(y, m, d, h, mi).getTime() / 1000, v: any = { wins: [], samples: [], updatedAt: 0, history: { full: true, days: {} } }
    const svg = historyView(v, [led(t - 5 * 86400), led(t)] as any, 30, null, new Date(y, m, d + 9, 12).getTime()).windows!.svg
    return tipsOf(svg).filter(x => x.some(l => l === '1 window')).map(x => x[0])
  }
  if (new Date(2026, 10, 2).getTime() - new Date(2026, 10, 1).getTime() === 25 * 3600e3) {
    expect(days(2026, 10, 1, 23, 30)[1]).toMatch(/Nov 1$/)   // the 25th hour of the day
  }
  if (new Date(2026, 2, 9).getTime() - new Date(2026, 2, 8).getTime() === 23 * 3600e3) {
    const d = days(2026, 2, 9, 0, 30)
    expect(d.length).toBe(2)   // not on Mar 8 as well
    expect(d[1]).toMatch(/Mar 9$/)
  }
  const d = days(2026, 5, 10, 23, 30)
  expect(d[1]).toMatch(/Jun 10$/)
})

test('History labels: an idle day is 0%, and the rest of the start-up parts say their size', () => {
  const v = reset7()
  const ks = Object.keys(v.history.days).sort()
  delete v.history.days[ks.at(-2)!]
  Object.assign(v.history.days[ks.at(-1)!], { su: [200000, 150000, 3], sp: Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`P${i} MCP`, 5000 + i * 1000])) })
  const hv = historyView(v, [], 7, null, NOW)
  expect(hv.text.find(t => t.label === 'Daily')!.rest).toMatch(/ 0%( ·|$)/)
  expect(hv.text.find(t => t.label === 'Daily')!.rest).not.toMatch(/ 0% · .* 0%/)
  const tips = tipsOf(hv.suTrend!.svg).flat()
  expect(tips.find(l => / more/.test(l))).toBe('3 more, up to 7k each')
  expect(historyView({ ...v, samples: [], wins: [], money: { scale: 1, gap: null, turns: {} } }, [], 7, null, NOW).text.find(t => t.label === 'Daily')!.rest).toMatch(/ ~?\$0( ·|$)/)
})

// A session from its start, with every call it makes answered here.
const startSession = async ($: any, on: any, o: { usage: () => unknown; run: (argv: string[]) => unknown; store?: Record<string, unknown>; view?: unknown; more?: Record<string, [string, unknown]> }) => {
  const got = { views: [] as any[], sets: [] as [string, any][], toasts: [] as string[], argvs: [] as string[][] }
  on('process.run', (_: unknown, e: any) => {
    const argv = [...(e.argv ?? [])] as string[]
    got.argvs.push(argv)
    const out = argv.includes('-c') ? '3' : o.run(argv)
    return { value: { exitCode: out === null ? 1 : 0, stdout: typeof out === 'string' ? out : JSON.stringify(out), stderr: '' } } as any
  })
  on('command.register', () => ({ value: { command: 'manapool' } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'test-session' }))
  on('session.usage', () => ({ value: o.usage() }) as any)
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('fs.read', () => ({ value: '{"version":"0.0.0"}' }))
  on('store.get', (_: unknown, e: any) => ({ value: o.store?.[e?.key] }))
  on('store.set', () => ({ value: undefined }))
  on('store.keys', () => ({ value: [] }))
  on('store.delete', () => ({ value: undefined }))
  on('ui.toast', (_: unknown, e: any) => { got.toasts.push(JSON.stringify(e)); return { value: undefined } })
  on('ui.notify', () => ({ value: { isSent: true, channel: 'client' as const } }))
  on('clock.now', () => ({ value: Date.now() }))
  on('clock.sleep', () => ({ value: undefined }))
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId ?? 'k' }))
  on('turn.complete', () => ({ text: '' }))
  on('state.set', (_: unknown, e: any) => {
    got.sets.push([e.key, e.value?.value])
    if (e.key === 'view') got.views.push(e.value?.value)
    return { value: { isSet: true, version: 2 } }
  })
  seedState(on, { view: ['view-3', o.view ?? viewOf(12, 30)], mode: ['mode-3', 'full'], ...o.more })
  return got
}
const SCANNED = { _samples: [], _check: null, _session: undefined }

test('API key: typed-in resets and credits are kept, and their reminder goes out', async ($, on) => {
  on('clock.every', () => ({ value: undefined }))
  const got = await startSession($, on, {
    usage: () => ({ startedAt: Date.now() - 600e3, rateLimits: [], cost: { usd: 0.07 } }),
    run: argv => (argv.some(a => a.startsWith('--claim=')) ? { claimed: true } : SCANNED),
    store: { extras: { list: [{ id: 1, kind: 'credit', amount: 100, name: 'API credits', expires: NOW + 2 * DY }] } },
    view: { wins: [], samples: [], updatedAt: 0 },
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as any)
  await wait(400)
  expect(got.views.filter(Boolean).find(v => v.money)?.extras?.list?.length).toBe(1)
  expect(got.toasts.some(t => /API credits expires/.test(t))).toBe(true)
})

test('5H runs out: a claim with no answer is asked again, then sent once', async ($, on) => {
  on('clock.every', () => ({ value: undefined }))
  let asked = 0, answers = false
  const got = await startSession($, on, {
    usage: () => ({ rateLimits: [{ kind: 'five_hour', percentUsed: 100, resetsAt: iso(NOW + 2 * 3600e3) }] }),
    run: argv => (argv.some(a => a.startsWith('--claim=wall5h')) ? (asked++, answers ? { claimed: true } : null) : SCANNED),
  })
  const reached = () => got.toasts.filter(t => /5H limit reached/.test(t)).length
  const turn = async (id: string) => {
    await ($ as any).turn.start({ turnId: id, text: 'hi' })
    await ($ as any).turn.complete({ turnId: id, text: '', answer: '', reason: 'answer' })
    await wait(400)
  }
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as any)
  await wait(400)
  expect(asked > 0).toBe(true)
  expect(reached()).toBe(0)
  answers = true
  await turn('a')
  expect(reached()).toBe(1)
  const n = asked
  await turn('b')
  expect([asked, reached()]).toEqual([n, 1])
})

// The list was read for the days up to yesterday, and midnight has passed
// since.  A turn's end brings the next refresh.
const midnight = async ($: any, on: any, paneOpen: boolean, day = '') => {
  on('clock.every', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: paneOpen ? [{ id: 'manapool-history', isShown: true, isFocused: false }] : [] }))
  const stale = { from: dayKeyOf(+dayBack(7)), to: YESTERDAY, at: NOW - 7200e3, rows: drillRows() }
  const got = await startSession($, on, {
    usage: () => ({ rateLimits: [] }),
    run: argv => (argv.includes('--sessions') ? { sessions: [], why: {}, parts: {}, agents: {}, voice: [] } : SCANNED),
    more: { range: ['range-1', 7], drill: ['drill-1', { day, project: '' }], sess: ['sess-1', stale] },
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as any)
  await ($ as any).turn.start({ turnId: 'a', text: 'hi' })
  await ($ as any).turn.complete({ turnId: 'a', text: '', answer: '', reason: 'answer' })
  await wait(400)
  return { reads: got.argvs.filter(a => a.includes('--sessions')).length, sets: got.sets }
}
test('Drill-down left open past midnight: the sessions are read again for the new day', async ($, on) => {
  const { reads, sets } = await midnight($, on, true, dayKeyOf(+dayBack(7)))
  expect(reads > 0).toBe(true)
  const last = sets.filter(([k]) => k === 'sess').at(-1)?.[1]
  expect([last?.from, last?.to, last?.loading]).toEqual([dayKeyOf(+dayBack(6)), TODAY, undefined])
  // the day picked has left the range: back to all days
  expect(sets.find(([k]) => k === 'drill')?.[1]?.day).toBe('')
})
test('Past midnight with the History pane closed: nothing is read', async ($, on) => {
  expect((await midnight($, on, false)).reads).toBe(0)
})
