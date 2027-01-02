// The manual pane's text (/manapool opens it).  Pure: no `$`.

import type { LedgerRow, View } from '../types'
import { CMD, MODELS, cap, day, derive, dollarTxt, dur, fmt, grp, herePer1, moneyLine, pctTxt, usd } from './numbers.js'
import { manualLines } from './extras.js'

// ---------------------------------------------------------------------------
// Data status: how far to trust the numbers, and what they rest on.  Labels
// and numbers only.  The accuracy figures come from scan.py (accuracy).
// ---------------------------------------------------------------------------
const LEVEL: Record<string, string> = { high: 'High', medium: 'Medium', low: 'Low' }
const pct1 = (x: number) => `${(x * 100).toFixed(1)}%`
// "Nov 5" from epoch ms or a local YYYY-MM-DD day
const short = (t: number | string) => {
  // a day is read as local midnight: new Date('2026-09-08') would be UTC and show Sep 7 west of London
  const [y = 1970, m = 1, dd = 1] = typeof t === 'string' ? t.split('-').map(Number) : []
  const d = typeof t === 'number' ? new Date(t) : new Date(y, m - 1, dd)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
// "Today at 7:30 AM" or "Dec 7 at 7:30 AM"
const when = (ms: number, now: number) => {
  const sameDay = new Date(ms).toDateString() === new Date(now).toDateString()
  return `${sameDay ? 'Today' : short(ms)} at ${new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
}
export const dataStatus = (v: View, now: number): string[] => {
  const L: string[] = []
  const sc = v.fit?.score
  const level = sc?.level ?? 'learning'
  const reads = v.samples.filter(s => s.at > 0)
  // scan.py decides "no 5H meter" from every kept reading: the view saved for
  // a quick start holds only the current windows' readings, and right after a
  // 5H reset those can all be 7D
  const five = level !== 'none'
  const rows: [string, string][] = []
  if (!five) rows.push(['Accuracy', '**No 5H meter**'])
  else if (level === 'learning' || !sc) rows.push(['Accuracy', `**Learning** (${sc?.n ?? 0} of ${sc?.need ?? 10} windows)`])
  else if (level === 'list') {
    rows.push(['Accuracy', '**Same as list prices** (one model)'])
    if (sc.miss != null) rows.push(['Average miss', pct1(sc.miss)])
  } else {
    rows.push(['Accuracy', `**${LEVEL[level] ?? cap(level)}**`])
    if (sc.miss != null) rows.push(['Average miss', pct1(sc.miss)])
    if (sc.list != null) rows.push(['Without weights', pct1(sc.list)])
    if (sc.better != null) rows.push(['Better in', `${sc.better} of ${sc.n} windows`])
  }
  if (reads.length) {
    const first = reads.reduce((a, b) => Math.min(a, b.at), Infinity) * 1000  // reduce: 120 days of readings is too many to spread into Math.min
    const lastS = reads.reduce((a, b) => (b.at > a.at ? b : a))
    const ms = lastS.at * 1000
    rows.push(['Last reading', `${when(ms, now)} (${five ? '' : '7D, '}${dur(now - ms)} ago)`])
    rows.push(['Meter readings', `${short(first)} to ${short(ms)}${five ? '' : ' (7D only)'}`])
  } else {
    rows.push(['Last reading', 'None yet'])
  }
  const span = v.fit?.span
  rows.push(['Weights from', !five ? 'Needs 5H readings' : span && v.fit?.windows ? `${v.fit.windows} windows, ${short(span[0] * 1000)} to ${short(span[1] * 1000)}` : 'None yet'])
  const days = Object.keys(v.history?.days ?? {}).sort()
  const [firstDay, lastDay] = [v.history?.from ?? days[0], days[days.length - 1]]
  if (firstDay && lastDay) rows.push(['History', `${short(firstDay)} to ${short(lastDay)}`])
  const unp = Object.entries(v.unpriced ?? {})
  rows.push(['Unpriced models', `${unp.length ? unp.map(([m, n]) => `${m}, ${n} calls`).join('; ') : 'None'} (last 29 days)`])
  // Replies whose log line is damaged: their tokens are missing from every total.
  const bad = v.unreadable ?? 0
  rows.push(['Unreadable replies', `${bad ? grp(bad) : 'None'} (last 29 days)`])
  L.push('## Data status', '')
  L.push('| Item | Value |', '|---|---|')
  for (const [k, val] of rows) L.push(`| ${k} | ${val} |`)
  L.push('')
  // the note explains the figures, so it shows only with them
  if (rows.some(([k]) => k === 'Average miss')) L.push(`Average miss: the last ${sc?.of ?? 30} finished 5H windows (10+ points), each predicted from the windows before it.${rows.some(([k]) => k === 'Without weights') ? '  Without weights: the same at API list prices.' : ''}`, '')
  return L
}

// ---------------------------------------------------------------------------
// The manual (side pane).  Pure: no `$`.
// Written for someone who just installed Mana Pool: each entry opens with
// what it tells you, and the rules and edge cases wait in "Details" at the
// end, so the answer is never buried under the method.
// ---------------------------------------------------------------------------
export const manualText = (v: View | null, last: number | null, now: number, ledger: LedgerRow[]): string => {
  const L: string[] = []
  L.push('# Mana Pool: user manual', '')
  L.push('Mana Pool answers three questions:', '')
  L.push('- **Will I make it to the reset?**  The 5H and 7D bars.')
  L.push('- **Is this session getting expensive?**  Last turn and the Cost pill.')
  L.push('- **Is my limit its usual size?**  The Limit check.', '')
  L.push('It never calls a model, so it uses none of your limit.', '')

  // API-key mode (v.money): what changes, said once near the top.
  const money = v?.money
  if (money) {
    L.push('## API key', '')
    L.push('This session reports no 5-hour or weekly limit, as with an API key, Bedrock or Vertex.  So every cost is in dollars, and the parts that need a limit are off: the bars, runway, the Limit check, elsewhere, model weights and the limit audit.  The History pane shows dollars per day at list prices, without the charts that need a meter (pace, 5H windows, limit by time).', '')
    L.push('- **Session:** Claude Code\'s own total, the same as `/cost`.  **Today** is all Claude Code use on this computer today, any sign-in.  It is an estimate: transcripts miss side calls `/cost` counts (prompt suggestions, for one), so the day is scaled by how this session\'s `/cost` compares with its transcript, and it never shows less than this session.')
    L.push('- **Last turn:** Claude Code\'s own cost of that turn when it ran in this session, else Mana Pool\'s.')
    L.push('- **Forecasts** (next turn, new session, cache, other models) use API list prices from Mana Pool\'s price table, scaled to agree with `/cost` on your recent turns.  When the two differ by more than 5%, the band says **prices differ from /cost**: the price table needs an update.')
    L.push(`- **Now:** ${moneyLine(money)}.  ${money.gap === null ? 'Prices are compared once 3 turns can be.' : `Claude Code's prices run ${Math.abs(money.gap * 100).toFixed(1)}% ${money.gap >= 0 ? 'above' : 'below'} Mana Pool's on your last turns.`}  The prompt cache lasts ${money.ttlMs >= 3600e3 ? '1 hour' : `${Math.round(money.ttlMs / 60e3)} minutes`} here.`)
    L.push('- **Dollars are estimates,** not the bill: Bedrock, Vertex and agreed rates can differ.  Mana Pool switches to dollars only after a reply comes back priced with no limit reading, and back to the bars as soon as a reading arrives.', '')
  }

  L.push('## The band, row by row', '')
  L.push('- **7D / 5H bars:** how much of the weekly and 5-hour limits you\'ve used.  Green means plenty left, red nearly full.  A `~` marks an estimate: the meter only shows whole percents, so Mana Pool estimates the decimals.')
  L.push('- **Inside each bar** (above it in a terminal): your pace and when the limit resets.  If you\'d hit 100% first, it says **runs out in N · resets in M**.  In Mini, a limit that would run out turns into a ring with **out in N** beside it.')
  L.push('- **Last turn:** what your last message and its full reply cost, in % of 5H (every model call, subagents included).  Beside it: what the same turn would cost in a new session, and how many turns a hand-off takes to pay for itself.  The **Cost pill** on the right sums it up.')
  L.push('- **next** (on the Last turn line): a forecast of your next turn here, from your last 3 turns on the model you\'re on now, plus the re-cache if the cache has expired.')
  L.push('- **Turns:** one small bar per turn this session.  Grey is re-reading the conversation, white is new work (black in Light mode).  Dim bars are from before this 5-hour window (a thin line marks where it began).  Then the turn count, how much of 5H this session has used this window, and its share of the last hour\'s use across all your sessions.  Open the band in each session to see which one uses the most.')
  L.push('- **Context:** how big the conversation is, how much of the context window it fills, how fast it grows, and how close auto-compact is.  The **Context pill** warns when a session is long enough for Claude to start losing track of earlier detail.')
  L.push('- **Context bar** (at the start of the Context row): what the context holds, in three shades of plum (start-up the faintest, tool results the strongest), named inside the bar where a name fits.  It shows once the conversation and tool results reach 2% of the context (on the first turn the context is all start-up), and goes when the row is too narrow for it and the words.  **Start-up** is what a session sends before any work: tool definitions, the system prompt, MCP servers, the skill list and CLAUDE.md.  Then the **conversation**, and **tool results** (file reads, searches, command output).  Each is re-read on every turn.')
  L.push('- **Per turn:** this session\'s work per turn against your usual, the middle of your newest 30 sessions from the last 30 days, and what makes the difference: a start-up 1.5x usual or more (and the MCP server or file behind it), a context twice your usual peak, tool results filling half the context past the start-up, 3+ cache misses, 3+ subagents (each pays its own start-up), or thinking (the model reasoning before it answers, set by the effort level) at 2x your usual per turn and a quarter or more of the work.  Causes are named only past your usual range.  With no cause to name, the row says how this session compares ("1.1x usual · within usual range", or "no single cause" past it), and names the start-up only while the Context bar is hidden, so no size shows twice.')
  L.push('- **Advisor** (only when the session used it): calls to the advisor, the stronger model a session can consult, and their tokens.  The logs keep these apart from the reply that made them, and Mana Pool keeps them out of the work count.  In this Mac\'s logs (89 5-hour windows, Nov to Dec 2026) windows with heavy advisor use bought the same logged work per 1% as windows without, so advisor work did not seem to move the 5-hour meter.  That is one account and undocumented, so it may differ for you: Limit check would show it as less work per 1%.  In API-key mode the row shows the advisor\'s share of the session\'s cost, at list price.')
  L.push('- **Cache:** the prompt cache clock.  **Active** (green) means the conversation is still cached, so the next message re-reads it cheaply.  An hour after the last reply (on an API key, the length Claude Code reports, usually 5 minutes) it **expires** (amber), and the next message pays once to cache the whole conversation again.  Each model has its own cache: after a switch it shows **Model changed**, and the next message pays that too.')
  L.push('- **Limit check** (once past windows are recorded): whether your 5-hour limit is its usual size right now.  **Normal** means within 15% of usual.  Red means a smaller limit (15%+ less work per 1%), or limit used **elsewhere**.  Elsewhere points for this window show here whenever there are any.')
  L.push(`- **Resets** (only when it matters): the free limit resets you typed in with \`/${CMD} resets\`.  How many, how much of 7D one would give back, and when the first expires.  It shows when one expires within 7 days (**Expires in** pill), or when a limit would run out while one is available (**Reset available** pill).`)
  L.push('- **Other models:** what moving to each other model would cost, two ways.  **Switch now:** this session changes model; the whole conversation is cached on the new model once, and every turn still re-reads it.  **Hand off:** write a short note and start a new session on that model; it starts small and carries no old conversation.  Each shows a one-time cost, then a cost per turn.  Green marks the cheaper path over the next 5 turns.  The longer a session gets, the more a hand-off wins.')
  L.push('- **⊞ ⓘ ∨ ∧** (▤ ⓘ ▾ ▴ in a terminal)**:** the History pane, this manual, Mini (one line) and Full.  In a terminal, Claude Code’s own **[-]** beside them hides the whole band (also ctrl+x ctrl+a).  Mini shows the bars, **elsewhere** when there is any, the last turn (with a status symbol for whichever of Cost and Context is worse, when it needs a look), and the cache clock.  In the desktop app the bars grow with the band and add the reset time, then the pace, and the groups spread evenly across the band.  In the desktop app, Full looks best with **Settings → Appearance → Transcript width** set to **Wide**.', '')

  L.push('## The status symbols', '')
  L.push('On Full, a row needing a look ends in a symbol and a word: ✓ green, ⓘ blue, ▲ amber, ✕ red.  Green states (Keep going, Usual, Fine) are left off, so only what needs a look shows.', '')
  L.push('| Row | Green (not shown on Full) | Blue | Amber | Red |', '|---|---|---|---|---|')
  L.push('| **Cost** | Keep going | Good moment to switch: the cache expired and turns here cost 1.3x+ a new session, so switching now costs little extra | Consider a hand-off: turns cost 1.5x+ a new session, and a hand-off pays back within 5 turns | Hand off: 2.5x+, paying back within 2 turns |')
  L.push('| **Per turn** | Usual: within your usual range (up to the upper quartile of those 30 sessions, and at least 1.5x) | Learning: under 5 sessions to compare | Past your usual range | Past 9 in 10 of those sessions (and at least 3x) |')
  L.push('| **Context** | Fine | | Getting long: 50%+ of the context used, or auto-compact about 5 turns away | Hand off: auto-compact about 2 turns away, or it already ran (a `/compact` you ran yourself doesn\'t count) |')
  L.push('', 'The Cost pill uses the middle of your last 3 turns, so one odd turn doesn\'t flip it.', '')
  L.push('How much detail Claude has lost can\'t be measured, so the Context pill uses stand-ins: how full the context is, how fast it grows, and how close **auto-compact** is.  (When the context fills up, Claude Code summarizes the old conversation on its own, and detail is lost.)  A hand-off note you write keeps more than an automatic summary.', '')

  L.push('## Alerts', '')
  L.push('- **Pop-up** (8 seconds, no sound) when a pill gets worse.  Once per pill state per session; it can show again only after the pill has been better for 15 minutes, so a pill flickering at a threshold pops up once.  Also shows over Remote Control.')
  L.push('- **System notification** when the 5-hour limit will run out within about 30 minutes at your current pace.  Once per window, across all sessions.  On a Mac it falls back to a macOS notification if Claude Code\'s own can\'t show.')
  L.push('- **Limit resets and credits** you typed in: a notification 3 days and 1 day before each expires.  Once each, across all sessions.', '')
  {
    // Limit resets and credits (extras.ts): what each would give back now.
    const dx = v && v.wins.length > 0 ? derive(v, last, now) : null
    L.push(...manualLines(v?.extras, now, dx?.w7 ? dx.est(dx.w7) : undefined, dx?.w5 ? dx.est(dx.w5) : undefined, dx?.w7))
  }

  if (v && (v.wins.length > 0 || money)) {
    const d = derive(v, last, now)
    L.push('## Live numbers', '')
    if (!money) L.push('| Window | Used | Resets | Pace | Runway | Work units | Raw tokens | Calls |', '|---|---|---|---|---|---|---|---|')
    for (const w of [d.w5, d.w7]) {
      if (!w) continue
      const rw = d.runway(w)
      const t = w.tokens
      L.push(`| ${w.kind === 'five_hour' ? '5 hour' : '7 day'} | ${d.est(w).toFixed(2)}% | ${w.resetsAt ? day(Date.parse(w.resetsAt)) : '?'} | ${rw.r > 0 ? (w.kind === 'five_hour' ? `${rw.r.toFixed(1)}%/h` : `${(rw.r * 24).toFixed(1)}%/day`) : '-'} | ${rw.text} | ${grp(t.units)} | ${grp(t.input + t.output + t.cache_write + t.cache_read)} | ${grp(t.messages)} |`)
    }
    L.push('')
    if (d.ses) {
      const s = d.ses
      const spent = money ? `Cost so far: ${money.session === undefined ? '?' : `~${dollarTxt(money.session)}`} (\`/cost\`).` : `This 5-hour window: ${grp(s.since5h.units)} work units = ${d.ok ? pctTxt(d.sesPct) : '?'} of 5H.`
      L.push(`**This session:** ${s.turnCount} turns, ${s.subagentCalls} subagent calls, started from a ${fmt(s.base)} context, grows about ${fmt(s.grow)} a turn, ${s.compactions} auto-compacts so far.  ${spent}`, '')
      const rows = s.turns.slice(-12)
      if (rows.length) {
        L.push('| Turn started | Model | Calls (subagent) | Context at start | Cost | Re-reading | New session | Ratio |', '|---|---|---|---|---|---|---|---|')
        for (const t of rows) {
          L.push(`| ${day(t.t * 1000)}${t.live ? ' (running)' : ''} | ${cap(t.k)} | ${t.n} (${t.subs}) | ${fmt(t.ctx)} | ${d.ok ? d.amt(money?.turns[String(t.t)] ?? d.pc(t.u)) : grp(t.u)} | ${t.u > 0 ? Math.round((t.h / t.u) * 100) : 0}% | ${d.ok ? d.amt(d.pc(t.f)) : grp(t.f)} | ${t.f > 0 ? (t.u / t.f).toFixed(1) : '-'}x |`)
        }
        L.push('')
      }
    }
  }

  L.push('## History pane', '')
  L.push(`The ⊞ button (▤ in a terminal, or \`/${CMD} history\`) opens charts of past use over 7, 30 or 90 days.  Three views: **Limits** (Tiles, Daily, the pace charts, 5H windows, Limit by time), **Activity** (Projects, Hours) and **Cost** (the rest).  Each is drawn on its own, as the app draws only so much chart in one pane.  Hover anything for exact numbers.  Each model keeps one colour everywhere: Opus violet, Sonnet blue, Fable gold, Mythos orange, Haiku teal, grey for any other.`, '')
  L.push('- **Tiles:** 7D used; **Per day left**, what\'s left of 7D spread evenly over the days until it resets; and **Re-reading**, the share of the last 7 days spent re-reading.')
  L.push('- **Daily:** work per day by model, in % of 7D.  Hatched on top: elsewhere.  A day with no meter readings says **not measured**.')
  L.push('- **5H pace:** this window against your usual windows, with a projection to 100% and a dashed even-pace line.  Each rise is coloured by the model that did most of the work behind it; grey rises are elsewhere.  The shaded range is the middle half of your past windows.')
  L.push('- **7D pace:** this week against an even pace and against last week (with 3 past weeks, against your usual weeks).  Until 4 weeks are measured, past weeks are estimated from your history, marked `~`.')
  L.push('- **5H windows:** every 5-hour window on a timeline.  Top: how far each climbed.  Bottom: how big the limit was, green above usual and red below.  A run of red means less work on this computer bought each 1% (a smaller limit, or use elsewhere this computer can\'t see).  The right scale shows the same figure as dollars at Opus API prices: what that work would cost through the API, not what your plan costs.')
  L.push('- **Limit by time:** how big the limit is by weekday and 4-hour block.  Green is bigger, red smaller.  An outlined cell has too little data to trust.  It measures how much the limit holds at that time, not how much you got done.')
  L.push('- **Projects:** work by the folder a session ran in, its subagents included (a worktree counts as its repository).  Over 30 or 90 days a project can pass 100%: more than one week\'s limit.')
  L.push('- **Hours:** work by weekday and hour, in local time.')
  L.push('- **Re-reading:** per day, the share of work spent re-reading.')
  L.push('- **Start-up load:** each day\'s median start-up (of the sessions that began that day): built-in parts at the bottom, then each optional part in its own colour.  The six biggest optional parts (across every day kept, so a part keeps its colour when you change the range) get a colour each; the rest share grey **Other**.  More than six colours can\'t be told apart.  A faded bar is a day before the parts were logged.  The table under it lists every optional part in the range: its size on the newest day it was there (**Latest**), its **Biggest**, the day it was **First seen** ("or earlier" when that is also the first day parts were logged) and how many **Days** it was there.  Click a part\'s name to draw it alone on its own scale; click it again for the colours.  With Hide Names, MCP servers show as MCP 1, 2...')
  L.push('- **Per turn:** each day\'s median session against your usual, the middle of every session in the range.  The shaded band is your usual range (the middle half of those sessions); amber bars are past it.  ▲ marks a day past 4x.')
  L.push('- **Main causes:** sessions past your usual range, by week (by day at 7D), under the first cause the Per turn row would name: long context, tool results, cache misses, start-up, subagents, thinking, or no single cause.  Under it, a suggestion for the most common cause.  Each session counts once, in the week it first worked, as in the Sessions list.  Days kept before 0.10.0 get these numbers from a one-time read of the logs still on this computer; days whose logs are gone stay empty.')
  L.push('- **Context and cost:** every session in the range as a dot: across, its largest context; up, its work per turn against your usual (doubling at each line).  Amber dots are past your usual range.  The dashed line is twice your usual largest context, where the Per turn row starts calling it long context.  The tiles on top: how many sessions passed that line, their share of the work, and how often they ran past your usual per turn against shorter ones.  Hover a strip for its sessions.')
  L.push('- **Costliest sessions:** the eight sessions with the most work in the range.  Each has a bar as long as its share of the range\'s work, cut into what that work went on: start-up, conversation and tool results (what its own replies were sent), writing and thinking (what they wrote), and subagents.  The first three have two shades: faded is what was re-read from the cache, solid what was sent new.  Point at a part for its numbers; the start-up\'s also split it into MCP servers, skills, CLAUDE.md and what is built in.  The parts are read from the session logs when the view opens, so a session whose logs are gone draws as an outline.  The table under the bars: day, turns, largest context, per turn against usual, share and the main cause when past your usual range.  A session that ran subagents has a line under its row (**21 subagents · 50% of session**): click it to list them, biggest first, each with its length, name, model, share of the session and share of the range\'s work (the ten biggest; the rest are counted).  Each is named by the short description it was given, or by its log\'s file name when it has none or Hide Names is on.  A session a voice call ran beside says **Voice call** under its row.')
  L.push('- **Start-up parts:** this session\'s start-up, part by part, with a tick for your usual.  Optional parts (MCP servers, CLAUDE.md, the skill list) are rose, built-in ones grey.  It is sent in full on the first turn, after each cache miss, and by each subagent.  Measured from the first reply\'s exact token count, split by each part\'s size; a log without the request record Claude Code writes shows the total only.  With Hide Names, MCP servers show as MCP 1, 2...', '')
  L.push('**Sessions:** the **Sessions** menu under Daily or Projects (Activity has both) lists the sessions behind a day or a project: start, length, model, turns and share of 7D (dollars on an API key), biggest first (the 25 biggest; **Export CSV** saves them all to `~/Documents/Mana Pool/`).  A session past the range\'s usual work per turn gets a line under it: how far past, and its main cause.  A session that ran subagents gets a line too (**21 subagents · 75% of session**): click it to list them under the session, biggest first, each with its start, length, name, model, share of the session and work over the range (the ten biggest; the rest are counted).  A subagent is named by the short description it was given, read from the file beside its log and shown in the pane only, never saved or exported; with no description, or with Hide Names on, by its log\'s file name.  A session a voice call ran beside says **Voice call** under it (see **Voice calls** below).  Pick a day and a project together to narrow it; **‹ History** goes back.  At 90D the menu lists the last 30 days, then each older month, and the list gets a **Month** menu with that month\'s days under **Day**.  A session is one transcript with its subagents (a workflow\'s agents too); one that runs past midnight counts on each day.  The export\'s last ten columns start with what each session\'s work in the range went on, in percent: subagents, writing, thinking and what its own replies were sent (start-up, conversation, tool results), which add up to 100, then the start-up\'s MCP servers, skill list and CLAUDE.md files.  The very last, `voice_call`, is 1 for a session a voice call ran beside, else 0.  The token counts are exact; the split of what was sent by its content is an estimate.  Sessions are read from the logs when asked and never kept, so a day whose logs Claude Code has deleted keeps its totals but lists none.', '')
  L.push('**Voice calls:** when a voice call runs beside a session, the Claude app logs what is said into that session\'s log.  Mana Pool keeps only that a call ran, never the words, and marks the session.  A fork\'s copy of a call doesn\'t mark the fork.  The session\'s numbers are its own work: the voice\'s spoken replies aren\'t in the logs, so Mana Pool can\'t count them, or say how long a call was.  If they use the limit, that shows as **elsewhere** only when nothing else is running on this computer; beside a working session it looks like a smaller limit.', '')
  L.push(`**Hide Names:** shows projects as Project 1, 2... (by work in the range) in the charts, the session list and its export, and subagents by their log\'s file name instead of their description, for screenshots.  The switch in the History pane, or \`/${CMD} names hide\` and \`/${CMD} names show\`.`, '')

  if (v) L.push(...dataStatus(v, now))

  const fit = v?.fit
  if (!money) L.push('## Model cost on this meter', '')
  if (money) {
    // API-key mode: plain list prices, no weights (see the API key section).
  } else if (fit) {
    const ms = fit.measured ?? {}
    L.push('How hard the 5H meter counts each model, on top of its API price, against Opus (1.00x).  **Cost = price × weight.**  Sonnet 5.6 costs half of Opus 5.6, so a Sonnet weight of 1.5x still means about 0.75x Opus.  Fable 5.2 costs 2x Opus to write and 1x to re-read.', '')
    L.push('- **Measured:** what your 5H windows show.')
    L.push('- **Used:** the weight in costs.  It starts at the sibling\'s weight (Mythos uses Fable\'s) or 1x, and moves toward Measured as windows build up.')
    L.push('- **Windows:** windows where the model did 10%+ of the work.  It needs 2, and 0.2%+ of all work, for a weight of its own.')
    L.push('- **90% range:** where the weight sits, 90% sure, over the measured period.  A weight that\'s changing can leave it.', '')
    L.push('Recent windows count more (30 days old counts half).  With Opus in under 2 windows, the yardstick is the average instead.', '')
    L.push('| Model | Measured | Windows | Used | 90% range |', '|---|---|---|---|---|')
    for (const k of MODELS) {
      const m = ms[k]
      if (k === 'opus' && fit.anchor === 'opus') {
        // the yardstick: 1.0x by definition, so no measurement and no range of its own
        L.push(`| Opus | Reference | ${fit.model_windows?.[k] ?? 0} | 1.00x | - |`)
        continue
      }
      L.push(`| ${cap(k)} | ${m ? `${m.x.toFixed(2)}x` : '-'} | ${fit.model_windows?.[k] ?? 0} | ${(fit.MM[k] ?? 1).toFixed(2)}x | ${m?.lo != null && m.hi != null ? `${m.lo.toFixed(2)}x to ${m.hi.toFixed(2)}x` : m ? '-' : 'needs 2 windows'} |`)
    }
    if (fit.per1) L.push('', `1% of 5H ≈ **${usd(fit.per1.units)}** of Opus work at API prices (${fmt(fit.per1.units)} units; 90% range ${fmt(fit.per1.lo)} to ${fmt(fit.per1.hi)}).`)
    L.push('', `${fit.windows ?? 0} windows measured.  Token types stay at list prices (see **How accurate**).  A stronger model that needs fewer turns can still be cheaper for a task; this table can't see that.`, '')
  } else {
    L.push('Appears once there are enough 5-hour windows to compare models.', '')
  }

  L.push('## How accurate', '')
  L.push('Treat every number as an estimate.  Here\'s what has been checked and what hasn\'t.', '')
  L.push('- **The meter shows whole percents only.**  Claude Code reports 12%, never 12.4%.  Mana Pool works around this by catching the moment the meter steps from 12% to 13%: the work between two steps is one point.  The meter also lags the work a little, so one step can still be off.  Many windows together even that out.')
  L.push('- **Model weights: checked.**  On the author\'s 82 five-hour windows (November 2026), Mana Pool predicted each window from the ones before it.  Plain list prices missed by about **30%**.  With weights, about **6.5%** (about 2% of that is the meter\'s rounding).')
  L.push('- **Token types: not checked.**  Re-reading cached context might count cheaper than the price list says: the third of the author\'s Opus windows with the most re-reading counted about 17% lighter than the third with the least.  But that can\'t be told apart from "Fable counts harder" yet, because their Fable work is mostly writing and their Opus work mostly re-reading.  So token types stay at list prices, and Opus 1.00x stands for your usual mix of fresh work and re-reading.  The 6.5% above is measured against the meter, so it already includes this.  Where it can show is one turn or one session: mostly re-reading a long conversation may read high, mostly fresh writing low.  The cost of switching a long session to another model can be off the same way.')
  L.push('- **Your weights will differ.**  The figures in this section come from the author\'s use; the table above shows yours, and **Data status** how well they predict your meter.  Until a model has enough data, it borrows its sibling\'s weight (Mythos uses Fable\'s), or Opus\'s.')
  L.push('- **What it can\'t measure:**')
  L.push('  - **Use elsewhere at the same time.**  Using claude.ai, the phone app or another computer while Claude Code runs on yours looks like a smaller limit, not like use elsewhere.')
  L.push('  - **Voice calls.**  That a call ran beside a session, but not its length or what it used (see **Voice calls** under **History pane**).')
  L.push('  - **A limit change as it happens.**  Mana Pool notices a new limit only after some use under it.')
  L.push('  - **Answer quality.**  It counts cost, not whether a cheaper model would have done the job as well.', '')
  L.push('**Measured:** token counts, calls, turns, subagents, context size, cache timing, auto-compacts, and the whole-number percents.', '')
  L.push('**Estimated** (shown with `~`): the decimals, pace and runway, every % of a turn or a switch, and the new-session price (it assumes the hand-off note\'s size).', '')
  L.push('**Prices:** each call at its exact model version.  Mythos 5, 5.1 and 5.2 at the price of Fable of the same version; Mythos Preview has no listed price and is left out.  A model not in the price table is left out of every figure and listed under **Data status**.  Cache writes by lifetime (the 1-hour kind at 2x input, the 5-minute kind at 1.25x).  Fast mode at 2x (forecasts on a model in fast mode are priced fast too; other models at standard speed).  Haiku 5.5 prompts over 100k at its higher tier.', '')

  if (!money) {
    L.push('## Limit audit', '')
    L.push(`Anthropic doesn't say how much work a 5-hour or weekly window holds.  So Mana Pool keeps a **ledger**: one row per finished window, the newest 3,000 (over a year of heavy use).  If the limit shrinks, **Per 1%** drops.  \`/${CMD} export\` saves it as a CSV (\`~/Documents/Mana Pool/manapool-ledger.csv\`).`, '')
    L.push('- **Work units:** tokens priced at API list prices for the exact model version, so different token types add up fairly.  1 unit = one Sonnet 5.5 input token ($2 per million).  Raw token counts mislead: a cache-read token costs 1/50 to 1/200 of an output token.  The ledger always uses plain list prices, so its rows stay comparable when the weights change.')
    L.push('- **Meter:** the last reading seen in that window.  If no session was open near its end, the real final figure may be a little higher.')
    L.push('- **Elsewhere:** limit used outside Claude Code on your computer: claude.ai, the phone app, cloud sessions or another computer.  Mana Pool spots it when the meter moves while your computer was quiet.  How it decides is under **Details**.', '')
    if (ledger.length === 0) {
      L.push('_No finished window recorded yet._', '')
    } else {
      L.push('| Window | Started | Models | Meter | Work units | Per 1% | Raw tokens | Elsewhere |', '|---|---|---|---|---|---|---|---|')
      for (const r of [...ledger].sort((a, b) => b.start - a.start).slice(0, 40)) {
        L.push(`| ${r.kind === 'five_hour' ? '5H' : '7D'} | ${day(r.start * 1000)} | ${r.models.join(' + ') || '-'} | ${r.pct}% | ${fmt(r.units)} | ${herePer1(r) ? fmt(herePer1(r)) : '-'} | ${fmt(r.tokens.reduce((a, b) => a + b, 0))} | ${r.outside ? `${r.outside}%?` : 'none'} |`)
      }
      L.push('')
    }
  }

  L.push('## How the costs are worked out', '')
  L.push('1. Every model call in your session logs is priced in work units, at the current weights.')
  L.push('2. **Rate:** this window\'s 5H percent over its work units.  Until this window reaches 8%, the last window\'s rate is used.')
  L.push('3. **A turn** runs from one message of yours to the next: every call in between, subagents included.  **Re-reading** is the old conversation sent again on each call: cheap while cached, full price after the cache expires.')
  L.push(`4. **New session** = the same turn without the re-reading, plus reading a hand-off note of about ${grp(v?.handoff?.extra ?? 15000)} tokens per call (the note and a few re-read files).  An assumption; real hand-offs vary.`)
  L.push(`5. **Pays back in N turns** = the one-time cost of a hand-off (about ${grp(v?.handoff?.noteOut ?? 3000)} tokens to write the note, plus caching the new session's start) over the saving per turn (the middle of your last 3 turns).`)
  L.push('6. **Other models:** *switch now* = caching the whole conversation on that model once, then your recent turns re-priced on it.  *Hand off* = writing the note on this model and caching the new session\'s start on that one, then your recent turns as a new session would run them, re-priced.  Cheaper = the lower total over the next 5 turns.', '')

  L.push('## Commands', '')
  L.push(`- \`/${CMD}\`: opens this manual and prints a short summary (runway and pills first, for a phone).`)
  L.push(`- \`/${CMD} history\`: opens the History pane (also ⊞).`)
  L.push(`- \`/${CMD} names hide\` or \`/${CMD} names show\`: Hide Names in History (also its switch).`)
  L.push(`- \`/${CMD} export\`: saves the ledger as a CSV.`)
  L.push(`- \`/${CMD} share\`: saves \`~/Documents/Mana Pool/manapool-share.json\` (tokens per model and meter points per 5-hour window, by week; no times of day, projects, paths or conversation text).  Nothing is sent.  Post it yourself with the repo's Share usage data form, to help tune weights for everyone.  Anything posted there is public.`)
  L.push(`- \`/${CMD} resets\`: lists the limit resets you typed in.  \`add full 2026-12-10 5:00pm 2\` adds two Full resets; \`used full\` counts one down by hand; \`remove 1\` deletes a line.`)
  L.push(`- \`/${CMD} credits\`: the same for credits.  \`add 500 weekly 2027-01-08 Claude Duet\`; \`remove 1\`.`)
  L.push(`- \`/${CMD} test-notify\`: sends a test notification.`)
  L.push(`- While a word after \`/${CMD}\` is typed, the rows under the prompt box list the words that fit and what each does (dates and times show their format).  Terminal only for now; the desktop app shows the dim hint instead.`)
  L.push(`- \`/${CMD} close\`: closes this manual and History.`)
  L.push(`- \`/${CMD} mini\` or \`/${CMD} full\`: sets the band's size (also ∨ and ∧, or ▾ and ▴ in a terminal).`)
  L.push(`- \`/${CMD} theme\`: lists the nine colours; \`/${CMD} theme ruby\` picks one (also the Theme menu in the History pane).`, '')
  L.push(`**With Runenir:** **Sync** keeps Mana Pool and the Runenir theme on one colour (on by default; the switch beside the Theme menu, or \`/${CMD} theme sync off\`).  A pick in the Theme menu runs \`/runenir\` for you, and \`/runenir ruby\` turns Mana Pool Ruby too.  After \`/runenir off\`, Mana Pool goes back to Onyx and keeps its own colour until Runenir is back on.`, '')

  L.push('## Where things live', '')
  L.push('- **Reads:** Claude Code\'s session logs, `~/.claude/projects/**/*.jsonl` (subagents included).  Keeps token counts, times, model names and file paths, never conversation text.  Of a voice call it keeps only that one ran.  A subagent list also reads each subagent\'s short description from the file beside its log (`agent-<id>.meta.json`), for the pane only: it is never saved, exported or logged.  Nothing is sent anywhere.')
  L.push('- **Saves**, in `~/.claude/plugins/data/manapool/` (under `CLAUDE_CONFIG_DIR` when set):', '')
  L.push('| File | Holds | Kept |', '|---|---|---|')
  L.push('| `samples.jsonl` | 5H and 7D meter readings, shared by all sessions | 120 days |')
  L.push('| `scan-cache.json` | How far each log has been read, so a refresh reads only new lines.  Lists each log\'s full path and the folder each session ran in. | While the log exists |')
  L.push('| `ticks.json` | Each meter step\'s percent and work per model, for the weights | 180 days |')
  L.push('| `history.json` | One row per day: work per model, hour, project and elsewhere | 400 days |')
  L.push('| `claims.json` | Which alerts were sent (runs out, expiry reminders, a used reset), so only one session sends each | Latest only |')
  L.push('| `backfill.lock`, `backfill.json` | Only while the one-time history read is unfinished | Until it finishes |', '')
  L.push('- **Mana Pool\'s own store** (in Claude Code): the ledger, the last numbers (for an instant start), the limit resets and credits you typed in, and each session\'s turns and alert state (removed after a week unused).')
  L.push(`- **Refreshes:** about 1.5 seconds after each turn; after a meter step or a context change (at most once every 20 seconds); and every 2 minutes otherwise.  Only once the band or a pane has been shown, or after \`/${CMD}\`, so \`claude -p\` runs read nothing.  The cache clock redraws every 30 seconds.`, '')

  // Everything a curious reader might check, kept out of the way of the
  // entries above.  Moved here, not cut, in the plain-English rewrite.
  L.push('## Details', '')
  L.push('For anyone checking the math.', '')
  L.push('**Pace.**  5H pace is measured over the last hour of meter steps.  7D pace is measured from the meter\'s value 24 hours ago, over the full 24 hours, so a busy morning after time away isn\'t taken as a day\'s pace.  There\'s no 7D pace in a week\'s first 3 hours.  When the bar is short of room, the pace goes first, then the reset time shortens.', '')
  L.push('**Status symbols** carry their level as a shape too (✓ ⓘ ▲ ✕), so the state reads without colour.', '')
  L.push('**Next turn and Other models** re-price your recent turns on another model assuming it would use the same tokens.  Fable tends to think more, and Haiku to write less.', '')
  L.push('**Limit check.**  "Usual" is halfway between the 25th and 75th percentile of finished 5-hour windows that reached 20% (with under 4 such windows, halfway between the lowest and highest).  Work per 1% counts only the work on your computer over the points it moved, so a window used partly elsewhere doesn\'t also read as a smaller limit.', '')
  L.push('**Elsewhere.**', '')
  L.push('- A meter step counts as elsewhere when there was almost no work on your computer behind it (under a quarter of a usual point).')
  L.push('- The meter lags the work and shows whole percents, so the work of the 15 quiet minutes before a step counts toward it, plus under a point of rounding carried from earlier.')
  L.push('- A window starts at 0%, so use before the first reading here counts too (a cloud session while no session was open).')
  L.push('- A whole 5-hour window used elsewhere that resets before any session here reads the meter shows only on 7D: a 7D jump of 2+ points with almost no work here, less what 5H steps already counted.  On 7D, where every quiet night steps 1 point, it takes 2.')
  L.push('- A call still running at a reading counts toward it: a reply is logged when it finishes, but the meter counts it while it runs.')
  L.push('- Each elsewhere point is weighed at the window\'s work per 1%; a window with under 3 points of work here borrows the usual figure.')
  L.push('- Elsewhere steps are left out of the model weights.  Remote Control sessions run on your computer, so they count as work here.', '')
  L.push('**Re-reading in a turn** is the context at the turn\'s start minus the context the session started from, read on each main call.  The turn strip counts it more exactly than the History pane\'s Re-reading chart, which counts all cache reads.', '')
  L.push('**History** uses plain list prices without weights, so past days don\'t shift when the weights update.  It converts work to % of 7D with the current week\'s work per 1% (plain work units until there\'s a 7D reading).  Elsewhere shows on the day of the reading that revealed it (the tooltip says "since" when it started earlier).', '')
  L.push('**Late weeks** in 7D pace: a past week whose first reading came late (Claude Code wasn\'t open) still counts as measured.  The days before that reading are filled in, shaped like your history\'s work and scaled to meet the reading, or as a straight line when the history shows no work there (use elsewhere).  The total is real; only how it spread over those days is a guess.', '')
  L.push('**Estimated weeks** in 7D pace fill in until 4 weeks are measured, newest first, and only enough to make 4.  Each one adds up the History pane\'s work per hour from the week\'s start, over the work 1% of 7D holds.  That figure is measured on the same history: the median of finished weeks that reached 10%, else this week once it reaches 10% (whole percents below that are too coarse).  Old work is shown at today\'s limit and weights, so an estimate shifts when the weights update.  Before the first meter reading nothing records use elsewhere, so days without readings are scaled up by its share on the days with readings.  If the reset time moved, older weeks follow the old reset time; the stretch between the two is left out.  On the day the clocks go back, work in the repeated hour is placed at the right one of its two passes.  Left out: weeks the history doesn\'t fully cover, and weeks under 5% or over 110%.  On the author\'s 4 measured weeks (December 2026), estimates ended within 4 points when scaled from other finished weeks, and within 17 points (5 typically) when scaled from a week at 10%.', '')
  L.push('**5H pace** rises are coloured at the weights in use, and the band below each flat stretch is split by each model\'s share of the rise before it, so a model that helped but never led still shows.  The legend lists every model that did work here this window with its share.', '')
  L.push('**5H windows.**  7D shows each window\'s readings as steps (one point per 5 minutes); 30D and 90D show each day\'s highest climb, stacked by its window\'s share of work per model.  A climb gets stronger from 50% and is solid at 100%.  Below, work per 1% is weighed at the measured model weights, so a window run on a pricier model such as Fable doesn\'t look like a smaller limit.  Usual is the median of every solid window; the shaded band is ±10% around it (windows normally scatter 5 to 7%).  Hollow dots used under 15% and are rough.  A window with under 8 points of work here has no figure (smaller windows read 15 to 40% low).  Green and red reach full colour at 10% off usual.  The scale runs from the lowest to the highest window on show, never narrower than usual ±15%.  30D and 90D show the middle of each day\'s windows, with a line for their range.  The header calls a trend only from 8 solid windows, and only at 15% or more: a run of Fable-heavy windows can sit about 9% low.', '')
  L.push('**Big charts.**  A chart too large for the app to draw (about 255k characters in all, 131k in one chart) is left out with a note, so the rest still shows.', '')
  L.push('**Limit by time** is built from single meter steps, not windows, since a window can span a morning and an afternoon.  Left out: steps over 90 minutes or crossing a block, and elsewhere steps.  Usual is all steps pooled.  A cell is an outline when it pools under 3 days or its 90% range is wider than 15%.  The range is measured between days, not steps: a single busy morning is one sample however many steps it has.  A row pools every matching weekday, so the right edge says how many days went in, not a date.  Kept 180 days, so the range buttons don\'t change it.  Cells are faint at usual and full colour at 10% off; the header names a slot only at 15% or more.', '')
  L.push('**Older history** comes from a one-time read of every session log the first time the pane has data.  Claude Code deletes old logs, so `history.json` keeps them: a day whose logs are deleted, moved or unreadable keeps the numbers it had.', '')
  return L.join('\n')
}
