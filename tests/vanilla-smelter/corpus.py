"""Match fresh final-furnaces.mjs runs against saved MIS Java server traces."""
from pathlib import Path
import json
import re


root = Path(__file__).resolve().parents[2]
out = root / "test-output"
mis = root.parent / "Lens-Tests/MIS"


def read(path):
    return json.loads(path.read_text(encoding="utf8"))


def rows(path):
    with path.open(encoding="utf8") as f:
        for line in f:
            yield line.rstrip("\r\n").split("\t")


def above(pos):
    x, y, z = map(int, pos.split(","))
    return f"{x},{y+1},{z}"


def compare(lens, version):
    key = lens["key"]
    plan = read(mis / "projections" / (key + ".json"))
    # Older clients need a text-component conversion for some decorations.
    if version == "1.21.4" and plan["version"] > 4189:
        key += "Text"
        plan = read(mis / "projections" / (key + ".json"))
    for prop in ("ticks", "n", "mode", "rawSHA"):
        assert plan[prop] == lens[prop], (key, version, prop)
    trial = read(mis / "cross" / f"ClockAMFurn-{key}-{version}.json")
    assert trial["ticks"] == lens["ticks"] and trial["version"] == version
    folder = mis / "cross" / trial["dir"]
    log = (folder / "server.log").read_text(encoding="utf8", errors="replace")
    assert f"Lab Minecraft {version} " in log and f"MEASURED {lens['ticks']}" in log
    for ext in ("txt", "nbt"):
        src = mis / "projections" / f"{key}.{ext}"
        assert src.read_bytes() == (folder / f"inputs.{ext}").read_bytes(), (key, ext)
    layout = {}
    for row in (folder / "inputs.txt").read_text(encoding="utf8").splitlines():
        if row.startswith("b "):
            fields = row.split()
            layout[",".join(fields[1:4])] = fields[4]
    ovens = {p for p, state in layout.items()
             if state.startswith("minecraft:furnace[")
             and layout.get(above(p), "").startswith("minecraft:hopper[")}
    assert len(ovens) == lens["n"]
    lit = [[int(t), p] for t, p, state in rows(folder / "changes.tsv")
           if p in ovens and "lit=true" in state]
    assert sorted(lit) == sorted(lens["ignition"]), (key, version, "ignition")
    production = {}
    for t, p, items in rows(folder / "inventory.tsv"):
        if p not in ovens:
            continue
        match = re.search(r"\b2:([a-z_]+)\*(\d+)", items)
        if match:
            assert int(match[2]) == 1
            production.setdefault(p, [int(t), p, match[1]])
    assert sorted(production.values()) == sorted(lens["production"]), (key, version, "products")


def run():
    release = read(root / "package.json")["version"]
    files = sorted(out.glob(f"Furn[0-9]*-{release}.json"))
    assert len(files) == 26, "Run tests/final-furnaces.mjs first"
    machines = set()
    count = 0
    for path in files:
        lens = read(path)
        assert lens["lensVersion"] == release and lens["finalFlow"]["limited"] == 0
        for v in ("1.21.4", "26.4"):
            compare(lens, v)
        machines.add(lens["name"])
        count += len(lens["production"])
        print(lens["key"], len(lens["production"]))
    assert len(machines) == 6
    print(f"{len(files)} cases, {len(machines)} machines, {count} products per Java version")


if __name__ == "__main__":
    run()
