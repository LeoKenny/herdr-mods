"""The tables of README.md, from the rows of results.jsonl.

Arms are compared inside each cell (task, model, effort) as a ratio to `disabled`, and the ratios are joined
by their geometric mean, so that an expensive cell doesn't decide alone. The interval comes from drawing the
runs of every cell again 4,000 times (95%): one that contains 0% shows no difference."""
import math, random, statistics as st
from collections import defaultdict

ARMS = ["disabled", "off", "full"]
DRAWS = 4000
ok = lambda r: not (r["timeout"] or r["hidden_failed"] or r["own_failed"] or r["old_failed"])
METRICS = {
    "cost": lambda r: r["cost"],
    "all tokens": lambda r: r["inputTokens"] + r["outputTokens"] + r["cacheReadInputTokens"] + r["cacheCreationInputTokens"],
    "output": lambda r: r["outputTokens"],
    "cache read": lambda r: r["cacheReadInputTokens"],
    "input + cache write": lambda r: r["inputTokens"] + r["cacheCreationInputTokens"],
    "time": lambda r: r["seconds"],
    "turns": lambda r: r["turns"],
    "code lines added": lambda r: r.get("code_added", 0) + 1,
    "test lines added": lambda r: r.get("test_added", 0) + 1,
}


def compare(cells, arm, base, f, rng):
    """(change, low, high) of arm against base, as fractions."""
    pairs = [([f(r) for r in c[arm]], [f(r) for r in c[base]]) for c in cells if c[arm] and c[base]]
    if not pairs: return None
    est = lambda draw: math.exp(st.fmean(math.log(st.fmean(draw(a)) / st.fmean(draw(b))) for a, b in pairs)) - 1
    boot = sorted(est(lambda x: rng.choices(x, k=len(x))) for _ in range(DRAWS))
    return est(lambda x: x), boot[int(.025 * DRAWS)], boot[int(.975 * DRAWS)]


def table(head, rows):
    print("| " + " | ".join(head) + " |\n|" + "---|" * len(head))
    for r in rows: print("| " + " | ".join(map(str, r)) + " |")
    print()


def report(rows):
    timed_out = [r for r in rows if r["timeout"]]
    rows = [r for r in rows if r["cost"]]
    cells = defaultdict(lambda: defaultdict(list))
    for r in rows: cells[r["task"], r["model"], r["effort"]][r["arm"]].append(r)
    show = lambda c: "-" if c is None else f"{c[0]:+.0%} ({c[1]:+.0%} to {c[2]:+.0%})"
    def against(keep, metrics=METRICS):
        cs, rng = [c for k, c in cells.items() if keep(k)], random.Random(1)
        return [[m, *(show(compare(cs, a, b, f, rng)) for a, b in (("off", "disabled"), ("full", "disabled"), ("full", "off")))] for m, f in metrics.items()]
    print(f"{len(rows)} runs, ${sum(r['cost'] for r in rows):.2f}, {len(timed_out)} timed out\n")
    print("### All runs\n")
    table(["", "off / disabled", "full / disabled", "full / off"], against(lambda k: True))
    print("### Cost by part\n")
    parts = [(i, v) for i in (0, 1, 2) for v in dict.fromkeys(k[i] for k in sorted(cells))]
    table(["", "off / disabled", "full / disabled", "full / off"],
          [[v, *against(lambda k: k[i] == v, {"cost": METRICS["cost"]})[0][1:]] for i, v in parts])
    print("### Passed\n")
    table(["", *ARMS], [[v, *(f"{sum(ok(r) for r in x)}/{len(x)}" for a in ARMS for x in [[r for r in rows if r["arm"] == a and (v == "all" or v in (r["task"], r["model"], r["effort"]))]])]
                        for v in ["all", *(v for _, v in parts)]])
    print("### Each cell: mean cost (lowest to highest), passed\n")
    table(["task", "model", "effort", *ARMS], [[*k, *(f"${st.fmean(x):.2f} ({min(x):.2f} to {max(x):.2f}) {sum(map(ok, c[a]))}/{len(x)}" if (x := [r["cost"] for r in c[a]]) else "-" for a in ARMS)]
                                               for k, c in sorted(cells.items())])
    print("### What failed\n")
    for r in rows:
        if not ok(r): print("-", r["task"], r["model"], r["effort"], r["arm"], r["rep"], (r["hidden_failed"] + r["own_failed"] + r["old_failed"])[:4])
