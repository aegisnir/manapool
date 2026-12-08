"""Compares Anthropic's published API prices with Mana Pool's price table.

Why this exists: hooks/scan.py prices every model call from PRICES (and LONG,
the long-prompt prices; WRITE_5M, the 5-minute cache write multiple; FAST,
the fast mode multiple), copied by hand from Anthropic's pricing page.  When
Anthropic changes a price or adds a model, the copy goes stale and nothing
notices.  The weekly "Price check" workflow (.github/workflows/price-check.yml)
downloads the page and runs this script on it.

This script never touches the network.  The plugin promises it has no network
code on anyone's computer, and this folder ships with the plugin, so the
download is done by the workflow (curl, on GitHub only) and this script only
reads a saved file:

    python3 -I tools/prices/check.py pricing.html [--scan=hooks/scan.py] [--report=report.md]

Exit codes (the workflow turns each into an issue action):
    0  every price on the page matches the table
    1  differences found (listed in the report)
    2  can't check: the page or scan.py couldn't be read (layout changed,
       a challenge page instead of the docs, a missing table...)

It never edits PRICES.  A price change is a release decision for a person.
Python 3 standard library only.
"""
import ast, datetime, html.parser, os, re, sys
from decimal import Decimal, InvalidOperation

PAGE_URL = "https://platform.claude.com/docs/en/about-claude/pricing"
SCAN_DEFAULT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "hooks", "scan.py")
MAX_BYTES = 10_000_000  # the page is about 0.8 MB; anything far bigger is not the docs page
MIN_MODELS = 5          # fewer rows than this means we read the wrong table, not that models vanished

# The four prices scan.py keeps per model, in PRICES' own order, with the
# words that identify each column in the page's header row.
COLUMNS = [("input", "input"), ("output", "output"), ("cache write (1h)", "1h"), ("cache read", "hit")]


class CantCheck(Exception):
    """The page or scan.py couldn't be read.  Exit 2: never a silent pass."""


# ---------------------------------------------------------------------------
# Reading the page
# ---------------------------------------------------------------------------
class TableReader(html.parser.HTMLParser):
    """Collects every <table> as rows of cells.  Each cell keeps its text
    (text pieces joined with spaces, so "Claude Opus 5.5" and the line under
    it don't run together) and its rowspan, which the Haiku 5.5 row uses for
    its second price tier.  Each table also keeps the heading above it
    (headings[i] for tables[i]), which is how the fast mode table is found."""

    HEADINGS = ("h1", "h2", "h3", "h4", "h5", "h6")

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tables, self.row, self.cell, self.skip = [], None, None, 0
        self.headings, self.heading, self.in_heading = [], "", None

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.skip += 1
        elif tag in self.HEADINGS:
            self.in_heading = []
        elif tag == "table":
            self.tables.append([])
            self.headings.append(self.heading)
        elif tag == "tr" and self.tables:
            self.row = []
        elif tag in ("td", "th") and self.row is not None:
            a = dict(attrs)
            try:
                span = int(a.get("rowspan") or 1)
            except ValueError:
                span = 1
            self.cell = {"text": [], "rowspan": span}

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self.skip = max(0, self.skip - 1)
        elif tag in self.HEADINGS and self.in_heading is not None:
            self.heading = " ".join(" ".join(self.in_heading).split())
            self.in_heading = None
        elif tag in ("td", "th") and self.cell is not None:
            self.cell["text"] = " ".join(" ".join(self.cell["text"]).split())
            self.row.append(self.cell)
            self.cell = None
        elif tag == "tr" and self.row is not None:
            self.tables[-1].append(self.row)
            self.row = None

    def handle_data(self, data):
        if self.skip or not data.strip():
            return
        if self.cell is not None:
            self.cell["text"].append(data.strip())
        elif self.in_heading is not None:
            self.in_heading.append(data.strip())


# "Claude Opus 5.5 For long-running..." -> ("opus", "5.5").  Same family words
# scan.py's model ids use, lowercased.
NAME_RE = re.compile(r"^Claude\s+([A-Za-z]+)\s+(\d{1,2}(?:\.\d{1,2})?)(?![\d.])")
# "$0.125 / MTok" or "$16 USD / MTok" (a caption may follow); commas
# allowed in big numbers.
PRICE_RE = re.compile(r"^\$\s?(\d[\d,]*(?:\.\d+)?)\s*(?:USD\s*)?/\s*MTok\b")
# The caption on a tiered price: "for prompts up to 100,000 tokens" / "over".
TIER_RE = re.compile(r"for prompts (up to|over) (\d[\d,]*) tokens")


def safe_name(text):
    """A model name fit for the issue: page text is not ours, so only plain
    letters, digits and a little punctuation get through, cut short."""
    name = re.sub(r"[^A-Za-z0-9 .()-]", "", text)[:60].strip()
    return name or "(a name the script can't read)"


def price_of(cell, model, column):
    m = PRICE_RE.match(cell["text"])
    if not m:
        raise CantCheck(f"{model}: can't read the {column} price")
    try:
        return Decimal(m.group(1).replace(",", ""))
    except InvalidOperation:
        raise CantCheck(f"{model}: can't read the {column} price")


def tier_of(cell, model):
    """("up to" | "over", threshold) from a tiered price's caption, or None."""
    m = TIER_RE.search(cell["text"])
    return (m.group(1), int(m.group(2).replace(",", ""))) if m else None


def find_model_table(tables):
    """The "Model pricing" table: the one whose column headers name input,
    output, 1-hour cache writes and cache hits.  Found by header words, not by
    position, so a new table above it doesn't shift anything.  The batch
    table has Input and Output too but no cache columns, so it never matches."""
    for rows in tables:
        for i, row in enumerate(rows):
            heads = [c["text"].lower() for c in row]
            cols = {}
            for label, word in COLUMNS:
                hits = [j for j, h in enumerate(heads) if (h == word if word in ("input", "output") else word in h)]
                if len(hits) == 1:
                    cols[label] = hits[0]
            if len(cols) == len(COLUMNS):
                w5 = [j for j, h in enumerate(heads) if "5m" in h]
                if len(w5) != 1:
                    raise CantCheck("the price table has no 5m writes column (the layout changed)")
                cols["w5"] = w5[0]
                return rows[i + 1:], cols, len(row)
    raise CantCheck("no table on the page has Input, Output, 1h writes and Hits columns (the layout changed)")


def read_fast(tables, headings):
    """The fast mode table: the first table under a "Fast mode pricing"
    heading, with Model, Input and Output columns.  Its prices are the
    fast prices themselves ($8 for Opus 5.5, whose list price is $4).
    Returns ({(family, version): (input, output)}, [names it couldn't read])."""
    for rows, heading in zip(tables, headings):
        if "fast mode" not in heading.lower() or not rows:
            continue
        heads = [c["text"].lower() for c in rows[0]]
        if heads != ["model", "input", "output"]:
            raise CantCheck("the fast mode table no longer has Model, Input and Output columns (the layout changed)")
        fast, unnamed = {}, []
        for row in rows[1:]:
            if len(row) != 3:
                raise CantCheck(f"a fast mode row with {len(row)} cells where 3 were expected (the layout changed)")
            m = NAME_RE.match(row[0]["text"])
            label = safe_name(" ".join(row[0]["text"].split()[:3]))
            if not m:
                unnamed.append(label)
                continue
            fast[(m.group(1).lower(), m.group(2))] = (price_of(row[1], label, "fast input"), price_of(row[2], label, "fast output"))
        if not fast and not unnamed:
            raise CantCheck("the fast mode table has no models in it")
        return fast, unnamed
    raise CantCheck("no fast mode price table on the page (the layout changed, or fast mode was dropped)")


def read_page(text):
    """Everything the check needs from the page, as a dict:
    "models": {(family, version): {"name", "base", "w5", "long", "long_w5"}}
        "base" is the four prices in PRICES order, "w5" the 5-minute cache
        write price; "long" is (threshold, four prices) for a model priced
        by prompt length, else None, and "long_w5" its 5-minute write price.
    "unnamed": priced rows whose name the script couldn't read.
    "fast", "fast_unnamed": the fast mode table (see read_fast)."""
    reader = TableReader()
    reader.feed(text)
    rows, cols, width = find_model_table(reader.tables)
    order = [cols[label] for label, _ in COLUMNS]
    models, unnamed = {}, []
    last, pending = None, 0  # the model a continuation row belongs to, and how many it has left
    for row in rows:
        if not any("$" in c["text"] for c in row):
            continue  # a section heading such as "Additional models": no prices in it
        if len(row) == width:
            if pending:
                raise CantCheck(f"{models[last]['name'] if last else 'a model'} spans two rows but has one (the layout changed)")
            name = row[0]["text"]
            m = NAME_RE.match(name)
            label = safe_name(" ".join(name.split()[:3]))
            pending = row[0]["rowspan"] - 1
            if not m:
                # A priced row whose name isn't "Claude <family> <version>"
                # (a preview, a new naming scheme).  Never skipped silently.
                unnamed.append(label)
                last = None
                continue
            key = (m.group(1).lower(), m.group(2))
            if key in models:
                raise CantCheck(f"{label} is listed twice in the price table")
            base = [price_of(row[j], label, lbl) for j, (lbl, _) in zip(order, COLUMNS)]
            models[key] = {"name": f"Claude {m.group(1)} {m.group(2)}", "base": base, "long": None,
                           "w5": price_of(row[cols["w5"]], label, "cache write (5m)"), "long_w5": None}
            last = key
            tier = tier_of(row[cols["input"]], label)
            if pending == 0 and tier:
                raise CantCheck(f"{label} has a tiered price but only one row")
            if pending > 0:
                if not tier or tier[0] != "up to":
                    raise CantCheck(f"{label} has two price rows but the first doesn't say which prompts it covers")
                models[key]["_up_to"] = tier[1]
        elif len(row) == width - 1 and pending > 0:
            # The second row of a model whose name cell spans two rows: the
            # price for long prompts.  Its cells sit one place to the left.
            pending -= 1
            if not last:
                continue  # belongs to a row already reported as unreadable
            label = models[last]["name"]
            if models[last]["long"]:
                raise CantCheck(f"{label} has more than two price tiers (scan.py's LONG holds one)")
            tier = tier_of(row[cols["input"] - 1], label)
            if not tier or tier[0] != "over" or tier[1] != models[last]["_up_to"]:
                raise CantCheck(f"{label}: the long-prompt row's caption doesn't match the first row's")
            prices = [price_of(row[j - 1], label, lbl) for j, (lbl, _) in zip(order, COLUMNS)]
            models[last]["long"] = (tier[1], prices)
            models[last]["long_w5"] = price_of(row[cols["w5"] - 1], label, "long-prompt cache write (5m)")
        else:
            raise CantCheck(f"a price row with {len(row)} cells where {width} were expected (the layout changed)")
    if pending:
        raise CantCheck("the price table ends in the middle of a model's rows")
    for m in models.values():
        m.pop("_up_to", None)
    if len(models) + len(unnamed) < MIN_MODELS:
        raise CantCheck(f"only {len(models) + len(unnamed)} models found in the price table (the layout probably changed)")
    fast, fast_unnamed = read_fast(reader.tables, reader.headings)
    return {"models": models, "unnamed": unnamed, "fast": fast, "fast_unnamed": fast_unnamed}


# ---------------------------------------------------------------------------
# Reading scan.py's table without running scan.py
# ---------------------------------------------------------------------------
SCAN_NAMES = ("PRICES", "LONG", "WRITE_5M", "FAST")


def read_scan(path):
    """PRICES, LONG, WRITE_5M and FAST from scan.py's source text, as a dict.
    scan.py does its work the moment it is loaded (it reads its arguments and
    ~/.claude at the top level), so it is never imported: the file is parsed
    as Python text and only those plain values are evaluated (literal_eval
    runs no code)."""
    try:
        tree = ast.parse(open(path, encoding="utf-8").read())
    except (OSError, SyntaxError) as e:
        raise CantCheck(f"can't read {os.path.basename(path)}: {e.__class__.__name__}")
    found = {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            if node.targets[0].id in SCAN_NAMES:
                try:
                    found[node.targets[0].id] = ast.literal_eval(node.value)
                except ValueError:
                    raise CantCheck(f"scan.py's {node.targets[0].id} is no longer a plain value")
    missing = [n for n in SCAN_NAMES if n not in found]
    if missing:
        raise CantCheck("scan.py has no " + " or ".join(missing))
    for n in ("WRITE_5M", "FAST"):
        if isinstance(found[n], bool) or not isinstance(found[n], (int, float)):
            raise CantCheck(f"scan.py's {n} is no longer a number")
    return found


# ---------------------------------------------------------------------------
# Comparing
# ---------------------------------------------------------------------------
def money(d):
    """$8 -> "$8", 0.2 -> "$0.20", 0.125 -> "$0.125": as the page writes it.
    At least two decimals, never fewer than the price has, so a change in
    the third decimal still shows."""
    d = Decimal(d)
    if d == d.to_integral():
        return f"${int(d)}"
    whole, frac = f"{d.normalize():f}".split(".")
    return f"${whole}.{frac.ljust(2, '0')}"


def times(d):
    """A multiplier as plain digits: 5 -> "5", 2.5 -> "2.5" (never "1E+1")."""
    return f"{Decimal(d).normalize():f}"


def compare(page, scan):
    """(differences, notes) between read_page() and read_scan().  A
    difference means the table is wrong or incomplete and opens the issue.
    A note is worth knowing but needs no change (a model dropped from the
    page still has to price old logs)."""
    models, prices, long_ = page["models"], scan["PRICES"], scan["LONG"]
    diffs, notes = [], []
    for name in page["unnamed"]:
        diffs.append(f"{name}: a priced row whose name the script can't read as Claude <family> <version>.  Price it by hand if Claude Code can use it")
    for key, m in models.items():
        name = m["name"]
        if key not in prices:
            diffs.append(f"{name} is on the page but not in PRICES (page: " + ", ".join(f"{lbl} {money(p)}" for (lbl, _), p in zip(COLUMNS, m["base"])) + ")")
            continue
        for (lbl, _), mine, theirs in zip(COLUMNS, prices[key], m["base"]):
            if Decimal(str(mine)) != theirs:
                diffs.append(f"{name} {lbl}: table {money(Decimal(str(mine)))}, page {money(theirs)}")
        mine_long = long_.get(key)
        if m["long"] is None:
            if mine_long:
                diffs.append(f"{name}: LONG has a long-prompt price over {mine_long[0]:,} tokens, the page has none")
            continue
        over, tier = m["long"]
        ratios = {t / b for t, b in zip(tier, m["base"]) if b}
        if len(ratios) != 1 or not all(m["base"]):
            diffs.append(f"{name}: the long-prompt prices aren't one multiple of the normal ones (page: " + ", ".join(money(p) for p in tier) + "), which LONG can't hold")
            continue
        ratio = ratios.pop()
        if not mine_long:
            diffs.append(f"{name}: the page charges {times(ratio)}x for prompts over {over:,} tokens, LONG has no entry")
        elif mine_long[0] != over or Decimal(str(mine_long[1])) != ratio:
            diffs.append(f"{name} long prompts: table {times(str(mine_long[1]))}x over {mine_long[0]:,} tokens, page {times(ratio)}x over {over:,}")
    for key in prices:
        if key not in models:
            notes.append(f"{key[0].capitalize()} {key[1]} is in PRICES but no longer on the page.  Keep it: old logs still need its price")
    diffs += compare_write_5m(models, scan["WRITE_5M"])
    diffs += compare_fast(page, models, scan["FAST"])
    return diffs, notes


def compare_write_5m(models, write_5m):
    """scan.py keeps no 5-minute cache write price per model: it uses input x
    WRITE_5M (1.25) for every model.  Check that rule against the page's
    "5m writes" column, long-prompt tier included.  When every model is off
    by the same new multiple, that's one line, not one per model."""
    want, off = Decimal(str(write_5m)), []
    for m in models.values():
        tiers = [(m["base"][0], m["w5"], "")]
        if m["long"]:
            tiers.append((m["long"][1][0], m["long_w5"], " (long prompts)"))
        for inp, w5, which in tiers:
            if inp * want != w5:
                off.append((m["name"] + which, w5 / inp if inp else None, w5, inp))
    ratios = {r for _, r, _, _ in off}
    if off and len(off) == sum(1 + bool(m["long"]) for m in models.values()) and len(ratios) == 1 and None not in ratios:
        return [f"Every model: 5-minute cache writes are {times(ratios.pop())}x input on the page, WRITE_5M is {times(want)}"]
    return [f"{name}: 5-minute cache write is {money(w5)} on the page, input x WRITE_5M gives {money(inp * want)}" for name, _, w5, inp in off]


def compare_fast(page, models, fast_x):
    """scan.py prices fast mode as FAST (2) times every price.  The page lists
    fast input and output prices for the models that have fast mode; check
    each is FAST times that model's list price.  (Cache prices aren't in the
    fast table: the page says caching multipliers apply on top of fast prices,
    which is what FAST times every price means.)"""
    want, diffs = Decimal(str(fast_x)), []
    for name in page["fast_unnamed"]:
        diffs.append(f"{name}: a fast mode row whose name the script can't read as Claude <family> <version>")
    for key, (fin, fout) in page["fast"].items():
        if key not in models:
            diffs.append(f"Claude {key[0].capitalize()} {key[1]} has a fast mode price ({money(fin)} input) but no list price on the page")
            continue
        m = models[key]
        if fin != m["base"][0] * want or fout != m["base"][1] * want:
            diffs.append(f"{m['name']} fast mode: page {money(fin)} input, {money(fout)} output; FAST ({times(want)}x) gives "
                         f"{money(m['base'][0] * want)} and {money(m['base'][1] * want)}")
    return diffs


# ---------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------
TODO = """### To do

- [ ] **Open** the [pricing page]({url}) and confirm each line above by eye.
- [ ] **Update** `PRICES`, `LONG`, `WRITE_5M` or `FAST` in `hooks/scan.py`, and the "checked" date in the comment above `PRICES`.
- [ ] **For a new model:** also add it to `NEWEST` in `hooks/scan.py` if it's the newest of its family, and to `VERSIONS` in `tools/shares/check.py` (a test keeps the two equal).
- [ ] **Run** `python3 -I tests/test_scan.py`, then release.

This issue closes itself after the next check finds everything matching."""

CANT_TODO = """### To do

- [ ] **Open** the [pricing page]({url}) and look at the "Model pricing" table.
- [ ] **If the layout changed,** update `tools/prices/check.py`, refresh `tests/pricing-sample.html` from the new page, and run `python3 -I tests/test_prices.py`.
- [ ] **If the page was down or blocked,** do nothing: the next weekly run tries again and closes this issue when it can read the page."""


def report(diffs, notes, error=None, today=None):
    today = today or datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    if error:
        lines = [f"The weekly price check couldn't read the pricing page on {today} (UTC): {error}.", "",
                 "Until it can, a price change would go unnoticed.", "", CANT_TODO.format(url=PAGE_URL)]
    elif diffs:
        lines = [f"The weekly price check found {len(diffs)} difference{'s' if len(diffs) != 1 else ''} between Anthropic's [pricing page]({PAGE_URL}) and the table in `hooks/scan.py` on {today} (UTC).", "",
                 "### Differences", ""] + [f"- {d}" for d in diffs]
        if notes:
            lines += ["", "### Notes", ""] + [f"- {n}" for n in notes]
        lines += ["", TODO.format(url=PAGE_URL)]
    else:
        lines = [f"Every price on the page matches the table in `hooks/scan.py` ({today}, UTC)."]
        if notes:
            lines += ["", "### Notes", ""] + [f"- {n}" for n in notes]
    return "\n".join(lines) + "\n"


def main(argv):
    args = [a for a in argv if not a.startswith("--")]
    opts = dict(a[2:].split("=", 1) for a in argv if a.startswith("--") and "=" in a)
    if len(args) != 1 or set(opts) - {"scan", "report"}:
        print("usage: check.py <saved page.html> [--scan=hooks/scan.py] [--report=report.md]", file=sys.stderr)
        return 2
    try:
        scan = read_scan(opts.get("scan", SCAN_DEFAULT))
        try:
            with open(args[0], "rb") as f:
                raw = f.read(MAX_BYTES + 1)
        except OSError as e:
            raise CantCheck(f"can't open the saved page ({e.__class__.__name__})")
        if len(raw) > MAX_BYTES:
            raise CantCheck("the saved page is far bigger than the docs page")
        page = read_page(raw.decode("utf-8", errors="replace"))
        diffs, notes = compare(page, scan)
        text, code = report(diffs, notes), (1 if diffs else 0)
    except CantCheck as e:
        text, code = report([], [], error=str(e)), 2
    if "report" in opts:
        with open(opts["report"], "w", encoding="utf-8") as f:
            f.write(text)
    print(text, end="")
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
