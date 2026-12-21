"""Compare all in-furnace events. Keep random fuel replacement timing visible."""
import collections
from hashlib import sha256
from pathlib import Path
import json
import statistics
import sys

out = Path(__file__).resolve().parents[2] / "test-output/smelter"
versions = ["1.21.4", "26.4"]
fixture = json.loads((out / "plan.json").read_text())
n, ticks = fixture["n"], fixture["ticks"]


def rows(tag):
    return (out / f"{tag}.tsv").read_text().splitlines()


def meta(tag):
    data = json.loads((out / f"{tag}.json").read_text())
    assert data["hash"] == fixture["hash"] and data["ticks"] == ticks
    return data


def changes(tag, mode="trace"):
    meta(tag + "-" + mode)
    ovens = collections.defaultdict(list)
    prefix = tag if mode == "trace" else tag + "-" + mode
    for row in rows(prefix + "-ovens"):
        t, pos, lit, items = row.split("\t")
        ovens[pos].append((int(t), lit, items))
    assert len(ovens) == n
    return ovens


def product(row):
    return next((it[2:] for it in row[2].split() if it.startswith("2:")), None)


def refilled(previous, current):
    # Preserve the input and output slots and the exact type of carpet.
    stack = next(it for it in previous[2].split() if it.startswith("1:"))
    kind, count = stack.split("*")
    return (current[1] == previous[1] and kind.endswith("_carpet") and
            current[2] == previous[2].replace(stack, kind + "*" + str(int(count) + 1)))


def compare(tag, expected, actual):
    assert expected.keys() == actual.keys()
    refill = []
    for p, a in expected.items():
        b = actual[p]
        assert len(a) == len(b), (tag, p, a, b)
        for i, (left, right) in enumerate(zip(a, b)):
            if left == right:
                continue
            # Same stack, increment, oven state, surrounding events and output.
            # Only the arrival tick of a replacement carpet may vary.
            assert i > 0 and left[1:] == right[1:], (tag, p, left, right)
            assert refilled(a[i-1], left), (tag, p, left, right)
            refill.append([p, left[0], right[0]])
    return dict(compared=sum(map(len, expected.values())), refillTimes=refill,
                maxRefillOffset=max([abs(a-b) for _,a,b in refill] or [0]))


def run():
    baseline = changes("lens")
    outputs = []
    for pos, history in baseline.items():
        # A finished product may remain in the slot when the flame goes out.
        products = [row for i, row in enumerate(history)
                    if product(row) and (not i or not product(history[i-1]))]
        assert len(products) == 1 and not product(history[-1]), (pos, history)
        assert all(product(row) in (None, product(products[0])) for row in history), pos
        outputs.extend(products)
    assert collections.Counter(map(product, outputs)) == {"glass*1":576, "stone*1":576, "charcoal*1":576}
    assert min(row[0] for row in outputs) == 460 and max(row[0] for row in outputs) == 753
    carpets = rows("lens-carpets")
    assert len(carpets) == 25920
    traces = {v: changes(v) for v in versions}
    report = {"hash": fixture["hash"], "ticks": ticks, "carpets": len(carpets),
              "products": len(outputs), "peak": meta("lens-trace")["peak"]}
    for v in versions:
        assert rows(v + "-carpets") == carpets, v
        report[v] = compare(v, baseline, traces[v])
    report["betweenVersions"] = compare("java", traces[versions[0]], traces[versions[1]])
    if "--controlled" in sys.argv:
        launches = (out / "launches.json").read_bytes()
        vectors = json.loads(launches)["launches"]
        assert len(vectors) == len(carpets) and all(len(a) == 7 for a in vectors)
        report["launchSHA256"] = sha256(launches).hexdigest()
        for v in versions:
            tag = v + "-controlled"
            folder = out.parents[2] / "Lens-Tests/Parity" / meta(tag)["folder"]
            assert json.loads((folder / "plan.json").read_text())["launches"] == vectors, tag
            assert rows(tag + "-carpets") == carpets, tag
            report[tag] = compare(tag, baseline, changes(v, "controlled"))
            assert not report[tag]["refillTimes"], (tag, report[tag])
    if "--bench" in sys.argv or "--dist" in sys.argv:
        times = {}
        for tag in ["dist" if "--dist" in sys.argv else "lens", *versions]:
            ms = meta(tag + "-bench")["elapsed"]
            assert len(ms) == 5 and all(t > 0 for t in ms)
            # The timed runs use a single load check at 600 gt. Check final
            # oven states here to catch inactive or incorrectly reset copies.
            snapshots = rows(tag + "-bench-ovens")
            assert len(snapshots) == n*len(ms), (tag, len(snapshots))
            for i in range(0, len(snapshots), n):
                final = {}
                for row in snapshots[i:i+n]:
                    t, pos, lit, values = row.split("\t")
                    assert int(t) == ticks
                    final[pos] = (lit, values)
                assert final == {p: hist[-1][1:] for p,hist in baseline.items()}, tag
            times[tag] = dict(ms=ms, medianLast3=statistics.median(ms[-3:]))
        report["bench"] = times
    print(json.dumps(report, indent=2))
    (out / "comparison.json").write_text(json.dumps(report, indent=2))


if __name__ == "__main__":
    run()
