"""Local parity harness. Run from Redstone-Lens after bench.mjs writes the machine plan."""
from pathlib import Path
import sys
import shutil
sys.dont_write_bytecode = True
suite = Path(__file__).resolve().parent
dest = suite.parents[1] / 'test-output' / 'stone'
sys.path.insert(0, str(suite.parents[2] / 'Lens-Tests' / 'Parity'))
import run

for version in [a for a in sys.argv[1:] if not a.startswith('--')] or ['1.21.4', '26.4']:
    for scenario, names in [('Channels', ['channels']), ('Experiment', ['trace', 'timing'])]:
        if '--channels' in sys.argv and scenario != 'Channels':
            continue
        if '--machine' in sys.argv and scenario != 'Experiment':
            continue
        result = run.run(version, (suite / (scenario + '.java')).read_text(encoding='utf8'), dest / 'plan.json')
        for name in names:
            src = run.H / result['folder'] / (name + '.tsv')
            shutil.copyfile(src, dest / (version + '-' + name + '.tsv'))
        if scenario == 'Experiment':
            print((dest / (version + '-timing.tsv')).read_text())
