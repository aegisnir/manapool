# Price check: the maintainer's runbook

Mana Pool prices every model call from `PRICES`, `LONG`, `WRITE_5M` and `FAST` in `hooks/scan.py`, copied by hand from Anthropic's [pricing page](https://platform.claude.com/docs/en/about-claude/pricing).  Once a week the **Price check** workflow (`.github/workflows/price-check.yml`) downloads that page on GitHub and runs `check.py` on it.  When something differs, it opens one issue labelled `price-check`, or updates the one already open.  When everything matches again, it closes that issue.

It never changes the table.  Prices change in a release.

The download happens only on GitHub.  `check.py` ships with the plugin but has no network code: it reads a saved file.

## What opens the issue

| Finding | Meaning |
|---|---|
| A changed price | The page and `PRICES` disagree on input, output, 1-hour cache write or cache read |
| A model on the page but not in `PRICES` | A new model or version |
| A long-prompt price `LONG` doesn't match | Threshold or multiplier changed, added or removed |
| A 5-minute cache write that isn't input x `WRITE_5M` (1.25) | One model's price, or the multiple for every model, changed |
| A fast mode price that isn't `FAST` (2) x the list price | Fast input or output changed, or a fast model has no list price |
| A priced row it can't name | A name that isn't "Claude *family* *version*" (a preview, a new scheme) |
| Couldn't read or download the page | Layout changed, page down, or blocked.  Never a silent pass |

A model in `PRICES` that has left the page is only a note.  Keep it: old logs still need its price.

## When the issue opens

- [ ] **Open** the pricing page and confirm each line in the issue by eye.
- [ ] **Update** `PRICES`, `LONG`, `WRITE_5M` or `FAST` in `hooks/scan.py`, and the "checked" date in the comment above `PRICES`.
- [ ] **For a new model:** also add it to `NEWEST` if it's the newest of its family, and to `VERSIONS` in `tools/shares/check.py`.
- [ ] **Run** the tests:

```bash
python3 -I tests/test_scan.py
```

- [ ] **Release.**  The issue closes itself after the next weekly run.  To close it sooner: Actions tab -> Price check -> Run workflow.

## When the page can't be read

- [ ] **Open** the run log linked at the bottom of the issue.
- [ ] **If the download failed,** wait: the next run tries again.
- [ ] **If the layout changed,** save the new page over `tests/pricing-sample.html` (keep only the "Model pricing" table, the "Fast mode pricing" heading and table, and the "Batch processing" table), fix `check.py`, and run:

```bash
python3 -I tests/test_prices.py
```

## Run it by hand

```bash
curl -sSfL -o /tmp/pricing.html https://platform.claude.com/docs/en/about-claude/pricing
```

```bash
python3 -I tools/prices/check.py /tmp/pricing.html
```

Exit code 0 means everything matches, 1 means differences (listed), 2 means it couldn't check.

## Not checked

- Fast mode cache prices.  The page lists only fast input and output, and says caching multipliers apply on top of them, which is what `FAST` times every price does.
- Which models have fast mode.  `scan.py` applies `FAST` to any call Claude Code logs as fast.
