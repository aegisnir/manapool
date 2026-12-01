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
export const SURFACE = '#262626'
// Colours: Runenir's hues (the shared -nir UI library) at the lightness and
// saturation Mana Pool always used, so nothing got brighter or louder.  Greys
// carry Runenir's faint violet cast; the accent, blue and red are Runenir's.
export const RED = '#f8707a'
export const ME = '#a38df8'      // your current model, and "new work" in the turn strip
export let HIST = '#6c6a72'      // "re-reading history" in the turn strip (follows the look: setLook)
export let DIM = '#9b99a1'       // caption grey (follows the look: setLook)
// The band's refresh spinner on graphical surfaces: the terminal's braille
// frames, each shown for 160 ms by a CSS animation the SVG runs by itself, so
// the band never redraws to turn it.  Negative delays start every frame mid-
// cycle at once.  Where animation does not run, or with Reduce Motion, the
// first frame stays.  Drawn in the caption grey, so setLook rebuilds it.
const spinSvg = () => {
  const FR = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏', n = FR.length, ms = 160
  const frames = [...FR].map((g, k) =>
    `<text class="f${k === 0 ? ' f0' : ''}" x="0" y="10" style="animation-delay:-${((n - k) % n) * ms}ms">${g}</text>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 12" width="8" height="12">` +
    `<style>.f{opacity:0;animation:s ${n * ms}ms step-end infinite}.f0{opacity:1}` +
    `@keyframes s{0%{opacity:1}${100 / n}%,100%{opacity:0}}` +
    `@media (prefers-reduced-motion:reduce){.f{animation:none}}</style>` +
    `<g font-family="Menlo, 'Apple Symbols', monospace" font-size="11" fill="${DIM}">${frames}</g></svg>`
}
export let SPIN_SVG = spinSvg()
// The Sync switch: Runenir's switch (the -nir UI library, proof/switches,
// "Plain" look).  A 42 x 24 pill and an 18 px white knob inset 3 px.  Off: a
// grey track (white at 11%) pressed into the surface (a shadow along the top
// inside edge, a faint 7% rim).  On: a flat fill in the accent, no glow.
// `from` (the value before a click, given only right after one) slides the
// knob 18 px in 200 ms (--runenir-duration-switch) on --runenir-ease-out,
// moving only transform and opacity; Reduce Motion skips the slide.  The pane
// draws it; the click lands on the invisible region over it (switch.tsx).
export const switchSvg = (on: boolean, fill: string, from?: boolean) => {
  const slide = from !== undefined && from !== on
  const anim = (name: string, a: string, b: string) => slide
    ? `.${name}{animation:${name} 200ms cubic-bezier(.23,1,.32,1) both}@keyframes ${name}{from{${a}}to{${b}}}` : ''
  const offOp = on ? 0 : 1, onOp = on ? 1 : 0
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 42 24" width="42" height="24">` +
    `<style>${anim('k', `transform:translateX(${on ? -18 : 18}px)`, 'transform:none')}` +
    `${anim('f', `opacity:${offOp}`, `opacity:${onOp}`)}${anim('o', `opacity:${onOp}`, `opacity:${offOp}`)}` +
    `@media (prefers-reduced-motion:reduce){.k,.f,.o{animation:none}}</style>` +
    // the inner shadow along the top edge: a ring around the pill, blurred and nudged down 1 px, clipped to the pill
    `<defs><clipPath id="p"><rect width="42" height="24" rx="12"/></clipPath>` +
    `<filter id="i" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="1"/><feOffset dy="1"/></filter></defs>` +
    `<rect width="42" height="24" rx="12" fill="#fff" fill-opacity=".11"/>` +
    `<g class="o" opacity="${offOp}"><g clip-path="url(#p)"><path filter="url(#i)" fill="#000" fill-opacity=".45" fill-rule="evenodd" d="M-6-6H48V30H-6Z M12 0H30A12 12 0 0 1 30 24H12A12 12 0 0 1 12 0Z"/></g>` +
    `<rect x=".5" y=".5" width="41" height="23" rx="11.5" fill="none" stroke="#fff" stroke-opacity=".07"/></g>` +
    `<rect class="f" width="42" height="24" rx="12" fill="${fill}" opacity="${onOp}"/>` +
    `<circle class="k" cx="${on ? 30 : 12}" cy="12" r="9" fill="#fff"/></svg>`
}
// Pill levels: 0 green, 1 blue (an opportunity), 2 amber, 3 red.  Pills follow
// Runenir's badge rule: the level sits in the pill's tint and edge, and the
// words are main text (APCA Lc 87 to 89, where coloured words were 43 to 66).
export const LVL = ['#35d399', '#79b4fe', '#fbbf25', '#f8707a']
export const COLD = '#79b4fe'    // the prompt cache has expired
// 7D in the History pane (0.7.15): a dark grey, behind the 5H climbs and on
// 7D pace.  Was COLD's blue, too close to Sonnet's.  Behind the climbs it is
// only context (7D pace above is the real chart), so it stays quiet.  Checked
// with the dataviz validator's CVD sims: dE >= 7.9 from Other's grey, the
// nearest colour; Other is rare and a filled bar, this a thin line.
export let SEVEN = '#4a4852'
export const WARM = '#f6b26b'    // the prompt cache is active
export let SEP = '#48464d'       // the hairline between band sections (follows the look)
// Greys below follow the chosen look (setLook): the values here are Amethyst,
// what every look started from.
export let GRID = '#3b3940'
export let INK = '#edebf4'
export let EMPTY = '#1b1928'   // a heatmap cell with no work, one step above the card
// Limit by time: a smaller limit than usual.  With ME (a bigger one) it is the
// diverging pair: OKLab dE 23 to 25 under normal, deutan and protan vision;
// 6.2:1 contrast on the card.
const CORAL = '#f08a5d'
// Bigger and smaller limit in the History pane (0.7.8): Runenir's success green
// and red text colour.  Colour-blind separation dE 9.1 (deutan), above the 8 floor.
export const UP = '#35d399', DOWN = '#fe5166'
// The History charts' card: Runenir's ground, darker than the band's grey
// (0.7.8; grey labels APCA Lc 47.5, was 44.6).  The band keeps SURFACE.
export let CARD = '#0b0a14'
export let TILE = '#15131f'  // a tile inside the tiles card, one step up
let TIP_BG = '#36343b', TIP_LINE = '#4e4c53' // a tooltip box, one step above the card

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
// The Sync switch's "on" fill in each look: Runenir's --runenir-accent-fill
// (the accent at OKLCH lightness 0.65 at most) for the accent the Runenir
// theme mod gives each colour (runenir-claude-theme presets.ts: Runenir's
// #a48bff turned to each hue; Onyx's slate #94a3b8), so the switch matches
// the Claude theme.  Worked out once with the same OKLab maths as hexOk.
export const SWITCH_ON: Record<LookName, string> = {
  onyx: '#8290a5', amethyst: '#9278eb', sapphire: '#0099e6', turquoise: '#00a892', emerald: '#00ac6f',
  citrine: '#bb8400', sunstone: '#dd691e', ruby: '#e25d6b', rosequartz: '#d65e9d',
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
// "sync is on and Runenir is here this session".
export const lookOf = (own: unknown, seen: unknown, synced: boolean): LookName =>
  (synced ? toLook(seen) : undefined) ?? toLook(own) ?? DEFAULT_LOOK
// Points every grey at the chosen look.  Called at the top of each render
// (band and History pane), before any colour is read; rendering is
// synchronous after that, so nothing sees a half-switched look.
// shortcut: module-level colours reassigned per render rather than passed
// down; fine while one look applies to the whole session, upgrade to a
// palette argument if two looks ever need to draw at once.
export const setLook = (n: LookName) => {
  ;[CARD, TILE, EMPTY, GRID, INK, DIM, HIST, SEVEN, SEP, TIP_BG, TIP_LINE] = LOOKS[n][1].split(' ') as [string, string, string, string, string, string, string, string, string, string, string]
  HOVER_CSS = hoverCss()
  SPIN_SVG = spinSvg()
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
// Rebuilt by setLook, since the tooltip greys follow the look.
const hoverCss = () => `<style>.h .hv{opacity:0}.h:hover .hv{opacity:1}.hv{pointer-events:none}.b{fill:${TIP_BG};stroke:${TIP_LINE}}.i{fill:${INK};font-weight:600}.d{fill:${DIM}}.x{stroke:${INK};stroke-opacity:.55;stroke-dasharray:2 2}.o{fill:none;stroke:${INK};stroke-width:1.5}.h:hover .k{stroke:${INK};stroke-width:1.5}</style>`
export let HOVER_CSS = hoverCss()
