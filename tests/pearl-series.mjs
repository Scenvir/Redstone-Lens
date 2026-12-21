// Generate a portable shot log using the offline build. Unit tests check
// the same shots against the independent per-version observations.
import { Lens } from '../dist/lens.mjs'
import { shot } from './pearl-fixture.mjs'
import { writeFileSync } from 'node:fs'

const lines = [
  'version,seed,boosts,vxBefore,vyBefore,vzBefore,vx80,vy80,vz80,gt,result,x,y,z,blockX,blockY,blockZ',
]
for (const [v, n] of [
  ['1.21.4', 4189],
  ['26.4', 5136],
]) {
  let centers = 0,
    wall = 0
  for (let seed = 0; seed < 128; seed++) {
    const { s } = await shot(Lens, seed, n)
    s.step(80)
    const velocity = s.entities()[0].velocity
    s.runUntil((r) => {
      const b = r.entities()[0],
        [x, y, z] = b.pos
      return b.state === 'hit' || x < 0 || x > 55 || z < 0 || z > 9 || y < -4
    }, 520)
    const b = s.entities()[0],
      p = b.pearl
    const [x, y, z] = p.hitBlock ?? []
    const result =
      x === 50 && y === 15 && z === 4
        ? 'center'
        : x === 50
          ? 'wall'
          : p.hitBlock
            ? 'other'
            : s.tick === 600
              ? 'timeout'
              : 'exit'
    if (result === 'center') centers++
    if (x === 50) wall++
    lines.push(
      [v, seed, p.boosts, ...p.beforeBoost, ...velocity, s.tick, result, ...b.pos, x, y, z].join(
        ',',
      ),
    )
  }
  console.log(v, '128 shots, wall including center', wall, 'center', centers)
}
writeFileSync('dist/Pearl-Cannon-Seeds.csv', lines.join('\r\n') + '\r\n')
