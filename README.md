# Mana Pool

**See where your Claude limit goes, and whether it will last.**

A free Claude Code plugin, built for Claude subscriptions.  On an API key it shows costs in dollars instead.

Claude's usage page shows a percent and a reset time.  It doesn't say what used it up, whether you'll make it to the reset, or whether your limit is as big today as it was last week.  Mana Pool answers all three, live, right above the prompt box.

![Mana Pool in Mini size under a chat, with the History pane open beside it](docs/screenshots/mini-band.png)

## Why install it

- **Know before you run out.**  It tracks your pace on the 5-hour and weekly limits and warns when one won't last until it resets, with a notification about 30 minutes before you hit the wall.
- **See what each message costs.**  Every turn shows as a share of your 5-hour limit, so a session that has grown expensive stands out.
- **Pick the cheaper next step.**  It compares carrying on, starting a new session, and switching to another model, in % of your limit.
- **Spot a smaller limit.**  It measures how much work your limit holds in every 5-hour window, so if the limit shrinks, the chart shows when.
- **Look back.**  A History pane breaks past use down by day, model, project and hour.

**Free to run.**  It never calls a model, so it uses none of your limit.

**Private.**  It reads the session logs Claude Code already keeps on your computer and keeps only token counts, never what you or Claude wrote.  A subagent's short description is shown in the History pane's subagent lists and never saved.  Nothing is sent anywhere.

Charts draw in the Claude desktop app and VS Code; the terminal shows the key numbers as text.

## Words used here

| Word | Meaning |
|---|---|
| **5H / 7D** | The 5-hour and weekly (7-day) usage limits.  Claude shows both as a percent in **Settings → Usage**. |
| **Band** | The strip Mana Pool draws above the prompt box. |
| **Turn** | One message from you, plus everything Claude did to answer it. |
| **Re-reading** | On every turn, Claude re-reads the whole conversation so far.  While it's cached that's cheap; after the cache expires it costs full price again.  Long sessions spend most of their limit here. |
| **Hand-off** | Ending a long session and starting a fresh one with a short note, so Claude stops re-reading old history. |
| **Work** | Tokens priced at API rates and adjusted by model, so different models can be added up.  See [How the estimates work](#how-the-estimates-work). |
| **Elsewhere** | Limit used outside Claude Code on your computer: claude.ai, the phone app, cloud sessions or another computer. |

## What it shows

A band above the prompt, in two sizes (Full and Mini):

![The band in Full size, with every row showing](docs/screenshots/full-band.png)

In the desktop app, Full looks best with **Settings → Appearance → Transcript width** set to **Wide**.

| Row | Shows |
|-----|-------|
| 7D / 5H | How much of each limit is used, your pace, and when it resets.  Says **runs out in** when it would hit 100% first.  In Mini, a limit that would run out turns into a ring with its percent and **out in** beside it. |
| Last turn | What your last message and its full reply cost (subagents included) in % of 5H, what the next turn should cost, what it would cost in a new session, and after how many turns a hand-off pays for itself. |
| Turns | One bar per turn: grey for re-reading, white for new work (black in Light mode). |
| Context | How big the conversation is, how fast it grows per turn, and turns left until Claude Code summarizes it automatically (auto-compact).  A short bar at the start of the row splits the context into **start-up** (what a session sends before any work: tools, system prompt, MCP servers, skills, CLAUDE.md), **conversation** and **tool results**. |
| Per turn | This session's work per turn against your usual (the middle of your newest 30 sessions from the last 30 days), and what makes the difference: a bigger start-up and the MCP server behind it, a long context, tool results, cache misses, subagents or thinking.  With no cause to name, how this session compares with usual.  No symbol within your usual range, ▲ amber past it, ✕ red past 9 in 10 sessions. |
| Advisor | Only when the session used the advisor: its calls and tokens, kept out of the work count (in one account's logs it did not move the 5H meter; see the manual).  In API-key mode, its share of the session's cost. |
| Cache | Whether the conversation is still cached and when that expires, or what re-caching would cost. |
| Limit check | Whether your 5-hour limit is its usual size right now, and how much of it was used **elsewhere**. |
| Resets | The free limit resets you typed in with `/manapool resets`: how many, how much of 7D one would give back, and when the first expires.  Shows only when one expires within 7 days, or when a limit would run out while one is available. |
| Other models | What switching to each model would cost: once, and per turn after that.  Also what a hand-off to that model would cost. |

A **History** pane (the ⊞ button on the band, ▤ in a terminal, or `/manapool history`), over 7, 30 or 90 days, in three views: **Limits**, **Activity** and **Cost**.

**Limits**

| Chart | Shows |
|-------|-------|
| Tiles | 7D used, how much of 7D is left per day until it resets, and the share of the last 7 days spent re-reading. |
| Daily | Work per day, stacked by model, in % of 7D.  Hatched on top: elsewhere. |
| 5H pace | This window against your usual windows, coloured by model, with a projection to 100%. |
| 7D pace | This week against an even pace to 100% at reset and against last week (your usual weeks, once there are 3), with a projection.  Until 4 weeks are measured, past weeks are estimated from your history, marked `~`. |
| 5H windows | Every 5-hour window on a timeline: how far it climbed, and below it how big the limit was.  Green above usual, red below.  A run of red means less work on this computer bought each 1% (a smaller limit, or use elsewhere this computer can't see).  Size is measured as work per 1%, so windows that never reached 100% still count.  The right scale shows it as dollars at Opus API prices. |
| Limit by time | How big the limit is by weekday and 4-hour block.  Shows whether it's bigger at night or on weekends.  A slot needs 3+ days of data before it's coloured in. |

**Activity**

| Chart | Shows |
|-------|-------|
| Projects | Work by the folder each session ran in, its subagents included. |
| Hours | Work by weekday and hour of day. |

**Cost**

| Chart | Shows |
|-------|-------|
| Re-reading | Re-reading against new work, per day. |
| Start-up load | Each day's median start-up: built in at the bottom, then each optional part (MCP servers, CLAUDE.md, the skill list) in its own colour.  The six biggest parts get a colour; the rest share grey **Other**.  A table under it lists every part with its latest size, biggest size, first day seen and days present.  Click a part's name to see it alone, on its own scale. |
| Per turn | Each day's median session against your usual for the range, with your usual range shaded.  Amber past it. |
| Main causes | Sessions past your usual range by week (by day at 7D) and what made them costly, with a suggestion for the most common cause. |
| Context and cost | Every session as a dot: its largest context against its work per turn.  On top: how many sessions passed twice your usual context, their share of the work, and how often they ran past your usual per turn against shorter sessions. |
| Costliest sessions | The eight sessions with the most work in the range.  A bar each, as long as its share of the work and cut into start-up, conversation, tool results, writing, thinking and subagents (faded: re-read from the cache; solid: sent new).  Under the bars: day, turns, largest context, per turn against usual, share and main cause.  A session that ran subagents has a line under its row: click it to list them, each named by its description, with its share of the session and of the range's work.  A session a voice call ran beside says **Voice call** under its row. |
| Start-up parts | This session's start-up, part by part, with a tick for your usual.  Optional parts (MCP servers, CLAUDE.md, the skill list) in rose: the ones you can trim. |

Each view is drawn on its own: the app draws only so much chart in one pane, and all of them together passed it on a busy account.

Pick a day, a month (at 90D) or a project from the **Sessions** menu under Daily or Projects (Activity has both) to list the sessions behind it: start, length, model, turns and share of 7D (dollars on an API key).  A session past your usual range of work per turn says how far past, and its main cause.  A session that ran subagents has a line under it (**21 subagents · 75% of session**): click it to list them, biggest first, each named by the short description it was given (its log's file name when it has none).  A session a voice call ran beside says **Voice call** under it.  Its numbers are the session's own work: the voice's spoken replies aren't in the logs, so they aren't counted (see [What it can't measure](#how-accurate)).  **Export CSV** saves the list to `~/Documents/Mana Pool/`, with what each session's work went on in its last columns: subagents, writing, thinking, start-up, conversation and tool results, in percent, then `voice_call` (1 for a session a voice call ran beside).  **Hide Names** shows projects as Project 1, 2... in the charts, the list and the export, for screenshots, and shows subagents by their log's file name instead of their description.

Hover any chart for exact numbers.  Each model keeps one colour everywhere (Opus, Sonnet, Fable, Mythos, Haiku, grey for any other), picked to stay distinct for colour-blind readers.  In the desktop app, the band and charts follow its Light and Dark setting.

Plus:

- A manual in a side pane (the ⓘ button) with every formula, every assumption and your live numbers.
- `/manapool` opens the manual and prints the key numbers as text, for places that can't draw the band (a phone, for example).
- `/manapool export` saves the window log to `~/Documents/Mana Pool/manapool-ledger.csv`.
- `/manapool share` saves a file you can choose to post, to help tune model weights for everyone.  See [Privacy](#privacy).
- Both files are saved on the computer the session runs on, also when the command is sent from the phone app.
- `/manapool resets` and `/manapool credits` keep the free limit resets and credits claude.ai lists under Settings → Usage, typed in by hand (Claude Code doesn't pass them to mods).  A notification 3 days and 1 day before each expires, and a used reset is counted down when the meter drops.
- `/manapool test-notify` sends a test notification.
- `/manapool names hide` or `/manapool names show` sets Hide Names in the History pane.
- While you type a word after `/manapool`, the rows under the prompt box list the words that fit there and what each does.  Terminal only for now: the desktop app doesn't ask mods for these rows yet, so there the dim hint after `/manapool` shows the options.
- `/manapool close` closes the manual and History panes.  `/manapool mini` or `/manapool full` sets the band's size.
- `/manapool theme` lists the nine colours; `/manapool theme ruby` picks one, as does the Theme menu in the History pane.
- A pop-up when a warning gets worse, and a system notification when the 5-hour limit will run out within about 30 minutes (once per window).

**Pairs with Runenir.**  Mana Pool comes in the same nine gemstone colours as [Runenir](https://github.com/aegisnir/runenir-claude-theme), my theme for the Claude desktop and mobile apps: softly tinted surfaces and one accent colour, in Light and Dark.  Use them together and **Sync** keeps both on one colour: pick Ruby in either one and the other follows.  Sync is on by default; turn it off with the switch beside the Theme menu or `/manapool theme sync off`.  After `/runenir off`, Mana Pool goes back to Onyx (plain grey) and keeps its own colour.

## Requirements

- **A Claude subscription or an API key.**  On a subscription, Mana Pool reads the usage meter.  An API key has no meter, so after the first reply the band shows dollars instead: the session (the same as `/cost`), today across all sessions, each turn and the cost of switching models.  History shows dollars per day.  The bars, runway, the limit check and the meter charts need a meter and are left out.
- Claude Code 2.1.317 or newer.
- Python 3 (found as `python3`, `py -3` or `python`).
- Tested on macOS.  The scanner's tests also pass on Linux and Windows; the band there is untested.

## Install

Mana Pool comes from **aegisnir-plugins**, a marketplace with all my Claude Code plugins, including the [Runenir](https://github.com/aegisnir/runenir-claude-theme) theme.  Adding it once lets you find the rest in `/plugin` later, and one auto-update switch covers them all.

### Let Claude do it

Paste this into Claude Code (terminal, desktop app or VS Code):

```
Install the Mana Pool plugin (github.com/aegisnir/manapool) with auto-update on:
1. Run: claude plugin marketplace add aegisnir/claude-plugins
2. Run: claude plugin install manapool@aegisnir-plugins
3. In my user settings.json, add "autoUpdate": true to the aegisnir-plugins entry under extraKnownMarketplaces.
Then tell me to run /reload-plugins.  If this is the Claude desktop app, also tell me to set Settings → Appearance → Transcript width to Wide.
```

### Install it yourself

From a shell:

```
claude plugin marketplace add aegisnir/claude-plugins
```

```
claude plugin install manapool@aegisnir-plugins
```

Inside a Claude Code session: `/plugin marketplace add aegisnir/claude-plugins`, then `/plugin install manapool@aegisnir-plugins`.

In the desktop app, where `/plugin` doesn't run: click **+** next to the prompt box, then **Add plugins**, add the marketplace `aegisnir/claude-plugins`, and install Mana Pool from it.

### Turn on auto-update (recommended)

Claude Code only auto-updates plugins from Anthropic's own marketplaces, so Mana Pool stays on the version you installed until you turn this on.  New versions bring fixes and prices for new models; without them, a new model shows as unpriced.

1. **Open** a terminal and start Claude Code with `claude`.  (In the desktop app, use its built-in terminal.)
2. **Run** `/plugin`.
3. **Go to** the **Marketplaces** tab and select **aegisnir-plugins**.
4. **Select** **Enable auto-update**.

Once per computer is enough: the terminal, the desktop app and VS Code share the setting, and it covers every plugin from aegisnir-plugins.  New versions download when a session starts.  They load in your next session, or right away after `/reload-plugins`.

**Update by hand:** from a shell, `claude plugin update manapool@aegisnir-plugins`; in a session, `/plugin`, then **Installed**, Mana Pool, **Update now**.  (Installed from the older `aegisnir/manapool` listing?  Use `manapool@manapool`; it keeps working.)

**Remove:** `/plugin uninstall manapool`, then delete `~/.claude/plugins/data/manapool/` to remove its saved readings and history too.

## How the estimates work

Anthropic says some models use more of your limit than others, but not how much more.  So Mana Pool measures it from your own meter, in two steps.

1. **Price.**  Every token starts at its API list price.  Sonnet 5.6 costs half of Opus 5.6.  Fable 5.2 costs 2x Opus to write and the same as Opus to re-read.
2. **Weight.**  Every 5-hour window, Mana Pool compares how far the meter moved with what you ran on each model.  A model the meter counts harder than its price says gets a weight above 1x.  Opus is the yardstick: 1.0x.

**Cost = price × weight.**  On my data (December 2026):

| Model | Price vs Opus | Weight | Cost vs Opus |
|---|---|---|---|
| Sonnet 5.5 | 0.5x | 1.47x | **~0.74x** |
| Opus 5.5 | 1x | 1.00x | **1x** |
| Fable 5.2 | 2x new, 1x re-read | 2.51x | **~5x new, ~2.5x re-read** |
| Mythos 5.2 | same as Fable | 2.74x | **~5.5x new, ~2.7x re-read** |

So a weight above 1x doesn't mean "costs more than Opus."  Sonnet's 1.47x still leaves it about a quarter cheaper.

A new install starts every weight at 1x (plain list prices) and moves it toward what your meter shows as windows build up.  Recent windows count more, so it keeps up when Anthropic changes the plan.  The manual shows your own weights.  Every number is an estimate, not a bill.

### How weights are measured

Think of each 5-hour window as a receipt that only shows the total.

- **The total** is how many points your 5-hour usage meter went up.  Claude Code reports that meter as you work.
- **The items** are how much work each model did, priced at API rates.  Claude Code keeps a log of every session on your computer, including how many tokens each reply used.  Mana Pool keeps only those counts, never what you or Claude wrote.

One receipt can't say what each item cost.  Many receipts can.  A simple example:

- Window A: $10 of Opus work, and the meter went up 5 points.  Opus moves it **0.5 points per dollar**.
- Window B: $4 of Sonnet work, and the meter went up 3 points.  Sonnet moves it **0.75 points per dollar**.
- Sonnet's weight is 0.75 ÷ 0.5 = **1.5x**.

Real windows mix models, so Mana Pool solves for every model at once with *least squares*: a standard best fit that picks the per-model rates making all the receipts add up with the least total error.  The code is `window_weights` in `hooks/scan.py`.

Safety rails:

- **Recent windows count more.**  A window 30 days old counts half.
- **New models start cautious.**  A model starts at its same-price sibling's weight (Mythos starts at Fable's), or at 1x, and moves toward its own measurement as evidence builds.  It needs 2 windows where it did 10%+ of the work, and 0.2%+ of all work, for a weight of its own.
- **Limits.**  A weight stays between 0.25x and 4x.
- **Error bars.**  Each weight has a 90% range, shown in the manual.

### What's measured and what's estimated

- **Measured:** token counts, replies, cache timing, conversation size, and the whole-number percents Claude Code reports.
- **Estimated** (shown with `~`): the decimals, every per-turn and per-model cost, and how long the limit will last.
- **Cache:** assumed to last 60 minutes on a subscription.  On an API key, Mana Pool uses the length Claude Code reports (usually 5 minutes).  Each model has its own cache, so switching models starts from scratch.
- **Prices:** each call at its exact model version.  Cache writes by lifetime (the 1-hour kind at 2x input, the 5-minute kind at 1.25x), fast mode at 2x, and Haiku 5.5 prompts over 100k at its higher tier.  Mythos is priced like Fable of the same version, as on Anthropic's pricing page.  A model with no listed price (Mythos Preview, for one) is left out and named in the manual, never guessed.
- **History** uses plain list prices without weights, so past days don't shift when the weights update.  Days and hours are local time.  Over 30 or 90 days a project can pass 100%: that's more than one week's limit.
- **Elsewhere:** Mana Pool only sees Claude Code on your computer, but claude.ai, the phone app, cloud sessions and other computers share the same limit.  When the meter moves with almost no work on your computer behind it, that shows as **elsewhere**.  A day with no readings shows as not measured, not zero.  Use elsewhere at the same time as work on your computer can't be told apart from a smaller limit, so it isn't counted (the Limit check shows it as a smaller limit).

List prices live in the `PRICES` table near the top of `hooks/scan.py`, one row per model version (Haiku 5.5's long-prompt price is in `LONG`).  Update them when prices change.  Every Monday a GitHub Action in this repo compares the table with Anthropic's pricing page and opens an issue if they differ.  It runs on GitHub only; the plugin itself still has no network code.

### How accurate

Treat every number as an estimate.  Here's what has been checked and what hasn't.

- **The meter shows whole percents only.**  Claude Code reports 12%, never 12.4%.  Mana Pool works around this by catching the moment the meter steps from 12% to 13%: the work between two steps is one point.  The meter also lags the work a little, so one step can still be off.  Many windows together even that out.
- **Model weights: checked.**  On my 82 five-hour windows (November 2026), Mana Pool predicted each window from the ones before it.  Plain list prices missed by about **30%**.  With weights, about **6.5%** (about 2% of that is the meter's rounding).
- **Your own check.**  The manual's **Data status** runs the same test on your last 30 five-hour windows: how far off the weights are (**Average miss**), how far off plain list prices would be (**Without weights**), and an Accuracy of High, Medium or Low.  It also shows when the meter was last read, the dates the weights and history cover, any model left out because it has no listed price, and any reply left out because its log line is damaged.
- **Token types: not checked.**  Re-reading cached context might count cheaper than the price list says: the third of my Opus windows with the most re-reading counted about 17% lighter than the third with the least.  But in my data that can't be told apart from "Fable counts harder" yet, because my Fable work is mostly writing and my Opus work mostly re-reading.  So token types stay at list prices, and Opus 1.0x stands for your usual mix of fresh work and re-reading.  The 6.5% above already has this in it, since it's measured against the meter.  Where it can show is one turn or one session: if most of it is re-reading a long conversation the cost may read high, and if most of it is fresh writing, low.  The cost of switching a long session to another model can be off the same way.
- **Your weights will differ.**  The figures here come from my use.  Mana Pool measures yours from your own meter, and the manual shows them.  Until a model has enough data, it borrows its sibling's weight (Mythos uses Fable's), or Opus's.
- **What it can't measure:**
  - **Use elsewhere at the same time.**  Using claude.ai, the phone app or another computer while Claude Code runs on yours looks like a smaller limit, not like use elsewhere.
  - **Voice calls.**  Mana Pool can tell that a voice call ran beside a session, not how long it was or what it used: the voice's spoken replies aren't in the logs.  If they use the limit, that shows as **elsewhere** only when nothing else is running on this computer; beside a working session it looks like a smaller limit.
  - **A limit change as it happens.**  Mana Pool notices a new limit only after some use under it.
  - **Answer quality.**  It counts cost, not whether a cheaper model would have done the job as well.

<details><summary>The numbers behind this</summary>

- Measuring on whole windows (0.8.0) beat the earlier rule (single meter readings done mostly on one model): 7.3% to 6.5% error overall, 10.0% to 8.8% on the newest third, where Fable's weight was rising.  An independent review checked the earlier rule on the first two weeks; the 0.8.0 figures come from a replay on the same data.
- On 47 Opus-only windows, cache reads look like about 0.45x list (90% range 0.33x to 0.63x), but the earlier half alone reaches 1.07x.  A fitted read factor predicts about half a point better.  Not steady enough to use.  If reads really are cheaper, a re-reading-heavy model's weight absorbs it, and a long session switched to another model is off by about that much.

</details>

## Privacy

Mana Pool reads Claude Code's session logs on your computer (`~/.claude/projects/**/*.jsonl`).  From them it keeps token counts, times, model names, message ids and file paths.  It never keeps conversation text.  A voice call's words are in those logs too; Mana Pool keeps only that a call ran.

- **Nothing leaves your computer.**  The scanner uses only Python's standard library and has no network code.  The only programs it runs are Python 3 and, on macOS, `osascript` (for a notification when Claude Code's own can't show).
- **What it saves,** in the mod's own store and in `~/.claude/plugins/data/manapool/` (under `CLAUDE_CONFIG_DIR` when set):

| File | Holds | Kept |
|---|---|---|
| `samples.jsonl` | 5H and 7D meter readings | 120 days |
| `scan-cache.json` | How far each log has been read, so a refresh reads only new lines.  Lists each log's full path and the folder each session ran in. | While the log exists |
| `ticks.json` | Each meter reading's percent and work per model, so the weights outlive Claude Code deleting old logs | 180 days |
| `history.json` | One row per day: work per model, hour, project (the folder a session ran in) and elsewhere | 400 days |

- **The mod's own store** holds the last numbers, the window ledger, per-session alert state, and the limit resets and credits you typed in.  `claims.json` (in the data folder above) records which alerts and reminders were sent, so only one session sends each.
- **Subagent lists** read each subagent's short description from the file beside its log (`agent-<id>.meta.json`) when you open one.  It is shown in the pane only: never saved, exported, shared or logged.  **Hide Names** shows the log's file name instead.
- **Session lists** in the History pane are read from the logs when you open one and never saved.  **Export CSV** writes the list you see (session ids, projects, times, turns, work, what each session's work went on, and whether a voice call ran beside it) to `~/Documents/Mana Pool/`.
- **Sharing is up to you.**  `/manapool share` writes `~/Documents/Mana Pool/manapool-share.json`: tokens per model and meter points for each 5-hour window, by week.  No times of day, project names, file paths, ids or conversation text.  Nothing is sent: read the file, then attach it yourself to the [Share usage data](https://github.com/aegisnir/manapool/issues/new?template=share.yml) form.  Read the file first: GitHub uploads it as soon as you drop it into the form, not when you press Create.  Attachments work like that on every GitHub issue and I can't turn it off.  Anything posted there is public, so treat it as permanent.
- **Themes:** it notices when a theme mod sets a colour and keeps only Runenir's colour name.  With Sync on, it runs `/runenir <colour>` when you pick a colour in its Theme menu.

## Files

- `hooks/register.tsx`: the mod's entry point: saved values, refresh logic, events, commands, and the band and pane drawing
- `hooks/numbers.ts`: constants, formatting, and the figures behind every row (`derive`)
- `hooks/look.ts`: colours and the nine looks
- `hooks/history.ts`: the History pane's charts
- `hooks/drill.ts`: the History pane's session list (drill-down) and its CSV
- `hooks/manual.ts`: the manual pane's text
- `hooks/extras.ts`: the limit resets and credits you type in: the commands, the band's Resets row and the reminders
- `hooks/typeahead.ts`: the rows that list `/manapool`'s words as you type
- `hooks/switch.tsx`: the click area over the History pane's switches (Sync, Hide Names)
- `hooks/spinner.tsx`: the refresh spinner in a terminal
- `hooks/scan.py`: reads the logs, adds up tokens, fits weights, keeps the daily history, writes the CSV export and the share file
- `types/index.d.ts`: the mod's saved-state contract
- `tests/band.test.tsx`: tests of the band, the panes and the commands.  Run `claude plugin test .`.
- `tests/test_scan.py`: tests of the scanner on made-up logs.  Run `python3 tests/test_scan.py`.  GitHub Actions runs them on macOS, Linux and Windows on every pull request and every push to `main`.
- `tools/prices/check.py`: compares the price table with Anthropic's pricing page.  The weekly **Price check** workflow (`.github/workflows/price-check.yml`) runs it on GitHub and opens an issue when they differ; `tests/test_prices.py` tests it on a saved page.  The steps: `tools/prices/README.md`.
- `tools/shares/check.py`: checks files posted with the Share usage data form before they're used.  Run `python3 tools/shares/check.py <files>`.
- `tools/shares/fold.py`: combines checked share files into suggested starting weights.  Prints a report, writes nothing.  The steps around both tools: `tools/shares/README.md`.
- `.github/ISSUE_TEMPLATE/share.yml`: the Share usage data form.
- `CHANGELOG.md`: what changed in each version.

## Thanks

Incremental scanning, cache-lifetime pricing and the Windows fixes came from a friend's review, which pointed to [Gnomonkit](https://github.com/joshualytle/Gnomonkit) for the same ideas.

## License

MIT.  See `LICENSE`.  The license, unlike the pool, will not shrink.
