#!/usr/bin/env python3
"""Mana Pool scanner: real token use from Claude Code's own transcripts.

Why this exists: the 5-hour (5H) and weekly (7D) limits are shown as a percent
only.  Every model call Claude Code makes is logged in
~/.claude/projects/**/*.jsonl with its exact token counts, so adding those up
gives the real work behind the percent.  Plain local file reading: it never
calls a model and costs zero tokens.

Called by the mod (hooks/register.tsx) with:
  scan.py <window start epoch> [<window start> ...]
          --session-id=<uuid>   this session: <uuid>.jsonl plus every log under <uuid>/subagents/
          --since5h=<epoch>     start of the current 5H window
          --now=<epoch>         the mod's clock
          --busy=1              a turn is still running (the newest turn is not finished)
          --model=<id>          the model the session is on now (e.g. claude-opus-5-5)
          --plugin=<name>       the mod's name: its data folder is <config>/plugins/data/<name>
          --data-dir=<path>     or that folder given directly (tests)
          --reading=<kind>|<resetsAt>|<pct>   a meter reading taken just now (one per window)
          --list                plain API list prices: no model weights (API-key mode)
  scan.py --backfill --plugin=<name>   reads EVERY transcript once and fills the daily
         history (history.json) for days the normal scan no longer reaches
  stdin: {"samples": [...], "ledger": [...]}  what the mod has saved (may be empty;
         samples here only seed the tick log file the first time)

  scan.py --export=<csv path>   with the same stdin: writes the ledger as CSV
  scan.py --share=<json path>   stdin {"ledger": [...], "meta": {...}}: writes the
         file /manapool share makes, built field by field from an allowlist
  scan.py --sessions            stdin {"from": "YYYY-MM-DD", "to": "YYYY-MM-DD"}: one row
         per session per local day in that span (the History drill-down)
  scan.py --csv=<csv path>      stdin {"header": [...], "rows": [[...], ...]}: writes
         those rows as CSV (the drill-down's export)

Prints one JSON object (see the bottom of this file for its fields).

The tick log is shared by every open session.  It lives in its own file,
changed only under an exclusive file lock, so two sessions saving readings at
the same moment can never overwrite each other's (the mod's key-value store
has no way to do that safely).

Units: "work units" weigh each token by type and model, so a cheap cache read
does not count like an expensive output token.  1 unit = one Sonnet input
token at list price.  The per-model weights start at API list prices and
move toward what your own meter ticks measure, a little more with every
tick; the per-token-type weights stay at list prices (see "Token-type
weights" below).
"""
import csv, glob, hashlib, json, math, os, re, sys, time, unicodedata

# File locking: fcntl on macOS and Linux, msvcrt on Windows.
try:
    import fcntl

    def lock(f):
        fcntl.flock(f, fcntl.LOCK_EX)

    def unlock(f):
        fcntl.flock(f, fcntl.LOCK_UN)

    def try_lock(f):
        """Take the lock only if it is free right now (never wait)."""
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except OSError:
            return False
except ImportError:
    import msvcrt

    def lock(f):
        # LK_LOCK itself retries for about 10 s; give up after 30 s in all,
        # so a stuck lock fails the scan (and shows) instead of hanging it.
        f.seek(0)
        deadline = time.time() + 30
        while True:
            try:
                msvcrt.locking(f.fileno(), msvcrt.LK_LOCK, 1)
                return
            except OSError:
                if time.time() > deadline:
                    raise

    def unlock(f):
        f.seek(0)
        msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)

    def try_lock(f):
        f.seek(0)
        try:
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            return True
        except OSError:
            return False
from bisect import bisect_left, bisect_right
from functools import lru_cache
from datetime import datetime, timedelta, timezone

# ---------------------------------------------------------------------------
# Arguments
# ---------------------------------------------------------------------------
starts, session_id, since5h, now, busy, export = [], "", 0.0, 0.0, False, ""
list_only = False  # --list: API-key mode, every cost at plain list price (see below)
backfill = False  # --backfill: build the daily history from every transcript once (slow; run in the background)
claim = ""  # --claim=<name>|<value>: claim a once-only alert across sessions (see below)
share = ""  # --share=<path>: write the file /manapool share makes (see below)
sessions_mode = False  # --sessions: list sessions by day for the History drill-down (see below)
csv_out = ""  # --csv=<path>: write the rows the mod hands in as a CSV (the drill-down's export)
cur_model, data_dir, readings = "", "", []
# Claude Code's own folder: ~/.claude, or wherever CLAUDE_CONFIG_DIR points.
CONFIG = os.path.expanduser(os.environ.get("CLAUDE_CONFIG_DIR") or "~/.claude")
for a in sys.argv[1:]:
    if a.startswith("--plugin="):
        # the mod's data folder: <config>/plugins/data/<plugin name>
        data_dir = os.path.join(CONFIG, "plugins", "data", a.split("=", 1)[1].strip())
    elif a.startswith("--model="):
        cur_model = a.split("=", 1)[1].strip()
    elif a.startswith("--data-dir="):
        data_dir = os.path.expanduser(a.split("=", 1)[1])
    elif a.startswith("--reading="):
        kind_, ra_, pct_ = a.split("=", 1)[1].split("|")
        readings.append((kind_, ra_, float(pct_)))
    elif a.startswith("--session-id="):
        session_id = a.split("=", 1)[1].strip()
    elif a.startswith("--since5h="):
        since5h = float(a.split("=", 1)[1])
    elif a.startswith("--now="):
        now = float(a.split("=", 1)[1])
    elif a.startswith("--busy="):
        busy = a.split("=", 1)[1] == "1"
    elif a == "--backfill":
        backfill = True
    elif a == "--list":
        list_only = True
    elif a.startswith("--claim="):
        claim = a.split("=", 1)[1]
    # normpath: the path is shown back to the user, so it is put in the
    # system's own form.  Without it Windows shows C:\Users\x/Documents/...
    elif a.startswith("--export="):
        export = os.path.normpath(os.path.expanduser(a.split("=", 1)[1]))
    elif a.startswith("--share="):
        share = os.path.normpath(os.path.expanduser(a.split("=", 1)[1]))
    elif a == "--sessions":
        sessions_mode = True
    elif a.startswith("--csv="):
        csv_out = os.path.normpath(os.path.expanduser(a.split("=", 1)[1]))
    else:
        starts.append(float(a))
if not now:
    now = datetime.now(timezone.utc).timestamp()

# --claim=<name>|<value>: a once-only alert (the 5H "runs out" notification,
# once per window) claimed across every open session.  Under the shared file
# lock: read claims.json, and if <name> already holds <value> another session
# sent it ("claimed": false); otherwise write it and this session sends it.
# The mod's own store has no way to check and write in one step, so two
# sessions could both see "not sent yet" and both notify.  Returns before
# any transcript is read: a few milliseconds.
if claim:
    name_, _, value_ = claim.partition("|")
    got_ = False
    if data_dir:
        os.makedirs(data_dir, exist_ok=True)
        cf = os.path.join(data_dir, "claims.json")
        with open(os.path.join(data_dir, "lock"), "a+") as lk:
            lock(lk)
            try:
                try:
                    with open(cf) as f:
                        held = json.load(f)
                except Exception:
                    held = {}
                if held.get(name_) != value_:
                    held[name_] = value_
                    tmp = f"{cf}.{os.getpid()}.tmp"
                    with open(tmp, "w") as f:
                        json.dump(held, f)
                    os.replace(tmp, cf)
                    got_ = True
            finally:
                unlock(lk)
    print(json.dumps({"claimed": got_}))
    sys.exit(0)

try:
    given = json.loads(sys.stdin.read() or "{}")
except Exception:
    given = {}
samples = given.get("samples") or []
ledger = given.get("ledger") or []

# The tick log file (one reading per line).  Read here without the lock: a
# reading appended a moment later only matters to the next scan.  Seeded once
# from the mod's store when the file does not exist yet.
SAMPLES_FILE = os.path.join(data_dir, "samples.jsonl") if data_dir else ""
LOCK_FILE = os.path.join(data_dir, "lock") if data_dir else ""


def read_log():
    out = []
    with open(SAMPLES_FILE) as f:
        for line in f:
            try:
                out.append(json.loads(line))
            except Exception:
                pass  # a half-written line from a crash: skip it
    return out


if SAMPLES_FILE and os.path.exists(SAMPLES_FILE):
    samples = read_log()

ROOT = os.path.join(CONFIG, "projects")
SPAN = {"five_hour": 5 * 3600, "seven_day": 7 * 86400}

# ---------------------------------------------------------------------------
# Weights.  List prices per model VERSION in $ per million tokens: input,
# output, cache write (1-hour kind), cache read.  Source: Anthropic's pricing
# page, platform.claude.com/docs/en/about-claude/pricing (checked 2026-12-26;
# Mythos added 2026-11-18: each version at its Fable twin's price).
# Versions of one family can differ a lot (Fable 5.2 is 20% cheaper than 5.1,
# Sonnet 5.5 reads cache at half Sonnet 5's price), so each call is priced on
# the exact version it ran on.
# Units: dollars divided by $2 (Sonnet 5.5 input), so 1 unit = 1 Sonnet input token.
# ---------------------------------------------------------------------------
PRICES = {
    ("mythos", "5.2"): (8, 40, 16, 0.20),
    ("mythos", "5.1"): (10, 50, 20, 0.25),
    ("mythos", "5"): (10, 50, 20, 1.00),
    ("fable", "5.2"): (8, 40, 16, 0.20),
    ("fable", "5.1"): (10, 50, 20, 0.25),
    ("fable", "5"): (10, 50, 20, 1.00),
    ("opus", "5.6"): (4, 20, 8, 0.20),
    ("opus", "5.5"): (4, 20, 8, 0.20),
    ("opus", "5"): (5, 25, 10, 0.50),
    ("opus", "4.8"): (5, 25, 10, 0.50),
    ("opus", "4.7"): (5, 25, 10, 0.50),
    ("opus", "4.6"): (5, 25, 10, 0.50),
    ("opus", "4.5"): (5, 25, 10, 0.50),
    ("opus", "4.1"): (15, 75, 30, 1.50),
    ("opus", "4"): (15, 75, 30, 1.50),
    ("sonnet", "5.6"): (2, 10, 4, 0.10),
    ("sonnet", "5.5"): (2, 10, 4, 0.10),
    ("sonnet", "5"): (2, 10, 4, 0.20),
    ("sonnet", "4.6"): (3, 15, 6, 0.30),
    ("sonnet", "4.5"): (3, 15, 6, 0.30),
    ("sonnet", "4"): (3, 15, 6, 0.30),
    ("haiku", "5.5"): (0.10, 0.50, 0.20, 0.01),
    ("haiku", "4.5"): (1, 5, 2, 0.10),
}
# Cache writes come in two lifetimes: the 1-hour kind (2x input, the column
# above) and the 5-minute kind (1.25x input).  Claude Code's main thread uses
# the 1-hour kind; subagents mostly the 5-minute kind.
WRITE_5M = 1.25
# Fast mode (usage.speed == "fast") costs this many times every price.
FAST = 2.0
# Priced by prompt length: a call whose prompt (input + cache write + cache
# read) is over the threshold pays every price times the multiplier.
LONG = {("haiku", "5.5"): (100_000, 5.0)}
# The version to assume when a model id names no known version, and for
# "what if this ran on Fable" before you have used that family yourself.
NEWEST = {"mythos": "5.2", "fable": "5.2", "opus": "5.6", "sonnet": "5.6", "haiku": "5.5"}
UNIT_DOLLARS = 2.0
MODELS = ["mythos", "fable", "opus", "sonnet", "haiku"]
# A fresh session that takes over through a handoff note does not start from
# the bare system prompt: it also reads the note and re-reads a few files.
# Assumed allowance, in tokens (see the manual: "fresh session").
HANDOFF_EXTRA = 15000
# Output tokens the old session spends writing the handoff note.
HANDOFF_NOTE_OUT = 3000


# A model id's family and version never change, and a scan asks for them
# hundreds of thousands of times (every call of 30 days, more than once):
# each id is worked out once.
@lru_cache(maxsize=None)
def key_of(model):
    m = (model or "").lower()
    # Mythos is priced per version (5, 5.1, 5.2).  A Mythos with no listed
    # price (Mythos Preview, a newer version) is left out and listed, like any
    # unknown model, never priced as Fable or as another version.
    if "mythos" in m:
        return "mythos" if ("mythos", ver_of(m)) in PRICES else ""
    # A known family on a version the price table does not list (a new one,
    # or an old id with no version) is left out and listed too: pricing it as
    # the newest version would be a guess.
    for fam in ("fable", "opus", "haiku", "sonnet"):
        if fam in m:
            return fam if (fam, ver_of(m)) in PRICES else ""
    return ""  # unknown: left unpriced (and listed), never guessed


# "claude-opus-5-5" -> "5.5", "claude-haiku-4-5-20251001" -> "4.5",
# "claude-opus-4-20250514" -> "4".  The negative lookahead stops a date
# suffix being read as a minor version.
VER_RE = re.compile(r"(?:fable|mythos|opus|sonnet|haiku)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)")


@lru_cache(maxsize=None)
def ver_of(model):
    m = VER_RE.search((model or "").lower())
    if not m:
        return ""
    return m.group(1) + ("." + m.group(2) if m.group(2) else "")


def price(fam, ver, prompt, fast=False):
    """Units per token for one call: input, output, cache write (1 hour),
    cache read, cache write (5 minutes)."""
    p = PRICES.get((fam, ver)) or PRICES[(fam, NEWEST[fam])]
    ver = ver if (fam, ver) in PRICES else NEWEST[fam]
    lim = LONG.get((fam, ver))
    big = (lim[1] if lim and prompt > lim[0] else 1.0) * (FAST if fast else 1.0)
    return [x / UNIT_DOLLARS * big for x in (*p, p[0] * WRITE_5M)]


def cost(c, ww):
    """One call's tokens times a weight vector (from price() or w())."""
    w5 = c.get("w5", 0)
    return c["i"] * ww[0] + c["o"] * ww[1] + (c["w"] - w5) * ww[2] + c["r"] * ww[3] + w5 * ww[4]


def ts(s):
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
    except Exception:
        return 0.0


# Fast mode right now, and on which family: set once the transcripts are read
# (the newest main-thread reply of this session).  Used by re-pricing only.
FAST_NOW, FAST_FAM = False, ""

# Starting weights: what a model counts for against Opus before this
# computer has measured it, and the figure its own measurement is pulled
# away from (see "Model multipliers" below).  1.0 = what list prices say,
# which is all Mana Pool knows on its own.  A value moves off 1.0 only by
# hand, on the evidence of many people's share files (tools/shares/README.md:
# 5 sources, and never more than 25% from the maintainer's own measurement).
# Opus is the ruler and stays 1.0; the rest must stay within 0.25 to 4, the
# range a measured weight is kept to.  A test checks both.
# shortcut: the fit still reports its source as "list" while a model is at
# its starting weight; give it a name of its own when a value here moves.
START = {"mythos": 1.0, "fable": 1.0, "opus": 1.0, "sonnet": 1.0, "haiku": 1.0}
# Fitted multipliers per token type (K) and per model (MM); 1.0 = list price.
K = [1.0, 1.0, 1.0, 1.0]
MM = dict(START)
# The version each family is re-priced on ("what if this ran on Opus"): the
# newest one you have actually used, filled in after the transcripts are read.
DEFAULT = dict(NEWEST)


def w(model_key, prompt, ver=None, fast=False):
    """Unit weight per token type for one call on model_key (model weight
    applied; token types at list, K = 1).  Both cache-write kinds take K[2]."""
    base = price(model_key, ver or DEFAULT[model_key], prompt, fast)
    return [base[i] * K[i if i < 4 else 2] * MM[model_key] for i in range(5)]


def units(c, model_key=None):
    """Work units of one call: as it ran (its own version), or re-priced on a
    family's current version (the one you are on now, else the one you used
    last).  Re-pricing applies within a family too: Haiku 4.5 turns forecast
    on Haiku 5.5 at Haiku 5.5's prices."""
    if model_key is None:
        ww = w(c["k"], c["p"], c["v"], c.get("fast", False))
    else:
        # Re-priced as a forecast: fast exactly when fast mode is on NOW (the
        # newest main reply ran fast) and on the family it is on (fast mode
        # belongs to the model it was turned on for).  One source for every
        # forecast, so after switching fast mode on or off the next turn
        # does not read double or half for a few turns.
        ww = w(model_key, c["p"], fast=FAST_NOW and model_key == FAST_FAM)
    return cost(c, ww)


def is_long(c):
    lim = LONG.get((c["k"], c["v"] if (c["k"], c["v"]) in PRICES else NEWEST[c["k"]]))
    return bool(lim and c["p"] > lim[0])


def list_units(c):
    """The same at plain list prices: the fixed yardstick of the ledger.
    It never changes when the fit does, so old and new rows stay comparable."""
    return cost(c, price(c["k"], c["v"], c["p"], c.get("fast", False)))


# ---------------------------------------------------------------------------
# CSV export: no transcript reading needed.
# ---------------------------------------------------------------------------
def et(epoch):
    """A time for the CSV, in the computer's own time zone (named, e.g. "PST")."""
    return datetime.fromtimestamp(epoch).astimezone().strftime("%Y-%m-%d %H:%M %Z")


if export:
    os.makedirs(os.path.dirname(export), exist_ok=True)
    cols = ["window", "start", "end", "models", "meter_pct", "work_units_list", "units_per_1pct",
            "raw_input", "raw_output", "raw_cache_write", "raw_cache_read", "raw_total",
            "elsewhere_pct", "last_reading", "weights", "recorded"]
    with open(export, "w", newline="") as f:
        wr = csv.writer(f)
        wr.writerow(cols)
        for r in sorted(ledger, key=lambda r: (r.get("kind", ""), r.get("start", 0))):
            t = r.get("tokens") or [0, 0, 0, 0]
            wr.writerow([
                "5H" if r.get("kind") == "five_hour" else "7D",
                et(r.get("start", 0)), et(r.get("end", 0)), " + ".join(r.get("models") or []),
                r.get("pct", 0), round(r.get("units", 0)), round(r.get("per1", 0)) if r.get("per1") else "",
                t[0], t[1], t[2], t[3], sum(t),
                r.get("outside", 0), et(r.get("seen", 0)) if r.get("seen") else "",
                r.get("weights", "list"), et(r.get("at", 0)) if r.get("at") else "",
            ])
    print(json.dumps({"exported": export, "rows": len(ledger)}))
    sys.exit(0)


# ---------------------------------------------------------------------------
# Rows to CSV (the History drill-down's Export).  The mod builds the rows (it
# knows the weights, the range and whether project names are hidden); this
# only writes them.  A cell that starts with = + - @ (or a tab or carriage
# return) gets a ' in front: a spreadsheet would otherwise run it as a
# formula, and a project folder can be named anything.
# ---------------------------------------------------------------------------
def safe_cell(v):
    if isinstance(v, bool) or v is None:
        return "" if v is None else str(v)
    if isinstance(v, (int, float)):
        return v
    v = str(v)
    return "'" + v if v[:1] in ("=", "+", "-", "@", "\t", "\r") else v


if csv_out:
    head = given.get("header") if isinstance(given.get("header"), list) else []
    body = [r for r in (given.get("rows") or []) if isinstance(r, list)]
    os.makedirs(os.path.dirname(csv_out), exist_ok=True)
    with open(csv_out, "w", newline="", encoding="utf-8") as f:
        wr = csv.writer(f)
        wr.writerow([safe_cell(h) for h in head])
        for r in body:
            wr.writerow([safe_cell(x) for x in r])
    print(json.dumps({"exported": csv_out, "rows": len(body)}))
    sys.exit(0)


# ---------------------------------------------------------------------------
# Share file (/manapool share): what a user may choose to post publicly.
# Built FIELD BY FIELD from an allowlist, never by copying a ledger row and
# deleting the private parts: a field added to the ledger later can't leak
# here by accident.  Every value is a number or a word this code makes
# itself.  Left out on purpose: every time of day (window start, end and
# reset times give away working hours and time zone), project names, paths,
# session and message ids, raw model ids (a custom or gateway model name can
# say who someone works for).
# ---------------------------------------------------------------------------
SHARE_FORMAT = 1
VERSION_RE = re.compile(r"^\d{1,4}(\.\d{1,4}){0,3}$")


def share_version(v):
    """A version string as given, only if it looks like one ("2.1.333")."""
    v = str(v or "")
    return v if VERSION_RE.match(v) else ""


def share_model(model_id):
    """A raw model id as a key from the price table ("opus-5.5"), plus
    "-fast" or "-long" for calls in fast mode or past the long-prompt tier.
    Never part of the raw id: anything not in the price table is "other"."""
    base = (model_id or "").split("#")[0]
    fam, ver = key_of(base), ver_of(base)
    key = f"{fam}-{ver}" if fam and (fam, ver) in PRICES else "other"
    if "#fast" in (model_id or ""):
        key += "-fast"
    if "#long" in (model_id or ""):
        key += "-long"
    return key


def share_int(x):
    """A whole, non-negative number (bools and junk count as 0)."""
    if isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x):
        return 0
    return max(0, int(round(x)))


def share_pts(x):
    """Meter points, 0 to 100, to one decimal."""
    if isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x):
        return 0
    v = round(min(100.0, max(0.0, float(x))), 1)
    return int(v) if v == int(v) else v


def share_rows(ledger_):
    """The allowlisted windows: finished 5-hour windows only, oldest first."""
    rows = [r for r in ledger_ if isinstance(r, dict) and r.get("kind") == "five_hour"
            and isinstance(r.get("start"), (int, float)) and not isinstance(r.get("start"), bool)]
    out_ = []
    for n, r in enumerate(sorted(rows, key=lambda r: r["start"]), 1):
        # The ISO week (UTC) the window started in: enough to see a limit
        # change over time, without the day or the hour.
        y, wk, _ = datetime.fromtimestamp(r["start"], timezone.utc).isocalendar()
        models = {}
        bm = r.get("byModel")
        for mid, t in (bm.items() if isinstance(bm, dict) else []):
            if not isinstance(t, list):
                continue
            t = [share_int(v) for v in t] + [0] * 5
            # ledger: [input, output, cache write (all), cache read, of the writes 5-minute]
            # share:  [input, output, write 1-hour, write 5-minute, read]
            w5 = min(t[4], t[2])
            row = [t[0], t[1], t[2] - w5, w5, t[3]]
            k = share_model(mid)
            models[k] = [a + b for a, b in zip(models.get(k, [0] * 5), row)]
        out_.append({
            "week": f"{y}-W{wk:02d}", "n": n,
            "pct": share_pts(r.get("pct")), "elsewhere": share_pts(r.get("outside")),
            "readings": share_int(r.get("readings")),
            "rule": share_int(r.get("rule")), "orule": share_int(r.get("orule")),
            "models": dict(sorted(models.items())),
        })
    return out_


if share:
    # stdin was read above (`given`): the ledger, plus "meta" from the mod
    led = ledger if isinstance(ledger, list) else []
    meta = given.get("meta") if isinstance(given, dict) and isinstance(given.get("meta"), dict) else {}
    wins_ = share_rows(led)
    if not wins_:
        print(json.dumps({"shared": "", "windows": 0}))
        sys.exit(0)
    # This user's measured model weights (derived from the windows below, so
    # they add no new information; they save a refit).  Known families only.
    mm = meta.get("weights") if isinstance(meta.get("weights"), dict) else {}
    weights = {}
    for fam in sorted(NEWEST):
        x = mm.get(fam)
        if isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) and 0.1 <= x <= 10:
            weights[fam] = round(float(x), 3)
    head = {"format": SHARE_FORMAT, "manapool": share_version(meta.get("manapool")),
            "claudeCode": share_version(meta.get("claudeCode")), "weights": weights, "windows": len(wins_)}
    # One window per line, so the file reads top to bottom before it's shared.
    lines = ["{"] + [f"  {json.dumps(k)}: {json.dumps(v)}," for k, v in head.items()] + ['  "data": [']
    lines += [f"    {json.dumps(w)}{',' if i < len(wins_) - 1 else ''}" for i, w in enumerate(wins_)]
    lines += ["  ]", "}"]
    os.makedirs(os.path.dirname(share) or ".", exist_ok=True)
    tmp = share + ".tmp"
    with open(tmp, "w", newline="\n") as f:
        f.write("\n".join(lines) + "\n")
    os.replace(tmp, share)
    print(json.dumps({"shared": share, "windows": len(wins_), "first": wins_[0]["week"], "last": wins_[-1]["week"]}))
    sys.exit(0)

def clean(lst):
    """A window's percent only goes up, except where a limit reset was used:
    a reading marked "rs" (reset seen, see RESET_DROP) starts the window's
    count again from its own percent.  Any other lower reading is stale
    (another open session that has not heard of the newer figure)."""
    top, out = {}, []
    for s in sorted(lst, key=lambda s: s.get("at", 0)):
        k = (s.get("kind"), s.get("resetsAt") or "")
        if s.get("rs") is None and s.get("pct", -1) <= top.get(k, -1):
            continue
        top[k] = s["pct"]
        out.append(s)
    return out


samples = clean(samples)
# A used limit reset (claude.ai Settings > Usage, "Reset for free") gives the
# window back some or all of its percent while resetsAt stays the same.  The
# meter then no longer says how much work the window held, so a window with
# a reset is left out of everything that measures (ledger, weight fits,
# elsewhere, the limit check, the 5H rate): `samples` below holds only the
# windows without one.  The band still draws every reading: see the log
# write near the end, which sends them all back.
RESET_DROP = 1.0  # points: a fresh reading at least this far under the window's top is a used reset
RESET_WINS = {(s.get("kind"), s.get("resetsAt")) for s in samples if s.get("rs") is not None}
samples = [s for s in samples if (s.get("kind"), s.get("resetsAt")) not in RESET_WINS]


def cut(s):
    """The moment a reading covers work up to.  Readings saved before
    2026-11-09 were rounded down to the whole second (they carry no "ts"
    mark), so a reply in that same second may be missing: for those, count to
    the end of the second.  Marked readings are exact, even at .000."""
    at = s.get("at", 0)
    return at + 1 if not s.get("ts") and float(at).is_integer() else at


def win_bounds(kind, resets_at):
    end = ts(resets_at) if resets_at else 0
    return (end - SPAN[kind], end) if end else (0, 0)


# Windows that have ended and are not in the ledger yet (only those whose
# transcripts are still on disk: Claude Code keeps about 30 days).
# Rows from older rules counted work past the last
# reading, so they can read too high.  They are rebuilt below while their
# transcripts and readings are still on disk, and left out of the limit check
# otherwise.
# 4: 5-minute cache writes priced apart (rule-3 rows priced every write as
#    the 1-hour kind, so the same work read up to 37.5% bigger)
# 3: exact reading times; 2 had the whole-second cutoff
# The History pane applies the same filter (numbers.ts LEDGER_RULE: keep equal).
RULE = 4
# The rule a row's "outside" (elsewhere) count was made under.  A row from an
# older one is rebuilt while its readings and transcripts are on disk, and
# kept as it is otherwise (unlike RULE, an old count does not drop the row).
# 2: 0.7.1: window start counts as a reading, 1-point rounding ticks left
#    out, weighed by the work here
# 3: 0.7.7: a call already running at a reading counts towards it (LONGEST)
ORULE = 3
# A row is also redone when the log holds a higher reading for its window
# than the row used (a session saved its reading after another session had
# already closed the window).
top_pct = {}
for s in samples:
    k = (s.get("kind"), s.get("resetsAt"))
    top_pct[k] = max(top_pct.get(k, -1), s.get("pct", -1))
done = {(r.get("kind"), r.get("resetsAt")) for r in ledger
        if (r.get("rule") or 0) >= RULE and (r.get("orule") or 1) >= ORULE
        and (r.get("pct") or 0) >= top_pct.get((r.get("kind"), r.get("resetsAt")), -1)}
closing = {}
for s in samples:
    k = (s.get("kind"), s.get("resetsAt"))
    if k[0] not in SPAN or not k[1] or k in done:
        continue
    st, en = win_bounds(*k)
    if en and en <= now and st >= now - 29 * 86400:
        closing[k] = (st, en)

# How far back to read: the oldest window asked for, every closing window,
# and every saved tick (for the weight fit).
oldest = min([*starts, *(b[0] for b in closing.values()), now - 3600] or [now])
for s in samples:
    if s.get("kind") == "five_hour" and s.get("resetsAt"):
        oldest = min(oldest, win_bounds("five_hour", s["resetsAt"])[0])
oldest = max(oldest, now - 29 * 86400)

# ---------------------------------------------------------------------------
# Read the transcripts, incrementally.
#
# Claude Code only ever appends to a transcript.  So for each file the scanner
# keeps (in scan-cache.json, next to the tick log) what it already pulled out
# of it, plus its size, modified time, how far it has read (a byte offset) and
# a fingerprint of its first bytes.  On the next scan an unchanged file is not
# opened at all, a grown one is read only from the offset, and one that shrank
# or whose start changed is read again from the beginning.  Only complete
# lines are consumed, so a line still being written is picked up next time.
# Without a data folder (tests, --export) it simply reads everything.
# ---------------------------------------------------------------------------
CACHE_FILE = os.path.join(data_dir, "scan-cache.json") if data_dir else ""
CACHE_V = 10  # bump when the record layout below changes: forces a full re-read (4: start-up parts, context split; 5: advisor calls; 6: a reply's context, thinking; 7: unreadable replies; 8: the session each record names; 9: voice calls; 10: replies that were dropped, see lines_of)
HEAD = 4096   # bytes fingerprinted at the start of each file


def log_paths():
    """Every transcript, each file once.  A project folder can have a second
    name (a link to it), and glob follows links, so its logs turn up under
    both.  A reply counts once either way (it is kept by its message id), but
    anything counted per log doubled: subagent logs, turns, cache misses.
    Of a file's names, the one that goes through no link is used: a session's
    id and a subagent's place are read from the path.  A file that only links
    lead to keeps the first name found."""
    real_root, real_dir, found = os.path.realpath(ROOT), {}, {}
    for path in glob.glob(os.path.join(glob.escape(ROOT), "**", "*.jsonl"), recursive=True):
        folder, name = os.path.split(path)
        if folder not in real_dir:  # once per folder: resolving every file costs more
            real_dir[folder] = os.path.realpath(folder)
        real = os.path.realpath(path) if os.path.islink(path) else os.path.join(real_dir[folder], name)
        if real not in found or real == real_root + path[len(ROOT):]:
            found[real] = path
    return list(found.values())


def lines_of(raw):
    """A transcript's records, one per line.  Only a line feed ends one:
    splitlines() also cuts at characters JSON leaves as they are inside a
    text (U+2028, U+2029, U+0085), which broke that record in two and lost
    the reply it held."""
    return raw.decode("utf-8", errors="ignore").split("\n")


CWD_RE = re.compile(r'"cwd":"((?:[^"\\]|\\.)*)"')


def head_hash(fh, n):
    fh.seek(0)
    return hashlib.sha1(fh.read(n)).hexdigest()


# ---------------------------------------------------------------------------
# Start-up load: what a session sends before any work, split by part.
# The first request of every log is logged once as an "api-request-shape"
# record (its system prompt and tool definitions), followed by the first
# message's attachments (CLAUDE.md files, the skill list, MCP server
# instructions).  The first reply then reports the exact token count of all
# of it (input + cache write + cache read).  Each part gets its share of that
# count by its share of the bytes, so the parts add up to a measured number.
# Only names and sizes are kept, never any text: a part is "sys", "tools",
# "skills", "other", "md:<CLAUDE.md type>" or "mcp:<server>".
# The shape record is undocumented: a log without one simply has no parts
# (shape 0), and the feature shows the total alone.
# ---------------------------------------------------------------------------
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-")


def mcp_label(server, tools):
    """A tool server's name as shown.  claude.ai connectors are logged by an
    ID only, so one is named after the word most of its tools start with
    (firecrawl_search, firecrawl_scrape -> Firecrawl)."""
    if not UUID_RE.match(server.lower()):
        return server.replace("_", " ")
    words = {}
    for t in tools:
        if "_" in t:
            w0 = t.split("_")[0]
            words[w0] = words.get(w0, 0) + 1
    if words:
        best = max(words, key=words.get)
        if words[best] >= 2:
            return best.capitalize()
    # shortcut: no shared word (batch, guide, update); named by its ID.  Upgrade
    # if Claude Code ever logs a connector's display name.
    return "Connector " + server[:4]


def su_add(su, key, n):
    su["b"][key] = su["b"].get(key, 0) + n


def su_tool(su, name, n):
    """A tool definition's bytes: its MCP server's part, or the built-in tools."""
    if name.startswith("mcp__") and name.count("__") >= 2:
        server, short = name[5:].split("__", 1)
        su_add(su, "mcp:" + server, n)
        lst = su["names"].setdefault(server, [])
        if len(lst) < 12:
            lst.append(short)
    else:
        su_add(su, "tools", n)


def su_done(su):
    """Name each MCP server once the start-up is complete, then drop the tool
    names (they are only needed for that)."""
    for key in su["b"]:
        if key.startswith("mcp:"):
            server = key[4:]
            su["lab"][server] = mcp_label(server, su["names"].get(server, []))
    su["names"] = {}


def jlen(v):
    """Bytes of a value as JSON: the yardstick for a part's share."""
    return len(json.dumps(v, ensure_ascii=False, separators=(",", ":")))


def parse(lines, prev=None):
    """Pull out only what the scanner needs (never any text):
    calls:   [time, model id, input, output, cache write, of which 5-minute,
              cache read, sidechain 0/1, stop reason, message id, fast 0/1,
              context: the prompt of the reply's last pass (see below),
              thinking: the part of output that was thinking,
              session: which of sids the reply's record names (-1: none)]
    prompts: times of your own messages
    psid:    for each of prompts, which of sids its record names (-1: none)
    sids:    the session ids this log's records name (each record's own
             "sessionId"), in the order first seen.  A forked or resumed
             session's log repeats its parent's records, and most of those
             still name the parent: that is how a copied reply gets back to
             the session it ran in (see whose_of).  Kept once per log, with a
             small number per record, so the cache does not grow by an id
             per reply.
    compact: [time, tokens before, trigger] of each compaction
    cwd:     the folder the session runs in (first one seen): its project
    su:      start-up load (see above): {b: bytes per part, lab: MCP server
             names, tok: the first reply's prompt tokens (0 until it comes),
             t: its time, shape: 1 if the shape record was seen}
    cx:      [conversation bytes, tool result bytes] since the last
             compaction: how the context past the start-up splits
    adv:     advisor calls: [time, model id, input, output, cache write,
             of which 5-minute, cache read, key].  The advisor (a stronger
             model the session consults) is logged only inside the reply's
             usage.iterations, and the reply's own totals leave it out.
    vc:      voice calls: which of sids each voice-call record names (-1:
             none), each once.  When a voice call runs beside a session,
             the app logs what is said on it into the session's log as
             system records (subtype "voice_call_talk").  Only that a call
             ran is kept, never what was said.  The voice assistant's own
             replies are not in the log, so their tokens can't be counted.
    bad:     replies whose line is not valid JSON, so their tokens are left
             out.  Only complete lines get here (the caller stops at the last
             newline), so a reply still being written is never one of them.
    prev: the file's record so far, when reading on from where the last scan
    stopped (su, cx, sids and vc carry on from it)."""
    prev = prev or {}
    su = prev.get("su") or {"b": {}, "lab": {}, "names": {}, "tok": 0, "t": 0, "shape": 0}
    su = {**su, "b": dict(su["b"]), "lab": dict(su["lab"]), "names": {k: list(v) for k, v in su.get("names", {}).items()}}
    cx = list(prev.get("cx") or [0, 0])
    sids = list(prev.get("sids") or [])
    vc = list(prev.get("vc") or [])
    rec = {"calls": [], "prompts": [], "psid": [], "compact": [], "cwd": "", "su": su, "cx": cx, "adv": [], "bad": 0, "sids": sids, "vc": vc}

    def named(d):
        """Where the session a record names sits in sids (added when it is
        new), or -1 when the record names none."""
        s_ = d.get("sessionId")
        if not isinstance(s_, str) or not s_:
            return -1
        if s_ not in sids:
            sids.append(s_)
        return sids.index(s_)

    # A line is picked out by a word in it, which is fast, but the same word can
    # stand in a reply (a tool call whose input is a log record, say).  So each
    # kind below also checks what the record says it is, and a reply goes on
    # to be counted.  A damaged line is taken for what it looks like.
    for line in lines:
        if not rec["cwd"] and '"cwd":"' in line:
            m_ = CWD_RE.search(line)
            if m_:
                try:
                    rec["cwd"] = json.loads('"' + m_.group(1) + '"')
                except Exception:
                    pass
        if '"compact_boundary"' in line:
            try:
                d = json.loads(line)
                if d.get("subtype") == "compact_boundary":
                    md = d.get("compactMetadata") or {}
                    rec["compact"].append([ts(d.get("timestamp", "")), md.get("preTokens") or 0, md.get("trigger") or ""])
                    cx[0] = cx[1] = 0  # the conversation was replaced by its summary
                    continue
            except Exception:
                continue
        if '"voice_call_talk"' in line:
            # A voice call ran beside this session (see vc above).  Only a
            # record that really is one is skipped: a reply or a tool result
            # that merely mentions the word still counts below.
            try:
                d = json.loads(line)
            except Exception:
                d = {}
            if d.get("type") == "system" and d.get("subtype") == "voice_call_talk":
                n_ = named(d)
                if n_ not in vc:
                    vc.append(n_)
                continue
        if not su["tok"]:
            # Still before the first reply: this is the start-up being sent.
            if '"api-request-shape"' in line:
                try:
                    d = json.loads(line)
                    if d.get("type") == "api-request-shape":
                        if not su["shape"]:
                            shp = d.get("shape") or {}
                            su_add(su, "sys", jlen(shp.get("system") or []))
                            for t in shp.get("tools") or []:
                                if isinstance(t, dict) and not t.get("defer_loading"):
                                    su_tool(su, str(t.get("name") or ""), jlen(t))
                            su["shape"] = 1
                        continue
                except Exception:
                    continue
            if '"attachment"' in line:
                try:
                    d = json.loads(line)
                except Exception:
                    d = {}
                a = d.get("attachment") if d.get("type") == "attachment" else None
                if isinstance(a, dict):
                    at = a.get("type")
                    if at == "instructions":
                        for f_ in a.get("files") or []:
                            su_add(su, "md:" + str(f_.get("type") or "Other"), len(f_.get("content") or ""))
                    elif at == "skill_listing":
                        su_add(su, "skills", len(a.get("content") or ""))
                    elif at == "mcp_instructions_delta":
                        for nm, blk in zip(a.get("addedNames") or [], a.get("addedBlocks") or []):
                            su_add(su, "mcp:" + str(nm), len(blk or ""))
                    elif at == "deferred_tools_delta":
                        # the names of tools loaded on demand: listed in full, sent by name
                        for nm, ln in zip(a.get("addedNames") or [], a.get("addedLines") or []):
                            su_tool(su, str(nm), len(ln or ""))
                    elif at == "prompt_snapshot":
                        pass  # a copy of the system prompt, already counted from the shape record
                    else:
                        su_add(su, "other", jlen(a))
                    continue
        if '"type":"user"' in line:
            try:
                d = json.loads(line)
                if d.get("type") == "user":
                    side_ = d.get("isSidechain")
                    c = (d.get("message") or {}).get("content")
                    if '"tool_result"' in line:
                        # A tool's output, sent back to the model: the context's tool results.
                        if not side_:
                            cx[1] += jlen(c)
                        continue
                    # Your own message (not a tool result, not a system note, not a summary)
                    if side_:
                        continue
                    if d.get("isCompactSummary"):
                        cx[0] += jlen(c)
                        continue
                    if d.get("isMeta"):
                        continue
                    if not su["tok"]:
                        su_add(su, "other", jlen(c))
                    cx[0] += jlen(c)
                    if isinstance(c, str) or (isinstance(c, list) and any(isinstance(x, dict) and x.get("type") == "text" for x in c)):
                        rec["prompts"].append(ts(d.get("timestamp", "")))
                        rec["psid"].append(named(d))
                    continue
            except Exception:
                continue
        if '"usage"' not in line or '"assistant"' not in line:
            continue
        try:
            d = json.loads(line)
        except Exception:
            # A damaged reply: its tokens can't be read, so count it, and Data
            # status says how many were left out instead of the totals quietly
            # reading low.
            rec["bad"] += 1
            continue
        m = d.get("message") or {}
        u = m.get("usage")
        if d.get("type") != "assistant" or not u or m.get("model") == "<synthetic>":
            continue
        cc = u.get("cache_creation") or {}
        i_, w_, r_ = u.get("input_tokens", 0) or 0, u.get("cache_creation_input_tokens", 0) or 0, u.get("cache_read_input_tokens", 0) or 0
        # The prompt the reply was answered from.  A reply that consulted the
        # advisor runs as passes (model, advisor, model again), and its usage
        # adds the model's passes up: right for the bill, about double for the
        # context.  The context is the last pass's prompt.
        px = i_ + w_ + r_
        it_ = u.get("iterations")
        passes = [x for x in it_ if isinstance(x, dict) and x.get("type") == "message"] if isinstance(it_, list) else []
        if len(passes) > 1:
            last = passes[-1]
            px = (last.get("input_tokens", 0) or 0) + (last.get("cache_creation_input_tokens", 0) or 0) + (last.get("cache_read_input_tokens", 0) or 0)
        if not su["tok"] and px > 0:
            # The first reply: its prompt is exactly the start-up load.
            su["tok"], su["t"] = px, ts(d.get("timestamp", ""))
            su_done(su)
        if not d.get("isSidechain"):
            cx[0] += jlen(m.get("content"))
        rec["calls"].append([ts(d.get("timestamp", "")), m.get("model") or "?",
                             i_, u.get("output_tokens", 0) or 0,
                             w_, cc.get("ephemeral_5m_input_tokens", 0) or 0,
                             r_, 1 if d.get("isSidechain") else 0,
                             m.get("stop_reason"), m.get("id") or d.get("uuid"), 1 if u.get("speed") == "fast" else 0, px,
                             (u.get("output_tokens_details") or {}).get("thinking_tokens", 0) or 0, named(d)])
        if isinstance(it_, list):
            for n_, x in enumerate(it_):
                if isinstance(x, dict) and x.get("type") == "advisor_message":
                    xc = x.get("cache_creation") or {}
                    # Keyed by reply and position: a reply logged twice (streamed
                    # in parts, or copied into a fork) counts once.
                    rec["adv"].append([ts(d.get("timestamp", "")), x.get("model") or "?",
                                       x.get("input_tokens", 0) or 0, x.get("output_tokens", 0) or 0,
                                       x.get("cache_creation_input_tokens", 0) or 0, xc.get("ephemeral_5m_input_tokens", 0) or 0,
                                       x.get("cache_read_input_tokens", 0) or 0, f"{m.get('id') or d.get('uuid')}:{n_}"])
    return rec


# Why a session costs more: constants and helpers shared by the normal scan
# (the band) and --sessions (the History drill-down).  See "Why a session
# costs more" further down.
WHY_N = 30    # sessions the usual is taken from: the newest 30 ...
WHY_DAYS = 30  # ... of the last 30 days (its own reach: a scan's windows can start minutes ago)
WHY_MIN = 5   # fewer than this: no usual yet (the band says Learning)
RECACHE_MIN = 10000  # a re-cache: a later reply that wrote half or more of a prompt this big again
PART_NAMES = {"sys": "System prompt", "tools": "Built-in tools", "skills": "Skill list", "other": "Other"}
MD_NAMES = {"User": "CLAUDE.md (user)", "Project": "CLAUDE.md (project)", "Local": "CLAUDE.md (local)", "AutoMem": "Memory"}


def su_parts(su):
    """A log's start-up parts in tokens, {part: tokens}: the first reply's
    exact count split by each part's share of the bytes.  Empty when the log
    has no shape record (the feature's data source is missing)."""
    tot = sum((su or {}).get("b", {}).values())
    if not su or not su.get("tok") or not su.get("shape") or tot <= 0:
        return {}
    return {k: su["tok"] * b / tot for k, b in su["b"].items()}


def part_name(key, labs):
    if key in PART_NAMES:
        return PART_NAMES[key]
    if key.startswith("md:"):
        return MD_NAMES.get(key[3:], "CLAUDE.md (" + key[3:].lower() + ")")
    if key.startswith("mcp:"):
        return (labs.get(key[4:]) or mcp_label(key[4:], [])) + " MCP"
    return key


def optional_part(key):
    """A part you choose: an MCP server, a CLAUDE.md file, the skill list."""
    return key == "skills" or key.startswith("md:") or key.startswith("mcp:")


def recached(c):
    """Whether a reply wrote most of its prompt again: the cache had expired
    or been lost, so the whole context was paid again.  (Not asked of a
    session's first reply, which always does.)"""
    return c["p"] >= RECACHE_MIN and c["w"] >= 0.5 * c["p"]


def recaches_of(main_):
    """A session's cache misses: its replies after the first that were
    recached.  main_: one entry per reply, in time order."""
    return sum(1 for c in main_[1:] if recached(c))



# ---------------------------------------------------------------------------
# Daily history (the History pane).  One bucket per local calendar day:
#   m: work units per model (list prices, the ledger's fixed yardstick)
#   p: work units per project (the folder a session ran in)
#   h: work units per hour of the day (24 numbers)
#   r: the part of those units spent re-reading the conversation (cache reads)
#   n: model calls
#   e: elsewhere, in list units: meter movement with no local work behind it
#      (see elsewhere_ticks).  Absent on days with none, and on days before
#      the field existed.
#   x: on the day the clocks go back, [the hour that happens twice, the work
#      of its second pass].  h[that hour] holds both passes (the Hours chart
#      reads clock hours); x lets the History pane place the second pass an
#      hour later.  [hour, 0] when there was none.  Absent on other days.
#   z: the day's UTC offset in minutes (its local midnight's) when it was
#      built.  A day built under another offset (the computer's time zone
#      changed) holds other hours, so it is rebuilt whatever the transcripts
#      hold.  Absent on days kept before 0.11.2.
# Kept in <data folder>/history.json.  Days the normal scan reaches are rebuilt
# on every scan (it sees every call of those days); older days stay as they
# were, so the file is the only place their history survives once Claude Code
# deletes old transcripts.  That holds inside the scan's reach too: a rebuilt
# day takes the stored one's place only while the transcripts still hold the
# day (hist_merge, day_held).  A day whose transcripts were deleted, moved or
# could not be read keeps what the file has.  Before 0.11.2 such a day was
# rebuilt from whatever was left, down to nothing.  Numbers and project
# folder names, never conversation text.
# ---------------------------------------------------------------------------
HIST_FILE = os.path.join(data_dir, "history.json") if data_dir else ""
HIST_V = 1
HIST_KEEP = 400   # days kept in the file
HIST_SEND = 92    # days sent to the mod (the 90-day view plus slack)
HOME = os.path.expanduser("~")


def proj_of(cwd):
    """A project's name: the folder a session ran in.  A worktree counts as
    the repository it belongs to; the home folder itself is "Home"."""
    if not cwd:
        return "?"
    cwd = cwd.split(f"{os.sep}.claude{os.sep}worktrees{os.sep}")[0].rstrip(os.sep)
    if cwd == HOME.rstrip(os.sep):
        return "Home"
    return os.path.basename(cwd) or "?"


def session_projects(logs_):
    """{session: its project} from (session, is a subagent's log, folder) of
    each log: the folder the session's own log ran in, or a subagent's when
    that is all there is.  A subagent can work in another folder (a worktree,
    a second repository); its work still belongs to the project it was run
    for, as the session list files it."""
    out_ = {}
    for sid, _sub, cwd in sorted(logs_, key=lambda x: x[1]):  # own logs first
        if sid not in out_ and cwd:
            out_[sid] = proj_of(cwd)
    return out_


def show_of(model):
    """The model's name in the History pane (its own colour per name)."""
    m = (model or "").lower()
    return "mythos" if "mythos" in m else (key_of(m) or "other")


def day_of(t):
    """Local calendar day and hour of an epoch time."""
    d = datetime.fromtimestamp(t)
    return d.strftime("%Y-%m-%d"), d.hour


def day_start(t):
    """Epoch of the first local midnight at or after t.  The next midnight is
    found by stepping the calendar date, not by adding 24 hours: a day with a
    daylight-saving change is 23 or 25 hours long."""
    d = datetime.fromtimestamp(t)
    mid = d.replace(hour=0, minute=0, second=0, microsecond=0)
    if mid.timestamp() >= t:
        return mid.timestamp()
    return datetime.combine(mid.date() + timedelta(days=1), mid.time()).timestamp()


def fallback_hour(k):
    """The clock hour that happens twice on day k (YYYY-MM-DD, local) because
    the clocks go back (1 for 1 AM in New York), or None on any other day.
    datetime marks the second pass of that hour with fold=1."""
    d0 = datetime.strptime(k, "%Y-%m-%d")
    t0, t1 = d0.timestamp(), (d0 + timedelta(days=1)).timestamp()
    if t1 - t0 <= 86400:
        return None
    for t in range(int(t0), int(t1), 1800):  # half hours: some zones go back 30 minutes
        d = datetime.fromtimestamp(t)
        if d.fold:
            return d.hour
    return None


def fold_missing(days):
    """Stored days the clocks went back on, with work in the repeated hour but
    no x yet (kept before x existed).  The backfill fills them in once."""
    out = []
    for k, b in days.items():
        if "x" not in b:
            fh = fallback_hour(k)
            if fh is not None and (b.get("h") or [0] * 24)[fh] > 0:
                out.append(k)
    return out


def roll(calls_):
    """Daily buckets from priced calls (each a dict as built below)."""
    days = {}
    for c in calls_:
        k, hr = day_of(c["t"])
        b = days.setdefault(k, {"m": {}, "p": {}, "h": [0.0] * 24, "r": 0.0, "n": 0})
        pr = price(c["k"], c["v"], c["p"], c.get("fast", False))
        lu = cost(c, pr)
        name = show_of(c["model"])
        b["m"][name] = b["m"].get(name, 0.0) + lu
        b["p"][c["proj"]] = b["p"].get(c["proj"], 0.0) + lu
        b["h"][hr] += lu
        # the second pass of the hour the clocks go back (see x above)
        if datetime.fromtimestamp(c["t"]).fold:
            b.setdefault("x", [hr, 0.0])[1] += lu
        b["r"] += c["r"] * pr[3]
        b["n"] += 1
    for k, b in days.items():
        b["m"] = {k: round(v) for k, v in b["m"].items()}
        b["p"] = {k: round(v) for k, v in b["p"].items()}
        b["h"] = [round(x) for x in b["h"]]
        b["r"] = round(b["r"])
        fh = fallback_hour(k)
        if fh is not None:
            b["x"] = [fh, round(b.get("x", [fh, 0])[1])]
    return days


def median(a):
    a = sorted(a)
    if not a:
        return 0.0
    n = len(a)
    return a[n // 2] if n % 2 else (a[n // 2 - 1] + a[n // 2]) / 2


def quantile(a, q):
    """The value q of the way up a sorted list (0.75: the upper quartile),
    between neighbours where it falls between two (as history.ts quant)."""
    a = sorted(a)
    if not a:
        return 0.0
    i = (len(a) - 1) * q
    lo, hi = int(math.floor(i)), int(math.ceil(i))
    return a[lo] + (a[hi] - a[lo]) * (i - lo)


def sid_of(path):
    """A transcript's session id: its file name, or for a subagent's log the
    session folder it sits in.  A subagent's log is anywhere under
    <session>/subagents/: directly in it, or deeper (a workflow's agents are
    in <session>/subagents/workflows/<run>/).  Before 0.11.2 only the first
    kind was matched, so each workflow agent counted as a session of its own
    and the session that ran them looked small."""
    parts = os.path.normpath(path).split(os.sep)
    # Measured from the logs' own folder (<project>/<session>/subagents/...),
    # so a folder named "subagents" above it (in the home or config path)
    # is never taken for one.
    try:
        rel = os.path.relpath(path, ROOT).split(os.sep)
    except ValueError:  # Windows: a path on another drive
        rel = []
    if len(rel) >= 4 and rel[0] != os.pardir and rel[2] == "subagents":
        return rel[1]
    return os.path.splitext(parts[-1])[0]


# Whose reply it is.  A forked or resumed session's log starts with a copy of
# its parent's log, so the same reply (and the same message of yours) is in
# both logs, with the same time.  It must count once, for one session.
#   - Each record says which session it was written in (its "sessionId"),
#     and most copies keep the parent's.  A copied reply then goes back to
#     the session it ran in, as long as that session still has a log among
#     the ones being read.
#   - A record that names no session, or names one whose logs are gone,
#     counts for the log it was found in.
#   - Where the copies of one reply still point at different sessions (in
#     some logs every copy names the log it sits in, not the parent), the
#     session that began first has it (ties: the lower id).
# Before 0.11.2 only the last rule existed.  A copy begins when its parent
# did, so every copied reply was a tie, and the session with the lower id
# took the whole shared history: a big session could end up split between
# itself and its forks, or swallowed by one of them.
def whose_of(sids, n, own, logged):
    """The session one logged record counts for: the one it names (sids[n])
    when that session has a log (logged), else the log's own session (own)."""
    said = sids[n] if isinstance(n, int) and 0 <= n < len(sids) else ""
    return said if said and said in logged else own


def prompt_owners(e, own, logged):
    """[time, session] for each of a log's own messages (see whose_of)."""
    sids, ps = e.get("sids") or [], e.get("psid") or []
    return [(t, whose_of(sids, ps[n] if n < len(ps) else -1, own, logged)) for n, t in enumerate(e.get("prompts") or [])]


# Trends (the History pane's Start-up load, Per turn and Main causes charts).
# Each day bucket also keeps, once a scan or the backfill has looked at it:
#   tv: the trend rule the day was looked at under (TREND_V).  A day without
#       it, or under an older rule, gets its trends from the backfill.
#       2 (0.11.2): a workflow's agents count in the session that ran them.
#       3 (0.11.3): a log a link leads to as well counts once (log_paths).
#       4 (0.11.3): a session's first reply is no cache miss however long it
#       streams; the day's projects (p) are refiled under each session's own.
#   w:  one row per session that worked that day: [first 8 characters of its
#       id, work units, turns, start-up tokens, largest context, cache
#       misses, subagent logs, tool results' share of the context (0 to 1),
#       thinking's share of the work (0 to 1)].  The usual, the usual range
#       and each session's cause are worked out in the pane (history.ts) over
#       the range on screen, with the band's rule (numbers.ts causesOf).
#   su: [median start-up, of which optional parts (None: parts not logged),
#       sessions] of the sessions that began that day
#   sp: {optional part name: median tokens} for those sessions (MCP server
#       names, CLAUDE.md kinds and the skill list, 1k tokens or more)
# The rows of a day add up to its work (m): both come from the same calls.
TREND_KEYS = ("tv", "w", "su", "sp")
TREND_V = 4
SP_MIN = 1000


def trend_days(calls_, prompts_, metas):
    """Trend fields per day from priced calls (dicts with t, sid, side, p, w,
    o, th and the price fields), your messages ({time: session}) and each
    session's logs ({sid: {"su": start-up record, "cx": context split,
    "subs": subagent logs}})."""
    rows = {}
    first_t = {sid: (m.get("su") or {}).get("t") or 0 for sid, m in metas.items()}
    for c in sorted(calls_, key=lambda c: c["t"]):
        sid = c.get("sid") or "?"
        k, _hr = day_of(c["t"])
        x = rows.setdefault((k, sid), {"u": 0.0, "th": 0.0, "n": 0, "pk": 0, "rc": 0})
        pr = price(c["k"], c["v"], c["p"], c.get("fast", False))
        x["u"] += cost(c, pr)
        x["th"] += min(c.get("th", 0), c["o"]) * pr[1]
        if not c.get("side"):
            x["pk"] = max(x["pk"], c["p"])
            # A cache miss: a reply after the session's first that wrote most
            # of its prompt again.  The first reply is told by its time, so a
            # session's first reply of a later day still counts: the time its
            # first part was logged (t0), as it can stream for many seconds.
            ft = first_t.get(sid) or 0
            if ft and c["t0"] > ft + 1 and recached(c):
                x["rc"] += 1
    for t, sid in prompts_.items():
        x = rows.get((day_of(t)[0], sid))
        if x:
            x["n"] += 1  # a message with no reply that day has no row to count in
    out = {}
    for (k, sid), x in sorted(rows.items()):
        if x["u"] <= 0:
            continue
        m = metas.get(sid) or {}
        cv_b, tr_b = m.get("cx") or [0, 0]
        b = out.setdefault(k, {"tv": TREND_V, "w": []})
        b["w"].append([sid[:8], round(x["u"]), x["n"], (m.get("su") or {}).get("tok") or 0, x["pk"], x["rc"],
                       m.get("subs", 0), round(tr_b / (cv_b + tr_b), 2) if cv_b + tr_b > 0 else 0,
                       round(x["th"] / x["u"], 3)])
    # Start-up: the sessions that began each day.
    by_day = {}
    for sid, m in metas.items():
        su = m.get("su") or {}
        if su.get("tok") and su.get("t"):
            by_day.setdefault(day_of(su["t"])[0], []).append(su)
    for k, sus in by_day.items():
        b = out.setdefault(k, {"tv": TREND_V, "w": []})
        shaped = [su_parts(su) for su in sus]
        shaped = [(su, p_) for su, p_ in zip(sus, shaped) if p_]
        opt = [sum(v for kk, v in p_.items() if optional_part(kk)) for _su, p_ in shaped]
        b["su"] = [round(median([su["tok"] for su in sus])), round(median(opt)) if opt else None, len(sus)]
        names = {}
        for su, p_ in shaped:
            for kk, v in p_.items():
                if optional_part(kk):
                    names.setdefault(part_name(kk, su.get("lab", {})), []).append(v)
        sp = {nm: round(median(v + [0] * (len(shaped) - len(v)))) for nm, v in names.items()}
        b["sp"] = {nm: v for nm, v in sp.items() if v >= SP_MIN}
    return out


def with_trends(days, trends):
    """Day buckets with their trend fields added (days with work only)."""
    for k, v in trends.items():
        if k in days:
            days[k].update(v)
    return days


HOLD = 0.9  # a day built from the transcripts with this share of the stored day's work still holds it


def day_held(old, new):
    """Whether the transcripts still hold (nearly) all of a stored day's
    work.  old: the day as history.json has it; new: the same day as built
    from the transcripts now.  A day with nothing stored has nothing to
    lose."""
    have = sum((old.get("m") or {}).values())
    return have <= 0 or sum((new.get("m") or {}).values()) >= HOLD * have


def zone_of(k):
    """A day's UTC offset in minutes: that of its local midnight (see z).
    The same for a given day however often it is asked, daylight saving
    included, until the computer's time zone changes.  None for a key that
    is not a day."""
    try:
        return round(datetime.strptime(k, "%Y-%m-%d").astimezone().utcoffset().total_seconds() / 60)
    except Exception:
        return None


def hist_merge(fresh, replace_from=None, fill_only=False, early=None):
    """Fold fresh day buckets into history.json under the shared lock.
    replace_from: days on or after this key are rebuilt: a fresh day takes
    the stored one's place while the transcripts still hold the day (the
    normal scan saw all of them), and a stored day they no longer hold is
    kept as it is (see below); fill_only: only days the file lacks are added
    (backfill), and the file is marked complete.  early: elsewhere fields (e,
    s, es) for days before replace_from, set once on a day that has none yet
    (the first, partly covered day of the scan; never overwritten, since a
    later scan sees less of it).  Returns the file's days."""
    def add_early(days):
        for k, v in (early or {}).items():
            b = days.setdefault(k, {"m": {}, "p": {}, "h": [0] * 24, "r": 0, "n": 0})
            if "s" not in b:
                b.update(v)
    if not HIST_FILE:
        add_early(fresh)
        return fresh, False
    os.makedirs(data_dir, exist_ok=True)
    with open(LOCK_FILE, "a+") as lk:
        lock(lk)
        try:
            try:
                with open(HIST_FILE) as f:
                    got = json.load(f)
                if got.get("v") != HIST_V:
                    got = {}
            except Exception:
                got = {}
            days, full = got.get("days") or {}, bool(got.get("full"))
            for k, b in fresh.items():
                z = zone_of(k)
                if z is not None:
                    b["z"] = z  # the offset this day was built under
            if fill_only:
                for k, b in fresh.items():
                    old = days.get(k)
                    if old is None:
                        days[k] = b
                    elif old.get("tv", 0) < TREND_V:
                        # A day the file already has: add its trends only, and
                        # only when the logs still hold (nearly) all of its
                        # work: a day whose logs were partly deleted would show
                        # some of its sessions as the whole day.
                        if day_held(old, b):
                            old.update({kk: b[kk] for kk in TREND_KEYS if kk in b})
                            # Its projects too, when the logs hold every one
                            # of its replies, at the stored day's own prices.
                            have, now_ = sum((old.get("m") or {}).values()), sum(b["m"].values())
                            if now_ > 0 and b["n"] >= (old.get("n") or 0):
                                old["p"] = {n_: round(u * have / now_) for n_, u in b["p"].items()}
                        old["tv"] = TREND_V
                for b in days.values():
                    b["tv"] = TREND_V  # looked at: days with no logs left have nothing to add
                # A stored day the clocks went back on, kept before x
                # existed: take x from its transcripts (its h stays as it
                # was).  Transcripts gone: [hour, 0] keeps the old placement
                # and marks it done, so the backfill doesn't run again.
                for k in fold_missing(days):
                    fh = fallback_hour(k)
                    got_x = (fresh.get(k) or {}).get("x") or [fh, 0]
                    days[k]["x"] = [fh, min(got_x[1], days[k]["h"][fh])]
                full = True
            else:
                # A day the scan reaches is rebuilt from the transcripts.
                # That is right only while they still hold the day: when a
                # transcript was deleted, moved or could not be read (a
                # project folder removed by hand, a short cleanupPeriodDays,
                # a file a cloud drive took off the disk), the rebuilt day is
                # smaller than the truth or missing, and this file is the
                # only record left.  So a stored day is kept whole, trends
                # and elsewhere included (elsewhere worked out without the
                # day's own work would read far too high), unless the fresh
                # day shows the transcripts are still there:
                #   - it has 90% or more of the stored work (day_held): the
                #     day as it is now, growing (today) or a little smaller
                #     (a reply that moved to the next day, a counting fix), or
                #   - it has every reply the stored day had: the same replies
                #     at other prices (the price table learned a model's real
                #     price) are not a loss, however far the work fell.
                # A stored day built under another UTC offset is rebuilt
                # either way (or dropped, with no fresh day): the time zone
                # changed, so its hours now belong to other days, and keeping
                # it would count them twice.
                # shortcut: a fix that rightly takes more than 10% of a
                # day's work AND some of its replies away is not told from
                # lost transcripts, so days already stored keep the higher
                # figure.  Upgrade (a rule number per day, as the ledger's
                # RULE) if such a fix is ever made.
                kept = set()
                if replace_from:
                    for k in [k for k in days if k >= replace_from]:
                        old, new = days[k], fresh.get(k)
                        zk = zone_of(k)
                        moved = old.get("z") is not None and zk is not None and old["z"] != zk
                        there = new is not None and (day_held(old, new) or new.get("n", 0) >= (old.get("n") or 0))
                        if moved or there:
                            del days[k]
                        else:
                            kept.add(k)
                days.update({k: b for k, b in fresh.items() if k not in kept})
                add_early(days)
                # a stored day still waiting for its x: the backfill runs once more
                full = full and not fold_missing(days)
            keep = sorted(days)[-HIST_KEEP:]
            days = {k: days[k] for k in keep}
            tmp = f"{HIST_FILE}.{os.getpid()}.tmp"
            with open(tmp, "w") as f:
                f.write(json.dumps({"v": HIST_V, "full": full, "days": days}, separators=(",", ":")))
            os.replace(tmp, HIST_FILE)
            return days, full
        finally:
            unlock(lk)


# The backfill runs once per computer, not once per open session:
# - backfill.lock: held for the whole run.  A session that finds it taken
#   says "busy" and leaves (another session is already doing it).  A file of
#   its own, so the shared `lock` (readings, history) is never held for the
#   seconds a backfill takes.
# - backfill.json: {"fails": n, "next": epoch}.  Written BEFORE the run as if
#   it will fail, removed when it succeeds, so a run that crashes or is killed
#   (its 10-minute timeout) counts as a failure too.  No session starts
#   another before "next"; the wait doubles with each failure (1 minute up to
#   a day).  The normal scan reports "next" (_backfillNext), so a session
#   learns it without starting a process.
BF_LOCK = os.path.join(data_dir, "backfill.lock") if data_dir else ""
BF_FILE = os.path.join(data_dir, "backfill.json") if data_dir else ""
BF_MAX_WAIT = 86400


def bf_state():
    try:
        with open(BF_FILE) as f:
            got = json.load(f)
        return int(got.get("fails") or 0), float(got.get("next") or 0)
    except Exception:
        return 0, 0.0


if backfill:
    lk_ = None
    if BF_LOCK:
        os.makedirs(data_dir, exist_ok=True)
        lk_ = open(BF_LOCK, "a+")
        if not try_lock(lk_):
            print(json.dumps({"backfill": "busy"}))
            sys.exit(0)
        fails_, next_ = bf_state()
        if next_ > now:
            print(json.dumps({"backfill": "wait", "next": next_}))
            sys.exit(0)
        with open(BF_FILE, "w") as f:
            json.dump({"fails": fails_ + 1, "next": now + min(BF_MAX_WAIT, 60 * 2 ** fails_)}, f)
    # Every transcript, start to end, once.  The same reply can be logged more
    # than once (while it streams, and in forked or resumed sessions), so
    # calls are kept by message id, newest copy wins, as in the normal scan.
    # Trends need each reply's session: a copied reply (fork, resume) and a
    # copied message belong to the session their record names, else to the
    # one that began first, as in the normal scan (see whose_of).
    seen, logs_ = {}, []
    for path in log_paths():
        try:
            with open(path, "rb") as fh:
                rec = parse(lines_of(fh.read()))
        except OSError:
            continue
        logs_.append((path, rec))
    began = {}
    for path, rec in logs_:
        times = [c[0] for c in rec["calls"] if c[0]] + [t for t in rec["prompts"] if t]
        if times:
            began[sid_of(path)] = min(began.get(sid_of(path), math.inf), min(times))
    first_b = lambda a, b: min((began.get(a, math.inf), a), (began.get(b, math.inf), b))[1]
    logged_b = {sid_of(path) for path, _rec in logs_}  # sessions with a log (see whose_of)
    seen_p, metas = {}, {}
    for path, rec in logs_:
        sid = sid_of(path)
        sub = f"{os.sep}subagents{os.sep}" in path
        m = metas.setdefault(sid, {"su": None, "cx": [0, 0], "subs": 0})
        if sub:
            m["subs"] += 1
        else:
            if (rec.get("su") or {}).get("tok"):
                m["su"] = rec["su"]
            m["cx"] = rec.get("cx") or [0, 0]
            for t, whose in prompt_owners(rec, sid, logged_b):
                if t:
                    seen_p[t] = whose if t not in seen_p else first_b(whose, seen_p[t])
        proj = proj_of(rec["cwd"])
        sids_ = rec.get("sids") or []
        for t, model, i, o, w_, w5, r, side, stop, key, fast, px, th, si in rec["calls"]:
            fam = key_of(model)
            if not fam or not t:
                continue  # unpriced models are left out, as everywhere else
            prev = seen.get(key)
            whose = whose_of(sids_, si, sid, logged_b)
            owner = whose if prev is None else first_b(whose, prev["sid"])
            t0 = t if prev is None else min(t, prev["t0"])  # its first streamed part
            if prev is None or t >= prev["t"]:
                seen[key] = {"t": t, "t0": t0, "k": fam, "v": ver_of(model), "model": model, "i": i, "o": o, "w": w_,
                             "w5": min(w5, w_), "r": r, "p": px, "fast": bool(fast), "proj": proj,
                             "sid": owner, "side": bool(side), "th": th}
            else:
                prev["sid"], prev["t0"] = owner, t0
    projects_ = session_projects((sid_of(path), f"{os.sep}subagents{os.sep}" in path, rec["cwd"]) for path, rec in logs_)
    for c in seen.values():
        c["proj"] = projects_.get(c["sid"], c["proj"])
    days, full = hist_merge(with_trends(roll(seen.values()), trend_days(seen.values(), seen_p, metas)), fill_only=True)
    if BF_FILE:
        try:
            os.remove(BF_FILE)  # done: no back-off left
        except OSError:
            pass
    print(json.dumps({"backfill": len(seen), "days": len(days)}))
    sys.exit(0)


# ---------------------------------------------------------------------------
# Sessions (the History pane's drill-down).  Run when the pane asks, never
# kept: one row per session per local day between "from" and "to" (stdin),
# read from the transcripts that are still there.  Claude Code deletes old
# transcripts, so days before that have totals in history.json but no rows.
# The rows use history.json's own rules, so a day's rows add up to its day:
#   - list prices (the mod weighs them as it weighs the days)
#   - a reply logged more than once counts once, with its newest copy's
#     tokens.  A forked or resumed session's transcript repeats its parent's
#     replies; each goes to the session its record names, else to the one
#     that started first (ties: the lower id), so it is never counted in
#     both (see whose_of).
#   - a subagent's log (anywhere under <session>/subagents/) counts in its session
#   - a session that runs past midnight is split: one row per day
# A row: [session id, day, project, first call, last call (epoch s), calls,
#         turns (your own messages that day), {model: list units}, re-reading]
# Beside the rows: "why" (each session's cause numbers), "parts" (what each
# session's work went on), "agents" (each session's subagents) and "voice"
# (the sessions a voice call ran beside); all four are described where they
# are built.
# Numbers, times, ids and folder names, never conversation text.
# ---------------------------------------------------------------------------
DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


if sessions_mode:
    d_from, d_to = str(given.get("from") or ""), str(given.get("to") or "")
    if not (DAY_RE.match(d_from) and DAY_RE.match(d_to)) or d_from > d_to:
        print(json.dumps({"error": "from and to must be days, YYYY-MM-DD, from first"}))
        sys.exit(0)
    # Local midnights (naive datetimes are local time; a day with a
    # daylight-saving change is 23 or 25 hours long, so step the date).
    t_from = datetime.strptime(d_from, "%Y-%m-%d").timestamp()
    t_to = (datetime.strptime(d_to, "%Y-%m-%d") + timedelta(days=1)).timestamp()
    # The normal scan's cache, read only: a file it has read in full is not
    # opened again.  Anything else is read here, start to end.
    cache_ = {}
    if CACHE_FILE:
        try:
            with open(CACHE_FILE) as f:
                got_ = json.load(f)
            if got_.get("v") == CACHE_V:
                cache_ = got_.get("files") or {}
        except Exception:
            cache_ = {}
    logs = []  # (session id, is a subagent's log, its records)
    # A subagent's log, for the list of a session's subagents ("agents"
    # below): [its place under <session>/subagents/, its label, its kind].
    # The label is the file's name (agent-<id>), never anything from inside
    # the log.  A file there with another name (a workflow's journal.jsonl)
    # is not an agent and gets no label.  The short description Claude Code
    # writes beside a log (agent-<id>.meta.json) is read later, for the rows
    # that have work (see meta_desc), and shown in the pane only.
    def agent_of(path):
        try:
            rel = os.path.relpath(path, ROOT).split(os.sep)  # <project>/<session>/subagents/...
        except ValueError:  # Windows: a path on another drive
            rel = []
        if len(rel) < 4 or rel[0] == os.pardir or rel[2] != "subagents":
            return ["?", "", "other"]
        name = os.path.splitext(rel[-1])[0]
        return ["/".join(rel[3:]), name if name.startswith("agent-") else "", "workflow" if rel[3] == "workflows" else "agent"]
    src_of = {}  # id(a log's records) -> agent_of its path (subagent logs only)
    # id(a log's agent_of list) -> the log's path, to find the description file
    # beside it.  By the log itself, not by its row key: two sessions can each
    # have a log of the same name, and each row must get its own log's file.
    path_of = {}
    for path in log_paths():
        try:
            st_ = os.stat(path)
        except OSError:
            continue
        if st_.st_mtime < t_from:
            continue  # untouched since before the span: none of its replies are in it
        e = cache_.get(path)
        if not (e and e.get("size") == st_.st_size and e.get("mtime") == st_.st_mtime and e.get("off") == st_.st_size):
            try:
                with open(path, "rb") as fh:
                    e = parse(lines_of(fh.read()))
            except OSError:
                continue
        logs.append((sid_of(path), os.sep + "subagents" + os.sep in path, e))
        if os.sep + "subagents" + os.sep in path:
            src_of[id(e)] = agent_of(path)
            path_of[id(src_of[id(e)])] = path
    # When each session started: its earliest reply or message, any log.
    began = {}
    for sid, _sub, e in logs:
        times = [c[0] for c in e.get("calls", []) if c[0]] + [t for t in e.get("prompts", []) if t]
        if times:
            began[sid] = min(began.get(sid, math.inf), min(times))
    first_of = lambda a, b: min((began.get(a, math.inf), a), (began.get(b, math.inf), b))[1]
    logged_ = {sid for sid, _sub, _e in logs}  # sessions with a log (see whose_of)
    proj_s = session_projects((sid, sub, e.get("cwd")) for sid, sub, e in logs)
    seen_c = {}
    for sid, sub_, e in logs:
        sids_ = e.get("sids") or []
        for t, model, i, o, w_, w5, r, side, stop, key, fast, px, th, si in e.get("calls", []):
            if not t or t < t_from or t >= t_to or not key_of(model):
                continue  # outside the span, or unpriced (left out everywhere)
            prev = seen_c.get(key)
            whose = whose_of(sids_, si, sid, logged_)
            owner = whose if prev is None else first_of(whose, prev["sid"])
            # a subagent's reply: from a subagent's log, or a side reply in
            # the session's own log (true if any copy of the reply says so)
            by_sub = bool(sub_ or side) or bool(prev and prev["sub"])
            # which subagent log it came from (None: the session's own log).
            # A copy in a subagent's log names it; between two such copies
            # (a project folder reached twice through a link) the newest wins.
            src = src_of.get(id(e))
            if prev is not None and (src is None or (prev["src"] is not None and t < prev["t"])):
                src = prev["src"]
            if prev is None or t >= prev["t"]:
                seen_c[key] = {"t": t, "k": key_of(model), "v": ver_of(model), "model": model, "i": i, "o": o, "w": w_,
                               "w5": min(w5, w_), "r": r, "p": px, "fast": bool(fast), "sid": owner, "th": th, "sub": by_sub, "src": src}
            else:
                prev["sid"], prev["sub"], prev["src"] = owner, by_sub, src
    rows_ = {}
    th_s = {}  # per session: [work, of which thinking], list units
    for c in seen_c.values():
        pr_ = price(c["k"], c["v"], c["p"], c["fast"])
        tw_ = th_s.setdefault(c["sid"], [0.0, 0.0])
        tw_[0] += cost(c, pr_)
        tw_[1] += min(c["th"], c["o"]) * pr_[1]
    for c in seen_c.values():
        k, _hr = day_of(c["t"])
        row = rows_.setdefault((c["sid"], k), {"t0": c["t"], "t1": c["t"], "n": 0, "turns": 0, "m": {}, "r": 0.0})
        pr = price(c["k"], c["v"], c["p"], c["fast"])
        name = show_of(c["model"])
        row["m"][name] = row["m"].get(name, 0.0) + cost(c, pr)
        row["r"] += c["r"] * pr[3]
        row["n"] += 1
        row["t0"], row["t1"] = min(row["t0"], c["t"]), max(row["t1"], c["t"])
    # Turns: your own messages, from the sessions' own logs.  A forked log
    # repeats its parent's messages with their times; each counts once, for
    # the session its reply counts for (see whose_of).
    seen_p = {}
    for sid, sub, e in logs:
        if sub:
            continue
        for t, whose in prompt_owners(e, sid, logged_):
            if t and t_from <= t < t_to:
                seen_p[t] = whose if t not in seen_p else first_of(whose, seen_p[t])
    for t, sid in seen_p.items():
        row = rows_.get((sid, day_of(t)[0]))
        if row:
            row["turns"] += 1  # a message with no reply that day has no row to count in
    out_ = [[sid, k, proj_s.get(sid, "?"), round(b["t0"]), round(b["t1"]), b["n"], b["turns"],
             {m: round(u, 1) for m, u in b["m"].items()}, round(b["r"], 1)]
            for (sid, k), b in sorted(rows_.items(), key=lambda x: (x[0][1], x[1]["t0"]))]
    # What made each session cost what it did (the drill-down's Main cause):
    # [start-up tokens, peak context, re-caches, subagent logs, tool results'
    # share of the context past the start-up (0 to 1), thinking's share of
    # the session's work (0 to 1)].
    # Cache misses: a reply is logged again for each part of it that streams,
    # and copied into a fork's log.  Each counts once, for the session it
    # counts for everywhere else (see whose_of).
    miss_ = {}  # a recached reply's message id -> its session
    for sid, sub, e in logs:
        if sub:
            continue
        one_ = {}  # this log's own replies, each once (its newest copy)
        for c in sorted(e.get("calls", []), key=lambda c: c[0] or 0):
            if not c[7]:
                one_[c[9]] = c
        for c in sorted(one_.values(), key=lambda c: c[0] or 0)[1:]:
            if recached({"p": c[11], "w": c[4]}):
                whose = whose_of(e.get("sids") or [], c[13], sid, logged_)
                miss_[c[9]] = whose if c[9] not in miss_ else first_of(whose, miss_[c[9]])
    misses_ = {}
    for sid in miss_.values():
        misses_[sid] = misses_.get(sid, 0) + 1
    listed = {sid for sid, _k in rows_}
    why_ = {}
    su_s = {}  # per session: its own log's start-up record (the biggest, if it has several logs)
    for sid, sub, e in logs:
        if sid not in listed:
            continue
        x = why_.setdefault(sid, [0, 0, 0, 0, 0.0, round(th_s[sid][1] / th_s[sid][0], 3) if th_s.get(sid, [0])[0] > 0 else 0.0])
        if sub:
            x[3] += 1
            continue
        x[0] = max(x[0], (e.get("su") or {}).get("tok") or 0)
        x[1] = max([x[1]] + [c[11] for c in e.get("calls", []) if not c[7]])
        x[2] = misses_.get(sid, 0)
        cv_b, tr_b = e.get("cx") or [0, 0]
        if cv_b + tr_b > 0:
            x[4] = round(tr_b / (cv_b + tr_b), 2)
        if (e.get("su") or {}).get("tok", 0) >= (su_s.get(sid) or {}).get("tok", 0):
            su_s[sid] = e.get("su") or {}
    # What each session's work went on (the drill-down's breakdown), in list
    # units over the span.  A session's parts add up to its rows' work:
    #   sub: its subagents' replies, whole
    #   out: writing (output that was not thinking);  th: thinking
    #   su, cv, tr: what its own replies were SENT (input, cache writes and
    #       cache reads), by what was in the prompt: the start-up, the
    #       conversation, tool results.  Each is [re-read from the cache, new].
    #   sup: the start-up's optional parts as shares of it: [MCP servers,
    #       skill list, CLAUDE.md files and memory].  The rest is built in.
    #       Left out when the log has no shape record.
    # The token counts are exact.  The split of a prompt by its content is an
    # estimate.  The start-up is the front of every prompt and the cache is
    # read from the front, so of a reply's cache reads the first start-up's
    # worth is the start-up, and its new tokens (the end of the prompt) are
    # start-up only as far as the cache read fell short of it: the first
    # reply, and a reply after the cache was lost.  What is past the start-up
    # splits by the log's bytes of tool results against conversation (the
    # cause numbers' own share, above).  A reply that ran as several passes
    # (it consulted the advisor) sent its start-up once per pass.
    parts_ = {}
    for c in seen_c.values():
        pr_ = price(c["k"], c["v"], c["p"], c["fast"])
        pt = parts_.setdefault(c["sid"], {"sub": 0.0, "out": 0.0, "th": 0.0, "su": [0.0, 0.0], "cv": [0.0, 0.0], "tr": [0.0, 0.0]})
        if c["sub"]:
            pt["sub"] += cost(c, pr_)
            continue
        th_u = min(c["th"], c["o"]) * pr_[1]
        pt["th"] += th_u
        pt["out"] += c["o"] * pr_[1] - th_u
        read_u = c["r"] * pr_[3]
        new_u = c["i"] * pr_[0] + (c["w"] - c["w5"]) * pr_[2] + c["w5"] * pr_[4]
        x = why_.get(c["sid"]) or [0, 0, 0, 0, 0.0, 0.0]
        new_t = c["i"] + c["w"]
        passes = max(1, round((new_t + c["r"]) / c["p"])) if c["p"] > 0 else 1
        su_t = x[0] * passes
        su_read = min(su_t, c["r"]) / c["r"] if c["r"] > 0 else 0.0
        su_new = min(new_t, max(0, su_t - c["r"])) / new_t if new_t > 0 else 0.0
        for part, fr, fn in (("su", su_read, su_new), ("tr", (1 - su_read) * x[4], (1 - su_new) * x[4]),
                             ("cv", (1 - su_read) * (1 - x[4]), (1 - su_new) * (1 - x[4]))):
            pt[part][0] += read_u * fr
            pt[part][1] += new_u * fn
    for sid, pt in parts_.items():
        for part in ("sub", "out", "th"):
            pt[part] = round(pt[part], 1)
        for part in ("su", "cv", "tr"):
            pt[part] = [round(v, 1) for v in pt[part]]
        sp_ = su_parts(su_s.get(sid))
        tot_ = sum(sp_.values())
        if tot_ > 0:
            pt["sup"] = [round(sum(v for k, v in sp_.items() if k.startswith("mcp:")) / tot_, 3),
                         round(sp_.get("skills", 0) / tot_, 3),
                         round(sum(v for k, v in sp_.items() if k.startswith("md:")) / tot_, 3)]
    # A session's subagents (the list under a session in the drill-down):
    # "agents" is {session id: rows}, one row per subagent log with work in
    # the span, for sessions that have any:
    #   [label, list units, replies, first reply, last reply (epoch s),
    #    the model that did most of its work (as shown), kind, description]
    # label: the log's file name without .jsonl (agent-<id>), never anything
    # from inside the log.  description: the short task description from the
    # file beside the log (agent-<id>.meta.json), cleaned and cut to 80
    # characters, "" when there is none.  It is untrusted text: it goes to the
    # pane only and is never saved.  kind: "agent", or "workflow" for a log under
    # subagents/workflows/.  Two rows have no log of their own and come last:
    # side replies logged in the session's own log (kind "own") and replies
    # in a file under subagents/ that is not an agent's (kind "other").
    # The rows come from the same replies and prices as parts' "sub", so a
    # session's rows add up to it.  A log reached twice (a project folder
    # behind a link) is one row: rows go by the log's place under the
    # session, and each reply counts once.  In the order the logs first
    # replied; the pane sorts them by work.
    OWN_ROW, OTHER_ROW = "In the session's own log", "Other logs"
    ag_ = {}
    for c in seen_c.values():
        if not c["sub"]:
            continue
        src = c["src"]
        where = ("~own", OWN_ROW, "own") if src is None else ("~other", OTHER_ROW, "other") if not src[1] else tuple(src)
        # "path": the log the row's first reply came from (None for the two rows without a log of their own)
        a = ag_.setdefault(c["sid"], {}).setdefault(where, {"u": 0.0, "n": 0, "t0": c["t"], "t1": c["t"], "m": {},
                                                             "path": path_of.get(id(src)) if where[2] in ("agent", "workflow") else None})
        lu_ = cost(c, price(c["k"], c["v"], c["p"], c["fast"]))
        a["u"] += lu_
        a["n"] += 1
        a["t0"], a["t1"] = min(a["t0"], c["t"]), max(a["t1"], c["t"])
        name = show_of(c["model"])
        a["m"][name] = a["m"].get(name, 0.0) + lu_
    # The task description beside a subagent log, or "".  The file is
    # untrusted: too big, not JSON, not an object or no text gives "".
    # Control and format characters (category C, which includes bidi
    # overrides and zero-width characters) are dropped so the text cannot
    # hide or reorder what the pane shows.
    def meta_desc(log_path):
        try:
            mp = os.path.splitext(log_path)[0] + ".meta.json"
            if os.path.getsize(mp) > 65536:
                return ""
            with open(mp, "rb") as fh:
                d = json.loads(fh.read().decode("utf-8", errors="replace"))
            d = d.get("description") if isinstance(d, dict) else None
            if not isinstance(d, str):
                return ""
            # line breaks and tabs become spaces first, so words stay apart
            d = "".join(ch for ch in " ".join(d.split()) if not unicodedata.category(ch).startswith("C"))
            return " ".join(d.split())[:80]
        except Exception:
            return ""
    agents_ = {}
    for sid, by in ag_.items():
        rows_a = sorted(by.items(), key=lambda x: (x[0][2] in ("own", "other"), x[1]["t0"], x[0][0]))
        agents_[sid] = [[where[1], round(a["u"], 1), a["n"], round(a["t0"]), round(a["t1"]),
                         max(a["m"].items(), key=lambda x: x[1])[0], where[2],
                         meta_desc(a["path"]) if a["path"] else ""] for where, a in rows_a]
    # The sessions a voice call ran beside (parse's vc), listed ones only, by
    # the session each record names (whose_of), so a fork's copy of its
    # parent's call stays the parent's.  Subagent logs never hold one.
    # Only the session is tagged: the call's own spoken replies are not in
    # any log, so its tokens are not in any row.
    voice_ = set()
    for sid, sub, e in logs:
        if not sub:
            for n_ in e.get("vc") or []:
                voice_.add(whose_of(e.get("sids") or [], n_, sid, logged_))
    voice_ = sorted(voice_ & listed)
    print(json.dumps({"sessions": out_, "why": why_, "parts": parts_, "agents": agents_, "voice": voice_, "from": d_from, "to": d_to}, separators=(",", ":")))
    sys.exit(0)

cache = {}
if CACHE_FILE:
    try:
        with open(CACHE_FILE) as f:
            got = json.load(f)
        if got.get("v") == CACHE_V:
            cache = got.get("files") or {}
    except Exception:
        cache = {}  # missing or damaged: rebuilt by this scan
dirty = False
entries = {}  # path -> its records, for every file in range
wide = {}     # path -> its records, for logs older than the range but inside WHY_DAYS (the usual, see Why)
for path in log_paths():
    try:
        st_ = os.stat(path)
    except OSError:
        continue
    e = cache.get(path)
    if st_.st_mtime < oldest:
        if st_.st_mtime >= now - WHY_DAYS * 86400:
            # Older than this scan's windows but inside the usual's reach (Why):
            # read once, then kept in the cache like any other log.
            if not (e and e["size"] == st_.st_size and e["mtime"] == st_.st_mtime):
                try:
                    with open(path, "rb") as fh:
                        chunk = fh.read()
                        end = chunk.rfind(b"\n") + 1
                        e = parse(lines_of(chunk[:end]))
                        e.update(off=end, hlen=min(HEAD, end), head=head_hash(fh, min(HEAD, end)),
                                 size=st_.st_size, mtime=st_.st_mtime)
                    cache[path] = e
                    dirty = True
                except OSError:
                    continue
            wide[path] = e
        if e and st_.st_mtime >= now - 31 * 86400:
            entries[path] = None  # out of range for this scan, but keep its cache
        continue
    if e and e["size"] == st_.st_size and e["mtime"] == st_.st_mtime:
        entries[path] = e
        continue
    try:
        with open(path, "rb") as fh:
            # Appended to = bigger than last time with the same start.  A file
            # that changed without growing was rewritten in place (somewhere
            # past the fingerprint, perhaps), so it is read again in full.
            grown = bool(e) and st_.st_size > e["size"] and head_hash(fh, e["hlen"]) == e["head"]
            if not grown:
                e = {"off": 0, "calls": [], "prompts": [], "compact": [], "cwd": "", "adv": []}
            fh.seek(e["off"])
            chunk = fh.read()
            end = chunk.rfind(b"\n") + 1  # complete lines only
            rec = parse(lines_of(chunk[:end]), e)
            for k_ in ("calls", "prompts", "psid", "compact", "adv"):
                e[k_] = e.get(k_, []) + rec[k_]
            e["su"], e["cx"], e["sids"], e["vc"] = rec["su"], rec["cx"], rec["sids"], rec["vc"]
            e["cwd"] = e.get("cwd") or rec["cwd"]
            e["bad"] = e.get("bad", 0) + rec["bad"]
            e["off"] += end
            e["hlen"] = min(HEAD, e["off"])
            e["head"] = head_hash(fh, e["hlen"])
            e["size"], e["mtime"] = st_.st_size, st_.st_mtime
    except OSError:
        continue
    entries[path] = e
    dirty = True
if CACHE_FILE and (dirty or len(entries) != len(cache)):
    keep = {pth: (e if e is not None else cache[pth]) for pth, e in entries.items()}
    try:
        os.makedirs(data_dir, exist_ok=True)
        tmp = f"{CACHE_FILE}.{os.getpid()}.tmp"  # one per process: parallel scans never share a temp file
        with open(tmp, "w") as f:
            # dumps (C encoder) then one write: several times faster than dump(f)
            f.write(json.dumps({"v": CACHE_V, "files": keep}, separators=(",", ":")))
        os.replace(tmp, CACHE_FILE)
    except OSError:
        pass  # a cache that can't be saved only costs speed

# Merge every file's records into one view for this session.
calls = {}       # message id -> call (one reply is logged several times while it streams: keep the last copy)
prompts = []     # your own messages in THIS session
all_prompts = [] # every session's own messages (turn counts per window)
compactions = [] # this session's compactions: (time, tokens before, trigger)
auto = []        # (time, tokens before) of auto-compacts anywhere (the real trigger point)
unpriced = {}    # model id -> calls: models the price table does not know, left out
unreadable = 0   # replies left out because their log line is damaged (parse's bad)
main_path = ""
sub_dir = f"{os.sep}{session_id}{os.sep}subagents{os.sep}" if session_id else None
last_main = None  # newest main-thread assistant record in this session

# When each session began (its earliest reply or message in any of its logs),
# and which sessions have a log here: a reply copied into a forked or resumed
# session's log belongs to the session its record names, else to the one that
# began first, as in --sessions (see whose_of).
logged = {sid_of(path) for path, e in entries.items() if e is not None}
began = {}
for path, e in entries.items():
    if e is None:
        continue
    times = [c[0] for c in e["calls"] if c[0]] + [t for t in e["prompts"] if t]
    if times:
        sid = sid_of(path)
        began[sid] = min(began.get(sid, math.inf), min(times))


def first_of(a, b):
    return min((began.get(a, math.inf), a), (began.get(b, math.inf), b))[1]


metas_, sp_ = {}, {}  # trends: each session's logs, and your messages by session
for path, e in entries.items():
    if e is None:
        continue
    sid = sid_of(path)
    is_main = bool(session_id) and os.path.basename(path) == session_id + ".jsonl"
    is_sub = bool(sub_dir) and sub_dir in path
    if is_main:
        main_path = path
    for t, pre, trig in e["compact"]:
        if trig == "auto" and pre:
            auto.append((t, pre))
        if is_main:
            compactions.append((t, pre, trig))
    # shortcut: counted per log line, so a damaged copy of a reply that was
    # also logged whole (streamed in parts, or copied into a fork) counts too
    # and the figure can read high.  Upgrade if damaged lines ever show up
    # often enough to matter.
    unreadable += e.get("bad", 0)
    m_ = metas_.setdefault(sid, {"su": None, "cx": [0, 0], "subs": 0})
    if f"{os.sep}subagents{os.sep}" in path:
        m_["subs"] += 1
    else:
        if (e.get("su") or {}).get("tok"):
            m_["su"] = e["su"]
        m_["cx"] = e.get("cx") or [0, 0]
    for t, whose in prompt_owners(e, sid, logged):
        if t >= oldest:
            all_prompts.append(t)
            if f"{os.sep}subagents{os.sep}" not in path:
                sp_[t] = whose if t not in sp_ else first_of(whose, sp_[t])
        if is_main:
            prompts.append(t)
    sids_ = e.get("sids") or []
    for t, model, i, o, w_, w5, r, side, stop, key, fast, px, th, si in e["calls"]:
        if t < oldest and not is_main:
            continue
        fam = key_of(model)
        if not fam:
            unpriced[model] = unpriced.get(model, 0) + 1
            continue
        # The session the reply counts for in the session rows and trends
        # (sid).  Whether it is part of THIS session's conversation is a
        # separate question, answered by the flags below: a parent's reply
        # copied into this session's log is still this session's history.
        whose = whose_of(sids_, si, sid, logged)
        c = {"t": t, "k": fam, "v": ver_of(model), "model": model,
             "i": i, "o": o, "w": w_, "w5": min(w5, w_), "r": r, "p": px, "fast": bool(fast),
             "main": is_main and not side, "sub": bool(is_sub or (is_main and side)), "stop": stop,
             "proj": proj_of(e.get("cwd", "")), "sid": whose, "side": bool(side), "th": th}
        prev = calls.get(key)
        if prev is not None:
            c["sid"] = prev["sid"] = first_of(whose, prev["sid"])
        # when this reply first appeared (its first streamed copy): the call
        # was running from then on (see LONGEST)
        c["t0"] = min(t, prev.get("t0", prev["t"])) if prev is not None else t
        # The same reply can be logged more than once: while it streams
        # (keep the newest copy's token counts) and in a forked or resumed
        # session's transcript (a copy of the parent's history).  Whether
        # it belongs to THIS session must not depend on which file was read
        # last, so the flags are combined across every copy.
        if prev is None or t >= prev["t"]:
            if prev is not None:
                c["main"] = c["main"] or prev["main"]
                c["sub"] = c["sub"] or prev["sub"]
            calls[key] = c
        else:
            prev["main"] = prev["main"] or c["main"]
            prev["sub"] = prev["sub"] or c["sub"]
            prev["t0"] = min(prev.get("t0", prev["t"]), t)
        if c["main"] and (last_main is None or t >= last_main["t"]):
            last_main = c

# Each reply's project is its session's.  A session's own log can be older
# than this scan reads while a subagent of it still works: its folder then
# comes from the cache.
_projects = session_projects((sid_of(path), f"{os.sep}subagents{os.sep}" in path, (e or cache.get(path) or {}).get("cwd"))
                             for path, e in [*entries.items(), *wide.items()])
for c in calls.values():
    c["proj"] = _projects.get(c["sid"], c["proj"])

compactions.sort()
auto_pre = [pre for _, pre in sorted(auto)]
if last_main is not None:
    FAST_NOW, FAST_FAM = bool(last_main["fast"]), last_main["k"]

# Daily history: every day from the first midnight the scan fully covers.
_cover = day_start(oldest)
_fresh = [c for c in calls.values() if c["t"] >= _cover]
_fresh = with_trends(roll(_fresh), trend_days(_fresh, {t: s_ for t, s_ in sp_.items() if t >= _cover}, metas_))
# Saved further down, once the Elsewhere share of each day is known.

CALLS = sorted(calls.values(), key=lambda c: c["t"])
# Just the times, in the same order, so calls_between can binary-search them.
CALL_TS = [c["t"] for c in CALLS]
prompts.sort()
all_prompts.sort()

# Re-price each family on the version you used most recently (CALLS is in
# time order, so the last one seen wins); families you have not used keep NEWEST.
for c in CALLS:
    if (c["k"], c["v"]) in PRICES:
        DEFAULT[c["k"]] = c["v"]
# The model you are on right now wins for its own family.
if (key_of(cur_model), ver_of(cur_model)) in PRICES:
    DEFAULT[key_of(cur_model)] = ver_of(cur_model)

# ---------------------------------------------------------------------------
# Meter ticks (5H only: it moves often enough).  A tick = two readings in a
# row of the same window; its local work is every call between them.  They
# feed the model weights below.
# ---------------------------------------------------------------------------
def calls_between(a, b):
    # Calls with a < time <= b.  CALLS is sorted by time, so binary search
    # finds both ends directly instead of walking the whole list; this runs
    # thousands of times per scan, and the walk had become most of the scan.
    return CALLS[bisect_right(CALL_TS, a):bisect_right(CALL_TS, b)]


# ---------------------------------------------------------------------------
# Elsewhere: meter movement with no work here behind it (cloud sessions,
# claude.ai chat, the phone app, other computers: the meter moved, nothing
# here did).  Found here, before the weight fits, so the fits can leave those
# ticks out (they would credit the cloud's points to the models used here).
# Only lumpy ticks count.  Elsewhere use that runs alongside work here moves
# the meter the same way a smaller limit would, so it stays in the limit
# check instead.  The ledger and history.json keep the field name "outside".
# Everything here is in list units (plain list prices): it never depends on
# the fits, so finding it first changes nothing else.
# ---------------------------------------------------------------------------
# Running total of list units over CALLS: the list units of any time range is
# two binary searches and a subtraction, not a walk over the calls.
_LU = [0.0]
for c in CALLS:
    _LU.append(_LU[-1] + list_units(c))


def running_at(t):
    """List units of the calls already running at time t: first logged at or
    before t, finished after it (see LONGEST)."""
    return sum(list_units(c) for c in CALLS[bisect_right(CALL_TS, t):bisect_right(CALL_TS, t + LONGEST)]
               if c.get("t0", c["t"]) <= t)


def lu_between(a, b):
    """List units of the calls with a < time <= b (calls_between's range)."""
    return _LU[bisect_right(CALL_TS, b)] - _LU[bisect_right(CALL_TS, a)]


def lu_from(a, b):
    """List units of the calls with a <= time <= b (totals' range)."""
    return _LU[bisect_right(CALL_TS, b)] - _LU[bisect_left(CALL_TS, a)]


# Every window's readings, oldest first, grouped once.
WIN = {}
for s in samples:
    if s.get("kind") in SPAN and s.get("resetsAt"):
        WIN.setdefault((s["kind"], s["resetsAt"]), []).append(s)
for _l in WIN.values():
    _l.sort(key=lambda s: s["at"])


# Work per 1% counts only the points the work here moved: the points moved
# elsewhere are in the meter but not in the work, so leaving them in would
# make a window used partly in the cloud look like a smaller limit (one gap
# shown twice, as elsewhere and as "buys less").  Rows keep the plain figure
# (per1, pct, outside), so this is worked out where it is used, old rows too
# (numbers.ts herePts: keep equal).
def here_pts(r):
    return (r.get("pct") or 0) - (r.get("outside") or 0)


def per1_or_usual(kind, per1):
    """per1, or when there is none the ledger's usual (median) list units per
    1% of work here for windows of this kind."""
    if per1 > 0:
        return per1
    return median([r["per1"] * r["pct"] / here_pts(r) for r in ledger
                   if r.get("kind") == kind and r.get("per1") and here_pts(r) >= 3])


# A tick is only elsewhere when this computer was quiet around it.  The meter
# lags the work and shows whole points: a reading can show 0% after work has
# started, and during heavy work the meter catches up in jumps of several
# points within a minute, often with little work in that tick itself.  And
# use elsewhere at the same time as work here cannot be told apart from that
# (or from a smaller limit) anyway.  So the work of the QUIET seconds before a
# tick counts towards it, and so does under a point of rounding carried from
# earlier (the meter shows whole points: 4.9 points of work reads 4% until a
# little more work makes it 5%, however long that takes).  Work older than
# that has shown on the meter already, so a long stretch of work here cannot
# hide use elsewhere after it.  On real data every tick flagged without this
# was under 5 minutes long with points of work here just before it.
CARRY_ROUND = 0.95  # points
QUIET = 900         # seconds
# A reply is logged several times while it streams; the scan keeps the last
# copy's time (when it finished), but the meter counts the call while it
# runs.  A long call (a big cache rewrite, a long answer) can move the meter
# minutes before it finishes: on 2026-11-18 a 1.2M-unit call that started
# 61 s before a 2-point jump and finished 98 s after it made the jump look
# like use elsewhere.  So a call already running at a reading (its first
# copy at or before the reading, its last after) counts towards that tick,
# for this test only (it still belongs to the next tick everywhere else).
# Only calls finishing within LONGEST of the reading are looked at.
LONGEST = 1800      # seconds


def elsewhere_ticks(kind, resets_at, per1, fam=None):
    """[(tick start, reading time, % moved)] for each tick whose move has
    under a quarter of the work here it would take, counting work carried
    from earlier ticks (per1: list units per 1% in this window).
    A window starts at 0%, so its start counts as a reading: use before the
    first reading here (a cloud session while no session was open here, say)
    is tested like any other tick.  resetsAt sits on a 10-minute grid, so the
    start is at most 10 minutes early, and work in those minutes counts as
    work here.  On 7D every quiet night ticks 1 point of rounding, so 7D
    needs 2."""
    lst = WIN.get((kind, resets_at)) or []
    if per1 <= 0 or not lst:
        return []
    st, _ = win_bounds(kind, resets_at)
    if st and lst[0]["at"] > st:
        lst = [{"at": st, "pct": 0, "ts": 1}] + lst
    # The carry is worked out at the usual figure when it is higher: a window
    # used partly elsewhere has a figure too low until that use is found, and
    # at a too-low figure the work here would seem to cover more points than
    # it did, which then hides the use elsewhere.  "Usual" is for windows run
    # mostly on the same model (fam): list prices weigh models unlike the
    # meter does, so a Fable window buys about half the list units per 1% of
    # an Opus one, and an all-model usual would switch the carry off there.
    pc = max(per1, usual(kind, fam))
    odd, carry = [], 0.0
    for a, b in zip(lst, lst[1:]):
        # before `oldest` the scan has not read the calls, so no work would
        # show and every tick would look like elsewhere
        if a["at"] < oldest:
            carry = 0.0
            continue
        dp = b["pct"] - a["pct"]
        own = lu_between(cut(a), cut(b))
        # work of the quiet seconds before the tick (not before the window:
        # that work belongs to the last window's meter)
        near = lu_between(max(st, cut(a) - QUIET), cut(a)) if st else 0.0
        ahead = running_at(cut(b))
        if dp > 0 and carry + near + own + ahead < 0.25 * per1 * dp and (kind == "five_hour" or dp >= 2):
            odd.append((a["at"], b["at"], dp))
            left = carry + own  # these points were not this work's
        else:
            left = max(0.0, carry + own - pc * max(dp, 0))
        carry = min(left, CARRY_ROUND * pc)
    return odd


_USUAL = {}


def usual(kind, fam=None):
    """The usual list units per 1% of work here: the ledger's median over
    windows run mostly on model family `fam` (3 or more of them), else over
    all windows of this kind, or with no ledger yet (a new install) the
    median of the windows in the tick log."""
    if (kind, fam) not in _USUAL:
        same = [r["per1"] * r["pct"] / here_pts(r) for r in ledger
                if fam and r.get("kind") == kind and r.get("per1") and here_pts(r) >= 3
                and (r.get("models") or [""])[0].lower() == fam]
        if len(same) >= 3:
            _USUAL[(kind, fam)] = median(same)
            return _USUAL[(kind, fam)]
        u = per1_or_usual(kind, 0)
        if not u:
            own = []
            for (k, ra), lst in WIN.items():
                st, en = win_bounds(k, ra)
                top = max(lst, key=lambda x: x["pct"])
                if k == kind and st >= oldest and top["pct"] > 0:
                    own.append(lu_from(st, min(en, cut(top))) / top["pct"])
            u = median([p for p in own if p > 0])
        _USUAL[(kind, fam)] = u
    return _USUAL[(kind, fam)]


_FIT = {}


def else_fit(kind, resets_at):
    """(list units per 1%, elsewhere ticks) for one window, worked out once.
    The figure is the work here over the points the work here moved, not over
    the window's top reading: elsewhere points are in the top reading but not
    in the work, so dividing by the top would shrink the figure by the share
    used elsewhere (a window run to 30% in the cloud and 35% in all would
    weigh at 0.14x).  The elsewhere points depend on the figure and the
    figure on them, so this repeats until neither changes (a higher figure
    can only find more elsewhere, so it settles within a few rounds).  With
    under 3 points left to the work here the window has no figure of its
    own and uses the usual one."""
    key = (kind, resets_at)
    if key not in _FIT:
        lst = WIN.get(key) or []
        if not lst:
            _FIT[key] = (0, [])
            return _FIT[key]
        st, en = win_bounds(kind, resets_at)
        top = max(lst, key=lambda x: x["pct"])
        here = lu_from(st, min(en, cut(top)))
        # the model family with the most work here in this window
        by_fam = {}
        for c in CALLS[bisect_left(CALL_TS, st):bisect_right(CALL_TS, min(en, cut(top)))]:
            by_fam[c["k"]] = by_fam.get(c["k"], 0.0) + list_units(c)
        fam = max(by_fam, key=by_fam.get) if by_fam else None
        fallback = usual(kind, fam)
        p1 = here / top["pct"] if top["pct"] > 0 and here > 0 else fallback
        tk = elsewhere_ticks(kind, resets_at, p1, fam)
        for _ in range(12):
            left = top["pct"] - sum(t[2] for t in tk)
            new = here / left if left >= 3 and here > 0 else fallback
            if abs(new - p1) <= 1e-6 * max(1.0, p1):
                break
            p1 = new
            tk = elsewhere_ticks(kind, resets_at, p1, fam)
        _FIT[key] = (p1, tk)
    return _FIT[key]


def outside(kind, resets_at):
    return sum(t[2] for t in else_fit(kind, resets_at)[1])


# 5H ticks that are elsewhere, by (window, reading time), for the fits below.
ELSE_5H = {(ra, t[1]) for (k, ra) in WIN if k == "five_hour" and win_bounds(k, ra)[1] > oldest
           for t in else_fit(k, ra)[1]}


# Each tick: (dp, [list-weighted output, write(+input), read],
#             {model: the same three numbers for that model's calls}, start, end, calls)
# The three groups are the ones the token-type fit below scales (K), so the
# model fit can apply K first and measure only what K leaves unexplained.
ticks = []
for (kind_, ra), lst in WIN.items():
    if kind_ != "five_hour":
        continue
    for a, b in zip(lst, lst[1:]):
        dp = b["pct"] - a["pct"]
        # an elsewhere tick's points are not this work's: left out of the fits
        if dp <= 0 or a["at"] < oldest or (ra, b["at"]) in ELSE_5H:
            continue
        x = [0.0, 0.0, 0.0]
        per_model = {}
        n_calls = 0
        for c in calls_between(cut(a), cut(b)):
            L = price(c["k"], c["v"], c["p"], c.get("fast", False))
            g = (c["o"] * L[1],
                 (c["w"] - c["w5"]) * L[2] + c["w5"] * L[4] + c["i"] * L[0],
                 c["r"] * L[3])
            pm = per_model.setdefault(c["k"], [0.0, 0.0, 0.0])
            for j in range(3):
                x[j] += g[j]
                pm[j] += g[j]
            n_calls += 1
        ticks.append((dp, x, per_model, a["at"], b["at"], n_calls))

# Token-type weights (K) stay at list prices.  Up to 0.7.4 a fit tried to
# measure them from single ticks, gated by R² 0.5; it never passed (894 of
# 937 real ticks move exactly 1 point, so a tick holds no signal), and it
# ignored the model weights, so on real data it would have priced cache reads
# near 0.  A replay on whole windows (2026-11-18, checked independently)
# found cache reads cannot yet be told apart from the model weights: Fable
# work is mostly output, Opus work mostly reads, so "reads are cheap" and
# "Fable costs more" explain the meter equally well, and adding K did not
# predict held-out windows better.  K stays at 1.0 until that changes; the
# manual and README say so (see "How accurate").
fit = {"source": "list", "ticks": len(ticks), "K": [1, 1, 1, 1], "MM": dict(MM), "model_windows": {}}
usable = [t for t in ticks if sum(t[1]) > 0]
# ---------------------------------------------------------------------------
# Model multipliers: how much each model moves the 5H meter per list-price
# unit, against Opus (Opus = 1.0x; 1.0x = what its list price says).
# Self-correcting, so it gets better on its own as the meter ticks:
# - Measured on whole 5H windows (0.8.0), not single ticks.  Each window's
#   points are matched to its work on each model: a weighted least-squares
#   fit, so a window that mixes models counts too.  One tick carries up to a
#   reply of slop and most move exactly 1 point; a window adds them up.  Up
#   to 0.7.21 only ticks done 85%+ on one model counted, and the weights
#   lagged when the plan changed (2026-12-01 replay on 82 windows: each
#   window predicted from the ones before it missed by 7.3% with ticks, 6.5%
#   with windows).
# - Before a model has a weight of its own (see MIN_SHARE) it is priced like
#   its same-price sibling when that one is measured (Mythos like Fable:
#   SIBLING), else at its starting weight (START: 1.0x, like Opus, unless
#   shared data has moved it).  Once measured it starts from that same
#   figure and is pulled toward its measured value by how certain the
#   measurement is (starting belief: within about 2x).  The pull is weak on
#   purpose: a few points already move it most of the way, so a model priced
#   like Opus with no sibling can still step at its second window.
# - Recent windows count more (30-day half-life), so the weights lean toward
#   recent use.  How fast they follow a real change in the plan is untested
#   (2026-12-01: 26 days of data cannot test a 30-day half-life).
# - Ticks are kept in ticks.json for 180 days, so the estimate survives
#   Claude Code deleting transcripts after about 30 days.  A tick rebuilt
#   from fewer calls than the kept copy (one of its transcripts was deleted)
#   does not replace it: the kept copy is the complete one.  A tick finds its
#   window through its reading; 5H readings are kept 120 days, so older ticks
#   (weighing under 1/16 by then) drop out of the fit.
# Measured on units with the token-type weights K already applied.  Ticks
# keep their three token groups, not one total, so the current K applies to
# old ticks too.
# ---------------------------------------------------------------------------
TICKS_FILE = os.path.join(data_dir, "ticks.json") if data_dir else ""
TICK_V = 2  # 2: [start, end, % moved, {model: [output, write+input, read]}, calls]; 1 kept list totals only
TICK_KEEP_DAYS = 180
SEVEN_KEEP_DAYS = 120  # 7D readings in the tick log
FIVE_KEEP_DAYS = 120   # 5H readings too: the History pane's 5H windows chart draws 90 days of climbs
HALF_LIFE_DAYS = 30
PRIOR_SD = math.log(2)   # starting belief: a model's weight is within ~2x of list
TICK_SD_FLOOR = 0.4      # a single tick is at least ~40% off (one reply of slop): Limit by time
# A model gets a weight of its own with 0.2%+ of the (recent-weighted) work
# and 10%+ of the work in 2+ windows.  Low on purpose: a model just picked up
# (Mythos on 2026-12-01: 0.5% of the work, 3 windows, 9 ticks) must not fall
# back to 1.0x, which would price it like Opus.  Thin evidence is handled by
# the blending toward list below, not by these bars.
MIN_SHARE = 0.002
MAIN_SHARE = 0.10
MIN_WINDOWS = 2
POINT_SD = 0.5           # the meter shows whole points: a rate from P points is at least ~0.5/sqrt(P) off
# Same list price per version (see PRICES): until measured, priced like the
# sibling instead of like Opus, and once measured, pulled toward it.
SIBLING = {"mythos": "fable"}


def tick_merge(fresh):
    """Fold this scan's ticks into ticks.json under the shared lock.  A tick
    this scan rebuilt replaces the stored copy unless it saw fewer calls
    (a contributing transcript is gone); older ones come from the file.
    Returns every kept tick as
    [start, end, % moved, {model: [output, write+input, read]}, calls]."""
    rows = {f"{a:.3f}|{b:.3f}": [a, b, dp, {k: [round(v, 1) for v in g] for k, g in pm.items()}, n]
            for dp, x, pm, a, b, n in fresh}
    if not TICKS_FILE:
        return sorted(rows.values())
    try:
        os.makedirs(data_dir, exist_ok=True)
        with open(LOCK_FILE, "a+") as lk:
            lock(lk)
            try:
                try:
                    with open(TICKS_FILE) as f:
                        got = json.load(f)
                    if got.get("v") != TICK_V:
                        got = {}
                except Exception:
                    got = {}
                kept = {f"{t[0]:.3f}|{t[1]:.3f}": t for t in got.get("ticks") or [] if len(t) == 5}
                for key, t in rows.items():
                    old = kept.get(key)
                    if old is None or t[4] >= old[4]:
                        kept[key] = t
                rows = kept
                floor_ = now - TICK_KEEP_DAYS * 86400
                out = sorted((t for t in rows.values() if t[1] >= floor_), key=lambda t: (t[0], t[1]))
                tmp = f"{TICKS_FILE}.{os.getpid()}.tmp"
                with open(tmp, "w") as f:
                    f.write(json.dumps({"v": TICK_V, "ticks": out}, separators=(",", ":")))
                os.replace(tmp, TICKS_FILE)
                return out
            finally:
                unlock(lk)
    except Exception:
        return sorted(rows.values(), key=lambda t: (t[0], t[1]))  # a locked or unwritable file: use this scan's ticks


all_ticks = tick_merge(usable)
# Ticks kept from earlier scans may be ones now found elsewhere: leave them
# out too (the tick log keeps them; this is decided again every scan).
_else_ends = {t for _, t in ELSE_5H}
all_ticks = [t for t in all_ticks if t[1] not in _else_ends]


def _solve(A, b):
    """Solve A x = b (Gaussian elimination, partial pivoting); None if singular."""
    n = len(b)
    M = [row[:] + [b[i]] for i, row in enumerate(A)]
    for c in range(n):
        p = max(range(c, n), key=lambda r: abs(M[r][c]))
        if abs(M[p][c]) < 1e-12:
            return None
        M[c], M[p] = M[p], M[c]
        for r in range(n):
            if r != c:
                f = M[r][c] / M[c][c]
                for k in range(c, n + 1):
                    M[r][k] -= f * M[c][k]
    return [M[i][n] / M[i][i] for i in range(n)]


def window_weights(wins, at=None, fit=fit, MM=MM):
    """wins: [(points, {model: K-weighted units}, last tick end)], one per 5H
    window.  Sets MM and fit["measured"] / ["anchor"] / ["model_windows"] /
    ["per1"]; a model with too little work to tell is priced like its
    sibling (SIBLING) when that one is measured, else at its starting weight
    (START: like Opus, 1.0x, today).
    at, fit, MM: the clock recent windows are weighed from, and where the
    result goes.  Left out, that is now and the live weights; the accuracy
    check below passes its own, to refit as of a past window without
    touching the weights in use."""
    at = now if at is None else at
    fit["windows"] = len(wins)
    fit["anchor"] = "average"
    fit["measured"] = {}
    dec = [0.5 ** (max(0.0, at - t) / 86400 / HALF_LIFE_DAYS) for _, _, t in wins]
    tot = {k: sum(d * x.get(k, 0.0) for d, (_, x, _) in zip(dec, wins)) for k in MODELS}
    all_ = sum(tot.values())
    share = lambda x, k: x.get(k, 0.0) / sum(x.values()) if sum(x.values()) > 0 else 0.0
    main = {k: sum(1 for _, x, _ in wins if share(x, k) >= MAIN_SHARE) for k in MODELS}
    fit["model_windows"] = main
    if all_ <= 0:
        return
    own = [k for k in MODELS if tot[k] / all_ >= MIN_SHARE and main[k] >= MIN_WINDOWS]
    while True:
        # Columns: each model measured on its own, plus the rest.  A model
        # not measured goes in its sibling's column when that one is measured
        # (priced like it).  With Opus measured the rest is priced like Opus
        # (1.0x); without it the rest shares one column, if it did any work
        # (an empty column would make the fit unsolvable).
        opus = "opus" in own
        sib = {k: SIBLING[k] for k in MODELS if k not in own and SIBLING.get(k) in own}
        rest = [k for k in MODELS if k not in own and k not in sib and any(x.get(k, 0.0) > 0 for _, x, _ in wins)]
        cols = own + ([] if opus or not rest else ["_rest"])
        X = []
        for _, x, _ in wins:
            r = [x.get(k, 0.0) for k in own]
            for k, s_ in sib.items():
                r[own.index(s_)] += x.get(k, 0.0)
            # at its starting weight (1.0x today, so the same as plain Opus work)
            o = sum(START[k] * x.get(k, 0.0) for k in rest)
            if opus:
                r[own.index("opus")] += o
            elif rest:
                r.append(o)
            X.append(r)
        Y = [y for y, _, _ in wins]
        # weights: recent windows count more; a window's points scatter about
        # as their square root, so a big window counts for less per point
        W = [d / (y + 1.0) for d, y in zip(dec, Y)]
        p, n = len(cols), len(wins)
        if p == 0 or n < p + 2 or (not opus and p < 2):
            return  # too few windows, or one model alone with nothing to compare it to: list prices
        A = [[sum(W[i] * X[i][a] * X[i][b] for i in range(n)) for b in range(p)] for a in range(p)]
        coef = _solve(A, [sum(W[i] * X[i][a] * Y[i] for i in range(n)) for a in range(p)])
        if coef is None:
            return
        bad = [cols[j] for j in range(p) if coef[j] <= 0 and cols[j] != "_rest"]
        if not bad:
            break
        own = [k for k in own if k not in bad]  # a rate at or below 0: back to list, fit again
    # Uncertainty from the fit's own scatter (weighted least-squares covariance)
    rss = sum(W[i] * (Y[i] - sum(coef[j] * X[i][j] for j in range(p))) ** 2 for i in range(n))
    s2 = rss / max(1, n - p)
    inv = [_solve(A, [1.0 if i == j else 0.0 for i in range(p)]) for j in range(p)]
    if any(c is None for c in inv):
        return
    cov = lambda a, b: s2 * inv[b][a]
    if opus:
        o = own.index("opus")
        ref = coef[o]
        fit["anchor"] = "opus"
        scale = 1.0
    else:
        o = None
        ref = sum(W[i] * Y[i] for i in range(n)) / sum(W[i] * sum(X[i]) for i in range(n))
        # Starting weights are written against Opus.  Here the ruler is the
        # average unit of this user's work instead, so each starting weight
        # is restated against that average: divided by the starting weight
        # of the average unit.  (All 1.0 today, so this is 1.0.)
        den = sum(W[i] * sum(wins[i][1].get(k, 0.0) for k in MODELS) for i in range(n))
        scale = sum(W[i] * sum(START[k] * wins[i][1].get(k, 0.0) for k in MODELS) for i in range(n)) / den if den > 0 else 1.0
    if ref <= 0 or (o is not None and coef[o] <= 0):
        return
    # Models with a sibling go last, so the sibling's weight is known.
    order = sorted((j for j, k in enumerate(cols) if k not in ("_rest", "opus")), key=lambda j: cols[j] in SIBLING)
    for j in order:
        k = cols[j]
        raw = math.log(coef[j] / ref)
        var = cov(j, j) / coef[j] ** 2  # of log(rate), by the delta method
        if o is not None:
            var += cov(o, o) / coef[o] ** 2 - 2 * cov(j, o) / (coef[j] * coef[o])
        pts = sum(y * share(x, k) for y, x, _ in wins)
        se = max(math.sqrt(max(var, 0.0)), POINT_SD / math.sqrt(max(pts, 1.0)))
        # the starting belief: its sibling's weight if measured, else its starting weight (START)
        start = math.log(MM[SIBLING[k]]) if SIBLING.get(k) in fit["measured"] else math.log(START[k] / scale)
        trust = PRIOR_SD ** 2 / (PRIOR_SD ** 2 + se ** 2)  # 0 = the starting belief, 1 = measured
        post, post_se = start + (raw - start) * trust, math.sqrt(trust) * se
        MM[k] = min(4.0, max(0.25, math.exp(post)))
        fit["measured"][k] = {"x": round(math.exp(raw), 3), "windows": main[k], "used": round(MM[k], 3), "trust": round(trust, 2),
                              "lo": round(math.exp(post - 1.645 * post_se), 3), "hi": round(math.exp(post + 1.645 * post_se), 3)}
    for k, s_ in sib.items():
        MM[k] = MM[s_]  # not measured: priced like its sibling
    if not opus:
        # not measured, no sibling: its starting weight, on the same ruler as the rest
        for k in MODELS:
            if k not in fit["measured"] and k not in sib:
                MM[k] = min(4.0, max(0.25, START[k] / scale))
    if opus:
        fit["measured"]["opus"] = {"x": 1.0, "windows": main["opus"], "used": 1.0, "trust": 1.0, "lo": 1.0, "hi": 1.0}
        # What the ruler hides: Opus's own rate, as list-price units per 1% of
        # 5H, with its 90% range.  Every weight above is a ratio to this.
        se_o = math.sqrt(max(cov(o, o), 0.0)) / coef[o]
        fit["per1"] = {"units": round(1 / coef[o]), "lo": round(math.exp(-math.log(coef[o]) - 1.645 * se_o)),
                       "hi": round(math.exp(-math.log(coef[o]) + 1.645 * se_o))}


# Each kept tick's window, through the reading that closed it.
AT_WIN = {round(s["at"], 3): ra for (k, ra), lst in WIN.items() if k == "five_hour" for s in lst}
_wins = {}
for a, b, dp, groups, _n in all_ticks:
    ra = AT_WIN.get(round(b, 3))
    if ra is None or dp <= 0:
        continue  # its reading is gone (over 120 days old): left out
    pm = {k: g[0] * K[1] + g[1] * K[2] + g[2] * K[3] for k, g in groups.items()}
    w_ = _wins.setdefault(ra, [0.0, {}, 0.0])
    w_[0] += dp
    for k, v in pm.items():
        w_[1][k] = w_[1].get(k, 0.0) + v
    w_[2] = max(w_[2], b)
fit["kept"] = len(all_ticks)
window_weights([tuple(v) for v in _wins.values() if sum(v[1].values()) > 0])
fit["MM"] = {k: round(v, 3) for k, v in MM.items()}
if any(MM[k] != START[k] for k in MM):
    fit["source"] = "fit-windows"
_worked = sorted(ra for ra, v in _wins.items() if sum(v[1].values()) > 0)
if _worked:
    # the dates the weights come from (the manual's Data status: Weights from)
    fit["span"] = [win_bounds("five_hour", _worked[0])[0], max(_wins[ra][2] for ra in _worked)]

# ---------------------------------------------------------------------------
# Accuracy check (the manual's Data status): do the weights predict the 5H
# meter better than plain list prices?
# - Each of the newest SCORE_N finished windows with SCORE_MIN_PTS+ points is
#   predicted from the windows before it only: a forward test, the same one
#   the 2026-12-01 replay used, so its figures match the README's.
# - Whole windows, not single ticks: almost every tick is a 1-point step,
#   mostly the meter's rounding, so one tick says next to nothing.
# - Two predictions per window, each a rate times its work.  The rate is the
#   earlier windows' points over their work; the work is weighed once at the
#   weights fitted on those earlier windows, once at list prices (1.0x).  Only
#   the weights differ, so the comparison is fair: a plan change hits both.
# - Miss = the misses added up over the points added up, so a big window
#   counts for more than a 10-point one.
# - Bounded: at most SCORE_N refits per scan (about 30 ms on 100 windows), so
#   it does not grow with months of data.
# - The window still open is never scored: its points are not final.
# ---------------------------------------------------------------------------
SCORE_N = 30           # windows scored: the newest ones
SCORE_MIN_PTS = 10     # under 10 points the meter's rounding alone is 10%+
SCORE_MIN_PRIOR = 15   # windows before it, so a forecast has something to stand on
SCORE_MIN_SCORED = 10  # scored windows before a level is shown (Learning until then)
SCORE_HIGH_MISS = 0.10  # High: an average miss at or under 10% ...
SCORE_HIGH_SHARE = 2 / 3  # ... and closer than list prices in 2 of 3 windows


def accuracy(rows):
    """rows: [(window start, points, {model: units}, last tick end)], the
    finished 5H windows oldest first.  Returns the Data status figures."""
    picks = [i for i, r in enumerate(rows) if i >= SCORE_MIN_PRIOR and r[1] >= SCORE_MIN_PTS][-SCORE_N:]
    miss_w = miss_l = pts = 0.0
    better, same = 0, True
    for i in picks:
        st, y, x, _ = rows[i]
        prior = rows[:i]
        mm = dict(START)
        window_weights([(p[1], p[2], p[3]) for p in prior], at=st, fit={}, MM=mm)
        guesses = []
        for wts in (mm, {}):  # the weights, then list prices (every model at 1.0x)
            work = lambda xs: sum(wts.get(k, 1.0) * v for k, v in xs.items())
            done = sum(work(p[2]) for p in prior)
            rate = sum(p[1] for p in prior) / done if done > 0 else 0.0
            guesses.append(rate * work(x))
        gw, gl = guesses
        miss_w += abs(gw - y)
        miss_l += abs(gl - y)
        pts += y
        better += abs(gw - y) < abs(gl - y)
        same = same and abs(gw - gl) <= 1e-6 * max(y, 1.0)  # every weight 1.0x: the two are one forecast
    n = len(picks)
    out_ = {"n": n, "need": SCORE_MIN_SCORED, "of": SCORE_N}
    if n:
        out_.update({"miss": round(miss_w / pts, 4), "list": round(miss_l / pts, 4), "better": better})
    if samples and not any(s.get("kind") == "five_hour" for s in samples):
        out_["level"] = "none"      # readings, but no 5H meter on this plan (no readings at all: learning)
    elif n < SCORE_MIN_SCORED:
        out_["level"] = "learning"
    elif same:
        out_["level"] = "list"      # one model, or a new install: the weights are list prices
    elif miss_w / pts <= SCORE_HIGH_MISS and better >= SCORE_HIGH_SHARE * n and miss_w < miss_l:
        out_["level"] = "high"
    elif miss_w < miss_l:
        out_["level"] = "medium"
    else:
        out_["level"] = "low"       # no better than list prices: the weights may be stale (a plan change?)
    return out_


fit["score"] = accuracy(sorted(
    ((win_bounds("five_hour", ra)[0], v[0], v[1], v[2]) for ra, v in _wins.items()
     if sum(v[1].values()) > 0 and win_bounds("five_hour", ra)[1] <= now),
    key=lambda r: r[0]))

# --list (API-key mode): the session is billed in dollars, so every cost is
# the plain list price.  Weights measured on this computer under a
# subscription (the tick log is shared by every session) say how the
# subscription's meter counts a model, not what the API charges, so they are
# set back to exactly 1 here, before any cost below is worked out.  START is
# not used either: it may move off 1.0 for subscriptions one day.
if list_only:
    for k in MM:
        MM[k] = 1.0
    fit["MM"] = {k: 1.0 for k in MM}
    fit["source"] = "list"

# ---------------------------------------------------------------------------
# Limit by time (the History pane): how much work 1% of 5H holds, by weekday
# and 4-hour block of local time.  Answers "is my limit bigger at night or on
# weekends?"
# - From the kept ticks (180 days), not windows: a 5H window can span a
#   morning and an afternoon, a tick almost never does.
# - Work is model-adjusted (the same weights the costs use), or a slot where
#   you happened to use Fable would look like a smaller limit when it is only
#   a pricier model.
# - Left out: ticks longer than 90 minutes or crossing a block (they belong
#   to two slots), and ticks with almost no local work behind them (outside
#   use: claude.ai or the phone app moved the meter, not this computer).
# - Pooled per slot (all work over all % moved) with a 90% range, so a slot
#   with few ticks says so instead of looking certain.
# - The range comes from the spread between DAYS, not ticks (0.7.13).  Ticks
#   from one session share its models and way of working, so 80 ticks from
#   one Monday morning are one sample, not 80: counted per tick, a single
#   morning looked certain.  A slot with one day has no spread to measure and
#   reports a range as wide as its figure.  The per-tick floor (one tick is
#   ~40% off) still applies, so many days of a few ticks each stay wide too.
# ---------------------------------------------------------------------------
BT_MAX_MIN = 90
BT_BLOCK_H = 4


def by_time(ticks_):
    rows = []
    for a, b, dp, groups, _n in ticks_:
        if dp <= 0 or b - a > BT_MAX_MIN * 60:
            continue
        da, db = datetime.fromtimestamp(a), datetime.fromtimestamp(b)
        if da.date() != db.date() or da.hour // BT_BLOCK_H != db.hour // BT_BLOCK_H:
            continue
        u = sum((g[0] * K[1] + g[1] * K[2] + g[2] * K[3]) * MM.get(k, 1.0) for k, g in groups.items())
        rows.append((da.weekday(), da.hour // BT_BLOCK_H, dp, u, da.date()))
    if not rows:
        return None
    mid = median([u / dp for _w, _b, dp, u, _d in rows])
    rows = [r for r in rows if r[3] >= 0.25 * mid * r[2]]  # outside use, the ledger's rule
    if not rows:
        return None
    every = sum(r[3] for r in rows) / sum(r[2] for r in rows)
    # how many separate days each weekday row pools (the chart's right edge):
    # a row is every Monday in the kept ticks, not one date
    days = [len({r[4] for r in rows if r[0] == wd}) for wd in range(7)]
    cells = {}
    for wd, blk, dp, u, d in rows:
        cells.setdefault((wd, blk), []).append((dp, u, d))
    grid = [[None] * (24 // BT_BLOCK_H) for _ in range(7)]
    for (wd, blk), lst in cells.items():
        n = len(lst)
        sy = sum(dp for dp, u, _d in lst)
        rk = sum(u for dp, u, _d in lst) / sy
        # one sample per day: that day's work and % moved in this slot, added up
        per_day = {}
        for dp, u, d in lst:
            a_ = per_day.setdefault(d, [0.0, 0.0])
            a_[0] += dp
            a_[1] += u
        nd = len(per_day)
        # ratio estimator's spread over the days, as in the model weights
        # above; one day alone has no spread, so its range is its whole figure
        var = (sum((u - rk * dp) ** 2 for dp, u in per_day.values()) / sy ** 2 * nd / (nd - 1)
               if nd > 1 else rk ** 2)
        # one tick is at least ~40% off, so a slot never claims more than its
        # tick count allows either
        se = max(math.sqrt(var), rk * TICK_SD_FLOOR / math.sqrt(n))
        grid[wd][blk] = {"per1": round(rk), "n": n, "days": nd, "pct": round(sy, 1), "err": round(1.645 * se)}
    return {"per1": round(every), "ticks": len(rows), "block": BT_BLOCK_H, "grid": grid, "days": days}


out_by_time = by_time(all_ticks)

# ---------------------------------------------------------------------------
# Window totals.
# ---------------------------------------------------------------------------
def totals(a, b=None, pred=None):
    r = {"input": 0, "output": 0, "cache_write": 0, "cache_write_5m": 0, "cache_read": 0, "messages": 0, "units": 0.0, "listUnits": 0.0, "models": {}}
    # Calls with a <= time <= b, found by binary search on the sorted times
    # (see calls_between) instead of checking every call on every use.
    lo = bisect_left(CALL_TS, a)
    hi = len(CALLS) if b is None else bisect_right(CALL_TS, b)
    for c in CALLS[lo:hi]:
        if pred and not pred(c):
            continue
        r["input"] += c["i"]; r["output"] += c["o"]; r["cache_write"] += c["w"]; r["cache_write_5m"] += c["w5"]; r["cache_read"] += c["r"]
        r["messages"] += 1
        u = units(c)
        r["units"] += u
        r["listUnits"] += list_units(c)
        # Calls billed at a long-prompt price are kept apart ("#long"), so the
        # ledger can re-price them at that price later.
        mm = r["models"].setdefault(c["model"] + ("#long" if is_long(c) else "") + ("#fast" if c["fast"] else ""),
                                    {"input": 0, "output": 0, "cache_write": 0, "cache_write_5m": 0, "cache_read": 0, "units": 0.0})
        mm["input"] += c["i"]; mm["output"] += c["o"]; mm["cache_write"] += c["w"]; mm["cache_write_5m"] += c["w5"]; mm["cache_read"] += c["r"]; mm["units"] += u
    r["units"] = round(r["units"])
    r["listUnits"] = round(r["listUnits"])
    for mm in r["models"].values():
        mm["units"] = round(mm["units"])
    return r


out = {"now": now}
for s in starts:
    t = totals(s)
    t["turns"] = sum(1 for p in all_prompts if p >= s)
    out[str(int(s))] = t

# ---------------------------------------------------------------------------
# This session, turn by turn (subagents included).
# ---------------------------------------------------------------------------
mine = [c for c in CALLS if c["main"] or c["sub"]]
main_calls = [c for c in mine if c["main"]]
base = main_calls[0]["p"] if main_calls else 0  # the context the session started from
turns = []
if mine:
    bounds = prompts + [float("inf")]
    # calls before the first prompt we know of (a resumed session) join the first turn
    for idx in range(len(prompts)):
        a, b = (-float("inf") if idx == 0 else bounds[idx]), bounds[idx + 1]
        tc = [c for c in mine if a <= c["t"] < b]
        if not tc:
            continue
        mc = [c for c in tc if c["main"]]
        ctx0 = mc[0]["p"] if mc else 0
        # A compaction during this turn shrinks the context: history is what was there before
        hist_tok = max(0, ctx0 - base)
        u_all = 0.0; u_hist = 0.0; u_fresh = 0.0; out_tok = 0; by_model = {}
        # The same turn priced on every model, two ways: "here" = the turn as it
        # ran (old conversation included) but with a WARM cache, "fresh" = the
        # turn in a new session after a hand-off (old conversation gone, the
        # hand-off allowance read).  "here" is warm on purpose: when a turn ran
        # on a cold cache, its re-cache is a one-time cost the mod adds back
        # only when the cache is cold now, so it is never counted twice.
        on_here = {k: 0.0 for k in MODELS}
        on_fresh = {k: 0.0 for k in MODELS}
        for c in tc:
            u = units(c)
            u_all += u
            out_tok += c["o"]
            by_model[c["k"]] = by_model.get(c["k"], 0.0) + u
            fc = c
            wc = c
            if c["main"]:
                ww = w(c["k"], c["p"], c["v"], c["fast"])
                h = min(hist_tok, c["p"])
                # history normally comes from the warm cache; past what was
                # read, it was sent again: as a cache write, or (rarely) as
                # plain input.  `split` says how much of a resent part came
                # from each, so tokens are moved, never invented or lost.
                def split(n):
                    from_w = min(n, c["w"])
                    return from_w, min(n - from_w, c["i"])
                from_read = min(h, c["r"])
                hw, hi = split(h - from_read)
                u_hist += from_read * ww[3] + hw * ww[2] + hi * ww[0]
                # Warm baseline (a forecast, never the measured cost): the whole
                # prompt this turn started from counts as a cache read, on the
                # first turn too, because the next turn re-sends all of it.
                reuse = min(ctx0, c["p"])
                rw, ri = split(reuse - min(reuse, c["r"]))
                wc = dict(c, r=c["r"] + rw + ri, w=c["w"] - rw, w5=min(c["w5"], c["w"] - rw), i=c["i"] - ri)
                # Fresh session: the history is gone, the hand-off allowance read.
                fc = dict(c, r=c["r"] - from_read + HANDOFF_EXTRA, w=c["w"] - hw, w5=min(c["w5"], c["w"] - hw), i=c["i"] - hi,
                          p=max(0, c["p"] - h + HANDOFF_EXTRA))
            # The fresh-session price uses the fresh prompt's own length, so a
            # call that drops under a long-prompt threshold (Haiku 5.5 past
            # 100k) is priced at the normal rate.
            u_fresh += cost(fc, w(fc["k"], fc["p"], fc["v"], fc["fast"]))
            for k in MODELS:
                on_here[k] += units(wc, k)
                on_fresh[k] += units(fc, k)
        model = max(by_model, key=by_model.get) if by_model else ""
        turns.append({
            "t": round(prompts[idx]), "u": round(u_all), "h": round(min(u_hist, u_all)),
            "f": round(u_fresh),
            "n": len(tc), "subs": sum(1 for c in tc if c["sub"]), "out": out_tok,
            "ctx": ctx0, "k": model,
            "on": {k: round(v) for k, v in on_here.items()},
            "onf": {k: round(v) for k, v in on_fresh.items()},
        })

# Is the newest turn still running?  The mod knows (busy); the transcript
# agrees when its newest main reply has not ended the turn yet.
live = busy or (last_main is not None and last_main.get("stop") not in ("end_turn", "stop_sequence", "max_tokens", "refusal")
                and turns and last_main["t"] >= turns[-1]["t"])
if turns:
    turns[-1]["live"] = bool(live)

# Growth per turn: the context at the start of a turn, minus the one before,
# skipping turns with an auto-compact in between.  Median of the last 8.
growth = []
for a, b in zip(turns, turns[1:]):
    if any(a["t"] <= ct < b["t"] for ct, _, _ in compactions):
        continue
    if a["ctx"] and b["ctx"] and b["ctx"] > a["ctx"]:
        growth.append(b["ctx"] - a["ctx"])
grow = median(growth[-8:]) if growth else 0

ses = None
if main_path or mine:
    since = since5h or 0
    win_calls = [c for c in mine if c["t"] >= since]
    all_on = {k: round(sum(units(c, k) for c in win_calls)) for k in MODELS}
    t5 = {"input": 0, "output": 0, "cache_write": 0, "cache_read": 0, "messages": 0, "units": 0}
    for c in win_calls:
        t5["input"] += c["i"]; t5["output"] += c["o"]; t5["cache_write"] += c["w"]; t5["cache_read"] += c["r"]
        t5["messages"] += 1
    t5["units"] = round(sum(units(c) for c in win_calls))
    hour_all = sum(units(c) for c in CALLS if c["t"] >= now - 3600)
    hour_me = sum(units(c) for c in mine if c["t"] >= now - 3600)
    ses = {
        "since5h": t5, "allOn": all_on, "base": base, "grow": round(grow),
        "turns": turns[-80:], "turnCount": len(turns),
        "turnsIn5h": sum(1 for t in turns if t["t"] >= since),
        "share1h": round(hour_me / hour_all, 4) if hour_all > 0 else None,
        "hourUnits": round(hour_all),
        "compactions": len([c for c in compactions if c[2] == "auto"]),
        "compactionsAll": len(compactions),
        "lastCompact": compactions[-1][0] if compactions else None,
        "lastSeen": last_main["t"] if last_main else None,
        # A prompt cache belongs to one model: the mod compares this with the
        # model you are on now to know whether the cache is still yours.
        "lastModel": (last_main["k"] + ("-" + last_main["v"] if last_main["v"] else "")) if last_main else None,
        # The newest main reply ran in fast mode: the mod prices a reload or a
        # hand-off on this model at the fast price (FAST times every price).
        "fast": bool(last_main and last_main["fast"]),
        "fastX": FAST,
        "subagentCalls": sum(1 for c in mine if c["sub"]),
    }

# ---------------------------------------------------------------------------
# Why a session costs more: the band's Context bar and Per turn row.
# This session's start-up parts, how its context splits, and what it costs
# per turn, each against the usual: the median of the newest WHY_N other
# sessions the scan reaches (the last 7 days or more).  Numbers and names of
# parts only (MCP server names, CLAUDE.md kinds), never text or file paths.
# ---------------------------------------------------------------------------
why = None
if main_path and entries.get(main_path):
    # Every session of the last WHY_DAYS days, whole (not only the part inside
    # this scan's windows): its work, turns, largest context and start-up.
    # A reply copied into a forked or resumed log counts once, for the
    # session its record names, else the one that began first (as the merge
    # above and --sessions do, see whose_of).
    pool = dict(wide)
    pool.update({pth: e for pth, e in entries.items() if e is not None})
    began_w = {}
    for pth, e in pool.items():
        times = [c[0] for c in e["calls"] if c[0]] + [t for t in e["prompts"] if t]
        if times:
            sid = sid_of(pth)
            began_w[sid] = min(began_w.get(sid, math.inf), min(times))
    first_w = lambda a, b: min((began_w.get(a, math.inf), a), (began_w.get(b, math.inf), b))[1]
    logged_w = {sid_of(pth) for pth in pool}  # sessions with a log (see whose_of)
    seen_c, seen_t = {}, {}
    for pth, e in pool.items():
        sid = sid_of(pth)
        sids_ = e.get("sids") or []
        for c in e["calls"]:
            key = c[9]
            whose = whose_of(sids_, c[13], sid, logged_w)
            seen_c[key] = (whose, c) if key not in seen_c else (first_w(whose, seen_c[key][0]), c if c[0] >= seen_c[key][1][0] else seen_c[key][1])
        if f"{os.sep}subagents{os.sep}" not in pth:
            for t, whose in prompt_owners(e, sid, logged_w):
                seen_t[t] = whose if t not in seen_t else first_w(whose, seen_t[t])
    sess = {}
    for sid, (t, model, i, o, w_, w5, r, side, stop, key, fast, px, th, si) in seen_c.values():
        fam = key_of(model)
        if not fam:
            continue
        x = sess.setdefault(sid, {"u": 0.0, "n": 0, "su": None, "pk": 0, "th": 0.0})
        x["u"] += units({"k": fam, "v": ver_of(model), "i": i, "o": o, "w": w_, "w5": min(w5, w_), "r": r,
                         "p": px, "fast": bool(fast)})
        # thinking: the output the model spent reasoning before it answered,
        # priced as output (the effort setting drives how much)
        x["th"] += units({"k": fam, "v": ver_of(model), "i": 0, "o": min(th, o), "w": 0, "w5": 0, "r": 0,
                          "p": px, "fast": bool(fast)})
        if not side:
            x["pk"] = max(x["pk"], px)  # its largest context
    for t, sid in seen_t.items():
        if sid in sess:
            sess[sid]["n"] += 1
    # This session's advisor calls: shown on their own, never in the work
    # count (the limit check divides that by the meter, and in one account's
    # logs advisor work did not move the 5H meter).  Each counts once, for
    # the session its reply counts for (an advisor call's key is its reply's
    # id and a position, so the reply's session is looked up above).
    seen_a = {}
    for pth, e in pool.items():
        sid = sid_of(pth)
        for a_ in e.get("adv") or []:
            reply_ = str(a_[7]).rsplit(":", 1)[0]
            whose = seen_c[reply_][0] if reply_ in seen_c else sid
            seen_a[a_[7]] = (whose, a_) if a_[7] not in seen_a else (first_w(whose, seen_a[a_[7]][0]), seen_a[a_[7]][1])
    adv_n, adv_tok, adv_u = 0, 0, 0.0
    for sid, (t, model, i, o, w_, w5, r, key) in seen_a.values():
        fam = key_of(model)
        if sid != session_id or not fam:
            continue  # another session's, or a model with no known price
        adv_n += 1
        adv_tok += i + o + w_ + r
        adv_u += units({"k": fam, "v": ver_of(model), "i": i, "o": o, "w": w_, "w5": min(w5, w_), "r": r,
                        "p": i + w_ + r, "fast": False})
    for pth, e in pool.items():
        if f"{os.sep}subagents{os.sep}" not in pth and (e.get("su") or {}).get("tok") and sid_of(pth) in sess:
            sess[sid_of(pth)]["su"] = e["su"]
    # Others: the newest WHY_N, newest last.
    others = sorted(((began_w.get(sid, 0), x) for sid, x in sess.items() if sid != session_id), key=lambda y: y[0])
    per = [x["u"] / x["n"] for _, x in others if x["n"] > 0 and x["u"] > 0][-WHY_N:]
    thinks = [x["th"] / x["n"] for _, x in others if x["n"] > 0 and x["u"] > 0][-WHY_N:]
    peaks = [x["pk"] for _, x in others if x["pk"] > 0][-WHY_N:]
    sus = [x["su"] for _, x in others if x["su"]][-WHY_N:]
    shaped = [su_parts(su_) for su_ in sus]
    shaped = [p_ for p_ in shaped if p_]
    me_su = entries[main_path].get("su") or {}
    mine_parts = su_parts(me_su)
    keys = set(mine_parts)
    usual_part = {k: median([p_.get(k, 0.0) for p_ in shaped]) for k in keys} if len(shaped) >= WHY_MIN else {}
    parts = sorted(([k, part_name(k, me_su.get("lab", {})), round(v), 1 if optional_part(k) else 0,
                     round(usual_part[k]) if k in usual_part else None] for k, v in mine_parts.items()),
                   key=lambda r: -r[2])
    me = sess.get(session_id) or {"u": 0.0, "n": 0}
    # The context as of the newest main reply: start-up, then the rest split
    # by bytes into conversation and tool results.
    split = None
    if main_calls and me_su.get("tok"):
        ctx_now = main_calls[-1]["p"]
        su_tok = min(me_su["tok"], ctx_now)
        cv_b, tr_b = (entries[main_path].get("cx") or [0, 0])
        rest = max(0, ctx_now - su_tok)
        tr = rest * tr_b / (cv_b + tr_b) if cv_b + tr_b > 0 else 0
        split = [round(su_tok), round(rest - tr), round(tr)]
    why = {
        "startup": me_su.get("tok") or 0,
        "parts": parts,                      # [part, name, tokens, optional 0/1, usual or None]
        "usualStartup": round(median([su_["tok"] for su_ in sus])) if len(sus) >= WHY_MIN else None,
        "perTurn": round(me["u"] / me["n"]) if me["n"] > 0 else None,
        "usualPerTurn": round(median(per)) if len(per) >= WHY_MIN else None,
        # Per turn varies a lot between sessions (in real logs the upper
        # quartile is 2 to 2.5x the median), so "above usual" means above the
        # usual range: past the upper quartile is high, past 9 in 10 very high.
        "perTurnHigh": round(quantile(per, 0.75)) if len(per) >= WHY_MIN else None,
        "perTurnTop": round(quantile(per, 0.9)) if len(per) >= WHY_MIN else None,
        "split": split,                      # [start-up, conversation, tool results] tokens
        "recaches": recaches_of(main_calls),
        "subagents": sum(1 for pth, e in entries.items() if e is not None and sub_dir and sub_dir in pth),
        "peak": max((c["p"] for c in main_calls), default=0),
        "usualPeak": round(median(peaks)) if len(peaks) >= WHY_MIN else None,
        "n": len(per),
        "advisor": [adv_n, adv_tok, round(adv_u)] if adv_n else None,  # [calls, tokens, list units]
        # thinking: its share of this session's work, and the usual thinking
        # per turn (list units), to compare this session's against
        "think": round(me.get("th", 0.0) / me["u"], 3) if me["u"] > 0 else 0.0,
        "usualThink": round(median(thinks)) if len(thinks) >= WHY_MIN else None,
    }
if ses is not None:
    ses["why"] = why  # travels with the session (the band reads it from there)
out["_session"] = ses
out["_which"] = "session" if main_path else "none"
out["_compactAt"] = round(median(auto_pre[-6:])) if auto_pre else None
out["_fit"] = fit
out["_weights"] = {k: [round(x, 5) for x in w(k, 0)] for k in MODELS}
# Long-prompt tier per family (current version): the threshold and the weights
# past it, so the mod prices a reload or a model switch at the context's real
# length (a 200k-token Haiku 5.5 reload pays 5x).
out["_long"] = {k: {"over": LONG[(k, DEFAULT[k])][0], "w": [round(x, 5) for x in w(k, float("inf"))]}
                for k in MODELS if (k, DEFAULT[k]) in LONG}
out["_handoff"] = {"extra": HANDOFF_EXTRA, "noteOut": HANDOFF_NOTE_OUT}

# ---------------------------------------------------------------------------
# Ledger: one record per finished window.  The meter figure is the last
# reading seen, and the units are counted only up to that same moment: work
# done after the last reading moved the meter unseen, so counting it would
# make a percent look bigger than it was (and a later window look shrunk).
# Each row also counts its elsewhere points ("outside", see else_fit).
# ---------------------------------------------------------------------------
new_rows = []
for (kind, ra), (st, en) in sorted(closing.items(), key=lambda kv: kv[1][0]):
    lst = [s for s in samples if s.get("kind") == kind and s.get("resetsAt") == ra]
    top = max(lst, key=lambda s: s["pct"])
    tot = totals(st, min(en, cut(top)))
    mu = sorted(tot["models"].items(), key=lambda kv: -kv[1]["units"])
    models = [key_of(m).capitalize() for m, v in mu if tot["units"] and v["units"] / tot["units"] >= 0.1]
    # per exact model id, so the audit can re-price each version on its own
    by_model = {}
    for m, v in tot["models"].items():
        bm = by_model.setdefault(m, [0, 0, 0, 0, 0])
        for j, f_ in enumerate(("input", "output", "cache_write", "cache_read", "cache_write_5m")):
            bm[j] += v[f_]
    # per 1% in list units (the fixed yardstick)
    per1 = tot["listUnits"] / top["pct"] if top["pct"] > 0 else 0
    new_rows.append({
        "kind": kind, "resetsAt": ra, "start": st, "end": en, "pct": top["pct"], "seen": top["at"],
        "units": tot["listUnits"], "per1": round(per1) if per1 else None,
        "tokens": [tot["input"], tot["output"], tot["cache_write"], tot["cache_read"]], "byModel": by_model,
        "models": sorted(set(models), key=models.index), "outside": outside(kind, ra),
        "weights": "list", "at": now, "readings": len(lst), "rule": RULE, "orule": ORULE,
    })
out["_ledgerNew"] = new_rows

# Limit check: units per 1% in this 5H window against your usual range
# (finished 5H windows that reached 20%+, so the per-1% figure means something).
# Compared at the CURRENT weights (fitted per model when there are enough
# ticks), recomputed from each row's per-model tokens, so a Fable-heavy window
# and an Opus-heavy one are measured with the same ruler.
def row_units(r):
    bm = r.get("byModel")
    if not bm:
        return r.get("units") or 0
    tot = 0.0
    # keys are model ids, "#long" for calls billed at a long-prompt price
    # (older rows: family names, priced on that family's usual version)
    for m, t in bm.items():
        fam = key_of(m)
        if not fam:
            continue
        # [input, output, cache write, cache read, of the writes 5-minute] (older rows: 4 numbers)
        ww = w(fam, float("inf") if "#long" in m else 0, ver_of(m) or None, "#fast" in m)
        tot += cost({"i": t[0], "o": t[1], "w": t[2], "r": t[3], "w5": t[4] if len(t) > 4 else 0}, ww)
    return tot


rebuilt = {(r["kind"], r["resetsAt"]) for r in new_rows}
kept = [r for r in ledger if (r.get("rule") or 0) >= RULE and (r.get("kind"), r.get("resetsAt")) not in rebuilt]
full = [r for r in kept + new_rows if r.get("kind") == "five_hour" and here_pts(r) >= 20]
vals = sorted(row_units(r) / here_pts(r) for r in full if row_units(r) > 0)
# Limit size (the History pane): each finished 5H window's work per 1% of
# work here, at the CURRENT model weights (as the Limit check above).  At
# plain list prices a window run mostly on Fable buys about half the units of
# an Opus one (the meter weighs Fable ~1.7x and Opus ~0.8x its list price),
# so model mix read as a shrinking limit.  Keyed by resetsAt.  Only windows
# with SIZE_MIN+ points of work here: the meter shows whole points and reads
# about a quarter point above zero work, so on real data windows of 1 to 2
# points read ~40% low and 3 to 7 points ~15% low; from 8 the spread is the
# limit's own (5 to 7%).
SIZE_MIN = 8
out["_limitSize"] = {r["resetsAt"]: round(row_units(r) / here_pts(r)) for r in kept + new_rows
                     if r.get("kind") == "five_hour" and here_pts(r) >= SIZE_MIN and row_units(r) > 0}


def row_mix(r):
    """Each model family's share of a window's work, in whole percent, at the
    same weights as row_units (so the shares are how much of the limit each
    model used, not its list price).  Families under 1% are left out."""
    fam_u = {}
    for m, t in (r.get("byModel") or {}).items():
        fam = key_of(m)
        if not fam:
            continue
        ww = w(fam, float("inf") if "#long" in m else 0, ver_of(m) or None, "#fast" in m)
        fam_u[fam] = fam_u.get(fam, 0.0) + cost({"i": t[0], "o": t[1], "w": t[2], "r": t[3], "w5": t[4] if len(t) > 4 else 0}, ww)
    tot = sum(fam_u.values())
    if tot <= 0:
        return {}
    return {f.capitalize(): round(u / tot * 100) for f, u in sorted(fam_u.items(), key=lambda kv: -kv[1]) if u / tot >= 0.01}


# Model mix per 5H window (the 5H windows tooltip), keyed by resetsAt.  Only
# rows with transcripts behind them (byModel), and only mixed windows: a
# one-model window says so already in its model list.
out["_limitMix"] = {r["resetsAt"]: mx for r in kept + new_rows
                    if r.get("kind") == "five_hour" for mx in [row_mix(r)] if len(mx) > 1}
chk = None
if starts and since5h:
    cur = out.get(str(int(since5h)))
    cur_s = [s for s in samples if s.get("kind") == "five_hour" and abs(win_bounds("five_hour", s.get("resetsAt"))[0] - since5h) < 120]
    cur_pct = max([s["pct"] for s in cur_s] or [0])
    # Count work only up to the newest reading, the same rule as the ledger:
    # anything after it has not shown on the meter yet.
    cur_at = max([cut(s) for s in cur_s if s["pct"] == cur_pct] or [now])
    cur = totals(since5h, cur_at) if cur_s else cur
    rs = cur_s[0]["resetsAt"] if cur_s else None
    odd_now = outside("five_hour", rs) if rs else 0
    per1_now = cur["units"] / (cur_pct - odd_now) if cur and cur_pct - odd_now > 0 else None
    if vals:
        q = lambda p: vals[min(len(vals) - 1, max(0, int(round(p * (len(vals) - 1)))))]
        lo_, hi_ = (q(0.25), q(0.75)) if len(vals) >= 4 else (vals[0], vals[-1])
    else:
        lo_ = hi_ = None
    chk = {"per1": round(per1_now) if per1_now else None, "pct": cur_pct, "herePct": cur_pct - odd_now, "lo": round(lo_) if lo_ else None, "hi": round(hi_) if hi_ else None, "n": len(vals), "weights": fit["source"],
           "outside": odd_now}
out["_check"] = chk
# % of 5H per work unit for the band's costs: the points the work here moved,
# over that work counted up to the newest reading (the ledger's rule).  Work
# after the reading has not shown on the meter yet; counting it made every
# cost read low.  None under SIZE_MIN points: too coarse (see _limitSize), so
# the mod keeps the last window's rate until then.
out["_rate5"] = None
if chk and cur and chk["herePct"] >= SIZE_MIN and cur["units"] > 0:
    out["_rate5"] = chk["herePct"] / cur["units"]

# Elsewhere per day, in history.json:
#   e: elsewhere list units: each elsewhere tick's % moved times its
#      window's list units per 1%, on the day of the reading that showed it.
#      Same rule and per-1% figure as the ledger, so the band's "elsewhere"
#      and the History pane agree.
#   s: meter readings taken that day.  None means elsewhere was not
#      measured that day: it can only show between two readings.
#   es: when a tick counted that day started on an earlier day (use while no
#      session was open here), the earliest such start, so the pane can say
#      "since Sat".
# 5H ticks first.  Then 7D ticks, for whole 5H windows used elsewhere that
# reset before a session here read the meter: a 7D jump of 2+ points that the
# work here (allowing one point of it still on its way) does not explain,
# after taking off what 5H ticks in the same span already counted, so nothing
# is counted twice.  The 7D meter moves in whole points and every quiet night
# moves it 1 (rounding of the work before it), so the jump must leave 2.
# Days before _cover (the first, partly covered day) are not rebuilt; their
# elsewhere fields go to `_early`, set once (hist_merge).  Only readings and
# ticks from `oldest` on count, where the scan has every call.
_early = {}


def _day(t):
    if t >= _cover:
        return _fresh.setdefault(day_of(t)[0], {"m": {}, "p": {}, "h": [0] * 24, "r": 0, "n": 0})
    return _early.setdefault(day_of(t)[0], {})


def _count(a_at, b_at, units):
    b = _day(b_at)
    b["e"] = b.get("e", 0) + round(units)
    if day_of(a_at)[0] != day_of(b_at)[0]:
        b["es"] = min(b.get("es") or a_at, a_at)


for s in samples:
    if s.get("kind") == "five_hour" and s.get("at", 0) >= oldest:
        b = _day(s["at"])
        b["s"] = b.get("s", 0) + 1

_caught = []  # (tick start, reading time, list units) of each 5H elsewhere tick
for (kind_, ra) in WIN:
    if kind_ != "five_hour" or win_bounds(kind_, ra)[1] <= oldest:
        continue
    p1, tk = else_fit(kind_, ra)
    for a_at, b_at, dp in tk:
        _caught.append((a_at, b_at, dp * p1))
        _count(a_at, b_at, dp * p1)


def _seen(a, b):
    """5H elsewhere units inside the 7D span (a, b].  A 5H tick that runs past
    either end counts by the share of it inside (when in it the use happened
    is unknown), so each is counted once across the 7D spans."""
    tot = 0.0
    for t0, t1, u in _caught:
        lo, hi = max(t0, a), min(t1, b)
        if hi > lo:
            tot += u * (hi - lo) / (t1 - t0) if t1 > t0 else u
    return tot


for (kind_, ra), lst in WIN.items():
    if kind_ != "seven_day" or win_bounds(kind_, ra)[1] <= oldest:
        continue
    p7 = else_fit(kind_, ra)[0]
    if p7 <= 0:
        continue
    st, _ = win_bounds(kind_, ra)
    if lst[0]["at"] > st:
        lst = [{"at": st, "pct": 0, "ts": 1}] + lst
    for a, b in zip(lst, lst[1:]):
        dp = b["pct"] - a["pct"]
        if dp < 2 or a["at"] < oldest:
            continue
        here = lu_between(cut(a), cut(b))
        if here - p7 >= 0.25 * p7 * dp:
            continue
        left = dp - (here + _seen(a["at"], b["at"])) / p7
        if left >= 2:
            _count(a["at"], b["at"], left * p7)
_hdays, _hfull = hist_merge(_fresh, replace_from=day_of(_cover)[0], early=_early)
# ---------------------------------------------------------------------------
# Save this scan's meter readings to the shared tick log, under an exclusive
# lock: read the newest log, add a reading only if its window's percent went
# up, write, release.  Other sessions wait their turn for these few
# milliseconds, so no reading is ever lost.  The time is kept to the
# fraction of a second, so "work up to this reading" never drops a reply
# that landed in the same second.
# ---------------------------------------------------------------------------
def sample_of(kind, ra, pct):
    st = win_bounds(kind, ra)[0] if ra else now - SPAN[kind]
    t = totals(st, now)
    models = {m: [v["input"], v["output"], v["cache_write"], v["cache_read"]] for m, v in t["models"].items()}
    return {"at": now, "ts": 2, "kind": kind, "pct": pct, "lu": t["listUnits"], "fresh": t["input"] + t["output"] + t["cache_write"],
            "resetsAt": ra, "mix": [t["input"], t["output"], t["cache_write"], t["cache_read"]], "models": models}


def save_readings(log, readings_, fresh_at_):
    """Which of this session's readings join the log, and which are stale.

    A reading higher than its window's top joins, as always.  A lower one
    is normally stale and dropped.  It is a used limit reset instead when
    it is at least RESET_DROP under the top AND fresh: this session's newest
    reply (fresh_at_, which carried the reading) came after the top reading
    was saved.  The meter never goes down by itself, so a figure that new
    can only be lower because a reset was used.  It joins marked "rs" with
    the points given back.  After a reset, a higher reading from a session
    whose newest reply is older than the reset is the old figure, not new
    use: it is stale too.  Returns (readings to add, "kind|resetsAt" keys of
    the stale ones) so the mod shows the log's figure for those windows."""
    top, top_at, reset_at = {}, {}, {}
    for s in clean(log):
        k = (s.get("kind"), s.get("resetsAt") or "")
        top[k], top_at[k] = s.get("pct", -1), s.get("at", 0)
        if s.get("rs") is not None:
            reset_at[k] = s.get("at", 0)
    add, stale = [], []
    for kind, ra, pct in readings_:
        if kind not in SPAN:
            continue
        k = (kind, ra or "")
        t = top.get(k, -1)
        if pct > t:
            if k in reset_at and not (fresh_at_ and fresh_at_ > reset_at[k]):
                stale.append(f"{kind}|{ra}")
                continue
            add.append(sample_of(kind, ra, pct))
        elif t - pct >= RESET_DROP and fresh_at_ and fresh_at_ > top_at[k]:
            s = sample_of(kind, ra, pct)
            s["rs"] = round(t - pct, 1)
            add.append(s)
        elif pct < t:
            stale.append(f"{kind}|{ra}")
    return add, stale


# This session's newest reply: the readings passed in came with it (or with
# a later one), so they are at least this fresh.  None for a session with no
# reply yet: its lower readings are never taken for a reset.
fresh_at = last_main["t"] if last_main is not None else None

if SAMPLES_FILE:
    os.makedirs(data_dir, exist_ok=True)
    with open(LOCK_FILE, "a+") as lk:
        lock(lk)
        try:
            exists = os.path.exists(SAMPLES_FILE)
            log = read_log() if exists else clean(given.get("samples") or [])
            add, stale = save_readings(log, readings, fresh_at)
            out["_stale"] = stale
            log += add
            # Readings are kept 120 days, then dropped (the file is rewritten
            # once in a while; otherwise just appended to).  5H readings past
            # 29 days have no transcripts behind them: everything that counts
            # work (ledger, elsewhere, the fits) stops at `oldest`, so they only
            # draw the History pane's 5H windows chart and 5H pace's usual
            # range.  7D readings let 7D pace compare this week with past ones.
            # About 80 5H readings a day: the cap only stops a runaway file.
            keep5 = [s for s in log if s.get("kind") != "seven_day" and s.get("at", 0) >= now - FIVE_KEEP_DAYS * 86400][-20000:]
            keep7 = [s for s in log if s.get("kind") == "seven_day" and s.get("at", 0) >= now - SEVEN_KEEP_DAYS * 86400][-2000:]
            keep = sorted(keep5 + keep7, key=lambda s: s.get("at", 0))
            if not exists or len(keep) < len(log):
                tmp = SAMPLES_FILE + ".tmp"
                with open(tmp, "w") as f:
                    for s in keep:
                        f.write(json.dumps(s, separators=(",", ":")) + "\n")
                os.replace(tmp, SAMPLES_FILE)
                log = keep
            elif add:
                with open(SAMPLES_FILE, "a") as f:
                    for s in add:
                        f.write(json.dumps(s, separators=(",", ":")) + "\n")
            samples = clean(log)
            out["_samplesFile"] = True
        finally:
            unlock(lk)
    # A finished window's readings go out slimmed to time, percent and window:
    # the mod reads the heavy fields (work per model) only for the current
    # windows, and 120 days of full readings would be megabytes on every scan.
    # A finished 5H reading from the last 91 days (the History pane's longest
    # range) also keeps "u" (0.7.16): each model family's work since its window
    # started, in thousands of units at the weights row_mix uses, so the 5H
    # windows chart can colour each climb by model.  About 20 bytes a reading.
    def fam_units(ms):
        fam_u = {}
        for m, t in ms.items():
            fam = key_of(m) or "other"
            ww = w(fam, float("inf") if "#long" in m else 0, ver_of(m) or None, "#fast" in m) if fam != "other" else price("sonnet", NEWEST["sonnet"], 0)
            fam_u[fam] = fam_u.get(fam, 0.0) + cost({"i": t[0], "o": t[1], "w": t[2], "r": t[3]}, ww)
        return {f: round(u / 1000) for f, u in fam_u.items() if round(u / 1000) > 0}

    def slim(s):
        o = {"at": s["at"], "ts": s.get("ts", 2), "kind": s["kind"], "pct": s["pct"], "resetsAt": s["resetsAt"]}
        if s.get("rs") is not None:
            o["rs"] = s["rs"]  # the mod's own clean() needs the reset mark
        if s["kind"] == "five_hour" and isinstance(s.get("models"), dict) and s["at"] >= now - 91 * 86400:
            o["u"] = fam_units(s["models"])
        return o
    out["_samples"] = [s if not s.get("resetsAt") or s.get("kind") not in SPAN or win_bounds(s["kind"], s["resetsAt"])[1] > now
                       else slim(s) for s in samples] if SAMPLES_FILE else samples

out["_unpriced"] = unpriced  # model id -> calls left out (not in the price table)
out["_unreadable"] = unreadable  # replies left out: damaged log lines (Data status)
out["_history"] = {"full": _hfull, "days": {k: _hdays[k] for k in sorted(_hdays)[-HIST_SEND:]}}
# the oldest day kept (up to 400 days back), for the manual's Data status: only 92 are sent
if _hdays:
    out["_history"]["from"] = min(_hdays)
# Days with work the trends have not looked at yet, or looked at under an
# older rule (kept before 0.10.0 or 0.11.2, or rewritten by an older Mana
# Pool in another session): the backfill adds them.
_htrend = any(b_.get("tv", 0) < TREND_V and b_.get("m") for b_ in _hdays.values())
if _htrend:
    out["_history"]["trendsMissing"] = True
# When the next backfill may start (0: now), so a session waits out a failed one.
out["_backfillNext"] = bf_state()[1] if BF_FILE and (not _hfull or _htrend) else 0
out["_byTime"] = out_by_time
out["_ticks"] = len(samples)
print(json.dumps(out))
