// Shared, self-contained cases for the dual-server run and Lens replay.
export function contactCases() {
  const parts = [],
    labels = []
  const put = (id, x, y, z, state = {}, nbt) =>
    parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state, nbt })
  const body = (name, id, x, y, z, vx = 0) => {
    labels.push(name)
    parts.push({
      kind: 'entity',
      id: 'minecraft:' + id,
      pos: [x, y, z],
      nbt: {
        Motion: [vx, 0, 0],
        ...(id === 'item' ? { Item: { id: 'minecraft:gold_ingot', count: 1 } } : {}),
      },
    })
  }
  const floor = (x, z, n, id = 'stone') => {
    for (let a = x; a < x + n; a++) put(id, a, 5, z)
  }
  const drive = (x, z, type = 'sticky_piston') => {
    put('lever', x - 1, 6, z, { face: 'floor', powered: 'false', facing: 'east' })
    put(type, x, 6, z, { facing: 'east', extended: 'false' })
  }
  const stock = ['chest', 'hopper', 'furnace', 'crafter', 'shulker_box', 'composter', 'stone']
  for (const [i, id] of stock.entries()) {
    const z = 2 + i * 3
    floor(18, z, 6)
    drive(19, z)
    put(
      id,
      20,
      6,
      z,
      id === 'hopper'
        ? { enabled: 'true', facing: 'down' }
        : id === 'composter'
          ? { level: '3' }
          : {},
      i < 5 ? { Items: [] } : undefined,
    )
  }
  for (const [i, material] of [
    'stone',
    'slime_block',
    'honey_block',
    'stone',
    'stone',
    'honey_block',
    'stone',
    'stone',
    'stone',
    'slime_block',
    'honey_block',
    'stone',
    'stone',
  ].entries()) {
    const z = 2 + i * 3
    floor(2, z, 13, 'light_blue_glazed_terracotta')
    drive(3, z)
    if (i === 12) {
      put('stone', 4, 6, z)
      put('stone', 5, 6, z)
      put('stone', 6, 6, z)
      continue
    }
    if (i !== 6) put(material, 4, 6, z)
    if (i === 3) put('obsidian', 6, 6, z)
    if (i === 8) put('oak_pressure_plate', 6, 6, z, { powered: 'false' })
    const [id, x, y, vx] = [
      ['item', 5.25, 6],
      ['item', 5.25, 6],
      ['item', 4.5, 6.9375],
      ['item', 5.25, 6],
      ['armor_stand', 5.5, 6],
      ['item', 5.25, 6],
      ['item', 4.25, 6],
      ['item', 5.3, 6, 0.1],
      ['item', 5.25, 6],
      ['armor_stand', 5.5, 6],
      ['armor_stand', 4.5, 6.9375],
      ['minecart', 5.5, 6],
    ][i]
    body('push' + z, id, x, y, z + 0.5, vx)
  }
  for (const [i, variant] of ['leave', 'reverse', 'enter', 'arrive', 'stone', 'oak'].entries()) {
    const z = 2 + i * 3
    floor(32, z, 13)
    put(
      i === 4
        ? 'stone_pressure_plate'
        : i === 5
          ? 'oak_pressure_plate'
          : 'light_weighted_pressure_plate',
      36,
      6,
      z,
      i >= 4 ? { powered: 'false' } : { power: '0' },
    )
    const parked = () => body(variant + '-parked', 'item', 36.25, 6, z + 0.35)
    if (i === 0 || i === 2) parked()
    if (i < 4) body(variant + '-moving', 'item', i < 2 ? 36.9 : 35.8, 6, z + 0.65, 0.5)
    if (i === 1 || i === 3) parked()
    if (i >= 4) body(variant + '-stand', 'armor_stand', 36.5, 6, z + 0.5)
  }
  for (const [i, kind] of ['headon', 'rear', 'close', 'overlap'].entries()) {
    const z = 22 + i * 3
    floor(29, z, 17)
    for (let x = 29; x < 46; x++) put('rail', x, 6, z, { shape: 'east_west', waterlogged: 'false' })
    body(kind + '-a', 'minecart', 36.5, 6.0625, z + 0.5, i < 2 ? 0.25 : 0)
    body(
      kind + '-b',
      'minecart',
      36.5 + [1.6, 1.6, 1, 0.8][i],
      6.0625,
      z + 0.5,
      i === 0 ? -0.25 : 0,
    )
  }
  for (const z of [23, 26]) {
    floor(18, z, 7)
    drive(19, z, 'piston')
    put('stone', 20, 6, z)
    put(z === 23 ? 'shulker_box' : 'chest', 21, 6, z, {}, { Items: [] })
  }
  for (const [i, dx] of [0.35, 0.8].entries()) {
    const z = 32 + 3 * i
    floor(19, z, 9)
    body('stand' + i + 'a', 'armor_stand', 22.5, 6, z + 0.5)
    body('stand' + i + 'b', 'armor_stand', 22.5 + dx, 6, z + 0.5)
  }
  for (const [i, direction] of [1, -1].entries()) {
    const z = 35 + i * 3
    floor(30, z, 15)
    for (let x = 30; x < 45; x++) put('rail', x, 6, z, { shape: 'east_west', waterlogged: 'false' })
    const a = () => body('cartWithStand' + i, 'minecart', 34.5, 6.0625, z + 0.5, 0.25)
    if (direction > 0) a()
    body('standWithCart' + i, 'armor_stand', 35.5, 6, z + 0.5)
    if (direction < 0) a()
  }
  for (const x of [4, 10, 14, 15]) {
    put('stone', x, 5, 42)
    put('lever', x, 6, 42, { face: 'floor', facing: 'north', powered: 'false' })
    put('piston', x, 6, 43, { facing: 'up', extended: 'false' })
  }
  body('lift', 'armor_stand', 4.5, 7, 43.5)
  put('slime_block', 10, 7, 43)
  body('jump', 'item', 10.5, 8, 43.5)
  body('two-heads', 'item', 15, 7, 43.5)
  return { parts, labels, max: [46, 15, 44], name: '活塞、压力板和矿车接触顺序' }
}

// Match the order of the lever inputs on the reference servers, even though
// Litematica stores blocks in a different order.
export function contactRecord(cells) {
  const index = (pos) => cells.findIndex((c) => c.pos.join() === pos.join())
  const controls = contactCases().parts.filter((p) => p.id === 'minecraft:lever')
  return {
    tick: 2,
    cursor: 1,
    end: 24,
    speed: 2,
    origin: [0, 0, 0],
    physics: true,
    transport: true,
    daylight: false,
    refreshOnLoad: false,
    throwChoice: 'auto',
    initialChunks: {},
    scopeOpen: true,
    actions: [0, 4].flatMap((tick) =>
      controls.map((p) => ({
        tick,
        type: 'input',
        control: 'toggle',
        value: 0,
        index: index(p.pos),
      })),
    ),
    probes: [
      [36, 6, 2],
      [36, 6, 5],
      [36, 6, 8],
      [36, 6, 11],
      [6, 6, 26],
      [3, 6, 38],
    ].map((p, slot) => ({ slot, index: index(p), trigger: 'off', target: 0 })),
  }
}
