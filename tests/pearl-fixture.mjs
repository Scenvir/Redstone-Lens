import { fixture } from './fixtures.mjs'
function rig(n, version) {
  const parts = []
  function put(id, x, y, z, state = {}) {
    parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state })
  }
  for (let x = 0; x < 8; x++)
    for (let z = 0; z <= 8; z++) put(x === 4 && z === 4 ? 'soul_sand' : 'obsidian', x, 0, z)
  for (let y = 1; y <= n + 1; y++) {
    put('obsidian', 1, y, 4)
    put('obsidian', 2, y, 3)
    put('obsidian', 2, y, 5)
    if (y === 1) {
      put('water', 2, 1, 4, { level: '0' })
      put('stone_slab', 3, 1, 4, { type: 'bottom', waterlogged: 'false' })
    } else {
      put('tnt', 2, y, 4, { unstable: 'false' })
      put('lever', 0, y, 4, { powered: 'false', facing: 'west', face: 'wall' })
    }
  }
  put('bubble_column', 4, 1, 4, { drag: 'false' })
  parts.push({
    kind: 'entity',
    id: 'minecraft:ender_pearl',
    pos: [4.5, 1.5, 4.5],
    nbt: { Motion: [0, 0, 0] },
  })
  // Cosmetic full-cube substitutions outside blast range mark distance and the bullseye.
  for (let x = 8; x <= 54; x++)
    if (x !== 50) put(x % 5 === 0 ? 'blue_concrete' : 'quartz_block', x, 0, 4)
  for (let y = 0; y <= 30; y++)
    for (let z = 1; z <= 7; z++) {
      const ring = Math.max(Math.abs(y - 15), Math.abs(z - 4))
      put(
        ['target', 'red_concrete', 'white_concrete', 'red_concrete'][ring] ??
          'light_gray_stained_glass',
        50,
        y,
        z,
      )
    }
  return fixture({ version, name: 'Pearl-Cannon', parts, max: [55, 32, 8] })
}
export async function shot(Lens, seed = 0, version = 5136) {
  const n = 8
  const file = rig(n, version)
  const s = await Lens.from(file.buffer, { name: file.name, explosions: true, seed })
  for (let y = 2; y <= n + 1; y++) s.at(0, y, 4).toggle()
  return { s, file }
}
