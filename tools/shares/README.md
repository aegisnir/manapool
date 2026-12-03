# Share files: the maintainer's runbook

How files posted with the **Share usage data** issue form become a change to Mana Pool's starting weights.  Every step is done by hand.  Nothing here runs on GitHub, and no workflow may ever read issues: issue text and attachments are strangers' input.

Two tools, Python 3 standard library only:

- `check.py` refuses any file that isn't exactly what `/manapool share` writes.
- `fold.py` combines the files that passed into suggested weights.  It prints a report and writes nothing.

## What the tools can and can't do

A share file is a set of claims with nothing to check them against.  `check.py` stops broken, padded and hand-typed files.  It can't tell honest numbers from well-made fake ones, and no check on a single file can.

So the result is protected in `fold.py` and in the steps below:

- The weights written in a file are ignored.  They are worked out again from its windows.
- One source, one vote.  Copies of a file, even with every number scaled, count once.
- A model changes only with 5 sources.
- A suggestion never sits more than 25% from the maintainer's own measurement.  No own measurement, no change.

*Sybil attack*: one person posing as several, here with several free GitHub accounts.  Five patient fake accounts can still get through.  Then the 25% limit caps the damage, on a starting weight that each install replaces with its own measurement.

## 1. Download

Keep downloads and `shares.csv` in a folder **outside this repository** (for example `~/mana-shares`).

- [ ] **Open** the issue.  Hover over the file link before clicking.
- [ ] **Download** only if the link starts with `https://github.com/user-attachments/files/`.  The File box is free text: anyone can type a link named `manapool-share.json` that points somewhere else.
- [ ] **Never unzip** anything.  GitHub accepts `.json` as it is, so an archive is a warning sign.
- [ ] **Save** the file as its issue number, for example `12.json`.
- [ ] **Don't open** it in a spreadsheet or any other app yet.
- [ ] **Don't give** issue text to an AI agent as a task.  It can hold instructions aimed at the agent.  Give it the downloaded files, after step 2.

## 2. Check

- [ ] **Run** the checker on the new files:

```bash
python3 tools/shares/check.py ~/mana-shares/*.json
```

- [ ] **Delete** any file marked `REJECTED`.  Don't open it, don't repair it.  Reply on the issue with the reason the checker printed if the file looks like an honest mistake.

## 3. Look at the account

This is judgement, not proof.

- [ ] The account is older than the Mana Pool release that added `/manapool share`.
- [ ] It has public activity that has nothing to do with Mana Pool.
- [ ] It isn't one of several new-looking accounts posting within the same few days.

Leave out any account that fails: don't add it to the list in step 4.

## 4. List the file

- [ ] **Add** one line to `shares.csv` in the same folder.  The first line of the file is the header:

```text
issue,account,plan,plan_changed,file
12,some-user,Max,no,12.json
```

- `plan` and `plan_changed` come from the issue form.  A file whose plan changed is listed but doesn't vote: its windows don't share one limit.
- One account, one file.  If an account posts again, add the new line and keep the old: the newest issue is used.

## 5. Fold

- [ ] **Make** a fresh share file of your own: `/manapool share` in Claude Code.
- [ ] **Run** the fold:

```bash
python3 tools/shares/fold.py ~/mana-shares --mine ~/Documents/"Mana Pool"/manapool-share.json
```

Reading the report:

| Part | What it says |
|---|---|
| FILES | Each file: windows used, its own model weights, whether it votes, and why not if it doesn't |
| `same source as #12` | Two files share most of their windows.  Look at both accounts: one is a copy |
| `WARN` lines | Looks odd, not proof.  The file still votes; decide by looking |
| MODEL WEIGHTS | Per model: sources, median, your own figure, and the suggestion (blank with the reason when nothing should change) |
| CACHE-READ FACTOR | What a cache read counts for against list price, from each file's Opus-only windows |
| LIMIT SIZE BY PLAN | Work per 1% of the 5-hour limit, by plan.  A file far from its plan's figure probably has the wrong plan label |

## 6. Apply, by hand

Starting weights live in one table, `START` in `hooks/scan.py`.  A starting weight is what a model counts for against Opus before an install has measured it, and the figure that install's own measurement is pulled away from.  Every value is 1.0 (list price) until changed here.

- [ ] **Change** a value in `START` only where the report gives a suggestion.  Opus stays 1.0 (it is the ruler).  The rest stay within 0.25 to 4.  A test checks both.
- [ ] **Leave the cache-read factor alone** (`K` in `hooks/scan.py`; `K[3]` is cache reads) unless the standing decision to keep token types at list price has changed.  A suggested factor is evidence for that decision, not an instruction.
- [ ] **If the cache-read factor does change:** model weights depend on it.  Run the fold again with `--read-factor <new value>` and take the model weights from that run, so both change together.
- [ ] **Check the wording.**  The fit reports its source as "list" while a model sits at its starting weight (marked `shortcut:` beside `START`).  Once a value is off 1.0, that word and the README's "How accurate" section need a line saying starting weights come from shared data.
- [ ] **Run** the tests: `python3 tests/test_scan.py`
- [ ] **Write** the changelog line: which weights changed, from how many sources, on which plans.

## Limits to know

- The thresholds in `fold.py` (how noisy a file may be, how close two files must be to count as copies) were set from one user's 87 windows.  Look at them again once five real files have arrived.
- `check.py` holds its own list of model versions.  A test fails when it differs from the price table in `hooks/scan.py`, so add each new version in both places.
- The readings rule in `check.py` assumes the usage meter shows whole points.
