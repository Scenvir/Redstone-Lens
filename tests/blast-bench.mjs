import { Circuit } from '../src/simulator.ts'
function scene(n) {
  const cells = []
  for (let i = 0; i < n; i++) {
    const d = i * 14
    cells.push(
      { id: 'lever', pos: [d - 1, 0, 0], state: { powered: 'false' } },
      { id: 'tnt', pos: [d, 0, 0], state: {} },
    )
    for (let x = -5; x <= 5; x++)
      for (let y = -4; y <= -1; y++)
        for (let z = -5; z <= 5; z++) cells.push({ id: 'dirt', pos: [d + x, y, z], state: {} })
  }
  return cells
}
for (const n of [1, 10, 50, 100]) {
  const cells = scene(n),
    samples = [],
    counts = [],
    drops = [],
    limits = []
  for (let r = -3; r < (n < 20 ? 18 : 9); r++) {
    const s = new Circuit(cells, [], { explosions: true, seed: r + 10 })
    for (let i = 0; i < n; i++) s.input(i * 486, 'toggle')
    s.step(79)
    s.frame()
    const begin = performance.now()
    s.step()
    const f = s.frame()
    const dt = performance.now() - begin
    if (f.blasts?.count !== n) throw Error('count ' + f.blasts?.count)
    if (r >= 0) {
      samples.push(dt)
      counts.push(f.blasts.destroyed)
      drops.push(f.capacity.moving)
      limits.push(f.reviews?.find((r) => r.kind === 'dropLimit')?.count ?? 0)
    }
  }
  samples.sort((a, b) => a - b)
  console.log({
    n,
    ms: samples.map((x) => +x.toFixed(2)),
    median: (samples[(samples.length - 1) >> 1] + samples[samples.length >> 1]) / 2,
    maxDrops: Math.max(...drops),
    maxSkippedStacks: Math.max(...limits),
    avgBlocks: counts.reduce((a, b) => a + b, 0) / counts.length,
  })
}

// One submerged driver and a crowded ring of primed TNT. A row of slabs
// partially shields the eastern side. Include movement and frame collection.
for (const n of [0, 10, 100, 500]) {
  const cells = [
    { id: 'tnt', pos: [12, 0, 0], state: {} },
    { id: 'water', pos: [0, 0, 0], state: { level: '0' } },
    { id: 'obsidian', pos: [0, -1, 0], state: {} },
  ]
  for (let z = -2; z <= 2; z++)
    cells.push({ id: 'oak_slab', pos: [2, 0, z], state: { type: 'bottom' } })
  const samples = []
  let pushed
  for (let r = -8; r < 25; r++) {
    const s = new Circuit(cells, [], { explosions: true, seed: 0 })
    s.world.prime([0, 0, 0])
    s.world.launch(-1, [0, 0, 0])
    s.world.bodies.get(-1).fuse = 1
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n
      s.world.prime([5 * Math.cos(a), 1, 5 * Math.sin(a)])
    }
    s.frame()
    const begin = performance.now()
    s.step()
    const f = s.frame()
    const elapsed = performance.now() - begin
    if (f.blasts?.count !== 1 || f.blasts.destroyed || (n && !f.blasts.pushed))
      throw Error('invalid submerged shot')
    pushed = f.blasts.pushed
    if (r >= 0) samples.push(elapsed)
  }
  samples.sort((a, b) => a - b)
  console.log({ nearby: n, pushed, medianMs: +samples[12].toFixed(3) })
}
