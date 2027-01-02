# Changelog

All notable changes to Mana Pool.  Versions follow `version` in `.claude-plugin/plugin.json`.  To update: `claude plugin update manapool@aegisnir-plugins` from a shell (or `manapool@manapool` if you installed from the older listing); the new version loads in the next session.

## 0.11.3 (2027-01-01)

Bug fixes: cache misses, subagents and linked logs are counted right, and used limit resets no longer skew the numbers.

- **Logs reached through a link count once.**  When a project's log folder has a second name (a symbolic link to it), `scan.py` read its logs under both.  Tokens were right, but subagent logs, turns and cache misses doubled, in the band and in the session lists, and could name the wrong cause for a session.  Each log is now read once, and days already kept are corrected from the logs still on this computer (the same background read as the first history fill).
- **Cache misses in the session lists count once.**  A reply is logged again for each part of it that streams, and **Sessions** and its export counted every copy, so far too many sessions got "Cache misses" as their cause.  A fork's copy of its parent's reply no longer counts for the fork either.  In **Costliest sessions** and **Main causes**, a session's first reply could count as a miss when it streamed for more than a second.  Both now agree.
- **Subagent work is filed under its session's project.**  In **Projects**, a subagent that worked in another folder put its work under that folder.  Past days are refiled from the logs still on this computer; days whose logs are gone stay as they were.
- **No reply is dropped for what it says.**  A reply or a tool result holding a Unicode line separator, or a tool call whose input looks like a log record, was skipped.  The first scan after updating reads every log once more.
- **A Claude config folder with `[` or `]` in its path works.**  Its logs were not found.
- **`/manapool resets add full 2026-12-10 5:00 PM` means 5 PM.**  Capital AM or PM after a space was ignored: `5:00 PM` was saved as 5 AM, and `5 PM` as five resets.  The same in `credits add`.  Check anything you typed that way with `/manapool resets` and `/manapool credits`.
- **One used limit reset counts once.**  When the 7D meter dropped a scan before the 5H one, the same reset was counted down again once that 5H window ended.  And a used reset is no longer taken from one that had already expired while another is banked.
- **% of 7D stays right after a used reset.**  The points a reset gives back were left out once the meter passed its old high, so History's shares read too low.  The 7D pace estimates had the same fault, and the **5H pace** and **7D pace** tooltips showed the old high instead of the reading.
- **API-key mode keeps your resets and credits**, so their expiry reminders go out, and a reset close to expiring shows on the band as it does with a meter.
- **A session list left open past midnight loads the new day.**  It stayed on "Reading sessions…".
- **5H windows at 30D and 90D** puts each window on its own day when the clocks change.
- **The "5H runs out" alert asks again** when its check across sessions gets no answer.  It was dropped for that window.
- **Labels.**  A day with no work reads 0%, not <0.01%, and the start-up parts past the tenth say their real size instead of "under 1k each".

## 0.11.2 (2027-01-01)

Big sessions can't hide behind their workflow agents or their forks, and **Costliest sessions** shows what each one's work went on.

- **Sessions with a voice call are tagged.**  When a voice call runs beside a Claude Code session, the app logs what is said into the session's log.  `scan.py --sessions` now lists those sessions (`voice`), the History drill-down and **Costliest sessions** say **Voice call** under their row, and **Export CSV** has a new last column, `voice_call` (1 or 0).  Only that a call ran is kept, never what was said.  The voice's own spoken replies aren't in any log, so their tokens can't be counted.  If they use the limit, that shows as **elsewhere** only when nothing else is running on this computer; beside a working session it looks like a smaller limit.  The first scan after updating re-reads every log once.
- **Workflow agents count in their session.**  Claude Code keeps a workflow's agents one folder deeper than other subagents (`<session>/subagents/workflows/<run>/`).  `scan.py` read each one as a session of its own, so a session that spent nearly all its work in a workflow looked small and never reached **Costliest sessions** or the top of a session list.  They now count in the session that ran them, everywhere: the session lists, the trend rows and the band.  Days already kept are rebuilt from the logs still on this computer (the same background read as the first history fill); days whose logs are gone, or partly gone, stay as they were.  While an older Mana Pool is still open in another session, recent days can flip back until it closes.
- **History keeps a day whose logs are gone.**  Every day of the last few weeks is rebuilt from the session logs on each scan.  When a log was deleted, moved or couldn't be read (a project's logs removed by hand, a short `cleanupPeriodDays`, a file a cloud drive took off the disk), the day was rebuilt from what was left and its history was lost, down to nothing.  A day now keeps the numbers `history.json` has unless the logs still hold it: 90% or more of its work, or every reply it had (so a corrected price still shows).  Each day also records the UTC offset it was built under (`z`); after a time zone change days are rebuilt as before, since their hours moved.
- **Costliest sessions keeps sessions with no messages in the range.**  A session that worked in the range without one of your messages in it (its replies ran on from before the range) was left out of **Costliest sessions**, and its work out of the total the shares are taken of, so the other sessions' shares read high.  It's now listed with its share, with – for Per turn and Cause.
- **Costliest sessions with only a few sessions.**  With fewer than 5 sessions in the range there is no usual to compare with, and the table wasn't drawn at all.  It now lists the biggest with their share, with – for Per turn and Cause.
- **What a session's work went on, in the export.**  `scan.py --sessions` now also gives each session's work split into subagents, writing, thinking, and what its own replies were sent: start-up, conversation and tool results, each as re-read and new, with the start-up's MCP servers, skill list and CLAUDE.md files as shares.  **Export CSV** has them as nine new columns, in percent (the first six add up to 100, to rounding).  The token counts are exact; the split of what was sent by its content is an estimate.
- **Costliest sessions shows what each session's work went on.**  In the **Cost** view each of the eight sessions has a bar as long as its share of the range's work, cut into six parts: start-up, conversation and tool results (what its own replies were sent), writing and thinking (what they wrote), and subagents.  The first three draw in two shades, faded for what was re-read from the cache and solid for what was sent new.  Point at a part for its share of the session and of all work; the start-up's tooltip also splits it into MCP servers, skills, CLAUDE.md and what is built in.  The parts come from the session logs, read when the view opens, so a session whose logs are gone draws as an outline.  The table stays under the bars.
- **A session's subagents, under it.**  In a session list, a session that ran subagents has a line under it (**21 subagents · 75% of session**).  Click it to list them under the session, biggest first: start, length, name (a workflow's agents marked), model, share of the session and work over the range.  The ten biggest are listed and the rest counted.  Click again to close.  `scan.py --sessions` gives the rows as `agents`; they add up to the session's subagent work.
- **Subagents named by their task.**  A subagent is named by the short description it was given (read from the small file Claude Code writes beside its log), not by the log's file name.  With no description, or with **Hide Names** on, it is still the file name.  The description is shown in the pane only: it is never saved, exported or logged, and nothing else is read from the file.  `scan.py --sessions` gives it as the last field of each `agents` row.
- **Subagents under Costliest sessions.**  In the **Cost** view, a session that ran subagents has the same line under its row (**21 subagents · 50% of session**).  Click it to list them, biggest first, with their share of the session and of the range's work.  This list has no Start column, so the names have room.
- **A forked session's work stays with the session that did it.**  A forked or resumed session's log starts with a copy of its parent's replies.  Each was counted once, but for whichever of the two sessions had the lower id, so a big session could show split with its fork, or swallowed by it, in **Costliest sessions**, the session lists, the trends and the export.  Every log record names the session it was written in, and `scan.py` now goes by that: a copied reply, the message before it and its advisor calls count for the session they ran in, as long as that session's log is still there.  A record that names no session, and copies that each name the log they sit in (some logs do, instead of the parent), are still settled the old way (the session that began first, then the lower id).  Totals don't change, only which session they sit under.  The first scan after updating re-reads every log once.

## 0.11.1 (2027-01-01)

Prices for Opus 5.6 and Sonnet 5.6, status words in their own colour in Dark and Light, and nothing left out of the totals without a trace.

- **Opus 5.6 and Sonnet 5.6 priced.**  Work on either was left out of the cost figures, since neither was in the price table.  Both cost the same as their 5.5 versions. (#21)
- **One red for words too.**  Red words ("Runs out in", "Limit reached", Elsewhere) were the app theme's red, a second red beside the status red.  On the desktop they're now Runenir's danger-text, `#fe5166`, in Dark.  The terminal keeps its own theme's red.
- **Status words in Runenir's colours, readable in Light.**  Percents, the cache, the cheaper switch path, "usual per turn", the price note and the verdict at the end of a Full row (Getting long, 5.0x usual) use Runenir's green `#35d399` and amber `#fbbf25` in Dark.  In Light each status colour is the same hue a step darker (green `#00724e`, amber `#805f06`, red `#bf0037`), just enough to read on every look's Light band: Runenir's own were too pale there.  On the desktop and phone a status word is drawn as an image with its symbol, since only an image follows Light and Dark; it can't be selected.  The terminal keeps its own theme's colours.
- **Errors in plain text with a red ✕.**  A long error message stays ordinary text so it can wrap, with the red ✕ in front carrying the colour.
- **Status words carry their symbol.**  On the desktop each green, amber or red status word has its ✓ ▲ ✕ symbol in front, so the level reads from the shape too.  Percents don't: the bar beside them already shows it.
- **Context bar at the start of its row.**  The bar that splits the context into start-up, conversation and tool results moved from under Context to the start of the Context row, in three shades of plum.  It shows once the conversation and tool results reach 2% of the context (the first turn is all start-up), and goes when the row is too narrow.  With no cause to name, Per turn now says how the session compares with usual ("1.1x usual · within usual range", or "no single cause" past it) instead of repeating sizes the bar already shows.
- **Unreadable replies.**  A reply whose log line is damaged used to drop out of every total without a trace.  `scan.py` now counts them, and the manual's Data status shows **Unreadable replies** for the last 29 days.  The first scan after updating re-reads every log once.
- **Damaged credits are dropped.**  A saved credit without a real amount (0 or more) used to read as $0.00.  It's now dropped, like a damaged reset.
- **Status symbols glow.**  Every status circle is Runenir's exact colour in both modes, with a soft glow in its own colour in place of the shadow and edge.  The edge made the red look darker than it is.  The marks sit centred in their circles.

## 0.11.0 (2026-12-09)

A quieter band, and colours that mean the same thing in every look.

- **Status symbols instead of pills.**  On Full, a row that needs a look ends in a symbol in a small circle and its word: ✓ green, ⓘ blue, ▲ amber, ✕ red.  The shape carries the level too, so it reads without colour.  Green states (Keep going, Fine, Usual) are left off, so only what needs a look shows.  Mini's Last turn is plain words, with a symbol only when Cost or Context needs a look.
- **Runenir's status colours.**  Green `#35d399`, blue `#60a5fa`, amber `#fbbf25` and one red, `#fc094c` (there were two reds).  Smaller limit in History uses the same red, which moves it further from Bigger limit's green for colour-blind readers (dE 9.1 to 13.8).  Light mode gets its own deeper steps of each, so the circles hold on a white background.
- **Cache** is green while active and amber once expired (was blue and orange).
- **Bars lifted.**  The meter bars, context bar, status circles and turn strip have a 1 px edge and a soft shadow in both modes, and Light's bar fills are a step deeper.  The 5H bar's right end lines up with the 7D bar's.
- **Even rows.**  Every labelled row on Full is the same height; a few rows sat taller than the rest.
- **Colours with a meaning are the same in every look.**  A colour a legend names (models, new work, start-up load, tool results, status) no longer depends on the look, so "the white bars" means one thing whatever look you use.
  - **New work** (the turn strip and the Re-reading chart) and **climb** (5H windows) are white in Dark and near-black in Light.  They were violet in every look.
  - **One-colour charts follow the look:** the hours heatmap, Projects, the band's day strip, and the pace lines when a window has no model data (7D pace was grey).  Each look has its own colour; Onyx is slate.
  - **Model colours** moved onto the Runenir gem hues: Sonnet is sky blue (was periwinkle), Haiku and Fable shift slightly, Opus and Mythos are unchanged.  Checked as a set for colour-blind readers in both modes.
- **"A run of red" reworded** in the 5H windows chart's help: it means less work on this computer bought each 1%, either a smaller limit or use elsewhere this computer can't see.
- README and manual updated to match.

## 0.10.1 (2026-12-08)

- **Fix: dollars on a subscription after a restart.**  A session resumed after restarting the app has a cost but no 5H or 7D reading until its first reply, which is what an API key looks like.  So until that reply the band showed dollars, and the History pane drew Limits and Activity in dollars without the pace and window charts for up to 5 minutes.  Now, while a 7D reading from the last week is on file, the session waits for its reply instead.

## 0.10.0 (2026-12-08)

See why a session costs more than usual, get dollars on an API key, list the sessions behind each day, and track free resets.

- **History in three views: Limits, Activity and Cost.**  The app draws only so much chart in one pane, and with every chart in one, a busy account passed it: at 30D Hours went missing, at 90D nothing past Re-reading drew.  Each view is drawn on its own now, with room to spare at every range.
- **Context bar.**  Under Context on the band, a bar splits the context into start-up, conversation and tool results, named inside the bar.  **Start-up** is what every session sends before any work: tool definitions, the system prompt, MCP servers, the skill list and CLAUDE.md.  It comes from the first reply's exact token count, split by each part's size.
- **Per turn.**  A new band row compares this session's work per turn with your usual (the middle of your newest 30 sessions from the last 30 days) and names what makes the difference: a bigger start-up and the MCP server behind it, a long context, tool results, cache misses, subagents or thinking (2x your usual thinking per turn, and a quarter or more of the session's work).  Green within your usual range, amber past it, red past 9 in 10 sessions.  Per turn spreads widely (in real logs the upper quartile was 2 to 2.5x the middle), so "past usual" means past your upper quartile (and at least 1.5x), red past 9 in 10 sessions (and at least 3x).
- **Advisor row.**  Calls to the advisor (a stronger model a session consults) are logged inside the reply that made them, and its token counts leave them out, so Mana Pool never saw them.  A new row shows their calls and tokens when a session used it, kept out of the work count: in one account's logs, 5-hour windows with heavy advisor use bought the same work per 1% as windows without.  In API-key mode it shows the advisor's share of the session's cost (Claude Code's cost already includes it).
- **Trends in History** (under Cost).  New charts over the range:
  - **Start-up load:** each day's median start-up, part by part.  The six biggest optional parts (MCP servers, CLAUDE.md, the skill list) each get a colour that stays with them; the rest are grey **Other** (past six, colours can't be told apart).  A table under it lists every part with its latest and biggest size, first day seen and days present; click a part to see it alone on its own scale.
  - **Per turn:** each day's median session against your usual, with your usual range shaded and days past it in amber.
  - **Main causes:** sessions past your usual range by week and cause, with a suggestion for the most common one (for example "Hand off sooner, or run /compact.").
  - **Context and cost:** every session by its largest context and its work per turn.  In this Mac's logs, the quarter of sessions that passed twice the usual context did 83% of the work, and 57% of them ran past the usual per turn, against 14% of the rest.
  - **Costliest sessions:** the eight with the most work, their share and their main cause.
  - Each day of `history.json` keeps the numbers behind them, so they outlive the logs Claude Code deletes.  Days kept before this version get them from a one-time read of the logs still here (about 25 seconds for 90 days on this Mac); days whose logs are gone stay empty.  About 1 KB a day.
- **Start-up parts chart** in History (this session): its start-up, part by part, against your usual.  Optional parts are rose.  Hide Names shows MCP servers as MCP 1, 2...
- **Sessions list:** a session past the range's usual work per turn gets a line under it with how far past and its main cause.  The CSV export has `per_turn_x_usual` and `main_cause` columns.
- **The band fits.**  The context bar's names replace its legend row, and Other models shows only when the whole band fits the rows the app gives it, so the band doesn't scroll.  The bar's right end is round again (its last segment stopped 1.5 px short).
- **Privacy:** only part names and sizes are kept (an MCP server's name, a CLAUDE.md's kind, never its path or text).  For the Start-up load chart, `history.json` now keeps the names of your optional start-up parts of 1k tokens or more per day, for up to 400 days, as it already kept project folder names.  `/manapool share` still carries none of it; a test checks.
- **Fix: context counted twice on advisor replies.**  A reply that consults the advisor runs the model twice, and its logged token counts add both passes up.  That is right for work, but Mana Pool also read it as the context size, so one advisor reply could about double a session's largest context.  This inflated long context as a cause, the drill-down's peak and the hand-off maths in sessions that used the advisor.  The context now comes from the last pass.  In this Mac's logs, long context went from 74% to 60% of the sessions past their usual per turn.
- **API key mode.**  On an API key (or Bedrock or Vertex) there's no usage meter, so the band now shows dollars instead of empty bars: the session (the same as `/cost`), today across all sessions, each turn, the next turn, and what switching or handing off to another model would cost.  The cache clock uses the length Claude Code reports, 5 minutes on an API key.  History shows dollars per day.  The bars, runway, Limit check and meter charts are left out.  Checked live against `/cost` and the Console balance.
- **Sessions behind a day.**  In the History pane, the new **Sessions** menu under Daily and Projects lists the sessions behind a day, a month or a project: start, length, model, turns and share of 7D.  **Export CSV** saves the list to `~/Documents/Mana Pool/`.  **Hide Names** (a switch, or `/manapool names hide`) shows projects as Project 1, 2... everywhere, for screenshots.
- **Free limit resets and credits.**  claude.ai lists free limit resets and credits (Claude Duet, usage credits) under Settings → Usage, but Claude Code doesn't pass them to mods.  Type them in once: `/manapool resets add full 2026-12-10 5:00pm 2`, `/manapool credits add 500 weekly 2027-01-08 Claude Duet`.  A **Resets** row shows on the band when one expires within 7 days or when a limit would run out while one is available, and a notification comes 3 days and 1 day before each expires.
- **Fix: counting after a used reset.**  After a limit reset, the bars count from the new low instead of holding the old high percent.
- **Data status in the manual.**  How well the model weights predict your own meter (an **Accuracy** of High, Medium or Low, from your last 30 five-hour windows), when the meter was last read, and the dates the weights and history cover.
- **7D pace for new installs.**  Until 4 weeks are measured, past weeks are estimated from your history (marked `~`), so the usual range shows from the first week.  A week whose first reading came late (Claude Code wasn't open at the reset) now counts too.  Three cases that read wrong are fixed: weeks before your first meter reading are scaled up for use elsewhere (claude.ai, the phone app), measured on the days that have readings; if the weekly reset time moved, older weeks follow the old reset time instead of being dropped; and on the day the clocks go back, work in the repeated hour lands on the right one of its two passes (days kept before this get it from a one-time read of the logs still here).
- **Band polish.**  In a terminal, pills are their words in brackets in the level colour, Mini and Full are ▾ and ▴, and Other models marks each model with a ■ in its colour.  In the desktop app the band fits the chat width: Mini keeps Cache at a narrow width by shrinking the bars first, and with room to spare the bars add the reset time and pace.  Full rows drop their last clauses instead of ending in "…".  The buttons are ⊞ ⓘ ∨ ∧, matched in size.  Cache is blue while active and orange once it has expired or the model changed, and the countdown shows <1m in its last minute.
- **For developers:** a weekly GitHub Action compares the price table with Anthropic's pricing page and opens an issue when they differ (`tools/prices/README.md`).  It runs on GitHub only; the plugin still has no network code.  The tests run once per change instead of twice, so the macOS runs no longer queue until cancelled.  Pushes to `main` test on Ubuntu and Windows; pull requests test all three systems.  the scanner's cache format moved to 6, so the first scan after updating reads every log once (about 16 seconds here for 30 days of logs).  After that a scan takes about 1.2 seconds here, was 0.9: the usual is worked out from 30 days of sessions on every scan, and each day's trends are rebuilt.  The request record this reads (`api-request-shape`) is undocumented: without it the bar and chart show the total only.
- README and manual updated to match.

## 0.9.3 (2026-12-03)

Share your usage data if you want to, and see `/manapool`'s options as you type.

- **Share your data, if you want to.**  `/manapool share` saves `~/Documents/Mana Pool/manapool-share.json`: for each 5-hour window, the week it was in, its meter points and the tokens each model used, by type.  No times of day, project names, file paths, ids or conversation text.  Nothing is sent: you read the file and attach it yourself to the new **Share usage data** issue form.  GitHub uploads a file the moment you drop it into the form, so the form asks for your OK first.  Files from many people can settle questions one person's data can't: whether cache reads count cheaper than list price, better starting weights for new installs, and whether Pro, Max and Ultra weigh models the same.
- **For developers:** `tools/shares/fold.py` turns checked share files into suggested starting weights (a report only; the steps are in `tools/shares/README.md`), and `scan.py` has a `START` table to hold them.  Every starting weight is still 1.0, so no number you see changed: checked against the old scanner on real data, identical output.
- **Share link and file paths.**  The reply to `/manapool share` links straight to the form.  File paths in the share and export replies show as code, in the system's own form (backslashes on Windows).
- **History from the phone.**  The phone app shows no panes, so `/manapool history` sent from it now says the pane opened on the remote computer, not just "History opened."
- **Options as you type.**  Type `/manapool` and its options show after it: `history | theme | mini | full | export | share | close | test-notify`.
- **Looks best wide.**  The README and manual now say: in the desktop app, set **Settings → Appearance → Transcript width** to **Wide** for the Full band.  The install prompt mentions it too.

## 0.9.2 (2026-12-02)

Plain-English README, manual and release notes, for anyone landing here for the first time.

- **README:** starts with what Mana Pool does and why you'd want it, then a short glossary, a prompt you can paste into Claude Code to install it with auto-update on, and steps to turn on auto-update yourself.  Install now uses the **aegisnir-plugins** marketplace, which also holds the Runenir theme.
- **How weights work, explained:** what a model weight means (a weight is on top of the API price: Sonnet at 1.47x still costs about 0.74x Opus), and how Mana Pool measures it, with a worked example.
- **Manual:** every entry opens with what it tells you.  The rules and edge cases moved to a new **Details** section at the end.  The model table's **Used in costs** column is now **Used**.
- **Release notes** for 0.7.20 to 0.9.1 reworded without the jargon.

## 0.9.1 (2026-12-02)

- **Turning Runenir off turns Mana Pool grey.**  After `/runenir off`, Mana Pool switches to Onyx (plain grey), which matches the app's own look, with Sync on or off.  A colour you pick after that stays, even through another `/runenir off`.  With Runenir 0.3.0 or later, this happens in every open session at once.

## 0.9.0 (2026-12-02)

- **Light mode.**  The band and the History pane follow the app's Light and Dark setting, with no redraw.  Each of the nine colours has a light version: a near-white chart card tinted with the gem's colour, with text contrast checked.  Model colours get a slightly deeper light set so they stay readable and distinct for colour-blind readers.  Dark keeps its chart colours.
- **Text uses the app theme's colours.**  Captions, warnings and the cache clock now use the theme's own colours, so they read on any theme, built-in or custom, in either mode.  The band's percent now steps through three colours (under 60%, 60 to 85%, 85% and over) instead of a smooth fade; the bar beside it keeps the fade.  This changes Dark too.
- **Pills and bar tracks are see-through,** so they sit on the band's background in either mode.
- **Legend keys are tiny drawings,** so they follow Light and Dark like the charts.
- **The Sync switch** has a light version, and its "on" colour matches the Runenir theme's accent.
- **`/runenir off` now sticks.**  Before, Sync kept following Runenir's last colour, and picking a colour in the Theme menu turned Runenir back on.  Now, while Runenir is off, Mana Pool keeps its own colour, hides the Sync switch, and a pick changes only Mana Pool.  `/manapool theme` says "Runenir is off".
- Tests cover all of the above.

## 0.8.1 (2026-12-01)

- **Sync with Runenir.**  With my [Runenir](https://github.com/aegisnir/runenir-claude-theme) theme installed, Mana Pool and the Claude theme share one colour, both ways.  Pick a colour in the History pane's Theme menu and Mana Pool runs `/runenir <colour>` for you (Runenir's reply shows in the chat once Claude is idle).  Type `/runenir ruby` and Mana Pool turns Ruby too, about a second later.  Sync is on by default; turn it off with the **Sync** switch beside the Theme menu (a button in a terminal) or `/manapool theme sync off`.  Without Runenir there's no Sync switch.  Mana Pool only reads Runenir's colour and changes nothing in it.
- **"Colour" is now "Theme".**  The menu is **Theme**, and the command is `/manapool theme` (`/manapool theme ruby`, `/manapool theme sync on|off`).  `/manapool colour` is gone.  A colour you picked before stays.  While synced, `/manapool theme ruby` tells you to use `/runenir ruby` instead, since one command can't run another.
- **The refresh spinner follows your colour.**  It used to stay Amethyst grey.
- Tests cover all of the above.

## 0.8.0 (2026-12-01)

- **Better model costs.**  Mana Pool now learns each model's weight from whole 5-hour windows, including windows where you switched models.  Before, it only learned from short stretches spent almost all on one model.  On my 82 five-hour windows, the estimate now misses by **6.5%** instead of 7.3% (newest third: 8.8% instead of 10.0%).
  Today's weights on my data: Sonnet **1.47x**, Fable **2.51x**, Mythos **2.74x**.  A weight is on top of the API price: Sonnet's price is half of Opus's, so at 1.47x it still costs about **0.74x** Opus.  Fable costs about 5x Opus for new work and 2.5x for re-reading.
  Past windows' figures shift a little (0.6% typical, 6% at most).
- **A new model borrows its sibling's weight.**  A model needs 2 windows where it did 10%+ of the work (and 0.2%+ of all work) for a weight of its own.  Until then it uses its same-price sibling's (Mythos uses Fable's), or 1x.  Before, a new Mythos counted like Opus: about 2.5x too cheap.  A fresh install uses plain list prices until there's enough data.
- **Manual.**  The model table counts **Windows** instead of Ticks.  Opus shows **Reference**: the 1.00x yardstick.  A line under the table shows what 1% of 5H is worth in Opus work (about $1.92 at API prices on my data).  **How accurate** has the December re-check.  README to match.
- **For developers:** the mod's code, one 2,870-line file, is split into five (`look.ts`, `numbers.ts`, `history.ts`, `manual.ts` and `register.tsx`), and the two pace charts share one copy of their drawing code.  Nothing you see changed: every chart was checked against the old code on real data.
- Tests cover mixed-model windows, a rarely used model, a one-model user, a new install, and a model used in one window only.

## 0.7.21 (2026-12-01)

- **Colours.**  The History pane comes in Runenir's nine gemstone colours: Onyx, Amethyst, Sapphire, Turquoise, Emerald, Citrine, Sunstone, Ruby and Rose Quartz.  Pick one from the Colour menu in the pane's header or with `/manapool colour <name>` (renamed to Theme in 0.8.1); your choice is kept.  Onyx, plain grey, is the default, so the pane fits any app theme.  All nine keep the same lightness, so text reads the same in each.  Model colours, green and red don't change.
- **Mythos gets its own column in Other models.**  The scanner already priced it, but the band only listed Fable, Opus, Sonnet and Haiku.  Mythos also gets a row in the manual's model table.
- **Models are listed by strength,** Haiku to Mythos, in Other models and every chart legend, so a model's key is always in the same place.
- **▤ and ⓘ work after the side panel is hidden.**  After ⌘. hid the panel, the buttons did nothing; one click now brings it back.  Opening one pane closes the other.  (A mod can't close the app's side panel itself; ⌘. hides it.)
- **The band uses its full width.**  With the chat column set to Wide, rows stopped short of the edge.  They now reach it.
- **Windows:** the scanner's tests now pass on Windows (reported by [aueibu](https://github.com/aueibu)), and run on macOS, Linux and Windows on every push.

## 0.7.20 (2026-11-28)

Thanks to [aueibu](https://github.com/aueibu), whose fork reported the lost clicks and added the commands.

- **Band buttons are spaced out.**  ▤, ⓘ and ⊕/⊖ sat touching, so each was a small target.  Both band sizes now leave a gap between them.
- **Buttons answer while the spinner turns.**  The spinner used to redraw the whole band about 6 times a second during a refresh, replacing the buttons each time, so a click could land between frames and do nothing.  Now the spinner turns on its own, and the band redraws only when the numbers change.  Reduce Motion holds it still.
- **`/manapool close`, `/manapool mini` and `/manapool full`.**  Close the manual and History panes, or set the band's size, from the prompt.  For when a click does nothing: some terminals drop mouse input.

## 0.7.19 (2026-11-22)

- **History pane draws again, for real.**  The app draws nothing once all the pane's charts together pass 262,144 characters.  On a busy month at 30D the pane was already near it (254,712 in 0.7.14), and the model-coloured 5H windows took it to 262,729.  Hours, the biggest chart, is now about 20% smaller: empty cells have no tooltip (it only said "No work"), and a cell's hover target outlines itself instead of carrying a second shape.  The same month now comes to 244,920.
- **A guard for the whole pane.**  Charts are counted top to bottom, and one that would take the pane past 255,000 characters (or itself past 131,072) is left out with "Too much to draw at this range", so the rest always draws.

## 0.7.18 (2026-11-22)

- **History pane draws again.**  Since 0.7.16 every past 5H reading carries model figures, and the 7D 5H windows chart, split into a band slice per reading per model, passed the 131,072 characters one chart may have.  The app then refused the whole pane, so it showed nothing.  The 7D climbs now draw each run of rises led by one model as one shape in its colour (79k characters on the busiest test week); the tooltip still gives every model's share.
- **One oversized chart no longer blanks the pane.**  A chart past the limit is left out with "Too much to draw at this range", and the others still show.

## 0.7.17 (2026-11-22)

- **5H windows tooltips break each window down by model.**  One line per model with its share of the work, biggest first, keyed in its colour ("Fable 76%", "Opus 24%"); on 30D and 90D, for the day's highest window, the one the bar shows.  The climb line's key takes the leading model's colour instead of violet.
- **The 7D line stays behind the climbs.**  Climbs and bars are translucent, so the grey 7D line showed through them; each now sits on an opaque card-coloured base.

## 0.7.16 (2026-11-22)

- **5H windows really show model colours.**  0.7.15 only coloured the open window: the scan sends finished windows' readings without their per-model figures (to keep each scan small), so every past climb stayed violet.  Finished 5H readings from the last 91 days now carry each model family's work so far, in thousands of units (about 20 bytes a reading), and the chart colours them from that.

## 0.7.15 (2026-11-22)

- **5H windows in model colours.**  The climb lane is split by model the way Daily is.  7D: each window's climb is banded by each model's share of every rise (the 5H pace bands), the line in the colour of the model that led it.  30D and 90D: the day's highest climb is a stacked bar, one segment per model in Daily's order, sized by that window's share of the work (at the weights in use).  Climbs still get stronger from 50%.  The legend names the models on show; windows whose readings have no per-model figures (before 0.7.1) stay violet.
- **7D is dark grey, not blue.**  The 7D meter behind the 5H climbs (and 7D pace's line when readings have no per-model figures) was blue, too close to Sonnet's.  It is now a quiet dark grey: behind the climbs it only shows how they overlap 7D, and 7D pace above is the full chart.

## 0.7.14 (2026-11-19)

- **Minority models show on the pace charts.**  On 5H pace and 7D pace, the band under each step is split by each model's share of the rise before it, stacked in Daily's order, so a model that helped but never did most of a rise still shows (a short Sonnet session beside a long Fable one was invisible).  The line keeps the leading model's colour.  The legend lists every model that did work here this window with its share of that work, biggest first ("Fable 94%, Sonnet 4%"), instead of only the models that led a rise.

## 0.7.13 (2026-11-18)

- **Limit by time uses the 5H windows rules.**  A cell needs 3+ days of data before it is coloured in, and its likely range is now measured between days, not ticks: ticks from one session share its models and way of working, so one busy Monday morning (77 ticks) had passed as a sure figure.  Colours follow 5H windows (faint at usual, full colour at 10% off, was 20%), and the header names a slot only at 15%+ off (was 5%).  Tooltips say "vs usual" (the figure is all ticks pooled, not a median) and how many days a cell pools.  With two weeks of ticks every cell is an outline for now; they fill in as more weeks come in.

## 0.7.12 (2026-11-18)

- **Projection in the last model's colour.**  On 5H pace and 7D pace, the projection and the "now" dot take the colour of the last model that did work here (Elsewhere is skipped), instead of 5H violet and 7D blue.  The tooltip's Projected key matches.

## 0.7.11 (2026-11-18)

- **Pace lines in model colours.**  5H pace and 7D pace draw this window's line in Daily's model colours (Opus violet, Fable gold, Haiku teal...).  Each rise takes the colour of the model that did most of the work behind it, read from the per-model figures every meter reading already carries, and the area under each flat stretch is filled in the colour of the rise before it, so the chart reads as bands of time.  A rise with no work here (use elsewhere, or 7D rounding overnight) is grey, **Elsewhere**.  Heights are still the meter's own readings.  The legend names the models used, and tooltips add the model ("This week 35% · Fable").  Readings without per-model figures keep the old single-colour line.

## 0.7.10 (2026-11-18)

- **Dates on every axis.**  Daily (7D), 7D pace and 5H windows (7D) label every day with its weekday and date; 5H pace puts the clock time under 0h to 5h.  All in the computer's own time zone.
- **7D is blue, 5H violet.**  7D pace's line, projection and dot are blue, so the two pace charts read apart at a glance.
- **5H pace has an even-pace line** (100% at reset), like 7D pace.  No tooltip line for it, to stay inside the pane's size budget.
- **5H windows shows 7D behind the climbs**, in blue on the same 0 to 100% scale, dropping to 0 where 7D resets.  Tooltips give the 7D reading at the end of each window (or day).
- **Limit by time says how many days each row pools** ("9 days"): a row is every matching weekday in the kept ticks, not one date.

## 0.7.9 (2026-11-18)

- **5H windows: no more red climbs.**  A window that reached 90%+ was drawn in the same red as "smaller limit".  Climbs now stay violet and get stronger from 50%, solid at 100%; the 30D and 90D bars do the same.  Red only means a smaller limit.
- **5H windows: $ on the right.**  The dot lane keeps work units on the left and shows the same figure in Opus dollars at list price on the right (1 unit is $2 per million tokens), and tooltips give both: "951k ($1.90) per 1%".  It is what that work would cost through the API on Opus, not what a subscription costs.
- **5H windows: model shares in tooltips.**  A window that mixed models says how much of the limit each used ("Opus 62% · Fable 38%", at the measured weights) instead of "Opus + Fable", so a Fable-heavy window is plain on hover.
- **Hover highlights show again** on Daily and two other charts: their `0.07` opacity was cut to `0.0` when the chart was written out.

## 0.7.8 (2026-11-18)

Limit size is replaced by a 5H windows chart, and the pace charts say what their grey band is.

- **5H windows replaces Limit size.**  Every 5H window on a real timeline, following the range buttons: on top, how far each window climbed (7D: its readings as steps; 30D and 90D: each day's highest climb); below, the work 1% bought in it at the measured model weights.  Green above usual (a bigger limit), red below (a smaller one), full colour at 10% off, a ±10% band for normal scatter, and a waveform through the dots filled to the usual line.  The scale runs from the lowest to the highest solid window on show, never narrower than usual ±15%.  Hollow dots (under 15% used) are rough: the line through them is dashed and the fill skips them.  Idle time is hatched; days before the first kept window say "No data".  30D and 90D show the middle of each day's windows with a line for their range.  The header keeps Limit size's "Steady" or "Down N% lately".
- **5H readings are kept 120 days** (was 30 days, 3,000 at most), like 7D readings, so 90D can draw climbs.  Readings past 29 days have no transcripts behind them and count for nothing but the charts: the ledger, elsewhere and the weight fits still stop at 29 days (a new test checks a 60-day-old window makes no ledger row and no elsewhere).  A finished window's readings go to the mod slimmed to time, percent and window, so the larger log does not grow every scan's output.
- **"Middle half" is now "Usual range"** in 5H pace and 7D pace, and every tooltip line has a colour key for the mark it names.
- **5H pace's usual follows the range buttons:** the past windows that started in the last 7, 30 or 90 days (was the last 30 windows).
- **Limit by time uses the same green and red** for a bigger and a smaller limit (was violet and coral).
- **Darker chart cards.**  The History charts sit on a near-black card (`#0b0a14`, was grey `#262626`); grey labels read a little better (APCA Lc 47.5, was 44.6).  The band keeps its own background.

## 0.7.7 (2026-11-18)

Limit size now measures what the limit buys, not which model you used.  From an independent review of two weeks of real data: the limit held within about 5 to 9%, while raw per-window figures swung 2.6x with the share of Fable.

- **Limit size is weighed by model.**  The History pane's dots used plain list prices, so a window run mostly on Fable (the meter weighs it about 2.2x Opus per list-price unit) read as a much smaller limit: about 500k work units per 1% against 950k for Opus windows.  The dots now use the measured model weights, as the Limit check already did.  On one user's windows the spread fell from 26% to 6%.  An injected 23% limit change still shows at 20 to 23% after weighing, so the weighing does not hide real changes (unless a change lines up exactly with Fable use).  The scanner sends each window's figure as `_limitSize`; the ledger and CSV keep the plain list-price figure.
- **Model weights are measured against Opus.**  Opus is 1.0x and every other model is measured against it, a fixed ruler.  Against the average of recent use, every weight moved when the mix moved (both Fable and Opus rose 11 to 14% between two weeks while Fable/Opus held).  Charts keep their shape and band costs are unchanged (a percent, re-measured each window); stored figures now stay comparable across weeks.  With under 15 Opus ticks the ruler stays the average tick.  A model with no measurement (Haiku, Mythos) now counts like Opus per list-price unit.
- **History's % of 7D is weighed by model.**  The 7D meter weighs Fable like 5H does, so at list prices a Fable day showed at about half its real share of 7D.  Daily, Projects, Hours and Re-reading now weigh each day's work by model.  `history.json` still stores list-price units.
- **8-point minimum.**  The meter shows whole points and reads about a quarter point above zero work, so windows of 1 to 2 points read about 40% low and 3 to 7 about 15% low.  Limit size and the cost rate now need 8 points (was 3); until then the band uses the last window's rate.  The rate is stored under a new key, so the first window after updating shows costs from 8%.
- **"Down N% lately" needs 15%** (was 10%): windows scatter 5 to 7%, and a run of Fable-heavy windows can sit about 9% low.
- **No false "elsewhere" from long calls.**  A reply is logged when it finishes, but the meter counts it while it runs.  A long call (a big cache rewrite after a network error, here 1.2M units) moved the meter 2 points about a minute before it finished, so that jump was counted as use elsewhere when nothing else was running.  A call already running at a reading (its first streamed copy before the reading, its last after) now counts towards that tick.  Ledger rows are recounted under the new rule (`orule` 3).
- **Unknown versions are listed, not guessed.**  A known model family on a version the price table lacks (or an old id with no version) was priced as the newest version; it is now left out and named in the manual, like Mythos Preview.
- **Manual:** the model table says what its ruler is; "How accurate" notes that Opus output may count about 1.5x list and cache reads about 0.7x (unproven, wide ranges), so a read-heavy window can look up to about 10% bigger.

## 0.7.5 (2026-11-18)

No number on the band changes.  The token-type fit is removed, and the README and manual now say how accurate the estimates are.

- **Token-type weights stay at list prices, on purpose.**  Up to 0.7.4 a fit tried to measure how a plan weighs output, cache writes and cache reads, from single meter ticks.  It never switched on: most ticks move exactly 1 point, so its check could never pass.  It also ignored the model weights, so had it switched on it would have priced cache reads near zero.  A replay on two weeks of real data (41 windows), checked by an independent review, found cache reads cannot yet be told apart from the model weights, and adding a read factor did not predict held-out windows better.  The fit is gone, and `_fit` no longer carries `r2`.
- **"How accurate" in the README and the manual.**  What is measured (the meter, in whole points; your transcripts), what is estimated, how well the model weights predict the meter on held-out windows (about 4 to 6% off, against about 28% for list prices alone, with about 2% from rounding), what is not measured (token types), and what the figures do not show (one user, one computer, two weeks).
- **Checked on real data:** every weight, cost, Limit check and turn the scanner reports is identical to 0.7.4.

## 0.7.4 (2026-11-18)

The rest of the 0.7.1 review: one runs-out alert across sessions, costs from the right rate, Mythos priced.

- **Costs no longer read low.**  The rate that turns work into % of 5H divided the meter by all the work so far, including work after the newest reading that had not shown on the meter yet.  It now counts work up to that reading, as the ledger does.  On one real window the old rate was 12% low, so every cost on the band read about 12% under.
- **One "runs out" alert across sessions.**  The once-per-window notification was claimed by reading the store and then writing it, so two sessions could both see "not sent yet" and both notify.  It is now claimed in one locked step (`claims.json` next to the tick log).
- **"Limit reached" at 100%.**  The band, the pace charts and the alert said "runs out in 0m"; they now say the limit is reached.
- **Mythos is priced.**  Mythos 5, 5.1 and 5.2 cost what Fable of the same version costs on Anthropic's pricing page (checked 2026-11-18), so their work now counts in the meters, the ledger and the History pane.  Mythos Preview has no listed price and stays out, named in the manual.
- **Fewer store writes.**  The saved snapshot the next session draws from (it holds the History days too) was rewritten on every refresh; now only when a meter moves or a window resets, else every 5 minutes at most.  The rate is written only when it changes.
- **`/manapool` always answers.**  An error in the command now gives a plain line instead of no answer.
- **Manual and README.**  The ledger keeps the newest 3,000 windows, not every one; the Limit check's "usual" is defined (halfway between the 25th and 75th percentile); refreshes start once the band is shown; Mythos pricing; the desktop install step (**+**, then **Add plugins**).

## 0.7.3 (2026-11-18)

A full store no longer stops the band, and the plugin passes the strict check.

- **A full store no longer fails every refresh.**  The mod's store is capped at 4 MiB.  The alert code wrote straight to it instead of through the write that clears out old sessions and tries again, so once the store was full every refresh failed and the band stopped updating.  Every write now goes through that path, and a write still refused after the clear-out is skipped instead of failing the refresh: the band shows this scan's numbers with the note "Mana Pool storage is full. Some numbers were not saved."  The ledger is rebuilt from transcripts and the rest is written again next time.  The once-per-window "runs out" alert is remembered in the session too, so a refused claim cannot re-send it on every refresh.
- **`claude plugin validate --strict` passes.**  It counted the 111 "possibly undefined" type warnings in `register.tsx` as errors.  Each lookup now states what it relies on (a list read at an index it has just checked, a window kind that is always there), and two lookups that could have come back empty now fall back: a model with no weights uses Sonnet's list weights, and an unknown window kind has a length of 0.
- **Band test** for a store that refuses every write.

## 0.7.2 (2026-11-18)

Fixes from the 0.7.1 review: elsewhere in every band size, one backfill at a time, no scans in sessions that never show the band, a steadier 7D pace, fast mode in forecasts.

- **Elsewhere shows whenever above 0.**  It only showed inside the Limit check in Full, and only once there were past windows to compare with.  Full now shows it on the Limit check row on its own too, Mini has an **Elsewhere** group (dropped after Cache when the line is short of room), and the `/manapool` summary has a line.  The terminal draws the same rows.
- **One backfill at a time.**  Every open session used to start its own one-time history backfill, and a failing one started again on every refresh.  `backfill.lock` now lets one run at a time across sessions (the others say "busy" and leave), and `backfill.json` makes a failed or killed run wait before the next try: 1 minute, doubling up to a day.  The normal scan reports when the next try may start, so no session starts a process just to hear "not yet".
- **No scans in sessions that never show the band.**  Headless runs (`claude -p`, agent and workflow sessions) load the mod too, and each ran its own scan and store writes every 30 seconds (the review found 26 such sessions written in one minute).  Scans now wait for the first draw of the band or a pane, or for `/manapool`.  The terminal starts at once; a desktop-app session starts with no surface, so it waits for its first draw too.
- **7D pace after time away.**  The 7D pace ran from the first reading of the last 24 hours, so a busy morning after a day or two away read as a whole day's pace packed into a few hours and showed a false red "runs out in 1d 8h".  It now runs from the meter's value 24 hours ago (the last reading at or before then) over the full 24 hours, and a 7D window under 3 hours old has no pace yet.  Replayed on one month of real readings, one evening read 40%/day before and 18%/day now.  The 5H pace is unchanged.
- **Fast mode in forecasts.**  Next turn, the re-cache after the prompt cache expires, the hand-off cost and the turns re-priced on your own model ignored fast mode, so they read half the real cost.  They now carry it while you stay on that model, judged by the newest reply, so switching fast mode on or off changes every forecast at once.  Other models in the Other models table stay at standard speed: fast mode belongs to the model it was turned on for.
- **Smaller fixes.**  A label such as "<0.01%" no longer breaks the bar or pill it is drawn in.  A window the scan returned no totals for draws as empty instead of stopping the band.  The Context pill counts auto-compacts only (a `/compact` you ran is a choice, not lost detail).  A pill that flickers at a threshold toasts once: a level re-arms after the pill has stayed better for 15 minutes.
- **Band tests.**  `tests/band.test.tsx` draws the band through Claude Code's own test kit (`claude plugin test .`) on terminal and desktop: elsewhere in Full and Mini, the 7D pace after time away, the Context pill after a manual `/compact`, an escaped label, and a headless session that runs no scan.

## 0.7.1 (2026-11-18)

Elsewhere catches use while no session is open here, leaves rounding out, and no longer shows one gap twice.

- **A window starts at 0%.**  Its start now counts as a reading, so a cloud session that ran a window up to 30% before a session here first read the meter shows as 30% elsewhere.  It used to be missed, because the first reading had nothing before it to compare with.  `resetsAt` sits on a 10-minute grid, so the start is at most 10 minutes early, and work in those minutes counts as work here.
- **7D jumps.**  A whole 5H window used elsewhere that reset before a session here read the meter shows only on 7D.  A 7D jump of 2+ points with under a quarter of its work here now counts, less whatever 5H ticks in the same span already counted, so nothing is counted twice.
- **Elsewhere means the computer was quiet.**  The meter lags the work and shows whole points: a reading can show 0% after work has started, and during heavy work the meter catches up in jumps of several points within a minute, often with little work in that tick.  Use elsewhere at the same time as work here can't be told apart from that anyway.  So the work of the 15 minutes before a tick now counts towards it, plus under a point of rounding carried from earlier (4.9 points of work reads 4% until a little more work makes it 5%).  Older work has shown already, so it can't hide a later jump.  An independent review found that most of what 0.7.0 called elsewhere was lag; on one month of real data every tick it flagged was under 5 minutes long with points of work here just before it, and the remaining elsewhere is one quiet 49-minute stretch.  The carry is judged against the usual figure of windows run mostly on the same model (list prices weigh Fable and Opus unlike the meter does).
- **Elsewhere ticks are left out of the model weights,** which credited the cloud's points to whichever model ran here.
- **Elsewhere is weighed by the work here.**  Each elsewhere point is worth the window's work here over the points that work moved, not over the window's top reading.  The top reading includes the elsewhere points, so the old figure shrank elsewhere by the share used elsewhere: a window run to 30% in the cloud and then to 35% here weighed at 0.14x.
- **One gap is no longer shown twice.**  Work per 1% now counts only the points the work here moved: in the band's costs (last turn, next turn, Other models, the Cost pill), the Limit check and its usual range, Limit size, the ledger table, and the 7D conversion of the History pane (which now adds the 7D window's elsewhere to the reading's work).  A window used partly in the cloud used to show as elsewhere and as a smaller limit at once, and the hatch could stack past the 7D meter.  A window with under 3 points of work here has no Limit size dot.  The usual range rises by the share that was used elsewhere.
- **Ledger rows are recounted.**  A row's elsewhere count made under the old rule is rebuilt while its readings and transcripts are on disk (about 30 days), with the same work per 1%.  Older rows keep their count and are not dropped.  Rows are marked with the rule they were counted under (`orule`).  The CSV keeps the plain per-1% figure.
- **"Not measured".**  Elsewhere only shows between two readings.  A day with none now says "Elsewhere not measured" in the tooltip instead of looking like zero, and a day that caught use from an earlier day says since when ("Elsewhere ~3% since Sat").  The first day of a scan, which is never rebuilt, gets its readings and elsewhere once.
- **The weighting settles.**  The elsewhere points and the work per 1% depend on each other; they are now worked out until neither changes, so elsewhere plus work here never adds up to more than the meter.  A new install with no ledger uses the median of its own windows as the usual figure, in the ledger and Limit check as well as the History pane.
- **7D jumps** allow one point of work here still on its way, instead of dropping a jump when any work came before it.  5H elsewhere already counted is taken off each 7D jump by how much of the 5H tick falls inside it, so each is counted once.
- **Faster, and fewer scans.**  Elsewhere is worked out once per window, from a running total of work, so a scan is no slower than 0.7.0 (0.32 s against 0.34 s on a month of data) despite the extra work.  A meter tick or context change during a turn now starts a scan at most once every 20 seconds (it was every 1.5 seconds plus the scan during agentic work), and the 30-second timer no longer starts a second scan while one is on its way.
- **history.json** gains `s` (readings that day) and `es` (when caught use started).

## 0.7.0 (2026-11-18)

Elsewhere: meter movement that Claude Code on this computer did not cause.

- **Elsewhere in the Daily chart.**  Cloud sessions, claude.ai chat, the phone app and other computers share the limit but write no transcripts here.  A 5H tick with under a quarter of a usual point of local work behind it (the rule the ledger already used for "outside use") is now drawn as a hatched grey segment on top of that day's bar, weighed at its window's work per 1%, and listed in the tooltip.
- **Only lumpy ticks count.**  Elsewhere use that runs at the same time as work here moves the meter the same way a smaller limit would, so it stays in the Limit check as 1% buying less.  Counting it here too would flatten the Limit size chart by construction.
- **A window with no local work at all** borrows the median work per 1% of the other windows, so it still shows.  It is only seen if a session here reads the meter before the window resets.
- **"Outside use" is now "elsewhere"** in the band, the manual, the ledger table and the CSV column (`outside_use_pct` is now `elsewhere_pct`).  The stored field keeps its name, so old ledger rows still read.
- **history.json** gains `e` per day (list units).  Days before this version have none.
- Checks: the hatch stroke on the card is APCA Lc 44.6, and its nearest model colour (Haiku) is OKLab ΔE 12.6 away.  The pattern and legend carry identity, so colour alone is never relied on.

## 0.6.2 (2026-11-17)

Manual wording, and README screenshots.

- **The manual reads plainly.**  It follows Runenir's content rules: no "your", no metaphors, no question-led lines.  "Your numbers right now" is now "Live numbers", "Model cost on your own meter" is "Model cost on this meter", "How accurate is it?" is "Accuracy", and "Blind spot" is "Not counted".  No numbers or rules changed.
- **README:** screenshots of the band in Mini and Full beside the History pane, the same wording rules, and a few jokes at the expense of a shrinking limit.

## 0.6.1 (2026-11-17)

Runenir colours, a shorter band, and History pane fixes.

- **Runenir colours.**  Mana Pool now uses the hues of Runenir, the -nir UI library, at exactly the lightness and saturation it had before, so nothing is brighter or louder.  Greys take a faint violet cast, and the accent, blue and red are Runenir's.  Backgrounds, green, amber, the cache orange and model colours are unchanged.
- **Pills follow Runenir's badge rule:** the level sits in the pill's tint and a 35% edge, and the words are main text.  Red pill words go from APCA Lc 43 to 89.  In Mini the dotted (amber) and dashed (red) edges stay.
- **Nothing is pushed off the band's edge.**  In Mini, a limit that would run out turns from a bar into a ring with its percent and "out in" beside it, so the warning takes about the bar's own room and Cache stays.  If the line is still too wide, Cache, then Last turn, then the 7D bar drop.  In Full the two meters share the band's width (stacked under 52 columns), and rows truncate instead of wrapping or pushing their pill out.
- **Full is two rows shorter, with nothing dropped.**  Each meter's line (percent, pace, reset, runway) sits inside its bar, as in Mini, and Next turn joins the Last turn line as "next".
- **Limit size in colour.**  Each window's dot is violet above the median (a bigger limit) and coral below (a smaller one), full colour at 20% off, as in Limit by time.  The median's value moved to the legend, where the dots no longer cover it.
- **History range buttons respond again.**  The desktop app can lose a redraw of the History pane (about 200k characters of charts) when a second redraw lands while it is still drawing, leaving the old drawing up with dead buttons; reopening the pane then drew nothing.  The pane read the band's live numbers, which change every 30 seconds and several times per refresh, so a range press often collided with a background redraw.  History now keeps its own copy, updated at most every 5 minutes (sooner on first draw and when older days finish loading), so it redraws almost only when pressed.  The refresh spinner also has its own value that only the band reads.
- **90D draws.**  Past roughly 250k characters of charts the desktop app stops redrawing the pane, and 90D was about 300k.  At 90 days, Daily and Re-reading now show one tooltip per week (a bar is about 4 px wide there), and the hover marks share one set of styles, so 90D is about 215k and stays under 235k with a full 90 days of data.
- **Terminal bars.**  The terminal now draws its block bars and the meters' text line; it had been handed a drawing element it cannot show, so the bars were blank there.

## 0.6.0 (2026-11-14)

More History charts, and hover everywhere.

- **7D pace.**  This week against an even pace to 100% at reset and last week, drawn like 5H pace, with the projection from the band's runway.  Once 3 past weeks are logged it shows their middle half as a band instead of last week.
- **7D readings are kept 120 days** in `samples.jsonl` (5H readings stay at 30), so 7D pace has past weeks to compare against.
- **Limit by time.**  Work per 1% of 5H by weekday and 4-hour block, against the median of all kept ticks: shows whether the limit is bigger at night or on weekends.  Built from single ticks, model-adjusted (a pricier model does not read as a smaller limit), leaving out ticks over 90 minutes or crossing a block and outside use.  A cell with too few ticks to trust is drawn as an outline.
- **Limit size is dated:** a date under the first window of each day, and each window's start and end times on hover.
- **Hover crosshairs and tooltips on every chart,** with the raw numbers (work units, calls, readings, ranges).  CSS only, as the pane allows no scripts in a chart.

## 0.5.1 (2026-11-09)

Correctness fixes from a review of 0.5.0.

- **Model weights no longer double-count token types.**  Each model's weight is now measured after the token-type fit is applied, so a model whose work is mostly cache reads is not adjusted twice for them.  `ticks.json` keeps each tick's work in three token groups (format 2); ticks in the old format are dropped and rebuilt from transcripts still on disk.
- **A deleted transcript no longer shrinks kept ticks.**  A tick rebuilt from fewer calls than its kept copy leaves the kept copy in place.
- **Ledger rule 4.**  Rows built before 5-minute cache writes were priced apart are rebuilt while their transcripts remain, and left out of the limit check and the History pane otherwise.
- **History pane:** the Limit size chart and the 7D scale leave out rows from older ledger rules.
- **Unpriced models stay unpriced.**  On Mythos (or any model without a list price), Next turn, the Cost pill, the cache re-cache cost and the hand-off costs read "unpriced" instead of using the previous model's price.
- **Rewritten transcripts are re-read.**  A transcript that changed without growing is read again in full.
- **Daylight-saving days.**  The daily history finds the next midnight by calendar date, so a 23- or 25-hour day is not cut short.
- **Privacy wording:** the README and manual now say `scan-cache.json` stores each transcript's full path and each session's working-folder path.

## 0.5.0 (2026-11-09)

- **Self-correcting model weights.**  Each model's weight comes from all its ticks added up, not a tick-by-tick check that fast models such as Fable always failed (one tick carries up to a reply of slop).  The weight in use starts at list price and moves toward the measured value as ticks build up, with no on/off threshold.  Recent ticks count more (30-day half-life), so a change in how a plan weighs a model shows up within weeks.
- **`ticks.json`** in the data folder keeps every tick's percent and work per model for 180 days, so the weights outlive transcripts Claude Code deletes.
- The manual's model table shows Measured, Ticks, Used in costs and a 90% range.

## 0.4.0 (2026-11-09)

- **History pane.**  The ▤ button on the band (or `/manapool history`) opens charts over 7, 30 or 90 days: daily work stacked by model, this 5H window's pace against the middle half of past windows, work per 1% of 5H per finished window, top projects, a weekday-by-hour heatmap, and the share spent re-reading the conversation.  Bars use the band's gradient; every chart has hover numbers and a text description.
- **Daily history file.**  The scanner keeps `history.json` in its data folder: one row per local day (work per model, per project folder name, per hour, cache-read share), kept 400 days.  Days the normal scan covers are rebuilt each scan; older days come from a one-time read of every transcript, run in the background the first time.
- One colour per model (Opus, Sonnet, Fable, Mythos, Haiku, plus grey for anything else), checked as a set for colour-blind separation.
- The scan cache records each transcript's folder, so it is rebuilt once after updating.
- Charts are drawn at the pane's own width, so they line up with the tiles.
- Mythos is no longer priced as Fable: like any model without a price row it is left out and listed in the manual until its price is added.
- README and manual: History charts, their assumptions, and the ▤ button.

## 0.3.7 (2026-11-09)

Suggested in a review that pointed to [Gnomonkit](https://github.com/joshualytle/Gnomonkit) for the same ideas. Built from the suggestions; no code copied.

- **Incremental scanning.** A per-transcript cache (`scan-cache.json`: size, modified time, byte offset, a fingerprint of the first 4 KB) means a refresh reads only newly appended lines. Rewritten or shrunk files are read again; a half-written last line waits for the next scan. About 17x faster on 1 GB of transcripts, with identical results.
- **Cache writes priced by lifetime.** 5-minute writes at 1.25x input, 1-hour writes at 2x (from `usage.cache_creation`). Subagent writes were overpriced before.
- **Fast mode** (`usage.speed` is `"fast"`) priced at 2x.
- **Unknown models are no longer priced as Sonnet.** They are left out and listed in the manual.
- **Windows and custom config folders.** Python is found as `python3`, `py -3` or `python`; `CLAUDE_CONFIG_DIR` is honoured; the Windows file lock gives up after 30 seconds instead of retrying forever.
- **Tests** on synthetic transcripts: `python3 tests/test_scan.py`.

## 0.3.6 (2026-11-09)

- CSV export times use the computer's own time zone.
- README: requirements, update and uninstall.

## 0.3.5 (2026-11-09)

- The version number shows after the title in the Full band.

## 0.3.4 (2026-11-09)

- New meter readings carry an exact-time mark; only older readings (saved to the whole second) are stretched to the end of their second.
- The warm forecast baseline covers a session's first turn too.
- Ledger rule 3: rows built under rule 2 are rebuilt.

## 0.3.3 (2026-11-09)

- Forecasts count the whole re-sent prompt as a cache read, so a cold cache's re-cache is added once.
- Reloads, model switches and hand-offs use the long-prompt price when the context is past its threshold (Haiku 5.5 over 100k).
- A finished ledger row is redone when a higher reading for its window arrives later.

## 0.3.2 (2026-11-09)

- The tick log moves to its own file, changed only under a file lock, so parallel sessions can't lose readings.
- Ledger rows from older rules are rebuilt while their transcripts exist, and left out of the limit check otherwise.
- Re-pricing uses the model version you are on now, within a family too; the prompt cache's owner records the version.
- Readings keep fractions of a second.
- Hand-off prices use the new session's own prompt length.
- A session with a stale meter uses the highest reading any session logged.
- The store is pruned before writing, and again if a write is refused.

## 0.3.1 (2026-11-09)

- Follows `/clear` (new session id, no new start event).
- Ledger and limit check count work only up to the last meter reading.
- Forked or resumed transcripts: a reply belongs to this session whatever order files are read in.
- Each call priced on its exact model version; Haiku 5.5 long prompts at 5x; Sonnet 5.5 cache reads at $0.10.
- After a model switch the cache shows as cold, and Next turn is re-priced on the new model.
- No auto-compact estimate when auto-compact is off.
- A failed first read shows its error instead of hiding the band.
- Old per-session entries are pruned (the store is capped at 4 MiB).

## 0.3.0 (2026-11-09)

First public release: limit bars with pace and runway, per-turn cost and hand-off advice, the turn strip, context and cache rows, the limit audit ledger with CSV export, alerts, and the manual pane. MIT licensed.
