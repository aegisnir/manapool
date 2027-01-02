import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Check, Drill, LedgerRow, Money, Sample, Sess, SessAgent, SessParts, SessRow, SessWhy, Session, View, Win } from '../types'
import { CMD, KEEP_SESSION_MS, MAX_LEDGER, MAX_SESSIONS, NO_TOKENS, SPAN, TTL_MS, UNITS_PER_USD, WALL_MS, advisorText, cap, clock, derive, dollarTxt, dur, esc, fmt, historyReply, median, pctTxt, priceGap, sinceReset, summaryText, whyView } from './numbers.js'
import type { Pill } from './numbers.js'
import { STATUS, WORD, CTX_COLS, CTX_INKS, DEFAULT_LOOK, pair, FONT, HIST, INK, LOOKS, LOOK_NAMES, LVL, LVL_KEY, ME, MODEL_COL, NEW, SEP, SPIN_SVG, SURFACE, SWITCH_ON, darkOf, hexOk, lookFromScene, lookOf, mix, paint, palette, setLook, shiftEnd, shiftStart, swatchSvg, switchSvg, tipOk, toLook, toneKey } from './look.js'
import type { LookName, Ok, WordLevel } from './look.js'
import { costlyBars, fullId, fullIds, historyView, keyOfDay, sharePct } from './history.js'
import type { Chart, HistRange } from './history.js'
import { manualText } from './manual.js'
import { AGENT_ROWS, DRILL_ROWS, VOICE_TAG, agentList, agentsTxt, drillCsv, drillFile, drillList, drillWhy, lengthTxt, partsWork, shareTxt, startTxt, workTxt } from './drill.js'
import type { AgentList, DrillScale } from './drill.js'
import { TREE, rowsFor } from './typeahead.js'
import { applyUse, bandRow, creditsCommand, dueReminders, isNewUse, loadExtras, pruneExtras, resetsCommand, seenUse, useText } from './extras.js'

// The side pane's id.
const PANE = 'manapool'

// How wide 12 px system type draws a label (an SVG can't measure its own
// text, and nothing in a mod can).  Each character's advance in SF Pro at
// 12 px, regular then medium, measured in a browser on macOS (2026-12-10);
// a character not in the table counts as a wide one.  2% on top for
// rounding and kerning (checked against the browser: every status word
// fits, with 1 to 5 px to spare).  Segoe UI and Roboto mostly draw
// narrower than SF Pro.  Erring wide only widens a gap.
// tabular: every digit as wide as the widest, as tabular-nums draws them.
const W_CHARS = " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~·…×–—≈"
const W_REG = [3.38,3.73,5.73,7.56,7.56,11.1,8.54,3.56,4.58,4.58,5.66,7.56,3.56,5.66,3.56,3.66,7.56,5.57,7.24,7.52,7.72,7.42,7.64,6.83,7.66,7.64,3.56,3.56,7.56,7.56,7.56,6.15,11.02,8.09,7.89,8.59,8.72,7.15,6.87,8.96,8.91,3.21,6.46,7.9,6.81,10.49,8.91,9.26,7.62,9.26,7.84,7.65,7.61,8.85,8.09,11.61,8.14,7.86,7.94,4.58,3.66,4.58,7.56,7,6,6.62,7.37,6.71,7.37,6.86,4.34,7.31,7.06,2.96,2.96,6.52,3.04,10.44,7,7.09,7.32,7.31,4.57,6.28,4.36,7,6.5,9.29,6.29,6.52,6.47,4.58,3.11,4.58,7.56,3.56,9.66,7.56,7,10.49,7.56]
const W_MED = [3.28,3.91,6.09,7.72,7.72,11.54,8.67,3.77,4.77,4.77,5.71,7.72,3.77,5.71,3.77,3.77,7.78,5.76,7.4,7.69,7.9,7.6,7.83,6.97,7.89,7.83,3.77,3.77,7.72,7.72,7.72,6.33,11.05,8.32,8.03,8.69,8.8,7.25,6.97,9.01,9.07,3.42,6.71,8.11,6.92,10.62,9.01,9.32,7.78,9.32,8,7.8,7.71,8.94,8.27,11.78,8.35,8.07,8,4.77,3.77,4.77,7.72,7.18,6,6.77,7.52,6.83,7.52,6.97,4.53,7.46,7.24,3.12,3.12,6.75,3.21,10.69,7.18,7.21,7.47,7.46,4.79,6.45,4.56,7.18,6.67,9.59,6.52,6.73,6.58,4.77,3.27,4.77,7.72,3.77,10.25,7.72,7.18,10.62,7.72]
const textPx = (label: string, medium = false, tabular = false) => {
  const t = medium ? W_MED : W_REG
  const digit = medium ? 7.9 : 7.72
  let w = 0
  for (const ch of label) {
    const i = W_CHARS.indexOf(ch)
    w += tabular && ch >= '0' && ch <= '9' ? digit : i < 0 ? 11 : t[i]!
  }
  return Math.ceil(w * 1.02)
}

// Status circles share a lift with the band's bars: a soft drop shadow and
// a faint edge.  Dark's shadow is deeper (a light one vanishes on a dark
// band).  .ed: an edge in the shape's own colour, at 40% (45% in Light).
// .en: a neutral edge for shapes of several colours (the context bar) or one
// solid colour (a status circle), where an edge in the shape's own colour
// would not show: white in Dark, black in Light, faint.
const LIFT_CSS = `<style>.ed{stroke-opacity:.4}.en{stroke:#fff;stroke-opacity:.14}.fs{flood-opacity:.45}` +
  `@media (prefers-color-scheme:light){.ed{stroke-opacity:.45}.en{stroke:#000;stroke-opacity:.16}.fs{flood-opacity:.18}}</style>`
const shadowDef = (id: string) =>
  `<filter id="${id}" x="-10%" y="-40%" width="120%" height="200%"><feDropShadow class="fs" dx="0" dy="1" stdDeviation="1" flood-color="#000"/></filter>`
// A status symbol's mark, drawn in a 13 px circle, by level: 0 green
// check, 1 blue "i", 2 amber triangle in dark ink; 3 red cross in white
// (APCA Lc 70, where dark ink on Runenir's red was 37), as Apple's own
// red symbols carry a white mark.  Each mark is centred by eye: the check
// sits 0.2 px above its box's middle, the triangle 0.3 px below.
const SYM = [
  '<path d="M3.65 6.6 5.65 8.6 9.35 4.4" fill="none" stroke="#1d1d1d" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  '<circle cx="6.5" cy="3.9" r="1" fill="#1d1d1d"/><path d="M6.5 6v3.4" stroke="#1d1d1d" stroke-width="1.7" stroke-linecap="round"/>',
  '<path d="M6.5 3.9 9.3 8.9H3.7Z" fill="#1d1d1d" stroke="#1d1d1d" stroke-width="0.8" stroke-linejoin="round"/>',
  '<path d="M4.4 4.4 8.6 8.6M8.6 4.4 4.4 8.6" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/>',
]
// A status word's level, as the symbols number them.
const LVL_OF: Record<WordLevel, number> = { success: 0, warning: 2, error: 3 }
// The other way: a pill level's status-word colours [Dark, Light], none for blue (1).
const WORD_AT: Partial<Record<number, readonly [string, string]>> = { 0: WORD.success, 2: WORD.warning, 3: WORD.error }
// A status symbol: the 13 px circle in Runenir's status colour (STATUS, the
// same in both modes), its mark, and a glow in its own colour: Runenir's
// NSFW switch glow (55%), scaled for a 13 px circle.  No shadow and no edge
// (Ben turned both down, 2026-12-10; the black edge made the red read darker
// than #fc094c).
// An SVG here is drawn as an image, so anything past its box is cut off.  A
// blur filter's glow reaches ~10 px and would end in a hard line at the top
// and bottom of a 20 px row, so the glow is a radial fade that reaches
// exactly SYM_R from the centre and is gone at the box's edge.
// cx, cy: the circle's centre; r: the glow's reach, at most the distance
// to the box's nearest edge (SYM_R in a 20 px row, less in a shorter one).
const SYM_R = 10
const statusSymbol = (lvl: number, uid: string, cx: number, cy: number, r = SYM_R) => {
  const col = STATUS[lvl] ?? STATUS[0]!
  const at = (px: number) => (px / r).toFixed(3) // a radius as the gradient's offset
  return `<defs><radialGradient id="${uid}g"><stop offset="${at(6.5)}" stop-color="${col}" stop-opacity="0.55"/>` +
    `<stop offset="${at((6.5 + r) / 2)}" stop-color="${col}" stop-opacity="0.2"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></radialGradient></defs>` +
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#${uid}g)"/><circle cx="${cx}" cy="${cy}" r="6.5" fill="${col}"/>` +
    `<g transform="translate(${cx - 6.5} ${cy - 6.5})">${SYM[lvl] ?? SYM[0]}</g>`
}
// The status symbol before a status word, as tall as a band row (16 px,
// as Full's symbol rows), so the glow reaches 1.5 px past the circle there.
// shortcut: the glow wants 20 px rows (SYM_R); raise ICON_H and the rows'
// 16 to 20 once a taller band is agreed.
const ICON_H = 16, ICON_W = 21 // whole pixels, so the app never scales it: the circle, then a 4.5 px gap
const symIcon = (lvl: number, uid: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ICON_W} ${ICON_H}" width="${ICON_W}" height="${ICON_H}">` +
  `${statusSymbol(lvl, uid, SYM_R, ICON_H / 2, Math.min(SYM_R, ICON_H / 2))}</svg>`

// A status word: green, amber or red words in Runenir's status colours in
// Dark, a step darker in Light (WORD in look.ts).
// - The desktop and phone draw the word as an image, with its status symbol
//   in front.  A Text colour is one value (the app turned down a CSS
//   light-dark() pair and drew plain ink, 2026-12-10), but an image follows
//   the app's mode through prefers-color-scheme, as the bars do.  The cost:
//   an image word can't be selected or wrap, and its width is worked out
//   here (textPx).  `icon: false` leaves the symbol off: a percent, whose bar
//   beside it carries the level.  `maxPx` cuts the word with an ellipsis to
//   fit that width, symbol included.
// - `message`: a long text that may wrap or be cut (an error).  It stays a
//   Text in the band's own ink with the symbol in front, as Apple shows a
//   long error: the symbol carries the colour.
// - The terminal: a Text in the theme's key, no symbol (it follows the
//   person's terminal theme).
// el: the surface's Text, Svg and Box (Svg undefined on the terminal).
type WordOpts = {
  key?: string; weight?: 'medium'; tabular?: boolean; dim?: boolean
  icon?: boolean; size?: 'footnote' | 'caption'
  maxPx?: number                    // the most room the image may take
  message?: 'wrap' | 'truncate'     // a long text: ink Text with the symbol
}
const wordImg = (l: WordLevel, t: string, o: WordOpts) => {
  const icon = o.icon !== false, medium = o.weight === 'medium', x0 = icon ? ICON_W : 0
  const fit = (s: string) => x0 + textPx(s, medium, o.tabular)
  let txt = t
  if (o.maxPx !== undefined && fit(txt) > o.maxPx) {
    // Drop characters until the cut word and its ellipsis fit.
    while (txt.length > 1 && fit(`${txt.trimEnd()}…`) > o.maxPx) txt = txt.slice(0, -1)
    txt = `${txt.trimEnd()}…`
  }
  const w = fit(txt), [dark, light] = WORD[l], uid = `sw${o.key ?? ''}${LVL_OF[l]}`
  return {
    w, txt,
    src: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${ICON_H}" width="${w}" height="${ICON_H}">` +
      `<style>.w{fill:${dark}}@media (prefers-color-scheme:light){.w{fill:${light}}}</style>` +
      (icon ? statusSymbol(LVL_OF[l], uid, SYM_R, ICON_H / 2, Math.min(SYM_R, ICON_H / 2)) : '') +
      `<text class="w" x="${x0}" y="${Math.round(ICON_H / 2 + 4)}" ${FONT} font-size="12"` +
      `${medium ? ' font-weight="500"' : ''}${o.tabular ? ' style="font-variant-numeric:tabular-nums"' : ''}` +
      `${o.dim ? ' opacity="0.6"' : ''}>${esc(txt)}</text></svg>`,
  }
}
const statusWord = (el: { Text: any; Svg: any; Box: any }, l: WordLevel, t: string, o: WordOpts = {}) => {
  const { Text, Svg, Box } = el
  if (!Svg) {
    return <Text key={o.key} size={o.size ?? 'footnote'} weight={o.weight} tabular={o.tabular} dimColor={o.dim} color={l}
      wrap={o.message === 'truncate' ? 'truncate' : undefined}>{t}</Text>
  }
  if (o.message) {
    const uid = `sw${o.key ?? ''}${LVL_OF[l]}`
    return (
      <Box key={o.key} flexShrink={1} minWidth={0} alignItems={o.message === 'wrap' ? 'flex-start' : 'center'}>
        <Box flexShrink={0}><Svg source={symIcon(LVL_OF[l], uid)} alt="" width={ICON_W} height={ICON_H} /></Box>
        <Text size={o.size ?? 'footnote'} wrap={o.message === 'truncate' ? 'truncate' : undefined}>{t}</Text>
      </Box>
    )
  }
  const img = wordImg(l, t, o)
  return <Box key={o.key} flexShrink={0}><Svg source={img.src} alt={img.txt} width={img.w} height={ICON_H} /></Box>
}
const BUILD = '2026-12-10.4' // bump on each edit: the store's `loaded` key shows which build is running
const view = atom({ plugin: 'manapool', key: 'view' } as const, null, { shape: 'view-3' })
const mode = atom({ plugin: 'manapool', key: 'mode' } as const, 'full', { shape: 'mode-3' })
const lastReply = atom({ plugin: 'manapool', key: 'lastReply' } as const, null, { shape: 'last-3' })
const busyAtom = atom({ plugin: 'manapool', key: 'busy' } as const, false, { shape: 'busy-3' })
const rangeAtom = atom({ plugin: 'manapool', key: 'range' } as const, 30, { shape: 'range-1' })
// Theme.  Five values; the atoms redraw the band and History pane when they
// change, and the store keeps all but runenirHere for later sessions.
// - look: Mana Pool's own colour (see LOOKS), used with sync off or without Runenir.
// - runenir: the last colour the Runenir theme mod set ('' = none seen).  The
//   store keeps it: a Mana Pool reload does not make Runenir set it again.
// - sync: Sync with Runenir, on by default.  On, and with Runenir here, the
//   two share one colour: picking one in Mana Pool runs /runenir, and a
//   /runenir pick reaches Mana Pool through the theme.set hook.
// - runenirHere: Runenir is loaded in this session (session-only).
// - runenirOff: Runenir is installed but turned off (/runenir off), 0.9.0.
//   Each mod's store is its own, so Mana Pool can't read Runenir's `off`
//   flag: it notes the theme being cleared instead (the theme.clear hook)
//   and keeps that in its own store, because a Runenir that is off sets no
//   theme at the next start while its /runenir command is still listed.
const lookAtom = atom({ plugin: 'manapool', key: 'look' } as const, 'onyx', { shape: 'look-1' })
const runenirAtom = atom({ plugin: 'manapool', key: 'runenir' } as const, '', { shape: 'runenir-1' })
const syncAtom = atom({ plugin: 'manapool', key: 'sync' } as const, true, { shape: 'sync-1' })
const runenirHereAtom = atom({ plugin: 'manapool', key: 'runenirHere' } as const, false, { shape: 'runenirhere-1' })
const runenirOffAtom = atom({ plugin: 'manapool', key: 'runenirOff' } as const, false, { shape: 'runeniroff-1' })
// The History pane's own copy of the numbers.  The desktop app can lose a
// redraw of a pane this heavy (about 200k characters of charts) when another
// redraw lands while it is still drawing: the old drawing stays up with dead
// buttons.  `view` changes every 30 s and several times per refresh, so the
// pane reading it redrew constantly and a range press often collided.  This
// copy changes at most every 5 minutes (sooner for the first draw and when the
// older days finish loading), so the pane redraws almost only when pressed.
const histAtom = atom({ plugin: 'manapool', key: 'hist' } as const, null, { shape: 'hist-1' })
const HIST_EVERY_MS = 5 * 60 * 1000
// The History drill-down (drill.ts): which day and project are open (null:
// the charts), and the sessions read for the range.  Session-only: the
// sessions are read from the transcripts when asked, never kept.
const drillAtom = atom({ plugin: 'manapool', key: 'drill' } as const, null, { shape: 'drill-1' })
const sessAtom = atom({ plugin: 'manapool', key: 'sess' } as const, null, { shape: 'sess-1' })
// Costliest sessions (the Cost view): the session whose subagents are listed
// under its row ('' for none, so one list at a time).  Its own small state:
// the drill-down keeps its open session in drillAtom, which is null while
// the charts show.
const costOpenAtom = atom({ plugin: 'manapool', key: 'costOpen' } as const, '', { shape: 'costopen-1' })
// Hide Names: projects show as Project 1, 2... in the History pane and its
// export, for screenshots.  The store keeps it for later sessions.
const namesAtom = atom({ plugin: 'manapool', key: 'hideNames' } as const, false, { shape: 'names-1' })
// History's three views (0.10.0): the app draws at most about 256 KB of
// charts in one pane, and one pane of every chart passed it on a busy
// account (Hours dropped at 30D, Re-reading at 90D).  Each view is drawn
// alone, with its own budget.
type HView = 'limits' | 'activity' | 'cost'
const hviewAtom = atom({ plugin: 'manapool', key: 'hview' } as const, 'limits', { shape: 'hview-1' })
// The start-up part picked in Cost's parts table, drawn alone (null: none).
const pickAtom = atom({ plugin: 'manapool', key: 'pick' } as const, null, { shape: 'pick-1' })
// The History pane's id.
const HPANE = `${PANE}-history`
// /manapool share: where the file goes (next to the CSV export), and the
// GitHub issue form the user attaches it to by hand.  The full https://
// address, so the reply can draw it as a link to click.
const SHARE_PATH = '~/Documents/Mana Pool/manapool-share.json'
const SHARE_FORM = 'https://github.com/aegisnir/manapool/issues/new?template=share.yml'
// The words /manapool takes.  They show dim after the name while it's typed
// (the way /runenir lists its colours), so nobody has to open the manual to
// find them.  Add a word here when the command below learns a new one.
const ARGS = TREE.map(w => w.word)  // the same words the typeahead offers (typeahead.ts)

// A window's percent only ever goes up: a lower reading is stale (an older
// copy of the mod in another session), so the log is cleaned on every read.
// The one exception is a used limit reset (rs): it starts the count again.
// Same rule as scan.py's clean().
const clean = (list: Sample[]): Sample[] => {
  const top = new Map<string, number>()
  return [...list].sort((a, b) => a.at - b.at).filter(s => {
    const k = `${s.kind}|${s.resetsAt ?? ''}`
    const t = top.get(k) ?? -1
    if (s.rs === undefined && s.pct <= t) return false
    top.set(k, s.pct)
    return true
  })
}

// below: per pill, when it first dropped under each level it has toasted (ms).
// Saved before 0.7.2 without it.
type AlertState = { prev: { cost: number; detail: number }; fired: { cost: number[]; detail: number[] }; below?: { cost: Record<number, number>; detail: Record<number, number> } }
// A toasted level re-arms only after the pill has stayed under it this long,
// so a pill that flickers across a threshold toasts once, not on every crossing.
const REARM_MS = 15 * 60 * 1000
type RunResult = { exitCode: number; stdout: string; stderr: string }
type IO = {
  usage: () => Promise<any>
  usageBreak: () => Promise<any>
  model: () => Promise<string>
  now: () => Promise<number>
  scan: (args: string[], stdin: string, timeoutMs?: number) => Promise<RunResult>
  id: () => Promise<string>
  get: (k: string) => Promise<unknown>
  set: (k: string, val: unknown) => Promise<void>
  keys: () => Promise<string[]>
  del: (k: string) => Promise<void>
  show: (fn: (v: View | null) => View | null) => Promise<void>
  hist: (fn: (v: View | null) => View | null) => Promise<void>
  toast: (text: string) => void
  notify: (text: string) => Promise<any>
  osa: (text: string) => Promise<RunResult>
  lastReply: () => Promise<number | null>
  newDay: () => Promise<void>
}

// The theme as it stands: each value, and the look to draw.  Read while
// drawing, so the band and pane redraw when any of them changes.
async function themeNow($: any) {
  const own = toLook(await read($, lookAtom)) ?? DEFAULT_LOOK
  const seen = toLook(await read($, runenirAtom))
  const sync = (await read($, syncAtom)) !== false
  const here = (await read($, runenirHereAtom)) === true
  const off = here && (await read($, runenirOffAtom)) === true
  // Synced: sync is on and Runenir is here and on, to share with.  While
  // Runenir is off a Theme menu pick changes Mana Pool alone, so it never
  // turns Runenir back on.
  const synced = sync && here && !off
  return { own, seen, sync, here, off, synced, look: lookOf(own, seen, synced) }
}
// Picks a colour (the Theme menu; /manapool theme when not synced).  Mana Pool's own colour
// always changes, so it is ready if sync is turned off.  Synced, Runenir
// changes too: /runenir is run as if typed (its reply shows in the chat, and it
// waits until Claude is idle).  Mana Pool shows the colour at once rather than
// waiting for Runenir's theme to come back through the theme.set hook; if
// Runenir refuses, Mana Pool goes back to Runenir's colour and says why.
async function pickLook($: any, n: LookName, synced: boolean) {
  await update($, lookAtom, () => n)
  await $.store.set('look', n).catch(() => undefined)
  if (!synced) return
  const before = await read($, runenirAtom)
  await update($, runenirAtom, () => n)
  // Not awaited: the command runs once the session is idle, and a menu pick
  // must not wait for that.
  $.command.run({ command: 'runenir', args: n }).catch(async (err: unknown) => {
    await update($, runenirAtom, () => before).catch(() => undefined)
    $.ui.toast(`Runenir did not change: ${String((err as Error)?.message ?? err).slice(0, 120)}`)
  })
}
// The app's theme was cleared (the theme.clear hook; /runenir off).  If
// Runenir was on, Mana Pool goes back to the default, Onyx, at once, synced
// or not: plain grey is the one colour that sits on any theme, and the app
// is back to its own look.  A colour picked after that (Runenir already off)
// is left alone by a later clear.  Then Runenir counts as off until it sets a
// theme again.  Not covered by the band tests: the test kit can't raise
// theme.clear (checked live instead).  Never throws.
async function runenirCleared($: any) {
  // Read before the flag below changes what "off" means.
  const was = await themeNow($).catch(() => undefined)
  if (was?.here && !was.off) {
    await update($, lookAtom, () => DEFAULT_LOOK).catch(() => undefined)
    await $.store.set('look', DEFAULT_LOOK).catch(() => undefined)
  }
  await update($, runenirOffAtom, () => true).catch(() => undefined)
  await $.store.set('runenirOff', true).catch(() => undefined)
}
// The Sync switch's last change, so the redraw right after a click slides the
// knob (switchSvg's `from`) and later redraws don't replay the slide.
// shortcut: module-level, so a reload forgets it (the switch then just shows
// the saved value, unanimated).
let syncSlide = { from: true, at: 0 }
// Turns Sync with Runenir on or off, and remembers it.  Turning it off keeps
// the colour on screen (it becomes Mana Pool's own), so nothing jumps.
async function setSync($: any, turnOn: boolean, showing: LookName) {
  syncSlide = { from: !turnOn, at: Date.now() }
  if (!turnOn) {
    await update($, lookAtom, () => showing)
    await $.store.set('look', showing).catch(() => undefined)
  }
  await update($, syncAtom, () => turnOn)
  await $.store.set('sync', turnOn).catch(() => undefined)
}
// Hide Names, the same way: the knob's last change (see syncSlide), and the
// saved value.
let namesSlide = { from: false, at: 0 }
async function setNames($: any, hide: boolean) {
  namesSlide = { from: !hide, at: Date.now() }
  await update($, namesAtom, () => hide)
  await $.store.set('hideNames', hide).catch(() => undefined)
}
// The drill-down's sessions: read from the transcripts by scan.py
// --sessions for the range's days (a few seconds at 90D), then kept in
// sessAtom for this session only.  Asked for from the pane's handlers (a
// pick, a range press), never while it draws.  A read under a minute old
// for the same days is reused; a newer read wins over an older one.
// drillScan: the session's scan.py runner (set at session.start).
let drillScan: ((args: string[], stdin: string, timeoutMs?: number) => Promise<{ exitCode: number; stdout: string }>) | undefined
let sessAsk = 0
async function loadSessions($: any, range: HistRange, force = false) {
  const p = (n: number) => String(n).padStart(2, '0')
  const dayKey = (d: Date) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  const t = new Date()
  const to = dayKey(t), from = dayKey(new Date(t.getFullYear(), t.getMonth(), t.getDate() - (range - 1)))
  // A picked day the range no longer holds goes back to all days.
  const d = (await read($, drillAtom)) as Drill | null
  if (d?.day && d.day < from) await update($, drillAtom, () => ({ ...d, day: '' }) as any)
  const have = (await read($, sessAtom)) as Sess | null
  // A loading mark older than the read's own time limit was cut off (a reload): read again.
  if (!force && have && have.from === from && have.to === to && !have.error && Date.now() - have.at < (have.loading ? 130000 : 60000)) return
  const ask = ++sessAsk
  await update($, sessAtom, () => ({ from, to, at: Date.now(), rows: have?.from === from && have.to === to ? have.rows : [], why: have?.from === from && have.to === to ? have.why : undefined, parts: have?.from === from && have.to === to ? have.parts : undefined, agents: have?.from === from && have.to === to ? have.agents : undefined, voice: have?.from === from && have.to === to ? have.voice : undefined, loading: true }) as any)
  let next: Sess
  if (!drillScan) next = { from, to, at: Date.now(), rows: [], error: 'Not ready yet.  Send a message first.' }
  else {
    try {
      const r = await drillScan(['--sessions'], JSON.stringify({ from, to }), 120000)
      const got = JSON.parse(r.stdout) as { sessions?: SessRow[]; why?: Record<string, SessWhy>; parts?: Record<string, SessParts>; agents?: Record<string, SessAgent[]>; voice?: string[]; error?: string }
      next = r.exitCode === 0 && Array.isArray(got.sessions)
        ? { from, to, at: Date.now(), rows: got.sessions, why: got.why ?? {}, parts: got.parts ?? {}, agents: got.agents ?? {}, voice: Array.isArray(got.voice) ? got.voice : [] }
        : { from, to, at: Date.now(), rows: [], error: got.error ?? 'Sessions could not be read.' }
    } catch {
      next = { from, to, at: Date.now(), rows: [], error: 'Sessions could not be read.' }
    }
  }
  if (ask === sessAsk) await update($, sessAtom, () => next as any)
}
// The Cost view's session bars (costlyBars) need the same read as the
// drill-down: what each session's work went on is only in its transcripts.
// Asked for where the Cost view comes on screen: its button, a range press
// while it shows, and the History pane opening on it.
async function loadForCost($: any) {
  if ((await read($, hviewAtom)) !== 'cost') return
  await loadSessions($, ((await read($, rangeAtom)) ?? 30) as HistRange)
}
// Past midnight the range's days move on by one, and sessions read for
// yesterday's no longer fit: an open list said "Reading sessions…" for good.
// Called by each refresh (every 2 minutes at least): reads them again for the
// new day, only while the History pane is open on a view that shows them.
async function sessionsNewDay($: any) {
  const have = (await read($, sessAtom)) as Sess | null
  if (!have || have.to === keyOfDay(new Date())) return
  const open: { id: string }[] = await $.ui.panes().catch(() => [])
  if (!open.some(p => p.id === HPANE)) return
  if (!(await read($, drillAtom))) return loadForCost($)
  await loadSessions($, ((await read($, rangeAtom)) ?? 30) as HistRange)
}
// Opens the drill-down (or changes it) and reads the sessions it needs.
async function openDrill($: any, d: Drill) {
  await update($, drillAtom, () => d as any)
  await loadSessions($, ((await read($, rangeAtom)) ?? 30) as HistRange)
}

// The band's ⊞ (▤ in a terminal) and ⓘ: each opens or closes its own pane, and opening one
// closes the other, so only one Mana Pool pane is open at a time.
// The app gives no sign that ⌘. hid the side panel: a hidden pane still reads
// as open and shown, and opening an open pane does nothing.  So:
// - on screen: close it.
// - hidden by ⌘. (it reads as shown and focused; one on screen reads
//   unfocused, as the band's button holds the click): close and open it
//   fresh, which brings the panel back.
// - closed, or behind the other pane: close the other, open this one.
// shortcut: "focused" is the only sign of a hidden panel seen so far (one
// test, 2026-12-01); if a pane on screen reads focused, ▤ redraws it instead
// of closing it.  Upgrade if the app ever reports the panel's visibility.
// When the last reply finished: this session's own record, else the scan's.
const lastOf = async ($: any, v: View | null) => (await read($, lastReply)) ?? (v?.session?.lastSeen ? v.session.lastSeen * 1000 : null)
async function togglePane($: any, id: string) {
  const title = id === HPANE ? 'Mana Pool History' : 'Mana Pool'
  const other = id === HPANE ? PANE : HPANE
  const open: { id: string; isShown: boolean; isFocused: boolean }[] = await $.ui.panes().catch(() => [])
  const me = open.find(p => p.id === id)
  if (me?.isShown && !me.isFocused) return $.ui.close({ id }).catch(() => undefined)
  if (open.some(p => p.id === other)) await $.ui.close({ id: other }).catch(() => undefined)
  if (me) await $.ui.close({ id }).catch(() => undefined)
  const opened = await $.ui.open({ id, title })
  if (id === HPANE) void loadForCost($).catch(() => undefined)
  return opened
}

export const register: Register = on => {
  let busy = false        // a refresh is running
  let again = false       // another refresh was asked for while one ran
  let dirty = true
  let lastFull = 0
  let ioRef: IO | undefined
  let sid = ''
  let turnRunning = false // one of your turns is running (not a subagent's)
  let compactAt: number | undefined
  let compactOff = false  // auto-compact is switched off: no auto-compact estimates at all
  let histAt = 0          // when the History pane's copy (histAtom) was last written
  let histFull = false    // whether that copy already had the older days
  let compactAtRead = 0
  let pruned = 0          // when old per-session entries were last cleared out
  let version = ''        // from plugin.json, shown after the title
  // The Python 3 command that works here, found once.  On Windows `python3`
  // is often missing or the Microsoft Store stub, so `py -3` and `python`
  // are tried next; each must print "3" for Python's major version.
  let py: string[] | undefined
  let alerts: AlertState | undefined
  let backfilling = false  // the one-time history backfill is running
  let storeFull = false    // a store write was refused even after pruning
  let lastSavedKey = ''    // the meters as of the last 'last' write (see refresh)
  let lastSavedAt = 0
  let wallSent = ''        // the 5H window this session already sent the runs-out alert for
  const remindSent = new Set<string>() // expiry reminders this session already asked to claim
  let bfRetryAt = 0        // ms: another session was on it (busy); look again after this
  // Scans and store writes wait for the first draw of the band or a pane, or
  // for /manapool: headless runs (claude -p, agent and workflow sessions)
  // load the mod too but never draw it, and each used to run its own scans
  // and store writes every 30 s.  A desktop-app session also starts with no
  // surface (isInteractive false), so that flag can't tell them apart; the
  // first draw can.  The terminal REPL starts at once.  A draw only sets
  // this flag: work started from inside a draw counts as part of it, and a
  // draw may not write state, so the timers (started at session start) pick
  // it up.
  let started = false
  let kicked = false       // the first refresh after `started` has run
  // Before the first reply nothing says which kind of sign-in this is, so
  // the empty state names neither limits nor dollars.
  const WAITING = 'Waiting for the first reply.'
  // API-key mode (costs in dollars, no limit meter).  Claude Code's own cost
  // of each of your turns in this process: /cost's total read at turn.start
  // and again at turn.complete.  A turn that cost something and still
  // brought no 5H or 7D reading is the sign of an API key: a subscription
  // reply always carries a reading.  A failed reply costs nothing, so it
  // can't switch the band to dollars.  (Claude Code's sign-in kind,
  // $.session.identity(), would say it directly, but it refuses mods that
  // an organization's managed settings didn't enable: tested 2026-12-08.)
  // `paid` is kept in memory, so a reload empties it; /cost's own total
  // above 0 with no reading says the same (see refresh), so the band stays
  // in dollars, and only the per-turn figures wait for new turns.
  let turnFrom: { at: number; usd: number } | undefined
  const paid: { at: number; usd: number }[] = []

  // Refresh soon after an event, once the transcript is on disk (it lags a
  // moment).  A reply fires two events; `pending` folds them into one refresh.
  let pending = false
  const MIN_GAP_MS = 20000  // fewest ms between full scans asked for by session.measure
  const soon = (sleep: (ms: number) => Promise<void>, now: () => Promise<number>) => {
    if (pending || !started) return
    pending = true
    void (async () => {
      try {
        if (ioRef) await ioRef.show(v => (v ? { ...v, refreshing: true } : v))
        await sleep(1500)
        if (!ioRef) return
        dirty = false
        lastFull = await now()
        await refresh(ioRef)
      } finally {
        pending = false
      }
    })()
  }

  // System notification: Claude Code's own channel first; a desktop-app
  // session has no terminal, so it may say no-surface: then macOS's own.
  const wallNotify = async (io: IO, text: string) => {
    let how = 'none'
    try {
      const r = await io.notify(text)
      if (r?.isSent) how = `notify:${r.channel}`
    } catch { /* fall through to macOS */ }
    if (how === 'none') {
      try {
        const r = await io.osa(text)
        how = r.exitCode === 0 ? 'osascript' : `osascript failed: ${r.stderr.slice(0, 120)}`
      } catch (err) { how = `osascript failed: ${String(err).slice(0, 120)}` }
    }
    return how
  }

  // Quiet alerts.  Toast when a pill gets worse (amber or red), once per state
  // per session, re-armed after it improves.  System notification when the 5H
  // runway drops under 30 minutes, once per window across all sessions.
  const runAlerts = async (io: IO, v: View, now: number) => {
    if (!sid) return
    const d = derive(v, await io.lastReply(), now)
    if (!alerts) {
      alerts = ((await io.get(`alerts:${sid}`).catch(() => null)) as AlertState | null) ?? { prev: { cost: 0, detail: 0 }, fired: { cost: [], detail: [] } }
    }
    let changed = false
    if (!alerts.below) alerts.below = { cost: {}, detail: {} }
    for (const [name, p] of [['cost', d.cost], ['detail', d.detail]] as const) {
      const fired = alerts.fired[name]
      const below = alerts.below[name]
      // When the pill first went under each toasted level; back at or over it clears that.
      for (const x of fired) {
        if (p.lvl >= x) { if (below[x] !== undefined) { delete below[x]; changed = true } }
        else if (below[x] === undefined) { below[x] = now; changed = true }
      }
      // a level re-arms once the pill has stayed under it for REARM_MS
      const kept = fired.filter(x => below[x] === undefined || now - below[x]! < REARM_MS)
      for (const x of fired) if (!kept.includes(x)) delete below[x]
      if (kept.length !== fired.length) { alerts.fired[name] = kept; changed = true }
      if (p.lvl >= 2 && p.lvl > alerts.prev[name] && !alerts.fired[name].includes(p.lvl)) {
        io.toast(`${name === 'cost' ? 'Cost' : 'Context'}: ${p.label}. ${p.why.charAt(0).toUpperCase()}${p.why.slice(1)}.`)
        alerts.fired[name].push(p.lvl)
        changed = true
      }
      if (alerts.prev[name] !== p.lvl) { alerts.prev[name] = p.lvl; changed = true }
    }
    if (changed) await save(io, `alerts:${sid}`, alerts, now)

    // A limit reset or credit about to expire: 3 days and 1 day before, once
    // each across sessions (claimed like the runs-out alert below).
    if (v.extras) {
      for (const r of dueReminders(v.extras, now, d.w7 ? d.est(d.w7) : undefined)) {
        if (remindSent.has(r.name + r.value)) continue
        const won = await io.scan([`--claim=${r.name}|${r.value}`], '{}', 15000)
          .then(x => (x.exitCode === 0 ? JSON.parse(x.stdout).claimed === true : null)).catch(() => null)
        if (won === null) continue  // no answer (timeout, error): ask again next refresh
        remindSent.add(r.name + r.value)
        if (!won) continue
        io.toast(r.text)
        await wallNotify(io, r.text)
      }
    }

    const w5 = d.w5
    if (w5 && w5.resetsAt) {
      const rw = d.runway(w5)
      if (rw.bad && rw.leftMs <= WALL_MS) {
        // Claimed across sessions in one locked step (scan.py --claim), so two
        // sessions can't both see "not sent yet" and both notify.  wallSent
        // keeps this session from asking again for the same window.
        if (wallSent !== w5.resetsAt) {
          const won = await io.scan([`--claim=wall5h|${w5.resetsAt}`], '{}', 15000)
            .then(r => (r.exitCode === 0 ? JSON.parse(r.stdout).claimed === true : null)).catch(() => null)
          if (won === null) return  // no answer (timeout, error): ask again next refresh
          wallSent = w5.resetsAt
          if (!won) return
          const resets = clock(Date.parse(w5.resetsAt))
          const text = rw.leftMs <= 0 ? `5H limit reached (resets ${resets}).` : `5H runs out in ${dur(rw.leftMs).startsWith('<') ? '' : '~'}${dur(rw.leftMs)} at this pace (resets ${resets}).`
          io.toast(text)
          const how = await wallNotify(io, text)
          await save(io, 'wall5hHow', { at: now, how }, now)
        }
      }
    }
  }

  // Drop saved entries of sessions not seen for a week (and all but the
  // newest 40), so the store stays well under its 4 MiB cap.  Runs BEFORE a
  // refresh writes anything (a nearly full store would otherwise refuse the
  // write and never get here), and again whenever a write is refused.
  const prune = async (io: IO, nowMs: number) => {
    try {
      const keys = await io.keys()
      const ses: { id: string; at: number }[] = []
      for (const k of keys.filter(k => k.startsWith('ses:'))) {
        const e = (await io.get(k)) as { at?: number } | undefined
        ses.push({ id: k.slice(4), at: e?.at ?? 0 })
      }
      ses.sort((a, b) => b.at - a.at)
      const keep = new Set(ses.filter((e, i) => i < MAX_SESSIONS && e.at * 1000 >= nowMs - KEEP_SESSION_MS).map(e => e.id))
      if (sid) keep.add(sid)
      for (const k of keys) {
        const m = /^(ses|alerts):(.+)$/.exec(k)
        if (m && !keep.has(m[2]!)) await io.del(k)
      }
    } catch { /* pruning is best effort */ }
  }
  // A store write that is refused (store full) prunes and tries once more.
  // Refused again, it gives up quietly and says so (false), so a full store
  // never fails the whole refresh: the band still draws from this scan, and
  // what was not kept comes back (the ledger is rebuilt from transcripts,
  // the rest is rewritten on the next refresh).  `storeFull` puts a note on
  // the band until a write goes through again.
  const save = async (io: IO, k: string, val: unknown, nowMs: number): Promise<boolean> => {
    try { await io.set(k, val); return true } catch { /* full: prune, then once more */ }
    await prune(io, nowMs)
    try { await io.set(k, val); storeFull = false; return true } catch { storeFull = true; return false }
  }

  // What every refresh does once its numbers are in, in either mode: show
  // them, hand the History pane its copy, save, alert, and start the
  // one-time history backfill.  meter: false in API-key mode.
  const finish = async (io: IO, nv: View, sums: any, nowMs: number, meter: boolean) => {
    const now = Math.floor(nowMs / 1000)
    await io.show(() => nv)
    // The History pane's copy: first time, when the older days arrive, or
    // every 5 minutes at most (see histAtom).
    const full = !!nv.history?.full
    if (!histAt || (full && !histFull) || nowMs - histAt >= HIST_EVERY_MS) {
      histAt = nowMs
      histFull = full
      await io.hist(() => nv)
    }
    // So the next session (and this one after a reload) can draw at once.
    // Written when a meter moves or a window resets, else every 5 minutes at
    // most: it holds the History days too, and was rewritten on every refresh.
    // Meter mode only: a session starts from these only when they hold meters.
    if (meter) {
      const wins = nv.wins
      const lastKey = wins.map(w => `${w.kind}|${w.resetsAt}|${w.pct}`).join(',')
      if (lastKey !== lastSavedKey || nowMs - lastSavedAt >= HIST_EVERY_MS) {
        const curSamples = nv.samples.filter(s => wins.some(w => w.kind === s.kind && w.resetsAt === s.resetsAt))
        if (await save(io, 'last', { ...nv, samples: curSamples, session: undefined }, nowMs)) { lastSavedKey = lastKey; lastSavedAt = nowMs }
      }
      if (sid) await save(io, `ses:${sid}`, { session: nv.session, at: now }, nowMs)
    }
    await runAlerts(io, nv, nowMs)
    // The band is up to date, but not everything was kept (see save).
    if (storeFull) await io.show(v => (v ? { ...v, error: 'Mana Pool storage is full. Some numbers were not saved.' } : v))
    // Older days of the History pane: read every transcript once, in the
    // background (a few seconds), then refresh to show them.
    // One at a time across sessions, with a growing wait after a failure:
    // scan.py keeps both (backfill.lock, backfill.json) and reports when the
    // next try may start, so no process is started just to hear "not yet".
    const bfNext = Number(sums._backfillNext) || 0
    if (nv.history && (!nv.history.full || nv.history.trendsMissing) && !backfilling && bfNext <= now && nowMs >= bfRetryAt) {
      backfilling = true
      void io.scan(['--backfill'], '{}', 600000)
        .then(r => {
          backfilling = false
          let said: unknown
          try { said = JSON.parse(r.stdout).backfill } catch { /* failed: no answer */ }
          // A count: done (the next scan sees the history full).  "busy":
          // another session holds the lock; look again in 2 minutes, in
          // case that session closes before it finishes.  "wait" or a
          // failure: scan.py's back-off (_backfillNext) holds it off.
          // After a finished one, none for 6 hours in this session: an older
          // Mana Pool in another session rewrites recent days without their
          // trends, and a full read every scan would cost more than it adds.
          if (typeof said === 'number') { dirty = true; bfRetryAt = nowMs + 6 * 3600e3 }
          else if (said === 'busy') bfRetryAt = nowMs + 120000
        })
        .catch(() => { backfilling = false })
    }
  }

  // API-key mode's numbers: the scan at plain list prices (--list: no
  // meter, so no window starts, readings or weights), checked against
  // Claude Code's own cost of the same turns.
  const keyView = async (io: IO, usage: any, model: string, ctx: View['ctx'], nowMs: number) => {
    const args = [
      '--list',
      ...(sid ? [`--session-id=${sid}`] : []),
      ...(model ? [`--model=${model}`] : []),
      `--now=${nowMs / 1000}`,
      `--busy=${turnRunning ? 1 : 0}`,
      // Count this session from when this process started, as /cost does
      // (a resumed conversation's older replies are not in /cost).
      ...(typeof usage.startedAt === 'number' ? [`--since5h=${usage.startedAt / 1000}`] : []),
    ]
    const run = await io.scan(args, '{}')
    if (run.exitCode !== 0) throw new Error(run.stderr.slice(-300))
    const sums = JSON.parse(run.stdout)
    const ses = (sums._session ?? undefined) as Session | undefined
    // Pair each finished turn of the scan with Claude Code's cost of it.
    // The scan dates a turn by your message, turn.start comes a moment
    // later: the nearest within 30 seconds is the same turn.
    const turns: Record<string, number> = {}
    const ratios: number[] = []
    for (const t of ses?.turns ?? []) {
      if (t.live || t.u <= 0) continue
      const near = paid.filter(p => Math.abs(p.at / 1000 - t.t) < 30).sort((a, b) => Math.abs(a.at / 1000 - t.t) - Math.abs(b.at / 1000 - t.t))[0]
      if (!near) continue
      turns[String(t.t)] = near.usd
      ratios.push(near.usd / (t.u / UNITS_PER_USD))
    }
    // How far Mana Pool's list prices are from Claude Code's: the middle of
    // the last 10 turns, so one turn with web search fees (which only
    // Claude Code counts) doesn't swing it.  Needs 3 turns.  Forecasts are
    // scaled by it, so a price change lands near /cost before the table is
    // updated; past 2x either way something else is wrong (a model missing
    // from the table), so the gap is reported but nothing is scaled.
    const last10 = ratios.slice(-10)
    const mid = last10.length >= 3 ? median(last10) : 1
    const scale = mid >= 0.5 && mid <= 2 ? mid : 1
    // Whole days (Today, History).  /cost also counts calls Claude Code
    // makes that never reach the transcript: prompt suggestions and other
    // side calls, about half again on a short session (live test,
    // 2026-12-08).  Per-turn `scale` can't see them, so Today came out
    // below this session's own cost.  This session's /cost over its
    // transcript at list price, both counted from when this process
    // started (since5h above), carries them; past 0.5x to 4x something
    // else is wrong, and `scale` is used instead.
    const session = typeof usage.cost?.usd === 'number' ? (usage.cost.usd as number) : undefined
    const sesLu = ses?.since5h?.units ?? 0
    const r = session !== undefined && sesLu > 0 ? session / (sesLu / UNITS_PER_USD) : 0
    const day = r >= 0.5 && r <= 4 ? r : scale
    const todayKey = keyOfDay(new Date(nowMs))
    const todayLu = Object.values(((sums._history?.days ?? {}) as Record<string, { m: Record<string, number> }>)[todayKey]?.m ?? {}).reduce((a, b) => a + b, 0)
    let today = (todayLu / UNITS_PER_USD) * day
    // Today holds this session, so it is never less than it (the day's
    // history can lag a scan behind).  Not for a session started before
    // today: part of its cost belongs to yesterday.
    if (session !== undefined && typeof usage.startedAt === 'number' && keyOfDay(new Date(usage.startedAt)) === todayKey) today = Math.max(today, session)
    const money: Money = {
      scale, day, gap: last10.length >= 3 ? mid - 1 : null, turns, session, today,
      ttlMs: usage.promptCache?.ttl === '5m' ? 5 * 60e3 : 60 * 60e3,
    }
    const nv: View = {
      wins: [], samples: [], updatedAt: Math.floor(nowMs / 1000), ctx, model, money,
      compactAt: compactOff ? undefined : compactAt || sums._compactAt || undefined,
      session: ses, weights: sums._weights, long: sums._long, handoff: sums._handoff,
      // typed-in resets and credits: their expiry reminders don't need a meter
      extras: pruneExtras(loadExtras(await io.get('extras').catch(() => undefined)), nowMs),
      fit: sums._fit, check: null, unpriced: sums._unpriced, unreadable: sums._unreadable, history: sums._history,
    }
    return { nv, sums }
  }

  // Reads local files and runs a script: zero tokens, no model call.
  const refresh = async (io: IO) => {
    // One at a time.  A request that arrives mid-scan (a reply landing while
    // the timer's scan runs) re-runs straight after it, so the band never
    // waits for the next 30 s tick to show the finished turn.
    if (busy) { again = true; return }
    busy = true
    void io.newDay().catch(() => undefined)  // not waited for: a read can take seconds
    await io.show(v => (v ? { ...v, refreshing: true } : v))
    try {
      // `/clear` starts a new conversation under a new session id without a
      // new session.start, so the id is read again on every refresh.
      const cur = await io.id().catch(() => sid)
      if (cur && cur !== sid) { sid = cur; alerts = undefined }
      const usage = await io.usage()
      const model = await io.model().catch(() => '')
      const ctx = usage.context?.tokens ? { tokens: usage.context.tokens as number, window: (usage.context.window as number) || 0, percent: usage.context.percent as number | undefined } : undefined
      const nowMs = await io.now()
      const now = Math.floor(nowMs / 1000)
      if (nowMs - pruned > 3600e3) { pruned = nowMs; await prune(io, nowMs) }
      // Claude Code's own auto-compact trigger, re-read every 10 minutes
      // (a local estimate: it sends nothing).
      if (nowMs - compactAtRead > 600000) {
        compactAtRead = nowMs
        try {
          const b = (await io.usageBreak())?.context?.breakdown
          if (b && b.isAutoCompactEnabled === false) { compactOff = true; compactAt = undefined }
          else if (b) { compactOff = false; if (b.autoCompactThreshold) compactAt = b.autoCompactThreshold }
        } catch { /* keep the last figure */ }
      }
      const limits = ((usage.rateLimits ?? []) as { kind: string; percentUsed: number; resetsAt?: string }[]).filter(r => SPAN[r.kind])
      if (limits.length === 0) {
        // No meter and nothing priced yet: nothing to show until a reply
        // comes back.  /cost above 0 counts as priced, so a reload (which
        // empties `paid`) stays in dollars.  But a subscription session
        // resumed after a restart also has /cost above 0 and no reading until
        // its first reply, and drew dollars (and handed them to the History
        // pane) until then.  So /cost alone doesn't count while a 7D window
        // saved from a subscription reading is still running: that reading is
        // under a week old.  A turn paid in this process still switches.
        // shortcut: an API key used within a week of a subscription waits for
        // its first turn after a reload; upgrade if the sign-in kind becomes
        // readable ($.session.identity(), see `paid`).
        const saved = (await io.get('last').catch(() => undefined)) as View | undefined
        const meterThisWeek = (saved?.wins ?? []).some(w => w.kind === 'seven_day' && !!w.resetsAt && Date.parse(w.resetsAt) > nowMs)
        const priced = paid.length > 0 || (!meterThisWeek && typeof usage.cost?.usd === 'number' && usage.cost.usd > 0)
        if (!priced) {
          await io.show(v => ({ ...(v ?? { samples: [], updatedAt: now }), wins: [], money: undefined, updatedAt: now, ctx, model, refreshing: false, error: WAITING } as View))
          return
        }
        const k = await keyView(io, usage, model, ctx, nowMs)
        await finish(io, k.nv, k.sums, nowMs, false)
        return
      }
      const starts = limits.map(r => (r.resetsAt ? Math.floor(Date.parse(r.resetsAt) / 1000) - (SPAN[r.kind] ?? 0) : now - (SPAN[r.kind] ?? 0)))
      const i5 = limits.findIndex(r => r.kind === 'five_hour')
      // The tick log ("at X% the window held Y units", shared by every open
      // session) lives in a file that scan.py changes only under a file lock,
      // so parallel sessions never overwrite each other's readings.  The
      // store's old copy only seeds that file once, then is removed.
      const oldSamples = ((await io.get('samples').catch(() => undefined)) ?? []) as Sample[]
      let ledger = ((await io.get('ledger')) ?? []) as LedgerRow[]
      const args = [
        ...starts.map(String),
        ...(i5 >= 0 ? [`--since5h=${starts[i5]}`] : []),
        ...(sid ? [`--session-id=${sid}`] : []),
        ...(model ? [`--model=${model}`] : []),
        ...limits.map(r => `--reading=${r.kind}|${r.resetsAt ?? ''}|${r.percentUsed}`),
        `--now=${nowMs / 1000}`, // to the fraction of a second: see scan.py
        `--busy=${turnRunning ? 1 : 0}`,
      ]
      const run = await io.scan(args, JSON.stringify({ samples: oldSamples, ledger }))
      if (run.exitCode !== 0) throw new Error(run.stderr.slice(-300))
      const sums = JSON.parse(run.stdout)
      const samples = clean((sums._samples ?? oldSamples) as Sample[])
      if (sums._samplesFile && oldSamples.length) await io.del('samples').catch(() => undefined)
      // The ledger stays in the store.  Its rows are rebuilt from transcripts,
      // so a row lost to a parallel write comes back on the next scan.
      // Rebuilt rows (made with an older rule) replace the old ones.
      if (Array.isArray(sums._ledgerNew) && sums._ledgerNew.length) {
        ledger = ((await io.get('ledger')) ?? []) as LedgerRow[]
        const fresh = new Map((sums._ledgerNew as LedgerRow[]).map(r => [`${r.kind}|${r.resetsAt}`, r]))
        ledger = [...ledger.filter(r => !fresh.has(`${r.kind}|${r.resetsAt}`)), ...fresh.values()].slice(-MAX_LEDGER)
        await save(io, 'ledger', ledger, nowMs)
      }
      // A session can report a stale percent (the meter moved in another
      // session it has not heard of yet).  Use the highest reading any session
      // has logged for the same window, counted from its newest used limit
      // reset.  A reading scan.py judged stale (_stale: older than the log's
      // figure, e.g. from before a reset this session hasn't heard of) is
      // left out, or a reset would read as the old high percent.
      const stale = new Set<string>(Array.isArray(sums._stale) ? sums._stale : [])
      const wins: Win[] = limits.map((r, i) => {
        const seen = sinceReset(samples.filter(s => s.kind === r.kind && s.resetsAt === r.resetsAt)).reduce((m, s) => Math.max(m, s.pct), -1)
        const pct = stale.has(`${r.kind}|${r.resetsAt ?? ''}`) && seen >= 0 ? seen : Math.max(r.percentUsed, seen)
        return { kind: r.kind, pct, resetsAt: r.resetsAt, tokens: sums[String(starts[i])] ?? NO_TOKENS }
      })
      // % of the 5H limit per work unit: trusted from 3% into the window,
      // carried over from the last window before that.
      const w5 = wins.find(w => w.kind === 'five_hour')
      // 'rate-opus': the rate in work units measured against Opus (0.7.7).
      // A rate saved under the old ruler ('rate') is left unused, or costs
      // would read about 27% high until this window reached 8%.
      const saved = (await io.get('rate-opus').catch(() => undefined)) as number | undefined
      // Only the points the work here moved: points moved elsewhere (cloud,
      // chat, phone) are in the meter but not in the work, and would make
      // every cost on the band read high (a window run to 30% in the cloud
      // and 35% in all would price each turn here 7x).
      // scan.py's _rate5 counts the work only up to the newest reading (work
      // after it has not shown on the meter yet, and made costs read low).
      const fresh5 = typeof sums._rate5 === 'number' && sums._rate5 > 0 ? (sums._rate5 as number) : undefined
      const rate = fresh5 ?? saved
      if (fresh5 && fresh5 !== saved) await save(io, 'rate-opus', fresh5, nowMs)
      // Limit resets and credits (typed in with /manapool resets|credits).
      // A reset seen used on the meter (scan.py marks the reading rs) counts
      // one down, once across sessions: the claim goes to the first session
      // that sees it.  Entries expired over a day ago are dropped.
      const xRaw = await io.get('extras').catch(() => undefined)
      let extras = pruneExtras(loadExtras(xRaw), nowMs)
      const use = seenUse(samples, wins, extras)
      if (use && isNewUse(extras, use)) {
        const won = await io.scan([`--claim=resetUsed|${use.at}`], '{}', 15000)
          .then(r => r.exitCode === 0 && JSON.parse(r.stdout).claimed === true).catch(() => false)
        if (won) {
          // read the list again: a /manapool resets typed during the claim is kept
          extras = pruneExtras(loadExtras(await io.get('extras').catch(() => xRaw)), nowMs)
          const r = applyUse(extras, use)
          extras = r.next
          if (r.told) io.toast(useText(use, extras, nowMs))
        }
      }
      if (JSON.stringify(extras) !== JSON.stringify(loadExtras(xRaw))) await save(io, 'extras', extras, nowMs)
      const nv: View = {
        wins, samples, updatedAt: now, ctx, model, rate, extras,
        // auto-compact switched off: no trigger point, so no "auto-compact in N turns"
        compactAt: compactOff ? undefined : compactAt || sums._compactAt || undefined,
        session: sums._session ?? undefined, weights: sums._weights, long: sums._long, handoff: sums._handoff,
        fit: sums._fit, check: sums._check as Check | null, ledgerCount: ledger.length,
        unpriced: sums._unpriced, unreadable: sums._unreadable, history: sums._history, byTime: sums._byTime ?? undefined, limitSize: sums._limitSize ?? undefined, limitMix: sums._limitMix ?? undefined,
      }
      await finish(io, nv, sums, nowMs, true)
    } catch (err) {
      await io.show(v => ({ ...(v ?? { wins: [], samples: [], updatedAt: 0 }), refreshing: false, error: String(err) } as View))
    } finally {
      busy = false
      if (again) { again = false; void refresh(io) }
    }
  }

  // Sync with Runenir: watch every theme the session is given (any mod's
  // $.theme.set passes through here) and note Runenir's colour from its scene
  // name.  It never changes the theme: the call goes on untouched first, so a
  // failure here cannot stop a theme being set.  No .catch on purpose: a
  // hook that throws here is skipped and the theme goes on as asked (validate
  // lists it as "gating hook without .catch").  Kept inline (see the band).
  // shortcut: knows Runenir only by its scene name (`runenir-<colour>`); if
  // Runenir ever renames its scenes, Sync stays on the last colour seen.
  on('theme.set', async ($, e, next) => {
    const result = await next(e)
    const seen = lookFromScene((e.backdrop as { scene?: unknown } | undefined)?.scene)
    if (seen) {
      await update($, runenirHereAtom, () => true).catch(() => undefined)
      await update($, runenirOffAtom, () => false).catch(() => undefined)
      await update($, runenirAtom, () => seen).catch(() => undefined)
      await $.store.set('runenir', seen).catch(() => undefined)
      await $.store.set('runenirOff', false).catch(() => undefined)
    }
    return result
  })
  // A mod's theme was cleared: /runenir off does this, and once the app has
  // no theme Runenir's colours are gone whoever cleared them, so Runenir
  // counts as off until it sets a theme again.  Like the hook above: the
  // call goes on untouched first, and a failure here cannot stop it.
  // shortcut: any mod's clear counts, and another mod's theme replacing
  // Runenir's is not noticed (only Runenir's own set and clear are seen).
  on('theme.clear', async ($, e, next) => {
    const result = await next(e)
    await runenirCleared($)
    return result
  })

  // A switch's click (switch.tsx posts { on }, keyed by its Client: 'sync'
  // or 'names').  Saves it; the pane then redraws and hands the switch the
  // saved value.  Kept inline.
  on('ui.message', async ($, e, next) => {
    const on_ = (e.data as { on?: unknown })?.on
    if (typeof on_ !== 'boolean' || (e.element !== 'sync' && e.element !== 'names')) return next(e)
    if (e.element === 'sync') await setSync($, on_, (await themeNow($)).look)
    else await setNames($, on_)
    return {}
  })

  on('session.start', async ($, e, next) => {
    // A failure here must not stop the band loading.
    await $.command.register({ name: CMD, description: 'Mana Pool: limit runway, turn cost, hand-off advice and the limit audit', argumentHint: ARGS.join(' | ') }).catch(() => undefined)
    sid = await $.session.id().catch(() => '')
    alerts = undefined
    // The version shown next to the title comes from plugin.json, so it can't drift.
    try { version = String(JSON.parse(String(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))).version ?? '') } catch { /* no label */ }
    // Load stamp: which build is running, so a reload can be confirmed from the store.
    await $.store.set('loaded', { build: BUILD, at: await $.clock.now() } as any).catch(() => undefined)
    // The theme from earlier sessions (the store outlives the session): Mana
    // Pool's own colour, the last Runenir colour seen, and Sync (absent = on).
    const savedLook = toLook(await $.store.get('look').catch(() => undefined))
    if (savedLook) await update($, lookAtom, () => savedLook).catch(() => undefined)
    const savedSeen = toLook(await $.store.get('runenir').catch(() => undefined))
    if (savedSeen) await update($, runenirAtom, () => savedSeen).catch(() => undefined)
    if ((await $.store.get('sync').catch(() => undefined)) === false) await update($, syncAtom, () => false).catch(() => undefined)
    if ((await $.store.get('runenirOff').catch(() => undefined)) === true) await update($, runenirOffAtom, () => true).catch(() => undefined)
    if ((await $.store.get('hideNames').catch(() => undefined)) === true) await update($, namesAtom, () => true).catch(() => undefined)
    // Is Runenir here?  Its /runenir command says so even when Runenir set its
    // theme before this hook ran, or this is a Mana Pool reload.  If Runenir
    // starts after this, its theme.set marks it here instead.
    const cmds = await $.command.list().catch(() => [] as { name: string }[])
    if (cmds.some((c: { name: string }) => c.name === 'runenir')) await update($, runenirHereAtom, () => true).catch(() => undefined)
    const io: IO = {
      usage: () => $.session.usage(),
      usageBreak: () => $.session.usage({ breakdown: 'summary' }),
      model: () => $.session.model(),
      now: () => $.clock.now(),
      scan: async (args, stdin, timeoutMs = 120000) => {
        if (!py) {
          for (const cand of [['python3'], ['py', '-3'], ['python']]) {
            try {
              const r = await $.process.run([...cand, '-c', 'import sys; print(sys.version_info[0])'], { timeoutMs: 15000 })
              if (r.exitCode === 0 && r.stdout.trim() === '3') { py = cand; break }
            } catch { /* not installed: try the next */ }
          }
          if (!py) throw new Error('Python 3 not found (tried python3, py -3, python).')
        }
        // --plugin: scan.py keeps its files in <Claude config>/plugins/data/<name>
        return $.process.run([...py, `${$.plugin.root}/hooks/scan.py`, `--plugin=${$.plugin.name}`, ...args], { stdin, timeoutMs })
      },
      get: k => $.store.get(k),
      set: (k, val) => $.store.set(k, val as any),
      keys: () => $.store.keys(),
      del: k => $.store.delete(k),
      id: () => $.session.id(),
      show: fn => update($, view, fn as any).then(() => undefined),
      hist: fn => update($, histAtom, fn as any).then(() => undefined),
      toast: text => $.ui.toast(`Mana Pool · ${text}`, { timeoutMs: 8000 }),
      notify: text => $.ui.notify(text, { title: 'Mana Pool' }),
      // macOS's own notification; the text is ours (numbers and fixed words), quotes stripped anyway
      osa: text => $.process.run(['osascript', '-e', `display notification "${text.replace(/["\\]/g, '')}" with title "Mana Pool"`], { timeoutMs: 10000 }),
      lastReply: () => read($, lastReply),
      newDay: () => sessionsNewDay($),
    }
    ioRef = io
    drillScan = io.scan

    // One timer drives it all: events only raise `dirty`; every 30 s it does a
    // full refresh (when dirty or 2 minutes old) or just redraws the clocks.
    $.clock.every(30000, async () => {
      if (!started) return // never drawn: a headless run
      const t = await $.clock.now()
      // a refresh is already on its way (soon): don't start a second one
      if (pending) return
      if (dirty || t - lastFull > 120000) {
        dirty = false
        lastFull = t
        await refresh(io)
      } else {
        await update($, view, v => (v ? { ...v, updatedAt: Math.floor(t / 1000) } : v) as any)
      }
    })
    // Starts the first refresh a moment after the first draw.  (It used to turn
    // the spinner too, by redrawing the whole band, which replaced its buttons
    // mid-click; the spinner now turns by itself: see spinner.tsx.)
    $.clock.every(160, async () => {
      // The first refresh, a moment after the first draw (see `started`).
      if (started && !kicked) {
        kicked = true
        dirty = false
        lastFull = await $.clock.now()
        void refresh(io)
      }
    })
    // Draw at once from the last saved numbers (this session's own turns when
    // it has run before), then the first real refresh replaces them.
    try {
      const last = (await $.store.get('last')) as View | undefined
      const mine = sid ? ((await $.store.get(`ses:${sid}`)) as { session?: Session } | undefined) : undefined
      const samples = clean((last?.samples?.length ? last.samples : ((await $.store.get('samples')) ?? [])) as Sample[])
      await update($, view, () => (last && last.wins?.length
        ? { ...last, samples, session: mine?.session, refreshing: true }
        : { wins: [], samples, updatedAt: 0, refreshing: true }) as any)
      // The History pane draws from the saved numbers too until the first refresh.
      if (last && last.wins?.length) await update($, histAtom, () => ({ ...last, samples, session: mine?.session }) as any)
    } catch { /* nothing saved yet */ }
    if (e.isInteractive) started = true
    return next(e)
  })

  // Typeahead rows for /manapool's words (typeahead.ts), added under the
  // engine's own rows.  Any failure keeps the engine's rows as they were:
  // a hint must never get in the way of typing.
  // As of 2026-12-08 only the terminal asks for these rows; the desktop app's
  // prompt box doesn't send the request yet (argumentHint is its fallback).
  // Kept so the rows appear there once the app starts asking.
  on('prompt.autocomplete', async ($, e, next) => {
    const prev = await next(e)
    try {
      const before = e.text.slice(0, e.start)
      if (!new RegExp(`^\\s*/${CMD}\\s`).test(before)) return prev
      const now = await $.clock.now()
      // the saved list only where its lines are offered (remove N)
      const x = /\b(resets|credits)\s+remove\s+$/i.test(before)
        ? pruneExtras(loadExtras(await $.store.get('extras').catch(() => undefined)), now) : undefined
      const mine = rowsFor(before, e.token, x, now)
      return mine.length ? { suggestions: [...prev.suggestions, ...mine] } : prev
    } catch { return prev }
  })

  on('command.run', { command: CMD }, async ($, e) => {
    started = true
    const arg = (e.args ?? '').trim().toLowerCase()
    if (arg === 'export') {
      const ledger = ((await $.store.get('ledger')) ?? []) as LedgerRow[]
      // scan.py expands the ~ and writes the file (local only)
      if (!ioRef) return { text: 'Not ready yet. Send a message first.' }
      const r = await ioRef.scan(['--export=~/Documents/Mana Pool/manapool-ledger.csv'], JSON.stringify({ ledger }))
      if (r.exitCode !== 0) return { text: `Export failed: ${r.stderr.slice(-300)}` }
      let path = '~/Documents/Mana Pool/manapool-ledger.csv'
      try { path = JSON.parse(r.stdout).exported ?? path } catch { /* keep the short form */ }
      // The path sits in backticks (shown as code): a reply is drawn as
      // markdown, which would otherwise eat a Windows path's backslashes.
      return { text: `Ledger written: \`${path}\` (${ledger.length} windows).` }
    }
    // /manapool share: writes a file the user may choose to post publicly.
    // Nothing is sent: the user reads the file, then attaches it to the
    // repo's "Share usage data" issue form themselves.  scan.py builds it
    // field by field from an allowlist (no times of day, projects, paths,
    // ids or raw model names); see the share section in scan.py.
    if (arg === 'share') {
      if (!ioRef) return { text: 'Not ready yet. Send a message first.' }
      const ledger = ((await $.store.get('ledger')) ?? []) as LedgerRow[]
      const v = await read($, view)
      const cc = await $.session.version().then(r => r.version).catch(() => '')
      const meta = { manapool: version, claudeCode: cc, weights: v?.fit?.MM ?? {} }
      const r = await ioRef.scan([`--share=${SHARE_PATH}`], JSON.stringify({ ledger, meta }))
      if (r.exitCode !== 0) return { text: `Share file not written: ${r.stderr.slice(-300)}` }
      let out: { shared?: string; windows?: number; first?: string; last?: string } = {}
      try { out = JSON.parse(r.stdout) } catch { /* answered below */ }
      if (!out.windows) return { text: 'No finished 5-hour windows yet.  Try again after one ends.' }
      const weeks = out.first === out.last ? `week ${out.first}` : `weeks ${out.first} to ${out.last}`
      return {
        text: [
          `Saved ${out.windows} windows (${weeks}) to \`${out.shared ?? SHARE_PATH}\``,  // backticks: see export above
          'Contains: tokens per model and meter points for each 5-hour window, by week.',
          'Not included: times of day, project names, file paths, conversation text.',
          'Nothing was sent.',
          '',
          // A command's reply is drawn as markdown, so [words](address) is a
          // link: coloured, and a click opens the form.  It says GitHub in
          // plain words too, so where the click goes is no surprise.
          `To share: attach the file to the [Share usage data](${SHARE_FORM}) form on GitHub.`,
          'Anything posted there is public.',
        ].join('\n'),
      }
    }
    // The panes' close and the band's ∨/∧ (▾/▴ in a terminal) as commands, for when a click does
    // nothing: some terminals drop mouse input, and a desktop side pane's own
    // close mark has been seen to do nothing.  (From aueibu's fork.)
    // /manapool theme lists the colours; /manapool theme ruby picks one (while
    // synced it points to /runenir instead); /manapool theme sync [on|off]
    // works the Sync button.  (Was `colour` until 0.8.1; no alias, by choice.)
    if (/^theme\b/.test(arg)) {
      const typed = arg.replace(/^theme\s*/, '')
      const t = await themeNow($)
      const onOff = (b: boolean) => (b ? 'On' : 'Off')
      const note = !t.here ? ' (Runenir not installed)' : t.off ? ' (Runenir is off)' : ''
      const syncLine = t.here && !t.off ? `Sync with Runenir: ${onOff(t.sync)}` : t.here ? `Sync with Runenir: ${onOff(t.sync)}${note}` : 'Sync with Runenir: Runenir not installed'
      if (!typed) return { text: `Mana Pool theme\n${LOOK_NAMES.map(n => `${n === t.look ? '●' : '○'} ${LOOKS[n][0]}`).join('\n')}\n${syncLine}\n\n/manapool theme <name> to change\n/manapool theme sync on|off` }
      const m = /^sync(?:\s+(on|off))?$/.exec(typed)
      if (m) {
        const turnOn = m[1] !== 'off'
        await setSync($, turnOn, t.look)
        return { text: `Sync with Runenir: ${onOff(turnOn)}${note}` }
      }
      const want = toLook(typed)
      if (!want) return { text: `No theme "${typed}".  Options: ${LOOK_NAMES.map(n => LOOKS[n][0]).join(', ')}, sync on, sync off` }
      // Synced, /runenir is the way: a command can't run another command
      // (the engine refuses, as the second would wait on the first), and
      // changing only Mana Pool would break the sync.  /runenir changes both.
      if (t.synced) return { text: `Sync with Runenir is on: /runenir ${want} changes both.` }
      await pickLook($, want, false)
      return { text: `Mana Pool theme: ${LOOKS[want][0]}` }
    }
    // /manapool names hide|show: Hide Names in the History pane (projects
    // as Project 1, 2...), the switch's keyboard route.
    if (/^names\b/.test(arg)) {
      const typed = arg.replace(/^names\s*/, '')
      if (typed === 'hide' || typed === 'show') await setNames($, typed === 'hide')
      else if (typed) return { text: `No option "${typed}".  Options: names hide, names show` }
      const hidden = !!(await read($, namesAtom))
      return { text: `Project names in History: ${hidden ? 'Hidden (Project 1, 2...)' : 'Shown'}` }
    }
    // /manapool resets and /manapool credits: the free extras claude.ai lists
    // in Settings > Usage, typed in by hand (see extras.ts).  The raw words
    // are passed on, so a credit's name keeps its capitals.
    const mx = /^(resets|credits)\b\s*(.*)$/is.exec((e.args ?? '').trim())
    if (mx) {
      const now = await $.clock.now()
      const x = pruneExtras(loadExtras(await $.store.get('extras').catch(() => undefined)), now)
      const r = mx[1]!.toLowerCase() === 'resets' ? resetsCommand(mx[2]!, x, now) : creditsCommand(mx[2]!, x, now)
      if (r.next) {
        try { await $.store.set('extras', r.next as any) } catch { return { text: 'Not saved: Mana Pool storage is full.' } }
        await update($, view, v => (v ? { ...v, extras: r.next } : v) as any).catch(() => undefined)
      }
      return { text: r.text }
    }
    if (arg === 'close') {
      await $.ui.close({ id: PANE }).catch(() => undefined)
      await $.ui.close({ id: HPANE }).catch(() => undefined)
      return { text: 'Mana Pool panes closed.' }
    }
    if (arg === 'mini' || arg === 'full') {
      await update($, mode, () => arg)
      return { text: `Mana Pool band set to ${arg === 'mini' ? 'Mini' : 'Full'}.` }
    }
    if (arg === 'history') {
      await $.ui.open({ id: HPANE, title: 'Mana Pool History' })
      void loadForCost($).catch(() => undefined)
      return { text: historyReply(e.origin?.kind) }
    }
    if (arg === 'test-notify') {
      const how = ioRef ? await wallNotify(ioRef, 'Test from Mana Pool.') : 'not ready'
      return { text: `Test notification sent through: ${how}.` }
    }
    await $.ui.open({ id: PANE, title: 'Mana Pool' })
    dirty = true
    const v = await read($, view)
    const last = await lastOf($, v)
    if (!v || (v.wins.length === 0 && !v.money)) return { text: WAITING }
    return { text: summaryText(v, last, await $.clock.now()) }
  // A thrown error here would leave the command unanswered (the validator
  // flags a command hook with no handler): answer with a plain line instead.
  }).catch(() => ({ text: 'Mana Pool could not answer. Try again in a moment.' }))

  // `/clear` ends this conversation and the process goes on under a new
  // session id (no new session.start).  The old reply time and turn history
  // belong to the old conversation, so forget them and re-read at once; the
  // refresh picks up the new id.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      turnRunning = false
      alerts = undefined
      // /cost starts over at 0 for the new conversation
      turnFrom = undefined
      paid.length = 0
      await update($, lastReply, () => null).catch(() => undefined)
      await update($, busyAtom, () => false).catch(() => undefined)
      await update($, view, v => (v ? { ...v, session: undefined } : v) as any).catch(() => undefined)
      dirty = true
      soon(ms => $.clock.sleep(ms), () => $.clock.now())
    }
    return next(e)
  })

  // A limit moved a whole point, or the context changed: refresh soon, but
  // not more than once every MIN_GAP_MS.  During a long agentic turn this
  // event fires every few seconds, and each scan reads every transcript;
  // within the gap it only marks the numbers stale, and the 30 s timer (or
  // the end of the turn) picks them up.
  on('session.measure', async ($, e, next) => {
    dirty = true
    if ((await $.clock.now()) - lastFull >= MIN_GAP_MS) soon(ms => $.clock.sleep(ms), () => $.clock.now())
    return next(e)
  })

  // Your turn started (not a subagent's): the newest turn is running.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      turnRunning = true
      await update($, busyAtom, () => true)
      // /cost's total as your turn starts (API-key mode: see `paid`)
      const usd = (await $.session.usage().catch(() => null))?.cost?.usd
      turnFrom = typeof usd === 'number' ? { at: await $.clock.now(), usd } : undefined
    }
    return next(e)
  })

  // Your turn ended: the prompt cache clock restarts here.  A subagent's end
  // is not your reply, so it does not touch the clock.
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      turnRunning = false
      // What /cost counted for this turn (API-key mode: see `paid`)
      const usd = (await $.session.usage().catch(() => null))?.cost?.usd
      if (turnFrom && typeof usd === 'number' && usd > turnFrom.usd) {
        paid.push({ at: turnFrom.at, usd: usd - turnFrom.usd })
        if (paid.length > 40) paid.shift()
      }
      turnFrom = undefined
      const t = await $.clock.now()
      await update($, lastReply, () => t)
      await update($, busyAtom, () => false)
      dirty = true
      soon(ms => $.clock.sleep(ms), () => $.clock.now())
    }
    return next(e)
  })

  // The band above the prompt: Full (detail) or Mini (one line).
  // Keep this hook inline: a named hook function taking `$` stopped the
  // module loading (2026-11-06), the same trap as passing `$` to a helper.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    started = true
    setLook((await themeNow($)).look)
    const v = await read($, view)
    if (e.props.hasSurvey || !v) return next(e)
    const { Box, Text, Button, Client, Svg: SvgEl } = $.ui.resolve(e) as any
    // The terminal's table has an Svg that draws nothing there, so treat the
    // terminal as having none: it gets the block bars and text lines instead.
    const Svg = e.surface === 'terminal' ? undefined : SvgEl
    // The refresh spinner, which turns without redrawing the band (a redraw
    // replaces the buttons, and a click that lands mid-redraw does nothing):
    // in a terminal its own small region on its own clock (spinner.tsx), on
    // the desktop and other graphical surfaces an SVG that animates itself.
    const spinner = (key = 'spin') => Svg
      ? <Box alignItems="center"><Svg source={SPIN_SVG} alt="Refreshing" width={8} height={12} /></Box>
      : e.surface === 'terminal'
        ? <Client key={key} module="./spinner.tsx" props={null} width={1} height={1} />
        : <Text size="footnote" dimColor>⠋</Text>
    if (v.wins.length === 0 && !v.money) {
      // A failed first read used to leave the band hidden: show why instead.
      if (!v.refreshing && v.error) return (
        <Box paddingX={1}>
          <Text size="body" weight="semibold">Mana Pool</Text>
          <Text size="caption">  </Text>
          {v.error === WAITING
            ? <Text size="caption" color="subtle" wrap="truncate">{v.error.slice(0, 160)}</Text>
            : statusWord({ Text, Svg, Box }, 'error', v.error.slice(0, 160), { key: 'err0', size: 'caption', message: 'truncate' })}
        </Box>
      )
      if (!v.refreshing) return next(e)
      return (
        <Box paddingX={1}>
          <Text size="body" weight="semibold">Mana Pool</Text>
          <Text size="caption" dimColor>  </Text>{spinner()}<Text size="caption" dimColor>  reading your transcripts…</Text>
        </Box>
      )
    }
    const m = await read($, mode)
    const last = await lastOf($, v)
    const now = Date.now()
    const d = derive(v, last, now)
    const wins = [d.w7, d.w5].filter(Boolean) as Win[]
    const tag = (w: Win) => (w.kind === 'five_hour' ? '5H' : '7D')
    const lab = { size: 'footnote', dimColor: true } as any // grey footnote text: labels and notes
    const spin = (key = 'spin') => (v.refreshing ? <Box flexShrink={0}><Text {...lab}>  </Text>{spinner(key)}</Box> : null)
    // The band's three buttons: History, Manual, and Mini or Full.
    // Terminal: ▤ ⓘ, then triangles for Mini and Full.  Claude Code draws its own
    // [-] right beside a terminal band (it hides the whole band), and ⊖ next to it
    // read as a second minus.  The triangles point the way the band moves: it
    // sits on the prompt, so Full grows up (▴) and Mini folds down (▾).
    // Desktop: ⊞ ⓘ ∨ ∧.  A button holds text only, and these characters come from
    // different fonts, so at one size they drew at three heights and three
    // weights.  Each gets the size step that brings it to ⓘ's height, and a
    // little padding under it to lift its drawn shape onto ⓘ's centre line (the
    // row centres each button, so the glyph rises by half the padding).
    // shortcut: sizes and lifts were measured in a browser at estimated step
    // sizes (band-icons mockup); tune ICONS here if the app draws them off-line.
    const tty = e.surface === 'terminal'
    type IconName = 'History' | 'Manual' | 'Collapse' | 'Expand'
    // Live check (2026-12-08): at title size the app drew ⊞ well above the
    // band's text and the three spread wide, so all are footnote or body now
    // and the row packs them with no gap of its own.
    const ICONS: Record<IconName, { tty: string; glyph: string; size: 'footnote' | 'body'; lift: number }> = {
      History: { tty: '▤', glyph: '⊞', size: 'footnote', lift: 0.2 },
      Manual: { tty: 'ⓘ', glyph: 'ⓘ', size: 'footnote', lift: 0.06 },
      Collapse: { tty: '▾', glyph: '∨', size: 'body', lift: 0.28 },
      Expand: { tty: '▴', glyph: '∧', size: 'body', lift: 0.28 },
    }
    const icon = (name: IconName, onPress: () => void) => {
      const ic = ICONS[name]
      if (tty) return <Button key={name} label={ic.tty} plain dimColor onPress={onPress} />
      return (
        <Box key={name} paddingBottom={ic.lift}>
          <Button key={name} label={name} plain dimColor onPress={onPress}><Text size={ic.size}>{ic.glyph}</Text></Button>
        </Box>
      )
    }
    const openManual = () => togglePane($, PANE)
    const openHistory = () => togglePane($, HPANE)
    // A cost in the band's unit: % of 5H, or dollars in API-key mode.
    const P = (u: number) => (d.ok ? d.amt(d.pc(u)) : '—')
    // API-key mode: what this session cost (/cost's own total).
    const sesTxt = v.money?.session !== undefined ? `~${dollarTxt(v.money.session)}` : '—'
    // The band's width in cells, and a rough width for a run of footnote text:
    // one cell per character in a terminal; the desktop's proportional type
    // is narrower (about 0.75 of a cell).  Used to drop or shorten parts that
    // would otherwise push the buttons off the right edge or wrap a row.
    const cols = (e.props.bodyColumns as number) || 90
    const tw = (s: string) => s.length * (Svg ? 0.72 : 1) // measured: 6.3 px a character at footnote size on the desktop
    // A status word's cells: on the desktop an image of fixed width (its
    // symbol and textPx), which can't give way, so the fit sums take its
    // real size; a Text on the terminal.
    const wordCells = (t: string, o: { icon?: boolean; medium?: boolean; tabular?: boolean } = {}) =>
      Svg ? ((o.icon === false ? 0 : ICON_W) + textPx(t, o.medium, o.tabular)) / 8.8 : tw(t) // fractional, as tw()
    const ICONS_W = 11 // the three icon buttons and the 1-cell gaps between them (about 100 px on the desktop)

    // A meter's colours: the gradient's two ends and the empty track, by how full it is.
    // SVGs draw the track as the tip colour at 24% (TRACK), see-through, so
    // it sits on the band's ground in Light and Dark alike; the terminal's
    // flat track is mixed toward SURFACE, as before.
    // Light (0.11.0): the fill a step deeper, so it stands off the pale
    // band.  Less so near the top of the scale, so dark words on the red end
    // keep APCA Lc 47+ (a full step took them to 41).  from/to carry a
    // light-dark() pair that paint() turns into a class.
    const meter = (frac: number) => {
      const f = Math.max(0, Math.min(1, frac)), tip = tipOk(f * 100)
      const dl = -0.05 * Math.max(0, Math.min(1, (95 - f * 100) / 25))
      const deep = (c: Ok): Ok => [c[0] + dl, c[1], c[2]]
      return {
        f, tip: hexOk(tip), track: mix(SURFACE, hexOk(tip), 0.24),
        from: pair(hexOk(shiftStart(tip)), hexOk(deep(shiftStart(tip)))),
        to: pair(hexOk(shiftEnd(tip)), hexOk(deep(shiftEnd(tip)))),
        edge: pair(hexOk(tip), hexOk([tip[0] - 0.15, tip[1], tip[2]])),
      }
    }
    const TRACK = 0.24
    // The bars' lift (0.11.0): a 1 px edge (Runenir's badge edge) and a soft
    // drop shadow, so the track doesn't melt into the band.  Both modes, so
    // Light and Dark read as one set: Dark's edge is the bar's own colour at
    // 40% and its shadow deeper (a light shadow vanishes on a dark band);
    // Light's edge is a darker shade at 45%.  The SVG gets the same LIFT px
    // above and below for the shadow, so the bar stays centred on its line
    // (3 below and 1 above set it 1 px high beside its words).
    // .en: a neutral edge for shapes of several colours (the context bar)
    // or one solid colour (a status circle), where an edge in the shape's
    // own colour would not show: white in Dark, black in Light, faint.
    // LIFT_CSS and shadowDef: top of the file (status symbols share them).
    const LIFT_T = 3, LIFT_B = 3
    const lift = (uid: string, W: number, H: number, edge: string) => ({
      css: LIFT_CSS,
      defs: shadowDef(`${uid}sh`),
      edge: `<rect class="ed" x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="${(H - 1) / 2}" fill="none" stroke="${edge}"/>`,
    })
    // A usage bar: rounded gradient on graphical surfaces, flat blocks in a terminal.
    const bar = (frac: number, W: number, H: number, uid: string) => {
      const { f, tip, from, to, track, edge } = meter(frac)
      if (Svg) {
        const px = f <= 0 ? 0 : Math.max(H, f * W)
        const lf = lift(uid, W, H, edge), SH = H + LIFT_T + LIFT_B
        const src = paint(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${-LIFT_T} ${W} ${SH}" width="${W}" height="${SH}">${lf.css}` +
          `<defs><linearGradient id="${uid}" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>${lf.defs}</defs>` +
          `<g filter="url(#${uid}sh)"><rect width="${W}" height="${H}" rx="${H / 2}" fill="${tip}" fill-opacity="${TRACK}"/>` +
          (px > 0 ? `<rect width="${px}" height="${H}" rx="${H / 2}" fill="url(#${uid})"/>` : '') + `</g>${lf.edge}</svg>`)
        return <Svg source={src} alt={`${Math.round(f * 100)}%`} width={W} height={SH} />
      }
      const K = 20, pct = Math.round(f * 100), slices = []
      for (let i = 0; i < K; i++) {
        const width = Math.round((pct * (i + 1)) / K) - Math.round((pct * i) / K)
        if (width > 0) slices.push(<Box key={i} width={`${width}%`} height={1} backgroundColor={mix(darkOf(from), darkOf(to), i / (K - 1))} />)
      }
      return (
        <Box width="100%" height={1}>
          {slices}
          {pct < 100 && <Box width={`${100 - pct}%`} height={1} backgroundColor={track} />}
        </Box>
      )
    }
    // Mini's bar: the percent drawn inside it, split where the fill ends (dark
    // text over the fill, light over the empty track: 5.5:1 or better in every
    // colour).  The terminal has no Svg: there it is the flat bar plus the number.
    const barIn = (frac: number, label: string, W: number, H: number, uid: string) => {
      const { f, tip, from, to, edge } = meter(frac)
      if (!Svg) return <Box flexShrink={0}><Box width={8}>{bar(f, W, H, uid)}</Box><Text size="footnote" tabular color={toneKey(f * 100)}> {label}</Text></Box>
      const px = f <= 0 ? 0 : Math.max(H / 2, f * W)
      const ty = Math.round(H / 2 + 4)
      const txt = (fill: string, clip: string) =>
        `<text x="${W / 2}" y="${ty}" text-anchor="middle" ${FONT} font-size="12" font-weight="500" fill="${fill}" clip-path="url(#${clip})">${esc(label)}</text>`
      const lf = lift(uid, W, H, edge), SH = H + LIFT_T + LIFT_B
      const src = paint(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${-LIFT_T} ${W} ${SH}" width="${W}" height="${SH}">${palette()}${lf.css}` +
        `<defs><linearGradient id="${uid}g" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>${lf.defs}` +
        `<clipPath id="${uid}r"><rect width="${W}" height="${H}" rx="${H / 2}"/></clipPath>` +
        `<clipPath id="${uid}f"><rect width="${px}" height="${H}"/></clipPath><clipPath id="${uid}e"><rect x="${px}" width="${Math.max(0, W - px)}" height="${H}"/></clipPath></defs>` +
        `<g filter="url(#${uid}sh)"><g clip-path="url(#${uid}r)"><rect width="${W}" height="${H}" fill="${tip}" fill-opacity="${TRACK}"/>${px > 0 ? `<rect width="${px}" height="${H}" fill="url(#${uid}g)"/>` : ''}</g></g>${lf.edge}` +
        txt('#1d1d1d', `${uid}f`) + txt(INK, `${uid}e`) + `</svg>`)
      return <Box width={Math.ceil(W / 8.8)} flexShrink={0}><Svg source={src} alt={label} width={W} height={SH} /></Box>
    }

    // The 5H ring: the meter as a 16 px donut.  Mini draws it in place of the
    // bar while the limit would run out, so the percent and "out in" fit
    // beside it in about the space the bar alone took.
    // The Context bar (0.10.0): what fills the context, one segment per part.
    // Desktop and phone: an SVG (paint() gives each colour its Light value);
    // the terminal: coloured cells, as bar(), filling the Box it sits in.
    // A bar split into segments, each named inside itself when the name fits
    // (names: the words; inks: their colour on that segment, checked with
    // APCA, see CTX_COLS in look.ts).  A name that doesn't fit is left out;
    // the bar's alt text always carries all of them.
    // pad: px of empty space above and below (desktop), so the bar doesn't
    // touch the rows around it; a text row would be far too much (sep()).
    const stackBar = (vals: number[], cols_: string[], W: number, H: number, uid: string, alt: string, names: string[] = [], inks: string[] = [], pad = 0) => {
      const tot = vals.reduce((a, b) => a + b, 0)
      if (Svg) {
        let x = 0
        const last = vals.reduce((a, v_, i) => (v_ > 0 ? i : a), -1)
        const segs = vals.map((val, i) => {
          const w_ = tot > 0 ? (val / tot) * W : 0
          // A 1.5 px gap after each segment keeps neighbours apart; the last
          // runs to the end, so the clip's rounded right end is filled (it
          // was 1.5 px short, which read as a flat, cut-off end).
          const sw = i === last ? W - x : Math.max(1, w_ - 1.5)
          const name = names[i] ?? ''
          const fits = name && name.length * 6.2 + 14 <= sw // 11 px medium type
          const r = w_ > 0 ? `<rect x="${x.toFixed(1)}" width="${sw.toFixed(1)}" height="${H}" fill="${cols_[i]}"/>` +
            (fits ? `<text x="${(x + 7).toFixed(1)}" y="${H / 2 + 3.8}" font-size="11" font-weight="500" fill="${inks[i] ?? '#fff'}">${esc(name)}</text>` : '') : ''
          x += w_
          return r
        }).join('')
        const SH = H + 2 * pad
        const src = paint(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${SH}" width="${W}" height="${SH}">${palette()}` +
          `${LIFT_CSS}<defs><clipPath id="${uid}"><rect width="${W}" height="${H}" rx="${H / 2}"/></clipPath>${shadowDef(`${uid}sh`)}</defs>` +
          `<g transform="translate(0 ${pad})"><g filter="url(#${uid}sh)"><g clip-path="url(#${uid})" ${FONT}>${segs}</g></g>` +
          `<rect class="en" x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="${(H - 1) / 2}" fill="none"/></g></svg>`)
        return <Svg source={src} alt={alt} width={W} height={SH} />
      }
      // Whole percents (a Box takes no fractions), rounded on the running
      // total so the segments always add up to 100.
      let run = 0
      const pcts = vals.map(val => {
        const from = Math.round((run / (tot || 1)) * 100)
        run += val
        return Math.round((run / (tot || 1)) * 100) - from
      })
      // A name only where it fits whole, as on the desktop: a short bar cut
      // "Start-up 96k" down to a stub.  W is in px at 8.8 a cell.
      const cells = W / 8.8
      return (
        <Box width="100%" height={1}>
          {pcts.map((pc, i) => pc > 0 ? (
            <Box key={i} width={`${pc}%`} height={1} backgroundColor={darkOf(cols_[i]!)} overflow="hidden">
              {names[i] && (pc / 100) * cells >= names[i]!.length + 1 ? <Text color={darkOf(inks[i] ?? '#fff')} wrap="truncate"> {names[i]}</Text> : null}
            </Box>
          ) : null)}
        </Box>
      )
    }
    const ring = (frac: number, uid: string, S = 16) => {
      const f = Math.max(0, Math.min(1, frac)), tip = tipOk(f * 100)
      const r = (S - 3) / 2, c = 2 * Math.PI * r, m = S / 2
      const src = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="${S}" height="${S}">` +
        `<circle cx="${m}" cy="${m}" r="${r}" fill="none" stroke="${hexOk(tip)}" stroke-opacity="${TRACK}" stroke-width="3"/>` +
        (f > 0 ? `<circle cx="${m}" cy="${m}" r="${r}" fill="none" stroke="${hexOk(shiftEnd(tip))}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${(c * f).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 ${m} ${m})"/>` : '') +
        `</svg>`
      return <Box key={uid} width={Math.ceil(S / 8.8)} flexShrink={0}><Svg source={src} alt={`${Math.round(f * 100)}%`} width={S} height={S} /></Box>
    }

    // A verdict pill, Runenir's badge: a 14% tint of the level colour, a 1 px
    // edge at 35%, and the words in main text (APCA Lc 87+ at every level in
    // Dark, 78+ in Light).  Tint and edge are see-through (0.9.0), so the pill
    // takes the band's own ground in either mode.
    // outline: Mini's pill also carries the level in its border, only when
    // something needs attention: dotted for amber, dashed for red.  Green and
    // blue keep the faint badge edge so a calm state stays quiet.
    // W: a fixed width (Mini's pill matches its bars); otherwise sized to the label.
    // right: the pill ends at its box's right edge (its box is rounded up to
    // whole cells, so a left-aligned pill would stop a few pixels short).
    // SYM, the status symbols' marks: top of the file.
    // A status symbol's width: the words (textPx, top of the file) end at its
    // right edge, so the right edges line up with the bars.
    const symPx = (label: string) => textPx(label) + 2 * SYM_R + 2 // the symbol and its glow, a 2 px gap at least
    const pill = (p: Pill, uid: string, outline = false, H = 20, W = 0, right = false) => {
      const col = LVL[p.lvl] ?? LVL[0]! // a level is always 0 to 3
      // Full's rows (0.11.0): a status symbol (statusSymbol, top of the file)
      // and the words, no box.  The
      // boxed pill touched the bar under it and was the heaviest thing on the
      // band.  The mark inside the circle repeats the level as a shape (check,
      // info, triangle, cross), so it reads without colour, as Apple's own
      // status symbols do; the words stay main text.  Mini keeps its pill,
      // sized to match its bars.
      if (Svg && !outline && !W) {
        const wpx = symPx(p.label)
        const cy = H / 2, ty = Math.round(H / 2 + 4), r = Math.min(SYM_R, H / 2)
        // The words take their level's status-word colour, as every other
        // status word does (wordImg, top of the file): green, amber or red,
        // a step darker in Light.  Blue (Learning) has no status-word colour,
        // so its words stay main text.
        const word = WORD_AT[p.lvl]
        const ink = word
          ? `<style>.pw{fill:${word[0]}}@media (prefers-color-scheme:light){.pw{fill:${word[1]}}}</style>`
          : ''
        const src = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${wpx} ${H}" width="${wpx}" height="${H}">${palette()}${ink}` +
          statusSymbol(p.lvl, uid, SYM_R, cy, r) +
          `<text x="${wpx}" y="${ty}" text-anchor="end" ${FONT} font-size="12" ${word ? 'class="pw"' : `fill="${INK}"`}>${esc(p.label)}</text></svg>`
        return <Box key={uid} width={Math.ceil(wpx / 8.8)} flexShrink={0} justifyContent={right ? 'flex-end' : 'flex-start'}><Svg source={src} alt={p.label} width={wpx} height={H} /></Box>
      }
      if (Svg) {
        const wpx = W || Math.round(p.label.length * 6.9 + 22)
        const ty = Math.round(H / 2 + 4) // text baseline, centred for 12 px type
        const dash = p.lvl === 2 ? ' stroke-dasharray="0.1 3.2" stroke-linecap="round"' : p.lvl === 3 ? ' stroke-dasharray="5 3"' : ''
        const src = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${wpx} ${H}" width="${wpx}" height="${H}">${palette()}` +
          `<rect width="${wpx}" height="${H}" rx="${H / 2}" fill="${col}" fill-opacity="0.14"/>` +
          (outline && p.lvl >= 2 ? `<rect x="0.75" y="0.75" width="${wpx - 1.5}" height="${H - 1.5}" rx="${(H - 1.5) / 2}" fill="none" stroke="${col}" stroke-width="1.5"${dash}/>`
            // Runenir badge: a 1 px edge at 35% of the level colour.
            : `<rect x="0.5" y="0.5" width="${wpx - 1}" height="${H - 1}" rx="${(H - 1) / 2}" fill="none" stroke="${col}" stroke-opacity="0.35"/>`) +
          `<text x="${wpx / 2}" y="${ty}" text-anchor="middle" ${FONT} font-size="12" fill="${INK}">${esc(p.label)}</text></svg>`
        return <Box key={uid} width={Math.ceil(wpx / 8.8)} flexShrink={0} justifyContent={right ? 'flex-end' : 'flex-start'}><Svg source={src} alt={p.label} width={wpx} height={H} /></Box>
      }
      // Terminal: the words and brackets in the level colour, bold.  Was
      // coloured brackets around plain words, which read as no colour at all.
      // Theme keys, so it follows the person's terminal theme (Dark, Light,
      // colour-blind).  Bold because green and red on Dark are APCA Lc 48-52,
      // fine for bold short labels (45) but not for regular text (60).
      const key = LVL_KEY[p.lvl] ?? LVL_KEY[0]
      return <Text key={uid} color={key} weight="bold">[{p.label}]</Text>
    }

    // The prompt cache's words: green while it is active, amber once it has
    // expired or the model changed (the next message pays to re-cache).
    // Status words (statusWord, top of the file).
    const cacheWord = (t: string, k: string, warm: boolean) =>
      statusWord({ Text, Svg, Box }, warm ? 'success' : 'warning', t, { key: k, tabular: true })

    // MINI: one line.  Bars, the 5H runway when it runs out, the last turn, the worst pill.
    if (m === 'mini') {
      // One scale for the whole line: every label and value is footnote size
      // (labels grey, values coloured), each group is "label value" with one
      // space, two cells between groups; the bars and the pill are sized to
      // one text line: bars (percent inside) and the pill share one size.
      const MINI_W = 92
      const rw5 = d.w5 ? d.runway(d.w5) : null
      const ft = { size: 'footnote', tabular: true, wrap: 'truncate' } as any
      // While 5H would run out, its bar turns into a ring with the percent and
      // "out in" beside it (desktop and phone; the terminal has no Svg and
      // keeps the bar).  That warning then costs about the bar's own width.
      // Fit the line to the band.  Each group's width is estimated in cells;
      // if the line would still push the buttons off the right edge, groups
      // drop in order of least use: Cache, then Last turn, then the 7D bar,
      // and last "runs out in" shortens to "out in".  The 5H meter always stays.
      // Desktop: the bars and the Last turn pill first shrink to their least
      // (MIN_BAR, and the pill to its words), so a narrow band keeps Cache.
      // Widths are whole cells, so the gaps the row spreads come out even:
      // a box is rounded up to whole cells, so a drawing n cells wide is made
      // floor(n × 8.8) px (8.8 × n can land a hair over and round up a cell).
      const cellsOf = (px: number) => Math.ceil(px / 8.8)
      const pxOf = (cells: number) => Math.floor(cells * 8.8)
      // The least a meter takes: a 16 px ring and "23.3%" beside it (or a bar
      // that holds just "23.3%"), so a narrow band shrinks meters before it
      // drops Cache.
      const MIN_BAR_CELLS = 6
      const lastLabel = d.lt ? `${d.amt(d.ltCost)} · ${d.ratio.toFixed(1)}x` : ''
      // Last turn (0.11.0): its words with a status symbol, as on Full, when
      // the worse of Cost and Context needs a look; the words alone when
      // both are fine.  Was a boxed pill stretched to the bars' width.
      const lastCalm = d.worst.lvl === 0
      const pillMin = Svg ? cellsOf(lastCalm ? textPx(lastLabel) : symPx(lastLabel)) : 0
      const barCells = Svg ? MIN_BAR_CELLS : Math.ceil(MINI_W / 8.8)
      let pillCells = Svg ? pillMin : Math.ceil(MINI_W / 8.8)
      const ringMode = !!Svg && !!rw5?.bad
      const runTxt = (short: boolean) => (!rw5?.bad ? '' : rw5.leftMs <= 0 ? ' limit reached' : `${short ? ' out in' : ' runs out in'} ${dur(rw5.leftMs)}`)
      const ringTxt = (w: Win) => `${d.est(w).toFixed(1)}%`
      const cacheTxt = d.idle === null ? '' : d.warm ? dur(d.ttl - d.idle) : d.otherModel ? 'Cold' : 'Expired'
      // Points of 5H moved elsewhere (cloud, chat, phone): shown whenever above 0.
      const elseN = v.check?.outside ?? 0
      const elseTxt = `${elseN}%`
      // Status words count at their drawn width (wordCells), symbol included.
      const winCells = (w: Win, short: boolean) => 2 + tw(`${tag(w)} `) + (
        w.kind !== 'five_hour' ? barCells
          : ringMode ? 2 + wordCells(ringTxt(w), { icon: false, medium: true }) + tw(' · ') + wordCells(runTxt(true).trim(), { tabular: true })
            : barCells + (rw5?.bad ? tw(' ') + wordCells(runTxt(short).trim(), { tabular: true }) : 0))
      const fit = { cache: d.idle !== null, away: elseN > 0, last: !!d.lt, w7: true, short: false }
      const need = () =>
        tw('Mana Pool') + (v.refreshing ? 3 : 0) + (v.money ? 2 + tw(`Session ${sesTxt}`) : 0) +
        wins.reduce((n, w) => n + (w.kind === 'seven_day' && !fit.w7 ? 0 : winCells(w, fit.short)), 0) +
        (fit.away ? 2 + tw('Elsewhere ') + wordCells(elseTxt, { tabular: true }) : 0) +
        (fit.last ? 2 + tw('Last turn ') + pillCells : 0) +
        (fit.cache ? 2 + tw('Cache ') + wordCells(cacheTxt, { tabular: true }) : 0)
      // One cell spare: the estimate is close, not exact.  The desktop's even
      // row also keeps its least gap (2 cells) before the buttons.
      const room = cols - 2 - ICONS_W - 1 - (Svg ? 2 : 0)
      for (const k of ['cache', 'away', 'last', 'w7'] as const) if (need() > room) fit[k] = false
      if (need() > room) fit.short = true

      // Desktop: share the room left over.  The pill goes back to its usual
      // width if it can; then the bars (7D and 5H, one width for both) grow
      // until their longest words fit: the reset time, then the pace.  Past
      // that the rest is spread as even gaps between the groups and the
      // buttons, so the line reaches the right edge without leaning left.
      // Not rings: a ring with its words beside it needs the same room as a
      // bar with the words inside (16 px ring and a space against 8 px of
      // padding each side), so a ring never shows more than the bar would.
      const barWins = wins.filter(w => (w.kind !== 'seven_day' || fit.w7) && !(w.kind === 'five_hour' && ringMode))
      const barText = (w: Win) => {
        const pct = `${d.est(w).toFixed(1)}%`, rw = d.runway(w)
        const reset = w.resetsAt ? dur(Date.parse(w.resetsAt) - now) : ''
        const mid = rw.bad ? rw.text : rw.r > 0 ? (w.kind === 'five_hour' ? `~${rw.r.toFixed(1)}%/h` : `~${(rw.r * 24).toFixed(1)}%/day`) : ''
        const opts = [
          mid && reset ? `${pct} · ${mid} · resets in ${reset}` : '',
          rw.bad ? `${pct} · ${mid}` : reset ? `${pct} · resets in ${reset}` : '',
          reset && !rw.bad ? `${pct} · resets ${reset}` : '',
          pct,
        ]
        return opts.filter(Boolean)
      }
      const inBar = (t: string) => t.length * 6.6 + 16 // px a label needs inside a bar (12 px medium type)
      let barPx = MINI_W
      if (Svg) {
        const spare = Math.max(0, Math.floor(room - need()))
        const shareCells = barCells + (barWins.length ? Math.floor(spare / barWins.length) : 0)
        const fullCells = Math.max(barCells, ...barWins.map(w => cellsOf(inBar(barText(w)[0]!))))
        barPx = pxOf(Math.min(shareCells, fullCells))
      }
      // Desktop spreads the groups evenly (columnGap is the least gap); the
      // terminal keeps its groups packed left, as before.
      const spread = !!Svg
      const ml = spread ? undefined : 2

      const name = <Box key="name" flexShrink={0}><Text size="footnote" weight="semibold" wrap="truncate">Mana Pool</Text>{spin()}</Box>
      const groups = [
        // API-key mode: the session's cost stands where the meters would.
        v.money ? (
          <Box key="ses" marginLeft={ml} flexShrink={0} alignItems="center">
            <Text {...lab} wrap="truncate">Session </Text>
            <Text {...ft}>{sesTxt}</Text>
          </Box>
        ) : null,
        ...wins.filter(w => w.kind !== 'seven_day' || fit.w7).map(w => (
          <Box key={w.kind} marginLeft={ml} flexShrink={0} alignItems="center">
            <Text {...lab} wrap="truncate">{tag(w)} </Text>
            {w.kind === 'five_hour' && ringMode
              ? <Box alignItems="center" flexShrink={0}>
                  {ring(d.est(w) / 100, `r${w.kind}`)}
                  <Text {...ft}> </Text>
                  {statusWord({ Text, Svg, Box }, toneKey(d.est(w)), ringTxt(w), { key: 'ringTxt', weight: 'medium', icon: false })}
                  <Text {...ft} dimColor> · </Text>
                  {statusWord({ Text, Svg, Box }, 'error', runTxt(true).trim(), { key: 'ringRun', tabular: true })}
                </Box>
              : barIn(d.est(w) / 100, Svg ? (barText(w).find(t => inBar(t) <= barPx) ?? `${d.est(w).toFixed(1)}%`) : `${d.est(w).toFixed(1)}%`, barPx, 16, `m${w.kind}`)}
            {w.kind === 'five_hour' && rw5?.bad && !ringMode
              ? <Box flexShrink={0}><Text {...ft}> </Text>{statusWord({ Text, Svg, Box }, 'error', runTxt(fit.short).trim(), { key: 'run5', tabular: true })}</Box>
              : null}
          </Box>
        )),
        // Elsewhere: points of 5H moved with no work on this computer.
        fit.away ? (
          <Box key="away" marginLeft={ml} flexShrink={0} alignItems="center">
            <Text {...lab} wrap="truncate">Elsewhere </Text>
            {statusWord({ Text, Svg, Box }, 'error', elseTxt, { key: 'elseN', tabular: true })}
          </Box>
        ) : null,
        // The last turn: grey label, then a pill coloured by the worse of
        // Cost and Context; a dotted (amber) or dashed (red) border marks a warning.
        d.lt && fit.last ? (
          <Box key="last" marginLeft={ml} flexShrink={0} alignItems="center">
            <Text {...lab} wrap="truncate">Last turn </Text>
            {!Svg ? pill({ ...d.worst, label: lastLabel }, 'mini', true, 16, MINI_W)
              : lastCalm ? <Text {...ft}>{lastLabel}</Text>
                : pill({ ...d.worst, label: lastLabel }, 'mini', false, 16)}
          </Box>
        ) : null,
        // Prompt cache clock: minutes until it expires (after that the next
        // message pays a one-time cache write), or Expired.
        d.idle !== null && fit.cache ? (
          <Box key="cache" marginLeft={ml} flexShrink={0} alignItems="center">
            <Text {...lab} wrap="truncate">Cache </Text>
            {cacheWord(cacheTxt, 'cacheMini', d.warm)}
          </Box>
        ) : null,
      ]
      const buttons = (
        <Box key="buttons" alignItems="center" flexShrink={0} columnGap={Svg ? 0 : 1}>
          {icon('History', openHistory)}
          {icon('Manual', openManual)}
          <Box>{icon('Expand', () => update($, mode, () => 'full'))}</Box>
        </Box>
      )
      if (spread) {
        // The groups share the row's spare room as even gaps; the empty last
        // box makes the gap before the buttons one of them.  The inner row
        // still clips, so a line the estimate got wrong never pushes the
        // buttons off the edge.
        return (
          <Box paddingX={1} alignItems="center">
            <Box flexGrow={1} minWidth={0} overflow="hidden" justifyContent="space-between" alignItems="center" columnGap={2}>
              {name}
              {groups}
              <Box key="end" width={0} />
            </Box>
            {buttons}
          </Box>
        )
      }
      return (
        <Box paddingX={1} justifyContent="space-between" alignItems="center">
          <Box alignItems="center" flexShrink={1} minWidth={0} overflow="hidden">
            {name}
            {groups}
          </Box>
          {buttons}
        </Box>
      )
    }

    // FULL
    // One text size for every row (footnote, as in Mini): labels grey, values
    // plain or coloured.  Mixed sizes made each row a different height.
    const LABW = 14 // label column, in cells
    // Every labelled row is ROW_H px tall at least (0.11.0): a row grew to
    // fit whatever it held (a 16 px symbol, the cache word, the turn strip),
    // so rows with one sat 1 to 4 px further apart than rows of words alone.
    // An invisible strut in the label column sets them all alike, and
    // nothing a row holds is taller.  A row's words must also sit in a
    // footnote-size Text all the way out: an unsized outer Text took the
    // body line height, 2 to 4 px taller (Last turn, Limit check, Resets).
    const ROW_H = 16
    const STRUT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 ${ROW_H}" width="1" height="${ROW_H}"></svg>`
    const Lab = (t: string) => <Box width={LABW} flexShrink={0}><Text {...lab}>{t}</Text>{Svg ? <Svg source={STRUT} alt="" width={1} height={ROW_H} /> : null}</Box>
    const share = d.ses?.share1h
    const paceTxt = (w: Win, r: number) => (r <= 0 ? '' : w.kind === 'five_hour' ? `pace ~${r.toFixed(1)}%/h` : `pace ~${(r * 24).toFixed(1)}%/day`)

    // A colour key beside words: a small SVG square that follows Light and
    // Dark; in a terminal, a ■ in the Dark colour (a Text can't change with the mode).
    const key = (col: string, k: string) => Svg
      ? <Svg key={k} source={swatchSvg(col)} alt="" width={11} height={13} />
      : <Text key={k} size="footnote" color={darkOf(col)}>■</Text>
    // The turn strip, one text row high: whole session, the 5H window start
    // marked, older turns dimmed.  Grey = re-reading history, white (near-black in Light) = new work.
    const strip = () => {
      const all = d.turns.slice(-60)
      if (all.length === 0) return null
      const since = d.w5?.resetsAt ? Date.parse(d.w5.resetsAt) / 1000 - SPAN.five_hour : 0
      const top = Math.max(...all.map(t => t.u), 1)
      const BW = 6, GAP = 2, HT = 12 // 12 + 2 px each side for the shadow = ROW_H
      const markAt = all.findIndex(t => t.t >= since)
      const hasMark = markAt > 0
      const wpx = all.length * (BW + GAP) + (hasMark ? 5 : 0)
      if (Svg) {
        let x = 0, body = ''
        all.forEach((t, i) => {
          if (hasMark && i === markAt) { body += `<rect x="${x + 1}" y="0" width="1" height="${HT}" fill="var(--dim)"/>`; x += 5 }
          const tot = Math.max(2, (t.u / top) * HT)
          const hist = Math.min(tot, (t.h / top) * HT)
          const op = t.live ? 0.55 : t.t < since ? 0.4 : 1
          body += `<clipPath id="c${i}"><rect x="${x}" y="${HT - tot}" width="${BW}" height="${tot}" rx="2"/></clipPath>` +
            `<g clip-path="url(#c${i})" opacity="${op}"><rect x="${x}" y="${HT - tot}" width="${BW}" height="${tot}" fill="${NEW}"/>` +
            (hist > 0 ? `<rect x="${x}" y="${HT - hist}" width="${BW}" height="${hist}" fill="${HIST}"/>` : '') + `</g>`
          x += BW + GAP
        })
        // The bars' lift (0.11.0), as the meters: a soft shadow, with room
        // above and below alike so the strip stays centred on its line.
        const SH = HT + 4
        const src = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -2 ${wpx} ${SH}" width="${wpx}" height="${SH}">${palette()}${LIFT_CSS}` +
          `<defs>${shadowDef('stripsh')}</defs><g filter="url(#stripsh)">${body}</g></svg>`
        return <Box width={Math.ceil(wpx / 8.8) + 1} flexShrink={0}><Svg source={src} alt={`${all.length} turns, newest on the right`} width={wpx} height={SH} /></Box>
      }
      const BL = '▁▂▃▄▅▆▇█'
      return <Text>{all.map((t, i) => <Text key={i} color={darkOf(t.h > t.u / 2 ? HIST : NEW)} dimColor={t.t < since}>{BL[Math.min(7, Math.floor((t.u / top) * 7.99))]}</Text>)}<Text> </Text></Text>
    }

    const chk = v.check
    const xRow = bandRow(v.extras, now, d.w7 ? d.est(d.w7) : undefined, d.w7,
      [d.w5, d.w7].some(w => !!w && d.runway(w).bad))
    const showChk = !!chk && chk.lo !== null && chk.hi !== null && chk.per1 !== null && (chk.herePct ?? chk.pct) >= 5
    // Limit check in words: how much work 1% of 5H buys now against your usual
    // (the middle of your past windows).  Unit counts stay in the ledger.
    const chkMid = showChk ? ((chk!.lo as number) + (chk!.hi as number)) / 2 : 0
    const chkDelta = showChk && chkMid > 0 ? (chk!.per1 as number) / chkMid - 1 : 0
    const chkLow = showChk && chkDelta <= -0.15
    const chkPct = Math.round(Math.abs(chkDelta) * 100)
    const chkCmp = chkPct === 0 ? 'about the same work as usual' : `${chkPct}% ${chkDelta < 0 ? 'less' : 'more'} work than usual`
    // A hairline between sections, the band's full width.  Sections are spaced
    // the same way everywhere: one small step above and below each line, and
    // no extra space between the rows inside a section.
    // Every Full row shares one right edge: the band's own, less its padding.
    // Was capped at 83 cells (two 40-cell meters and a 3-cell gap), which left
    // empty space beside the band when the app's chat column is set to Wide.
    const CW = cols - 2
    // The room the red "1% of 5H buys" word has: the row beside the label,
    // less the " · " and Elsewhere word after it when that shows.
    const chkElseTxt = `${chk?.outside ?? 0}% elsewhere`
    const chkRoom = (CW - LABW) * 8.8 - ((chk?.outside ?? 0) > 0 ? textPx(' · ') + ICON_W + textPx(chkElseTxt) : 0)
    // Why this session costs what it does (numbers.ts whyView); none before the first reply.
    const wv = d.ses?.why ? whyView(d.ses.why, d.ctxTok) : null
    // The two meter columns share CW with a 3-cell gap, so a narrow band
    // shrinks the bars instead of pushing the 5H column off the edge.
    // Too narrow for two meters side by side (under 52 cells): stack them,
    // each the band's full width.
    const stack = CW < 52
    const MW = stack ? CW : Math.floor((CW - 3) / 2)
    // The second meter takes the rest (0.11.0): with an odd width, both at MW
    // left it a cell short of every other right edge.
    const mwOf = (wi: number) => (stack || wi === 0 ? MW : CW - MW - 3)
    // One model column in the Other models table: the columns share what the
    // label column leaves, so the table ends at the meters' right edge.
    const COLW = Math.max(10, Math.floor((CW - LABW) / Math.max(1, d.switchRows.length)))
    // A long row drops its last parts (the clauses after each " · ") until it
    // fits, instead of ending in "…": how many of `parts` fit in `room` cells.
    // The first part always stays.  wrap="truncate" stays on the rows as a
    // backstop, since the width is an estimate.
    // img: the parts are one status word (an image, symbol included).
    const fitParts = (parts: string[], room: number, img = false) => {
      const cells = (t: string) => (img ? wordCells(t, { tabular: true }) : tw(t))
      let n = parts.length
      while (n > 1 && cells(parts.slice(0, n).join('')) > room) n--
      return n
    }
    // A Full row's pill, in cells (pill() sizes it to its words), and the room
    // a row's words have beside the label column and that pill.
    // A fine verdict takes no room: the Full band leaves it off (0.11.0).
    const showPill = (p?: Pill | null) => (p && !p.fine ? p : null)
    const pillCells = (p: Pill) => (Svg ? Math.ceil(symPx(p.label) / 8.8) : p.label.length + 2)
    const rowRoom = (p?: Pill | null) => CW - LABW - (showPill(p) ? pillCells(p!) + 1 : 0)
    // Turns: the strip and the legend keep their size; the words drop their
    // last parts to fit beside them.
    const turnsWords = (() => {
      if (!d.ses) return 'no turns yet'
      const parts = [
        `${d.ses.turnCount} turn${d.ses.turnCount === 1 ? '' : 's'}`,
        v.money ? '' : ` · used ${P(d.ses.since5h.units)} of 5H`,
        share !== null && share !== undefined ? ` · ${Math.round(share * 100)}% of last hour's use` : '',
      ].filter(Boolean)
      const shown = Math.min(60, d.turns.length)
      const stripCells = shown === 0 ? 0 : Svg ? Math.ceil((shown * 8 + 5) / 8.8) + 1 : shown + 1
      const legendCells = tw(' re-reading   new work') + (Svg ? 3 : 2)
      return parts.slice(0, fitParts(parts, CW - LABW - stripCells - legendCells - 1)).join('')
    })()

    const sep = (k: string) => {
      // A 9 px strip with a 1 px line through its middle: the strip is the
      // spacing, so no margins (a full text row per line made Full scroll).
      const W = Math.round(CW * 8.8)
      return (
        <Box key={k} flexShrink={0}>
          {Svg
            ? <Svg source={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} 9" width="${W}" height="9">${palette()}<rect y="4" width="${W}" height="1" fill="${SEP}"/></svg>`} alt="divider" width={W} height={9} />
            : <Text dimColor>{'─'.repeat(Math.max(10, CW))}</Text>}
        </Box>
      )
    }

    // Other models (a divider and three rows) shows only when the whole band
    // still fits the rows the app gives it (maxRows), so the band never
    // scrolls for it.  The rest is counted as drawn below; a surface that
    // gives no maxRows shows it.
    const meterRows = wins.length ? (Svg ? 1 : 2) * (stack ? wins.length : 1) : 0
    const mainRows = 1 + (v.money ? 1 : 0) + meterRows + 3 /* last turn, turns, context */ + (wv?.split ? 1 : 0) + (wv ? 1 : 0) +
      (d.ses?.why?.advisor ? 1 : 0) + 1 /* cache */ + (showChk || (chk?.outside ?? 0) > 0 ? 1 : 0) + (xRow ? 1 : 0) + (v.error ? 1 : 0) + 1 /* spacing */
    const maxRows = (e.props as { maxRows?: number }).maxRows
    const showOthers = !maxRows || mainRows + 4 <= maxRows
    return (
      <Box flexDirection="column" paddingX={1} width={CW + 2}>
        <Box justifyContent="space-between">
          <Box><Text size="footnote" weight="semibold">Mana Pool</Text>{version ? <Text size="footnote" dimColor>  v{version}</Text> : null}{v.money ? <Text size="footnote" dimColor>{version ? ' · ' : '  '}API key</Text> : null}{spin()}</Box>
          <Box alignItems="center" columnGap={Svg ? 0 : 1}>
            {icon('History', openHistory)}
            {icon('Manual', openManual)}
            <Box>{icon('Collapse', () => update($, mode, () => 'mini'))}</Box>
          </Box>
        </Box>

        {/* API-key mode: no meters.  What this session cost (/cost's own
            total), today on this computer, and a note when Mana Pool's prices
            disagree with Claude Code's (the price table needs an update). */}
        {v.money ? (
          <Box marginTop="sm">
            {Lab('Session')}
            <Text size="footnote" wrap="truncate">
              <Text size="footnote" weight="medium" tabular>{sesTxt}</Text>
              {v.money.today !== undefined ? <Text {...lab}> · today ~{dollarTxt(v.money.today)} (all sessions)</Text> : null}
            </Text>
            {/* The price note is a status word, so it sits after the run
                (an SVG can't be inside one); the run before it truncates. */}
            {priceGap(v.money) ? <Box flexShrink={0}><Text {...lab}> · </Text>{statusWord({ Text, Svg, Box }, 'warning', priceGap(v.money), { key: 'gap' })}</Box> : null}
          </Box>
        ) : null}
        {/* The two meters: how full, when they reset, and whether they last. */}
        <Box marginTop={wins.length ? 'sm' : undefined} flexDirection={stack ? 'column' : 'row'}>
          {wins.map((w, wi) => {
            const rw = d.runway(w)
            const est = d.est(w)
            const mw = mwOf(wi)
            // The line above the bar must fit mw cells on one line.  Drop the
            // pace first, then shorten "resets in" (or, when it would run
            // out, drop the reset time and keep "runs out in").
            const resetTxt = w.resetsAt ? dur(Date.parse(w.resetsAt) - now) : '?'
            const leftW = tw(`${tag(w)}  ~${est.toFixed(2)}%`) + (v.refreshing ? 3 : 0)
            const paceS = !rw.bad && rw.r > 0 ? ` · ${paceTxt(w, rw.r)}` : ''
            const rightOpts = rw.bad
              ? [`${rw.text} · resets in ${resetTxt}`, `${rw.text} · resets ${resetTxt}`, rw.text]
              : [`resets in ${resetTxt}`, `resets ${resetTxt}`]
            const showPace = !!paceS && leftW + tw(paceS) + 1 + tw(rightOpts[0]!) <= mw
            const rightTxt = rightOpts.find(t => leftW + 1 + tw(t) <= mw) ?? rightOpts[rightOpts.length - 1]
            // Desktop and phone: the whole line sits inside the bar (as in Mini),
            // which saves a row.  It shortens to fit: pace goes first, then
            // "resets in" becomes "resets", then the reset time goes.
            if (Svg) {
              const tagW = tw(`${tag(w)} `) + 1
              const Wpx = Math.round((mw - tagW) * 8.8)
              const fits = (t: string) => t.length * 6.6 + 16 <= Wpx // 12 px medium type
              const pct = `${est === w.pct ? '' : '~'}${est.toFixed(2)}%`
              const opts = rw.bad
                ? [`${pct} · ${rw.text} · resets in ${resetTxt}`, `${pct} · ${rw.text} · resets ${resetTxt}`, `${pct} · ${rw.text}`]
                : [`${pct}${paceS} · resets in ${resetTxt}`, `${pct} · resets in ${resetTxt}`, `${pct} · resets ${resetTxt}`, pct]
              const label = opts.find(fits) ?? opts[opts.length - 1]!
              return (
                <Box key={w.kind} flexShrink={0} width={mw} marginRight={wi === 0 && !stack ? 3 : 0} alignItems="center">
                  <Box width={tagW} flexShrink={0}><Text {...lab}>{tag(w)}</Text></Box>
                  {barIn(est / 100, label, Wpx, 18, `g${w.kind}`)}
                </Box>
              )
            }
            return (
              <Box key={w.kind} flexDirection="column" flexShrink={0} width={mw} marginRight={wi === 0 && !stack ? 3 : 0}>
                {/* One line above the bar: percent and pace; reset time on the right.
                    Only when it would run out first does the right side turn red
                    and say so (pace is dropped then, to make room). */}
                <Box justifyContent="space-between">
                  {/* The percent never shrinks or wraps; the reset text on the right gives way. */}
                  {/* A row, not one Text: the spinner is its own region in a
                      terminal, which cannot sit inside a run of text. */}
                  <Box flexShrink={0}>
                    <Text {...lab}>{tag(w)}  </Text>
                    {statusWord({ Text, Svg, Box }, toneKey(w.pct), `${est === w.pct ? '' : '~'}${est.toFixed(2)}%`, { key: `pct-${w.kind}`, weight: 'medium', tabular: true, dim: !!v.refreshing, icon: false })}{spin(`spin-${w.kind}`)}
                    {showPace ? <Text {...lab}>{paceS}</Text> : null}
                  </Box>
                  <Box flexShrink={1} minWidth={0} justifyContent="flex-end">
                    {rw.bad
                      ? statusWord({ Text, Svg, Box }, 'error', rightTxt ?? '', { key: `right-${w.kind}`, message: 'truncate' })
                      : <Text {...lab} wrap="truncate">{rightTxt}</Text>}
                  </Box>
                </Box>
                {bar(est / 100, Math.round(mw * 8.8), 12, `g${w.kind}`)}
              </Box>
            )
          })}
        </Box>

        {/* Last turn: cost, the same turn fresh, the ratio, the hand-off pay-back, the Cost pill. */}
        <Box marginTop="sm" justifyContent="space-between">
          <Box flexShrink={1} minWidth={0}>
            {Lab('Last turn')}
            {d.lt ? (() => {
              // Drops "hand-off", then "new session", then "next" to fit.
              const ltParts = [
                `${d.amt(d.ltCost)}${v.money ? '' : ' of 5H'}`,
                ` · next ${d.nextU === null ? 'unpriced' : `~${P(d.nextU)}`}`,
                ` · new session ~${P(d.lt!.f)} (${d.ratio.toFixed(1)}x)`,
                ` · hand-off: ${d.turnsTxt(d.payback)}`,
              ]
              const n = fitParts(ltParts, rowRoom(d.cost))
              return (
                <Text size="footnote" wrap="truncate">
                  <Text size="footnote" tabular>{d.amt(d.ltCost)}</Text>
                  {/* Next turn: what the next turn here should cost (last 3 turns). */}
                  <Text {...lab}>{v.money ? '' : ' of 5H'}{n > 1 ? ltParts[1] : ''}{n > 2 ? ` · new session ~${P(d.lt!.f)} (` : ''}</Text>
                  {n > 2 ? <Text size="footnote" tabular>{d.ratio.toFixed(1)}x</Text> : null}
                  {n > 2 ? <Text {...lab}>){n > 3 ? ltParts[3] : ''}</Text> : null}
                </Text>
              )
            })() : <Text {...lab}>no finished turn yet</Text>}
          </Box>
          {showPill(d.cost) ? <Box flexShrink={0} marginLeft={1}>{pill(d.cost, 'cost', false, 16, 0, true)}</Box> : null}
        </Box>

        {/* Turns: the strip, then this session's turns and its share of 5H since the window began. */}
        <Box justifyContent="space-between">
          <Box flexShrink={1} minWidth={0}>
            {Lab('Turns')}
            {strip()}
            <Text {...lab} wrap="truncate">{turnsWords}</Text>
          </Box>
          {/* The legend keeps its size; the turn count on the left shortens instead. */}
          <Box flexShrink={0} marginLeft={1} alignItems="center">{key(HIST, 'k1')}<Text {...lab}> re-reading  </Text>{key(NEW, 'k2')}<Text {...lab}> new work</Text></Box>
        </Box>

        {/* Context: what fills it as a short bar, then size, % used, growth and
            auto-compact, with the Context pill.  The bar sits where the Turns
            strip sits above it.  It was its own full-width row until 0.11.0. */}
        {(() => {
          const parts = d.detail.why.split(' · ').map((t, i) => (i ? ` · ${t}` : t))
          // The bar keeps its 16 cells; the words drop their last parts to fit
          // beside it, as Turns does.  When even two parts wouldn't fit, the
          // bar goes instead: the words are the row's point.
          const BARC = 16
          const room = rowRoom(d.detail)
          const two = tw(parts.slice(0, 2).join(''))
          const withBar = !!wv?.bar && room - BARC - 1 >= Math.min(two, tw(parts.join('')))
          const words = parts.slice(0, fitParts(parts, withBar ? room - BARC - 1 : room)).join('')
          const sp = wv?.split
          return (
            <Box justifyContent="space-between">
              <Box flexShrink={1} minWidth={0}>
                {Lab('Context')}
                {withBar && sp ? (
                  <Box width={BARC + 1} flexShrink={0} paddingRight={1}>
                    {stackBar(sp, CTX_COLS, Math.round(BARC * 8.8), 12, 'ctxsplit',
                      `Start-up ${fmt(sp[0])}, conversation ${fmt(sp[1])}, tool results ${fmt(sp[2])}`,
                      [`Start-up ${fmt(sp[0])}`, `Conversation ${fmt(sp[1])}`, `Tools ${fmt(sp[2])}`],
                      CTX_INKS, 2)}
                  </Box>
                ) : null}
                <Text {...lab} wrap="truncate">{words}</Text>
              </Box>
              {showPill(d.detail) ? <Box flexShrink={0} marginLeft={1}>{pill(d.detail, 'detail', false, 16, 0, true)}</Box> : null}
            </Box>
          )
        })()}

        {/* Per turn (0.10.0): this session's work per turn against the usual
            (the median of recent sessions), and what makes the difference. */}
        {wv ? (
          <Box justifyContent="space-between">
            <Box flexShrink={1} minWidth={0}>
              {Lab('Per turn')}
              <Text {...lab} wrap="truncate">{wv.text}</Text>
            </Box>
            {showPill(wv.pill) ? <Box flexShrink={0} marginLeft={1}>{pill(wv.pill, 'why', false, 16, 0, true)}</Box> : null}
          </Box>
        ) : null}

        {/* Advisor (0.10.0): only when the session used it.  Its own row, as
            the work count above leaves it out (numbers.ts advisorText). */}
        {d.ses?.why?.advisor ? (
          <Box>
            {Lab('Advisor')}
            <Text {...lab} wrap="truncate">{advisorText(d.ses.why.advisor, !!v.money)}</Text>
          </Box>
        ) : null}

        {/* Prompt cache clock and what its expiry costs: the status word
            (green while active, amber once expired), then its clauses,
            dropped from the end to fit. */}
        {(() => {
          const status = d.idle === null ? 'No reply yet' : d.warm ? 'Active' : d.otherModel ? 'Model changed' : 'Expired'
          const rest = d.idle === null ? [] : d.warm
            ? [` · expires in ${dur(d.ttl - d.idle)}`, ` · after that, ${d.reloadU === null ? 're-cache unpriced' : `next message costs +${P(d.reloadU)} to re-cache`}`]
            : [` · next message ${d.reloadU === null ? `re-caches ${fmt(d.ctxTok)} (unpriced)` : `costs +${P(d.reloadU)} to re-cache ${fmt(d.ctxTok)}`}`, ` · a new session caches ${fmt(d.base + d.ho.extra)}`]
          const parts = [status, ...rest]
          return (
            <Box alignItems="center">
              {Lab('Cache')}
              {d.idle === null ? <Text size="footnote" color="subtle">{status}</Text> : cacheWord(status, 'cacheFull', d.warm)}
              <Box flexShrink={1} minWidth={0}><Text {...lab} wrap="truncate">{parts.slice(1, fitParts(parts, rowRoom())).join('')}</Text></Box>
            </Box>
          )
        })()}

        {/* Limit check: how much work 1% of 5H buys now against your usual. */}
        {/* Elsewhere shows whenever above 0: here, after the comparison, or
            alone while there are too few past windows to compare with. */}
        {showChk || (chk?.outside ?? 0) > 0 ? (
          <Box>
            {Lab('Limit check')}
            {/* Red parts are status words, each with its symbol, so they
                stand in the row rather than inside one run of text.  An image
                word can't shrink, so the first is cut to the room left beside
                the label and the Elsewhere part. */}
            {!showChk ? null : chkLow
              ? statusWord({ Text, Svg, Box }, 'error', `1% of 5H buys ${chkCmp}`, { key: 'chkLow', maxPx: chkRoom })
              : <Text size="footnote" wrap="truncate"><Text size="footnote">normal</Text><Text {...lab}> · 1% of 5H buys {chkCmp}</Text></Text>}
            {(chk?.outside ?? 0) > 0 ? (
              <Box flexShrink={0}>
                {showChk ? <Text {...lab}> · </Text> : null}
                {statusWord({ Text, Svg, Box }, 'error', `${chk!.outside}% elsewhere`, { key: 'chkElse' })}
              </Box>
            ) : null}
          </Box>
        ) : null}

        {/* Resets: banked limit resets, only when one expires within 7 days
            or a bar runs out while one is banked (extras.ts bandRow). */}
        {xRow ? (
          <Box justifyContent="space-between">
            <Box flexShrink={1} minWidth={0}>
              {Lab('Resets')}
              <Text size="footnote" wrap="truncate"><Text size="footnote">{xRow.lead}</Text><Text {...lab}>{(() => {
                const parts = [xRow.lead, ...xRow.rest.split(' · ').filter(Boolean).map(t => ` · ${t}`)]
                return parts.slice(1, fitParts(parts, rowRoom(xRow.pill))).join('')
              })()}</Text></Text>
            </Box>
            {xRow.pill ? <Box flexShrink={0} marginLeft={1}>{pill(xRow.pill, 'resets', false, 16, 0, true)}</Box> : null}
          </Box>
        ) : null}

        {/* Other models: two ways to move to each, a one-time cost then a per-turn
            cost; the cheaper path over the next 5 turns in green. */}
        {showOthers ? sep('sep2') : null}
        {showOthers ? <Box flexDirection="column">
          <Box>
            {Lab('Other models')}
            {/* Terminal: a ■ in the model's colour before its name (the History
                pane's colours; the name stays main text, as model colours are
                too faint for words on one of Dark or Light). */}
            {d.switchRows.map(r => (
              <Box key={r.k} width={COLW} flexShrink={0} paddingRight={1}>
                <Text size="footnote" wrap="truncate">{tty ? <Text color={darkOf(MODEL_COL[r.k] ?? MODEL_COL.other!)}>■ </Text> : null}{cap(r.k)}</Text>
              </Box>
            ))}
          </Box>
          {([['now', 'switch now'], ['handoff', 'hand off']] as const).map(([path, name]) => (
            <Box key={path}>
              {Lab(name)}
              {d.switchRows.map(r => {
                const once = path === 'now' ? r.nowOnce : r.hoOnce
                const turn = path === 'now' ? r.nowTurn : r.hoTurn
                const best = r.pick === path
                // A narrow column keeps the one-time cost and drops ", then …/turn".
                const parts = [once === null ? 'unpriced' : `+${d.amt(once)}`, `, then ${d.amt(turn)}/turn`]
                // The cheaper path is a status word (green): an image with its
                // symbol, measured as drawn.
                const txt = d.ok ? parts.slice(0, fitParts(parts, COLW - 1, best)).join('') : '—' // the image cuts what's still too wide
                return (
                  <Box key={r.k} width={COLW} flexShrink={0} paddingRight={1}>
                    {best && d.ok ? statusWord({ Text, Svg, Box }, 'success', txt, { tabular: true, maxPx: (COLW - 1) * 8.8 })
                      : <Text size="footnote" tabular dimColor wrap="truncate">{txt}</Text>}
                  </Box>
                )
              })}
            </Box>
          ))}
        </Box> : null}
        {v.error ? statusWord({ Text, Svg, Box }, 'error', v.error.slice(0, 160), { key: 'err', message: 'wrap' }) : null}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    started = true
    const { Box, Text, Svg, Markdown } = $.ui.resolve(e) as any
    const v = await read($, view)
    const last = await lastOf($, v)
    const ledger = ((await $.store.get('ledger').catch(() => [])) ?? []) as LedgerRow[]
    if (!v) return <Text dimColor>Reading transcripts...</Text>
    return (
      <Box flexDirection="column">
        {v.error ? statusWord({ Text, Svg, Box }, 'error', v.error, { size: 'footnote', message: 'wrap' }) : null}
        <Markdown text={manualText(v, last, Date.now(), ledger)} />
      </Box>
    )
  })

  // The History pane: charts of past use (see historyView).
  on('ui.render', { component: 'Pane', requestId: HPANE }, async ($, e) => {
    started = true
    const { Box, Text, Button, Select, Svg: SvgEl, Client } = $.ui.resolve(e) as any
    // The terminal's table has an Svg that draws nothing there (as in the
    // band), so treat the terminal as having none: it gets the numbers as rows.
    const Svg = e.surface === 'terminal' ? undefined : SvgEl
    const theme = await themeNow($)
    setLook(theme.look)
    // Reads histAtom, not `view` or `lastReply`: see histAtom for why.
    const v = await read($, histAtom)
    if (!v) return <Text dimColor>Reading transcripts…</Text>
    const range = ((await read($, rangeAtom)) ?? 30) as HistRange
    const last = v.session?.lastSeen ? v.session.lastSeen * 1000 : null
    const ledger = ((await $.store.get('ledger').catch(() => [])) ?? []) as LedgerRow[]
    // The pane's width: its columns over the code font's advance (8.8 px, the
    // same figure the band sizes its boxes by), less a little slack.
    const cols = Number(e.props?.bodyColumns) || 0
    const hide = !!(await read($, namesAtom))
    const drill = (await read($, drillAtom)) as Drill | null
    const sess = (await read($, sessAtom)) as Sess | null
    const costOpen = String((await read($, costOpenAtom)) ?? '')
    const hview = ((await read($, hviewAtom)) ?? 'limits') as HView
    const picked = ((await read($, pickAtom)) ?? null) as string | null
    const chartW = cols > 0 ? cols * 8.8 - 12 : 424
    const hv = historyView(v, ledger, range, last, Date.now(), chartW, hide, picked)
    // Each chart is given its exact size, so none is centred or rescaled.
    const dims = (svg: string) => {
      const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)
      return m ? { width: +m[1]!, height: +m[2]! } : {}
    }
    // The look, as a pop-up menu.  Coloured dots were the design, but the
    // desktop draws every Button as its own native button with the label as
    // text (children's colours are dropped), so nine of them crowded the header.
    const lookPick = (
      <Select key="look" label="Theme" value={theme.look}
        options={LOOK_NAMES.map(n => ({ value: n, label: LOOKS[n][0] }))}
        onSelect={(val: string) => pickLook($, toLook(val) ?? DEFAULT_LOOK, theme.synced)} />
    )
    // A switch (Sync with Runenir, Hide Names).  On the desktop, Runenir's
    // switch: drawn here as an SVG (switchSvg), with an invisible region over
    // it that takes the click (switch.tsx, which posts a ui.message keyed by
    // `key`).  Elsewhere (a terminal draws no SVG), a button, highlighted when
    // on, like the range buttons.
    const toggle = (key: string, label: string, alt: string, on_: boolean, slide: { from: boolean; at: number }, press: () => unknown) =>
      e.surface === 'desktop' ? (
        <Box key={`${key}wrap`} position="relative" columnGap={1} alignItems="center">
          <Svg source={switchSvg(on_, SWITCH_ON[theme.look], Date.now() - slide.at < 600 ? slide.from : undefined)}
            alt={`${alt}: ${on_ ? 'On' : 'Off'}`} width={42} height={24} />
          <Text>{label}</Text>
          <Box position="absolute" top={0} left={0} right={0} bottom={0}>
            <Client key={key} module="./switch.tsx" props={{ on: on_ }} width="100%" height="100%" />
          </Box>
        </Box>
      ) : (
        <Button key={key} label={label} {...(on_ ? { variant: 'primary' } : { plain: true, dimColor: true })} onPress={press} />
      )
    // Sync with Runenir: only when Runenir is here and on (without it there is
    // nothing to sync).
    const syncButton = !theme.here || theme.off ? null
      : toggle('sync', 'Sync', 'Sync with Runenir', theme.sync, syncSlide, () => setSync($, !theme.sync, theme.look))
    const namesButton = toggle('names', 'Hide Names', 'Hide project names', hide, namesSlide, () => setNames($, !hide))
    // A range press.  With a drill-down open, its sessions are read again for
    // the new range, and a day the range no longer holds goes back to all days.
    const pick = (r: HistRange) => (
      <Button key={`range${r}`} label={`${r}D`} {...(r === range ? { variant: 'primary' } : { plain: true, dimColor: true })}
        onPress={async () => {
          await update($, rangeAtom, () => r)
          // With no drill-down open, only the Cost view needs the sessions (its bars).
          if (!(await read($, drillAtom))) return loadForCost($)
          await loadSessions($, r)
        }} />
    )
    // A legend: a coloured key, then the name in text colour (identity never
    // by colour alone).  The key is a tiny SVG (swatchSvg), so it follows
    // Light and Dark like the chart; a Text colour can't.
    const legend = (items?: { name: string; col: string; glyph?: string }[]) => items?.length ? (
      <Box flexWrap="wrap" columnGap={2}>
        {items.map(it => (
          <Box key={it.name} alignItems="center">
            <Svg source={swatchSvg(it.col, it.glyph)} alt="" width={11} height={13} />
            <Text size="footnote" dimColor> {it.name}</Text>
          </Box>
        ))}
      </Box>
    ) : null
    // A chart's card, with its title and unit above it and, for Daily and
    // Projects, the drill-down's picker under it.
    const section = (title: string, c: Chart | null, below: any = null) => c ? (
      <Box key={title} flexDirection="column" marginTop={1}>
        <Box justifyContent="space-between">
          <Text size="footnote" weight="semibold">{title}</Text>
          {!c.right ? null : c.rightBad
            ? statusWord({ Text, Svg, Box }, 'error', c.right, { key: `bad-${title}` })
            : <Text size="footnote" dimColor>{c.right}</Text>}
        </Box>
        {fits.has(c) ? <Svg source={c.svg} alt={c.alt} isInteractive {...dims(c.svg)} />
          : <Text size="footnote" dimColor>Too much to draw at this range</Text>}
        {fits.has(c) ? legend(c.legend) : null}
        {below ? <Box marginTop={1}>{below}</Box> : null}
      </Box>
    ) : null

    // --- The drill-down (drill.ts): the sessions behind a day or a project ---
    // Charts can't take a click (their frame runs no scripts, and a click
    // layer over one would block its tooltips), so native pickers open it:
    // keyboard, terminal and screen readers all reach them.
    const dayKey = (k: string) => new Date(`${k}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
    const shortKey = (k: string) => new Date(`${k}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    // The parts table's name column, in cells: what the number columns (30)
    // and a First seen of "Oct 21 or earlier" (17) leave, from 12 to 30.
    const PART_W = Math.max(12, Math.min(30, (cols > 0 ? cols : 48) - 47))
    const keys = Object.keys(hv.dayWork)
    const inSpan = sess && sess.from === keys[0] && sess.to === keys[keys.length - 1] ? sess : null
    const rows = inSpan?.rows ?? []
    // Projects in the sessions but not yet in the History copy (it is up to 5
    // minutes old) are added after the ranked ones, numbered on when hidden.
    const projAll = [...hv.projOrder, ...[...new Set(rows.filter(r => keys.includes(r[1])).map(r => r[2]))].filter(p => !hv.projOrder.includes(p)).sort()]
    const name = (p: string) => (hide ? `Project ${projAll.indexOf(p) + 1}` : p)
    // API-key mode: dollars, at the same whole-day scale as the charts
    const usdPer = v.money ? (v.money.day ?? v.money.scale) / UNITS_PER_USD : 0
    const scale: DrillScale = { keys, per7: hv.per7, usd: usdPer, weight: m => hv.weights[m] ?? 1, dayWork: hv.dayWork, name }
    // Costliest sessions as bars: the table's rows, cut into what their work
    // went on once the sessions are read (outlines until then).
    const bars = costlyBars(hv.costly, inSpan, name, range, chartW)
    // History's short ids, as the sessions read know them (for each row's subagents).
    const costIds = fullIds(inSpan?.rows)
    // The app refuses the whole pane over a Select with more than 64 options,
    // and 90D can hold 90 days with work.  So past 31 days, days go by month:
    // under Daily, the last 30 days and then one entry per older month; in the
    // list, a Month menu and then that month's days.  Projects keep the 63
    // biggest (the current pick always stays in).
    const MENU_MAX = 63
    const capped = (list: string[], keep: string) =>
      list.length <= MENU_MAX ? list
        : keep && list.indexOf(keep) >= MENU_MAX ? [...list.slice(0, MENU_MAX - 1), keep] : list.slice(0, MENU_MAX)
    const active = keys.filter(k => (hv.dayWork[k] ?? 0) > 0 || rows.some(r => r[1] === k)).reverse() // newest first
    const byMonth = active.length > 31
    const months = [...new Set(active.map(k => k.slice(0, 7)))]                                  // newest first
    const monthName = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString('en-US', { month: 'long' })
    const recentFrom = keys[Math.max(0, keys.length - 30)] ?? ''
    const older = [...new Set(active.filter(k => k < recentFrom).map(k => k.slice(0, 7)))]
    const projOpts = (keep = '') => capped(projAll, keep)
    // Days are 'YYYY-MM-DD', months 'YYYY-MM': one menu can hold both.
    const dayMenu = [
      { value: '-', label: 'Choose a Day' },
      ...(byMonth ? active.filter(k => k >= recentFrom) : active).map(k => ({ value: k, label: dayKey(k) })),
      ...(byMonth ? older.map(m => ({ value: m, label: monthName(m) })) : []),
    ]
    const projMenu = [{ value: '-', label: 'Choose a Project' }, ...projOpts().map(p => ({ value: p, label: name(p) }))]
    const pickers = {
      day: (
        <Box key="dayPick">
          <Select key="dayPick" label="Sessions" value="-"
            options={dayMenu}
            onSelect={(val: string) => (val === '-' ? undefined
              : openDrill($, val.length === 7 ? { day: '', month: val, project: '' } : { day: val, project: '' }))} />
        </Box>
      ),
      project: (
        <Box key="projPick">
          <Select key="projPick" label="Sessions" value="-"
            options={projMenu}
            onSelect={(val: string) => (val === '-' ? undefined : openDrill($, { day: '', project: val }))} />
        </Box>
      ),
    }
    // The app refuses the whole pane (draws nothing) once all its charts
    // together pass 262,144 characters (256 KiB), or one passes 131,072.
    // Charts are counted top to bottom; one that would pass either limit is
    // left out with a note, so the rest still draw (0.7.19).  A margin is kept
    // for the text around the charts: 255,000 is the most seen to draw
    // (0.7.14 at 30D drew at 254,712; 0.7.17 at 262,729 drew nothing).
    // The Sessions menus (up to 64 entries each) and the header switches came
    // after that margin was set, so they count against it too.
    const PANE_MAX = 255000, SVG_MAX = 131072
    let used = JSON.stringify([dayMenu, projMenu]).length + 2 * switchSvg(true, SWITCH_ON[theme.look]).length
    // Costliest sessions with a session's subagents open: a model swatch a row.
    if (hview === 'cost' && costOpen) used += AGENT_ROWS * swatchSvg(MODEL_COL.other!).length
    const fits = new Set<{ svg: string }>()
    // Only the view on screen counts.  Within it, charts that drew before
    // 0.10.0 come first, so a new one never pushes out an older one.
    const inView: Record<HView, ({ svg: string } | null)[]> = {
      limits: [hv.tiles, hv.daily, hv.pace, hv.pace7, hv.windows, hv.byTime],
      activity: [hv.projects, hv.hours],
      cost: [hv.reread, hv.startup, hv.suTrend, hv.perTurn, hv.causes, hv.ctxCost, bars], // newest last (see above)
    }
    for (const c of inView[hview]) {
      // A chart's legend keys are SVGs too (about 200 characters each), so they count.
      const keys = (c as Chart | null)?.legend?.reduce((n, it) => n + swatchSvg(it.col, it.glyph).length, 0) ?? 0
      if (c && c.svg.length < SVG_MAX && used + c.svg.length + keys < PANE_MAX) { fits.add(c); used += c.svg.length + keys }
    }
    // --- A session's subagents, listed under it (the drill-down's sessions,
    // and Costliest sessions in the Cost view) ---
    // One cell of a list row: a fixed width in cells, or what is left.
    const cell = (k: string, w: number | null, txt: string, right = false, dim = false) => (
      <Box key={k} {...(w ? { width: w, flexShrink: 0 } : { flexGrow: 1, flexShrink: 1 })} justifyContent={right ? 'flex-end' : 'flex-start'}>
        <Text size="footnote" tabular wrap="truncate-end" dimColor={dim}>{txt}</Text>
      </Box>
    )
    // One subagent: start and length (in the session row's own columns in
    // the drill-down), then its name, model, share of the session and work.
    // oneDay: the start is a clock time alone (a list of one day).
    // noStart: leave out the Start column (the Cost view's list, which gives
    // the name that room, since a task description is longer than a file name).
    const agentLine = (k: string, c: { start: string; len: string; label: string; model: string; col?: string; share: string; work: string }, oneDay: boolean, head = false, noStart = false) => (
      <Box key={k} columnGap={1}>
        {noStart ? null : cell('s', oneDay ? 9 : 15, c.start, false, true)}
        {cell('l', 7, c.len, false, true)}
        {cell('a', null, c.label, false, head)}
        <Box key="m" width={9} flexShrink={0} alignItems="center">
          {c.col && Svg ? <Svg source={swatchSvg(c.col)} alt="" width={11} height={13} /> : null}
          {c.col && !Svg ? <Text size="footnote" color={darkOf(c.col)}>■ </Text> : null}
          <Text size="footnote" dimColor>{c.col && Svg ? ' ' : ''}{c.model}</Text>
        </Box>
        {cell('h', 5, c.share, true, true)}
        {cell('w', 7, c.work, true, head)}
      </Box>
    )
    // The opened list: a head row, the biggest subagents, then the rest in
    // one row.  work: what a row's last column says, from its work and its
    // share of the session (the drill-down: of 7D; the Cost view: of the
    // range's work, as its bars and table do).
    const agentRows = (key: string, ag: AgentList, oneDay: boolean, work: (units: number, share: number) => string, noStart = false) => (
      <Box flexDirection="column">
        {agentLine(`${key}-ah`, { start: 'Start', len: 'Length', label: 'Subagent', model: 'Model', share: 'Share', work: 'Work' }, oneDay, true, noStart)}
        {ag.lines.map((a, i) => agentLine(`${key}-a${i}`, {
          start: startTxt(a.start, oneDay), len: lengthTxt(a), label: a.label,
          model: cap(a.model), col: MODEL_COL[a.model] ?? MODEL_COL.other, share: shareTxt(a.share), work: work(a.units, a.share),
        }, oneDay, false, noStart))}
        {ag.more > 0 ? agentLine(`${key}-am`, { start: '', len: '', label: `${ag.more} more`, model: '', share: shareTxt(ag.moreShare), work: work(ag.moreUnits, ag.moreShare) }, oneDay, true, noStart) : null}
      </Box>
    )
    const drillView = (() => {
      if (!drill) return null
      // A project picked at a longer range may have no work in this one: all
      // projects then, as a day the range no longer holds goes back to all days.
      const proj = projAll.includes(drill.project) ? drill.project : ''
      // The month: a picked day's own, else the picked one while the range
      // still holds it, else all.  Only past 31 days (see byMonth).
      const month = !byMonth ? '' : drill.day ? drill.day.slice(0, 7) : months.includes(drill.month ?? '') ? drill.month! : ''
      const list = drillList(rows, scale, drill.day, proj, month)
      // Per turn against the whole range's sessions, and the main cause (drill.ts drillWhy).
      const allLines = drillList(rows, scale, '', '', '').lines
      const dw = drillWhy(allLines, inSpan?.why ?? {})
      // Each session's work over the whole range: what its subagents' shares are taken of.
      const rangeUnits = new Map(allLines.map(l => [l.sid, l.units]))
      // The sessions a voice call ran beside: tagged under their row and in the export.
      const voiceSet = new Set(inSpan?.voice ?? [])
      const oneDay = !!drill.day
      const n = list.lines.length
      const when = drill.day ? dayKey(drill.day) : month ? monthName(month) : ''
      const title = when && proj ? `${name(proj)} · ${when}` : when || (proj ? name(proj) : `All ${range} days`)
      const sub = [
        `${n} ${n === 1 ? 'session' : 'sessions'}`,
        `${workTxt(list.units, hv.per7, usdPer)}${usdPer > 0 ? '' : hv.per7 > 0 ? ' of 7D' : ' work units'}`,
        proj ? (when ? '' : `${range} days`) : `${list.projects} ${list.projects === 1 ? 'project' : 'projects'}`,
      ].filter(Boolean).join(' · ')
      const exportIt = async () => {
        if (!ioRef) { await $.ui.toast('Mana Pool · Not ready yet.  Send a message first.'); return }
        // Shown as ~/Documents/..., not the full path: the pane may end up in a screenshot.
        const file = drillFile(Date.now())
        const r = await ioRef.scan([`--csv=${file}`], JSON.stringify(drillCsv(list, scale, dw, inSpan?.parts ?? {}, voiceSet))).catch(() => null)
        let ok = false
        try { ok = !!(r && r.exitCode === 0 && JSON.parse(r.stdout).exported) } catch { /* not written */ }
        if (!ok) { await $.ui.toast('Mana Pool · Export failed.'); return }
        await update($, drillAtom, d => (d ? { ...d, saved: file } : d) as any)
        await $.ui.toast(`Mana Pool · Saved ${n} sessions`)
      }
      const head = (
        <Box key="drillHead" justifyContent="space-between" alignItems="center">
          <Button key="back" label="‹ History" plain onPress={() => update($, drillAtom, () => null)} />
          <Box columnGap={2} alignItems="center" flexWrap="wrap" justifyContent="flex-end">
            {namesButton}
            <Box columnGap={1}>{([7, 30, 90] as HistRange[]).map(pick)}</Box>
          </Box>
        </Box>
      )
      // One row: start, length, project (when not picked), model, turns, work.
      const line = (k: string, c: { start: string; len: string; proj: string; model: string; col?: string; turns: string; work: string }, dim = false) => (
        <Box key={k} columnGap={1}>
          {cell('s', oneDay ? 9 : 15, c.start, false, dim)}
          {cell('l', 7, c.len, false, true)}
          {proj ? null : cell('p', null, c.proj, false, dim)}
          <Box key="m" width={9} flexShrink={0} alignItems="center">
            {c.col && Svg ? <Svg source={swatchSvg(c.col)} alt="" width={11} height={13} /> : null}
            {/* Terminal: the same key as a ■ in the model's Dark colour. */}
            {c.col && !Svg ? <Text size="footnote" color={darkOf(c.col)}>■ </Text> : null}
            <Text size="footnote" dimColor={dim}>{c.col && Svg ? ' ' : ''}{c.model}</Text>
          </Box>
          {cell('t', 5, c.turns, true, dim)}
          {cell('w', 7, c.work, true, dim)}
        </Box>
      )
      const status = inSpan?.error ? inSpan.error
        : !inSpan || (inSpan.loading && !rows.length) ? 'Reading sessions…'
        : drill.day && !n ? ((hv.dayWork[drill.day] ?? 0) > 0 && list.gone.length ? 'Claude Code has deleted this day’s logs.  Its totals stay in Daily.' : 'No sessions.')
        : !n ? 'No sessions.' : ''
      const shown = list.lines.slice(0, DRILL_ROWS)
      const more = n - shown.length
      return (
        <Box flexDirection="column">
          {head}
          <Box marginTop={1} flexDirection="column">
            <Text weight="semibold">{title}</Text>
            <Text size="footnote" dimColor>{inSpan && !inSpan.loading ? sub : `${range} days`}</Text>
          </Box>
          <Box marginTop={1} columnGap={1} flexWrap="wrap" alignItems="center">
            {byMonth ? (
              <Select key="drillMonth" label="Month" value={month || '*'}
                options={[{ value: '*', label: `All ${range} Days` }, ...months.map(m => ({ value: m, label: monthName(m) }))]}
                onSelect={(val: string) => openDrill($, { day: '', month: val === '*' ? '' : val, project: proj })} />
            ) : null}
            {!byMonth || month ? (
              <Select key="drillDay" label="Day" value={drill.day || '*'}
                options={[
                  { value: '*', label: byMonth ? 'All Days' : `All ${range} Days` },
                  // The picked day stays in even with no work left in it (a menu
                  // must hold its own value).
                  ...[...new Set([...active.filter(k => !month || k.startsWith(`${month}-`)), ...(drill.day ? [drill.day] : [])])]
                    .sort().reverse().map(k => ({ value: k, label: dayKey(k) })),
                ]}
                onSelect={(val: string) => openDrill($, { day: val === '*' ? '' : val, month, project: proj })} />
            ) : null}
            <Select key="drillProject" label="Project" value={proj || '*'}
              options={[{ value: '*', label: 'All' }, ...projOpts(proj).map(p => ({ value: p, label: name(p) }))]}
              onSelect={(val: string) => openDrill($, { day: drill.day, month, project: val === '*' ? '' : val })} />
            {n ? <Button key="export" label="Export CSV" onPress={exportIt} /> : null}
          </Box>
          {status ? <Box marginTop={1}><Text size="footnote" dimColor>{status}</Text></Box> : (
            <Box marginTop={1} flexDirection="column">
              {line('head', { start: 'Start', len: 'Length', proj: 'Project', model: 'Model', turns: 'Turns', work: 'Work' }, true)}
              {shown.map(l => {
                const w = dw.get(l.sid)
                const heavy = !!w?.high
                // Its subagents, if it ran any: one line that opens the list under it.
                const ag = agentList(inSpan?.agents?.[l.sid], scale.weight, rangeUnits.get(l.sid) ?? l.units, hide)
                const open = !!ag && drill.open === l.sid
                return (
                  <Box key={l.sid} flexDirection="column">
                    {line(l.sid, {
                      start: startTxt(l.start, oneDay), len: lengthTxt(l), proj: name(l.project),
                      model: cap(l.top), col: MODEL_COL[l.top] ?? MODEL_COL.other, turns: String(l.turns), work: workTxt(l.units, hv.per7, usdPer),
                    })}
                    {/* A session past the usual range of per turn: how much, and its main cause. */}
                    {heavy ? (
                      <Box marginLeft={oneDay ? 10 : 16}>
                        {/* The ratio is a status word (amber), so it stands
                            before the cause rather than inside its run. */}
                        <Box flexShrink={0}>{statusWord({ Text, Svg, Box }, 'warning', `${w!.ratio!.toFixed(1)}x usual per turn`, { key: 'ratio' })}</Box>
                        {w!.cause ? <Text size="footnote" dimColor wrap="truncate"> · {w!.cause}</Text> : null}
                      </Box>
                    ) : null}
                    {/* A voice call ran beside it (drill.ts VOICE_TAG). */}
                    {voiceSet.has(l.sid) ? (
                      <Box marginLeft={oneDay ? 10 : 16}>
                        <Text size="footnote" dimColor>{VOICE_TAG}</Text>
                      </Box>
                    ) : null}
                    {ag ? (
                      <Box marginLeft={oneDay ? 10 : 16}>
                        <Button key={`agents-${l.sid}`} label={`${open ? '▾' : '▸'} ${agentsTxt(ag)}`} plain dimColor
                          onPress={() => update($, drillAtom, d => (d ? { ...d, open: open ? '' : l.sid } : d) as any)} />
                      </Box>
                    ) : null}
                    {ag && open ? agentRows(l.sid, ag, oneDay, u => workTxt(u, hv.per7, usdPer)) : null}
                  </Box>
                )
              })}
              {more > 0 ? <Text size="footnote" dimColor>{more} more, smaller.  All in the export.</Text> : null}
            </Box>
          )}
          {!status && !drill.day && list.gone.length ? (
            <Text size="footnote" dimColor>{list.gone.length} {list.gone.length === 1 ? 'day has' : 'days have'} no sessions left: Claude Code deleted their logs.</Text>
          ) : null}
          {inSpan?.loading && rows.length ? <Text size="footnote" dimColor>Updating…</Text> : null}
          {drill.saved ? <Box marginTop={1}><Text size="footnote" dimColor>Saved {drill.saved}</Text></Box> : null}
        </Box>
      )
    })()

    // The header: title, then the switches and the range.
    const header = (
      <Box justifyContent="space-between" alignItems="center">
        <Text weight="semibold">History</Text>
        <Box columnGap={2} alignItems="center" flexWrap="wrap" justifyContent="flex-end">
          <Box columnGap={1} alignItems="center">
            {lookPick}
            {syncButton}
            {namesButton}
          </Box>
          <Box columnGap={1}>{([7, 30, 90] as HistRange[]).map(pick)}</Box>
        </Box>
      </Box>
    )
    if (!Svg) {
      // A surface without vector drawing (the terminal).  The charts drew
      // nothing there, so the pane was headings over blank space.  Instead:
      // each chart's key figures as one row (historyView's `text`), under a
      // grey label column like the band's, and Daily as a strip of blocks.
      // Hours and Re-reading have no row form and are left out; the
      // drill-down (Sessions menus, list, Export CSV) is text already.
      if (drillView) return drillView
      const LW = 14 // label column, in cells (the band's LABW)
      const width = cols > 0 ? cols : 80
      const Row = (label: string, body: any, k = label) => (
        <Box key={k}>
          <Box width={LW} flexShrink={0}><Text size="footnote" dimColor>{label}</Text></Box>
          <Box flexShrink={1} minWidth={0}>{body}</Box>
        </Box>
      )
      // One block per day of the range, newest on the right, as many as fit;
      // a day with no work is the lowest block, dimmed.
      const days = Object.values(hv.dayWork).slice(-Math.max(7, width - LW - 2))
      const top = Math.max(...days, 1e-9)
      const BL = '▁▂▃▄▅▆▇█'
      const strip = (
        <Text size="footnote" color={darkOf(ME)}>
          {days.map((u, i) => <Text key={i} dimColor={u <= 0}>{BL[u <= 0 ? 0 : Math.min(7, Math.floor((u / top) * 7.99))]}</Text>)}
        </Text>
      )
      const rows = hv.text.map(r => {
        const body = r.label === 'Daily' && days.length + 2 + r.rest.length > width - LW
          // Too long for one row: the strip, then the last 7 days under it.
          ? <Box flexDirection="column">{strip}<Text size="footnote" dimColor wrap="truncate">{r.rest}</Text></Box>
          : (
            <Text size="footnote" wrap="truncate">
              {r.label === 'Daily' ? <Text>{strip}<Text>  </Text></Text> : null}
              <Text>{r.lead}</Text>
              <Text color={r.bad ? 'error' : undefined} dimColor={!r.bad}>{r.rest}</Text>
            </Text>
          )
        return [
          Row(r.label, body),
          r.label === 'Daily' ? <Box key="dayRow" marginLeft={LW}>{pickers.day}</Box> : null,
          r.label === 'Projects' ? <Box key="projRow" marginLeft={LW}>{pickers.project}</Box> : null,
        ]
      })
      return (
        <Box flexDirection="column">
          {header}
          <Box marginTop={1} flexDirection="column">
            {/* With no daily history yet, the rows that need none (7D used,
                5H and 7D pace) still show, as the desktop's tiles and paces do. */}
            {rows}
            {!hv.ok ? <Text size="footnote" dimColor>No history yet.</Text> : null}
          </Box>
          <Box marginTop={1}>
            <Text size="footnote" dimColor>{hv.full ? 'Estimates.' : 'Filling in older days…'}  Claude Code on this computer only.</Text>
          </Box>
        </Box>
      )
    }
    if (drillView) return drillView
    return (
      <Box flexDirection="column">
        {header}
        {/* The view: one of three, like a segmented control. */}
        <Box marginTop={1} columnGap={1}>
          {([['limits', 'Limits'], ['activity', 'Activity'], ['cost', 'Cost']] as const).map(([k, label]) => (
            <Button key={`view-${k}`} label={label} {...(k === hview ? { variant: 'primary' } : { plain: true, dimColor: true })}
              onPress={async () => { await update($, hviewAtom, () => k); await loadForCost($) }} />
          ))}
        </Box>
        {!hv.ok ? <Text size="footnote" dimColor>No history yet.</Text> : null}
        {hview === 'limits' ? (
          <Box flexDirection="column">
            {hv.tiles && fits.has(hv.tiles) ? <Box marginTop={1}><Svg source={hv.tiles.svg} alt={hv.tiles.alt} {...dims(hv.tiles.svg)} /></Box> : null}
            {section('Daily', hv.daily, pickers.day)}
            {section('5H pace', hv.pace)}
            {section('7D pace', hv.pace7)}
            {section('5H windows', hv.windows)}
            {section('Limit by time', hv.byTime)}
          </Box>
        ) : null}
        {hview === 'activity' ? (
          <Box flexDirection="column">
            {section('Projects', hv.projects, pickers.project)}
            {section('Hours', hv.hours)}
            {/* Sessions by day: the Daily chart is in Limits, its picker is here too. */}
            {hv.ok ? pickers.day : null}
          </Box>
        ) : null}
        {hview === 'cost' ? (
          <Box flexDirection="column">
        {section('Re-reading', hv.reread)}
        {/* Trends (0.10.0): what sessions cost over the range, and why. */}
        {section('Start-up load', hv.suTrend, hv.suTrend ? (
          <Box flexDirection="column">
            {hv.suTrend.note ? <Text size="footnote" dimColor>{hv.suTrend.note}</Text> : null}
            {/* Every optional part of the range.  Charts can't take a click, so
                each part's name is a button: it draws that part alone (and
                again, the colours back). */}
            {hv.suParts.length ? (
              <Box flexDirection="column" marginTop={1}>
                <Box>
                  <Box width={PART_W} flexShrink={0}><Text size="footnote" dimColor>Part</Text></Box>
                  <Box width={13} flexShrink={0} justifyContent="flex-end"><Text size="footnote" dimColor>Latest</Text></Box>
                  <Box width={9} flexShrink={0} justifyContent="flex-end"><Text size="footnote" dimColor>Biggest</Text></Box>
                  <Box width={3} flexShrink={0} />
                  <Box width={17} flexShrink={1} minWidth={0}><Text size="footnote" dimColor>First seen</Text></Box>
                  <Box width={5} flexShrink={0} justifyContent="flex-end"><Text size="footnote" dimColor>Days</Text></Box>
                </Box>
                {hv.suParts.map(p => {
                  const on_ = p.name === picked
                  const newest = p.latestDay === keys[keys.length - 1]
                  return (
                    <Box key={`part-${p.name}`} alignItems="center">
                      <Box width={PART_W} flexShrink={0} alignItems="center" overflow="hidden">
                        <Svg source={swatchSvg(p.col)} alt="" width={11} height={13} />
                        <Text> </Text>
                        <Button key={`pick-${p.name}`} label={p.label} {...(on_ ? { variant: 'primary' } : { plain: true })}
                          onPress={() => update($, pickAtom, () => (on_ ? null : p.name))} />
                      </Box>
                      <Box width={13} flexShrink={0} justifyContent="flex-end"><Text size="footnote" tabular dimColor={!newest}>{newest ? fmt(p.latest) : `${fmt(p.latest)} · ${shortKey(p.latestDay)}`}</Text></Box>
                      <Box width={9} flexShrink={0} justifyContent="flex-end"><Text size="footnote" tabular>{fmt(p.biggest)}</Text></Box>
                      <Box width={3} flexShrink={0} />
                      <Box width={17} flexShrink={1} minWidth={0}><Text size="footnote" wrap="truncate">{shortKey(p.first)}{p.firstOrEarlier ? ' or earlier' : ''}</Text></Box>
                      <Box width={5} flexShrink={0} justifyContent="flex-end"><Text size="footnote" tabular>{p.days}</Text></Box>
                    </Box>
                  )
                })}
              </Box>
            ) : null}
          </Box>
        ) : null)}
        {section('Per turn', hv.perTurn, hv.perTurn?.note ? <Text size="footnote" dimColor>{hv.perTurn.note}</Text> : null)}
        {section('Main causes', hv.causes, hv.causes ? (
          <Box flexDirection="column">
            {hv.causes.note ? <Text size="footnote" dimColor>{hv.causes.note}</Text> : null}
            {/* The suggestion for the most common cause. */}
            {hv.causes.tip ? (
              <Box flexDirection="column" marginTop={1} paddingX={1} borderStyle="round" borderColor="#d24f8c">
                <Text size="footnote" weight="semibold">{hv.causes.tip[0]}</Text>
                <Text size="footnote" dimColor>{hv.causes.tip[1]}</Text>
              </Box>
            ) : null}
          </Box>
        ) : null)}
        {section('Context and cost', hv.ctxCost, hv.ctxCost?.note ? <Text size="footnote" dimColor>{hv.ctxCost.note}</Text> : null)}
        {/* Costliest sessions: bars of what each session's work went on
            (costlyBars), then the table (text, so it has no size budget),
            where a session's subagents open under its row.
            The note explains the bars, so it goes when they are not drawn.
            The button is for a pane that came up on this view without a
            read being asked for. */}
        {section('Costliest sessions', bars, bars ? (
          <Box flexDirection="column">
            <Box columnGap={1} alignItems="center" flexWrap="wrap">
              {bars.note && fits.has(bars) ? <Text size="footnote" dimColor>{bars.note}</Text> : null}
              {!inSpan ? <Button key="readSess" label="Read Sessions" onPress={() => loadSessions($, range)} /> : null}
            </Box>
            <Box marginTop={1}>
              <Box width={8} flexShrink={0}><Text size="footnote" dimColor>Day</Text></Box>
              <Box width={6} flexShrink={0} justifyContent="flex-end"><Text size="footnote" dimColor>Turns</Text></Box>
              <Box width={8} flexShrink={0} justifyContent="flex-end"><Text size="footnote" dimColor>Context</Text></Box>
              <Box width={9} flexShrink={0} justifyContent="flex-end"><Text size="footnote" dimColor>Per turn</Text></Box>
              <Box width={7} flexShrink={0} justifyContent="flex-end"><Text size="footnote" dimColor>Share</Text></Box>
              <Box width={2} flexShrink={0} />
              <Box flexGrow={1} flexShrink={1} minWidth={0}><Text size="footnote" dimColor>Cause</Text></Box>
            </Box>
            {hv.costly.map((c, i) => {
              // Its subagents, once the sessions are read: one line that opens
              // their list under the row, as in the drill-down.  Work is not
              // weighed here and shares are of the session's parts, so the line
              // says what the bar's Subagents part says.  No line for a row
              // that could be two sessions, or one whose logs are gone.
              const sid = fullId(costIds, c.sid)
              const ag = sid ? agentList(inSpan?.agents?.[sid], () => 1, partsWork(inSpan?.parts?.[sid]), hide) : null
              const open = !!ag && costOpen === sid
              return (
                <Box key={`costly-${i}`} flexDirection="column">
                  <Box>
                    <Box width={8} flexShrink={0}><Text size="footnote">{shortKey(c.day)}</Text></Box>
                    <Box width={6} flexShrink={0} justifyContent="flex-end"><Text size="footnote" tabular>{c.turns}</Text></Box>
                    <Box width={8} flexShrink={0} justifyContent="flex-end"><Text size="footnote" tabular>{fmt(c.peak)}</Text></Box>
                    <Box width={9} flexShrink={0} justifyContent="flex-end"><Text size="footnote" tabular>{c.x === null ? '–' : `${c.x >= 10 ? Math.round(c.x) : c.x.toFixed(1)}x`}</Text></Box>
                    <Box width={7} flexShrink={0} justifyContent="flex-end"><Text size="footnote" tabular>{sharePct(c.share)}</Text></Box>
                    <Box width={2} flexShrink={0} />
                    <Box flexGrow={1} flexShrink={1} minWidth={0}><Text size="footnote" dimColor={!c.cause} wrap="truncate">{c.cause || (c.x === null ? '–' : 'Within usual range')}</Text></Box>
                  </Box>
                  {/* A voice call ran beside it (drill.ts VOICE_TAG), once the
                      sessions are read.  Not for a row that could be two sessions. */}
                  {sid && inSpan?.voice?.includes(sid) ? (
                    <Box marginLeft={8}>
                      <Text size="footnote" dimColor>{VOICE_TAG}</Text>
                    </Box>
                  ) : null}
                  {ag && ag.share > 0 ? (
                    <Box marginLeft={8}>
                      <Button key={`cagents-${sid}`} label={`${open ? '▾' : '▸'} ${agentsTxt(ag)}`} plain dimColor
                        onPress={() => update($, costOpenAtom, () => (open ? '' : sid) as any)} />
                    </Box>
                  ) : null}
                  {/* Work: each one's share of the range's work, as the table's Share. */}
                  {ag && ag.share > 0 && open ? agentRows(`c-${sid}`, ag, false, (_u, share) => sharePct(share * c.share), true) : null}
                </Box>
              )
            })}
          </Box>
        ) : null)}
        {section('Start-up parts', hv.startup, <Text size="footnote" dimColor>This session.  Sent on the first turn, after each cache miss, and by each subagent.</Text>)}
          </Box>
        ) : null}
        <Box marginTop={1}>
          <Text size="footnote" dimColor>{hv.full ? 'Estimates.' : 'Filling in older days…'}  Claude Code on this computer only.</Text>
        </Box>
      </Box>
    )
  })
}
