"""Checks files people posted with the "Share usage data" issue form.

Run it on files downloaded by hand, before using any of them:

    python3 tools/shares/check.py ~/Downloads/shares/*.json

Each file is a stranger's upload, so it is treated as untrusted input:
read with a size cap, parsed as JSON only (nothing in it is ever run or
imported), and accepted only if every key and value matches the shape
`/manapool share` writes (scan.py, "Share file").  Anything else rejects the
whole file: a file that doesn't match came from something other than Mana
Pool, and guessing what it meant is how bad numbers get in.

Prints one line per file and exits 1 if any file was rejected.
Python 3 standard library only."""
import datetime, json, math, re, sys

MAX_BYTES = 2_000_000   # a year of heavy use is about 400 KB
MAX_WINDOWS = 3_000     # the most rows Mana Pool keeps (MAX_LEDGER in hooks/numbers.ts)
MAX_TOKENS = 10**12     # per model per window: far above anything real
MAX_PER_WEEK = 34       # a week is 168 hours and a window lasts 5, so 34 can start in one week
# The newest accounting rules scan.py writes (its RULE and ORULE).  A higher
# number is a rule that doesn't exist yet.  A test keeps these equal to scan.py.
RULE_MAX, ORULE_MAX = 4, 3

HEAD_KEYS = {"format", "manapool", "claudeCode", "weights", "windows", "data"}
WIN_KEYS = {"week", "n", "pct", "elsewhere", "readings", "rule", "orule", "models"}
# Every model version scan.py prices (its PRICES table), written out here so
# this file never has to load scan.py.  A test keeps the two equal: add a
# version here whenever one is added there.
VERSIONS = {
    "mythos": ("5.2", "5.1", "5"),
    "fable": ("5.2", "5.1", "5"),
    "opus": ("5.6", "5.5", "5", "4.8", "4.7", "4.6", "4.5", "4.1", "4"),
    "sonnet": ("5.6", "5.5", "5", "4.6", "4.5", "4"),
    "haiku": ("5.5", "4.5"),
}
LONG = {"haiku-5.5"}    # the versions with a long-prompt price (scan.py LONG)
FAMILIES = set(VERSIONS)


def model_keys():
    """Every model key `/manapool share` can write, and nothing else.  An exact
    list, not a pattern: a pattern let through keys that only look right
    ("opus-99.9", or "opus-5.5" typed in digits from another alphabet)."""
    keys = set()
    for fam, versions in VERSIONS.items():
        for v in versions:
            base = f"{fam}-{v}"
            keys |= {base, base + "-fast"}
            if base in LONG:
                keys |= {base + "-long", base + "-fast-long"}
    # "other" is any model with no price.  It can be marked long: scan.py
    # judges an unknown version by its family's newest one (is_long).
    return keys | {"other", "other-fast", "other-long", "other-fast-long"}


MODEL_KEYS = model_keys()
# Used with fullmatch() and [0-9], never match() with $ and \d: in Python "$"
# also matches just before a newline at the end, and "\d" matches digits from
# every alphabet, so "2026-W45\n" and full-width digits used to pass.
VERSION_RE = re.compile(r"([0-9]{1,4}(\.[0-9]{1,4}){0,3})?")  # "" allowed: version unknown
WEEK_RE = re.compile(r"([0-9]{4})-W([0-9]{2})")


class Bad(Exception):
    """The file doesn't match the share format; the message says where."""


def no_constants(name):
    # json accepts NaN, Infinity and -Infinity by default: refuse them.
    raise Bad(f"not a number: {name}")


def no_duplicates(pairs):
    # json keeps the last of two equal keys by default: refuse instead, so
    # a file can't show one value to a reader and another to this checker.
    keys = [k for k, _ in pairs]
    if len(keys) != len(set(keys)):
        raise Bad("a key appears twice")
    return dict(pairs)


def whole(x, top, where):
    # type() rather than isinstance(): in Python, True is an int.
    if type(x) is not int or not 0 <= x <= top:
        raise Bad(f"{where}: expected a whole number 0 to {top}")
    return x


def points(x, where):
    if type(x) not in (int, float) or not math.isfinite(x) or not 0 <= x <= 100:
        raise Bad(f"{where}: expected 0 to 100")
    if round(x, 1) != x:  # scan.py rounds meter points to one decimal (share_pts)
        raise Bad(f"{where}: more than one decimal")
    return x


def week_of(s, where):
    """A week like "2026-W47" as (year, week), only if that week exists."""
    m = WEEK_RE.fullmatch(s) if type(s) is str else None
    if not m or not 2020 <= int(m.group(1)) <= 2100:
        raise Bad(f"{where}: week")
    year, week = int(m.group(1)), int(m.group(2))
    try:
        datetime.date.fromisocalendar(year, week, 1)  # refuses week 0, 54, and 53 in a 52-week year
    except ValueError:
        raise Bad(f"{where}: no such week")
    return year, week


def check(raw):
    """Returns the file's data once every part of it has passed, or raises
    Bad.  fold.py works on this returned copy and never reads the file a
    second time, so nothing unchecked can reach it.

    Beyond the shape, it refuses what scan.py can never write (each rule is
    marked "never" below).  These stop padded, spliced and hand-typed files.
    They can't prove a file is honest: well-made fake numbers pass."""
    try:
        d = json.loads(raw, parse_constant=no_constants, object_pairs_hook=no_duplicates)
    except Bad:
        raise
    except (ValueError, RecursionError) as e:  # bad JSON, a 4,300+ digit number, deep nesting
        raise Bad(f"not valid JSON ({type(e).__name__})")
    if type(d) is not dict or set(d) != HEAD_KEYS:
        raise Bad("top-level keys don't match")
    if d["format"] != 1 or type(d["format"]) is not int:
        raise Bad("unknown format")
    for k in ("manapool", "claudeCode"):
        if type(d[k]) is not str or not VERSION_RE.fullmatch(d[k]):
            raise Bad(f"{k}: not a version")
    w = d["weights"]
    if type(w) is not dict or not set(w) <= FAMILIES:
        raise Bad("weights: unknown model")
    for k, x in w.items():
        if type(x) not in (int, float) or not math.isfinite(x) or not 0.1 <= x <= 10:
            raise Bad(f"weights.{k}: expected 0.1 to 10")
    data = d["data"]
    if type(data) is not list or not 1 <= len(data) <= MAX_WINDOWS:
        raise Bad(f"data: expected 1 to {MAX_WINDOWS} windows")
    if whole(d["windows"], MAX_WINDOWS, "windows") != len(data):
        raise Bad("windows: doesn't match the data")
    # The week it is now, in UTC like the weeks in the file.
    this_week = tuple(datetime.datetime.now(datetime.timezone.utc).isocalendar())[:2]
    last_week, per_week, seen = (0, 0), {}, set()
    for i, win in enumerate(data):
        at = f"window {i + 1}"
        if type(win) is not dict or set(win) != WIN_KEYS:
            raise Bad(f"{at}: keys don't match")
        week = week_of(win["week"], at)
        if week > this_week:
            raise Bad(f"{at}: week is in the future")
        # never: scan.py writes windows oldest first
        if week < last_week:
            raise Bad(f"{at}: weeks go backwards")
        last_week = week
        # never: 5-hour windows don't overlap, so a week can't hold more
        per_week[week] = per_week.get(week, 0) + 1
        if per_week[week] > MAX_PER_WEEK:
            raise Bad(f"{at}: more than {MAX_PER_WEEK} windows in one week")
        if whole(win["n"], MAX_WINDOWS, f"{at}.n") != i + 1:
            raise Bad(f"{at}: out of order")
        pct = points(win["pct"], f"{at}.pct")
        # never: points moved elsewhere are part of the window's points
        if points(win["elsewhere"], f"{at}.elsewhere") > pct:
            raise Bad(f"{at}: elsewhere is more than the window's points")
        # never: a window exists because of one reading, and a reading is
        # kept only when the meter went up, by a whole point at least
        if not 1 <= whole(win["readings"], 101, f"{at}.readings") <= pct + 1:
            raise Bad(f"{at}: readings don't fit the points")
        whole(win["rule"], RULE_MAX, f"{at}.rule")
        whole(win["orule"], ORULE_MAX, f"{at}.orule")
        models = win["models"]
        if type(models) is not dict:
            raise Bad(f"{at}: models")
        for k, t in models.items():
            if k not in MODEL_KEYS:
                raise Bad(f"{at}: unknown model key")
            if type(t) is not list or len(t) != 5:
                raise Bad(f"{at}.{k}: expected 5 numbers")
            for x in t:
                whole(x, MAX_TOKENS, f"{at}.{k}")
        # never (in practice): two windows with the very same token counts.
        # Windows under 1 point are left out: one tiny call could repeat.
        if models and pct >= 1:
            same = json.dumps(models, sort_keys=True)
            if same in seen:
                raise Bad(f"{at}: same tokens as an earlier window")
            seen.add(same)
    return d


def read_capped(path):
    """The file's bytes, refusing anything over MAX_BYTES before parsing."""
    with open(path, "rb") as f:
        raw = f.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise Bad(f"over {MAX_BYTES // 1_000_000} MB")
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        raise Bad("not UTF-8 text")


def main(paths):
    bad = 0
    for p in paths:
        try:
            n = len(check(read_capped(p))["data"])
            print(f"OK        {p}  ({n} windows)")
        except (Bad, OSError) as e:
            bad += 1
            print(f"REJECTED  {p}  {e}")
    return 1 if bad else 0


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__.split("\n\n")[1])
        sys.exit(2)
    sys.exit(main(sys.argv[1:]))
