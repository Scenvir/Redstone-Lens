"""Run fresh isolated servers using the local Parity adapter, never a user's save."""
from pathlib import Path
import json
import shutil
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root.parent / "Lens-Tests/Parity"))
from run import run, H

out = root / "test-output/smelter"
fixture = json.loads((out / "plan.json").read_text(encoding="utf8"))
mode = sys.argv[1]
assert mode in ("trace", "controlled", "bench")
fixture["trace"] = mode != "bench"
if mode == "controlled":
    launch = json.loads((out / "launches.json").read_text())
    assert launch["hash"] == fixture["hash"] and len(launch["launches"]) == 25920
    assert all(len(v) == 7 for v in launch["launches"])
    fixture["launches"] = launch["launches"]
source = Path(__file__).with_name("Experiment.java").read_text(encoding="utf8")
plan = out / (mode + ".json")
plan.write_text(json.dumps(fixture), encoding="utf8")
for version in sys.argv[2:] or ["26.4", "1.21.4"]:
    assert version in ("26.4", "1.21.4")
    code = source
    if version == "1.21.4":
        code = code.replace("getCompoundOrEmpty", "getCompound").replace("plan.version,5136", "plan.version,4189")
        code = code.replace("net.minecraft.world.level.storage.TagValueInput.create(net.minecraft.util.ProblemReporter.DISCARDING,w.registryAccess(),tag)", "tag,w.registryAccess()")
    info = run(version, code, plan)
    directory = H / info["folder"]
    info.update(hash=fixture["hash"], ticks=fixture["ticks"], elapsed=json.loads((directory / "elapsed.txt").read_text()))
    print(version, info, flush=True)
    prefix = version if mode == "trace" else version + "-" + mode
    for name in ["ovens.tsv"] + (["carpets.tsv"] if fixture["trace"] else []):
        shutil.copyfile(directory / name, out / (prefix + "-" + name))
    (out / (version + "-" + mode + ".json")).write_text(json.dumps(info), encoding="utf8")
