"""Run via the local isolated dual-version vanilla server harness."""
from pathlib import Path
import shutil
import subprocess
import sys

suite = Path(__file__).resolve().parent
root = suite.parents[1]
out = root / "test-output" / "concrete"
sys.dont_write_bytecode = True
sys.path.insert(0, str(root.parent / "Lens-Tests" / "Parity"))
import run

subprocess.run(["node", "--experimental-strip-types", str(suite / "verify.mjs"), "--plan"],
               cwd=root, check=True)
for version in [v for v in sys.argv[1:] if not v.startswith("--")] or ["1.21.4", "26.4"]:
    for name, outputs in [("Contact", ["wet", "contact", "sweep"]), ("Experiment", ["concrete", "perf"])]:
        if "--contact" in sys.argv and name != "Contact":
            continue
        info = run.run(version, (suite / f"{name}.java").read_text(encoding="utf8"), out / "plan.json")
        for kind in outputs:
            shutil.copyfile(run.H / info["folder"] / (kind + ".tsv"), out / f"{version}-{kind}.tsv")
