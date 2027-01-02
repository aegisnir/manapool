"""Tests for hooks/scan.py on synthetic transcripts.

Each test builds a throwaway ~/.claude/projects with hand-made transcript
lines, runs the scanner with HOME (USERPROFILE on Windows) pointed at it,
and checks the numbers.
Nothing outside a temporary folder is read or written.

Run from the repository root:  python3 tests/test_scan.py
(or pass the path to a scan.py to test another copy)."""
import ast, atexit, json, math, os, re, subprocess, sys, tempfile, shutil
from datetime import datetime, timezone

# The scanner as it ships.  Facts read from its text (rule numbers, the price
# table, the starting weights) and the files beside it come from here.
SCAN_FILE = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "hooks", "scan.py")
_scan_copies = tempfile.mkdtemp()
atexit.register(shutil.rmtree, _scan_copies, True)


def scanner_with(**start):
    """A copy of the scanner with every starting weight (START) at 1.0, list
    price, except the ones given."""
    src = open(SCAN_FILE, encoding="utf-8").read()
    line = re.search(r"^START = (\{.*\})$", src, re.M)
    assert line, "scan.py: START must stay on one line"
    table = {k: 1.0 for k in ast.literal_eval(line.group(1))}
    assert set(start) <= set(table), "no such model in START"
    table.update(start)
    path = os.path.join(_scan_copies, "scan-" + "-".join(f"{k}{v}" for k, v in sorted(start.items())) + ".py")
    with open(path, "w", encoding="utf-8") as f:
        f.write(src.replace(line.group(0), f"START = {table!r}"))
    return path


# Every scan below runs a copy with all starting weights at 1.0.  The tests
# check the scanner's arithmetic against list prices, and that must not
# change the day a starting weight is edited on the evidence of shared data.
# The values that ship have their own test (64).
SCAN = scanner_with()
# The scanner honours CLAUDE_CONFIG_DIR; the tests set HOME instead.
BASE_ENV = {k: v for k, v in os.environ.items() if k != "CLAUDE_CONFIG_DIR"}


def env_home(home, **extra):
    """The environment for a scan whose "~" is the throwaway folder `home`.
    macOS and Linux find "~" from HOME, but Python on Windows ignores HOME
    and uses USERPROFILE, so both are set.  With HOME alone a Windows run
    reads the real ~/.claude and every test sees the wrong transcripts."""
    return dict(BASE_ENV, HOME=home, USERPROFILE=home, **extra)

NOW = 1_800_000_000  # fixed clock
fails = 0
# The ledger rule the scanner builds rows under now (rows below it are rebuilt).
RULE_NOW = int(re.search(r"^RULE = (\d+)", open(SCAN_FILE, encoding="utf-8").read(), re.M).group(1))
ORULE_NOW = int(re.search(r"^ORULE = (\d+)", open(SCAN_FILE, encoding="utf-8").read(), re.M).group(1))
# The trend rule days are looked at under now (days under an older one are rebuilt by the backfill).
TREND_NOW = int(re.search(r"^TREND_V = (\d+)", open(SCAN_FILE, encoding="utf-8").read(), re.M).group(1))


def iso(t):
    return datetime.fromtimestamp(t, timezone.utc).isoformat().replace("+00:00", "Z")


def asst(t, mid, model, i=0, o=0, w=0, r=0, side=False, w5=0, fast=False, sid=None):
    """One assistant reply as Claude Code logs it.  w5 = how much of the cache
    write w was the 5-minute kind (the rest is the 1-hour kind).  sid: the
    session the record names (its "sessionId"); left out unless given."""
    u = {"input_tokens": i, "output_tokens": o, "cache_creation_input_tokens": w, "cache_read_input_tokens": r,
         "cache_creation": {"ephemeral_5m_input_tokens": w5, "ephemeral_1h_input_tokens": w - w5}}
    if fast:
        u["speed"] = "fast"
    rec = {"type": "assistant", "timestamp": iso(t), "isSidechain": side,
           "message": {"id": mid, "model": model, "stop_reason": "end_turn", "usage": u}}
    if sid:
        rec["sessionId"] = sid
    return rec


def user(t, text="hi", sid=None):
    rec = {"type": "user", "timestamp": iso(t), "message": {"role": "user", "content": text}}
    if sid:
        rec["sessionId"] = sid
    return rec


def run(files, args, stdin=None, order=None):
    home = tempfile.mkdtemp()
    proj = os.path.join(home, ".claude", "projects", "p")
    os.makedirs(proj)
    for name in (order or files):
        with open(os.path.join(proj, name), "w") as f:
            for rec in files[name]:
                f.write(json.dumps(rec, separators=(",", ":")) + "\n")
        os.utime(os.path.join(proj, name), (NOW, NOW))
    env = env_home(home)
    out = subprocess.run([sys.executable, "-I", SCAN, *map(str, args), f"--now={NOW}"],
                         input=json.dumps(stdin or {}), capture_output=True, text=True, env=env)
    shutil.rmtree(home)
    if out.returncode != 0:
        raise SystemExit(out.stderr)
    return json.loads(out.stdout)


def check(name, got, want, tol=0.5):
    global fails
    ok = abs(got - want) <= tol if isinstance(want, (int, float)) and got is not None else got == want
    print(f"{'PASS' if ok else 'FAIL'}  {name}: got {got}, want {want}")
    fails += 0 if ok else 1


# 1. Ledger: 1,000 units by a reading of 20%, then 1,000 more after it.
#    Units per 1% must come from the work up to the reading: 1000 / 20 = 50.
end = NOW - 600                      # window ended 10 minutes ago
st = end - 5 * 3600
reading = st + 3600
resets = iso(end)
files = {"s.jsonl": [user(st + 60), asst(st + 120, "m1", "claude-sonnet-5-5", i=1000),
                     asst(reading + 600, "m2", "claude-sonnet-5-5", i=1000)]}
samples = [{"at": st + 30, "kind": "five_hour", "pct": 0, "resetsAt": resets},
           {"at": reading, "kind": "five_hour", "pct": 20, "resetsAt": resets}]
d = run(files, [NOW - 3600], {"samples": samples, "ledger": []})
row = d["_ledgerNew"][0]
check("ledger units per 1% counts only work up to the last reading", row["per1"], 50)

# 2. Forked history: the same reply in a parent and a forked child transcript.
#    Each session must count its turn, whichever file is read first.
t0 = NOW - 1200
shared = [user(t0), asst(t0 + 5, "same-id", "claude-sonnet-5-5", i=10, o=100, w=5000)]
fork = {"aaaa.jsonl": shared, "bbbb.jsonl": shared}
for sid in ("aaaa", "bbbb"):
    for order in (["aaaa.jsonl", "bbbb.jsonl"], ["bbbb.jsonl", "aaaa.jsonl"]):
        d = run(fork, [NOW - 3600, f"--session-id={sid}", f"--since5h={NOW - 3600}"], order=order)
        check(f"fork: session {sid}, files written {order[0][:4]} first, turns", d["_session"]["turnCount"], 1)
check("fork: global total counts the reply once", d[str(NOW - 3600)]["messages"], 1)

# 3. Prices per exact version (units = dollars / $2 per million).
cases = [
    ("Haiku 5.5 over 100k prompt pays 5x", "claude-haiku-5-5", dict(i=150_000), 150_000 * 0.10 * 5 / 2),
    ("Haiku 5.5 under 100k", "claude-haiku-5-5", dict(i=90_000), 90_000 * 0.10 / 2),
    ("Haiku 5.5 long via cache read", "claude-haiku-5-5", dict(i=10, r=120_000), (10 * 0.10 + 120_000 * 0.01) * 5 / 2),
    ("Sonnet 5.5 cache read $0.10", "claude-sonnet-5-5", dict(r=1_000_000), 0.10 * 1_000_000 / 2),
    ("Sonnet 5 cache read $0.20", "claude-sonnet-5", dict(r=1_000_000), 0.20 * 1_000_000 / 2),
    ("Fable 5.2 output $40", "claude-fable-5-2", dict(o=1000), 40 * 1000 / 2),
    ("Fable 5.1 output $50", "claude-fable-5-1", dict(o=1000), 50 * 1000 / 2),
    ("Haiku 4.5 (dated id) input $1", "claude-haiku-4-5-20251001", dict(i=1000), 1 * 1000 / 2),
    ("Opus 4 (dated id) input $15", "claude-opus-4-20250514", dict(i=1000), 15 * 1000 / 2),
    ("1M-context id suffix", "claude-opus-5-5[1m]", dict(i=1000), 4 * 1000 / 2),
]
for name, model, tok, want in cases:
    d = run({"x.jsonl": [asst(NOW - 60, "c", model, **tok)]}, [NOW - 3600])
    check(name, d[str(NOW - 3600)]["listUnits"], want, tol=1)

# 4. Re-pricing "on Fable" follows the Fable version you used last.
d = run({"x.jsonl": [user(NOW - 300), asst(NOW - 290, "f", "claude-fable-5-1", o=1000)]},
        [NOW - 3600, "--session-id=x", f"--since5h={NOW - 3600}"])
check("what-if Fable uses the version you last used (5.1)", d["_weights"]["fable"][1], 25, tol=0.01)

# 5. Live limit check: work after the newest reading is left out.
st5 = NOW - 2 * 3600
res5 = iso(st5 + 5 * 3600)
files = {"x.jsonl": [asst(st5 + 60, "a", "claude-sonnet-5-5", i=1000),
                     asst(st5 + 3000, "b", "claude-sonnet-5-5", i=1000)]}
samples = [{"at": st5 + 10, "kind": "five_hour", "pct": 0, "resetsAt": res5},
           {"at": st5 + 600, "kind": "five_hour", "pct": 20, "resetsAt": res5}]
d = run(files, [st5, f"--since5h={st5}"], {"samples": samples, "ledger": []})
check("live check units per 1% stops at the newest reading", d["_check"]["per1"], 50)


# ---------------- round 2 ----------------
def home_with(files):
    home = tempfile.mkdtemp()
    proj = os.path.join(home, ".claude", "projects", "p")
    os.makedirs(proj)
    for name, recs in files.items():
        with open(os.path.join(proj, name), "w") as f:
            for rec in recs:
                f.write(json.dumps(rec, separators=(",", ":")) + "\n")
        os.utime(os.path.join(proj, name), (NOW, NOW))
    return home


def run_in(home, args, stdin=None, wait=True):
    env = env_home(home)
    pr = subprocess.Popen([sys.executable, "-I", SCAN, *map(str, args)], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env)
    if not wait:
        pr.stdin.write(json.dumps(stdin or {})); pr.stdin.close()
        return pr
    o, e = pr.communicate(json.dumps(stdin or {}))
    if pr.returncode != 0:
        raise SystemExit(e)
    return json.loads(o)


# 6. Race: 12 sessions save readings 1%..12% for the same window at once.
#    The shared log must end at 12% and never lose the highest reading.
res = iso(NOW + 3600)
home = home_with({"x.jsonl": [asst(NOW - 60, "a", "claude-sonnet-5-5", i=10)]})
dd = os.path.join(home, "data")
run_in(home, [NOW - 3600, f"--data-dir={dd}", f"--reading=five_hour|{res}|0", f"--now={NOW}"])
procs = [run_in(home, [NOW - 3600, f"--data-dir={dd}", f"--reading=five_hour|{res}|{p}", f"--now={NOW + p}"], wait=False)
         for p in range(1, 13)]
for pr in procs:
    pr.wait()
log = [json.loads(l) for l in open(os.path.join(dd, "samples.jsonl"))]
check("race: highest of 12 parallel readings kept", max(s["pct"] for s in log), 12)
check("race: every line of the shared log is whole JSON", len(log) >= 2, True)
shutil.rmtree(home)

# 7. A ledger row from the old rule (100 per 1%) is rebuilt to 50 and the
#    old figure no longer feeds the limit check.
end = NOW - 600; st = end - 5 * 3600; reading = st + 3600; resets = iso(end)
files = {"s.jsonl": [user(st + 60), asst(st + 120, "m1", "claude-sonnet-5-5", i=1000),
                     asst(reading + 600, "m2", "claude-sonnet-5-5", i=1000)]}
samples = [{"at": st + 30, "kind": "five_hour", "pct": 0, "resetsAt": resets},
           {"at": reading, "kind": "five_hour", "pct": 20, "resetsAt": resets}]
old_row = {"kind": "five_hour", "resetsAt": resets, "start": st, "end": end, "pct": 20, "seen": reading,
           "units": 2000, "per1": 100, "tokens": [2000, 0, 0, 0], "byModel": {"sonnet": [2000, 0, 0, 0]},
           "models": ["Sonnet"], "outside": 0, "weights": "list", "at": end, "readings": 2}
d = run(files, [NOW - 3600], {"samples": samples, "ledger": [old_row]})
check("old ledger row rebuilt: units per 1%", d["_ledgerNew"][0]["per1"] if d["_ledgerNew"] else None, 50)

# 8. Fractional reading time: a reply at .250 is inside a reading taken at .900.
end = NOW - 600; st = end - 5 * 3600; rt = st + 3600 + 0.9; resets = iso(end)
rep_ = asst(0, "m1", "claude-sonnet-5-5", i=1000); rep_["timestamp"] = iso(st + 3600)[:-1] + ".250Z" if "." not in iso(st + 3600) else iso(st + 3600)
files = {"s.jsonl": [rep_]}
samples = [{"at": st + 30, "kind": "five_hour", "pct": 0, "resetsAt": resets}, {"at": rt, "kind": "five_hour", "pct": 10, "resetsAt": resets}]
d = run(files, [NOW - 3600], {"samples": samples, "ledger": []})
check("reply at .250 counted for a reading at .900", d["_ledgerNew"][0]["units"], 1000)

# 9. Version switch in one family: two Haiku 4.5 turns, now on Haiku 5.5.
#    Next-turn re-pricing must use Haiku 5.5 prices (10x cheaper input).
t0 = NOW - 600
files = {"h.jsonl": [user(t0), asst(t0 + 5, "a", "claude-haiku-4-5-20251001", i=10_000),
                     user(t0 + 60), asst(t0 + 65, "b", "claude-haiku-4-5-20251001", i=10_000)]}
d = run(files, [NOW - 3600, "--session-id=h", f"--since5h={NOW - 3600}", "--model=claude-haiku-5-5"])
check("Haiku 4.5 turn re-priced on Haiku 5.5 (warm: prompt read at 5.5 read price; 4.5 would be 500)", d["_session"]["turns"][-1]["on"]["haiku"], 10_000 * 0.01 / 2)
check("cache owner names the version", d["_session"]["lastModel"], "haiku-4.5")

# 10. Cold turn: history re-written instead of read.  The warm baseline
#     ("on") moves that history to cache reads, so the mod's one-time
#     re-cache is not counted twice.
t0 = NOW - 7200
files = {"c.jsonl": [user(t0), asst(t0 + 5, "a", "claude-sonnet-5-5", w=10_000),
                     user(NOW - 300), asst(NOW - 295, "b", "claude-sonnet-5-5", w=100_000 + 10_000 - 10_000 + 0, r=0)]}
# turn 2: context 100k, base 10k: history 90k was written (cold), not read
files["c.jsonl"][3]["message"]["usage"]["cache_creation_input_tokens"] = 100_000
d = run(files, [NOW - 3600 * 3, "--session-id=c", f"--since5h={NOW - 3600 * 3}"])
t2 = d["_session"]["turns"][-1]
check("cold turn: as it ran (writes 100k)", t2["u"], 100_000 * 4 / 2)
check("cold turn: warm baseline reads the whole 100k prompt (start included)", t2["on"]["sonnet"], 100_000 * 0.10 / 2)

# 11. Haiku 5.5 hand-off: a 150k prompt is long-priced here, but the fresh
#     session's prompt (base + 15k allowance) is under 100k: normal price.
t0 = NOW - 600
files = {"k.jsonl": [user(t0), asst(t0 + 5, "a", "claude-haiku-5-5", w=5_000),
                     user(t0 + 60), asst(t0 + 65, "b", "claude-haiku-5-5", r=150_000)]}
d = run(files, [NOW - 3600, "--session-id=k", f"--since5h={NOW - 3600}"])
t2 = d["_session"]["turns"][-1]
check("Haiku fresh-session price below the long threshold", t2["f"], t2["onf"]["haiku"], tol=1)
check("Haiku fresh-session = 5k start + 15k allowance read, normal price", t2["f"], (5_000 + 15_000) * 0.01 / 2, tol=1)


# ---------------- round 3 ----------------
# 12. Legacy reading saved as a whole second: a reply 0.25 s into that second
#     belongs to it, so a rebuilt row counts both replies (2,000 units).
end = NOW - 600; st = end - 5 * 3600; rt = st + 3600; resets = iso(end)
r1 = asst(0, "m1", "claude-sonnet-5-5", i=1000); r1["timestamp"] = iso(st + 600)
r2 = asst(0, "m2", "claude-sonnet-5-5", i=1000); r2["timestamp"] = iso(rt)[:-1] + ".250Z"
samples = [{"at": st + 30, "kind": "five_hour", "pct": 0, "resetsAt": resets}, {"at": rt, "kind": "five_hour", "pct": 20, "resetsAt": resets}]
d = run({"s.jsonl": [r1, r2]}, [NOW - 3600], {"samples": samples, "ledger": []})
check("legacy whole-second reading keeps a same-second reply", d["_ledgerNew"][0]["units"], 2000)

# 13. A late, higher reading after the row was closed redoes the row.
r3 = asst(0, "m3", "claude-sonnet-5-5", i=1000); r3["timestamp"] = iso(rt + 600)
row = {"kind": "five_hour", "resetsAt": resets, "start": st, "end": end, "pct": 20, "seen": rt + 0.5,
       "units": 2000, "per1": 100, "tokens": [2000, 0, 0, 0], "byModel": {"claude-sonnet-5-5": [2000, 0, 0, 0]},
       "models": ["Sonnet"], "outside": 0, "weights": "list", "at": end, "readings": 2, "rule": RULE_NOW, "orule": ORULE_NOW}
late = samples + [{"at": rt + 700.5, "kind": "five_hour", "pct": 40, "resetsAt": resets}]
d = run({"s.jsonl": [r1, r2, r3]}, [NOW - 3600], {"samples": late, "ledger": [row]})
new = d["_ledgerNew"][0] if d["_ledgerNew"] else {}
check("late 40% reading redoes a closed 20% row: pct", new.get("pct"), 40)
check("late 40% reading redoes a closed 20% row: units", new.get("units"), 3000)
d = run({"s.jsonl": [r1, r2, r3]}, [NOW - 3600], {"samples": samples, "ledger": [row]})
check("a row with no newer reading is left alone", len(d["_ledgerNew"]), 0)

# 14. Long-prompt tier exported for the mod (Haiku 5.5 past 100k).
d = run({"x.jsonl": [asst(NOW - 60, "c", "claude-haiku-5-5", i=10)]}, [NOW - 3600])
check("Haiku long tier threshold", d["_long"]["haiku"]["over"], 100_000)
check("Haiku long tier cache write = 5x", d["_long"]["haiku"]["w"][2], 0.20 * 5 / 2, tol=1e-6)


# ---------------- round 4 ----------------
# 15. First turn of a session, written cold: its forecast baseline is warm too.
t0 = NOW - 600
d = run({"f.jsonl": [user(t0), asst(t0 + 5, "a", "claude-sonnet-5-5", w=100_000)]},
        [NOW - 3600, "--session-id=f", f"--since5h={NOW - 3600}"])
t1 = d["_session"]["turns"][-1]
check("first turn: measured cost unchanged (100k written)", t1["u"], 100_000 * 4 / 2)
check("first turn: forecast baseline reads the 100k", t1["on"]["sonnet"], 100_000 * 0.10 / 2)

# 16. An exact new reading that happens to land on .000 is not stretched.
end = NOW - 600; st = end - 5 * 3600; rt = st + 3600; resets = iso(end)
q1 = asst(0, "m1", "claude-sonnet-5-5", i=1000); q1["timestamp"] = iso(st + 600)
q2 = asst(0, "m2", "claude-sonnet-5-5", i=1000); q2["timestamp"] = iso(rt)[:-1] + ".250Z"
exact = [{"at": st + 30, "ts": 2, "kind": "five_hour", "pct": 0, "resetsAt": resets},
         {"at": float(rt), "ts": 2, "kind": "five_hour", "pct": 20, "resetsAt": resets}]
d = run({"s.jsonl": [q1, q2]}, [NOW - 3600], {"samples": exact, "ledger": []})
check("exact .000 reading leaves out a reply 0.25 s later", d["_ledgerNew"][0]["units"], 1000)

# 17. A row built under rule 2 is rebuilt under the current rule.
row2 = {"kind": "five_hour", "resetsAt": resets, "start": st, "end": end, "pct": 20, "seen": rt,
        "units": 1000, "per1": 50, "tokens": [1000, 0, 0, 0], "byModel": {"claude-sonnet-5-5": [1000, 0, 0, 0]},
        "models": ["Sonnet"], "outside": 0, "weights": "list", "at": end, "readings": 2, "rule": 2}
legacy = [{"at": st + 30, "kind": "five_hour", "pct": 0, "resetsAt": resets},
          {"at": rt, "kind": "five_hour", "pct": 20, "resetsAt": resets}]
d = run({"s.jsonl": [q1, q2]}, [NOW - 3600], {"samples": legacy, "ledger": [row2]})
nr = d["_ledgerNew"][0] if d["_ledgerNew"] else {}
check("rule-2 row rebuilt under the current rule", nr.get("rule"), RULE_NOW)
check("rule-2 row rebuilt: legacy whole-second reading keeps the same-second reply", nr.get("per1"), 100)


# ---------------- cache lifetimes, fast mode, unknown models ----------------
# 18. A 5-minute cache write costs 1.25x input, a 1-hour one 2x.
d = run({"x.jsonl": [asst(NOW - 60, "a", "claude-sonnet-5-5", w=1000, w5=1000)]}, [NOW - 3600])
check("5-minute cache write at 1.25x input", d[str(NOW - 3600)]["listUnits"], 1000 * 2 * 1.25 / 2, tol=1)
d = run({"x.jsonl": [asst(NOW - 60, "a", "claude-sonnet-5-5", w=1000, w5=0)]}, [NOW - 3600])
check("1-hour cache write at 2x input", d[str(NOW - 3600)]["listUnits"], 1000 * 4 / 2, tol=1)

# 19. Fast mode doubles every price.
d = run({"x.jsonl": [asst(NOW - 60, "a", "claude-opus-5-5", o=1000, fast=True)]}, [NOW - 3600])
check("fast mode Opus 5.5 output at 2x", d[str(NOW - 3600)]["listUnits"], 1000 * 20 * 2 / 2, tol=1)

# 20. A model the price table does not know is left out and listed, not priced as Sonnet.
d = run({"x.jsonl": [asst(NOW - 60, "a", "claude-nova-1", o=1000), asst(NOW - 50, "b", "claude-sonnet-5-5", o=10)]}, [NOW - 3600])
check("unknown model left out of the totals", d[str(NOW - 3600)]["listUnits"], 10 * 10 / 2, tol=1)
check("unknown model listed as unpriced", d["_unpriced"].get("claude-nova-1"), 1)

# ---------------- incremental reading ----------------
# 21. With a data folder the scanner keeps what it read.  After a transcript
#     grows, shrinks or is rewritten, the cached result must equal a fresh
#     full read.
def scan_home(home, dd=None):
    args = [NOW - 3600, f"--now={NOW}"] + ([f"--data-dir={dd}"] if dd else [])
    return run_in(home, args)[str(NOW - 3600)]


def write(home, name, recs, mtime, mode="w", tail_=""):
    pth = os.path.join(home, ".claude", "projects", "p", name)
    with open(pth, mode) as f:
        for rec in recs:
            f.write(json.dumps(rec, separators=(",", ":")) + "\n")
        f.write(tail_)
    os.utime(pth, (mtime, mtime))


home = home_with({})
dd = os.path.join(home, "data")
write(home, "g.jsonl", [asst(NOW - 300, "a", "claude-sonnet-5-5", i=100)], NOW - 200)
scan_home(home, dd)
write(home, "g.jsonl", [asst(NOW - 100, "b", "claude-sonnet-5-5", i=200)], NOW - 90, mode="a")
check("grown file: cached read = full read", scan_home(home, dd)["listUnits"], scan_home(home)["listUnits"])
check("grown file: both replies counted", scan_home(home, dd)["listUnits"], 300)
# a reply cut off mid-line is not counted until its line is complete
line = json.dumps(asst(NOW - 80, "c", "claude-sonnet-5-5", i=400), separators=(",", ":"))
write(home, "g.jsonl", [], NOW - 70, mode="a", tail_=line[:40])
check("half-written line not counted yet", scan_home(home, dd)["listUnits"], 300)
write(home, "g.jsonl", [], NOW - 60, mode="a", tail_=line[40:] + "\n")
check("completed line counted once", scan_home(home, dd)["listUnits"], 700)
check("half-written line was never unreadable", run_in(home, [NOW - 3600, f"--now={NOW}", f"--data-dir={dd}"])["_unreadable"], 0)
# a damaged reply (a complete line that isn't JSON) is left out and counted,
# once: a later scan reads it from the cache, not again
write(home, "g.jsonl", [], NOW - 55, mode="a", tail_='{"type":"assistant","message":{"usage":{"input_tokens":5}\n')
check("damaged reply counted", run_in(home, [NOW - 3600, f"--now={NOW}", f"--data-dir={dd}"])["_unreadable"], 1)
check("damaged reply counted once", run_in(home, [NOW - 3600, f"--now={NOW}", f"--data-dir={dd}"])["_unreadable"], 1)
check("damaged reply: cached = full read", run_in(home, [NOW - 3600, f"--now={NOW}"])["_unreadable"], 1)
check("damaged reply left out of the totals", scan_home(home, dd)["listUnits"], 700)
# rewritten (shorter, different start): read again from the beginning
write(home, "g.jsonl", [asst(NOW - 50, "z", "claude-sonnet-5-5", i=5)], NOW - 40)
check("rewritten file: cached read = full read", scan_home(home, dd)["listUnits"], scan_home(home)["listUnits"])
check("rewritten file: only the new content", scan_home(home, dd)["listUnits"], 5)
check("rewritten file: damaged reply gone with it", run_in(home, [NOW - 3600, f"--now={NOW}", f"--data-dir={dd}"])["_unreadable"], 0)
os.remove(os.path.join(home, ".claude", "projects", "p", "g.jsonl"))
check("deleted file: nothing left from the cache", scan_home(home, dd)["listUnits"], 0)
shutil.rmtree(home)

# 22. CLAUDE_CONFIG_DIR moves Claude Code's folder; the scanner follows it.
home = tempfile.mkdtemp()
cfg = os.path.join(home, "elsewhere")
os.makedirs(os.path.join(cfg, "projects", "p"))
with open(os.path.join(cfg, "projects", "p", "x.jsonl"), "w") as f:
    f.write(json.dumps(asst(NOW - 60, "a", "claude-sonnet-5-5", i=123)) + "\n")
os.utime(os.path.join(cfg, "projects", "p", "x.jsonl"), (NOW, NOW))
out = subprocess.run([sys.executable, "-I", SCAN, str(NOW - 3600), f"--now={NOW}", "--plugin=manapool"],
                     input="{}", capture_output=True, text=True, env=env_home(home, CLAUDE_CONFIG_DIR=cfg))
d = json.loads(out.stdout)
check("CLAUDE_CONFIG_DIR: transcripts found there", d[str(NOW - 3600)]["listUnits"], 123)
check("CLAUDE_CONFIG_DIR: data folder created there", os.path.exists(os.path.join(cfg, "plugins", "data", "manapool", "scan-cache.json")), True)
shutil.rmtree(home)

# ---------------- daily history (the History pane) ----------------
# 23. Days the scan covers are rebuilt each scan; older days come only from
#     the backfill and survive later scans.  A reply logged twice counts once,
#     the project is the session's folder.  Mythos Preview has no price: it is
#     left out and listed as unpriced, never priced as Fable.
def with_cwd(rec, cwd):
    return dict(rec, cwd=cwd)


def folder(*parts):
    """A folder path in this system's own form (/x/beta, or \\x\\beta on
    Windows), as Claude Code logs it.  The scanner splits on the system's
    separator to spot worktrees, so a /-style path would not match there."""
    return os.path.join(os.sep, *parts)


def local_day(t):
    return datetime.fromtimestamp(t).strftime("%Y-%m-%d")


home = home_with({})
dd = os.path.join(home, "data")
old_t = NOW - 20 * 86400               # out of the normal scan's reach
new_t = NOW - 600
write(home, "old.jsonl", [with_cwd(asst(old_t, "o1", "claude-sonnet-5-5", i=1000), folder("x", "alpha"))], old_t + 10)
write(home, "new.jsonl", [with_cwd(asst(new_t, "n1", "claude-opus-5-5", i=100, r=1000), folder("x", "beta")),
                          with_cwd(asst(new_t + 1, "n1", "claude-opus-5-5", i=100, r=1000), folder("x", "beta")),  # streamed copy
                          with_cwd(asst(new_t + 5, "n2", "claude-mythos-preview", i=10), folder("x", "beta")),
                          with_cwd(asst(new_t + 6, "n3", "claude-opus-5-5", i=10), folder("x", "beta", ".claude", "worktrees", "wt1"))],
      new_t + 10)
d = run_in(home, [NOW - 3 * 86400, f"--now={NOW}", f"--data-dir={dd}"])
h = d["_history"]
check("history: not complete before the backfill", h["full"], False)
check("history: old day not reached by a normal scan", local_day(old_t) in h["days"], False)
b = h["days"].get(local_day(new_t), {"m": {}, "p": {}, "r": 0, "n": 0})
# opus 5.5: input 4/2 = 2 units, cache read 0.2/2 = 0.1 unit per token
check("history: streamed reply counted once", b["m"].get("opus"), 100 * 2 + 1000 * 0.1 + 10 * 2)
check("history: re-reading = cache reads", b["r"], 100)
check("history: Mythos Preview not priced as Fable", ("mythos" in b["m"], "fable" in b["m"]), (False, False))
check("history: Mythos Preview listed as unpriced", d["_unpriced"].get("claude-mythos-preview"), 1)
check("history: worktree counts as its repository", sorted(b["p"]), ["beta"])
check("history: calls", b["n"], 2)
run_in(home, ["--backfill", f"--data-dir={dd}"])
d = run_in(home, [NOW - 3 * 86400, f"--now={NOW}", f"--data-dir={dd}"])
h = d["_history"]
check("history: complete after the backfill", h["full"], True)
check("history: backfilled day kept by later scans", h["days"].get(local_day(old_t), {}).get("p"), {"alpha": 1000})  # sonnet 5.5 input = 1 unit
check("history: covered day unchanged by backfill", h["days"][local_day(new_t)]["n"], 2)
shutil.rmtree(home)

# ---------------- model weights: by window, blended, kept ----------------
def windows_of(n, start, per_win):
    """Start times of the 5H windows holding n ticks, per_win to a window,
    5.5 hours apart (so none lands on a test's own ledger rows a whole number
    of days back); the last one starts at start (and is still open)."""
    nwin = -(-n // per_win)
    return [start - (nwin - 1 - w) * 5.5 * 3600 for w in range(nwin)]


# Opus and Fable ticks, 4 to a 5H window (since 0.8.0 the weights are
# measured on windows).  Each tick is 1% of the meter; Opus does 2,000 units
# per 1%, Fable only 1,000 (so Fable moves the meter 2x per unit).  The work
# per tick scatters (one reply of slop); a window of 4 holds a whole cycle of
# it, as a real window of many ticks averages it out.
def weight_case(n_opus, n_fable, start, per_win=4):
    seq = [("claude-opus-5-5", 2000)] * n_opus + [("claude-fable-5-1", 1000)] * n_fable
    jitter = [0.5, 1.5, 0.8, 1.2]
    recs, smp = [], []
    for w, ws in enumerate(windows_of(len(seq), start, per_win)):
        res_, t, pct = iso(ws + 5 * 3600), ws, 0
        smp.append({"at": ws, "kind": "five_hour", "pct": 0, "resetsAt": res_})
        for i in range(w * per_win, min(len(seq), (w + 1) * per_win)):
            model, per1 = seq[i]
            t += 60
            # opus 5.5 output = 10 units/token, fable 5.1 output = 25 units/token (list, 1 unit = Sonnet input)
            per_tok = 10 if "opus" in model else 25
            recs.append(asst(t, f"w{start}-{i}", model, o=round(per1 * jitter[i % 4] / per_tok)))
            t += 10
            pct += 1
            smp.append({"at": t, "kind": "five_hour", "pct": pct, "resetsAt": res_})
    return recs, smp

start = NOW - 4 * 3600
recs, smp = weight_case(20, 12, start)
home = home_with({"w.jsonl": recs})
dd = os.path.join(home, "data")
d = run_in(home, [start, f"--data-dir={dd}", f"--now={NOW}"], {"samples": smp, "ledger": []})
m = d["_fit"]["measured"]
check("weights: measured on windows", d["_fit"]["source"], "fit-windows")
check("weights: Fable/Opus measured from whole windows", m["fable"]["x"] / m["opus"]["x"], 2.0, tol=0.05)
check("weights: scattered ticks still trusted (4 Fable windows)", m["fable"]["trust"] > 0.8, True)
check("weights: windows counted per model", (m["fable"]["windows"], m["opus"]["windows"]), (3, 5))
# The ruler's own rate: Opus does 2,000 list units per 1% here.
check("weights: Opus units per 1% of 5H", d["_fit"]["per1"]["units"], 2000, tol=20)
check("weights: its range brackets it", d["_fit"]["per1"]["lo"] <= d["_fit"]["per1"]["units"] <= d["_fit"]["per1"]["hi"], True)
check("weights: used in costs follows the measurement", d["_fit"]["MM"]["fable"] / d["_fit"]["MM"]["opus"], 2.0, tol=0.15)
check("weights: range brackets the value used", m["fable"]["lo"] < d["_fit"]["MM"]["fable"] < m["fable"]["hi"], True)
check("weights: ticks kept in ticks.json", len(json.load(open(os.path.join(dd, "ticks.json")))["ticks"]), 32)
# Transcripts deleted (Claude Code removes old ones): the kept ticks still count.
os.remove(os.path.join(home, ".claude", "projects", "p", "w.jsonl"))
d2 = run_in(home, [start, f"--data-dir={dd}", f"--now={NOW}"], {"samples": smp, "ledger": []})
check("weights: kept ticks survive deleted transcripts", d2["_fit"]["measured"].get("fable", {}).get("x"), m["fable"]["x"], tol=0.001)
shutil.rmtree(home)

# Few windows: the value used stays nearer list price than measured.
recs, smp = weight_case(20, 8, start)
d = run({"w.jsonl": recs}, [start], {"samples": smp, "ledger": []})
f3 = d["_fit"]["measured"]["fable"]
check("weights: 2 windows are blended toward list (used below measured)", 1.0 < d["_fit"]["MM"]["fable"] < f3["x"], True)
check("weights: Haiku with no work stays at list", d["_fit"]["MM"]["haiku"], 1.0, tol=0)
# A model that led only one window has no weight of its own yet.
recs, smp = weight_case(20, 4, start)
d = run({"w.jsonl": recs}, [start], {"samples": smp, "ledger": []})
check("weights: one Fable window stays at list", (d["_fit"]["MM"]["fable"], "fable" in d["_fit"]["measured"]), (1.0, False))
# A new install: too few windows to measure anything.
recs, smp = weight_case(4, 4, start)
d = run({"w.jsonl": recs}, [start], {"samples": smp, "ledger": []})
check("weights: 2 windows in all stay at list prices", (d["_fit"]["source"], d["_fit"]["MM"]["fable"]), ("list", 1.0))
# Only one model used: nothing to compare, everything at list.
recs, smp = weight_case(0, 16, start)
d = run({"w.jsonl": recs}, [start], {"samples": smp, "ledger": []})
check("weights: a one-model user stays at list", (d["_fit"]["MM"]["fable"], d["_fit"]["anchor"]), (1.0, "average"))

# ---------------- review fixes (v0.5.1) ----------------
def tick_case(spec, start, per_win=4):
    """Transcripts and readings for a run of 1% ticks, per_win to a 5H
    window.  spec: one list per tick of (file, model, token counts) for the
    calls in it."""
    files_, smp = {}, []
    for w, ws in enumerate(windows_of(len(spec), start, per_win)):
        res_, t, pct = iso(ws + 5 * 3600), ws, 0
        smp.append({"at": ws, "kind": "five_hour", "pct": 0, "resetsAt": res_})
        for i in range(w * per_win, min(len(spec), (w + 1) * per_win)):
            t += 60
            for j, (fname, model, tok) in enumerate(spec[i]):
                files_.setdefault(fname, []).append(asst(t + j, f"k{start}-{i}-{j}", model, **tok))
            t += 10
            pct += 1
            smp.append({"at": t, "kind": "five_hour", "pct": pct, "resetsAt": res_})
    return files_, smp

# 24. (0.5.x to 0.7.4) Model weights were measured after a token-type fit.  The meter here counts a cache read 4x its list price and
#     treats Opus and Sonnet alike; each tick is 1,000 meter units.  Sonnet's
#     ticks are read-heavy, Opus's are not.  Measured on list units, Sonnet
#     would look ~1.6x Opus and pay the read factor twice.
#     (list units per token: Opus 5.5 in 2, out 10, read 0.1; Sonnet 5.5 in 1, out 5, read 0.05)
opus_t = [dict(o=80, i=100), dict(o=60, i=100, r=500), dict(o=70, i=50, r=500), dict(o=90, i=50)]
son_t = [dict(o=60, i=100, r=3000), dict(o=40, i=200, r=3000), dict(o=80, r=3000), dict(o=20, i=100, r=4000)]
# 4 windows of 4 ticks with different mixes (identical mixes in every
# window can't tell two models apart): 3+1, 1+3, 2+2, 2+2.
spec, io, is_ = [], 0, 0
for no, ns in [(3, 1), (1, 3), (2, 2), (2, 2)]:
    for _ in range(no):
        spec.append([("a.jsonl", "claude-opus-5-5", opus_t[io % 4])]); io += 1
    for _ in range(ns):
        spec.append([("a.jsonl", "claude-sonnet-5-5", son_t[is_ % 4])]); is_ += 1
fl, smp = tick_case(spec, start)
d = run(fl, [start], {"samples": smp, "ledger": []})
# Since 0.8.0 token-type weights are not fitted (see scan.py: reads cannot
# be told apart from the model weights on real data).  So K stays at list
# even here, and the model weights carry the difference: the read-heavy
# model (Sonnet) measures as pricier.  This is the known limitation the
# manual's "How accurate" section states.
check("token-type weights stay at list prices", d["_fit"]["K"], [1, 1, 1, 1])
m = d["_fit"]["measured"]
check("known limitation: a read-heavy model carries the read factor", m["sonnet"]["x"] > m["opus"]["x"], True)
check("no R² is reported any more", "r2" in d["_fit"], False)

# Windows that mix models count too (up to 0.7.21 only ticks 85%+ on one model
# did).  No window here is one model; work per tick is exact.
mix = [(3, 1), (1, 3), (2, 2), (3, 1), (1, 3), (4, 0), (2, 2)]
spec = []
for no, nf in mix:
    spec += [[("m.jsonl", "claude-opus-5-5", dict(o=200))]] * no + [[("m.jsonl", "claude-fable-5-1", dict(o=40))]] * nf
fl, smp = tick_case(spec, start, per_win=4)
d = run(fl, [start], {"samples": smp, "ledger": []})
check("weights: mixed windows measure Fable/Opus", d["_fit"]["measured"]["fable"]["x"], 2.0, tol=0.01)

# A model just picked up (Mythos on 2026-12-01: 0.5% of the work) gets a
# weight of its own from 2 windows where it did 10%+, instead of falling back
# to 1.0x (priced like Opus).  Two windows of 8 Opus + 2 Fable ticks, four of
# Opus only: Fable is 11% of those two windows and 4% of all work.
spec = []
for no, nf in [(8, 2), (10, 0), (10, 0), (8, 2), (10, 0), (10, 0)]:
    spec += [[("n.jsonl", "claude-opus-5-5", dict(o=200))]] * no + [[("n.jsonl", "claude-fable-5-1", dict(o=40))]] * nf
fl, smp = tick_case(spec, start, per_win=10)
d = run(fl, [start], {"samples": smp, "ledger": []})
fm = d["_fit"]["measured"].get("fable", {})
check("weights: a little-used model is measured from 2 windows", (fm.get("windows"), fm.get("x")), (2, 2.0))
check("weights: ...and blended toward list (4 points of it)", 1.0 < d["_fit"]["MM"]["fable"] < 2.0, True)

# No Opus at all: the ruler is the average, and Fable and Sonnet are still
# measured against each other.  Sonnet 5.5 output is 5 units a token, Fable
# 5.1 25: each tick here is 1,000 list units of either, and each moves 1%, so
# at list both models move the meter alike (Fable/Sonnet 1.0).
spec = []
for nf, nsn in [(1, 3), (3, 2), (2, 4), (1, 5), (2, 2)]:
    spec += [[("s.jsonl", "claude-fable-5-1", dict(o=40))]] * nf + [[("s.jsonl", "claude-sonnet-5-5", dict(o=200))]] * nsn
fl, smp = tick_case(spec, start, per_win=6)
d = run(fl, [start], {"samples": smp, "ledger": []})
ms = d["_fit"].get("measured", {})
check("no Opus: the ruler is the average", d["_fit"].get("anchor"), "average")
check("no Opus: Fable and Sonnet still measured", sorted(ms), ["fable", "sonnet"])
check("no Opus: Fable/Sonnet as the meter says", ms.get("fable", {}).get("x", 0) / max(ms.get("sonnet", {}).get("x", 1), 1e-9), 1.0, tol=0.01)

# Mythos has Fable's list price.  Until Mythos is measured it is priced like
# Fable, not like Opus; once measured it starts from Fable's weight.  Opus
# ticks: 2,000 list units per 1%; Fable and Mythos 5.1 output 25 units a token.
spec = []
for model, tok, n in [("claude-opus-5-5", 200, 4), ("claude-fable-5-1", 40, 4), ("claude-opus-5-5", 200, 4),
                      ("claude-fable-5-1", 40, 4), ("claude-mythos-5-1", 40, 4), ("claude-opus-5-5", 200, 4)]:
    spec += [[("y.jsonl", model, dict(o=tok))]] * n
fl, smp = tick_case(spec, start, per_win=4)
d = run(fl, [start], {"samples": smp, "ledger": []})
f_ = d["_fit"]
check("sibling: Mythos in one window is priced like Fable", (f_["MM"]["mythos"], "mythos" in f_["measured"]), (f_["MM"]["fable"], False))
check("sibling: ...which is not Opus's 1.0x", f_["MM"]["mythos"], 2.0, tol=0.1)
# Two Mythos windows at 3x Opus (27 tokens = 675 units per 1%): measured, and
# pulled toward Fable's 2.0x, not toward 1.0x.
spec += [[("y.jsonl", "claude-mythos-5-1", dict(o=27))]] * 8
fl, smp = tick_case(spec, start, per_win=4)
d = run(fl, [start], {"samples": smp, "ledger": []})
my, fb = d["_fit"]["measured"]["mythos"], d["_fit"]["MM"]["fable"]
want = math.exp(math.log(fb) + my["trust"] * (math.log(my["x"]) - math.log(fb)))
check("sibling: measured Mythos starts from Fable's weight", d["_fit"]["MM"]["mythos"], want, tol=0.02)

# 25. Deleting one of two transcripts behind a tick keeps the complete copy.
#     Opus ticks are split across a.jsonl and b.jsonl; Fable ticks are all in
#     a.jsonl.  After b.jsonl is deleted, the Opus ticks must not shrink.
jit = [0.5, 1.5, 0.8, 1.2]
spec = [[("a.jsonl", "claude-opus-5-5", dict(o=round(100 * jit[i % 4]))),
         ("b.jsonl", "claude-opus-5-5", dict(o=round(100 * jit[i % 4])))] for i in range(20)]
spec += [[("a.jsonl", "claude-fable-5-1", dict(o=round(40 * jit[i % 4])))] for i in range(12)]
fl, smp = tick_case(spec, start)
home = home_with(fl)
dd = os.path.join(home, "data")
d = run_in(home, [start, f"--data-dir={dd}", f"--now={NOW}"], {"samples": smp, "ledger": []})
before = d["_fit"]["measured"]["fable"]["x"] / d["_fit"]["measured"]["opus"]["x"]
check("partial deletion: Fable/Opus before", before, 2.0, tol=0.05)
os.remove(os.path.join(home, ".claude", "projects", "p", "b.jsonl"))
d = run_in(home, [start, f"--data-dir={dd}", f"--now={NOW}"], {"samples": smp, "ledger": []})
check("partial deletion: Fable/Opus unchanged", d["_fit"]["measured"]["fable"]["x"] / d["_fit"]["measured"]["opus"]["x"], before, tol=0.001)
kept_t = json.load(open(os.path.join(dd, "ticks.json")))["ticks"]
check("partial deletion: kept Opus ticks still have both calls", min((t[4] if len(t) > 4 else 0) for t in kept_t if "opus" in t[3]), 2)
shutil.rmtree(home)

# 26. Rule-3 rows priced every cache write as the 1-hour kind.  One whose
#     transcripts remain is rebuilt; one that cannot be rebuilt stays out of
#     the limit check.
d = run({"s.jsonl": [q1, q2]}, [NOW - 3600], {"samples": legacy, "ledger": [dict(row2, rule=3)]})
nr = d["_ledgerNew"][0] if d["_ledgerNew"] else {}
check("rule-3 row rebuilt under the current rule", nr.get("rule"), RULE_NOW)
check("rule-3 row rebuilt: 5-minute writes kept apart", {len(v) for v in nr.get("byModel", {}).values()}, {5})
gone = dict(row2, resetsAt=iso(NOW - 3 * 86400), pct=30)
for rule, n in ((3, 0), (RULE_NOW, 1)):
    d = run({"x.jsonl": [asst(NOW - 60, "a", "claude-sonnet-5-5", i=10)]}, [NOW - 3600, f"--since5h={NOW - 3600}"],
            {"samples": [], "ledger": [dict(gone, rule=rule)]})
    check(f"limit check counts a rule-{rule} row it cannot rebuild", d["_check"]["n"], n)

# 27. The History pane's limit chart uses the same rule (numbers.ts).
reg = open(os.path.join(os.path.dirname(os.path.abspath(SCAN_FILE)), "numbers.ts")).read()
m_ = re.search(r"LEDGER_RULE = (\d+)", reg)
check("numbers.ts LEDGER_RULE equals scan.py RULE", int(m_.group(1)) if m_ else None, RULE_NOW)

# 28. A transcript rewritten in place at the same size, past the first 4 KB,
#     is read again (1,000 -> 2,000 input tokens).
home = home_with({})
dd = os.path.join(home, "data")
pad = [user(NOW - 500, "x" * 60) for _ in range(60)]
write(home, "s.jsonl", pad + [asst(NOW - 100, "a", "claude-sonnet-5-5", i=1000)], NOW - 90)
scan_home(home, dd)
write(home, "s.jsonl", pad + [asst(NOW - 100, "a", "claude-sonnet-5-5", i=2000)], NOW - 80)
check("same-size rewrite past 4 KB: read again", scan_home(home, dd)["listUnits"], 2000)
shutil.rmtree(home)

# Tests 29 to 30b need the scanner's local time to be New York.  They get
# that by setting TZ, which macOS and Linux follow.  Windows does not
# understand a TZ name like America/New_York (it takes the time zone from its
# own settings), and Python there has no time zone database without the
# tzdata package.  So they are skipped on
# Windows; the daylight-saving and weekday logic itself is plain Python and
# is covered by the macOS and Linux runs.
if os.name == "nt":
    print("SKIP  tests 29 to 30b (New York local time): TZ names do not work on Windows")
else:
    # 29. Daylight-saving change (New York, 1 Nov 2026 is 25 hours long).  A scan
    #     reaching back to 5 AM on 1 Nov covers from 2 Nov's midnight on, so the
    #     backfilled 1 Nov stays whole.
    from zoneinfo import ZoneInfo
    ny = ZoneInfo("America/New_York")
    E = lambda *a: datetime(*a, tzinfo=ny).timestamp()
    home = home_with({})
    dd = os.path.join(home, "data")
    write(home, "d.jsonl", [asst(E(2026, 11, 1, 10), "d1", "claude-sonnet-5-5", i=100),
                            asst(E(2026, 11, 1, 23, 30), "d2", "claude-sonnet-5-5", i=100),
                            asst(E(2026, 11, 2, 10), "d3", "claude-sonnet-5-5", i=100)], E(2026, 11, 2, 10, 5))
    env_ny = env_home(home, TZ="America/New_York")
    def run_ny(args):
        o = subprocess.run([sys.executable, "-I", SCAN, *map(str, args)], input="{}", capture_output=True, text=True, env=env_ny)
        if o.returncode != 0:
            raise SystemExit(o.stderr)
        return json.loads(o.stdout)
    run_ny(["--backfill", f"--data-dir={dd}"])
    d = run_ny([E(2026, 11, 1, 5), f"--now={E(2026, 11, 2, 12)}", f"--data-dir={dd}"])
    check("DST: the 25-hour day keeps both calls", d["_history"]["days"].get("2026-11-01", {}).get("n"), 2)
    check("DST: the next day is covered", d["_history"]["days"].get("2026-11-02", {}).get("n"), 1)
    shutil.rmtree(home)

    # 29b. The hour the clocks go back (1 AM on 1 Nov 2026 in New York) happens
    #      twice.  h[1] holds both passes; x says how much came in the second
    #      (200 units at the first 1:30 AM, 100 at the second).  The day before
    #      gets no x.
    S = lambda *a, fold=0: datetime(*a, tzinfo=ny, fold=fold).timestamp()
    home = home_with({})
    dd = os.path.join(home, "data")
    write(home, "f.jsonl", [asst(S(2026, 10, 31, 12), "f0", "claude-sonnet-5-5", i=100),
                            asst(S(2026, 11, 1, 1, 30), "f1", "claude-sonnet-5-5", i=200),
                            asst(S(2026, 11, 1, 1, 30, fold=1), "f2", "claude-sonnet-5-5", i=100)], S(2026, 11, 1, 3))
    env_ny = env_home(home, TZ="America/New_York")
    d = run_ny([S(2026, 10, 30), f"--now={S(2026, 11, 1, 4)}", f"--data-dir={dd}"])
    nov1 = d["_history"]["days"].get("2026-11-01", {})
    check("DST: both passes of 1 AM in h[1]", (nov1.get("h") or [0, 0])[1], 300)
    check("DST: the second pass in x", nov1.get("x"), [1, 100])
    check("DST: no x on an ordinary day", "x" in d["_history"]["days"].get("2026-10-31", {}), False)
    shutil.rmtree(home)

    # 29c. A day kept before x existed is filled in once.  history.json holds
    #      1 Nov with 300 units at 1 AM and no x, older than the scan reaches:
    #      the scan says the history isn't full, the backfill adds x from the
    #      transcript (h untouched), and the history is full again.  A stored
    #      fall-back day whose transcripts are gone gets [hour, 0]: done.
    home = home_with({})
    dd = os.path.join(home, "data")
    os.makedirs(dd)
    h1 = [0] * 24
    h1[1] = 300
    stored = {"m": {"sonnet": 300}, "p": {"x": 300}, "h": h1, "r": 0, "n": 2}
    with open(os.path.join(dd, "history.json"), "w") as f:
        json.dump({"v": 1, "full": True, "days": {"2026-11-01": stored, "2025-11-02": dict(stored)}}, f)
    write(home, "f.jsonl", [asst(S(2026, 11, 1, 1, 30), "f1", "claude-sonnet-5-5", i=200),
                            asst(S(2026, 11, 1, 1, 30, fold=1), "f2", "claude-sonnet-5-5", i=100)], S(2026, 11, 1, 3))
    env_ny = env_home(home, TZ="America/New_York")
    later = S(2026, 11, 5, 12)
    d = run_ny([later - 3600, f"--now={later}", f"--data-dir={dd}"])
    check("DST repair: a stored day without x leaves the history not full", d["_history"]["full"], False)
    run_ny(["--backfill", f"--data-dir={dd}", f"--now={later}"])
    got = json.load(open(os.path.join(dd, "history.json")))["days"]
    check("DST repair: x from the transcript", got["2026-11-01"].get("x"), [1, 100])
    check("DST repair: h is left as it was", got["2026-11-01"]["h"][1], 300)
    check("DST repair: transcripts gone, marked done", got["2025-11-02"].get("x"), [1, 0])
    d = run_ny([later - 3600, f"--now={later}", f"--data-dir={dd}"])
    check("DST repair: full again after the backfill", d["_history"]["full"], True)
    shutil.rmtree(home)

    # ---------------- limit by time (the History pane) ----------------
    # 30. Kept ticks only (no transcripts).  Monday 9 AM ticks hold 1,000 units per
    #     1%, Saturday 9 AM ticks 2,000.  Left out: a tick crossing noon (two
    #     4-hour blocks), a 2-hour tick, and an outside-use tick (5% moved with
    #     almost no local work).  Local time in New York, so the weekday is fixed.
    L = lambda *a: datetime(*a, tzinfo=ny).timestamp()
    home = home_with({})
    dd = os.path.join(home, "data")
    os.makedirs(dd)
    tk = []
    for i in range(10):
        tk.append([L(2027, 1, 11, 9, i * 2), L(2027, 1, 11, 9, i * 2 + 1), 1, {"sonnet": [0, 1000, 0]}, 3])  # Mon
        tk.append([L(2027, 1, 9, 9, i * 2), L(2027, 1, 9, 9, i * 2 + 1), 1, {"sonnet": [0, 2000, 0]}, 3])   # Sat
    tk.append([L(2027, 1, 11, 11, 50), L(2027, 1, 11, 12, 10), 1, {"sonnet": [0, 1000, 0]}, 3])  # crosses noon
    tk.append([L(2027, 1, 12, 13, 0), L(2027, 1, 12, 15, 0), 1, {"sonnet": [0, 1000, 0]}, 3])    # 2 hours
    tk.append([L(2027, 1, 11, 10, 0), L(2027, 1, 11, 10, 5), 5, {"sonnet": [0, 100, 0]}, 1])     # outside use
    with open(os.path.join(dd, "ticks.json"), "w") as f:
        json.dump({"v": 2, "ticks": tk}, f)
    env_ny = env_home(home, TZ="America/New_York")
    d = run_ny([NOW - 3600, f"--now={NOW}", f"--data-dir={dd}"])
    bt = d.get("_byTime") or {}
    g = bt.get("grid") or [[None] * 6] * 7
    check("by time: 20 ticks kept (crossing, long and outside-use left out)", bt.get("ticks"), 20)
    check("by time: usual is all kept ticks pooled", bt.get("per1"), 1500, tol=1)
    check("by time: Monday 8 AM to noon", (g[0][2] or {}).get("per1"), 1000, tol=1)
    check("by time: Saturday 8 AM to noon", (g[5][2] or {}).get("per1"), 2000, tol=1)
    check("by time: Saturday tick count", (g[5][2] or {}).get("n"), 10)
    check("by time: the noon-crossing tick fills no afternoon cell", g[0][3], None)
    check("by time: a 90% range is reported", (g[0][2] or {}).get("err", 0) > 0, True)
    check("by time: Monday pools 1 day", (g[0][2] or {}).get("days"), 1)
    check("by time: one day alone has a range as wide as its figure", (g[0][2] or {}).get("err"), 1645, tol=1)
    shutil.rmtree(home)

    # 30b. The range is measured between days, not ticks (0.7.13).  Tuesday 9 AM
    #      over three days at 900, 1,000 and 1,100 units per 1%, 10 ticks each:
    #      the day spread is ~58, under the per-tick floor (1000 x 0.4 / sqrt 30 =
    #      73), so the 90% range is 1.645 x 73 = 120: trusted (12% < 15%).
    home = home_with({})
    dd = os.path.join(home, "data")
    os.makedirs(dd)
    tk = []
    for day, r in ((5, 900), (12, 1000), (19, 1100)):
        for i in range(10):
            tk.append([L(2027, 1, day, 9, i * 2), L(2027, 1, day, 9, i * 2 + 1), 1, {"sonnet": [0, r, 0]}, 3])
    with open(os.path.join(dd, "ticks.json"), "w") as f:
        json.dump({"v": 2, "ticks": tk}, f)
    d = run_ny([NOW - 3600, f"--now={NOW}", f"--data-dir={dd}"])
    c = ((d.get("_byTime") or {}).get("grid") or [[None] * 6] * 7)[1][2] or {}
    check("by time: Tuesday pools 3 days", c.get("days"), 3)
    check("by time: Tuesday per 1%", c.get("per1"), 1000, tol=1)
    check("by time: range from the day spread, floored per tick", c.get("err"), 120, tol=1)
    shutil.rmtree(home)

# 31. 5H and 7D readings are kept 120 days in the tick log (0.7.8: 5H was 30).
#     A 60-day-old 5H window has no transcripts behind it: it is kept for the
#     History pane only, and must make no ledger row and no elsewhere.
home = home_with({})
dd = os.path.join(home, "data")
os.makedirs(dd)
ra60 = iso(NOW - 60 * 86400 + 3600)
old = [{"at": NOW - 60 * 86400, "kind": "seven_day", "pct": 50, "resetsAt": iso(NOW - 55 * 86400)},
       {"at": NOW - 60 * 86400 - 600, "kind": "five_hour", "pct": 40, "resetsAt": ra60, "lu": 0, "models": {}},
       {"at": NOW - 60 * 86400, "kind": "five_hour", "pct": 50, "resetsAt": ra60, "lu": 0, "models": {"claude-fable-5-2": [0, 1000000, 0, 0]}},
       {"at": NOW - 200 * 86400, "kind": "five_hour", "pct": 30, "resetsAt": iso(NOW - 200 * 86400 + 3600)},
       {"at": NOW - 200 * 86400, "kind": "seven_day", "pct": 40, "resetsAt": iso(NOW - 195 * 86400)}]
with open(os.path.join(dd, "samples.jsonl"), "w") as f:
    for s in old:
        f.write(json.dumps(s) + "\n")
d = run_in(home, [NOW - 3600, f"--now={NOW}", f"--data-dir={dd}"])
kinds = sorted((s["kind"], s["pct"]) for s in d.get("_samples", []))
check("tick log: 60-day-old readings stay, 200-day ones go", kinds, [("five_hour", 40), ("five_hour", 50), ("seven_day", 50)])
check("tick log: a finished window's readings go out slimmed", sorted(next(s for s in d["_samples"] if s["kind"] == "five_hour")), ["at", "kind", "pct", "resetsAt", "ts", "u"])
check("tick log: a reading with no work here has no families", next(s for s in d["_samples"] if s["kind"] == "five_hour")["u"], {})
check("tick log: a finished 5H reading keeps its families' work (0.7.16)", sorted(next(s for s in d["_samples"] if s["kind"] == "five_hour" and s["pct"] == 50)["u"]), ["fable"])
check("old 5H window without transcripts: no ledger row", [r for r in d.get("_ledgerNew", []) if r.get("resetsAt") == ra60], [])
check("old 5H window without transcripts: no elsewhere", any(b.get("e") for b in d["_history"]["days"].values()), False)
check("old 5H window without transcripts: no limit size", ra60 in (d.get("_limitSize") or {}), False)
shutil.rmtree(home)

# 32. Elsewhere: the meter moves 0 -> 10% with 1,000 units here, then
#     10 -> 15% with nothing here (a cloud session, say).  The work here
#     moved 10 points, so the window buys 1000 / 10 units per 1% (not / 15:
#     the elsewhere points are in the top reading but not in the work), and
#     the second tick is 5 x 100 = 500 units elsewhere, on the day of the
#     reading that showed it.  The first tick has its work and is not counted.
end = NOW + 3600
st = end - 5 * 3600
resets = iso(end)
files = {"s.jsonl": [user(st + 300), asst(st + 600, "m1", "claude-sonnet-5-5", i=1000)]}
smp = [{"at": st + 60, "kind": "five_hour", "pct": 0, "resetsAt": resets},
       {"at": st + 3600, "kind": "five_hour", "pct": 10, "resetsAt": resets},
       {"at": st + 7200, "kind": "five_hour", "pct": 15, "resetsAt": resets}]
d = run(files, [NOW - 3 * 86400], {"samples": smp, "ledger": []})
day = datetime.fromtimestamp(st + 7200).strftime("%Y-%m-%d")
check("elsewhere: 5% with no local work, in list units", d["_history"]["days"].get(day, {}).get("e"), 500, tol=1)
first = datetime.fromtimestamp(st + 3600).strftime("%Y-%m-%d")
if first != day:
    check("elsewhere: the tick with local work adds nothing", d["_history"]["days"].get(first, {}).get("e"), None)

# 33. A window with no local work at all borrows the median units per 1% of
#     the others (here one window at 100 per 1%): 4% moved = 400 units.
end2 = NOW - 6 * 3600
st2 = end2 - 5 * 3600
r2 = iso(end2)
files = {"s.jsonl": [user(st2 + 300), asst(st2 + 600, "m1", "claude-sonnet-5-5", i=1000)]}
smp = [{"at": st2 + 60, "kind": "five_hour", "pct": 0, "resetsAt": r2},
       {"at": st2 + 3600, "kind": "five_hour", "pct": 10, "resetsAt": r2},
       {"at": st + 60, "kind": "five_hour", "pct": 0, "resetsAt": resets},
       {"at": st + 3600, "kind": "five_hour", "pct": 4, "resetsAt": resets}]
d = run(files, [NOW - 3 * 86400], {"samples": smp, "ledger": []})
day = datetime.fromtimestamp(st + 3600).strftime("%Y-%m-%d")
check("elsewhere: an all-elsewhere window uses the median per 1%", d["_history"]["days"].get(day, {}).get("e"), 400, tol=1)

# 34. Use before the first reading here: a window's first reading is 30%
#     with no work here (a cloud session ran while no session was open).
#     The window starts at 0%, so 0 -> 30% is a tick like any other.  The
#     window has no work of its own, so it borrows the ledger's usual
#     100 units per 1%: 3,000 units elsewhere.
end = NOW + 3600
st = end - 5 * 3600
led = [{"kind": "five_hour", "resetsAt": iso(NOW - 86400), "per1": 100, "pct": 20, "rule": RULE_NOW}]
smp = [{"at": st + 3 * 3600, "kind": "five_hour", "pct": 30, "resetsAt": iso(end)}]
d = run({"s.jsonl": [user(NOW - 2 * 86400)]}, [NOW - 3 * 86400], {"samples": smp, "ledger": led})
days = d["_history"]["days"]
day = datetime.fromtimestamp(st + 3 * 3600).strftime("%Y-%m-%d")
check("elsewhere: use before the first reading counts from the window start", days.get(day, {}).get("e"), 3000, tol=1)
check("elsewhere: the reading marks the day measured", days.get(day, {}).get("s"), 1)

# 35. A whole 5H window used elsewhere and reset before a session here read
#     the meter: only the 7D meter shows it.  7D goes 10 -> 14% over 30
#     hours with nothing here.  The work here moved 11 of the window's 15
#     points (the 1-point step after the jump is rounding, so it stays with
#     the work here): 1000 / 11 = 90.9 units per 1%, so 4 points = 364 units,
#     on the day of the later reading, marked "since" the earlier one.  The
#     1-point step adds nothing.
end7 = NOW + 3 * 86400
st7 = end7 - 7 * 86400
r7 = iso(end7)
t0, t1 = NOW - 40 * 3600, NOW - 10 * 3600
files = {"s.jsonl": [user(st7 + 600), asst(st7 + 900, "m1", "claude-sonnet-5-5", i=1000)]}
smp = [{"at": t0, "kind": "seven_day", "pct": 10, "resetsAt": r7},
       {"at": t1, "kind": "seven_day", "pct": 14, "resetsAt": r7},
       {"at": NOW - 60, "kind": "seven_day", "pct": 15, "resetsAt": r7}]
d = run(files, [st7], {"samples": smp, "ledger": []})
days = d["_history"]["days"]
b1 = days.get(datetime.fromtimestamp(t1).strftime("%Y-%m-%d"), {})
check("elsewhere: a 4-point 7D jump with nothing here counts", b1.get("e"), 364, tol=1)
check("elsewhere: the jump is marked since its start", b1.get("es"), t0)
check("elsewhere: a 1-point 7D step adds nothing", sum(v.get("e", 0) for v in days.values()), 364, tol=1)

# 36. The same span seen by both meters is counted once.  A 5H window's only
#     reading (30% at 10 units per 1% = 300 units) lands with the 7D reading
#     that jumped 4 points (400 units at this window's 1000 / 10): the 5H tick already explains the
#     jump, so the day holds 300, not 700.
smp = [{"at": t0, "kind": "seven_day", "pct": 10, "resetsAt": r7},
       {"at": t1, "kind": "seven_day", "pct": 14, "resetsAt": r7},
       {"at": t1, "kind": "five_hour", "pct": 30, "resetsAt": iso(t1 + 3600)}]
led = [{"kind": "five_hour", "resetsAt": iso(NOW - 3 * 86400), "per1": 10, "pct": 20, "rule": RULE_NOW}]
d = run(files, [st7], {"samples": smp, "ledger": led})
days = d["_history"]["days"]
check("elsewhere: 5H and 7D seeing the same use count it once", sum(v.get("e", 0) for v in days.values()), 300, tol=1)

# 37. Mostly elsewhere: a cloud session runs the window to 30% before any
#     reading here, then 1,000 units here move it to 35%.  The work here
#     moved 5 points, so 200 units per 1%, and the 30 points are 6,000 units.
#     Dividing by the top reading (1000 / 35) would have shown 857.
end = NOW + 3600
st = end - 5 * 3600
files = {"s.jsonl": [user(st + 3 * 3600 + 60), asst(st + 3 * 3600 + 120, "m1", "claude-sonnet-5-5", i=1000)]}
smp = [{"at": st + 3 * 3600, "kind": "five_hour", "pct": 30, "resetsAt": iso(end)},
       {"at": st + 4 * 3600, "kind": "five_hour", "pct": 35, "resetsAt": iso(end)}]
d = run(files, [NOW - 3 * 86400], {"samples": smp, "ledger": []})
tot = sum(v.get("e", 0) for v in d["_history"]["days"].values())
check("elsewhere: a mostly-elsewhere window is weighed by the work here", tot, 6000, tol=1)

# 38. Limit check: work per 1% counts only the points the work here moved.
#     1,000 units take this window 0 -> 10%, then a cloud session takes it
#     to 15%.  1000 / 10 = 100 per 1% (dividing by 15 would read as a limit a
#     third smaller).  A past row of 40% with 20% elsewhere and 2,000 units
#     is likewise 2000 / 20 = 100, not 50.
end = NOW + 3600
st = end - 5 * 3600
files = {"s.jsonl": [user(st + 300), asst(st + 600, "m1", "claude-sonnet-5-5", i=1000)]}
smp = [{"at": st + 60, "kind": "five_hour", "pct": 0, "resetsAt": iso(end)},
       {"at": st + 3600, "kind": "five_hour", "pct": 10, "resetsAt": iso(end)},
       {"at": st + 7200, "kind": "five_hour", "pct": 15, "resetsAt": iso(end)}]
led = [{"kind": "five_hour", "resetsAt": iso(NOW - 86400), "start": NOW - 86400 - 18000, "end": NOW - 86400,
        "pct": 40, "outside": 20, "units": 2000, "per1": 50, "rule": RULE_NOW}]
d = run(files, [st, f"--since5h={st}"], {"samples": smp, "ledger": led})
check("limit check: elsewhere points left out of work per 1%", d["_check"]["per1"], 100)
check("limit check: points moved here", d["_check"]["herePct"], 10)
check("limit check: a past row is measured over its points here", d["_check"]["lo"], 100)

# 39. The first, partly covered day of a scan is never rebuilt, but it gets
#     its elsewhere fields once: readings counted, and 10% elsewhere at the
#     usual 100 per 1%.  A later scan that sees less of it does not
#     overwrite them.
noon = int(datetime(2027, 1, 13, 12).timestamp())
now2 = noon + 2 * 86400
home = home_with({"s.jsonl": [user(noon - 86400)]})
dd = os.path.join(home, "data")
r39 = iso(noon + 4 * 3600)
smp = [{"at": noon + 3600, "kind": "five_hour", "pct": 0, "resetsAt": r39},
       {"at": noon + 7200, "kind": "five_hour", "pct": 10, "resetsAt": r39}]
led = [{"kind": "five_hour", "resetsAt": iso(noon - 86400), "pct": 20, "outside": 0, "per1": 100, "rule": RULE_NOW}]
d = run_in(home, [noon, f"--now={now2}", f"--data-dir={dd}"], {"samples": smp, "ledger": led})
b = d["_history"]["days"].get("2027-01-13", {})
check("first day: readings counted", b.get("s"), 2)
check("first day: elsewhere filled in", b.get("e"), 1000, tol=1)
hp = os.path.join(dd, "history.json")
h = json.load(open(hp))
h["days"]["2027-01-13"]["e"] = 7
with open(hp, "w") as f:
    json.dump(h, f)
d = run_in(home, [noon, f"--now={now2}", f"--data-dir={dd}"], {"samples": smp, "ledger": led})
check("first day: set once, never overwritten", d["_history"]["days"].get("2027-01-13", {}).get("e"), 7)
shutil.rmtree(home)

# 40. Rounding: 350 units take the meter 0 -> 4% (really about 4.9), and the
#     next reading ticks to 5% with nothing behind it.  The tick before
#     explains it, so it is not elsewhere.  A 1-point tick after a quiet
#     elsewhere tick still counts.
end = NOW + 3600
st = end - 5 * 3600
files = {"s.jsonl": [user(st + 300), asst(st + 600, "m1", "claude-sonnet-5-5", i=350)]}
smp = [{"at": st + 60, "kind": "five_hour", "pct": 0, "resetsAt": iso(end)},
       {"at": st + 3600, "kind": "five_hour", "pct": 4, "resetsAt": iso(end)},
       {"at": st + 3700, "kind": "five_hour", "pct": 5, "resetsAt": iso(end)}]
d = run(files, [NOW - 3 * 86400], {"samples": smp, "ledger": []})
check("rounding: a 1-point tick the tick before explains is not elsewhere",
      sum(v.get("e", 0) for v in d["_history"]["days"].values()), 0)
smp += [{"at": st + 7200, "kind": "five_hour", "pct": 9, "resetsAt": iso(end)},
        {"at": st + 7300, "kind": "five_hour", "pct": 10, "resetsAt": iso(end)}]
d = run(files, [NOW - 3 * 86400], {"samples": smp, "ledger": []})
check("rounding: a 1-point tick after a quiet elsewhere tick counts", d["_history"]["days"] and
      round(sum(v.get("e", 0) for v in d["_history"]["days"].values()) / 70), 5)

# 41. A row whose elsewhere count was made under an older rule is rebuilt
#     while its readings are on disk, with the same work per 1%.
end = NOW - 600
st = end - 5 * 3600
files = {"s.jsonl": [user(st + 60), asst(st + 120, "m1", "claude-sonnet-5-5", i=1000)]}
smp = [{"at": st + 30, "kind": "five_hour", "pct": 0, "resetsAt": iso(end)},
       {"at": st + 3600, "kind": "five_hour", "pct": 20, "resetsAt": iso(end)}]
old = [{"kind": "five_hour", "resetsAt": iso(end), "start": st, "end": end, "pct": 20, "seen": st + 3600, "units": 1000,
        "per1": 50, "tokens": [1000, 0, 0, 0], "models": ["Sonnet"], "outside": 4, "weights": "list", "at": end,
        "readings": 2, "rule": RULE_NOW}]
d = run(files, [NOW - 3600], {"samples": smp, "ledger": old})
row = (d["_ledgerNew"] or [{}])[0]
check("old elsewhere rule: row rebuilt", (row.get("outside"), row.get("orule"), row.get("per1")), (0, ORULE_NOW, 50))

# 42. Meter lag: 90 units of work here (0.9 of a point at 100 per 1%), then a
#     reading that still shows 0%, then 1% twenty seconds later with 5 more
#     units.  The meter was catching up on the work, not counting use
#     elsewhere.  (Found by review: the 0% tick used to drop its work.)
end = NOW + 3600
st = end - 5 * 3600
led = [{"kind": "five_hour", "resetsAt": iso(NOW - 86400), "per1": 100, "pct": 20, "outside": 0, "rule": RULE_NOW}]
files = {"s.jsonl": [user(st + 500), asst(st + 600, "m1", "claude-sonnet-5-5", i=90),
                     asst(st + 3610, "m2", "claude-sonnet-5-5", i=5)]}
smp = [{"at": st + 3600, "kind": "five_hour", "pct": 0, "resetsAt": iso(end)},
       {"at": st + 3620, "kind": "five_hour", "pct": 1, "resetsAt": iso(end)}]
d = run(files, [NOW - 3 * 86400], {"samples": smp, "ledger": led})
check("lag: a 0% reading after work is not followed by false elsewhere",
      sum(v.get("e", 0) for v in d["_history"]["days"].values()), 0)

# 43. Heavy work, meter catching up in jumps: 600 units in 3 minutes (6
#     points at 100 per 1%) with readings 0 -> 1 -> 6 a minute apart; the
#     jump of 5 has only 100 units in its own tick but the last few minutes'
#     work is still on its way.  Not elsewhere.
files = {"s.jsonl": [user(st + 500)] + [asst(st + 600 + 30 * i, f"h{i}", "claude-sonnet-5-5", i=100) for i in range(6)]}
smp = [{"at": st + 560, "kind": "five_hour", "pct": 0, "resetsAt": iso(end)},
       {"at": st + 700, "kind": "five_hour", "pct": 1, "resetsAt": iso(end)},
       {"at": st + 760, "kind": "five_hour", "pct": 6, "resetsAt": iso(end)}]
d = run(files, [NOW - 3 * 86400], {"samples": smp, "ledger": led})
check("lag: a catch-up jump during heavy work is not elsewhere",
      sum(v.get("e", 0) for v in d["_history"]["days"].values()), 0)

# 44. But old work does not hide a jump: 1,000 units, the meter shows 10%
#     23 minutes later (the computer quiet since), then +5% an hour on with
#     nothing here.  Still elsewhere.  (Work in the 15 minutes before a tick
#     does count towards it: then lag and use elsewhere at the same time
#     can't be told apart, and it is not called elsewhere.)
files = {"s.jsonl": [user(st + 500), asst(st + 600, "m1", "claude-sonnet-5-5", i=1000)]}
smp = [{"at": st + 2000, "kind": "five_hour", "pct": 10, "resetsAt": iso(end)},
       {"at": st + 5600, "kind": "five_hour", "pct": 15, "resetsAt": iso(end)}]
d = run(files, [NOW - 3 * 86400], {"samples": smp, "ledger": led})
check("lag: old work does not hide later use elsewhere",
      sum(v.get("e", 0) for v in d["_history"]["days"].values()), 500, tol=1)

# 45. A new install (no ledger) with a window used only elsewhere: the ledger
#     row and the limit check count it too (they used to say 0, and the row
#     was then never rebuilt).  The other window, 1,000 units over 10%, gives
#     the usual 100 per 1%.
end2 = NOW - 6 * 3600
st2 = end2 - 5 * 3600
end3 = NOW - 600
st3 = end3 - 5 * 3600
files = {"s.jsonl": [user(st2 + 300), asst(st2 + 600, "m1", "claude-sonnet-5-5", i=1000)]}
smp = [{"at": st2 + 60, "kind": "five_hour", "pct": 0, "resetsAt": iso(end2)},
       {"at": st2 + 3600, "kind": "five_hour", "pct": 10, "resetsAt": iso(end2)},
       {"at": st3 + 3600, "kind": "five_hour", "pct": 30, "resetsAt": iso(end3)}]
d = run(files, [NOW - 3 * 86400], {"samples": smp, "ledger": []})
rows = {r["resetsAt"]: r for r in d["_ledgerNew"]}
check("no ledger: an all-elsewhere window's row counts it", rows.get(iso(end3), {}).get("outside"), 30)

# 46. The weighting settles: elsewhere plus work here never adds up to more
#     than the meter.  Work 1,072 units early, cloud jumps later.
files = {"s.jsonl": [user(st + 300), asst(st + 600, "m1", "claude-sonnet-5-5", i=1072)]}
smp = [{"at": st + 60, "kind": "five_hour", "pct": 0, "resetsAt": iso(end)},
       {"at": st + 900, "kind": "five_hour", "pct": 10, "resetsAt": iso(end)},
       {"at": st + 4500, "kind": "five_hour", "pct": 14, "resetsAt": iso(end)},
       {"at": st + 8100, "kind": "five_hour", "pct": 17, "resetsAt": iso(end)},
       {"at": st + 11700, "kind": "five_hour", "pct": 24, "resetsAt": iso(end)}]
d = run(files, [st, f"--since5h={st}"], {"samples": smp, "ledger": []})
c_ = d["_check"]
check("settled: elsewhere + here points = the meter", c_["outside"] + c_["herePct"], 24)
check("settled: work per 1% is the work over the points here", c_["per1"], round(1072 / c_["herePct"]), tol=1)

# 47. 7D: one point of work still on its way does not hide a 4-point jump.
#     900 units moved 7D to 9% (and 0.9 of a point is left unshown), then the
#     meter jumps to 13% with nothing here: 3 points at least are elsewhere.
end7 = NOW + 3 * 86400
st7 = end7 - 7 * 86400
files = {"s.jsonl": [user(st7 + 600), asst(st7 + 900, "m1", "claude-sonnet-5-5", i=990)]}
smp = [{"at": st7 + 1200, "kind": "seven_day", "pct": 9, "resetsAt": iso(end7)},
       {"at": NOW - 10 * 3600, "kind": "seven_day", "pct": 13, "resetsAt": iso(end7)}]
d = run(files, [st7], {"samples": smp, "ledger": []})
e7 = sum(v.get("e", 0) for v in d["_history"]["days"].values())
check("7D: a jump is not hidden by a point of work still on its way", e7 >= 300, True)

# 48. The carry's "usual" is for windows on the same model.  Opus windows buy
#     far more list units per 1% than Fable ones (list prices weigh models
#     unlike the meter).  A Fable catch-up jump, as in 43, must not be called
#     elsewhere just because the all-model usual is Opus-sized.
end = NOW + 3600
st = end - 5 * 3600
led = ([{"kind": "five_hour", "resetsAt": iso(NOW - (10 + i) * 86400), "per1": 10 ** 7, "pct": 20, "outside": 0,
         "models": ["Opus"], "rule": RULE_NOW} for i in range(4)] +
       [{"kind": "five_hour", "resetsAt": iso(NOW - (20 + i) * 86400), "per1": 1, "pct": 20, "outside": 0,
         "models": ["Fable"], "rule": RULE_NOW} for i in range(3)])
files = {"s.jsonl": [user(st + 500)] + [asst(st + 600 + 30 * i, f"f{i}", "claude-fable-5-2", i=100) for i in range(5)]}
smp = [{"at": st + 560, "kind": "five_hour", "pct": 0, "resetsAt": iso(end)},
       {"at": st + 700, "kind": "five_hour", "pct": 1, "resetsAt": iso(end)},
       {"at": st + 725, "kind": "five_hour", "pct": 6, "resetsAt": iso(end)}]
d = run(files, [NOW - 3 * 86400], {"samples": smp, "ledger": led})
check("carry: a Fable window is judged against Fable windows",
      sum(v.get("e", 0) for v in d["_history"]["days"].values()), 0)

# 49. Busy computer: a 1-point tick with almost no work of its own, but with
#     work here a few minutes before it, is not elsewhere (lag, or use
#     elsewhere alongside work here, which can't be told apart).
files = {"s.jsonl": [user(st + 500), asst(st + 600, "m1", "claude-sonnet-5-5", i=300),
                     asst(st + 900, "m2", "claude-sonnet-5-5", i=300)]}
smp = [{"at": st + 60, "kind": "five_hour", "pct": 0, "resetsAt": iso(end)},
       {"at": st + 950, "kind": "five_hour", "pct": 6, "resetsAt": iso(end)},
       {"at": st + 1000, "kind": "five_hour", "pct": 7, "resetsAt": iso(end)}]
d = run(files, [NOW - 3 * 86400], {"samples": smp, "ledger": led})
check("busy: a tick right after work here is not elsewhere",
      sum(v.get("e", 0) for v in d["_history"]["days"].values()), 0)

# ---------------- v0.7.2 ----------------
# 50. S2: one backfill at a time.  While another session holds backfill.lock,
#     a second one says "busy" at once and writes nothing.
#     The lock is held the same way scan.py takes it: fcntl on macOS and
#     Linux, msvcrt (one byte at the start of the file) on Windows, which has
#     no fcntl.
def hold_lock(f):
    try:
        import fcntl
        fcntl.flock(f, fcntl.LOCK_EX)
    except ImportError:
        import msvcrt
        f.seek(0)
        msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)


def release_lock(f):
    try:
        import fcntl
        fcntl.flock(f, fcntl.LOCK_UN)
    except ImportError:
        import msvcrt
        f.seek(0)
        msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)


home = home_with({"x.jsonl": [asst(NOW - 60, "a", "claude-sonnet-5-5", i=10)]})
dd = os.path.join(home, "data")
os.makedirs(dd)
held = open(os.path.join(dd, "backfill.lock"), "a+")
hold_lock(held)
d = run_in(home, ["--backfill", f"--data-dir={dd}", f"--now={NOW}"])
check("backfill: a second one at the same time says busy", d.get("backfill"), "busy")
check("backfill: the busy one writes no history", os.path.exists(os.path.join(dd, "history.json")), False)
release_lock(held); held.close()

# 51. S2: a run that succeeds leaves no back-off and marks the history full.
d = run_in(home, ["--backfill", f"--data-dir={dd}", f"--now={NOW}"])
check("backfill: a free lock runs it", d.get("backfill"), 1)
check("backfill: success leaves no back-off file", os.path.exists(os.path.join(dd, "backfill.json")), False)
d = run_in(home, [NOW - 3600, f"--data-dir={dd}", f"--now={NOW}"])
check("backfill: after success the scan reports no wait", d["_backfillNext"], 0)

# 52. S2: a run that died (its state file left behind, as written before the
#     run) makes the next wait 2 minutes after a second failure, and the
#     normal scan reports when; a backfill asked for before then waits.
os.remove(os.path.join(dd, "history.json"))
with open(os.path.join(dd, "backfill.json"), "w") as f:
    json.dump({"fails": 1, "next": NOW + 60}, f)
d = run_in(home, [NOW - 3600, f"--data-dir={dd}", f"--now={NOW}"])
check("backfill: the scan reports the wait after a failure", d["_backfillNext"], NOW + 60)
d = run_in(home, ["--backfill", f"--data-dir={dd}", f"--now={NOW + 30}"])
check("backfill: asked for during the wait, it waits", d.get("backfill"), "wait")
st_ = json.load(open(os.path.join(dd, "backfill.json")))
check("backfill: the wait is untouched by a refused run", st_["fails"], 1)
# a run after the wait that crashes (here: history.json can't be written)
# leaves the doubled wait behind, so it is not retried on every refresh
os.remove(os.path.join(dd, "history.json"))
os.makedirs(os.path.join(dd, "history.json"))
env = env_home(home)
pr = subprocess.run([sys.executable, "-I", SCAN, "--backfill", f"--data-dir={dd}", f"--now={NOW + 61}"],
                    input="{}", capture_output=True, text=True, env=env)
st_ = json.load(open(os.path.join(dd, "backfill.json")))
check("backfill: a crashed run exits with an error", pr.returncode != 0, True)
check("backfill: a crashed run counts as a failure", st_["fails"], 2)
check("backfill: the wait doubles after it", st_["next"], NOW + 61 + 120)
shutil.rmtree(home)

# 53. C1: fast mode in the forecasts.  The same turn, once fast and once at
#     standard speed: re-priced on its own model the fast one costs FAST
#     times as much (the next turn runs fast too), on another model the
#     same (fast mode stays with its model); the session says it is fast.
def one_turn(fast):
    sid = "fff"
    files = {f"{sid}.jsonl": [user(NOW - 300), asst(NOW - 290, "q1", "claude-opus-5-5", i=100, o=1000, fast=fast)]}
    return run(files, [NOW - 3600, f"--session-id={sid}", f"--since5h={NOW - 3600}"])["_session"]
fs, ss = one_turn(True), one_turn(False)
check("fast: re-priced on its own model it stays fast", fs["turns"][0]["on"]["opus"], 2 * ss["turns"][0]["on"]["opus"], tol=1)
check("fast: re-priced on another model it is standard", fs["turns"][0]["on"]["sonnet"], ss["turns"][0]["on"]["sonnet"], tol=1)
check("fast: the session reports fast mode", (fs["fast"], ss["fast"], fs["fastX"]), (True, False, 2.0))
# one source: after fast mode is switched off, the earlier fast turn is
# forecast at standard speed (it would run at standard speed now)
sid = "ggg"
files = {f"{sid}.jsonl": [user(NOW - 300), asst(NOW - 290, "g1", "claude-opus-5-5", i=100, o=1000, fast=True),
                          user(NOW - 200), asst(NOW - 190, "g2", "claude-opus-5-5", i=100, o=1000)]}
gs = run(files, [NOW - 3600, f"--session-id={sid}", f"--since5h={NOW - 3600}"])["_session"]
check("fast: after switching it off, an earlier fast turn forecasts at standard speed",
      gs["turns"][0]["on"]["opus"], ss["turns"][0]["on"]["opus"], tol=1)
check("fast: the turn as it ran still counts its fast price", gs["turns"][0]["u"], 2 * gs["turns"][1]["u"], tol=1)

# ---------------- v0.7.4 ----------------
# 54. Mythos is priced per version, at its Fable twin's price; a Mythos with
#     no listed price (Preview) stays unpriced and listed.
files = {"s.jsonl": [asst(NOW - 600, "y1", "claude-mythos-5-2", i=1000),
                     asst(NOW - 590, "y2", "claude-fable-5-2", i=1000),
                     asst(NOW - 580, "y3", "claude-mythos-preview", i=1000)]}
d = run(files, [NOW - 3600])
mo = d[str(NOW - 3600)]["models"]
check("mythos: 5.2 is priced", mo.get("claude-mythos-5-2", {}).get("units"), mo.get("claude-fable-5-2", {}).get("units"))
check("mythos: Preview stays unpriced", d["_unpriced"], {"claude-mythos-preview": 1})
check("mythos: weights sent for the band", "mythos" in d["_weights"], True)

# 55. R5: the 5H rate counts work only up to the newest reading.  10% after
#     1,000 units; 1,000 more units after the reading have not shown yet.
st = NOW - 3600
ra = iso(st + 5 * 3600)
files = {"s.jsonl": [user(st + 60), asst(st + 120, "r1", "claude-sonnet-5-5", i=1000),
                     asst(st + 900, "r2", "claude-sonnet-5-5", i=1000)]}
smp = [{"at": st + 30, "kind": "five_hour", "pct": 0, "resetsAt": ra, "ts": 1},
       {"at": st + 600, "kind": "five_hour", "pct": 10, "resetsAt": ra, "ts": 1}]
d = run(files, [st, f"--since5h={st}"], {"samples": smp, "ledger": []})
check("rate: % per unit uses work up to the reading", d["_rate5"], 10 / 1000, tol=1e-6)

# 56. A2: 12 sessions claim the same once-per-window alert at once; exactly
#     one wins, and a later claim for the same window loses too.
home = home_with({"x.jsonl": [asst(NOW - 60, "a", "claude-sonnet-5-5", i=10)]})
dd = os.path.join(home, "data")
procs = [run_in(home, [f"--data-dir={dd}", f"--claim=wall5h|{ra}"], wait=False) for _ in range(12)]
wins_ = sum(json.loads(pr.communicate()[0])["claimed"] for pr in procs)
check("claim: one of 12 parallel claims wins", wins_, 1)
check("claim: a later claim for the same window loses", run_in(home, [f"--data-dir={dd}", f"--claim=wall5h|{ra}"])["claimed"], False)
check("claim: the next window can be claimed", run_in(home, [f"--data-dir={dd}", f"--claim=wall5h|next"])["claimed"], True)
shutil.rmtree(home)

# 57. Limit size is weighed by model.  The meter here counts Fable at 2x
#     Opus (weight_case).  A Fable window and an Opus window that each moved
#     10 points for the same meter work: at list prices the Fable one buys
#     half the units (a "smaller limit"); at the measured weights, the same.
recs, smp = weight_case(20, 12, start)
home = home_with({"w.jsonl": recs})
dd = os.path.join(home, "data")
led = [{"kind": "five_hour", "resetsAt": iso(NOW - 3 * 86400), "start": NOW - 3 * 86400 - 18000, "pct": 10, "outside": 0,
        "per1": 500_000, "units": 5_000_000, "byModel": {"claude-fable-5-2": [0, 250_000, 0, 0, 0]}, "rule": RULE_NOW},
       {"kind": "five_hour", "resetsAt": iso(NOW - 2 * 86400), "start": NOW - 2 * 86400 - 18000, "pct": 10, "outside": 0,
        "per1": 1_000_000, "units": 10_000_000, "byModel": {"claude-opus-5-5": [0, 1_000_000, 0, 0, 0]}, "rule": RULE_NOW}]
d = run_in(home, [start, f"--data-dir={dd}", f"--now={NOW}"], {"samples": smp, "ledger": led})
ls = d["_limitSize"]
check("limit size: a Fable window is not a smaller limit", ls[iso(NOW - 3 * 86400)] / ls[iso(NOW - 2 * 86400)], 1.0, tol=0.15)
check("limit size: at list prices it would have looked half", led[0]["per1"] / led[1]["per1"], 0.5)
# Model mix in the 5H windows tooltip: each model's share at the measured
# weights.  Fable output is 2x Opus at list, and the meter weighs Fable 2x
# Opus per list unit, so 250k Fable + 1M Opus output is 50/50 of the limit
# (33% Fable at list).  One-model windows get no mix.
led.append({"kind": "five_hour", "resetsAt": iso(NOW - 86400), "start": NOW - 86400 - 18000, "pct": 10, "outside": 0,
            "per1": 1_000_000, "units": 10_000_000, "byModel": {"claude-opus-5-5": [0, 1_000_000, 0, 0, 0], "claude-fable-5-2": [0, 250_000, 0, 0, 0]}, "rule": RULE_NOW})
d = run_in(home, [start, f"--data-dir={dd}", f"--now={NOW}"], {"samples": smp, "ledger": led})
mx = d.get("_limitMix") or {}
check("model mix: a mixed window has both models", sorted(mx.get(iso(NOW - 86400), {})), ["Fable", "Opus"])
# (12 Fable points keep a little pull toward list: about 1.95x, so 49 to 50)
check("model mix: Fable's share is weighed, not list", mx.get(iso(NOW - 86400), {}).get("Fable", 0), 50, tol=1)
check("model mix: a one-model window has none", iso(NOW - 2 * 86400) in mx, False)
shutil.rmtree(home)

# ---------------- v0.7.7 ----------------
# 58. A: model weights are measured against Opus (Opus = 1.0x), a fixed
#     ruler.  The meter here counts Fable 2x Opus (weight_case, 20 Opus ticks).
recs, smp = weight_case(20, 12, start)
d = run({"w.jsonl": recs}, [start], {"samples": smp, "ledger": []})
check("anchor: the ruler is Opus", d["_fit"].get("anchor"), "opus")
check("anchor: Opus is 1.0x", d["_fit"]["MM"]["opus"], 1.0, tol=0)
check("anchor: Fable is 2x Opus", d["_fit"]["MM"]["fable"], 2.0, tol=0.15)
# Opus in one window only: the ruler is the average, and Opus stays at list.
recs, smp = weight_case(4, 12, start)
d = run({"w.jsonl": recs}, [start], {"samples": smp, "ledger": []})
check("anchor: under 2 Opus windows the ruler is the average", d["_fit"].get("anchor"), "average")
check("anchor: unmeasured Opus stays at list", d["_fit"]["MM"]["opus"], 1.0, tol=0)

# 59. C: windows with under 8 points of work here have no Limit size figure
#     and give no rate (the meter's rounding makes them read low).
led = [{"kind": "five_hour", "resetsAt": iso(NOW - 3 * 86400), "start": NOW - 3 * 86400 - 18000, "pct": 5, "outside": 0,
        "per1": 100_000, "units": 500_000, "byModel": {"claude-opus-5-5": [0, 50_000, 0, 0, 0]}, "rule": RULE_NOW},
       {"kind": "five_hour", "resetsAt": iso(NOW - 2 * 86400), "start": NOW - 2 * 86400 - 18000, "pct": 8, "outside": 0,
        "per1": 100_000, "units": 800_000, "byModel": {"claude-opus-5-5": [0, 80_000, 0, 0, 0]}, "rule": RULE_NOW}]
d = run({"x.jsonl": [asst(NOW - 60, "a", "claude-sonnet-5-5", i=10)]}, [NOW - 3600], {"samples": [], "ledger": led})
check("8-point minimum: a 5-point window has no limit size", iso(NOW - 3 * 86400) in d["_limitSize"], False)
check("8-point minimum: an 8-point window has one", iso(NOW - 2 * 86400) in d["_limitSize"], True)
st = NOW - 3600; ra = iso(st + 5 * 3600)
files = {"s.jsonl": [user(st + 60), asst(st + 120, "r1", "claude-sonnet-5-5", i=1000)]}
smp = [{"at": st + 30, "kind": "five_hour", "pct": 0, "resetsAt": ra, "ts": 1},
       {"at": st + 600, "kind": "five_hour", "pct": 5, "resetsAt": ra, "ts": 1}]
d = run(files, [st, f"--since5h={st}"], {"samples": smp, "ledger": []})
check("8-point minimum: no rate from 5 points", d["_rate5"], None)

# 60. F2: a known family on a version the price table does not list is left
#     out and listed, not priced as the newest version.
d = run({"s.jsonl": [asst(NOW - 600, "v1", "claude-opus-9-9", i=1000), asst(NOW - 590, "v2", "claude-3-5-sonnet-20241022", i=1000)]}, [NOW - 3600])
check("unknown version: listed as unpriced", d["_unpriced"], {"claude-opus-9-9": 1, "claude-3-5-sonnet-20241022": 1})

# 61. A call already running at a reading is not elsewhere.  Quiet computer,
#     then a 10-point jump at T.  The reply that caused it is logged twice
#     while it streams: first at T-60 (a partial copy), last at T+100 (when
#     it finished, with the full count).  Counted at its finish only, the
#     jump looked like use elsewhere (seen on real data 2026-11-18).
end = NOW + 3600
st = end - 5 * 3600
T = st + 3 * 3600
big = dict(o=20_000)          # Sonnet output: 100k list units
part = asst(T - 60, "long1", "claude-sonnet-5-5", o=10)
full = asst(T + 100, "long1", "claude-sonnet-5-5", **big)
# 10 points of work in the first hour, read at 1 hour; then quiet until T
smp = [{"at": st + 3600, "kind": "five_hour", "pct": 10, "resetsAt": iso(end), "ts": 1},
       {"at": T, "kind": "five_hour", "pct": 20, "resetsAt": iso(end), "ts": 1}]
before = [user(st + 300), asst(st + 400, "w1", "claude-sonnet-5-5", o=20_000)]   # 100k list units
d = run({"s.jsonl": before + [user(T - 70), part, full]}, [NOW - 3 * 86400], {"samples": smp, "ledger": []})
check("running call: a jump while a long call runs is not elsewhere", sum(v.get("e", 0) for v in d["_history"]["days"].values()), 0)
# The same reply sent only after the reading (first copy after T): still elsewhere.
late = asst(T + 30, "long1", "claude-sonnet-5-5", o=10)
d = run({"s.jsonl": before + [user(T + 20), late, full]}, [NOW - 3 * 86400], {"samples": smp, "ledger": []})
check("running call: a call started after the jump does not explain it", sum(v.get("e", 0) for v in d["_history"]["days"].values()) > 0, True)

# 62. /manapool share: the file is built from an allowlist.  A ledger row
#     carrying private strings (a path, a project name, a custom model id,
#     an extra field) must leave none of them in the file, and no time of day.
out_dir = tempfile.mkdtemp()
share_path = os.path.join(out_dir, "share.json")
start = 1_795_000_000          # 2026-11-18 (UTC), a Wednesday in ISO week 47
secret_row = {
    "kind": "five_hour", "resetsAt": iso(start + 5 * 3600), "start": start, "end": start + 5 * 3600,
    "pct": 37, "seen": start + 4 * 3600, "units": 1, "per1": 1, "tokens": [1, 2, 3, 4],
    "byModel": {"claude-opus-5-5": [100, 200, 300, 400, 50], "claude-opus-5-5#fast": [1, 1, 1, 1, 0],
                "claude-haiku-5-5#long": [5, 6, 7, 8, 0], "/Users/x/secret-acme-model": [9, 9, 9, 9, 0]},
    "models": ["SecretProject"], "outside": 4, "weights": "list", "at": start + 6 * 3600, "readings": 12,
    "rule": RULE_NOW, "orule": ORULE_NOW, "project": "/Users/x/SecretProject", "cwd": "/Users/x/SecretProject",
}
weekly_row = dict(secret_row, kind="seven_day", start=start - 86400)
later = dict(secret_row, start=start + 8 * 86400, byModel={"claude-fable-5-2": [1, 2, 3, 4, 0]})
meta = {"manapool": "0.9.3", "claudeCode": "2.1.333 /Users/x", "weights": {"fable": 2.506, "opus": 1, "acme": 3, "sonnet": True}}
res = subprocess.run([sys.executable, "-I", SCAN, f"--share={share_path}"],
                     input=json.dumps({"ledger": [later, weekly_row, secret_row], "meta": meta}),
                     capture_output=True, text=True, env=env_home(out_dir))
text = open(share_path).read() if os.path.exists(share_path) else ""
sd = json.loads(text) if text else {}
check("share: writes the 5H windows only, oldest first", [w["n"] for w in sd.get("data", [])], [1, 2])
check("share: no private string survives", [x for x in ("Users", "secret", "Secret", "acme", "cwd", "project") if x in text], [])
check("share: no time fields", [k for k in ("start", "end", "resetsAt", "seen", "at") if f'"{k}"' in text], [])
check("share: header keys", sorted(sd), ["claudeCode", "data", "format", "manapool", "weights", "windows"])
check("share: a bad version string is dropped", sd.get("claudeCode"), "")
check("share: weights keep known families only", sd.get("weights"), {"fable": 2.506, "opus": 1.0})
w1 = (sd.get("data") or [{}])[0]
check("share: window keys", sorted(w1), ["elsewhere", "models", "n", "orule", "pct", "readings", "rule", "week"])
check("share: ISO week, not a date", w1.get("week"), "2026-W47")
check("share: model keys from the price table", sorted(w1.get("models", {})), ["haiku-5.5-long", "opus-5.5", "opus-5.5-fast", "other"])
check("share: tokens as input, output, 1h write, 5m write, read", w1.get("models", {}).get("opus-5.5"), [100, 200, 250, 50, 400])
# The command passes "~/Documents/Mana Pool/...", not a full path.  On every
# system "~" must become the home folder (Windows finds it from USERPROFILE),
# missing folders are made, and the path handed back is in the system's own
# form (backslashes on Windows), since the reply shows it to the user.
home_t = tempfile.mkdtemp()
for flag_t, name_t, key_t in (("--share", "manapool-share.json", "shared"), ("--export", "manapool-ledger.csv", "exported")):
    want_t = os.path.join(home_t, "Documents", "Mana Pool", name_t)
    res_t = subprocess.run([sys.executable, "-I", SCAN, f"{flag_t}=~/Documents/Mana Pool/{name_t}"],
                           input=json.dumps({"ledger": [secret_row], "meta": meta}),
                           capture_output=True, text=True, env=env_home(home_t))
    try:
        got_t = json.loads(res_t.stdout).get(key_t, "")
    except ValueError:
        got_t = res_t.stderr[-200:]
    check(f"{flag_t}: ~ is the home folder, the file lands in Documents/Mana Pool", (os.path.isfile(want_t), got_t), (True, want_t))
# The maintainer's checker accepts what the scanner writes...
CHECKER = os.path.join(os.path.dirname(os.path.abspath(SCAN_FILE)), "..", "tools", "shares", "check.py")
def checker(raw):
    p_ = os.path.join(out_dir, "in.json")
    # UTF-8 by name: some bad files below hold full-width digits, and
    # Windows would otherwise write them in its own older encoding and fail.
    with open(p_, "w", encoding="utf-8") as f:
        f.write(raw)
    r = subprocess.run([sys.executable, "-I", CHECKER, p_], capture_output=True, text=True)
    return r.returncode == 0, r.stdout.strip()
check("checker: accepts the scanner's file", checker(text)[0], True)
# ...and rejects anything that doesn't match it.
bad_files = {
    "an extra key": text.replace('"format": 1,', '"format": 1, "note": "hi",'),
    "NaN": text.replace('"pct": 37', '"pct": NaN', 1),
    "true as a number": text.replace('"readings": 12', '"readings": true', 1),
    "a duplicate key": text.replace('"pct": 37,', '"pct": 37, "pct": 99,', 1),
    "a raw model id": text.replace('"opus-5.5"', '"claude-opus-5-5"', 1),
    "a negative count": text.replace('[100, 200, 250, 50, 400]', '[-1, 200, 250, 50, 400]', 1),
    "a date for a week": text.replace('"2026-W47"', '"2026-11-18"', 1),
    "deep nesting": "[" * 100000 + "]" * 100000,
    "a huge number": text.replace('"readings": 12', '"readings": 1' + "0" * 5000, 1),
    "not JSON": "hello",
    # Strings that only look right.  In Python "$" also matches before a final
    # newline and "\\d" matches digits from every alphabet, so these once passed.
    "a newline after the week": text.replace('"2026-W47"', '"2026-W47\\n"', 1),
    "a week in full-width digits": text.replace('"2026-W47"', '"２０２６-W４７"', 1),
    "a version in full-width digits": text.replace('"0.9.3"', '"０.９.３"', 1),
    "a model key in full-width digits": text.replace('"opus-5.5"', '"opus-５.５"', 1),
    "a model version with no price": text.replace('"opus-5.5"', '"opus-99.9"', 1),
    "a second spelling of a version": text.replace('"opus-5.5"', '"opus-05.50"', 1),
    "a long tier the model doesn't have": text.replace('"opus-5.5"', '"opus-5.5-long"', 1),
    # What the scanner can never write: padded, spliced or hand-typed files.
    "no readings": text.replace('"readings": 12', '"readings": 0', 1),
    "more readings than points": text.replace('"readings": 12', '"readings": 39', 1),
    "elsewhere above the window's points": text.replace('"elsewhere": 4', '"elsewhere": 38', 1),
    "weeks going backwards": text.replace('"2026-W48"', '"2026-W46"', 1),
    "a week that doesn't exist": text.replace('"2026-W47"', '"2021-W53"', 1),
    "a week in the future": text.replace('"2026-W47"', '"2099-W01"').replace('"2026-W48"', '"2099-W01"'),
    "points with two decimals": text.replace('"pct": 37', '"pct": 37.25', 1),
    "a rule newer than the scanner's": text.replace(f'"rule": {RULE_NOW}', f'"rule": {RULE_NOW + 1}', 1),
    "an elsewhere rule newer than the scanner's": text.replace(f'"orule": {ORULE_NOW}', f'"orule": {ORULE_NOW + 1}', 1),
}
# Files built from the scanner's own, for the rules that need more windows.
def share_with(windows):
    return json.dumps(dict(sd, windows=len(windows), data=[dict(w, n=i + 1) for i, w in enumerate(windows)]))
one_week = [dict(w1, models={"opus-5.5": [i + 1, 0, 0, 0, 0]}) for i in range(35)]
bad_files["the same window twice"] = share_with([w1, w1])
bad_files["35 windows in one week"] = share_with(one_week)
check("checker: rejects every bad file", [k for k, v in bad_files.items() if checker(v)[0]], [])
# Every replace above must have changed the file, or that case tested nothing.
check("checker: every bad file differs from the good one", [k for k, v in bad_files.items() if v == text], [])
check("checker: accepts 34 windows in one week", checker(share_with(one_week[:34]))[0], True)
check("checker: accepts the same tokens twice under 1 point", checker(share_with([dict(w1, pct=0, elsewhere=0, readings=1)] * 2))[0], True)
# The checker's own lists must equal the scanner's: its model keys come from
# the price table (PRICES and LONG), its rule numbers from RULE and ORULE.
import importlib.util
sys.dont_write_bytecode = True  # loading the tools below must not leave a __pycache__ folder in the repo
_spec = importlib.util.spec_from_file_location("share_check", CHECKER)
share_check = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(share_check)
scan_src = open(SCAN_FILE, encoding="utf-8").read()
priced = re.findall(r'^    \("(\w+)", "([\d.]+)"\): \(', scan_src[scan_src.index("PRICES = {"):scan_src.index("WRITE_5M")], re.M)
long_ = re.findall(r'\("(\w+)", "([\d.]+)"\)', re.search(r"^LONG = (.*)$", scan_src, re.M).group(1))
check("checker: model versions equal scan.py PRICES", sorted((f, v) for f, vs in share_check.VERSIONS.items() for v in vs), sorted(priced))
check("checker: long versions equal scan.py LONG", sorted(share_check.LONG), sorted(f"{f}-{v}" for f, v in long_))
check("checker: rule numbers equal scan.py", (share_check.RULE_MAX, share_check.ORULE_MAX), (RULE_NOW, ORULE_NOW))
check("checker: rejects a file over the size cap", checker(text + " " * 2_000_001)[0], False)
shutil.rmtree(out_dir)

# 63. tools/shares/fold.py: many people's share files into suggested starting
#     weights.  A file is a stranger's claim, so what is tested here is the
#     guards: header weights ignored, one source one vote, 5 sources needed,
#     never more than 25% from the maintainer's own figure, and no file able
#     to stop the run.  The files are made from a fixed pattern (no random
#     numbers), so every run and every computer sees the same ones.
FOLD_PY = os.path.join(os.path.dirname(CHECKER), "fold.py")
_spec = importlib.util.spec_from_file_location("share_fold", FOLD_PY)
FOLD = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(FOLD)


def made_share(fable_w, seed, read_f=1.0, n=44):
    """A share file from a pretend user whose meter weighs Fable fable_w times
    Opus and cache reads read_f times list.  Opus in every window, Fable in
    every other one (so half the windows are Opus only)."""
    data = []
    for i in range(n):
        a = (i * 7919 + seed * 104729) % 1000 / 1000   # two patterns between 0 and 1
        b = (i * 3571 + seed * 1299709) % 1000 / 1000
        models = {"opus-5.5": [200 + i, int(150_000 + 300_000 * a), int(400_000 + 700_000 * b), 0,
                               int(15_000_000 + 60_000_000 * ((a * 7 + b * 3) % 1))]}
        if i % 2 == 0:
            models["fable-5.2"] = [100 + i, int(40_000 + 100_000 * b), int(100_000 + 200_000 * a), 0,
                                   int(3_000_000 + 9_000_000 * ((a + b) % 1))]
        work = 0
        for k, t in models.items():
            other, reads = FOLD.units_of(k, t)
            work += (other + read_f * reads) * (fable_w if k.startswith("fable") else 1)
        pct = round(work / 400_000)
        data.append({"week": f"2026-W{40 + i // 20}", "n": i + 1, "pct": pct, "elsewhere": 0, "readings": min(pct, 9) + 1,
                     "rule": RULE_NOW, "orule": ORULE_NOW, "models": models})
    return {"format": 1, "manapool": "0.9.3", "claudeCode": "2.1.333", "weights": {"fable": round(fable_w, 3), "opus": 1.0},
            "windows": n, "data": data}


def fold_of(shares_, mine_=None, read_factor=1.0):
    """Runs the fold on a fresh folder.  shares_: [(issue, account, plan,
    plan_changed, file content)], content a share (dict) or raw text."""
    d_ = tempfile.mkdtemp()
    lines = ["issue,account,plan,plan_changed,file"]
    for issue, account, plan, changed, content in shares_:
        with open(os.path.join(d_, f"{issue}.json"), "w", encoding="utf-8") as f:
            f.write(content if isinstance(content, str) else json.dumps(content))
        lines.append(f"{issue},{account},{plan},{changed},{issue}.json")
    with open(os.path.join(d_, "shares.csv"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    mine_path = None
    if mine_ is not None:
        mine_path = os.path.join(d_, "mine.txt")  # not .json: it isn't a submission
        with open(mine_path, "w", encoding="utf-8") as f:
            f.write(json.dumps(mine_))
    try:
        return FOLD.fold(d_, mine_path, read_factor)
    finally:
        shutil.rmtree(d_)


def scaled(share_, factor):
    """A copy of a share with every token count multiplied: what someone
    posting another person's file under a second account might do."""
    c = json.loads(json.dumps(share_))
    for w_ in c["data"]:
        w_["models"] = {k: [round(x * factor) for x in t] for k, t in w_["models"].items()}
    return c


every = [made_share(w_, seed) for seed, w_ in enumerate((2.3, 2.4, 2.5, 2.6, 2.7), 1)]
mine = made_share(2.5, 9)
honest = [(10 + i, f"user-{i}", "Max", "no", s_) for i, s_ in enumerate(every)]
check("fold: the made-up files stay in the meter's range", [s_["data"][i]["pct"] for s_ in every + [mine] for i in range(44)
                                                              if not 10 <= s_["data"][i]["pct"] <= 100], [])
r = fold_of(honest, mine)
fb = r["models"]["fable"]
check("fold: every honest file votes", [f["votes"] for f in r["files"]], [True] * 5)
check("fold: each file's Fable weight is recovered", max(abs(f["weights"]["fable"] - w_) for f, w_ in zip(r["files"], (2.3, 2.4, 2.5, 2.6, 2.7))), 0, tol=0.05)
check("fold: 5 sources, the median is suggested", (fb["sources"], round(fb["suggested"], 1)), (5, 2.5))
check("fold: the maintainer's own figure is fitted the same way", fb["mine"], 2.5, tol=0.05)
# The weights written in a file's header are one number anyone can edit.
liars = [(i_, a_, p_, c_, dict(s_, weights={"fable": 9.9, "opus": 1.0})) for i_, a_, p_, c_, s_ in honest]
check("fold: header weights change nothing", fold_of(liars, mine)["models"], r["models"])
# Three of five sources agreeing on double the weight own the median: the
# suggestion stops 25% above the maintainer's own figure.
three = honest[:2] + [(20 + i, f"fake-{i}", "Max", "no", made_share(3.9, 30 + i)) for i in range(3)]
r3 = fold_of(three, mine)["models"]["fable"]
check("fold: 3 of 5 fakes move the median", r3["median"], 3.9, tol=0.1)
check("fold: ...but the suggestion is held to 25% above the maintainer's figure", r3["suggested"], r3["mine"] * 1.25, tol=1e-9)
two = honest[:3] + [(20 + i, f"fake-{i}", "Max", "no", made_share(3.9, 30 + i)) for i in range(2)]
r2 = fold_of(two, mine)["models"]["fable"]
check("fold: 2 of 5 fakes leave the median among the honest files", 2.3 - 0.05 <= r2["median"] <= 2.5 + 0.05, True)
wild = fold_of(honest[:4] + [(70, "wild", "Max", "no", made_share(4.4, 41))], mine)["files"][-1]
check("fold: a weight outside the scanner's 0.25 to 4 range isn't counted", ("fable" in wild["weights"], any("outside" in n for n in wild["notes"])), (False, True))
# One source, one vote.
copy_ = honest[:4] + [(99, "second-account", "Ultra", "no", scaled(every[0], 3))]
rc = fold_of(copy_, mine)
check("fold: a scaled copy under a second account doesn't vote", [(f["issue"], f["votes"]) for f in rc["files"]][-1], (99, False))
check("fold: ...and says which file it copies", "same source as #10" in rc["files"][-1]["none"], True)
check("fold: ...so 4 sources are left and nothing is suggested", (rc["models"]["fable"]["sources"], rc["models"]["fable"]["suggested"]), (4, None))
rm = fold_of(honest[:4] + [(99, "copycat", "Max", "no", scaled(mine, 2))], mine)
check("fold: a copy of the maintainer's own file never votes", "your own file" in rm["files"][-1]["none"], True)
again = honest + [(50, "user-0", "Max", "no", made_share(3.5, 77))]
ra = fold_of(again, mine)
check("fold: one file per account, the newest", [(f["issue"], f["votes"]) for f in ra["files"] if f["account"] == "user-0"], [(10, False), (50, True)])
# Someone shares (#10), a copier posts their file (#20), they share again
# (#50).  Their first file is replaced by the newer one, but it still proves
# they had those windows first: the copier must not take their place.
rs = fold_of([honest[0], (20, "copier", "Max", "no", scaled(every[0], 2)), (50, "user-0", "Max", "no", every[0])], mine)
check("fold: sharing again doesn't hand your place to a copier", [(f["issue"], f["votes"]) for f in rs["files"]], [(10, False), (20, False), (50, True)])
check("fold: 4 sources is no change", fold_of(honest[:4], mine)["models"]["fable"]["suggested"], None)
# Which windows a fit may use.  In each case 11 of the 44 windows (every
# fourth) carry a meter figure that would wreck the fit if they were used.
def spoiled(change):
    c = json.loads(json.dumps(every[2]))  # the 2.5x user
    for w_ in c["data"][::4]:
        change(w_)
        w_["readings"] = min(w_["readings"], int(w_["pct"]) + 1)
    return fold_of(honest[:2] + [(12, "user-2", "Max", "no", c)] + honest[3:], mine)["files"][2]
old = spoiled(lambda w_: w_.update(rule=RULE_NOW - 1, pct=100))
check("fold: windows from an older accounting rule are left out", old["left"].get("older accounting rule"), 11)
check("fold: ...and the weight is still right", old["weights"]["fable"], 2.5, tol=0.05)
unpriced = spoiled(lambda w_: (w_["models"].update(other=[0, 9_000_000, 0, 0, 0]), w_.update(pct=100)))
check("fold: windows with work on a model with no price are left out", unpriced["left"].get("work on a model with no price"), 11)
check("fold: ...and the weight is still right", unpriced["weights"]["fable"], 2.5, tol=0.05)
empty_other = spoiled(lambda w_: w_["models"].update(other=[0, 0, 0, 0, 0]))
check("fold: a model with no price and no tokens stops nothing", (empty_other["votes"], round(empty_other["weights"]["fable"], 1)), (True, 2.5))
# (four windows only: each one left out is one fewer for the fit)
far = spoiled(lambda w_: w_.update(pct=w_["pct"] // 4) if w_["n"] in (1, 9, 17, 25) else None)
check("fold: the four spoiled windows had 40+ points", [w_["pct"] for w_ in every[2]["data"] if w_["n"] in (1, 9, 17, 25) and w_["pct"] < 40], [])
check("fold: windows far from the fit are left out", [n for n in far["notes"] if "far from the fit" in n] != [], True)
check("fold: ...and the weight is still right", far["weights"]["fable"], 2.5, tol=0.1)
check("fold: no file of the maintainer's own is no change", fold_of(honest)["models"]["fable"]["suggested"], None)
opus_only = made_share(2.5, 9)
for w_ in opus_only["data"]:
    w_["models"].pop("fable-5.2", None)
check("fold: no measurement of the maintainer's own for a model is no change", fold_of(honest, opus_only)["models"]["fable"]["suggested"], None)
changed = honest[:4] + [(14, "user-4", "Max", "yes", every[4])]
check("fold: a file whose plan changed doesn't vote", fold_of(changed, mine)["files"][-1]["votes"], False)
# No file can stop the run: a rejected one and one too small to fit are
# reported and the rest are still counted.
tiny = dict(every[0], windows=3, data=every[0]["data"][:3])
rb = fold_of(honest + [(60, "broken", "Pro", "no", "hello"), (61, "tiny", "Pro", "no", tiny)], mine)
check("fold: a rejected file and an unfittable one are reported", [("check.py" in rb["files"][5]["none"]), rb["files"][6]["votes"]], [True, False])
check("fold: ...and the run carries on", rb["models"]["fable"]["sources"], 5)
# Cache reads: pretend meters that count a read at half its list price.
half = [(10 + i, f"user-{i}", "Max", "no", made_share(2.5, seed, read_f=0.5)) for i, seed in enumerate((1, 2, 3, 4, 5))]
rr = fold_of(half, made_share(2.5, 9, read_f=0.5))["read"]
check("fold: the cache-read factor is recovered from Opus-only windows", rr["suggested"], 0.5, tol=0.05)
check("fold: ...from 5 sources", rr["sources"], 5)
# The command itself: prints a report, writes nothing anywhere.
d_ = tempfile.mkdtemp()
home_ = tempfile.mkdtemp()
for issue, account, plan, changed_, content in honest:
    with open(os.path.join(d_, f"{issue}.json"), "w", encoding="utf-8") as f:
        f.write(json.dumps(content))
with open(os.path.join(d_, "shares.csv"), "w", encoding="utf-8") as f:
    f.write("\ufeffissue,account,plan,plan_changed,file\n" + "".join(f"{i_},{a_},{p_},{c_},{i_}.json\n" for i_, a_, p_, c_, _ in honest))
with open(os.path.join(home_, "mine.json"), "w", encoding="utf-8") as f:
    f.write(json.dumps(mine))
before = (sorted(os.listdir(d_)), sorted(os.listdir(home_)), sorted(os.listdir(os.path.dirname(FOLD_PY))))
res = subprocess.run([sys.executable, "-I", FOLD_PY, d_, "--mine", os.path.join(home_, "mine.json")],
                     capture_output=True, text=True, env=env_home(home_))
check("fold: the command runs and suggests the median", (res.returncode, "5 of 5 files vote" in res.stdout, res.stderr), (0, True, ""))
check("fold: the command writes nothing", (sorted(os.listdir(d_)), sorted(os.listdir(home_)), sorted(os.listdir(os.path.dirname(FOLD_PY)))), before)
with open(os.path.join(d_, "shares.csv"), "a", encoding="utf-8") as f:
    f.write("77,evil,Max,no,../../etc/passwd\n")
res = subprocess.run([sys.executable, "-I", FOLD_PY, d_], capture_output=True, text=True, env=env_home(home_))
check("fold: a path in shares.csv stops the run, naming the line", (res.returncode != 0, "line 7" in res.stderr), (True, True))
shutil.rmtree(d_)
shutil.rmtree(home_)

# 64. Starting weights (scan.py START): what a model counts for before this
#     computer has measured it, and the figure its measurement is pulled away
#     from.  Each case runs a copy of the scanner with chosen values (the
#     rest at 1.0), on the weight cases of test 23.  The first three checks
#     are on the values that ship.
start_now = FOLD.scan_values("START", "MODELS")
check("start: one starting weight per model", sorted(start_now["START"]), sorted(start_now["MODELS"]))
check("start: Opus is the ruler", start_now["START"]["opus"], 1.0, tol=0)
check("start: every value is inside the range a measured weight is kept to", [k for k, v in start_now["START"].items() if not 0.25 <= v <= 4], [])


def run_started(start_, files, args, stdin):
    """run(), on a copy of the scanner with these starting weights (the rest 1.0)."""
    global SCAN
    usual, SCAN = SCAN, scanner_with(**start_)
    try:
        return run(files, args, stdin)
    finally:
        SCAN = usual


start = NOW - 4 * 3600
# One Fable window is too little to measure Fable (test 23: "stays at list").
# It now stays at its starting weight, and its work is counted at that weight
# when Opus's own rate is worked out.  The meter here weighs Fable 2x.
recs, smp = weight_case(20, 4, start)
plain = run({"w.jsonl": recs}, [start], {"samples": smp, "ledger": []})
d = run_started({"fable": 2.0}, {"w.jsonl": recs}, [start], {"samples": smp, "ledger": []})
check("start: an unmeasured model is priced at its starting weight", (d["_fit"]["MM"]["fable"], "fable" in d["_fit"]["measured"]), (2.0, False))
check("start: ...and with the right one, Opus's own rate comes out right", d["_fit"]["per1"]["units"], 2000, tol=40)
check("start: ...where at 1.0 the Fable window drags it down", plain["_fit"]["per1"]["units"] < d["_fit"]["per1"]["units"] - 40, True)
# Two Fable windows measure it (2.0x), on thin evidence.  The value used sits
# between the starting weight and the measurement, whichever side it starts.
recs, smp = weight_case(20, 8, start)
d = run_started({"fable": 3.0}, {"w.jsonl": recs}, [start], {"samples": smp, "ledger": []})
f3 = d["_fit"]["measured"]["fable"]
check("start: a thin measurement is pulled toward the starting weight", f3["x"] < d["_fit"]["MM"]["fable"] < 3.0, True)
check("start: ...the measurement itself doesn't depend on it", f3["x"], 2.0, tol=0.1)
d = run_started({"haiku": 0.5}, {"w.jsonl": recs}, [start], {"samples": smp, "ledger": []})
check("start: a model with no work sits at its starting weight", d["_fit"]["MM"]["haiku"], 0.5, tol=0)
# No Opus (test 26's case: Fable and Sonnet, which this meter counts alike).
# The ruler is then the average unit of the user's own work, and starting
# weights, written against Opus, are restated against it.  Doubling both
# says nothing new about Fable against Sonnet, so nothing may change; a
# model with no work (Haiku, 1.0 against Opus) is half that average.
spec = []
for nf, nsn in [(1, 3), (3, 2), (2, 4), (1, 5), (2, 2)]:
    spec += [[("s.jsonl", "claude-fable-5-1", dict(o=40))]] * nf + [[("s.jsonl", "claude-sonnet-5-5", dict(o=200))]] * nsn
fl, smp = tick_case(spec, start, per_win=6)
plain = run(fl, [start], {"samples": smp, "ledger": []})["_fit"]
both = run_started({"fable": 2.0, "sonnet": 2.0}, fl, [start], {"samples": smp, "ledger": []})["_fit"]
check("start, no Opus: still measured against the average", both["anchor"], "average")
check("start, no Opus: doubling every starting weight changes no measured weight", [both["MM"][k] for k in ("fable", "sonnet")], [plain["MM"][k] for k in ("fable", "sonnet")])
check("start, no Opus: a model with no work is restated too", both["MM"]["haiku"], 0.5, tol=0.001)

# 65. --list (API-key mode): every cost at plain list price, even when this
#     computer has measured weights under a subscription (the tick log is
#     shared).  The meter here weighs Fable 2x; one Fable turn of 1,000 output
#     tokens is 25,000 list units (Fable 5.1 output, $50 per million).
recs, smp = weight_case(20, 12, start)
key_ses = [user(NOW - 300), asst(NOW - 290, "key-1", "claude-fable-5-1", o=1000)]
files_ = {"w.jsonl": recs, "key.jsonl": key_ses}
args_ = [start, "--session-id=key", f"--since5h={start}"]
weighed = run(files_, args_, {"samples": smp, "ledger": []})
listed = run(files_, [*args_, "--list"], {"samples": smp, "ledger": []})
check("list: without it, the measured Fable weight prices the turn", weighed["_session"]["turns"][-1]["u"] > 40000, True)
check("list: every weight is exactly 1", sorted(set(listed["_fit"]["MM"].values())), [1.0])
check("list: the fit says list", listed["_fit"]["source"], "list")
check("list: the turn costs its list price", listed["_session"]["turns"][-1]["u"], 25000, tol=1)
check("list: the weights sent to the mod are list weights", listed["_weights"]["fable"][1], 25.0, tol=0.001)

# ---------------- sessions (the History drill-down) ----------------
# 70. scan.py --sessions: one row per session per local day.  A subagent's log
#     counts in its session, a reply copied into a fork counts once (in the
#     session that started first), a session past midnight is split, and each
#     day's rows add up to that day in history.json.
def write_at(home, name, recs, mtime):
    pth = os.path.join(home, ".claude", "projects", "p", *name.split("/"))
    os.makedirs(os.path.dirname(pth), exist_ok=True)
    with open(pth, "w") as f:
        for rec in recs:
            f.write(json.dumps(rec, separators=(",", ":")) + "\n")
    os.utime(pth, (mtime, mtime))


mid = datetime.fromtimestamp(NOW - 2 * 86400).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
alpha, beta = folder("x", "alpha"), folder("x", "beta", ".claude", "worktrees", "w1")
home = home_with({})
dd = os.path.join(home, "data")
first_part = [with_cwd(user(mid - 900), alpha), with_cwd(asst(mid - 600, "a1", "claude-opus-5-5", i=1000), alpha)]
write_at(home, "aaaa.jsonl", first_part + [with_cwd(user(mid + 300), alpha),
         with_cwd(asst(mid + 600, "a2", "claude-opus-5-5", i=500), alpha),
         with_cwd(asst(mid + 601, "a2", "claude-opus-5-5", i=500), alpha)], NOW - 60)  # a streamed copy
write_at(home, "aaaa/subagents/agent-1.jsonl", [with_cwd(asst(mid + 700, "s1", "claude-sonnet-5-5", i=1000, side=True), alpha)], NOW - 60)
write_at(home, "bbbb.jsonl", first_part + [with_cwd(user(mid + 1000), alpha),  # a fork: aaaa's start, copied
         with_cwd(asst(mid + 1100, "b1", "claude-haiku-5-5", i=1000), alpha)], NOW - 60)
write_at(home, "cccc.jsonl", [with_cwd(asst(mid + 2000, "c1", "claude-fable-5-2", o=10), beta)], NOW - 60)
write_at(home, "old.jsonl", [with_cwd(asst(mid - 9 * 86400, "o1", "claude-opus-5-5", i=10), alpha)], mid - 9 * 86400)
day0, day1 = local_day(mid - 600), local_day(mid + 600)
h = run_in(home, [NOW - 4 * 86400, f"--now={NOW}", f"--data-dir={dd}"])["_history"]["days"]
d = run_in(home, ["--sessions", f"--data-dir={dd}"], {"from": day0, "to": local_day(NOW)})
rows = {(r[0], r[1]): r for r in d["sessions"]}
check("sessions: one row per session per day (a fork's copy adds none)", sorted(rows), sorted([("aaaa", day0), ("aaaa", day1), ("bbbb", day1), ("cccc", day1)]))
check("sessions: past midnight, split by day", (rows[("aaaa", day0)][5], rows[("aaaa", day1)][5]), (1, 2))
check("sessions: a subagent's log counts in its session", "sonnet" in rows[("aaaa", day1)][7], True)
check("sessions: the fork's copied reply is its parent's", rows[("bbbb", day1)][7], {"haiku": 1000 * 0.10 / 2})  # Haiku 5.5 input $0.10
check("sessions: turns, each message once", (rows[("aaaa", day0)][6], rows[("aaaa", day1)][6], rows[("bbbb", day1)][6]), (1, 1, 1))
check("sessions: a worktree counts as its repository", rows[("cccc", day1)][2], "beta")
check("sessions: first and last reply", (rows[("aaaa", day1)][3], rows[("aaaa", day1)][4]), (round(mid + 601), round(mid + 700)))
for k in (day0, day1):
    tot = {}
    for r in d["sessions"]:
        if r[1] == k:
            for m, u in r[7].items():
                tot[m] = tot.get(m, 0) + u
    check(f"sessions: {k} adds up to its day in history.json", {m: round(u) for m, u in tot.items()}, h[k]["m"])
check("sessions: days before the span are left out", any(r[1] < day0 for r in d["sessions"]), False)
d = run_in(home, ["--sessions", f"--data-dir={dd}"], {"from": "yesterday", "to": day1})
check("sessions: a span that isn't two days is refused", "error" in d and "sessions" not in d, True)
d = run_in(home, ["--sessions"], {"from": day1, "to": day1})
check("sessions: without the data folder (no cache) the same rows", sorted(r[0] for r in d["sessions"]), ["aaaa", "bbbb", "cccc"])
check("sessions: no voice call, no voice list", d.get("voice"), [])


# 70b. Voice calls: a session a voice call ran beside is listed in "voice".
#      The call's records are system records (subtype voice_call_talk); a
#      fork's copy of them stays its parent's, a reply that only mentions the
#      word still counts, and a call added to a log already scanned is found
#      when the scan reads on from where it stopped.
def talk(t, sid=None):
    rec = {"type": "system", "subtype": "voice_call_talk", "isMeta": True, "timestamp": iso(t),
           "content": "[TALK FROM A VOICE CALL - NOT USER INPUT]\nUser (voice): hello", "origin": {"kind": "voice-call"}}
    if sid:
        rec["sessionId"] = sid
    return rec


vhome = home_with({})
vdd = os.path.join(vhome, "data")
vt = NOW - 3600
mention = asst(vt + 30, "v2", "claude-opus-5-5", i=700, sid="vvvv")
mention["message"]["content"] = [{"type": "text", "text": '"voice_call_talk"'}]  # the word, in quotes, inside a reply
v_par = [talk(vt, "vvvv"), user(vt + 1, sid="vvvv"), asst(vt + 2, "v1", "claude-opus-5-5", i=500, sid="vvvv"), mention]
write_at(vhome, "vvvv.jsonl", v_par, NOW - 60)
write_at(vhome, "ffff.jsonl", v_par + [user(vt + 60, sid="ffff"), asst(vt + 61, "f1", "claude-opus-5-5", i=100, sid="ffff")], NOW - 60)  # a fork
write_at(vhome, "tttt.jsonl", [user(vt, sid="tttt"), asst(vt + 1, "t1", "claude-opus-5-5", i=100, sid="tttt")], NOW - 60)
run_in(vhome, [NOW - 4 * 86400, f"--now={NOW}", f"--data-dir={vdd}"])  # fills the cache
vd = run_in(vhome, ["--sessions", f"--data-dir={vdd}"], {"from": local_day(vt), "to": local_day(NOW)})
check("voice: the session the call ran beside, not its fork or a typed session", vd["voice"], ["vvvv"])
check("voice: a reply that mentions the word still counts", {r[0]: r[5] for r in vd["sessions"]}["vvvv"], 2)
# a call joins the typed session later: the next scan reads on and finds it
with open(os.path.join(vhome, ".claude", "projects", "p", "tttt.jsonl"), "a") as f:
    f.write(json.dumps(talk(vt + 120, "tttt"), separators=(",", ":")) + "\n")
os.utime(os.path.join(vhome, ".claude", "projects", "p", "tttt.jsonl"), (NOW - 30, NOW - 30))
run_in(vhome, [NOW - 4 * 86400, f"--now={NOW}", f"--data-dir={vdd}"])
vd = run_in(vhome, ["--sessions", f"--data-dir={vdd}"], {"from": local_day(vt), "to": local_day(NOW)})
check("voice: a call added after a scan is found when it reads on", vd["voice"], ["tttt", "vvvv"])
check("voice: the voice list never holds what was said", "hello" in json.dumps(vd), False)

# 70b. Whose reply it is, when a forked or resumed session's log repeats its
#      parent's replies.  Every record names the session it was written in
#      (sessionId) and a copy keeps the parent's, so the reply, and the
#      message before it, stay with the parent, whichever id sorts lower.
#      Before 0.11.2 a copy was always a tie (both sessions "began" at the
#      same moment) and the lower id took the parent's whole shared history.
#      Here the fork has the lower id.
PAR, FRK = "pppp", "ffff"
tf = NOW - 3 * 3600


def fork_logs(stamp=True, restamp=False, own=True):
    """The parent's log (three exchanges) and a fork's (the first two copied,
    then one of its own).  stamp: the records name their session, the copies
    still the parent's.  restamp: the copies name the fork instead, as some
    real logs do.  own=False: the fork has not replied yet."""
    ps, fs = (PAR, FRK) if stamp else (None, None)
    cs = fs if restamp else ps
    shared = lambda s_: [with_cwd(user(tf, sid=s_), alpha), with_cwd(asst(tf + 10, "p1", "claude-opus-5-5", i=1000, sid=s_), alpha),
                         with_cwd(user(tf + 20, sid=s_), alpha), with_cwd(asst(tf + 30, "p2", "claude-opus-5-5", i=2000, sid=s_), alpha)]
    mine = [with_cwd(user(tf + 100, sid=fs), alpha), with_cwd(asst(tf + 110, "f1", "claude-haiku-5-5", i=1000, sid=fs), alpha)]
    return {PAR + ".jsonl": shared(ps) + [with_cwd(user(tf + 200, sid=ps), alpha), with_cwd(asst(tf + 210, "p3", "claude-opus-5-5", i=4000, sid=ps), alpha)],
            FRK + ".jsonl": shared(cs) + (mine if own else [])}


def owned(files):
    """scan.py --sessions over such logs: {session: [replies, turns, {model: list units}]}."""
    h_ = home_with(files)
    got_ = run_in(h_, ["--sessions"], {"from": local_day(tf), "to": local_day(NOW)})
    shutil.rmtree(h_)
    out_ = {}
    for r_ in got_["sessions"]:
        x_ = out_.setdefault(r_[0], [0, 0, {}])
        x_[0] += r_[5]
        x_[1] += r_[6]
        for m_, u_ in r_[7].items():
            x_[2][m_] = x_[2].get(m_, 0) + u_
    return out_


def trend_rows(days_):
    """A history file's trend rows, added up over its days: {session: [work, turns]}."""
    out_ = {}
    for b_ in days_.values():
        for r_ in b_.get("w", []):
            x_ = out_.setdefault(r_[0], [0, 0])
            x_[0] += r_[1]
            x_[1] += r_[2]
    return out_


# Opus 5.5 input is 2 units a token, Haiku 5.5 input 0.05.
KEPT = {PAR: [3, 3, {"opus": 14000}], FRK: [1, 1, {"haiku": 50}]}        # each reply where it ran
TAKEN = {PAR: [1, 1, {"opus": 8000}], FRK: [3, 3, {"opus": 6000, "haiku": 50}]}  # the lower id has the copies
check("whose: a copied reply stays with the session its record names", owned(fork_logs()), KEPT)
check("whose: no session named: the one that began first, ties the lower id", owned(fork_logs(stamp=False)), TAKEN)
check("whose: copies stamped with the fork's id: the same tie rule", owned(fork_logs(restamp=True)), TAKEN)
gone = fork_logs()
del gone[PAR + ".jsonl"]
check("whose: the named session's log is gone: the log it was found in", owned(gone), {FRK: [3, 3, {"opus": 6000, "haiku": 50}]})
# The day's trend rows (the normal scan) and the backfill agree, whichever log is written first.
for order_ in ([PAR + ".jsonl", FRK + ".jsonl"], [FRK + ".jsonl", PAR + ".jsonl"]):
    fhome = home_with({})
    fdd = os.path.join(fhome, "data")
    logs_f = fork_logs()
    for n_, name_ in enumerate(order_):
        write(fhome, name_, logs_f[name_], NOW - 60 + n_)
    fd = run_in(fhome, [NOW - 2 * 86400, f"--data-dir={fdd}", f"--now={NOW}"])
    check(f"whose: trend rows, {order_[0][:4]} written first", trend_rows(fd["_history"]["days"]), {PAR: [14000, 3], FRK: [50, 1]})
    shutil.rmtree(fdd)
    run_in(fhome, ["--backfill", f"--data-dir={fdd}", f"--now={NOW}"])
    check(f"whose: the backfill's rows, {order_[0][:4]} written first",
          trend_rows(json.load(open(os.path.join(fdd, "history.json")))["days"]), {PAR: [14000, 3], FRK: [50, 1]})
    shutil.rmtree(fhome)
# Read in two parts (the cache carries the names on): the fork's log first
# holds only the copies, then its own exchange is added.
fhome = home_with({})
fdd = os.path.join(fhome, "data")
logs_f, start_f = fork_logs(), fork_logs(own=False)
write(fhome, PAR + ".jsonl", logs_f[PAR + ".jsonl"], NOW - 90)
write(fhome, FRK + ".jsonl", start_f[FRK + ".jsonl"], NOW - 80)
fd = run_in(fhome, [NOW - 2 * 86400, f"--session-id={FRK}", f"--data-dir={fdd}", f"--now={NOW}"])
check("whose: a fork with no reply of its own yet has no row", trend_rows(fd["_history"]["days"]), {PAR: [14000, 3]})
check("whose: its band counts the copied turns and has no work per turn yet", [fd["_session"]["turnCount"], fd["_session"]["why"]["perTurn"]], [2, None])
write(fhome, FRK + ".jsonl", logs_f[FRK + ".jsonl"][len(start_f[FRK + ".jsonl"]):], NOW - 30, mode="a")
fd = run_in(fhome, [NOW - 2 * 86400, f"--data-dir={fdd}", f"--now={NOW}"])
check("whose: read on from the cache, the same rows", trend_rows(fd["_history"]["days"]), {PAR: [14000, 3], FRK: [50, 1]})
fs_ = run_in(fhome, ["--sessions", f"--data-dir={fdd}"], {"from": local_day(tf), "to": local_day(NOW)})
check("whose: the session list from that cache", sorted((r_[0], r_[5], r_[6]) for r_ in fs_["sessions"]), [(FRK, 1, 1), (PAR, 3, 3)])
# The band of the fork: the copied exchanges are still its conversation (its
# turns), while its work per turn is its own reply's.
fd = run_in(fhome, [NOW - 2 * 86400, f"--session-id={FRK}", f"--data-dir={fdd}", f"--now={NOW}"])
check("whose: the fork's band still counts the copied turns as its conversation", fd["_session"]["turnCount"], 3)
check("whose: the fork's work per turn is its own", fd["_session"]["why"]["perTurn"], 50)
fd = run_in(fhome, [NOW - 2 * 86400, f"--session-id={PAR}", f"--data-dir={fdd}", f"--now={NOW}"])
check("whose: the parent's work per turn is all three of its replies", fd["_session"]["why"]["perTurn"], round(14000 / 3))
shutil.rmtree(fhome)
# A fork's folder also gets a copy of its parent's subagent logs, still naming
# the parent: that work stays in the parent, as subagent work.
fhome = home_with(fork_logs())
agent_f = [with_cwd(asst(tf + 15, "s1", "claude-haiku-5-5", i=2000, side=True, sid=PAR), alpha)]
for s_ in (PAR, FRK):
    write_at(fhome, f"{s_}/subagents/agent-a.jsonl", agent_f, NOW - 50)
fs_ = run_in(fhome, ["--sessions"], {"from": local_day(tf), "to": local_day(NOW)})
check("whose: a copied subagent log's work stays in the parent, as subagent work",
      [fs_["parts"][PAR]["sub"], fs_["parts"][FRK]["sub"]], [100, 0])
check("whose: and it is listed under the parent's subagents only",
      [[r_[0], r_[1], r_[2]] for r_ in fs_["agents"].get(PAR, [])] + [FRK in fs_["agents"]], [["agent-a", 100, 1], False])
shutil.rmtree(fhome)

# 71. scan.py --csv: writes the rows it is given.  A cell a spreadsheet would
#     run as a formula gets a ' in front; numbers stay numbers.
out_csv = os.path.join(home, "Documents", "Mana Pool", "s.csv")
d = run_in(home, [f"--csv={out_csv}"], {"header": ["project", "n"], "rows": [["=HYPERLINK(1)", -3], ["@x", 2.5], ["+1", 0], ["-x", 1], ["plain", 4]]})
check("csv: rows written", d["rows"], 5)
text_ = open(out_csv, encoding="utf-8").read().splitlines()
check("csv: formulas neutralised, numbers kept", text_, ["project,n", "'=HYPERLINK(1),-3", "'@x,2.5", "'+1,0", "'-x,1", "plain,4"])
shutil.rmtree(home)

# ---------------- accuracy check (the manual's Data status) ----------------
# Each finished 5H window with 10+ points is predicted from the windows before
# it, with the weights and at list prices.  score_case builds one window per
# entry of `per1s`: 12 one-point ticks of (model, list units per 1%).  The
# jitter cycle sums to 4 every 4 ticks, so each window holds its rate exactly.
def score_case(per1s, start, per_win=12):
    jitter = [0.5, 1.5, 0.8, 1.2]
    recs, smp = [], []
    for w, ws in enumerate(windows_of(len(per1s) * per_win, start, per_win)):
        model, per1 = per1s[w]
        res_, t, pct = iso(ws + 5 * 3600), ws, 0
        smp.append({"at": ws, "kind": "five_hour", "pct": 0, "resetsAt": res_})
        per_tok = 10 if "opus" in model else 25  # output units per token (opus 5.5, fable 5.1)
        for i in range(per_win):
            t += 60
            recs.append(asst(t, f"s{start}-{w}-{i}", model, o=round(per1 * jitter[i % 4] / per_tok)))
            t += 10
            pct += 1
            smp.append({"at": t, "kind": "five_hour", "pct": pct, "resetsAt": res_})
    return recs, smp


OPUS, FABLE = ("claude-opus-5-5", 2000), ("claude-fable-5-1", 1000)  # Fable moves the meter 2x per list unit
# 31 windows, Opus and Fable taking turns; the newest is still open.
recs, smp = score_case([OPUS, FABLE] * 15 + [OPUS], start)
sc = run({"w.jsonl": recs}, [start], {"samples": smp, "ledger": []})["_fit"]["score"]
# 30 finished; the first 15 only stand behind the forecasts; the open one is never scored
check("accuracy: windows scored", sc["n"], 15, tol=0)
check("accuracy: the weights land on the meter", sc["miss"], 0.0, tol=0.02)
# at list prices: rate = 24 points per 36,000 units, so an Opus window
# (24,000) reads 16 points and a Fable one (12,000) reads 8, both 1/3 off
check("accuracy: list prices miss by a third", sc["list"], 1 / 3, tol=0.03)
check("accuracy: weights closer in every window", sc["better"], 15, tol=0)
check("accuracy: level", sc["level"], "high")
# Fewer windows than the check needs: Learning, with the count so far.
recs, smp = score_case([OPUS, FABLE] * 10, start)
sc = run({"w.jsonl": recs}, [start], {"samples": smp, "ledger": []})["_fit"]["score"]
check("accuracy: under 10 scored windows is learning", (sc["level"], sc["n"], sc["need"]), ("learning", 4, 10))
# Windows under 10 points are not scored (the meter's rounding alone is 10%+).
recs, smp = score_case([OPUS, FABLE] * 15 + [OPUS], start, per_win=8)
sc = run({"w.jsonl": recs}, [start], {"samples": smp, "ledger": []})["_fit"]["score"]
check("accuracy: windows under 10 points are left out", (sc["n"], sc["level"]), (0, "learning"))
# One model: the weights are list prices, so the two forecasts are one.
recs, smp = score_case([OPUS] * 31, start)
sc = run({"w.jsonl": recs}, [start], {"samples": smp, "ledger": []})["_fit"]["score"]
check("accuracy: one model reads as the same as list prices", (sc["level"], sc["miss"] == sc["list"]), ("list", True))
# The meter changes how it counts Fable (2x, then like Opus): weights fitted
# on the old windows now miss the Fable windows, and list prices do better.
FABLE1 = ("claude-fable-5-1", 2000)
recs, smp = score_case([OPUS, FABLE] * 8 + [OPUS, FABLE1] * 15 + [OPUS], start)
sc = run({"w.jsonl": recs}, [start], {"samples": smp, "ledger": []})["_fit"]["score"]
check("accuracy: weights that no longer fit read low", (sc["level"], sc["miss"] > sc["list"]), ("low", True))
# No 5H readings at all (only 7D): nothing to check against.
d = run({"w.jsonl": recs}, [start], {"samples": [dict(s, kind="seven_day", resetsAt=iso(NOW + 86400)) for s in smp], "ledger": []})
check("accuracy: no 5H meter", d["_fit"]["score"]["level"], "none")
# No readings at all yet (a new install's first scan): learning, not "no 5H meter".
d = run({"w.jsonl": recs}, [start], {"samples": [], "ledger": []})
check("accuracy: no readings yet is learning", (d["_fit"]["score"]["level"], d["_fit"]["score"]["n"]), ("learning", 0))
# The weights in use are not touched by the refits.
recs, smp = weight_case(20, 12, start)
d = run({"w.jsonl": recs}, [start], {"samples": smp, "ledger": []})
check("accuracy: the check leaves the weights in use alone", d["_fit"]["MM"]["fable"] / d["_fit"]["MM"]["opus"], 2.0, tol=0.15)
check("accuracy: the weights' span runs from the first window", d["_fit"]["span"][0], windows_of(32, start, 4)[0], tol=1)

# Limit resets.  A used reset ("Reset for free" on claude.ai) drops a window's
# percent while resetsAt stays the same.  A lower reading counts as a reset
# only when it is fresh: this session's newest reply came after the top
# reading was saved.  Otherwise it is a stale session, as before.
def reset_home(reply_at):
    """A session "rs1" whose newest main-thread reply is at reply_at."""
    home = home_with({"rs1.jsonl": [user(reply_at - 5), asst(reply_at, "r1", "claude-sonnet-5-5", i=10)]})
    return home, os.path.join(home, "data")


def log_of(dd):
    return [json.loads(l) for l in open(os.path.join(dd, "samples.jsonl"))]


res7 = iso(NOW + 3 * 86400)  # a 7D window with 3 days to go
rargs = [NOW - 3600, "--session-id=rs1"]
# Stale: the top (80%) was saved after this session's newest reply.
home, dd = reset_home(NOW - 300)
run_in(home, [*rargs, f"--data-dir={dd}", f"--reading=seven_day|{res7}|80", f"--now={NOW - 200}"])
d = run_in(home, [*rargs, f"--data-dir={dd}", f"--reading=seven_day|{res7}|5", f"--now={NOW}"])
check("reset: a lower reading older than the top is stale, not a reset", [s["pct"] for s in log_of(dd)], [80])
check("reset: ...and the mod is told to ignore it", d["_stale"], [f"seven_day|{res7}"])
shutil.rmtree(home)
# Fresh: the top was saved, then this session got a reply showing 5%.
home, dd = reset_home(NOW - 100)
run_in(home, [*rargs, f"--data-dir={dd}", f"--reading=seven_day|{res7}|80", f"--now={NOW - 200}"])
d = run_in(home, [*rargs, f"--data-dir={dd}", f"--reading=seven_day|{res7}|5", f"--now={NOW}"])
lg = log_of(dd)
check("reset: a fresh reading 75 points lower is kept as a reset", [(s["pct"], s.get("rs")) for s in lg], [(80, None), (5, 75)])
check("reset: ...the mod gets both readings, the reset marked", [(s["pct"], s.get("rs")) for s in d["_samples"] if s["resetsAt"] == res7], [(80, None), (5, 75)])
check("reset: ...nothing stale", d["_stale"], [])
# A session not heard from since the reset still reports 80%: stale.
home2 = home_with({"rs1.jsonl": [user(NOW - 400), asst(NOW - 395, "r0", "claude-sonnet-5-5", i=10)]})
shutil.copytree(dd, os.path.join(home2, "data"))
d = run_in(home2, [*rargs, f"--data-dir={os.path.join(home2, 'data')}", f"--reading=seven_day|{res7}|80", f"--now={NOW + 10}"])
check("reset: after a reset, the old high figure from a quiet session is stale", d["_stale"], [f"seven_day|{res7}"])
check("reset: ...and is not saved", [s["pct"] for s in log_of(os.path.join(home2, "data"))], [80, 5])
shutil.rmtree(home2)
# New use after the reset (a newer reply here) climbs from the reset's figure.
def reply(home_, t, mid):
    with open(os.path.join(home_, ".claude", "projects", "p", "rs1.jsonl"), "a") as f:
        f.write(json.dumps(asst(t, mid, "claude-sonnet-5-5", i=10)) + "\n")
    # the scanner skips files last changed before the oldest window it reads
    os.utime(os.path.join(home_, ".claude", "projects", "p", "rs1.jsonl"), (t, t))


reply(home, NOW + 15, "r2")
d = run_in(home, [*rargs, f"--data-dir={dd}", f"--reading=seven_day|{res7}|7", f"--now={NOW + 20}"])
check("reset: use after the reset is saved again", [s["pct"] for s in log_of(dd)], [80, 5, 7])
# Half a point down after a fresh reply: under RESET_DROP, so just stale.
reply(home, NOW + 25, "r3")
d = run_in(home, [*rargs, f"--data-dir={dd}", f"--reading=seven_day|{res7}|6.5", f"--now={NOW + 30}"])
check("reset: a drop under RESET_DROP is not a reset", ([s["pct"] for s in log_of(dd)], d["_stale"]), ([80, 5, 7], [f"seven_day|{res7}"]))
shutil.rmtree(home)

# A finished 5H window with a reset gets no ledger row (its percent no longer
# says how much work it held), while a normal one beside it does.
end = NOW - 600; st = end - 5 * 3600; ra_r = iso(end)
end2 = st - 60; st2 = end2 - 5 * 3600; ra_n = iso(end2)
files = {"s.jsonl": [user(st2 + 60), asst(st2 + 120, "n1", "claude-sonnet-5-5", i=1000),
                     user(st + 60), asst(st + 120, "m1", "claude-sonnet-5-5", i=1000),
                     asst(st + 7200, "m2", "claude-sonnet-5-5", i=1000)]}
smp = [{"at": st2 + 30, "kind": "five_hour", "pct": 0, "resetsAt": ra_n}, {"at": st2 + 3600, "kind": "five_hour", "pct": 20, "resetsAt": ra_n},
       {"at": st + 30, "kind": "five_hour", "pct": 0, "resetsAt": ra_r}, {"at": st + 3600, "kind": "five_hour", "pct": 60, "resetsAt": ra_r},
       {"at": st + 5400, "kind": "five_hour", "pct": 0, "resetsAt": ra_r, "rs": 60}, {"at": st + 9000, "kind": "five_hour", "pct": 20, "resetsAt": ra_r}]
d = run(files, [NOW - 3600], {"samples": smp, "ledger": []})
check("reset: a finished window with a reset gets no ledger row", sorted(r["resetsAt"] for r in d["_ledgerNew"]), [ra_n])

# ---------------- why a session costs more (0.10.0) ----------------
# 80. Start-up load: the first reply's exact prompt count, split by each
#     part's bytes.  Parts are names and sizes only; a connector logged by ID
#     is named after its tools' shared word; the prompt snapshot (a copy of
#     the system prompt) is not counted twice; a log with no shape record has
#     a total but no parts; a subagent's log is counted; tool results and the
#     conversation split the context, and a compaction starts that over.
CONN = "8b252dc0-2a36-4d1b-a39a-cb917511bf26"


def shape_rec(t):
    tool = lambda n, size=200: {"name": n, "description": "d" * size, "input_schema": {}}
    return {"type": "api-request-shape", "timestamp": iso(t), "shape": {
        "system": [{"type": "text", "text": "s" * 3000}],
        "tools": [tool("Read", 2000), tool("mcp__" + CONN + "__firecrawl_search", 1000),
                  tool("mcp__" + CONN + "__firecrawl_scrape", 1000), tool("mcp__Notes__find", 500),
                  dict(tool("mcp__Big__lazy", 9000), defer_loading=True)]}}


def att(t, a):
    return {"type": "attachment", "timestamp": iso(t), "attachment": a}


def start_log(t, tok=1000, shape=True):
    recs = ([shape_rec(t)] if shape else []) + [
        att(t, {"type": "instructions", "files": [{"path": "/private/x/CLAUDE.md", "type": "User", "content": "m" * 1500}]}),
        att(t, {"type": "skill_listing", "isInitial": True, "content": "k" * 1000}),
        att(t, {"type": "prompt_snapshot", "systemPrompt": ["s" * 3000]}),
        user(t, "hello"),
        asst(t + 5, "f" + str(t), "claude-sonnet-5-5", i=10, w=tok - 110, r=100, o=50)]
    return recs


def tool_result(t, size):
    return {"type": "user", "timestamp": iso(t), "message": {"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": "x", "content": "r" * size}]}}


SID = "11111111-1111-1111-1111-111111111111"
t0 = NOW - 1800
home = home_with({SID + ".jsonl": start_log(t0) + [tool_result(t0 + 10, 4000), asst(t0 + 20, "g1", "claude-sonnet-5-5", i=10, r=2000, o=50)]})
sub = os.path.join(home, ".claude", "projects", "p", SID, "subagents")
os.makedirs(sub)
write(home, f"{SID}/subagents/agent-a.jsonl", start_log(t0 + 30, tok=500), NOW)
d = run_in(home, [NOW - 3600, f"--session-id={SID}", f"--now={NOW}"])
w = d["_session"]["why"]
names = {p[1]: p for p in w["parts"]}
check("start-up: the first reply's prompt is the total", w["startup"], 1000)
check("start-up: the parts add up to the total", sum(p[2] for p in w["parts"]), 1000, tol=len(w["parts"]))
check("start-up: a connector is named after its tools", "Firecrawl MCP" in names and names["Firecrawl MCP"][3], True)
check("start-up: a named server keeps its name", "Notes MCP" in names, True)
check("start-up: a tool loaded on demand is not counted", any("Big" in n for n in names), False)
check("start-up: CLAUDE.md by its kind, never its path", "CLAUDE.md (user)" in names and "/private" not in json.dumps(w), True)
check("start-up: built-in parts are not optional", (names["Built-in tools"][3], names["System prompt"][3]), (0, 0))
# the system prompt is 3000 bytes of 9000-odd: with the snapshot counted twice it would be near half
check("start-up: the prompt snapshot is not counted twice", names["System prompt"][2] < 400, True)
check("start-up: a subagent's log is counted", w["subagents"], 1)
check("context: tool results and conversation split what is past the start-up", w["split"][2] > w["split"][1] > 0, True)
check("usual: none with no other sessions", (w["usualStartup"], w["usualPerTurn"]), (None, None))
shutil.rmtree(home)

# No shape record (the undocumented source missing): a total, no parts.
home = home_with({SID + ".jsonl": start_log(t0, shape=False)})
w = run_in(home, [NOW - 3600, f"--session-id={SID}", f"--now={NOW}"])["_session"]["why"]
check("no shape record: total kept, no parts", (w["startup"], w["parts"]), (1000, []))
shutil.rmtree(home)

# A compaction starts the context split over.
home = home_with({SID + ".jsonl": start_log(t0) + [tool_result(t0 + 10, 9000),
                  {"type": "system", "subtype": "compact_boundary", "timestamp": iso(t0 + 15), "compactMetadata": {"preTokens": 5000, "trigger": "manual"}},
                  asst(t0 + 20, "g1", "claude-sonnet-5-5", i=10, r=2000, o=50)]})
w = run_in(home, [NOW - 3600, f"--session-id={SID}", f"--now={NOW}"])["_session"]["why"]
check("context: tool results before a compaction are gone", w["split"][2], 0)
shutil.rmtree(home)

# 81. Read in two parts (the shape and attachments, then the first reply on
#     the next scan): the same parts as one full read.
home = home_with({})
dd = os.path.join(home, "data")
recs = start_log(t0)
write(home, SID + ".jsonl", recs[:-1], NOW - 100)
run_in(home, [NOW - 3600, f"--session-id={SID}", f"--data-dir={dd}", f"--now={NOW}"])
write(home, SID + ".jsonl", recs[-1:], NOW - 50, mode="a")
two = run_in(home, [NOW - 3600, f"--session-id={SID}", f"--data-dir={dd}", f"--now={NOW}"])["_session"]["why"]["parts"]
one = run_in(home, [NOW - 3600, f"--session-id={SID}", f"--now={NOW}"])["_session"]["why"]["parts"]
check("start-up: read in two parts = one full read", two, one)
shutil.rmtree(home)

# 82. Usual: the median of other sessions.  Five sessions of 1000 tokens,
#     one turn each; this one starts at 3000 with three turns.
files = {f"{i:08d}-0000-0000-0000-000000000000.jsonl": start_log(t0 + i * 60) for i in range(5)}
files[SID + ".jsonl"] = start_log(t0 + 600, tok=3000) + [user(t0 + 620), asst(t0 + 625, "h1", "claude-sonnet-5-5", i=10, r=3000),
                                                     user(t0 + 640), asst(t0 + 645, "h2", "claude-sonnet-5-5", i=10, r=3000)]
home = home_with(files)
w = run_in(home, [NOW - 3600, f"--session-id={SID}", f"--now={NOW}"])["_session"]["why"]
check("usual: start-up is the median of other sessions", w["usualStartup"], 1000)
check("usual: per turn is measured once 5 sessions compare", w["usualPerTurn"] is not None and w["perTurn"] is not None, True)
check("usual: each part has its usual", all(p[4] is not None for p in w["parts"]), True)
# --sessions: the drill-down's cause numbers per session
day = local_day(t0)
d = run_in(home, ["--sessions"], {"from": day, "to": local_day(NOW)})
check("--sessions: cause numbers for every listed session", sorted(d["why"]) == sorted({r[0] for r in d["sessions"]}), True)
check("--sessions: start-up and peak context", d["why"][SID][:2], [3000, 3010])
shutil.rmtree(home)

# 82b. The usual has its own reach (30 days), not the scan's windows: just
#      after a reset the windows start minutes ago, and the other sessions'
#      logs (last written two days ago) must still count.
old = {f"{i:08d}-0000-0000-0000-000000000000.jsonl": start_log(NOW - 2 * 86400 + i * 60) for i in range(5)}
home = home_with({SID + ".jsonl": start_log(t0, tok=3000)})
dd = os.path.join(home, "data")
for nm, recs in old.items():
    write(home, nm, recs, NOW - 2 * 86400 + 3600)
for _ in range(2):  # first scan reads them, the second comes from the cache
    w = run_in(home, [NOW - 600, f"--session-id={SID}", f"--data-dir={dd}", f"--now={NOW}"])["_session"]["why"]
    check("usual: sessions older than the scan's windows still count", (w["usualStartup"], w["n"]), (1000, 5))
shutil.rmtree(home)

# 83. /manapool share is built from an allowlist: a server name or file path
#     anywhere in the ledger never reaches the file.
home = home_with({})
shp = os.path.join(home, "share.json")
leak = {"kind": "five_hour", "resetsAt": iso(NOW - 600), "start": NOW - 18600, "end": NOW - 600, "pct": 40, "seen": 40,
        "units": 4000, "per1": 100, "tokens": [1, 2, 3, 4], "models": ["claude-sonnet-5-5"], "outside": 0, "weights": "",
        "at": NOW, "readings": 5, "why": {"parts": [["mcp:Secret", "Secret MCP", 1, 1, 1]]}, "cwd": "/Users/x/private-repo",
        "byModel": {"claude-sonnet-5-5": [1, 2, 3, 4, 0]}}
run_in(home, [f"--share={shp}"], {"ledger": [leak], "meta": {"manapool": "0.10.0"}})
txt = open(shp).read()
check("share: no server name or path from the ledger", ("Secret" in txt, "private-repo" in txt), (False, False))
shutil.rmtree(home)

# 84. Advisor calls: logged only inside a reply's usage.iterations, which the
#     reply's own totals leave out.  Counted on their own (calls, tokens,
#     list units), once even when a fork copies the reply, never in the
#     work count, and the same whether read whole or in two parts.
def with_advisor(t, mid):
    rec = asst(t, mid, "claude-sonnet-5-5", i=15, r=2100, o=80)
    rec["message"]["usage"]["iterations"] = [
        {"type": "message", "input_tokens": 10, "output_tokens": 30, "cache_read_input_tokens": 1000, "cache_creation_input_tokens": 0},
        {"type": "advisor_message", "model": "claude-fable-5-2", "input_tokens": 5000, "output_tokens": 200,
         "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0},
        {"type": "message", "input_tokens": 5, "output_tokens": 50, "cache_read_input_tokens": 1100, "cache_creation_input_tokens": 0}]
    return rec


FORK = "22222222-2222-2222-2222-222222222222"
base = start_log(t0) + [user(t0 + 10)]
home = home_with({SID + ".jsonl": base + [with_advisor(t0 + 20, "adv1")],
                  FORK + ".jsonl": [user(t0 + 300)] + [with_advisor(t0 + 20, "adv1")]})
w = run_in(home, [NOW - 3600, f"--session-id={SID}", f"--now={NOW}"])["_session"]["why"]
shutil.rmtree(home)
home = home_with({SID + ".jsonl": base + [asst(t0 + 20, "adv1", "claude-sonnet-5-5", i=15, r=2100, o=80)]})
plain = run_in(home, [NOW - 3600, f"--session-id={SID}", f"--now={NOW}"])["_session"]["why"]
shutil.rmtree(home)
check("advisor: calls and tokens, a forked copy counted once", (w["advisor"] or [0, 0])[:2], [1, 5200])
check("advisor: priced on its own model", (w["advisor"] or [0, 0, 0])[2] > 0, True)
check("advisor: not in the work count", w["perTurn"], plain["perTurn"])
check("advisor: none when no advisor was used", plain["advisor"], None)
# The reply's usage adds up its two model passes (1010 + 1105): the context
# is the last pass's prompt, not the sum.
check("advisor: the context is the last pass, not the passes added up", w["peak"], 1105)
check("advisor: the passes still all count as work", w["perTurn"] > 0 and w["perTurn"] == plain["perTurn"], True)
home = home_with({})
dd = os.path.join(home, "data")
write(home, SID + ".jsonl", base, NOW - 100)
run_in(home, [NOW - 3600, f"--session-id={SID}", f"--data-dir={dd}", f"--now={NOW}"])
write(home, SID + ".jsonl", [with_advisor(t0 + 20, "adv1")], NOW - 50, mode="a")
two = run_in(home, [NOW - 3600, f"--session-id={SID}", f"--data-dir={dd}", f"--now={NOW}"])["_session"]["why"]["advisor"]
check("advisor: read in two parts = one full read", two, w["advisor"])
shutil.rmtree(home)

# 85. Thinking: the part of output spent reasoning, priced as output.  Five
#     sessions think 100 tokens a turn; this one thinks 3000 in its one turn.
def thinking(rec, n):
    rec["message"]["usage"]["output_tokens_details"] = {"thinking_tokens": n}
    return rec


files = {}
for i in range(5):
    recs = start_log(t0 + i * 60)
    thinking(recs[-1], 40)
    files[f"{i:08d}-0000-0000-0000-000000000000.jsonl"] = recs
mine = start_log(t0 + 600)
mine[-1] = asst(t0 + 605, "th1", "claude-sonnet-5-5", i=10, w=890, r=100, o=3200)
thinking(mine[-1], 3000)
files[SID + ".jsonl"] = mine
home = home_with(files)
w = run_in(home, [NOW - 3600, f"--session-id={SID}", f"--now={NOW}"])["_session"]["why"]
# Sonnet 5.5 in units: write 2, read 0.05, input 1, output 5 a token
work = 10 * 1 + 890 * 2 + 100 * 0.05 + 3200 * 5
check("thinking: its share of the session's work", w["think"], round(3000 * 5 / work, 3), tol=0.002)
check("thinking: the usual per turn is the median of other sessions", w["usualThink"], 40 * 5)
d = run_in(home, ["--sessions"], {"from": local_day(t0), "to": local_day(NOW)})
check("--sessions: thinking's share for each session", d["why"][SID][5], round(3000 * 5 / work, 3), tol=0.002)
shutil.rmtree(home)

# 86. Trends: each day keeps one row per session that worked that day, made
#     from the same calls as the day's total (so they add up), plus the
#     start-up of the sessions that began that day.  The backfill adds them
#     to a day the file already has without touching its totals, skips a day
#     whose logs are partly gone, and a session's first reply of a later day
#     still counts as a cache miss.
day0 = NOW - 86400  # yesterday: outside a scan that covers only today
home = home_with({SID + ".jsonl": start_log(t0) + [user(t0 + 10), asst(t0 + 20, "t1", "claude-sonnet-5-5", i=10, r=2000, o=50)],
                  FORK + ".jsonl": start_log(t0 + 60, tok=60000)})  # big enough for its parts to be kept
dd = os.path.join(home, "data")
d = run_in(home, [NOW - 3 * 86400, f"--session-id={SID}", f"--data-dir={dd}", f"--now={NOW}"])  # whole days only
b = d["_history"]["days"][local_day(t0)]
rows = {r[0]: r for r in b["w"]}
check("trends: a row per session that worked", sorted(rows), sorted([SID[:8], FORK[:8]]))
check("trends: the rows add up to the day's work", sum(r[1] for r in b["w"]), sum(b["m"].values()), tol=2)
check("trends: turns are your messages", rows[SID[:8]][2], 2)
check("trends: start-up and largest context", rows[FORK[:8]][3:5], [60000, 60000])
check("trends: the day's start-up, of the sessions that began", b["su"][0] == 30500 and b["su"][2] == 2, True)
check("trends: optional parts by name, 1k tokens or more", "Firecrawl MCP" in b["sp"] and all(v >= 1000 for v in b["sp"].values()), True)
check("trends: looked at, under the rule of the day", b["tv"], TREND_NOW)
check("trends: nothing missing after a scan", d["_history"].get("trendsMissing"), None)
shutil.rmtree(home)

# A day the file already has (kept before trends): the backfill adds its trends only.
home = home_with({})
dd = os.path.join(home, "data")
os.makedirs(dd)
k0 = local_day(day0)
recs = start_log(day0) + [user(day0 + 10), asst(day0 + 20, "y1", "claude-sonnet-5-5", i=10, r=2000, o=50)]
write(home, SID + ".jsonl", recs, day0 + 30)
one = run_in(home, ["--backfill", f"--data-dir={dd}", f"--now={NOW}"])
hist = json.load(open(os.path.join(dd, "history.json")))
day = hist["days"][k0]
kept = {kk: day[kk] for kk in ("m", "p", "h", "r", "n")}
for kk in ("tv", "w", "su", "sp"):
    day.pop(kk, None)
hist["days"]["2026-01-01"] = {"m": {"sonnet": 999999}, "p": {"x": 999999}, "h": [0] * 24, "r": 0, "n": 9}  # its logs are gone
with open(os.path.join(dd, "history.json"), "w") as f:
    json.dump(hist, f)
d = run_in(home, [NOW - 600, f"--data-dir={dd}", f"--now={NOW}"])
check("trends: a day without them is reported", d["_history"].get("trendsMissing"), True)
run_in(home, ["--backfill", f"--data-dir={dd}", f"--now={NOW}"])
hist = json.load(open(os.path.join(dd, "history.json")))
day = hist["days"][k0]
check("trends: the backfill keeps the day's totals", {kk: day[kk] for kk in ("m", "p", "h", "r", "n")}, kept)
check("trends: the backfill adds the day's trends", (day.get("tv"), len(day.get("w", []))), (TREND_NOW, 1))
check("trends: a day whose logs are gone is looked at, no rows", ("w" in hist["days"]["2026-01-01"], hist["days"]["2026-01-01"].get("tv")), (False, TREND_NOW))
d = run_in(home, [NOW - 600, f"--data-dir={dd}", f"--now={NOW}"])
check("trends: nothing missing after the backfill", d["_history"].get("trendsMissing"), None)
shutil.rmtree(home)

# A cache miss on the session's first reply of its second day.
home = home_with({SID + ".jsonl": start_log(day0) + [user(NOW - 600), asst(NOW - 590, "z1", "claude-sonnet-5-5", i=10, w=20000, r=100, o=50)]})
d = run_in(home, [NOW - 3 * 86400, f"--session-id={SID}", f"--now={NOW}"])
check("trends: a later day's first reply can be a cache miss", d["_history"]["days"][local_day(NOW - 590)]["w"][0][5], 1)
shutil.rmtree(home)

# History keeps a day the transcripts no longer hold.  A day the scan reaches
# is rebuilt from the transcripts on every scan.  When a transcript is
# deleted, moved or can't be read, the rebuilt day is too small or missing,
# and history.json is the only record left: the stored day stays as it is.
# Before 0.11.2 it was replaced anyway, down to nothing.  A day whose
# transcripts are all there is still rebuilt: a little smaller, the same
# replies at other prices, or growing (today).  A day kept under another
# time zone is rebuilt whatever is left, since its hours moved to other days.
hy, ht = NOW - 86400 - 60, NOW - 60  # a reply a day ago, and one just now: two local days
ky, kt = local_day(hy), local_day(ht)
home = home_with({})
dd = os.path.join(home, "data")
log_at = lambda name: os.path.join(home, ".claude", "projects", "p", name)
scan_days = lambda: run_in(home, [NOW - 3 * 86400, f"--data-dir={dd}", f"--now={NOW}"])["_history"]["days"]
# Sonnet 5.5 input at list: 1 unit per token
write(home, "big.jsonl", [asst(hy, "hb1", "claude-sonnet-5-5", i=10000)], NOW)
write(home, "small.jsonl", [asst(hy + 5, "hs1", "claude-sonnet-5-5", i=3000), asst(hy + 6, "hs2", "claude-sonnet-5-5", i=500)], NOW)
write(home, "today.jsonl", [asst(ht, "ht1", "claude-sonnet-5-5", i=2000)], NOW)
h1 = scan_days()
check("history kept: a day as its transcripts have it", (sum(h1[ky]["m"].values()), h1[ky]["n"]), (13500, 3))
check("history kept: a built day says the UTC offset it was built under", isinstance(h1[ky].get("z"), int), True)
write(home, "small.jsonl", [asst(hy + 5, "hs1", "claude-sonnet-5-5", i=3000)], NOW + 1)  # rewritten without its last reply: 4% less
h2 = scan_days()
check("history kept: a day a little smaller is still rebuilt", (sum(h2[ky]["m"].values()), h2[ky]["n"]), (13000, 2))
os.remove(log_at("big.jsonl"))  # most of the day's work: what is left is 3,000 of 13,000
h3 = scan_days()
check("history kept: transcripts partly gone, the day stays as the file has it", h3.get(ky), h2[ky])
os.remove(log_at("small.jsonl"))  # nothing of the day is left
h4 = scan_days()
check("history kept: transcripts gone, the day stays as the file has it", h4.get(ky), h2[ky])
check("history kept: the file itself still holds the day", json.load(open(os.path.join(dd, "history.json")))["days"].get(ky), h2[ky])
write(home, "today.jsonl", [asst(ht + 10, "ht2", "claude-sonnet-5-5", i=1000)], NOW + 2, mode="a")
h5 = scan_days()
check("history kept: today is still rebuilt on every scan", (sum(h4[kt]["m"].values()), sum(h5[kt]["m"].values())), (2000, 3000))
check("history kept: and the kept day is untouched by later scans", h5.get(ky), h2[ky])
shutil.rmtree(home)

# A day with meter readings is built even when none of its transcripts are
# left (the readings are kept apart from them).  That fresh day has no work
# in it, so it must not take the stored day's place either.
home = home_with({})
dd = os.path.join(home, "data")
write(home, "r.jsonl", [asst(hy, "hr1", "claude-sonnet-5-5", i=5000)], NOW)
run_in(home, [hy - 2 * 86400, f"--data-dir={dd}", f"--reading=five_hour|{iso(hy + 4 * 3600)}|5", f"--now={hy + 100}"])  # a reading that day
before = json.load(open(os.path.join(dd, "history.json")))["days"][ky]
os.remove(log_at("r.jsonl"))
h = scan_days()
check("history kept: a day with readings but no transcripts left keeps its work", (before["m"], h.get(ky)), ({"sonnet": 5000}, before))
shutil.rmtree(home)

# The same replies at other prices are not a loss: the day is rebuilt however
# far its work fell (the price table learned a model's real price).
home = home_with({})
dd = os.path.join(home, "data")
write(home, "p.jsonl", [asst(hy, "hp1", "claude-sonnet-5-5", i=4000), asst(hy + 5, "hp2", "claude-sonnet-5-5", i=6000)], NOW)
scan_days()
hist = json.load(open(os.path.join(dd, "history.json")))
hist["days"][ky]["m"] = {m: u * 3 for m, u in hist["days"][ky]["m"].items()}  # as kept when the table had the model at 3x its price
with open(os.path.join(dd, "history.json"), "w") as f:
    json.dump(hist, f)
h = scan_days()
check("history kept: the same replies at other prices are rebuilt", (sum(h[ky]["m"].values()), h[ky]["n"]), (10000, 2))
# A day kept under another UTC offset: the time zone changed, so its hours now
# belong to other days.  It is rebuilt, or dropped when nothing is left of it:
# keeping it would count those hours twice.
hist = json.load(open(os.path.join(dd, "history.json")))
hist["days"][ky]["z"] += 60
with open(os.path.join(dd, "history.json"), "w") as f:
    json.dump(hist, f)
os.remove(log_at("p.jsonl"))
h = scan_days()
check("history kept: a day from another time zone is not kept", ky in h, False)
shutil.rmtree(home)

# A workflow's agents: their logs sit deeper, in <session>/subagents/workflows/<run>/.
# They count in the session that ran them, in the session list (--sessions),
# in the day's trend rows and in the band's own session.  Before 0.11.2 each
# was a session of its own, so a session that spent nearly all its work in a
# workflow looked small and never reached Costliest sessions.
WF = "eeee5555-0000-4000-8000-000000000005"
tw = NOW - 3600
home = home_with({WF + ".jsonl": start_log(tw) + [user(tw + 10), asst(tw + 20, "w1", "claude-sonnet-5-5", i=10, r=2000, o=50)]})
dd = os.path.join(home, "data")
write_at(home, f"{WF}/subagents/agent-a.jsonl", [asst(tw + 30, "wa", "claude-sonnet-5-5", i=1000, side=True)], NOW)
write_at(home, f"{WF}/subagents/workflows/wf_1/agent-b.jsonl", [asst(tw + 40, "wb", "claude-sonnet-5-5", i=4000, side=True)], NOW)
write_at(home, f"{WF}/subagents/workflows/wf_1/agent-c.jsonl", [asst(tw + 50, "wc", "claude-sonnet-5-5", i=5000, side=True)], NOW)
d = run_in(home, [NOW - 3 * 86400, f"--session-id={WF}", f"--data-dir={dd}", f"--now={NOW}"])
b = d["_history"]["days"][local_day(tw)]
check("workflow agents: one trend row, the session's", [r[0] for r in b["w"]], [WF[:8]])
check("workflow agents: the row holds the whole day's work", b["w"][0][1], sum(b["m"].values()), tol=2)
check("workflow agents: three subagent logs", b["w"][0][6], 3)
check("workflow agents: the band counts them in this session", d["_session"]["why"]["subagents"], 3)
s = run_in(home, ["--sessions", f"--data-dir={dd}"], {"from": local_day(tw), "to": local_day(NOW)})
check("workflow agents: one session in the list", sorted({r[0] for r in s["sessions"]}), [WF])
check("workflow agents: its subagent logs", s["why"][WF][3], 3)

# --sessions parts: what the session's work went on.  The parts add up to the
# session's rows, subagents are whole, and what the session's own replies
# were sent splits into start-up, conversation and tool results, each as
# [re-read, new].
pt = s["parts"][WF]
work = sum(u for r in s["sessions"] if r[0] == WF for u in r[7].values())
total = pt["sub"] + pt["out"] + pt["th"] + sum(pt["su"]) + sum(pt["cv"]) + sum(pt["tr"])
check("parts: every listed session has them", sorted(s["parts"]) == sorted({r[0] for r in s["sessions"]}), True)
check("parts: they add up to the session's work", total, work, tol=0.5)
# Sonnet 5.5 at list: 1 unit per input token, 5 per output token, 2 per
# cache-write token, 0.05 per cache-read token.  The session's own replies:
# the first (10 in, 890 written, 100 read, 50 out) on a 1,000-token prompt,
# all start-up; the second (10 in, 2,000 read, 50 out) on a 2,010-token one.
check("parts: subagents are their replies, whole", pt["sub"], 10000, tol=0.1)
check("parts: writing", (pt["out"], pt["th"]), (500, 0))
check("parts: new, over the three kinds", pt["su"][1] + pt["cv"][1] + pt["tr"][1], 1800, tol=0.2)
check("parts: re-reading is the cache reads", pt["su"][0] + pt["cv"][0] + pt["tr"][0], sum(r[8] for r in s["sessions"] if r[0] == WF), tol=0.2)
# The start-up is the front of the prompt: all of the first reply (its 100
# read and 900 new tokens), and the first 1,000 of the second reply's 2,000
# read tokens.  The second reply's 10 new tokens are past it: conversation.
check("parts: the start-up re-read: the front of each cache read", pt["su"][0], 100 * 0.05 + 1000 * 0.05, tol=0.1)
check("parts: the start-up new: only where the cache read fell short", pt["su"][1], 1790, tol=0.1)
check("parts: no tool results, so the rest is conversation", (pt["tr"], pt["cv"]), ([0.0, 0.0], [50.0, 10.0]))
check("parts: optional start-up parts as shares", len(pt.get("sup", [])) == 3 and all(0 <= v <= 1 for v in pt["sup"]), True)
shutil.rmtree(home)

# The backfill rebuilds a day's trend rows kept under an older trend rule
# (here: three workflow agents as three sessions), and marks it looked at.
home = home_with({})
dd = os.path.join(home, "data")
os.makedirs(dd)
write(home, WF + ".jsonl", start_log(day0) + [user(day0 + 10), asst(day0 + 20, "v1", "claude-sonnet-5-5", i=10, r=2000, o=50)], day0 + 60)
write_at(home, f"{WF}/subagents/workflows/wf_1/agent-b.jsonl", [asst(day0 + 40, "vb", "claude-sonnet-5-5", i=4000, side=True)], day0 + 60)
run_in(home, ["--backfill", f"--data-dir={dd}", f"--now={NOW}"])
hist = json.load(open(os.path.join(dd, "history.json")))
day = hist["days"][local_day(day0)]
day["tv"], day["w"] = 1, [["eeee5555", 1, 1, 0, 0, 0, 0, 0, 0], ["agent-b", 1, 0, 0, 0, 0, 0, 0, 0]]  # as an older Mana Pool kept it
with open(os.path.join(dd, "history.json"), "w") as f:
    json.dump(hist, f)
d = run_in(home, [NOW - 600, f"--data-dir={dd}", f"--now={NOW}"])
check("trend rule: a day kept under an older rule is reported", d["_history"].get("trendsMissing"), True)
run_in(home, ["--backfill", f"--data-dir={dd}", f"--now={NOW}"])
day = json.load(open(os.path.join(dd, "history.json")))["days"][local_day(day0)]
check("trend rule: the backfill rebuilds its rows", ([r[0] for r in day["w"]], day["tv"]), ([WF[:8]], TREND_NOW))
shutil.rmtree(home)

# --sessions agents: a session's subagents, one row per subagent log with work
# in the span.  The label is the log's file name, a workflow's agents are
# marked, a workflow's journal is not an agent, side replies in the session's
# own log get a row of their own, and the rows add up to parts' "sub".  The
# scanner lists them as they first replied; the pane sorts them by work.
AG, QUIET = "ffff6666-0000-4000-8000-000000000006", "abab7777-0000-4000-8000-000000000007"
ta = NOW - 3600
home = home_with({AG + ".jsonl": start_log(ta) + [user(ta + 10), asst(ta + 20, "g1", "claude-sonnet-5-5", i=10, r=2000, o=50),
                                                  asst(ta + 25, "g2", "claude-sonnet-5-5", i=400, side=True)],
                  QUIET + ".jsonl": start_log(ta + 5)})
write_at(home, f"{AG}/subagents/agent-a.jsonl", [asst(ta + 30, "ga", "claude-sonnet-5-5", i=1000, side=True)], NOW)
write_at(home, f"{AG}/subagents/agent-b.jsonl", [asst(ta + 40, "gb1", "claude-sonnet-5-5", i=3000, side=True),
                                                 asst(ta + 45, "gb2", "claude-haiku-5-5", i=2000, side=True)], NOW)
write_at(home, f"{AG}/subagents/workflows/wf_1/agent-c.jsonl", [asst(ta + 50, "gc", "claude-sonnet-5-5", i=5000, side=True)], NOW)
write_at(home, f"{AG}/subagents/workflows/wf_1/journal.jsonl", [{"type": "launched", "timestamp": iso(ta + 49)}], NOW)
span = {"from": local_day(ta), "to": local_day(NOW)}
s = run_in(home, ["--sessions"], span)
rows = s["agents"][AG]
check("agents: a row per subagent log, as they first replied, the own log's last",
      [r[0] for r in rows], ["agent-a", "agent-b", "agent-c", "In the session's own log"])
check("agents: a workflow's agents are marked", [r[6] for r in rows], ["agent", "agent", "workflow", "own"])
check("agents: a workflow's journal is not an agent", any("journal" in r[0] for r in rows), False)
# Sonnet 5.5 input is 1 unit a token, Haiku 5.5 input 0.05: agent-b did 3,000 + 100
check("agents: work, replies, first and last reply, biggest model", rows[1][1:6], [3100.0, 2, round(ta + 40), round(ta + 45), "sonnet"])
check("agents: not sorted by work here (the pane does that)", [r[1] for r in rows], [1000.0, 3100.0, 5000.0, 400.0])
check("agents: the rows add up to the session's subagent work", sum(r[1] for r in rows), s["parts"][AG]["sub"], tol=0.5)
check("agents: a session without subagents has none", QUIET in s["agents"], False)
# The project folder reached a second time through a link: still one row per
# log, each reply once.  (Skipped where links can't be made: Windows without
# the right to.)
try:
    os.symlink(os.path.join(home, ".claude", "projects", "p"), os.path.join(home, ".claude", "projects", "p-link"))
    linked = True
except (OSError, NotImplementedError, AttributeError):
    linked = False
if linked:
    s2 = run_in(home, ["--sessions"], span)
    check("agents: a log reached twice through a link is one row", s2["agents"][AG], rows)
shutil.rmtree(home)

# A project folder with a second name (a link to it beside it): every log is
# read once, so nothing counted per log doubles, in any of the three reads
# (the scan, the backfill, --sessions).  A log that only a link leads to is
# still read.  (Skipped where links can't be made.)
LK, FAR = "cdcd8888-0000-4000-8000-000000000008", "efef9999-0000-4000-8000-000000000009"
tl = NOW - 3600
home = home_with({LK + ".jsonl": start_log(tl) + [user(tl + 10), asst(tl + 20, "k1", "claude-sonnet-5-5", i=10, r=20000, o=50),
                                                  asst(tl + 30, "k2", "claude-sonnet-5-5", i=10, w=20000, o=50)]})
write_at(home, f"{LK}/subagents/agent-a.jsonl", [asst(tl + 40, "ka", "claude-sonnet-5-5", i=1000, side=True)], NOW)
pj = os.path.join(home, ".claude", "projects")
def reads():
    """The same logs through all three reads: [this session's subagents, the
    window's turns], the --sessions answer, and the day's trend rows from the
    scan and from the backfill (each with a data folder of its own)."""
    got = []
    for mode in ([NOW - 2 * 86400, f"--session-id={LK}"], ["--backfill"]):
        dd_ = tempfile.mkdtemp()
        o_ = run_in(home, [*mode, f"--now={NOW}", f"--data-dir={dd_}"])
        if mode != ["--backfill"]:
            got.append([o_["_session"]["why"]["subagents"], o_[str(int(NOW - 2 * 86400))]["turns"]])
        with open(os.path.join(dd_, "history.json")) as f:
            got.append({k: sorted(b.get("w", [])) for k, b in json.load(f)["days"].items()})
        shutil.rmtree(dd_)
    got.append(run_in(home, ["--sessions"], {"from": local_day(tl), "to": local_day(NOW)}))
    return got
plain = reads()
check("links: one subagent log and two turns to start with, and a trend row from each read",
      [plain[0], [sum(len(v) for v in d_.values()) for d_ in plain[1:3]]], [[1, 2], [1, 1]])
try:
    os.symlink(os.path.join(pj, "p"), os.path.join(pj, "a-link"))  # sorts before "p"
    os.symlink(os.path.join(pj, "p"), os.path.join(pj, "z-link"))
    linked = True
except (OSError, NotImplementedError, AttributeError):
    linked = False
if linked:
    twice = reads()
    check("links: the scan counts subagent logs and turns once", twice[0], plain[0])
    check("links: the scan's trend rows do not change", twice[1], plain[1])
    check("links: the backfill's trend rows do not change", twice[2], plain[2])
    check("links: --sessions does not change (cache misses, subagent logs, rows)", twice[3], plain[3])
    # A project kept outside the logs folder, with only links leading to it.
    far = os.path.join(home, "elsewhere")
    os.makedirs(far)
    with open(os.path.join(far, FAR + ".jsonl"), "w") as f:
        for r_ in start_log(tl + 100) + [user(tl + 111), asst(tl + 121, "f1", "claude-sonnet-5-5", i=10)]:
            f.write(json.dumps(r_, separators=(",", ":")) + "\n")
    os.utime(os.path.join(far, FAR + ".jsonl"), (NOW, NOW))
    os.symlink(far, os.path.join(pj, "far-1"))
    os.symlink(far, os.path.join(pj, "far-2"))
    check("links: a log only links lead to is read, once", [r[5:7] for r in reads()[3]["sessions"] if r[0] == FAR], [[2, 2]])
shutil.rmtree(home)

# --sessions agents: the task description from the file beside each log
# (agent-<id>.meta.json), as the row's 8th field.  The file is untrusted, so
# bad ones give "", and the text is cleaned: control and format characters
# (bidi overrides, zero-width) dropped, whitespace collapsed, cut to 80.
MD = "99999999-0000-4000-8000-000000000009"
tm = NOW - 3600
home = home_with({MD + ".jsonl": start_log(tm) + [user(tm + 10), asst(tm + 20, "m1", "claude-sonnet-5-5", i=10, side=True)]})
def meta_at(name, text):
    pth = os.path.join(home, ".claude", "projects", "p", *name.split("/"))
    os.makedirs(os.path.dirname(pth), exist_ok=True)
    with open(pth, "wb") as f:
        f.write(text if isinstance(text, bytes) else text.encode("utf-8"))
logs_ = ["ok", "none", "badjson", "list", "number", "big", "dirty", "long", "empty"]
for i_, n_ in enumerate(logs_):
    write_at(home, f"{MD}/subagents/agent-{n_}.jsonl", [asst(tm + 30 + i_, f"m-{n_}", "claude-sonnet-5-5", i=1000, side=True)], NOW)
write_at(home, f"{MD}/subagents/workflows/wf_1/agent-wf.jsonl", [asst(tm + 60, "m-wf", "claude-sonnet-5-5", i=1000, side=True)], NOW)
write_at(home, f"{MD}/subagents/workflows/wf_1/journal.jsonl", [{"type": "launched", "timestamp": iso(tm + 49)}], NOW)
meta_at(f"{MD}/subagents/agent-ok.meta.json", json.dumps({"description": "Check the sample list", "agentType": "other", "x": "ignored"}))
meta_at(f"{MD}/subagents/agent-badjson.meta.json", "{not json")
meta_at(f"{MD}/subagents/agent-list.meta.json", json.dumps(["Check the sample list"]))
meta_at(f"{MD}/subagents/agent-number.meta.json", json.dumps({"description": 42}))
meta_at(f"{MD}/subagents/agent-big.meta.json", json.dumps({"description": "Small text", "pad": "x" * 70000}))
meta_at(f"{MD}/subagents/agent-dirty.meta.json", json.dumps({"description": "  Sort\u202e the\u200b  files\n\n\tby\x07 name \u2066 "}))
meta_at(f"{MD}/subagents/agent-long.meta.json", json.dumps({"description": ("word " * 40).strip()}))
meta_at(f"{MD}/subagents/agent-empty.meta.json", json.dumps({"description": " \u200b\n "}))
meta_at(f"{MD}/subagents/workflows/wf_1/agent-wf.meta.json", json.dumps({"description": "Run the sample step"}))
meta_at(f"{MD}/subagents/workflows/wf_1/journal.meta.json", json.dumps({"description": "Not an agent"}))
# The same file name under another session: each row gets the description
# beside its own log, never the other session's.
MD2 = "99999999-0000-4000-8000-00000000000a"
write_at(home, f"{MD2}.jsonl", start_log(tm) + [user(tm + 11), asst(tm + 21, "n1", "claude-sonnet-5-5", i=10)], NOW)
write_at(home, f"{MD2}/subagents/agent-ok.jsonl", [asst(tm + 31, "n-ok", "claude-sonnet-5-5", i=1000, side=True)], NOW)
meta_at(f"{MD2}/subagents/agent-ok.meta.json", json.dumps({"description": "Sort the other list"}))
s = run_in(home, ["--sessions"], {"from": local_day(tm), "to": local_day(NOW)})
rows = s["agents"][MD]
by_ = {r[0]: r for r in rows}
check("meta: two sessions with the same file name each get their own description",
      [by_["agent-ok"][7]] + [r[7] for r in s["agents"].get(MD2, []) if r[0] == "agent-ok"], ["Check the sample list", "Sort the other list"])
check("meta: every row has 8 fields, the last a string", [len(r) == 8 and isinstance(r[7], str) for r in rows], [True] * len(rows))
check("meta: the description is the 8th field, the label stays the file name", [by_["agent-ok"][0], by_["agent-ok"][7]], ["agent-ok", "Check the sample list"])
check("meta: no meta file gives an empty string", by_["agent-none"][7], "")
check("meta: bad JSON gives an empty string", by_["agent-badjson"][7], "")
check("meta: a non-object gives an empty string", by_["agent-list"][7], "")
check("meta: a non-string description gives an empty string", by_["agent-number"][7], "")
check("meta: a file over 64 KB gives an empty string", by_["agent-big"][7], "")
check("meta: control and bidi characters are dropped, whitespace collapsed", by_["agent-dirty"][7], "Sort the files by name")
check("meta: cut to 80 characters", len(by_["agent-long"][7]), 80)
check("meta: text that is only whitespace and format characters is empty", by_["agent-empty"][7], "")
check("meta: a workflow agent's file is read", by_["agent-wf"][7], "Run the sample step")
check("meta: a workflow's journal is still not a row", any("journal" in r[0] for r in rows), False)
check("meta: the session's own log row has none", [r[7] for r in rows if r[6] in ("own", "other")], [""] * sum(1 for r in rows if r[6] in ("own", "other")))
check("meta: rows still add up to the session's subagent work", sum(r[1] for r in rows), s["parts"][MD]["sub"], tol=0.5)
check("meta: the row names do not change (file names, one row per log)", sorted(r[0] for r in rows if r[6] != "own"), sorted(f"agent-{n}" for n in logs_ + ["wf"]))
shutil.rmtree(home)

# ---------------- bug hunt (0.11.3) ----------------
# A session of two exchanges, then one reply that lost the cache.  Its first
# reply streams in three parts over four seconds and the recached one in two, so a count per
# logged copy reads 4 cache misses where there is 1.
HN, HF, M_ = "aaaa1111-0000-4000-8000-000000000001", "bbbb2222-0000-4000-8000-000000000002", "claude-sonnet-5-5"
th = NOW - 3600
span_h = {"from": local_day(th), "to": local_day(NOW)}
part_of = lambda recs, sid: [dict(r_, sessionId=sid) for r_ in recs]
hunt = part_of(start_log(th)[:-1] + [asst(th + 5 + 2 * n_, "h1", M_, i=10, w=20000, o=5) for n_ in range(3)]
               + [user(th + 10), asst(th + 20, "h2", M_, i=10, r=20000, o=5), user(th + 30)]
               + [asst(th + 40 + n_ / 10, "h3", M_, i=10, w=21000, o=5) for n_ in range(2)], HN)


def three_reads(home_, sid):
    """Cache misses by the band, the session list and the day's trend row."""
    dd_ = os.path.join(home_, "data")
    o_ = run_in(home_, [NOW - 2 * 86400, f"--session-id={sid}", f"--now={NOW}", f"--data-dir={dd_}"])
    s_ = run_in(home_, ["--sessions"], span_h)
    row_ = [r_[5] for b_ in o_["_history"]["days"].values() for r_ in b_.get("w", []) if r_[0] == sid[:8]]
    return [o_["_session"]["why"]["recaches"], s_["why"][sid][2], sum(row_)]


home = home_with({HN + ".jsonl": hunt})
check("misses: a reply logged in parts counts once, in all three places", three_reads(home, HN), [1, 1, 1])
shutil.rmtree(home)
# A fork holds its parent's miss and has one of its own: one each.
home = home_with({HN + ".jsonl": hunt, HF + ".jsonl": hunt + part_of([user(th + 60), asst(th + 70, "f1", M_, i=10, w=22000, o=5)], HF)})
s_ = run_in(home, ["--sessions"], span_h)
check("misses: a fork's copy of its parent's miss stays the parent's", [s_["why"][HN][2], s_["why"][HF][2]], [1, 1])
shutil.rmtree(home)

# A subagent that works in another folder: its work is its session's project's,
# in the history (scan and backfill) as in the session list.
in_ = lambda recs, cwd: [with_cwd(r_, cwd) for r_ in recs]
home = home_with({HN + ".jsonl": in_(hunt, folder("w", "alpha"))})
write_at(home, f"{HN}/subagents/agent-a.jsonl", in_([asst(th + 6, "sa", M_, i=1000, side=True, sid=HN)], folder("w", "beta")), NOW)
for how in ([NOW - 2 * 86400], ["--backfill"]):
    dd_ = tempfile.mkdtemp()
    run_in(home, [*how, f"--now={NOW}", f"--data-dir={dd_}"])
    with open(os.path.join(dd_, "history.json")) as f:
        got_ = {n_ for b_ in json.load(f)["days"].values() for n_ in b_["p"]}
    shutil.rmtree(dd_)
    check(f"projects: a subagent's work is its session's ({how[0] if how[0] == '--backfill' else 'scan'})", sorted(got_), ["alpha"])
shutil.rmtree(home)
# A day kept from before, filed under the subagent's folder: the backfill
# refiles it, at the stored day's own total, unless some of its replies are gone.
for n_, want in ((4, ["alpha"]), (9, ["beta"])):
    dd_ = tempfile.mkdtemp()
    home = home_with({HN + ".jsonl": in_(hunt, folder("w", "alpha"))})
    write_at(home, f"{HN}/subagents/agent-a.jsonl", in_([asst(th + 6, "sa", M_, i=1000, side=True, sid=HN)], folder("w", "beta")), NOW)
    run_in(home, ["--backfill", f"--now={NOW}", f"--data-dir={dd_}"])
    with open(os.path.join(dd_, "history.json")) as f:
        kept_ = json.load(f)
    day_ = kept_["days"][local_day(th)]
    tot_ = sum(day_["m"].values())
    day_.update(tv=2, n=n_, p={"beta": tot_})
    with open(os.path.join(dd_, "history.json"), "w") as f:
        json.dump(kept_, f)
    run_in(home, ["--backfill", f"--now={NOW}", f"--data-dir={dd_}"])
    with open(os.path.join(dd_, "history.json")) as f:
        day_ = json.load(f)["days"][local_day(th)]
    check(f"projects: a kept day of {n_} replies, 4 still in the logs", [sorted(day_["p"]), sum(day_["p"].values())], [want, tot_])
    shutil.rmtree(dd_)
    shutil.rmtree(home)
# The session's own log is too old for the scan, its subagent still works: the
# folder comes from the cache.
home = home_with({})
dd_ = os.path.join(home, "data")
write_at(home, HN + ".jsonl", in_(hunt, folder("w", "alpha")), NOW - 60)
run_in(home, [NOW - 2 * 86400, f"--now={NOW}", f"--data-dir={dd_}"])
later = NOW + 5 * 86400
write_at(home, f"{HN}/subagents/agent-a.jsonl", in_([asst(later - 60, "sb", M_, i=1000, side=True, sid=HN)], folder("w", "beta")), later)
o_ = run_in(home, [later - 2 * 86400, f"--now={later}", f"--data-dir={dd_}"])
check("projects: the session's own log out of reach", sorted(o_["_history"]["days"][local_day(later - 60)]["p"]), ["alpha"])
shutil.rmtree(home)


# A reply is never dropped for what it says: a line separator JSON leaves as it
# is inside a text, or a tool call whose input looks like a log record.  Nor is
# it taken for a message, a tool result or a compaction.
def said(block, first=False):
    """Two replies, one (the first, or the last) holding this block:
    [replies counted, turns, unreadable, tool result bytes, compactions]."""
    a_, b_ = asst(th + 5, "w1", M_, i=10, w=20000, o=5), asst(th + 20, "w2", M_, i=10, r=20000, o=5)
    (a_ if first else b_)["message"]["content"] = [block]
    home_ = home_with({HN + ".jsonl": []})
    dd_ = os.path.join(home_, "data")
    with open(os.path.join(home_, ".claude", "projects", "p", HN + ".jsonl"), "w", encoding="utf-8", newline="\n") as f:
        for r_ in [user(th), a_, user(th + 10), b_]:
            f.write(json.dumps(r_, ensure_ascii=False, separators=(",", ":")) + "\n")
    os.utime(os.path.join(home_, ".claude", "projects", "p", HN + ".jsonl"), (NOW, NOW))
    o_ = run_in(home_, [NOW - 2 * 86400, f"--session-id={HN}", f"--now={NOW}", f"--data-dir={dd_}"])
    with open(os.path.join(dd_, "scan-cache.json")) as f:
        e_ = list(json.load(f)["files"].values())[0]
    shutil.rmtree(home_)
    w_ = o_[str(int(NOW - 2 * 86400))]
    return [w_["messages"], w_["turns"], o_["_unreadable"], e_["cx"][1], len(e_["compact"])]


use = lambda inp: {"type": "tool_use", "id": "t", "name": "x", "input": inp}
for what, block in (("U+2028", {"type": "text", "text": "one\u2028two"}), ("U+0085", {"type": "text", "text": "one\u0085two"}),
                    ("compact_boundary", use({"pattern": "compact_boundary"})), ("a user record", use({"type": "user"})),
                    ("a tool result record", use({"type": "user", "content": [{"type": "tool_result"}]}))):
    check(f"replies: one that holds {what} still counts, as a reply only", said(block), [2, 2, 0, 0, 0])
check("replies: a first reply that names the shape record still counts", said(use({"pattern": "api-request-shape"}), True), [2, 2, 0, 0, 0])

# A config folder with brackets in its name: glob reads [1] as a pattern.
home = home_with({HN + ".jsonl": hunt})
os.rename(os.path.join(home, ".claude"), os.path.join(home, "cfg[1]"))
r_ = subprocess.run([sys.executable, "-I", SCAN, str(NOW - 2 * 86400), f"--now={NOW}"], input="{}", capture_output=True, text=True,
                    env=env_home(home, CLAUDE_CONFIG_DIR=os.path.join(home, "cfg[1]")))
check("brackets in the config folder's name: the logs are found", json.loads(r_.stdout)[str(NOW - 2 * 86400)]["messages"], 3)
shutil.rmtree(home)

print("\nFAILURES:", fails)
sys.exit(1 if fails else 0)
