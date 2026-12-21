from pathlib import Path
import sys
import shutil
import json
sys.dont_write_bytecode=True
suite = Path(__file__).resolve().parent
dest = suite.parents[1] / 'test-output' / 'stone'
sys.path.insert(0, str(suite.parents[2] / 'Lens-Tests' / 'Parity'))
import run

continuous = '--continuous' in sys.argv
plan = dest/'vertical.json'
if continuous:
    data = dict(json.loads(plan.read_text(encoding='utf8')), ticks=4900, window=300)
    plan = dest/'continuous.json'
    plan.write_text(json.dumps(data), encoding='utf8')

for v in [arg for arg in sys.argv[1:] if not arg.startswith('--')] or ['26.4','1.21.4']:
    source = (suite/'Vertical.java').read_text(encoding='utf8')
    if v=='1.21.4':
        source=source.replace('"onDestroyed"','"f"')
        source=source.replace('w.setBlock(at,state,Block.UPDATE_SKIP_ALL_SIDEEFFECTS);',
            'var c=w.getChunkAt(at); c.getSection(c.getSectionIndex(at.getY())).setBlockState(at.getX()&15,at.getY()&15,at.getZ()&15,state);')
    result=run.run(v,source,plan)
    prefix = v+'-continuous-' if continuous else v+'-'
    for name in (['vertical','craters'] if continuous else ['vertical','bodies','craters']):
        src=run.H/result['folder']/(name+'.tsv')
        shutil.copyfile(src,dest/(prefix+name+'.tsv'))
