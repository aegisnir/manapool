"""Tests for tools/prices/check.py, the weekly price check.

Every test reads tests/pricing-sample.html, a copy of Anthropic's pricing
table saved on 2026-12-08, or that copy with one thing changed.  No network.
The expected table is written out below rather than read from hooks/scan.py:
when a price really changes, the maintainer updates scan.py and this test must
keep passing.  One test reads the real scan.py, to check the reader still works.

Run from the repository root:  python3 -I tests/test_prices.py"""
import importlib.util, os, subprocess, sys, tempfile
from decimal import Decimal

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..")
CHECK = os.path.join(ROOT, "tools", "prices", "check.py")
SAMPLE = open(os.path.join(HERE, "pricing-sample.html"), encoding="utf-8").read()

# Loaded by path: with -I, Python doesn't look in the tools folder.
sys.dont_write_bytecode = True  # leave no __pycache__ folder in the repo
_spec = importlib.util.spec_from_file_location("price_check", CHECK)
pc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(pc)

# The table as it was on 2026-12-08, the day the sample was saved.
PRICES = {
    ("mythos", "5.2"): (8, 40, 16, 0.20), ("mythos", "5.1"): (10, 50, 20, 0.25), ("mythos", "5"): (10, 50, 20, 1.00),
    ("fable", "5.2"): (8, 40, 16, 0.20), ("fable", "5.1"): (10, 50, 20, 0.25), ("fable", "5"): (10, 50, 20, 1.00),
    ("opus", "5.5"): (4, 20, 8, 0.20), ("opus", "5"): (5, 25, 10, 0.50), ("opus", "4.8"): (5, 25, 10, 0.50),
    ("opus", "4.7"): (5, 25, 10, 0.50), ("opus", "4.6"): (5, 25, 10, 0.50), ("opus", "4.5"): (5, 25, 10, 0.50),
    ("opus", "4.1"): (15, 75, 30, 1.50), ("opus", "4"): (15, 75, 30, 1.50),
    ("sonnet", "5.5"): (2, 10, 4, 0.10), ("sonnet", "5"): (2, 10, 4, 0.20), ("sonnet", "4.6"): (3, 15, 6, 0.30),
    ("sonnet", "4.5"): (3, 15, 6, 0.30), ("sonnet", "4"): (3, 15, 6, 0.30),
    ("haiku", "5.5"): (0.10, 0.50, 0.20, 0.01), ("haiku", "4.5"): (1, 5, 2, 0.10),
}
LONG = {("haiku", "5.5"): (100_000, 5.0)}

fails = 0


def check(name, got, want):
    global fails
    ok = got == want
    fails += not ok
    print(("ok   " if ok else "FAIL ") + name + ("" if ok else f"\n     got  {got!r}\n     want {want!r}"))


def edit(old, new, count=1):
    """The sample with `old` replaced.  Fails loudly if `old` isn't there
    exactly `count` times, so a test can never pass by changing nothing."""
    n = SAMPLE.count(old)
    assert n == count, f"sample has {old!r} {n} times, expected {count}"
    return SAMPLE.replace(old, new)


def edit_first(old, new):
    """The sample with only the first `old` replaced (the model table comes
    first; the batch table after it repeats much of the same markup)."""
    assert old in SAMPLE, f"sample has no {old!r}"
    return SAMPLE.replace(old, new, 1)


def diffs_of(text, prices=PRICES, long_=LONG):
    page, unnamed = pc.read_page(text)
    return pc.compare(page, unnamed, prices, long_)


def cant_check(text):
    """The CantCheck message for a page, or None if it was read."""
    try:
        pc.read_page(text)
    except pc.CantCheck as e:
        return str(e)
    return None


# --- Reading the page -------------------------------------------------------
page, unnamed = pc.read_page(SAMPLE)
check("sample: reads all 21 models", len(page), 21)
check("sample: no unreadable rows", unnamed, [])
check("sample: Opus 5.5 prices", page[("opus", "5.5")]["base"], [Decimal("4"), Decimal("20"), Decimal("8"), Decimal("0.20")])
check("sample: Haiku 5.5 long-prompt tier", page[("haiku", "5.5")]["long"],
      (100_000, [Decimal("0.50"), Decimal("2.50"), Decimal("1"), Decimal("0.05")]))
check("sample: batch table not read as list prices (Opus 5.5 input is $4, not $2)", page[("opus", "5.5")]["base"][0], Decimal("4"))

# --- Comparing --------------------------------------------------------------
check("sample matches the table", diffs_of(SAMPLE), ([], []))

# Opus 5.5's output price is the only "$20" in the model table's Opus 5.5 row;
# its <a> link text anchors the edit to that row.
opus_row_out = SAMPLE[SAMPLE.index(">Claude Opus 5.5<"):]
opus_out_cell = opus_row_out[opus_row_out.index("<div>$20"):][:30]
changed = SAMPLE.replace(opus_out_cell, opus_out_cell.replace("$20", "$22"), 1)
check("a changed price is listed", diffs_of(changed)[0], ["Claude Opus 5.5 output: table $20, page $22"])

no_sonnet4 = {k: v for k, v in PRICES.items() if k != ("sonnet", "4")}
check("a model the table lacks is listed", diffs_of(SAMPLE, no_sonnet4)[0],
      ["Claude Sonnet 4 is on the page but not in PRICES (page: input $3, output $15, cache write (1h) $6, cache read $0.30)"])

extra = {**PRICES, ("opus", "3"): (15, 75, 30, 1.5)}
check("a model dropped from the page is a note, not a difference", diffs_of(SAMPLE, extra),
      ([], ["Opus 3 is in PRICES but no longer on the page.  Keep it: old logs still need its price"]))

check("LONG missing the Haiku 5.5 tier is listed", diffs_of(SAMPLE, PRICES, {})[0],
      ["Claude Haiku 5.5: the page charges 5x for prompts over 100,000 tokens, LONG has no entry"])
check("LONG with the wrong threshold is listed", diffs_of(SAMPLE, PRICES, {("haiku", "5.5"): (200_000, 5.0)})[0],
      ["Claude Haiku 5.5 long prompts: table 5x over 200,000 tokens, page 5x over 100,000"])
check("a LONG entry the page doesn't have is listed", diffs_of(SAMPLE, PRICES, {**LONG, ("opus", "5.5"): (200_000, 2.0)})[0],
      ["Claude Opus 5.5: LONG has a long-prompt price over 200,000 tokens, the page has none"])

# Prices and multipliers print as the page writes them, however many decimals.
check("money: whole dollars", pc.money(Decimal("8")), "$8")
check("money: two decimals", pc.money(Decimal("0.2")), "$0.20")
check("money: a third decimal is kept", pc.money(Decimal("0.125")), "$0.125")
check("money: a big price", pc.money(Decimal("12.5")), "$12.50")
check("a change in the third decimal shows", diffs_of(SAMPLE, {**PRICES, ("haiku", "5.5"): (0.10, 0.50, 0.20, 0.012)})[0],
      ["Claude Haiku 5.5 cache read: table $0.012, page $0.01"])
ten = edit("<div>$0.50<!-- --> <small>/ MTok</small><small data-caption=\"\">for prompts over", "<div>$1<!-- --> <small>/ MTok</small><small data-caption=\"\">for prompts over")
ten = ten.replace("<div>$2.50<!-- --> <small>/ MTok</small></div></td><td class=\"border-s docs-nowrap\"><div>$0.625", "<div>$5<!-- --> <small>/ MTok</small></div></td><td class=\"border-s docs-nowrap\"><div>$0.625", 1)
ten = ten.replace("<div>$1<!-- --> <small>/ MTok</small></div></td><td class=\"docs-nowrap\"><div>$0.05", "<div>$2<!-- --> <small>/ MTok</small></div></td><td class=\"docs-nowrap\"><div>$0.10", 1)
check("a 10x multiplier prints as 10, not 1E+1", diffs_of(ten)[0],
      ["Claude Haiku 5.5 long prompts: table 5x over 100,000 tokens, page 10x over 100,000"])

uneven = edit("$2.50<!-- --> <small>/ MTok</small></div></td><td class=\"border-s docs-nowrap\"><div>$0.625",
              "$3.00<!-- --> <small>/ MTok</small></div></td><td class=\"border-s docs-nowrap\"><div>$0.625")
check("long-prompt prices that aren't one multiple are listed", len(diffs_of(uneven)[0]), 1)
check("... and named", "LONG can't hold" in diffs_of(uneven)[0][0], True)

new_model = edit(">Claude Haiku 4.5<", ">Claude Haiku 6<", count=2)  # in both tables; only the first is read
check("a new model on the page is listed", diffs_of(new_model)[0][0].startswith("Claude Haiku 6 is on the page but not in PRICES"), True)

preview = edit(">Claude Haiku 4.5<", ">Claude Mythos Preview<", count=2)  # in both tables; only the first is read
d = diffs_of(preview)[0]
check("a priced row with no version is never skipped", len(d), 1)
check("... and named", d[0].startswith("Claude Mythos Preview: a priced row"), True)

hostile = edit(">Claude Haiku 4.5<", ">Claude <b>`@everyone` [x](https://evil)</b><", count=2)  # in both tables; only the first is read
check("page text in a name is cleaned before it reaches the issue", diffs_of(hostile)[0][0].startswith("Claude everyone x(httpsevil)"), True)

# --- Pages it can't read: must fail loudly, never pass ----------------------
check("no table at all", cant_check("<html><body>Just a moment...</body></html>") is not None, True)
check("an empty file", cant_check("") is not None, True)
check("the 1h column renamed", cant_check(edit_first(">1h writes<", ">1 hour writes<")) is not None, True)
check("a price in a new format", cant_check(edit("<div>$8<!-- --> <small>/ ", "<div>8 USD<!-- --> <small>/ ", count=3)) is not None, True)
check("a row with an extra cell", cant_check(edit_first("</td></tr><tr><td data-captioned", "</td><td>$1 / MTok</td></tr><tr><td data-captioned")) is not None, True)
check("the long-prompt row missing", cant_check(edit_first("rowSpan=\"2\"", "rowSpan=\"3\"")) is not None, True)
check("the long-prompt caption changed", cant_check(edit_first("for prompts over 100,000 tokens", "for prompts over 200,000 tokens")) is not None, True)
check("only the batch table left", cant_check(SAMPLE[SAMPLE.index("<h2 id=\"batch-processing\""):]) is not None, True)

# --- Reading scan.py --------------------------------------------------------
real_prices, real_long = pc.read_scan(os.path.join(ROOT, "hooks", "scan.py"))
check("scan.py: PRICES read without running it", all(len(k) == 2 and len(v) == 4 for k, v in real_prices.items()) and ("opus", "5.5") in real_prices, True)
check("scan.py: LONG read", all(len(v) == 2 for v in real_long.values()), True)
with tempfile.TemporaryDirectory() as tmp:
    bad = os.path.join(tmp, "scan.py")
    open(bad, "w").write("PRICES = make_table()\nLONG = {}\n")
    try:
        pc.read_scan(bad)
        check("scan.py with a computed PRICES can't be checked", "read", "CantCheck")
    except pc.CantCheck:
        check("scan.py with a computed PRICES can't be checked", "CantCheck", "CantCheck")

    # --- The command line: exit codes the workflow relies on ---------------
    def run(text, scan=None):
        path = os.path.join(tmp, "page.html")
        open(path, "w", encoding="utf-8").write(text)
        out = os.path.join(tmp, "report.md")
        if os.path.exists(out):
            os.remove(out)
        args = [sys.executable, "-I", CHECK, path, f"--report={out}"] + ([f"--scan={scan}"] if scan else [])
        code = subprocess.run(args, capture_output=True, text=True).returncode
        return code, open(out, encoding="utf-8").read() if os.path.exists(out) else ""

    # The real scan.py, with the sample's prices: so the exit codes can be
    # tested no matter what the table holds, scan.py is copied with the
    # table written above.
    fixed_scan = os.path.join(tmp, "fixed_scan.py")
    open(fixed_scan, "w").write(f"PRICES = {PRICES!r}\nLONG = {LONG!r}\n")
    code, text = run(SAMPLE, fixed_scan)
    check("cli: match exits 0", code, 0)
    code, text = run(changed, fixed_scan)
    check("cli: a difference exits 1", code, 1)
    check("cli: ... and the report lists it", "Claude Opus 5.5 output: table $20, page $22" in text, True)
    code, text = run("<html>Access denied</html>", fixed_scan)
    check("cli: an unreadable page exits 2", code, 2)
    check("cli: ... and still writes a report", "couldn't read the pricing page" in text, True)
    code, text = run(SAMPLE, bad)
    check("cli: an unreadable scan.py exits 2", code, 2)

print("\nFAILURES:", fails)
sys.exit(1 if fails else 0)
