// Band tests: run with `claude plugin test .` from the repository root.
// Each test seeds the mod's saved numbers (the `view` value) as a scan would
// leave them, draws the band above the prompt, and reads its words back.
// No scan runs: nothing here reads transcripts or starts Python.
import { expect, test } from 'claude-code/testing'
import type { Mounted } from 'claude-code/testing'
import { lookFromScene, lookOf, mixV, paint, setLook, swatchSvg } from '../hooks/look.js'
import { historyReply, sinceReset } from '../hooks/numbers.js'
import { rowsFor } from '../hooks/typeahead.js'
import { applyUse, bandRow, creditsCommand, dueReminders, loadExtras, parseWhen, resetsCommand, seenUse, useOne } from '../hooks/extras.js'
import { dataStatus } from '../hooks/manual.js'

const NOW = Date.now()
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
const openHistory = ($: any, on: any, view: unknown, range = 7, ledger: unknown[] = [], more: Record<string, [string, unknown]> = {}) => {
  seedState(on, { hist: ['hist-1', view], range: ['range-1', range], ...more })
  on('store.get', (_: unknown, e: any) => ({ value: e?.key === 'ledger' ? ledger : [] }))
  return $.ui.mount({ plugin: 'manapool', component: 'Pane', requestId: 'manapool-history', surface: 'desktop',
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
const words = async (ui: any) => ((await ui.findAll({ type: 'Text' })) as any[]).map(t => t.text).join(' | ')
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
  expect(w).toMatch(/Fine/)
  expect(w).not.toMatch(/auto-compacted/)
  await ui.unmount()
})

test('desktop: a "<0.01%" label is escaped inside the pill drawing', async ($, on) => {
  const turn = { t: NOW / 1000 - 600, u: 1, h: 0, f: 1, n: 1, subs: 0, out: 10, ctx: 1000, k: 'sonnet', on: { sonnet: 1 }, onf: { sonnet: 1 } }
  seed(on, viewOf(12, 30, { session: { ...SESSION, compactionsAll: 0, turns: [turn], turnCount: 1 } }), 'mini')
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
    expect(all).not.toMatch(/stroke="#fe5166" stroke-width="1\.5" stroke-linejoin/)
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

// /manapool close, mini and full: the panes' close and the band's ⊖/⊕ from the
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

// The refresh spinner turns without redrawing the band, so a click on ▤, ⓘ or
// ⊕/⊖ is never lost to a redraw.  Terminal: its own region on its own clock.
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
    seedState(on, { hist: ['hist-1', viewOf(12, 30, { check: CHECK, session: SESSION })], range: ['range-1', 7] })
    on('store.get', () => ({ value: [] }))
    const ui = await $.ui.mount(pane('manapool-history', 'Mana Pool History'))
    const all = JSON.stringify(await ui.findAll({} as any))
    for (const part of ['History', 'Theme', '7D', '30D', '90D']) expect(all).toContain(part)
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
  test(`colour: band words use the theme colours, not hex (${surface})`, async ($, on) => {
    seedState(on, { view: ['view-3', viewOf(88, 30, { check: CHECK, session: SESSION })], look: ['look-1', 'ruby'] })
    const ui = await $.ui.mount(BAND(surface))
    const texts = ((await ui.findAll({ type: 'Text' } as any)) as any[]).map(t => t.props?.color).filter(Boolean)
    // the terminal's turn strip keeps the Dark violet and grey (a Text can't follow the mode)
    const hex = texts.filter((c: string) => c.startsWith('#') && !(surface === 'terminal' && /^#(a38df8|736969)$/.test(c)))
    expect(hex).toEqual([])
    expect(texts).toContain('error') // 88% of 5H: three steps, the top one
    await ui.unmount()
  })
}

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
  expect(sw).toContain('#eac75e')
  expect(sw).toContain('fill="#eac75e"')
  expect(sw).toMatch(/prefers-color-scheme:light\)\{\.qfeac75eeabf31\{fill:#eabf31\}/)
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
  seed(on, viewOf(12, 30, { check: CHECK, session: SESSION, fit, samples: STATUS_SAMPLES, history, unpriced: { 'claude-mythos-preview': 12 } }))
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
  expect(spec?.argumentHint).toBe('history | resets | credits | theme | mini | full | export | share | close | test-notify')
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
const keyView = (extra: Record<string, unknown> = {}) => ({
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
    expect(all).not.toContain('No limit data')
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
  const view = keyView({ history: { full: true, days: { [key]: { m: { opus: 500000 }, p: { x: 500000 }, h: Array(24).fill(0), r: 0, n: 1, e: 900000 } } } })
  const ui = await openHistory($, on, view)
  const all = JSON.stringify(await ui.findAll({} as any))
  expect(all).toMatch(/Today ~\$1\.00/)
  expect(all).toMatch(/7 days ~\$1\.00/)
  expect(all).not.toContain('7D used')
  expect(all).not.toContain('5H windows')
  expect(all).not.toMatch(/Elsewhere/)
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
  expect(text).not.toMatch(/No limit data/)
})

// API-key mode end to end: no reading and nothing paid says "No limit data
// yet"; a turn that /cost charged switches to dollars, with the scan run at
// list prices and that turn's cost paired to the scan's turn; a reading
// (a subscription) switches back to the meter.
test('API key: detection, pairing and the switch back to the meter', async ($, on) => {
  const views: any[] = [], scans: string[][] = []
  let usd = 1.0, limits: any[] = [], startAt = Date.now()
  on('process.run', (_: unknown, e: any) => {
    const argv = [...(e.argv ?? [])] as string[]
    if (argv.includes('-c')) return { value: { exitCode: 0, stdout: '3', stderr: '' } } as any
    scans.push(argv)
    const turn = { ...KEY_TURN, t: Math.round(startAt / 1000) }
    const out = { _samples: [], _check: null, _session: { ...SESSION, turns: [turn], turnCount: 1 } }
    return { value: { exitCode: 0, stdout: JSON.stringify(out), stderr: '' } } as any
  })
  on('command.register', () => ({ value: { command: 'manapool' } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'test-session' }))
  on('session.usage', () => ({ value: { rateLimits: limits, cost: { usd }, promptCache: { isWarm: true, ttl: '5m' } } }) as any)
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
  expect(since(0).some(v => /No limit data yet/.test(String(v.error)))).toBe(true)
  expect(since(0).some(v => v.money)).toBe(false)

  // one paid turn: /cost goes from $1.00 to $1.12
  let mark = views.length
  startAt = Date.now()
  await ($ as any).turn.start({ turnId: 'k1', text: 'hi' })
  usd = 1.12
  await ($ as any).turn.complete({ turnId: 'k1', text: '', answer: '', reason: 'answer' })
  await wait(400)
  expect(scans.at(-1)).toContain('--list')
  const paidView = since(mark).find(v => v.money)
  expect(paidView?.wins).toEqual([])
  expect(paidView?.error).toBeFalsy()
  expect(paidView?.money?.session).toBe(1.12)
  expect(paidView?.money?.ttlMs).toBe(300000)
  expect(Math.abs((paidView?.money?.turns[String(Math.round(startAt / 1000))] ?? 0) - 0.12) < 1e-9).toBe(true)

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
    null, 'x',
  ], used: { at: 'x' } })
  expect(x.list.map(e => e.id)).toEqual([1])
  expect(x.used).toBeUndefined()
  expect(loadExtras('junk')).toEqual({ list: [] })
})

test('extras: a used reset counts down the one that expires first', () => {
  const x = loadExtras({ list: [
    { id: 1, kind: 'reset', type: 'full', count: 1, expires: at(20, 9) },
    { id: 2, kind: 'reset', type: 'full', count: 1, expires: at(10, 17) },
    { id: 3, kind: 'reset', type: 'fable', count: 1, expires: at(9, 17) },
  ] })
  expect(useOne(x, 'full')?.list.map(e => e.id)).toEqual([1, 3])
  expect(useOne(x, 'fable')?.list.map(e => e.id)).toEqual([1, 2])
  expect(useOne(x)?.list.map(e => e.id)).toEqual([1, 2])  // no type: the first of any
  expect(useOne(loadExtras(undefined), 'full')).toBe(null)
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
