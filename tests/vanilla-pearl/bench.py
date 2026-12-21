"""Generate fresh, versioned timings for local QQDT1794 trials after bench.mjs --prepare."""
from pathlib import Path
import json
import os
import shutil
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root.parent / 'Lens-Tests/Parity'))
from run import run, H, mc

output = root / 'test-output/pearl-bench'
if '--dense' in sys.argv:
    output.mkdir(parents=True, exist_ok=True)
    source = Path(__file__).with_name('Dense.java').read_text(encoding='utf8')
    for version in ('26.4', '1.21.4'):
        if version == '1.21.4':
            # javac 21 needs javax.annotation.Nullable when subclassing PrimedTnt.
            annotations = mc / 'libraries/com/google/code/findbugs/jsr305/3.0.2/jsr305-3.0.2.jar'
            if annotations.is_file():
                opts = os.environ.get('JDK_JAVAC_OPTIONS', '')
                os.environ['JDK_JAVAC_OPTIONS'] = (
                    f'{opts} --module-path "{annotations.as_posix()}" --add-modules ALL-MODULE-PATH'.strip()
                )
        info = run(version, source, None)
        stats = H / info['folder'] / 'dense.tsv'
        rows = stats.read_text().splitlines()[1:]
        assert len(rows) == 8
        for row in rows:
            n, arrangement, checks, hit, moved = row.split()
            assert hit == '0' and moved == n
            expected = int(n) * (int(n) - 1) if arrangement == 'overlap' else 0
            assert int(checks) == expected, (version, row)
        shutil.copyfile(stats, output / (version + '-dense.tsv'))
        print(version, rows[-2:])
    sys.exit(0)

source = Path(__file__).with_name('Bench.java').read_text(encoding='utf8')
trace = '--trace' in sys.argv
filters = [arg for arg in sys.argv[1:] if arg != '--trace']
for n in (14,100,400):
    plan = output / f'{n}-plan.json'
    fixture = json.loads(plan.read_text(encoding='utf8'))
    assert fixture['n'] == n
    if trace:
        plan = output / f'{n}-trace-plan.json'
        plan.write_text(json.dumps(dict(fixture, trace=True)), encoding='utf8')
    for version in ('26.4','1.21.4'):
        if filters and f'{n}/{version}' not in filters:
            continue
        code = source
        if version == '1.21.4':
            code = code.replace('projectile.throwableitemprojectile.', 'projectile.').replace(
                'w.setBlock(pos,value,Block.UPDATE_SKIP_ALL_SIDEEFFECTS);',
                '''var chunk=w.getChunkAt(pos);
    chunk.getSection(chunk.getSectionIndex(pos.getY())).setBlockState(
        pos.getX()&15,pos.getY()&15,pos.getZ()&15,value);''')
        info = run(version,code,plan)
        if trace:
            name = f'{n}-{version}-trace'
            shutil.copyfile(H/info['folder']/'trajectories.tsv',output/(name+'.tsv'))
            (output / (name+'.json')).write_text(json.dumps(dict(info,hash=fixture['hash'])))
            continue
        samples = []
        for row in (H/info['folder']/'perf.tsv').read_text().splitlines():
            dt, burst, count, x, y, z, removed, vx, vy, vz = row.split()
            assert int(count)==n and (removed=='true')==(n!=14)
            samples.append(dict(elapsed=int(dt)/1e6,blast=int(burst)/1e6,count=int(count),
                pos=list(map(float,[x,y,z])),removed=removed=='true',velocity=list(map(float,[vx,vy,vz]))))
        assert len(samples)==16
        info.update(samples=samples,hash=fixture['hash'])
        (output / f'{n}-{version}.json').write_text(json.dumps(info,indent=2))
        print(n, version, [round(s['elapsed'],1) for s in samples[-8:]],flush=True)
