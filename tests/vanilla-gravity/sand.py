"""Record the one-source and two-source sand cannon in isolated Java worlds."""
from pathlib import Path
import shutil
import subprocess
import sys

sys.dont_write_bytecode = True
suite = Path(__file__).resolve().parent
root = suite.parents[1]
out = root / "test-output" / "sand"
sys.path.insert(0, str(root.parent / "Lens-Tests" / "Parity"))
import run

subprocess.run(["node", "--experimental-strip-types", str(suite / "sand.mjs"), "--plan"],
               cwd=root, check=True)
for version in ("26.4", "1.21.4"):
    source = (suite / "Sand.java").read_text(encoding="utf8")
    if version == "1.21.4":
        source = source.replace('"onDestroyed"', '"f"')
        source = source.replace("w.setBlock(at,state,Block.UPDATE_SKIP_ALL_SIDEEFFECTS);",
            """var chunk=w.getChunkAt(at);
      chunk.getSection(chunk.getSectionIndex(at.getY())).setBlockState(
          at.getX()&15,at.getY()&15,at.getZ()&15,state);""")
    info = run.run(version, source, out / "plan.json")
    shutil.copyfile(run.H / info["folder"] / "sand.tsv", out / f"{version}-sand.tsv")
