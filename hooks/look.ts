// Colours.  The greys follow the chosen look: `setLook` is the only code
// that changes them, and other files only read them (an imported value is
// read-only there, and always shows the latest value).  Imports nothing from
// the rest of the mod.

// ---------------------------------------------------------------------------
// Colour.  Bars use a rating-ring spectrum: the tip
// colour runs red -> amber -> green by how much is LEFT.  Colours in OKLCH.
// ---------------------------------------------------------------------------
export type Ok = [number, number, number]
const ERROR: Ok = [0.711, 0.166, 17.9] // Runenir's red hue
const WARNING: Ok = [0.837, 0.164, 84.4]
const SUCCESS: Ok = [0.773, 0.153, 163.2]
const mixOk = (a: Ok, b: Ok, t: number): Ok => {
  let h1 = a[2], h2 = b[2]
  const d = h2 - h1
  if (d > 180) h1 += 360
  else if (d < -180) h2 += 360
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, h1 + (h2 - h1) * t]
}
export const hexOk = ([L, C, H]: Ok) => {
  // OKLCH -> sRGB hex (Bjorn Ottosson's published OKLab matrices)
  const a = C * Math.cos((H * Math.PI) / 180), b = C * Math.sin((H * Math.PI) / 180)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const enc = (x: number) => Math.round(255 * Math.max(0, Math.min(1, Math.abs(x) <= 0.0031308 ? 12.92 * x : 1.055 * Math.abs(x) ** (1 / 2.4) - 0.055)))
  const rgbv = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
  return '#' + rgbv.map(v => enc(v).toString(16).padStart(2, '0')).join('')
}
export const tipOk = (consumed: number): Ok => {
  const v = 100 - Math.max(0, Math.min(100, consumed))
  return v <= 50 ? mixOk(ERROR, WARNING, v / 50) : mixOk(WARNING, SUCCESS, (v - 50) / 50)
}
export const shiftStart = (tip: Ok): Ok => [tip[0] - 0.12, tip[1] * 1.08, tip[2] - 18]
export const shiftEnd = (tip: Ok): Ok => [tip[0] + 0.04, tip[1], tip[2]]
export const tone = (consumed: number) => hexOk(tipOk(consumed))
export const rgb = (x: string) => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16))
export const mix = (a: string, b: string, t: number) => {
  const x = rgb(a), y = rgb(b)
  return '#' + x.map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, '0')).join('')
}
// The terminal's guess at the ground behind the band (the terminal draws no
// SVG, so its flat bar track is mixed toward this).  Graphical surfaces draw
// tracks and tints see-through instead, so they sit on any ground.
export const SURFACE = '#262626'
// Colours: Runenir's hues (the shared -nir UI library) at the lightness and
// saturation Mana Pool always used, so nothing got brighter or louder.  Greys
// carry Runenir's faint violet cast; the accent, blue and red are Runenir's.
// Plain words outside the SVGs use the app theme's own colours (theme keys,
// 0.9.0), so they follow Light and Dark and any theme.  Status words don't:
// see WORD below.
// Status colours (0.11.0) are Runenir's design-system status tokens as they
// stand: success, info, warning, and status-error, its one red, for every red
// mark.  Red words use danger-text, the same hue lightened (DANGER_TEXT).
export const RED = '#fc094c'
// Runenir's danger-text: every red word on the desktop, in both modes.
// The one red can't be a word (APCA Lc 36 on the dark grounds); this can:
// Lc 40 to 44 on the dark grounds (Runenir keeps it there, level with
// Apple's red; a red can't reach Lc 60 and stay red), 55 to 58 in Light.
export const DANGER_TEXT = '#fe5166'
// Inside an SVG every colour that changes with the mode (or the look) is a
// CSS variable, defined once per SVG by PALETTE_CSS (below) with a Light
// override.  Probe v2 (2026-12-02) showed `fill="var(--x)"` and
// `@media (prefers-color-scheme: light)` work in the band, image and
// interactive SVGs on the desktop, following the app's Light/Dark setting.
export const ME = 'var(--me)'     // the accent, per look: one-colour charts only (see ME_LOOK)
export const NEW = 'var(--new)'   // "new work" and "climb": the same in every look (see NEW_DUO)
export const HIST = 'var(--hist)' // "re-reading history" in the turn strip
export const DIM = 'var(--dim)'   // caption grey
// The band's refresh spinner on graphical surfaces: the terminal's braille
// frames, each shown for 160 ms by a CSS animation the SVG runs by itself, so
// the band never redraws to turn it.  Negative delays start every frame mid-
// cycle at once.  Where animation does not run, or with Reduce Motion, the
// first frame stays.  Drawn in the caption grey, so setLook rebuilds it.
const spinSvg = () => {
  const FR = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏', n = FR.length, ms = 160
  const frames = [...FR].map((g, k) =>
    `<text class="f${k === 0 ? ' f0' : ''}" x="0" y="10" style="animation-delay:-${((n - k) % n) * ms}ms">${g}</text>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 12" width="8" height="12">${PALETTE_CSS}` +
    `<style>.f{opacity:0;animation:s ${n * ms}ms step-end infinite}.f0{opacity:1}` +
    `@keyframes s{0%{opacity:1}${100 / n}%,100%{opacity:0}}` +
    `@media (prefers-reduced-motion:reduce){.f{animation:none}}</style>` +
    `<g font-family="Menlo, 'Apple Symbols', monospace" font-size="11" fill="${DIM}">${frames}</g></svg>`
}
// The Sync switch: Runenir's switch (the -nir UI library, proof/switches,
// "Plain" look).  A 42 x 24 pill and an 18 px white knob inset 3 px.  Off: a
// grey track (white at 11%; black at 9% in Light) pressed into the surface (a
// shadow along the top inside edge, a faint rim).  On: a flat fill in the
// accent, no glow.  `from` (the value before a click, given only right after
// one) slides the knob 18 px in 200 ms (--runenir-duration-switch) on
// --runenir-ease-out, moving only transform and opacity; Reduce Motion skips
// the slide.  The pane draws it; the click lands on the invisible region
// over it (switch.tsx).
export const switchSvg = (on: boolean, fill: string, from?: boolean) => {
  const slide = from !== undefined && from !== on
  const anim = (name: string, a: string, b: string) => slide
    ? `.${name}{animation:${name} 200ms cubic-bezier(.23,1,.32,1) both}@keyframes ${name}{from{${a}}to{${b}}}` : ''
  const offOp = on ? 0 : 1, onOp = on ? 1 : 0
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 42 24" width="42" height="24">` +
    `<style>${anim('k', `transform:translateX(${on ? -18 : 18}px)`, 'transform:none')}` +
    `${anim('f', `opacity:${offOp}`, `opacity:${onOp}`)}${anim('o', `opacity:${onOp}`, `opacity:${offOp}`)}` +
    // Light: a dark track on a light ground, a softer shadow and rim.
    `.t{fill:#fff;fill-opacity:.11}.s{fill-opacity:.45}.r{stroke:#fff;stroke-opacity:.07}` +
    `@media (prefers-color-scheme:light){.t{fill:#000;fill-opacity:.09}.s{fill-opacity:.2}.r{stroke:#000;stroke-opacity:.06}}` +
    `@media (prefers-reduced-motion:reduce){.k,.f,.o{animation:none}}</style>` +
    // the inner shadow along the top edge: a ring around the pill, blurred and nudged down 1 px, clipped to the pill
    `<defs><clipPath id="p"><rect width="42" height="24" rx="12"/></clipPath>` +
    `<filter id="i" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="1"/><feOffset dy="1"/></filter></defs>` +
    `<rect class="t" width="42" height="24" rx="12" fill="#fff" fill-opacity=".11"/>` +
    `<g class="o" opacity="${offOp}"><g clip-path="url(#p)"><path class="s" filter="url(#i)" fill="#000" fill-opacity=".45" fill-rule="evenodd" d="M-6-6H48V30H-6Z M12 0H30A12 12 0 0 1 30 24H12A12 12 0 0 1 12 0Z"/></g>` +
    `<rect class="r" x=".5" y=".5" width="41" height="23" rx="11.5" fill="none" stroke="#fff" stroke-opacity=".07"/></g>` +
    `<rect class="f" width="42" height="24" rx="12" fill="${fill}" opacity="${onOp}"/>` +
    `<circle class="k" cx="${on ? 30 : 12}" cy="12" r="9" fill="#fff"/></svg>`
}
// Pill levels: 0 green, 1 blue (an opportunity), 2 amber, 3 red.  Pills follow
// Runenir's badge rule: the level sits in the pill's tint and edge, and the
// words are main text (APCA Lc 87 to 89 in Dark, 78 to 82 in Light, where
// coloured words were 43 to 66).
// Runenir status: success, info, warning, error.  Colour-blind separation of
// every pair dE 10.6 or more (protan, green to amber), normal vision 21+.
// Light (0.11.0): Runenir has no light values, so the same hues are a step
// darker until a status circle reads on a white band (APCA Lc 47 to 64, was
// 26 to 36 for green and amber); each circle's mark keeps APCA Lc 49+.
// The red needs no change: Lc 64 on white.  [Dark, Light]
const LVL_DUO: [string, string][] = [['#35d399', '#00b17c'], ['#60a5fa', '#5a9ff3'], ['#fbbf25', '#ce9a06'], [RED, RED]]
export const LVL = LVL_DUO.map((_, i) => `var(--lv${i})`)
// The status symbols' circles (0.11.1, picked 2026-12-10): Runenir's status
// colours exactly, the same in both modes, each with a glow in its own colour
// rather than a shadow and edge (statusSymbol in register.tsx).  Level order.
export const STATUS = LVL_DUO.map(([d]) => d)
// Status words (picked 2026-12-10): Runenir's status tokens in Dark; in
// Light, the same hue darkened just enough to pass APCA Lc 60 (the floor for
// text this size) on every look's darkest Light surface: Lc 60 to 62, where
// the tokens themselves were Lc 10 to 41.  Each status word carries its
// status symbol too (statusWord in register.tsx).  On the dark grounds:
// green Lc 62 to 66, amber 70 to 74, red (DANGER_TEXT) 40 to 44.
// The terminal keeps the theme's own green, amber and red, which follow the
// person's terminal theme.
// [Dark, Light], as LVL_DUO: drawn into an image (statusWord in
// register.tsx), which follows the app's mode; a Text colour can't.
export const WORD = {
  success: [LVL_DUO[0]![0], '#00724e'],
  warning: [LVL_DUO[2]![0], '#805f06'],
  error: [DANGER_TEXT, '#bf0037'],
} as const
export type WordLevel = keyof typeof WORD
// The same levels for words outside an SVG (the terminal's pill brackets).
export const LVL_KEY = ['success', 'suggestion', 'warning', 'error'] as const
// A percent's colour as words: three status steps (0.9.0), as status words
// without the symbol (statusWord in register.tsx; WORD).
// The bar beside it keeps the smooth red-to-green tone (tone(), above).
export const toneKey = (consumed: number) => (consumed >= 85 ? 'error' : consumed >= 60 ? 'warning' : 'success')
// What fills the context (0.10.0): the start-up load and tool results, in
// the History pane's Start-up load chart (the band's Context bar has its own
// plums, CTX_COLS below).  A rose ramp, a hue no model uses.
// Checked with the dataviz validator against the greys beside them:
// colour-blind dE 11.4+ in Dark, 15.6+ in Light (Light's first rose, #f2a5cb,
// was 7.0 from grey for deutan readers, under the 8 floor).
export const STARTUP = 'light-dark(#f0a0c8,#e58cbc)' // Dark, Light (the form pair() makes; pair is defined further down)
export const TOOLRES = 'light-dark(#d24f8c,#9c2a63)'
// The band's Context bar: start-up, conversation, tool results.  One plum
// (OKLCH hue 350, low chroma) at three lightness steps, quiet start-up (the
// fixed overhead) to strong tools (the part that grows).  No greys, so no
// segment reads as the Turns legend's re-reading grey or new-work white;
// picked over the rose (too loud) in manapool-mockups/context-bar-inline.html.
// The History pane keeps STARTUP and TOOLRES.  Dataviz validator, adjacent
// segments: normal vision dE 17.1 in both modes, colour-blind 16.9 Light,
// 16.2 Dark.  Start-up sits under 3:1 against the card, so the bar keeps its
// edge.  Names inside (APCA Lc): Light 75, 60, 89; Dark 99, 82, 62, with
// CTX_INKS below.
export const CTX_COLS = ['light-dark(#4a373f,#e1c9d4)', 'light-dark(#836070,#b48fa0)', 'light-dark(#d3a5ba,#7d4b64)'] // Dark, Light
export const CTX_INKS = ['light-dark(#ffffff,#222222)', '#ffffff', 'light-dark(#0b0b0b,#ffffff)']
// 7D in the History pane (0.7.15): a dark grey, behind the 5H climbs and on
// 7D pace.  Was COLD's blue, too close to Sonnet's.  Behind the climbs it is
// only context (7D pace above is the real chart), so it stays quiet.  Checked
// with the dataviz validator's CVD sims: dE >= 7.9 from Other's grey, the
// nearest colour; Other is rare and a filled bar, this a thin line.
export const SEVEN = 'var(--seven)'
export const SEP = 'var(--sep)'   // the hairline between band sections
export const GRID = 'var(--grid)'
export const INK = 'var(--ink)'
export const EMPTY = 'var(--empty)' // a heatmap cell with no work, one step above the card
// Bigger and smaller limit in the History pane (0.7.8): Runenir's success green
// and its one red (0.11.0; was the red words colour).  Colour-blind
// separation dE 13.8 (deutan), above the 8 floor (was 9.1).  The same in both
// modes (checked on the light cards too).
export const UP = LVL_DUO[0]![0], DOWN = RED
// Past the usual range in the Per turn trend (0.10.0): the band's amber pill
// as a bar, and as text (the ▲ past the scale) a darker amber in Light.
// The type every drawn label uses (the system's own UI font), as an SVG attribute.
export const FONT = `font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif"`
export const AMBER = '#fbbf25'
// Start-up load by part (0.10.0): the six biggest optional parts (across all
// stored days, so a part keeps its colour when the range changes) get the
// chart palette's six hues, in this fixed order; every other part is OTHER,
// a neutral grey.  Past six, hues can't be told apart: the dataviz validator
// fails evenly spaced sets of 8, 12 and 20 (colour-blind dE under 2).  These
// six pass in both modes: colour-blind dE 11.1+ (Dark), 11.8+ (Light).
export const PART_COLS = ['light-dark(#338ced,#257de0)', 'light-dark(#e76624,#f47230)', 'light-dark(#00a888,#00b894)',
  'light-dark(#d28e05,#f2a600)', 'light-dark(#e24d8b,#ee7fac)', 'light-dark(#9887ef,#6a4ce2)'] // Dark, Light
export const PART_OTHER = 'light-dark(#3f3f3f,#c9c9c9)'
// A session's work by part (0.11.2): the bars over Costliest sessions.  Each
// part keeps the colour the pane already gives it: the start-up its rose,
// the conversation the re-reading grey, writing the "new work" white.  The
// three with no colour yet (tool results, subagents, thinking) take the chart
// palette's first three hues, in its order (PART_COLS: the same blue, orange
// and teal Start-up load draws with, further up the Cost view).  No model,
// status or accent colour: those already mean something in this pane.
// The start-up, conversation and tool results each draw in two shades: what
// was re-read from the cache at REREAD_OP of the colour, what was sent new
// at full strength.  Lightness is spent on that, so no two parts differ by
// lightness alone (which is why tool results are not TOOLRES here: its faded
// shade is the start-up's rose).
// Dataviz validator, on the fills as drawn (faded shades over Onyx's card),
// fills that sit side by side: colour-blind dE 12.8 Dark, 9.8 Light; normal
// vision 18.4 Dark, 15.7 Light.  The faded shades of two different parts are
// closer (pale rose to pale grey 3.3 for colour-blind readers in Light) and
// never touch: a part's own solid shade always follows its faded one.  So
// the bar also leans on its fixed order, the gap between parts and the keys
// in each tooltip.  At 0.45 the rose and its faded shade fell to 14.6 in
// Light, under the 15 floor.
export const SESS_COLS = { startup: STARTUP, conversation: HIST, tools: PART_COLS[0]!, writing: NEW, thinking: PART_COLS[2]!, subagents: PART_COLS[1]! }
export const REREAD_OP = 0.4
export const AMBER_INK = 'light-dark(#fbbf25,#9a6200)' // Dark, Light (pair's form)
// The History charts' card: Runenir's ground, darker than the band's grey
// (0.7.8; grey labels APCA Lc 47.5, was 44.6).  In Light a near-white card,
// lighter than the side pane (captions Lc 77).
export const CARD = 'var(--card)'
export const TILE = 'var(--tile)'  // a tile inside the tiles card, one step up

// One colour per model, fixed: a colour follows its model, never its rank.
// Gem palette (dev, 2026-12-09): each model sits on its Runenir gem's OKLCH hue
// (Opus Amethyst 291.5, Sonnet Sapphire 237.3, Fable Citrine 86, Mythos
// Sunstone 47.6, Haiku Turquoise 182.5).  Lightness and strength stay the
// checked 0.9.0 values (Sonnet's strength raised to 0.11 / 0.13 so it reads as
// blue, not grey).  The gems' own accents can't be used as is: all five share
// one lightness, and Citrine vs Sunstone fell to colour-blind dE 1.3.
// Checked as a set of six on every pair against the Amethyst card with the
// dataviz validator.  Dark: colour-blind worst dE 11.8, normal vision 19.0.
// Light: colour-blind 13.4, normal vision 15.2 (Haiku vs Sonnet, the floor).
// Accepted: Sonnet and Fable are lighter than the validator's band, and
// Sonnet, Fable and Haiku are under 3:1 on the light card, so legends and
// tooltips name them.  Mythos sits near the status red and Fable near the
// amber, as before; they share only the 5H windows chart, where position
// separates them.
// Was: opus #8d7cd5/#826dd2, sonnet #a8ceff/#81b4f6, fable #eac75e/#eabf31,
// haiku #16b09b/#0da995.
const MODEL_DUO: Record<string, [string, string]> = {
  opus: ['#8e7cd5', '#836dd2'], sonnet: ['#92d4ff', '#53bcf9'], fable: ['#f0c45e', '#f0bc31'],
  mythos: ['#d17746', '#da7135'], haiku: ['#0bb09f', '#01a998'], other: ['#5f5f5f', '#5f5f66'],
}
export const MODEL_COL: Record<string, string> = Object.fromEntries(Object.keys(MODEL_DUO).map(k => [k, `var(--m-${k})`]))

// Looks: the greys above in each of Runenir's nine gemstone colours (from the
// runenir-claude-theme repo's presets).  Each keeps Amethyst's OKLCH lightness
// and strength and turns only the hue, so text contrast is the same in all
// nine (APCA Lc 95 for text, 47 to 48 for captions, on the card).  Onyx drops
// the tint: plain greys that sit on any app theme, so it is the default.
// Model colours, green and red never change with the look: they carry meaning
// and were checked for colour-blind readers.  The side panel's own ground
// stays the app's: the app frames every pane in its colour, so a painted body
// showed as a box inside a frame.
// Order: card, tile, empty, grid, ink, dim, hist, seven, sep, tipBg, tipLine
export const LOOKS = {
  onyx: ['Onyx', '#0b0b0b #151515 #1b1b1b #3a3a3a #ececec #9a9a9a #6b6b6b #4a4a4a #474747 #353535 #4d4d4d'],
  amethyst: ['Amethyst', '#0b0a14 #15131f #1b1928 #3b3940 #edebf4 #9b99a1 #6c6a72 #4a4852 #48464d #36343b #4e4c53'],
  sapphire: ['Sapphire', '#040d13 #0a171e #0d1d27 #353b40 #e5eef4 #949ca1 #656d72 #414b52 #42484d #30363b #484e53'],
  turquoise: ['Turquoise', '#020e0c #071916 #0a201c #343d3b #e4efed #939d9b #646e6c #404d4a #414a48 #2f3836 #47504e'],
  emerald: ['Emerald', '#040e09 #0a1812 #0e2017 #353c38 #e6efea #949d98 #656e69 #424d47 #424945 #303733 #484f4b'],
  citrine: ['Citrine', '#0f0b03 #1a1408 #211a0b #3d3a33 #f0ece4 #9e9a92 #6f6b63 #4e4940 #4a4740 #38352e #504d46'],
  sunstone: ['Sunstone', '#130905 #1e120b #27170f #403935 #f4eae6 #a19894 #726965 #524742 #4d4642 #3b3430 #534c48'],
  ruby: ['Ruby', '#130808 #1f1011 #271617 #413838 #f5e9ea #a29898 #736969 #524646 #4e4545 #3c3333 #544b4b'],
  rosequartz: ['Rose Quartz', '#12080d #1d1016 #26161d #40383b #f3e9ee #a1989b #72696c #51464b #4d4548 #3b3336 #534b4e'],
} as const
export type LookName = keyof typeof LOOKS
// The same roles for the app's Light mode (picked 2026-12-01 in
// manapool-mockups/pane-colours.html, chosen against Runenir 0.2.0's light
// half on 2026-12-02).  A near-white card, lighter than the side pane, with
// the gem's tint; text APCA Lc ~100 on the card, captions 71 to 77, tooltip
// words 103, in all nine.  Same order as LOOKS.
export const LOOKS_LIGHT: Record<LookName, string> = {
  onyx: '#fafafa #f0f0f0 #ebebeb #d7d7d7 #222222 #636363 #868686 #bebebe #d1d1d1 #ffffff #cacaca',
  amethyst: '#faf9fe #efeefd #eae9fb #d7d6df #21202d #62626e #858590 #bdbdc5 #d0d0d7 #ffffff #cac9d2',
  sapphire: '#f5fbff #e4f3fc #ddeefa #d0d9df #16242c #59656d #7e888f #b7bfc5 #cbd2d7 #ffffff #c4ccd1',
  turquoise: '#f2fdfb #e2f5f1 #dbf1ec #cfdad8 #132623 #576764 #7c8987 #b6c0be #cad3d1 #ffffff #c3cdcb',
  emerald: '#f3fdf8 #e5f5ec #def1e6 #d1dad5 #16251e #596760 #7e8983 #b7c0bb #cbd3cf #ffffff #c4cdc8',
  citrine: '#fefaf1 #f6f0e1 #f2eada #dbd7cf #272114 #686357 #8a867b #c1bdb5 #d4d1ca #ffffff #cecac2',
  sunstone: '#fff9f6 #fcece5 #fae7de #dfd5d1 #2c1e17 #6d605a #8f837e #c5bcb7 #d7cfcb #ffffff #d2c8c4',
  ruby: '#fef9f9 #fdebeb #fbe5e5 #dfd4d5 #2d1d1d #6e5f5f #908283 #c5bbbb #d7cecf #ffffff #d2c8c8',
  rosequartz: '#fff8fb #fbebf2 #f9e5ed #ded4d8 #2b1d23 #6d5f65 #8e8287 #c4bbbf #d6ced2 #ffffff #d1c7cb',
}
// The variable names, in the order the LOOKS strings list them.
const ROLE_VARS = ['card', 'tile', 'empty', 'grid', 'ink', 'dim', 'hist', 'seven', 'sep', 'tb', 'tl'] as const
// Two kinds of chart colour (dev, 2026-12-09):
// - A colour a legend gives a meaning (new work, climb, start-up load, tool
//   results, models, status) is the same in every look, so "the white bars"
//   in a bug report means one thing whatever look the reporter uses.
// - A one-colour chart (pace line, hours heatmap, projects, the day strip)
//   takes the look's accent, ME_LOOK below.
// The accent can't be given a meaning: the nine gems cover the colour wheel,
// so any fixed meaning colour sits near some look's accent (the rose context
// colours fell to dE 2.3 against Rose Quartz's).
//
// "New work" and "climb": a neutral a step off the text colour (so it is not
// mistaken for a look's own ink in checks), white in Dark and
// near-black in Light.  No hue, so it can't meet any accent, model or status
// colour, and it differs from the re-reading grey by lightness alone, which
// every kind of colour vision sees.
const NEW_DUO: [string, string] = ['#e9e9e9', '#232323']
// The accent: the History pane's one-colour charts and the day strip.  It
// follows the look (was Amethyst's violet in every look).
// Dark: Amethyst's violet turned to each gem's OKLCH hue (as Runenir turns its
// own accent), so lightness and strength stay the same; Onyx takes Runenir's
// slate accent.  Light: the gem hue at OKLCH lightness 0.46.  At Amethyst's
// 0.58 the other hues sat too near the grey "re-reading" bars (Turquoise fell
// to colour-blind dE 1.3).  Amethyst keeps its checked 0.9.0 pair.
// Checked with the dataviz validator against each look's re-reading grey on
// its card.  Dark: colour-blind dE 11.3 (Ruby) to 21.3, normal vision 18.6+.
// Light: colour-blind 13.6 (Turquoise) to 17.4, normal vision 15.5+.  All
// over 3:1 on the card.
const ME_LOOK: Record<LookName, [string, string]> = {
  onyx: ['#94a3b8', '#4a596e'], amethyst: ['#a38df8', '#7865d5'], sapphire: ['#0cadf4', '#045f89'],
  turquoise: ['#09baa7', '#02675b'], emerald: ['#05be84', '#026947'], citrine: ['#c89909', '#6f5302'],
  sunstone: ['#ec7f42', '#8e3c01'], ruby: ['#f1747f', '#9f1b36'], rosequartz: ['#e675af', '#962065'],
}
// The Sync switch's "on" fill in each look: the accent fill the Runenir theme
// mod paints for that colour (runenir-claude-theme 0.2.0, role-accent-fill,
// the same in Light and Dark), so the switch matches the app's own switches.
// Was the -nir library's accent-fill until 0.9.0; Runenir 0.2.0's newer
// colour helper moved it.
export const SWITCH_ON: Record<LookName, string> = {
  onyx: '#6d7f9b', amethyst: '#8c51f5', sapphire: '#0086c6', turquoise: '#009187', emerald: '#00946c',
  citrine: '#9b7900', sunstone: '#c35c00', ruby: '#e71340', rosequartz: '#db1d89',
}
export const LOOK_NAMES = Object.keys(LOOKS) as LookName[]
export const DEFAULT_LOOK: LookName = 'onyx'
// "rose quartz", "Rose-Quartz" and "rosequartz" all name the same look.
export const toLook = (s: unknown): LookName | undefined => {
  const k = String(s ?? '').toLowerCase().replace(/[\s_-]/g, '')
  return (LOOK_NAMES as string[]).includes(k) ? (k as LookName) : undefined
}
// Sync with Runenir: the Runenir theme mod's nine colours have the same names
// as Mana Pool's looks, so the two can share one colour.
// Runenir names its backdrop scene `runenir-<colour>` (runenir-theme's
// register.tsx, apply()).  Any other scene, or none, is not Runenir's.
export const lookFromScene = (scene: unknown): LookName | undefined => {
  const m = /^runenir-(.+)$/.exec(String(scene ?? ''))
  return m ? toLook(m[1]) : undefined
}
// The look to draw: with sync on, the last colour Runenir set; otherwise (or
// before Runenir has set one) Mana Pool's own.  `synced` is the caller's
// "sync is on and Runenir is on this session".
export const lookOf = (own: unknown, seen: unknown, synced: boolean): LookName =>
  (synced ? toLook(seen) : undefined) ?? toLook(own) ?? DEFAULT_LOOK

// Every variable's [Dark, Light] value under the current look.  setLook fills it.
let DUO: Record<string, [string, string]> = {}
// The block every SVG that names a variable carries: the Dark values, then
// the Light ones inside a prefers-color-scheme query, so the SVG follows the
// app's mode by itself (no redraw).
let PALETTE_CSS = ''
const paletteCss = () => {
  const vars = Object.entries(DUO)
  const light = vars.filter(([, [d, l]]) => d !== l)
  return `<style>svg{${vars.map(([k, [d]]) => `--${k}:${d}`).join(';')}}` +
    `@media (prefers-color-scheme:light){svg{${light.map(([k, [, l]]) => `--${k}:${l}`).join(';')}}}</style>`
}
// Points every grey at the chosen look.  Called at the top of each render
// (band and History pane), before any colour is read; rendering is
// synchronous after that, so nothing sees a half-switched look.
// shortcut: module-level colours reassigned per render rather than passed
// down; fine while one look applies to the whole session, upgrade to a
// palette argument if two looks ever need to draw at once.
export const setLook = (n: LookName) => {
  const dark = LOOKS[n][1].split(' '), light = LOOKS_LIGHT[n].split(' ')
  const entries: [string, [string, string]][] = [
    ...ROLE_VARS.map((k, i): [string, [string, string]] => [k, [dark[i]!, light[i]!]]),
    ['me', ME_LOOK[n]],
    ['new', NEW_DUO],
    ...LVL_DUO.map((v, i): [string, [string, string]] => [`lv${i}`, v]),
    ...Object.entries(MODEL_DUO).map(([k, v]): [string, [string, string]] => [`m-${k}`, v]),
  ]
  DUO = Object.fromEntries(entries)
  PALETTE_CSS = paletteCss()
  SPIN_SVG = spinSvg()
}
export const palette = () => PALETTE_CSS
// A colour's [Dark, Light] pair: a variable's two values, a light-dark()
// pair's two halves, or a plain hex twice.
export const duoOf = (c: string): [string, string] => {
  const v = /^var\(--([\w-]+)\)$/.exec(c)
  if (v) return DUO[v[1]!] ?? ['#808080', '#808080']
  const p = /^light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)$/i.exec(c)
  return p ? [p[1]!, p[2]!] : [c, c]
}
// The Dark value of any colour: for the terminal, whose Text needs plain hex.
export const darkOf = (c: string) => duoOf(c)[0]
// One colour per mode: plain hex when both agree, else a light-dark() pair,
// which paint() turns into a class (below).
export const pair = (d: string, l: string) => (d === l ? d : `light-dark(${d},${l})`)
// mix() in both modes, for colours worked out from a variable (a heatmap
// cell, a grey turning green).
export const mixV = (a: string, b: string, t: number) => {
  const [ad, al] = duoOf(a), [bd, bl] = duoOf(b)
  return pair(mix(ad, bd, t), mix(al, bl, t))
}
// Turns every fill, stroke or stop-color given as a light-dark() pair into
// the Dark hex as the attribute, plus a class that holds the Light value in
// a prefers-color-scheme query (one <style> block after the opening <svg>
// tag).  The same query the palette uses, the method every probe passed.
// (CSS light-dark() itself only follows the mode where the element's
// color-scheme allows it, and stayed Dark in a check, 2026-12-02.)  A
// surface that drops <style> still draws the Dark colour.  Class names
// spell out their colours (qf36391febeed1), so two SVGs drawn into one page
// can never give one name two values.  Run over each SVG last.
export const paint = (svg: string) => {
  if (!svg.includes('light-dark(')) return svg
  const rules = new Map<string, string>()
  const body = svg.replace(/<[^<>]*light-dark\([^<>]*>/g, tag => {
    const mine: string[] = []
    let t = tag.replace(/ (fill|stroke|stop-color)="light-dark\(#([0-9a-f]{6}),#([0-9a-f]{6})\)"/gi, (_m, p: string, d: string, l: string) => {
      const c = `q${p[0]}${p === 'stop-color' ? 'c' : ''}${d}${l}`.toLowerCase()
      rules.set(c, `.${c}{${p}:#${l}}`)
      mine.push(c)
      return ` ${p}="#${d}"`
    })
    if (!mine.length) return tag
    const c = / class="([^"]*)"/.exec(t)
    t = c ? t.replace(c[0], ` class="${c[1]} ${mine.join(' ')}"`) : t.replace(/(\/?>)$/, ` class="${mine.join(' ')}"$1`)
    return t
  })
  if (!rules.size) return svg
  return body.replace(/^(<svg[^>]*>)/, `$1<style>@media (prefers-color-scheme:light){${[...rules.values()].join('')}}</style>`)
}
// A legend's colour key, as its own tiny SVG: a square, or the glyph the
// chart draws that mark with (● ○ │ ┄ ▨).  Carries only its own colour (the
// Dark hex, and the Light one through paint()), so a legend of ten adds
// about 2K to the pane.
export const swatchSvg = (col: string, glyph?: string) => {
  const [d, l] = duoOf(col), c = pair(d, l)
  // '◧': a part drawn in two shades (SESS_COLS): its faded shade on the
  // left half, the full colour on the right.
  const mark = glyph === '◧' ? `<rect x="1" y="2" width="9" height="9" rx="2" fill="${c}" fill-opacity="${REREAD_OP}"/><path d="M5.5 2H8a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H5.5Z" fill="${c}"/>`
    : !glyph || glyph === '■' ? `<rect x="1" y="2" width="9" height="9" rx="2" fill="${c}"/>`
    : `<text x="5.5" y="10.5" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,sans-serif" font-size="11" fill="${c}">${glyph}</text>`
  return paint(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 11 13" width="11" height="13">${mark}</svg>`)
}
// Hover.  The pane draws each chart in a sandboxed frame that runs CSS but no
// scripts (Svg isInteractive), so the crosshair and tooltip are CSS :hover
// alone: each hover group is an invisible hit area plus marks and a tooltip
// that are hidden until the pointer is over that area.  The tooltip ignores
// the pointer, so it never steals the hover from the area under it.  Hover
// groups go after every visible mark, so a tooltip is drawn on top.
// The tooltip's colours and the hover marks' strokes live here once, as
// classes, instead of on every target: a chart with a hover target per cell
// repeats them hundreds of times, and the desktop app draws no History pane
// at all once its charts together pass 262,144 characters (see PANE_MAX).
// Every class is used only inside a hover group, which is hidden by attribute
// too, so a surface that drops this block shows nothing wrong.
// Its colours are the palette's variables, so it follows the look and mode.
export const HOVER_CSS = `<style>.h .hv{opacity:0}.h:hover .hv{opacity:1}.hv{pointer-events:none}.b{fill:var(--tb);stroke:var(--tl)}.i{fill:var(--ink);font-weight:600}.d{fill:var(--dim)}.x{stroke:var(--ink);stroke-opacity:.55;stroke-dasharray:2 2}.o{fill:none;stroke:var(--ink);stroke-width:1.5}.h:hover .k{stroke:var(--ink);stroke-width:1.5}</style>`
export let SPIN_SVG = ''
setLook(DEFAULT_LOOK)
