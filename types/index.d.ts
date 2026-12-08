// Mana Pool: the shapes the mod keeps.  Numbers, model names and project names, never conversation text.

// Raw token counts of one span of calls.
export type Tokens = {
  input: number; output: number; cache_write: number; cache_read: number; messages: number
  units: number       // work units at the current weights (see the manual)
  listUnits?: number  // the same at plain list weights: the ledger's fixed yardstick
  turns?: number
  models?: Record<string, { input: number; output: number; cache_write: number; cache_read: number; units: number }>
}
// One limit window as last read.
export type Win = { kind: string; pct: number; resetsAt?: string; tokens: Tokens }
// One real tick of a meter: the window's totals at the moment its percent moved.
// lu = list units of the window so far (for the hundredths and the audit).
// rs = a used limit reset: this reading is that many points under the window's
// top, and the window's count starts again from it (scan.py save_readings).
export type Sample = { at: number; kind: string; pct: number; fresh?: number; lu?: number; resetsAt?: string; mix?: number[]; models?: Record<string, number[]>; u?: Record<string, number>; rs?: number }
// One turn of this session (your message plus the full reply, subagents included).
// u = its work units, h = the part spent re-reading the old conversation,
// f = the same turn in a fresh session after a hand-off, n = model calls.
// on / onf = the same turn priced on each model: as it ran here, and in a new
// session after a hand-off (work units, current weights; fast mode kept on
// the model it ran on, standard speed on the others).
export type Turn = { t: number; u: number; h: number; f: number; n: number; subs: number; out: number; ctx: number; k: string; live?: boolean; on?: Record<string, number>; onf?: Record<string, number> }
// This session, from scan.py.
export type Session = {
  since5h: { input: number; output: number; cache_write: number; cache_read: number; messages: number; units: number }
  allOn: Record<string, number>
  base: number; grow: number
  turns: Turn[]; turnCount: number; turnsIn5h: number
  share1h: number | null; hourUnits: number
  compactions: number; compactionsAll: number; lastCompact: number | null
  lastSeen: number | null; subagentCalls: number
  lastModel?: string | null  // family of the newest main-thread reply: whose prompt cache it is
  fast?: boolean  // the newest main-thread reply ran in fast mode
  fastX?: number  // what fast mode multiplies every price by
}
// One finished window, kept forever (the limit audit).
export type LedgerRow = {
  kind: string; resetsAt: string; start: number; end: number; pct: number; seen: number
  units: number; per1: number | null; tokens: number[]; byModel?: Record<string, number[]>
  models: string[]; outside: number; weights: string; at: number; readings: number
  orule?: number // the rule its outside (elsewhere) count was made under (scan.py ORULE)
  rule?: number  // the accounting rule it was built under (scan.py RULE)
}
// Model weights (scan.py): measured on whole 5H windows since 0.8.0.
// model_windows: windows where each model did 10%+ of the work.
export type Fit = {
  source: string; ticks: number; K: number[]; MM: Record<string, number>
  windows?: number; model_windows?: Record<string, number>; kept?: number; anchor?: string
  per1?: { units: number; lo: number; hi: number }  // Opus's list-price units per 1% of 5H (the ruler's own rate)
  measured?: Record<string, { x: number; windows: number; used: number; trust: number; lo: number; hi: number }>
  span?: [number, number]  // epoch seconds: the start of the first window the weights use, the end of the last
  score?: Score
}
// The accuracy check (scan.py accuracy): the newest `of` finished 5H windows
// with 10+ points, each predicted from the windows before it.  miss / list:
// how far off the forecasts were with the weights / at list prices, as a
// share of the points (0.069 = 6.9%).  better: windows where the weights were
// closer.  level: none = no 5H meter, learning = under `need` windows scored,
// list = every weight is 1.0x (the two forecasts are one), else high, medium
// or low.
export type Score = {
  level: 'none' | 'learning' | 'list' | 'high' | 'medium' | 'low'
  n: number; need: number; of: number
  miss?: number; list?: number; better?: number
}
// One local calendar day of work (scan.py's history.json): work units at list
// prices per model (m), per project folder (p) and per hour of the day (h),
// the part spent re-reading the conversation (r), model calls (n), and
// elsewhere (e): meter movement with no local work behind it, in list units;
// meter readings that day (s; none = elsewhere not measured); and, when use
// from an earlier day was caught that day, when it started (es, epoch seconds).
export type HistDay = { m: Record<string, number>; p: Record<string, number>; h: number[]; r: number; n: number; e?: number; s?: number; es?: number }
// full = older days were filled in from every transcript (the one-time backfill).
// from: the oldest day kept (YYYY-MM-DD; up to 400 days back, though only 92 are sent).
export type History = { full: boolean; days: Record<string, HistDay>; from?: string }
// One session's part of one local day (scan.py --sessions, read when the
// History drill-down asks, never kept): session id, day, project folder, first
// and last reply (epoch seconds), replies, your own messages, list units per
// model, and the part of them spent re-reading.
export type SessRow = [string, string, string, number, number, number, number, Record<string, number>, number]
// The rows read for a span of days (from..to), and when.  loading: a read is
// on its way; error: what went wrong.
export type Sess = { from: string; to: string; at: number; rows: SessRow[]; loading?: boolean; error?: string }
// The drill-down open in the History pane: a day and a project ('' = all).
// saved: where the last export went.
// month: 'YYYY-MM' picked in the list's Month menu (90D), '' or absent for all.
export type Drill = { day: string; project: string; month?: string; saved?: string }
// Limit by time (scan.py by_time): work per 1% of 5H by local weekday (Monday
// first) and `block`-hour slot, from kept meter ticks, model-adjusted.  A cell:
// pooled work per 1%, ticks, % moved, and the half-width of its 90% range.
// days: how many separate days the cell pools (0.7.13+; older scans leave it out)
export type ByTimeCell = { per1: number; n: number; days?: number; pct: number; err: number }
// days: how many separate days each weekday row pools (Mon first)
export type ByTime = { per1: number; ticks: number; block: number; grid: (ByTimeCell | null)[][]; days?: number[] }
// herePct: the points of pct the work here moved (pct less outside); per1 is over these.
export type Check = { per1: number | null; pct: number; herePct?: number; lo: number | null; hi: number | null; n: number; outside: number }
// API-key mode: no limit meter reported (an API key, Bedrock, Vertex...), so
// costs are in dollars at list price (register.tsx sets it).
// scale: Claude Code's cost over Mana Pool's for the same turns (the middle
//   of the last 10), 1 until 3 turns compare; every dollar figure is
//   multiplied by it, so a stale price table still lands near /cost.
// gap: that difference (0.12 = Claude Code 12% higher), null until 3 turns.
// turns: Claude Code's cost of each of your turns in this process, $, by the
//   turn's start (epoch seconds, as Turn.t).
// day: the same for whole days (Today, History): this session's /cost over
//   its transcript at list price, which also carries the side calls
//   transcripts never record (prompt suggestions); `scale` when unknown.
// session: /cost's total, $.  today: all Claude Code work on this computer
//   today, $, never less than this session.  ttlMs: the prompt cache's lifetime.
export type Money = { scale: number; day?: number; gap: number | null; turns: Record<string, number>; session?: number; today?: number; ttlMs: number }
// Limit resets and credits, typed in by hand from claude.ai Settings > Usage
// (the plugin API reports neither).  expires: ms.  A reset is "full" (5H and
// 7D back to 0) or "fable" (5H back to 0, and the Fable part of 7D).  A
// credit renews every week or month (every) until it ends (expires), or is
// one balance that expires.
export type Extra = {
  id: number; kind: 'reset' | 'credit'; expires: number
  type?: 'full' | 'fable'; count?: number           // resets
  name?: string; amount?: number; every?: 'week' | 'month' // credits
}
// A used reset Mana Pool saw (a fresh reading well under the window's top).
// took: the reset it counted down, so a re-typed use can give it back (extras.ts applyUse)
export type ResetUse = { at: number; type: 'full' | 'fable'; kind: string; from: number; to: number; took?: { id: number; type: 'full' | 'fable'; expires: number } }
export type Extras = { list: Extra[]; used?: ResetUse }
export type View = {
  wins: Win[]
  samples: Sample[]
  extras?: Extras         // limit resets and credits (store key "extras"), for the band row
  updatedAt: number
  ctx?: { tokens: number; window: number; percent?: number }
  compactAt?: number      // tokens at which Claude Code auto-summarizes
  model?: string
  rate?: number           // % of the 5H limit per work unit
  session?: Session
  weights?: Record<string, number[]>  // units per token: input, output, cache write, cache read
  long?: Record<string, { over: number; w: number[] }>  // long-prompt tier: past `over` tokens, weights `w`
  handoff?: { extra: number; noteOut: number }
  fit?: Fit
  // Limit size: each finished 5H window's work per 1%, model-weighted, by resetsAt
  limitSize?: Record<string, number>
  // each mixed 5H window's model shares in whole percent at the measured weights, by resetsAt (scan.py _limitMix)
  limitMix?: Record<string, Record<string, number>>
  check?: Check | null
  ledgerCount?: number
  unpriced?: Record<string, number>  // model id -> calls left out: not in the price table
  history?: History                  // the last 92 days, for the History pane
  byTime?: ByTime | null             // limit size by weekday and time of day
  money?: Money                      // API-key mode: costs in dollars (no limit meter)
  refreshing?: boolean
  frame?: number
  error?: string
}

declare module 'claude-code' {
  interface PluginState {
    'manapool': {
      view: Shaped<View | null>
      // 'full' = the detailed band, 'mini' = one line.
      mode: Shaped<'full' | 'mini'>
      // When the last reply landed (ms): the prompt cache's clock.
      lastReply: Shaped<number | null>
      // True while one of your turns is running.
      busy: Shaped<boolean>
      // The History pane's range in days.
      range: Shaped<7 | 30 | 90>
      // The History pane's copy of `view`, written at most every 5 minutes.
      hist: Shaped<View | null>
      // Mana Pool's own colour: a look's name (look.ts LOOKS), e.g. 'onyx'.
      look: Shaped<string>
      // The last colour the Runenir theme mod set, as a look's name ('' = none).
      runenir: Shaped<string>
      // Sync with Runenir (default on).
      sync: Shaped<boolean>
      // Runenir is loaded in this session.
      runenirHere: Shaped<boolean>
      // Runenir is turned off (/runenir off): its colours were cleared.
      runenirOff: Shaped<boolean>
      // The History drill-down that is open (null: the charts).
      drill: Shaped<Drill | null>
      // The sessions it lists, as last read (null: none read yet).
      sess: Shaped<Sess | null>
      // Project names shown as Project 1, 2... in the History pane (for screenshots).
      hideNames: Shaped<boolean>
    }
  }
}
