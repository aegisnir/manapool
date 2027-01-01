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
  why?: Why | null  // what this session costs per turn and why (0.10.0+)
}
// Why a session costs more (scan.py, "Why a session costs more").  Tokens
// unless named.  parts: the start-up load split by part, biggest first:
// [part id, name, tokens, optional 0/1 (an MCP server, CLAUDE.md, the skill
// list), usual tokens or null].  Empty when the logs have no request shape.
// split: the context as of the newest reply: [start-up, conversation, tool
// results].  perTurn / usualPerTurn: work units per turn, this session and
// the median of the newest `n` other sessions (null: under 5 to compare).
// recaches: replies that paid the whole context again.  subagents: subagent
// logs.  peak / usualPeak: the largest context.
export type Why = {
  startup: number; usualStartup: number | null
  parts: [string, string, number, number, number | null][]
  perTurn: number | null; usualPerTurn: number | null
  perTurnHigh?: number | null; perTurnTop?: number | null  // the usual range's top (upper quartile) and 9 in 10 (0.10.0)
  split: [number, number, number] | null
  recaches: number; subagents: number; peak: number; usualPeak: number | null; n: number
  // This session's advisor calls: [calls, tokens, list units], or null with
  // none.  Shown on their own, never in the work count (0.10.0).
  advisor?: [number, number, number] | null
  // Thinking's share of this session's work (0 to 1), and the usual thinking
  // per turn in work units (null: under 5 sessions) (0.10.0).
  think?: number; usualThink?: number | null
}
// The drill-down's cause numbers per session (scan.py --sessions "why"):
// [start-up tokens, peak context, re-caches, subagent logs, tool results'
// share of the context past the start-up, 0 to 1, thinking's share of the
// session's work, 0 to 1 (absent in a list saved before it was added)].
export type SessWhy = [number, number, number, number, number, number?]
// What a session's work in the span went on (scan.py --sessions "parts"), in
// list units; the parts add up to the session's work.  sub: its subagents'
// replies, whole.  out: writing (output that was not thinking).  th:
// thinking.  su, cv, tr: what its own replies were sent, by what was in the
// prompt (start-up, conversation, tool results), each as [re-read from the
// cache, new].  sup: the start-up's optional parts as shares of it, 0 to 1:
// [MCP servers, skill list, CLAUDE.md files and memory] (absent when the log
// has no shape record).  Token counts are exact; the split of a prompt by
// its content is an estimate (0.11.2).
// One of a session's subagents in the span (scan.py --sessions "agents"): a
// row per subagent log with work.  [label (the log's file name, agent-<id>,
// never anything from inside it), list units, replies, first and last reply
// (epoch seconds), the model that did most of its work (as shown), kind,
// description (the short task text from the file beside the log, cleaned and
// at most 80 characters, "" when there is none; shown in the pane only and
// never saved)].
// kind: 'agent'; 'workflow' (a log under subagents/workflows/); 'own' (side
// replies in the session's own log) or 'other' (a file under subagents/ that
// is not an agent's), which have no log of their own.  A session's rows add
// up to its parts' sub (0.11.2).
export type SessAgent = [string, number, number, number, number, string, string, string?]
export type SessParts = { sub: number; out: number; th: number; su: [number, number]; cv: [number, number]; tr: [number, number]; sup?: [number, number, number] }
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
// x: on the day the clocks go back, [the hour that happens twice, the work of
// its second pass].  h[that hour] holds both passes; x says how much came an
// hour later (scan.py fallback_hour).  Absent on other days and on older files.
// Trends (0.10.0; see scan.py "Trends"): tv once looked at; w, one row per
// session that worked that day; su, the start-up of the sessions that began
// that day; sp, its optional parts by name.
export type HistDay = {
  m: Record<string, number>; p: Record<string, number>; h: number[]; r: number; n: number; e?: number; s?: number; es?: number; x?: [number, number]
  tv?: number; w?: TrendRow[]; su?: [number, number | null, number]; sp?: Record<string, number>
}
// [session id's first 8 characters, work units, turns, start-up tokens,
// largest context, cache misses, subagent logs, tool results' share of the
// context (0 to 1), thinking's share of the work (0 to 1)]
export type TrendRow = [string, number, number, number, number, number, number, number, number]
// full = older days were filled in from every transcript (the one-time backfill).
// from: the oldest day kept (YYYY-MM-DD; up to 400 days back, though only 92 are sent).
// trendsMissing: days with work the trends have not looked at (the backfill adds them).
export type History = { full: boolean; days: Record<string, HistDay>; from?: string; trendsMissing?: boolean }
// One session's part of one local day (scan.py --sessions, read when the
// History drill-down asks, never kept): session id, day, project folder, first
// and last reply (epoch seconds), replies, your own messages, list units per
// model, and the part of them spent re-reading.
export type SessRow = [string, string, string, number, number, number, number, Record<string, number>, number]
// The rows read for a span of days (from..to), and when.  voice: the
// sessions a voice call ran beside.  loading: a read is on its way; error:
// what went wrong.
export type Sess = { from: string; to: string; at: number; rows: SessRow[]; why?: Record<string, SessWhy>; parts?: Record<string, SessParts>; agents?: Record<string, SessAgent[]>; voice?: string[]; loading?: boolean; error?: string }
// The drill-down open in the History pane: a day and a project ('' = all).
// saved: where the last export went.
// month: 'YYYY-MM' picked in the list's Month menu (90D), '' or absent for all.
// open: the session whose subagents are listed under it ('' or absent: none).
export type Drill = { day: string; project: string; month?: string; saved?: string; open?: string }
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
  unreadable?: number                // replies left out: their log line is damaged (scan.py _unreadable)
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
      // History's view: Limits, Activity or Cost (0.10.0).
      hview: Shaped<'limits' | 'activity' | 'cost'>
      // The start-up part picked in Cost's parts table (null: none).
      pick: Shaped<string | null>
      // Costliest sessions: the session whose subagents are listed under its row ('' for none).
      costOpen: Shaped<string>
    }
  }
}
