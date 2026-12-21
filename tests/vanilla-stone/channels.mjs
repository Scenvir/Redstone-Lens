import { Circuit } from '../../src/simulator.ts'

// The channel is sealed at the two ends, both sides and top/bottom.
// Only the center two rows vary. Place stationary supports before fluids.
const lava = 'lava[level=0]',
  water = 'water[level=0]'
const cases = [
  ['horizontal lava', [[0, 0, lava]]],
  [
    'lava above water',
    [
      [1, 0, 'glass'],
      [0, 0, water],
      [0, 1, lava],
    ],
  ],
  [
    'flowing water beside a lava source',
    [
      [0, 0, lava],
      [2, 0, water],
    ],
  ],
  [
    'basalt below a horizontal flow',
    [
      [1, -1, 'soul_soil'],
      [2, 0, 'blue_ice'],
      [0, 0, lava],
    ],
  ],
  [
    'cobblestone beside the closed side of wet stairs',
    [
      [2, 0, 'oak_stairs[facing=west,half=bottom,shape=straight,waterlogged=true]'],
      [0, 0, lava],
    ],
  ],
  [
    'water beside a lava source',
    [
      [1, 0, water],
      [0, 0, lava],
    ],
  ],
  [
    'water beside blue ice',
    [
      [2, 0, 'blue_ice'],
      [0, 0, water],
    ],
  ],
  ['lava waterfall', [[0, 1, lava]]],
  [
    'water flows under lava',
    [
      [1, 0, water],
      [0, 1, lava],
    ],
  ],
  [
    'source lava above a waterlogged slab',
    [
      [0, 0, 'oak_slab[type=top,waterlogged=true]'],
      [0, 1, lava],
    ],
  ],
  [
    'blue ice directly at the source above soul soil',
    [
      [0, -1, 'soul_soil'],
      [1, 0, 'blue_ice'],
      [0, 0, lava],
    ],
  ],
  [
    'water directly above lava',
    [
      [0, 1, water],
      [0, 0, lava],
    ],
  ],
  [
    'lava destroys redstone',
    [
      [1, 0, 'redstone_wire[east=none,north=none,power=0,south=none,west=none]'],
      [0, 0, lava],
    ],
  ],
  [
    'flow meets falling lava',
    [
      [4, 0, water],
      [0, 1, lava],
    ],
  ],
]
export const steps = 155
export const channels = cases.map(([name, items]) => {
  const cells = []
  const place = (x, y, z, spec) => cells.push({ pos: [x, y, z], spec: 'minecraft:' + spec })
  for (let x = -1; x <= 7; x++)
    for (let y = -1; y <= 2; y++)
      for (let z = -1; z <= 1; z++) {
        if (z === 0 && items.some(([a, b]) => a === x && b === y)) continue
        if (z !== 0 || x < 0 || x === 7 || y < 0 || y > 0) place(x, y, z, 'glass')
      }
  for (const [x, y, spec] of items) place(x, y, 0, spec)
  return { name, cells }
})

export function channelCells({ cells }) {
  return cells.map(({ pos, spec }) => {
    const [id, raw] = spec.slice(10).split('[')
    const state = raw
      ? Object.fromEntries(
          raw
            .slice(0, -1)
            .split(',')
            .map((s) => s.split('=')),
        )
      : {}
    return { id, pos, state }
  })
}

export function traceChannels(version) {
  const sims = channels.map(
    (c) =>
      new Circuit(channelCells(c), [], {
        dataVersion: version,
        waterFlow: { min: [-1, -1, -1], max: [7, 2, 1] },
      }),
  )
  const previous = new Map()
  const result = []
  for (let t = 0; t <= steps; t++) {
    for (const [k, s] of sims.entries()) {
      if (t) s.step()
      for (let x = 0; x <= 6; x++)
        for (let y = 0; y <= 1; y++) {
          const c = s.cells[s.blockIndex([x, y, 0])]
          const text = c
            ? c.id + (['water', 'lava'].includes(c.id) ? ' ' + c.state.level : '')
            : 'air'
          const key = [k, x, y].join(' ')
          if (text !== (previous.get(key) ?? 'air')) result.push([t, key, text].join(' '))
          previous.set(key, text)
        }
    }
  }
  return result
}
