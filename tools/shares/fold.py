"""Combines checked share files into suggested starting weights.

    python3 tools/shares/fold.py ~/mana-shares --mine ~/Documents/"Mana Pool"/manapool-share.json

The folder holds the files downloaded by hand from "Share usage data" issues,
and a list written by hand, shares.csv, one line per file:

    issue,account,plan,plan_changed,file
    12,some-user,Max,no,12.json

It prints a report and writes nothing.  Starting weights change only by the
maintainer's hand, after reading it.

Every file is a stranger's claim, and a single file can't be proven honest.
So the result is guarded here, not in the files:
- Each file goes through check.py first, and only the copy check.py handed
  back is used (never a second read of the file).
- The weights written in a file's header are ignored.  They are one number
  anyone can edit; the weights are worked out again from the windows.
- scan.py is never run or loaded on these files: it reads and writes this
  computer's own Mana Pool data.  Only its price table is read, as text.
- One source, one vote: each file is fitted on its own and the middle value
  (the median) across sources is taken, so a huge file counts the same as a
  small one.  Files that are copies of each other count once.
- A model needs 5 sources, and a suggestion never moves more than 25% from
  the maintainer's own measurement (--mine).  No own measurement, no change.

Python 3 standard library only."""
import ast, csv, hashlib, importlib.util, json, math, os, re, statistics, sys

sys.dont_write_bytecode = True  # no __pycache__ folder next to this file
HERE = os.path.dirname(os.path.abspath(__file__))
SCAN = os.path.join(HERE, "..", "..", "hooks", "scan.py")


def load_checker():
    """check.py, loaded from the file next to this one by its full path, so a
    check.py planted in a downloads folder can never be picked up instead."""
    spec = importlib.util.spec_from_file_location("share_check", os.path.join(HERE, "check.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def scan_values(*names):
    """Plain values (numbers, tables) that scan.py sets at its top level, read
    from its text without running it.  literal_eval accepts only literal
    numbers, strings and tables: no code in it can run."""
    with open(SCAN, encoding="utf-8") as f:
        tree = ast.parse(f.read())
    out = {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name) \
                and node.targets[0].id in names and node.targets[0].id not in out:
            out[node.targets[0].id] = ast.literal_eval(node.value)
    missing = [n for n in names if n not in out]
    if missing:
        raise SystemExit(f"fold.py: scan.py no longer sets {', '.join(missing)}")
    return out


CHECK = load_checker()
_S = scan_values("PRICES", "WRITE_5M", "FAST", "LONG", "UNIT_DOLLARS", "SIBLING")
PRICES, WRITE_5M, FAST, LONG, UNIT_DOLLARS, SIBLING = (_S[k] for k in ("PRICES", "WRITE_5M", "FAST", "LONG", "UNIT_DOLLARS", "SIBLING"))
FAMILIES = ["opus", "fable", "mythos", "sonnet", "haiku"]  # Opus first: it is the ruler (1.00x)

# The guards.  Each is explained where it is used.
MIN_SOURCES = 5          # sources a model needs before shared data may move it
CLAMP = 0.25             # furthest a suggestion may sit from the maintainer's own figure
MIN_HERE = 10            # a window needs this many points of work here to be fitted
MAIN_SHARE = 0.10        # a model "took part" in a window with this share of its work (scan.py MAIN_SHARE)
MIN_MODEL_WINDOWS = 10   # windows a file needs with a model taking part, to vote on that model
OPUS_ONLY = 0.95         # a window is "Opus only" at this share: used for the cache-read factor
MIN_READ_WINDOWS = 20    # Opus-only windows a file needs to vote on the cache-read factor
WEIGHT_RANGE = (0.25, 4.0)   # the range scan.py itself allows a weight (window_weights)
READ_RANGE = (0.1, 3.0)
TRIM = (0.5, 2.0)        # a window whose points are under half or over twice the fit is left out
COPY_SHARE, COPY_MIN = 1 / 3, 5  # two files are one source when this share of the smaller one matches
NOISY, CLEAN = 0.20, 0.70    # warnings only (see fit_models)
PLAN_OFF = 2.0           # warn when a file's limit size is this many times off its plan's median
PLANS = ["Pro", "Max", "Ultra", "Team", "Enterprise"]   # the issue form's list (share.yml)
ACCOUNT_RE = re.compile(r"[A-Za-z0-9-]{1,39}")          # what a GitHub account name may be


def units_of(key, t):
    """One model's tokens in a window as (work that isn't cache reads, cache
    reads), in list units: 1 unit is one Sonnet 5.5 input token at list price.
    key is a share-file model key such as "opus-5.5-fast"."""
    base = key.replace("-fast", "").replace("-long", "")
    fam, _, ver = base.partition("-")
    p = PRICES[(fam, ver)]  # dollars per million: input, output, 1-hour cache write, cache read
    times = (FAST if "-fast" in key else 1.0) * (LONG[(fam, ver)][1] if "-long" in key else 1.0) / UNIT_DOLLARS
    # share order: [input, output, write 1-hour, write 5-minute, read]
    return (t[0] * p[0] + t[1] * p[1] + t[2] * p[2] + t[3] * p[0] * WRITE_5M) * times, t[4] * p[3] * times


def usable_windows(d):
    """The windows a fit may use, each as (points of work here, {family:
    (other work, cache reads)}), and a count of why the rest were left out."""
    rows, left = [], {}

    def skip(why):
        left[why] = left.get(why, 0) + 1

    for w in d["data"]:
        here = w["pct"] - w["elsewhere"]
        if w["rule"] != CHECK.RULE_MAX or w["orule"] != CHECK.ORULE_MAX:
            skip("older accounting rule")       # older rules counted work past the last reading
        elif here < MIN_HERE:
            skip(f"under {MIN_HERE} points")     # whole-point rounding is too big a share of a small window
        elif any(k.startswith("other") and sum(t) for k, t in w["models"].items()):
            skip("work on a model with no price")  # its points are in the meter, its work can't be counted
        else:
            fams = {}
            for k, t in w["models"].items():
                if k.startswith("other"):
                    continue  # no price, and no tokens either (a window with unpriced work was skipped above)
                a, b = units_of(k, t)
                fam = k.partition("-")[0]
                fams[fam] = (fams.get(fam, (0, 0))[0] + a, fams.get(fam, (0, 0))[1] + b)
            if sum(a + b for a, b in fams.values()) > 0:
                rows.append((here, fams))
            else:
                skip("no work")
    return rows, left


def solve(A, b):
    """Solves A x = b (a few unknowns) by elimination.  None when it can't be
    solved, which means the windows can't tell the columns apart."""
    n = len(b)
    M = [row[:] + [b[i]] for i, row in enumerate(A)]
    for c in range(n):
        p = max(range(c, n), key=lambda r: abs(M[r][c]))
        if abs(M[p][c]) <= 1e-12 * max(abs(A[c][c]), 1e-300):
            return None
        M[c], M[p] = M[p], M[c]
        for r in range(n):
            if r != c:
                f = M[r][c] / M[c][c]
                for k in range(c, n + 1):
                    M[r][k] -= f * M[c][k]
    return [M[i][n] / M[i][i] for i in range(n)]


def least_squares(X, Y):
    """Points per unit for each column, fitted the way scan.py's
    window_weights does: a window's points scatter about as their square
    root, so a big window counts for less per point."""
    W = [1.0 / (y + 1.0) for y in Y]
    p = len(X[0])
    A = [[sum(w * x[a] * x[b] for w, x in zip(W, X)) for b in range(p)] for a in range(p)]
    return solve(A, [sum(w * x[a] * y for w, x, y in zip(W, X, Y)) for a in range(p)])


def fit_models(rows, read_factor):
    """One file's model weights against Opus.  Returns {"weights": {...},
    "per1": ..., "used": ..., "notes": [...]} or {"none": reason}."""
    def one_pass(rows):
        work = [{f: a + read_factor * b for f, (a, b) in fams.items()} for _, fams in rows]
        took_part = {f: sum(1 for u in work if u.get(f, 0) >= MAIN_SHARE * sum(u.values()) > 0) for f in FAMILIES}
        own = [f for f in FAMILIES if took_part[f] >= MIN_MODEL_WINDOWS]
        while True:
            if "opus" not in own:
                return None, f"usable windows with Opus: {took_part['opus']}, needed: {MIN_MODEL_WINDOWS} (Opus is the ruler)"
            # A model without a column of its own is priced like its sibling
            # when that one has a column, else like Opus (as scan.py does).
            col = {f: f if f in own else SIBLING[f] if SIBLING.get(f) in own else "opus" for f in FAMILIES}
            X = [[sum(v for f, v in u.items() if col[f] == c) for c in own] for u in work]
            Y = [y for y, _ in rows]
            if len(rows) < len(own) + 2:
                return None, "too few usable windows"
            coef = least_squares(X, Y)
            if coef is None:
                return None, "the windows can't tell its models apart"
            bad = [c for c, k in zip(own, coef) if k <= 0]
            if not bad:
                return (own, coef, X, Y), ""
            if "opus" in bad:
                return None, "no usable rate for Opus"
            own = [c for c in own if c not in bad]  # a rate at or below zero is no measurement: fit again without it

    got, why = one_pass(rows)
    if got is None:
        return {"none": why}
    # Leave out windows far from the fit, then fit once more: a few wild
    # windows must not steer the result.
    own, coef, X, Y = got
    pred = [sum(k * x for k, x in zip(coef, xs)) for xs in X]
    kept = [r for r, y, p in zip(rows, Y, pred) if p > 0 and TRIM[0] <= y / p <= TRIM[1]]
    dropped = len(rows) - len(kept)
    if dropped:
        got, why = one_pass(kept)
        if got is None:
            return {"none": why}
        own, coef, X, Y = got
        pred = [sum(k * x for k, x in zip(coef, xs)) for xs in X]
    ruler = coef[own.index("opus")]
    weights, notes = {}, []
    for c, k in zip(own, coef):
        if c == "opus":
            continue
        if WEIGHT_RANGE[0] <= k / ruler <= WEIGHT_RANGE[1]:
            weights[c] = k / ruler
        else:
            notes.append(f"{c} weight {k / ruler:.2f} is outside {WEIGHT_RANGE[0]} to {WEIGHT_RANGE[1]}: not counted")
    if dropped:
        notes.append(f"{dropped} windows far from the fit left out")
    # Two warnings, never a reason to drop a file by themselves.
    ratio = [math.log(y / p) for y, p in zip(Y, pred) if p > 0]
    if len(ratio) >= 20:
        spread = statistics.pstdev(ratio)
        close = sum(1 for y, p in zip(Y, pred) if abs(y - p) < 0.5) / len(Y)
        if spread > NOISY:
            notes.append(f"WARN noisy: points scatter {spread:.2f} around the fit (an honest file showed 0.07)")
        if close > CLEAN:
            notes.append(f"WARN too clean: {close:.0%} of windows within half a point of the fit (an honest file showed 29%)")
    return {"weights": weights, "per1": 1.0 / ruler, "used": len(Y), "notes": notes}


def fit_read_factor(rows):
    """What a cache read counts for against its list price, from this file's
    Opus-only windows.  Opus only on purpose: across models the question gets
    tangled with "Fable costs more" (Fable work is mostly output, Opus work
    mostly cache reads).  Returns (factor, windows) or (None, reason)."""
    only = [(y, fams["opus"]) for y, fams in rows
            if "opus" in fams and sum(fams["opus"]) >= OPUS_ONLY * sum(a + b for a, b in fams.values())]
    if len(only) < MIN_READ_WINDOWS:
        return None, f"{len(only)} Opus-only windows, {MIN_READ_WINDOWS} needed"
    coef = least_squares([[a, b] for _, (a, b) in only], [y for y, _ in only])
    if coef is None or coef[0] <= 0 or coef[1] <= 0:
        return None, "its Opus-only windows can't tell cache reads from other work"
    if not READ_RANGE[0] <= coef[1] / coef[0] <= READ_RANGE[1]:
        return None, f"factor {coef[1] / coef[0]:.2f} is outside {READ_RANGE[0]} to {READ_RANGE[1]}"
    return coef[1] / coef[0], len(only)


def fingerprints(d):
    """Three sets that give a file away as a copy of another.  Exact token
    counts never repeat between two people.  A copy with its numbers scaled
    keeps the ratios between a window's token columns, so two ratios are
    kept as well (two, because scaling one column breaks one of them)."""
    def six(x):
        return f"{x:.6g}"  # six significant digits

    exact, out_read, out_write = set(), set(), set()
    for w in d["data"]:
        if not w["models"]:
            continue
        if w["pct"] >= 1:
            exact.add(hashlib.sha256(json.dumps(w["models"], sort_keys=True).encode()).hexdigest())
        t = max(w["models"].values(), key=lambda t: t[4])  # the window's biggest model, by cache reads
        if t[1] >= 1000:
            if t[4]:
                out_read.add(six(t[1] / t[4]))
            if t[2]:
                out_write.add(six(t[1] / t[2]))
    return exact, out_read, out_write


def same_source(a, b):
    """The most windows two files share on any one fingerprint, when that is
    enough to call them one source; else 0."""
    best = 0
    for x, y in zip(a, b):
        need = max(COPY_MIN, math.ceil(min(len(x), len(y)) * COPY_SHARE))
        if len(x & y) >= need:
            best = max(best, len(x & y))
    return best


def read_list(folder):
    """shares.csv as a list of rows.  It is written by hand, so a mistake in
    it stops the run with the line number."""
    path = os.path.join(folder, "shares.csv")
    if not os.path.isfile(path):
        raise SystemExit(f"fold.py: no shares.csv in {folder}\n\n" + __doc__.split("\n\n")[2] + "\n\n" + __doc__.split("\n\n")[3])
    rows = []
    with open(path, encoding="utf-8-sig", newline="") as f:  # utf-8-sig: Excel and Numbers add a hidden mark at the start
        for n, r in enumerate(csv.DictReader(f), 2):
            r = {(k or "").strip().lower(): (v or "").strip() for k, v in r.items()}
            if not any(r.values()):
                continue

            def bad(what):
                raise SystemExit(f"fold.py: shares.csv line {n}: {what}")

            if set(r) != {"issue", "account", "plan", "plan_changed", "file"}:
                bad("the first line must be issue,account,plan,plan_changed,file")
            if not r["issue"].isascii() or not r["issue"].isdigit():
                bad("issue must be a number")
            if not ACCOUNT_RE.fullmatch(r["account"]):
                bad("account must be a GitHub account name")
            if r["plan"] not in PLANS:
                bad(f"plan must be one of {', '.join(PLANS)}")
            if r["plan_changed"].lower() not in ("yes", "no"):
                bad("plan_changed must be yes or no")
            if os.path.basename(r["file"]) != r["file"] or not os.path.isfile(os.path.join(folder, r["file"])):
                bad(f"no file named {r['file']!r} in the folder (a name only, no path)")
            rows.append({"issue": int(r["issue"]), "account": r["account"].lower(), "plan": r["plan"],
                         "changed": r["plan_changed"].lower() == "yes", "file": r["file"]})
    return rows


def study(path, read_factor):
    """One file, checked and fitted.  Never raises on a bad file: the reason
    goes in "none" and the run carries on."""
    try:
        d = CHECK.check(CHECK.read_capped(path))
    except (CHECK.Bad, OSError) as e:
        return {"none": f"rejected by check.py: {e}"}
    try:
        rows, left = usable_windows(d)
        out = {"windows": len(d["data"]), "left": left, "prints": fingerprints(d), "weights": {}, "notes": []}
        out.update(fit_models(rows, read_factor) if rows else {"none": "no usable windows"})
        out["read"], out["read_note"] = fit_read_factor(rows)
        return out
    except Exception as e:
        # A file that passed check.py should never get here.  If one does, it
        # is left out and named, so one odd file can't stop the whole run.
        return {"none": f"fold.py could not work on it ({type(e).__name__}: {e}): report this as a bug"}


def suggest(values, mine, what):
    """The guarded suggestion for one figure.  values: one per source."""
    out = {"sources": len(values), "median": statistics.median(values) if values else None,
           "low": min(values) if values else None, "high": max(values) if values else None, "mine": mine, "suggested": None}
    if mine is None:
        out["why"] = f"no change: no measurement of your own for {what}"
    elif len(values) < MIN_SOURCES:
        out["why"] = f"no change: {len(values)} of {MIN_SOURCES} sources"
    else:
        # Held to 25% either side of the maintainer's own figure, measured by
        # the same fit.  Tied to that figure, never to the last shipped
        # default, so it can't creep further with every release.
        out["suggested"] = min(mine * (1 + CLAMP), max(mine * (1 - CLAMP), out["median"]))
        out["why"] = "" if out["suggested"] == out["median"] else f"median {out['median']:.2f} held to {CLAMP:.0%} of yours"
    return out


def fold(folder, mine_path=None, read_factor=1.0):
    """Everything the report shows, as one table of values (the tests read this)."""
    listed = read_list(folder)
    files = []
    # One file per account: the newest issue.
    newest = {}
    for r in sorted(listed, key=lambda r: r["issue"]):
        newest[r["account"]] = r["issue"]
    for r in sorted(listed, key=lambda r: r["issue"]):
        f = dict(r, votes=False)
        f.update(study(os.path.join(folder, r["file"]), read_factor))
        if newest[r["account"]] != r["issue"]:
            f["none"] = f"replaced by this account's newer issue #{newest[r['account']]}"
        files.append(f)
    mine = study(mine_path, read_factor) if mine_path else None
    if mine is not None and "prints" not in mine:
        raise SystemExit(f"fold.py: your own file can't be used: {mine['none']}")
    # Copies.  A copy can't be older than what it copied, so of two matching
    # files the source is the one whose account posted those windows first.
    # "First" looks at an account's replaced files too: someone who shares
    # again later must not lose their place to a copy made in between.
    # Anything matching the maintainer's own file never votes.
    def first_posted(f):
        return min(g["issue"] for g in files if g["account"] == f["account"] and "prints" in g
                   and (g is f or same_source(g["prints"], f["prints"])))

    live = sorted((f for f in files if "prints" in f and newest[f["account"]] == f["issue"]), key=lambda f: (first_posted(f), f["issue"]))
    for i, f in enumerate(live):
        if mine and same_source(f["prints"], mine["prints"]):
            f["none"] = f"same source as your own file ({same_source(f['prints'], mine['prints'])} windows match)"
            continue
        for g in live[:i]:
            if same_source(f["prints"], g["prints"]):
                f["none"] = f"same source as #{g['issue']} ({same_source(f['prints'], g['prints'])} windows match): look at both accounts"
                break
    for f in files:
        if "none" not in f and f["changed"]:
            f["none"] = "plan changed during the data: its windows don't share one limit"
        f["votes"] = "none" not in f
    voters = [f for f in files if f["votes"]]
    models = {m: suggest([f["weights"][m] for f in voters if m in f["weights"]],
                         mine["weights"].get(m) if mine and "none" not in mine else None, m)
              for m in FAMILIES if m != "opus"}
    read = suggest([f["read"] for f in voters if f["read"] is not None], mine["read"] if mine else None, "cache reads")
    # Limit size by plan: work per 1% at Opus list price.  It doesn't change a
    # weight (weights are ratios); it shows a wrong plan label.
    plans = {}
    for f in voters:
        plans.setdefault(f["plan"], []).append(f["per1"])
    for f in voters:
        mid = statistics.median(plans[f["plan"]])
        if len(plans[f["plan"]]) >= 3 and not 1 / PLAN_OFF <= f["per1"] / mid <= PLAN_OFF:
            f["notes"].append(f"WARN limit size {f['per1'] / 1e3:.0f}k per 1% is far from the {f['plan']} median {mid / 1e3:.0f}k: check the plan")
    extra = sorted(n for n in os.listdir(folder) if n.endswith(".json") and n not in {r["file"] for r in listed})
    return {"files": files, "mine": mine, "models": models, "read": read, "read_factor": read_factor,
            "plans": {p: {"sources": len(v), "per1": statistics.median(v)} for p, v in plans.items()}, "unlisted": extra}


def report(r):
    num = lambda x: "-" if x is None else f"{x:.2f}"
    print(f"Mana Pool share fold.  Cache reads counted at {r['read_factor']:g}x list price.  Nothing is written.\n")
    print("FILES")
    for f in r["files"]:
        head = f"  #{f['issue']:<5} {f['account']:<20} {f['plan']:<10}"
        if not f["votes"] and "used" not in f:
            print(f"{head} does not vote: {f['none']}")
            continue
        got = ", ".join(f"{m} {v:.2f}" for m, v in f["weights"].items()) or "no model beside Opus"
        fate = "votes" if f["votes"] else f"does not vote: {f['none']}"
        print(f"{head} {f['windows']} windows, {f['used']} used.  {got}.  Cache reads {num(f['read'])}.  {fate}")
        for n in f["notes"]:
            print(f"         {n}")
    if r["unlisted"]:
        print(f"  Not in shares.csv, ignored: {', '.join(r['unlisted'])}")
    m = r["mine"]
    if m is None:
        print("\n  No file of your own given (--mine): nothing can change.")
    elif "none" in m:
        print(f"\n  Your own file gives no model weights ({m['none']}): no model can change.")
    else:
        got = ", ".join(f"{k} {v:.2f}" for k, v in m["weights"].items()) or "no model beside Opus"
        print(f"\n  Yours: {m['windows']} windows, {m['used']} used.  {got}.  Cache reads {num(m['read'])}.")
    print("\nMODEL WEIGHTS  (Opus = 1.00)")
    print(f"  {'model':<8}{'sources':>8}{'median':>8}{'lowest':>8}{'highest':>9}{'yours':>7}{'suggested':>11}")
    for k, s in r["models"].items():
        print(f"  {k:<8}{s['sources']:>8}{num(s['median']):>8}{num(s['low']):>8}{num(s['high']):>9}{num(s['mine']):>7}{num(s['suggested']):>11}  {s['why']}")
    s = r["read"]
    print("\nCACHE-READ FACTOR  (1.00 = list price, what Mana Pool uses today)")
    print(f"  {'':<8}{'sources':>8}{'median':>8}{'lowest':>8}{'highest':>9}{'yours':>7}{'suggested':>11}")
    print(f"  {'reads':<8}{s['sources']:>8}{num(s['median']):>8}{num(s['low']):>8}{num(s['high']):>9}{num(s['mine']):>7}{num(s['suggested']):>11}  {s['why']}")
    if s["suggested"] is not None and abs(s["suggested"] - r["read_factor"]) > 0.005:
        print(f"  The model weights above assume {r['read_factor']:g}.  To change the factor, run again with --read-factor {s['suggested']:.2f} and use those weights with it.")
    print("\nLIMIT SIZE BY PLAN  (list units per 1% of the 5-hour limit, at Opus prices)")
    for p in PLANS:
        if p in r["plans"]:
            print(f"  {p:<12}{r['plans'][p]['sources']:>3} sources   {r['plans'][p]['per1'] / 1e3:,.0f}k")
    votes = [f for f in r["files"] if f["votes"]]
    print(f"\n{len(votes)} of {len(r['files'])} files vote.  What to do with a suggestion: tools/shares/README.md, step 6.")


if __name__ == "__main__":
    args = sys.argv[1:]
    opts = {"--mine": None, "--read-factor": "1"}
    for name in opts:
        if name in args:
            i = args.index(name)
            if i + 1 >= len(args):
                sys.exit(f"fold.py: {name} needs a value")
            opts[name] = args[i + 1]
            del args[i:i + 2]
    try:
        factor = float(opts["--read-factor"])
    except ValueError:
        factor = 0
    if len(args) != 1 or not os.path.isdir(args[0]) or not READ_RANGE[0] <= factor <= READ_RANGE[1]:
        print(__doc__.split("\n\n")[1] + f"\n\n    Options: --mine <your own share file>   --read-factor <{READ_RANGE[0]} to {READ_RANGE[1]}>")
        sys.exit(2)
    report(fold(args[0], opts["--mine"], factor))
