import { gzipSync } from 'node:zlib'

// Two adjacent slime blocks make a small door. Optionally move an item
// outside the opening to check that the scanner catches inventory drift.
export function doorBench(stock = false) {
  const parts = []
  function put(x, y, z, id, state = {}, nbt) {
    parts.push({ id: 'minecraft:' + id, kind: 'block', pos: [x, y, z], state, nbt })
  }
  put(0, 0, 0, 'stone')
  put(0, 1, 0, 'lever', { face: 'floor', facing: 'east', powered: 'false' })
  put(1, 1, 0, 'sticky_piston', { facing: 'east', extended: 'false' })
  for (const z of [0, 1]) put(2, 1, z, 'slime_block')

  if (stock) {
    put(
      0,
      1,
      1,
      'dropper',
      { facing: 'south', triggered: 'false' },
      { Items: [{ id: 'minecraft:diamond', Slot: 0, count: 5 }] },
    )
    put(0, 1, 2, 'barrel', { facing: 'up', open: 'false' }, { Items: [] })
  }
  return fixture({ name: '小门', parts, max: [5, 3, 2] }).buffer
}

// Three dry surfaces, one eight-cell water stream, two rail profiles and
// a stationary barrel -> cart -> hopper transfer at the top.
export function routes() {
  const parts = []
  const block = (id, x, y, z, state = {}, nbt) =>
    parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state, nbt })
  const body = (id, x, y, z, vx, nbt = {}) =>
    parts.push({
      kind: 'entity',
      id: 'minecraft:' + id,
      pos: [x, y, z],
      nbt: { Motion: [vx, 0, 0], ...nbt },
    })
  for (const [i, floor] of ['stone', 'packed_ice', 'blue_ice', 'packed_ice'].entries()) {
    const z = i * 3 + 2
    for (let x = 1; x < 15; x++) block(floor, x, 0, z)
    if (i === 3) for (let x = 2; x < 10; x++) block('water', x, 1, z, { level: String(x - 2) })
    body('item', 2.5, 1, z + 0.5, i === 3 ? 0 : 0.3, {
      Item: { id: 'minecraft:diamond', count: 1 },
    })
  }
  const track = (x, y, z, shape) => {
    block('stone', x, y - 1, z)
    block('rail', x, y, z, { shape, waterlogged: 'false' })
  }
  for (let x = 1; x < 14; x++) {
    track(
      x,
      x >= 6 && x <= 8 ? 5 : 4,
      2,
      x === 5 ? 'ascending_east' : x === 9 ? 'ascending_west' : 'east_west',
    )
    if (x <= 6) track(x, 4, 5, x === 6 ? 'south_west' : 'east_west')
    if (x >= 6) track(6, 4, x, 'north_south')
  }
  body('minecart', 3.5, 4.0625, 2.5, 0.4)
  body('minecart', 3.5, 4.0625, 5.5, 0.35)
  block('hopper', 3, 7, 2, { facing: 'down', enabled: 'true' }, { Items: [] })
  block('rail', 3, 8, 2, { shape: 'east_west', waterlogged: 'false' })
  block(
    'barrel',
    3,
    9,
    2,
    { facing: 'up', open: 'false' },
    { Items: [{ Slot: 0, id: 'minecraft:diamond', count: 16 }] },
  )
  body('hopper_minecart', 3.5, 8.0625, 2.5, 0, { Items: [], Enabled: 1 })
  for (let x = 1; x < 15; x++) {
    if (x === 8) block('hopper', x, 7, 6, { facing: 'down', enabled: 'true' }, { Items: [] })
    else block('stone', x, 7, 6)
    block('rail', x, 8, 6, { shape: 'east_west', waterlogged: 'false' })
  }
  block(
    'barrel',
    3,
    9,
    6,
    { facing: 'up', open: 'false' },
    { Items: [{ Slot: 0, id: 'minecraft:diamond', count: 16 }] },
  )
  body('hopper_minecart', 2.75, 8.0625, 6.5, 0.12, { Items: [], Enabled: 1 })
  body('item', 5.5, 8.2, 6.5, 0, { Item: { id: 'minecraft:diamond', count: 12 } })
  return { parts, max: [14, 9, 13], name: '水道与矿车测试台' }
}

// The lower piston is quasi-connected. Whichever base extends first moves
// the other with its slime column, so the two possible orders are observable.
export function positionRace() {
  const parts = []
  const put = (id, pos, state = {}) =>
    parts.push({ id: 'minecraft:' + id, kind: 'block', pos, state })
  for (const y of [6, 7]) {
    put('sticky_piston', [12, y, 4], { facing: 'west', extended: 'false' })
    put('slime_block', [11, y, 4])
  }
  put('redstone_wire', [13, 7, 4], {
    power: '0',
    east: 'side',
    west: 'side',
    north: 'none',
    south: 'none',
  })
  put('lever', [14, 7, 4], { face: 'floor', powered: 'false' })
  return { parts, max: [15, 8, 5], name: '落点测试' }
}

// A single trigger on A mimics the placement of B in the first lane.
// In the second lane a piston moves B into the exact same orientation.
export function observerClocks() {
  const parts = []
  const put = (x, y, z, id, state = {}) =>
    parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state })
  for (const z of [0, 3]) {
    for (let x = 0; x < 4; x++) put(x, 0, z, 'smooth_quartz')
    put(1, 3, z, 'observer', { facing: 'east', powered: 'false' })
    put(2, z ? 2 : 3, z, 'observer', { facing: 'west', powered: 'false' })
  }
  put(2, 1, 3, 'piston', { facing: 'up', extended: 'false' })
  put(3, 1, 3, 'lever', { face: 'floor', facing: 'west', powered: 'false' })
  return { parts, name: '侦测器周期对照', max: [3, 3, 3] }
}

export function timingDemo() {
  const parts = []
  function put(x, y, z, id, state = {}) {
    parts.push({
      kind: 'block',
      id: 'minecraft:' + id,
      pos: [x, y, z],
      region: 'Timing',
      state,
      items: [],
      nbt: undefined,
    })
  }
  for (let z = 0; z <= 4; z += 2) {
    for (let x = 0; x < 7; x++) put(x, 0, z, 'smooth_quartz')
    put(0, 1, z, z === 2 ? 'stone_button' : 'lever', {
      face: 'floor',
      powered: 'false',
      facing: 'east',
    })
    for (const x of [1, 2, 4, 5])
      put(x, 1, z, 'redstone_wire', {
        power: '0',
        east: 'side',
        west: 'side',
        north: 'none',
        south: 'none',
      })
    put(3, 1, z, 'repeater', {
      delay: String(z === 0 ? 1 : z === 2 ? 2 : 4),
      facing: 'west',
      locked: 'false',
      powered: 'false',
    })
    put(6, 1, z, 'redstone_lamp', { lit: 'false' })
  }
  return {
    parts,
    name: '延时实验 · 1 / 2 / 4 档',
    author: 'Redstone Lens',
    min: [0, 0, 0],
    max: [6, 1, 4],
    regions: 1,
    version: 0,
  }
}

// Original isolated exercises. All coordinates are relative to the lower corner.
export function mechanics() {
  const parts = []
  const put = (x, y, z, id, state = {}) =>
    parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state })
  const entity = (id, pos, Motion, nbt = {}) =>
    parts.push({ kind: 'entity', id: 'minecraft:' + id, pos, nbt: { Motion, ...nbt } })
  const east = { facing: 'east', extended: 'false' }
  const lamp = { lit: 'false' }
  for (const z of [0, 3, 4, 5, 7, 9, 11])
    for (let x = 0; x < 9; x++)
      put(x, 0, z, z === 9 && x === 1 ? 'redstone_block' : 'smooth_quartz')
  // Zero-tick spit and normal sticky pull.
  put(0, 1, 0, 'lever', { powered: 'false', face: 'floor', facing: 'east' })
  put(1, 1, 0, 'sticky_piston', east)
  put(2, 1, 0, 'gold_block')
  // Remote QC, a note update, a second QC piston, then a QC dropper.
  put(0, 1, 3, 'note_block', { powered: 'false', note: '0', instrument: 'basedrum' })
  put(1, 1, 3, 'piston', east)
  put(0, 3, 3, 'glass')
  put(1, 3, 3, 'lever', { powered: 'false', face: 'wall', facing: 'east' })
  put(2, 1, 4, 'piston', { facing: 'south', extended: 'false' })
  put(2, 3, 4, 'redstone_block')
  put(3, 1, 5, 'dropper', { triggered: 'false', facing: 'east' })
  put(3, 3, 5, 'redstone_block')
  // Gravity and contact. Start a cart on a powered straight line.
  put(2, 1, 7, 'oak_pressure_plate', { powered: 'false' })
  put(3, 1, 7, 'redstone_lamp', lamp)
  entity('item', [2.5, 3.25, 7.5], [0, 0, 0], { Item: { id: 'minecraft:diamond', count: 3 } })
  for (let x = 0; x <= 7; x++)
    put(x, 1, 9, x === 4 ? 'detector_rail' : x < 4 ? 'powered_rail' : 'rail', {
      shape: 'east_west',
      waterlogged: 'false',
      ...(x < 5 ? { powered: String(x < 4) } : {}),
    })
  put(4, 1, 10, 'redstone_lamp', lamp)
  put(8, 1, 9, 'stone')
  entity('minecart', [0.5, 1.0625, 9.5], [0.25, 0, 0])
  put(6, 1, 11, 'glass')
  put(6, 2, 11, 'glass')
  entity('snowball', [0.5, 2.6, 11.5], [0.85, 0.02, 0])
  return { parts, name: '红石测试台', max: [8, 3, 11] }
}

// Two isolated lanes. The first lets a loose item rest above a locked hopper.
// The second inserts directly into the barrel even with physics switched off.
export function logistics() {
  const parts = []
  const put = (x, y, z, id, state = {}, nbt) =>
    parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state, nbt })
  const lever = { face: 'floor', powered: 'false', facing: 'east' }
  const stock = (id, count) => ({ Items: [{ id: 'minecraft:' + id, Slot: 0, count }] })
  for (const z of [1, 4]) {
    for (let x = 1; x <= 5; x++) put(x, 0, z, 'smooth_quartz')
    put(3, 1, z, 'barrel', { facing: 'up', open: 'false' }, { Items: [] })
    put(
      4,
      1,
      z,
      'comparator',
      { facing: 'west', mode: 'compare', powered: 'false' },
      { OutputSignal: 0 },
    )
    put(5, 1, z, 'redstone_lamp', { lit: 'false' })
  }
  put(1, 1, 1, 'smooth_quartz')
  put(1, 2, 1, 'smooth_quartz')
  put(2, 0, 0, 'smooth_quartz')
  put(1, 3, 1, 'lever', lever)
  put(2, 3, 1, 'dropper', { facing: 'down', triggered: 'false' }, stock('diamond', 3))
  put(2, 1, 0, 'lever', { ...lever, powered: 'true', facing: 'south' })
  put(2, 1, 1, 'hopper', { facing: 'east', enabled: 'false' }, { Items: [], TransferCooldown: 0 })
  for (const [x, z] of [
    [2, 0],
    [3, 1],
    [2, 2],
  ])
    put(x, 2, z, 'glass')
  put(1, 1, 4, 'lever', lever)
  put(2, 1, 4, 'dropper', { facing: 'east', triggered: 'false' }, stock('gold_ingot', 4))
  return { parts, name: '物品运输测试台', max: [5, 3, 4] }
}
// Opposite sides keep the two observer outputs electrically independent.
export function pullback() {
  const parts = []
  const put = (x, y, z, id, state = {}) =>
    parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state })
  for (const z of [0, 4, 10]) {
    for (let x = 0; x <= 2; x++) put(x, 0, z, 'smooth_quartz')
    put(0, 1, z, 'lever', { powered: String(z > 0), face: 'floor', facing: 'east' })
    put(1, 1, z, 'sticky_piston', { facing: 'east', extended: String(z > 0) })
    if (!z) {
      put(2, 1, z, 'gold_block')
      continue
    }
    put(2, 1, z, 'piston_head', { facing: 'east', type: 'sticky', short: 'false' })
    put(1, 1, z - 1, 'observer', { facing: 'south', powered: 'false' })
    put(1, 1, z - 2, 'redstone_lamp', { lit: 'false' })
    put(2, 1, z + 1, 'observer', { facing: 'north', powered: 'false' })
    put(2, 1, z + 2, 'redstone_lamp', { lit: 'false' })
    if (z === 4) put(3, 1, z, 'obsidian')
    else {
      for (const y of [1, 2, 3])
        for (let x = y === 3 ? 4 : 3; x <= (y === 3 ? 6 : 7); x++) put(x, y, z, 'slime_block')
    }
  }
  return { parts, name: '黏性活塞回拉测试台', max: [7, 3, 12] }
}
// One button at the last source index checks that no cells were truncated.
export function simulationEdge() {
  const max = [99, 19, 99]
  const parts = Array.from({ length: 200000 }, (_, i) => ({
    kind: 'block',
    id: i === 199999 ? 'minecraft:stone_button' : 'minecraft:stone',
    pos: [i % 100, Math.floor(i / 10000), Math.floor(i / 100) % 100],
    state: i === 199999 ? { powered: 'false', face: 'floor', facing: 'north' } : {},
  }))
  return fixture({ name: 'edge', max, parts })
}

export function playlistDemo() {
  const parts = []
  function add(id, pos, state = {}, nbt) {
    parts.push({ kind: 'block', id: 'minecraft:' + id, pos, state, nbt })
  }
  add('jukebox', [0, 1, 0], { has_record: 'false', playlist_mode: 'true' }, {})
  add(
    'chest',
    [0, 2, 0],
    { type: 'single', facing: 'south', waterlogged: 'false' },
    {
      Items: [
        { Slot: 0, id: 'minecraft:music_disc_11', count: 1 },
        { Slot: 3, id: 'minecraft:music_disc_flurry', count: 1 },
      ],
    },
  )
  add(
    'comparator',
    [1, 1, 0],
    { facing: 'west', mode: 'compare', powered: 'false' },
    { OutputSignal: 0 },
  )
  add('stone', [0, 0, 0])
  add('stone', [1, 0, 0])
  return fixture({ name: 'Playlist-26.4', parts, max: [1, 2, 0] })
}

export function blastDemo() {
  const parts = []
  const put = (id, x, y, z, state = {}) =>
    parts.push({ id: 'minecraft:' + id, kind: 'block', pos: [x, y, z], state })
  for (let x = 0; x < 17; x++)
    for (let z = 0; z < 13; z++) {
      put('stone', x, 0, z)
      for (let y = 1; y <= 3; y++) put(x === 11 ? 'obsidian' : 'dirt', x, y, z)
      if (x === 11) for (let y = 4; y <= 6; y++) put('obsidian', x, y, z)
    }
  put('tnt', 6, 4, 6, { unstable: 'false' })
  put('lever', 5, 4, 6, { face: 'floor', facing: 'east', powered: 'false' })
  put('tnt', 8, 4, 6, { unstable: 'false' })
  for (let x = 12; x <= 14; x++) for (let z = 4; z <= 8; z++) put('glass', x, 4, z)
  return { name: 'TNT 连锁实验', parts, max: [16, 6, 12] }
}

export function sluice() {
  const parts = []
  const put = (id, x, y, z, state = {}) =>
    parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state })
  for (let x = 0; x < 12; x++) {
    for (let z = 1; z <= 3; z++) put('smooth_stone', x, 0, z)
    put('glass', x, 1, 3)
    if (x !== 4) put('glass', x, 1, 1)
  }
  put('glass', 0, 1, 2)
  put('glass', 11, 1, 2)
  put('water', 1, 1, 2, { level: '0' })
  put('stone', 4, 0, 0)
  put('lever', 4, 1, 0, { facing: 'south', face: 'floor', powered: 'false' })
  put('piston', 4, 1, 1, { facing: 'south', extended: 'false' })
  return { name: '活塞水闸', parts, max: [11, 1, 3] }
}

// Small single-region NBT writer for exercising the normal file import path.
export function fixture({ parts, name, max, version = 5136 }) {
  const [X, Y, Z] = max.map((n) => n + 1)
  const blocks = parts.filter((p) => p.kind === 'block'),
    entities = parts.filter((p) => p.kind === 'entity')
  const palette = [{ Name: 'minecraft:air' }],
    indices = new Map(),
    grid = Array(X * Y * Z).fill(0)
  for (const {
    id,
    pos: [x, y, z],
    state,
  } of blocks) {
    const key = JSON.stringify([id, state])
    if (!indices.has(key)) {
      indices.set(key, palette.length)
      palette.push({ Name: id, Properties: state })
    }
    grid[x + X * (z + Z * y)] = indices.get(key)
  }
  const bits = Math.max(2, Math.ceil(Math.log2(palette.length)))
  const words = Array(Math.ceil((grid.length * bits) / 64)).fill(0n)
  grid.forEach((id, i) => {
    const n = Math.floor((i * bits) / 64),
      shift = BigInt((i * bits) % 64)
    const value = BigInt(id) << shift
    words[n] |= BigInt.asUintN(64, value)
    if (value >> 64n) words[n + 1] |= value >> 64n
  })
  const bytes = []
  const int = (n) => bytes.push(n >>> 24, n >>> 16, n >>> 8, n)
  const str = (s) => {
    const data = Buffer.from(s)
    bytes.push(data.length >>> 8, data.length, ...data)
  }
  const tag = (id, key) => {
    bytes.push(id)
    str(key)
  }
  const vector = (key, x, y, z) => {
    tag(10, key)
    fields({ x, y, z })
  }
  function fields(props) {
    for (const [key, value] of Object.entries(props)) {
      if (key === 'Slot' && Number.isInteger(value)) {
        tag(1, key)
        bytes.push(value)
      } else if (typeof value === 'number') {
        tag(3, key)
        int(value)
      } else if (typeof value === 'string') {
        tag(8, key)
        str(value)
      } else if (key === 'Items') list(key, value)
      else if (Array.isArray(value)) {
        tag(9, key)
        bytes.push(6)
        int(value.length)
        for (const d of value) {
          const b = Buffer.alloc(8)
          b.writeDoubleBE(d)
          bytes.push(...b)
        }
      } else {
        tag(10, key)
        fields(value)
      }
    }
    bytes.push(0)
  }
  function list(key, items) {
    tag(9, key)
    bytes.push(10)
    int(items.length)
    for (const item of items) fields(item)
  }
  tag(10, '')
  for (const [k, v] of Object.entries({
    Version: 7,
    SubVersion: 1,
    MinecraftDataVersion: version,
  })) {
    tag(3, k)
    int(v)
  }
  tag(10, 'Metadata')
  vector('EnclosingSize', X, Y, Z)
  fields({
    Name: name,
    Author: 'Redstone Lens',
    Description: 'Offline test fixture',
    RegionCount: 1,
    TotalVolume: grid.length,
    TotalBlocks: blocks.length,
  })
  tag(10, 'Regions')
  tag(10, 'Test')
  vector('Position', 0, 0, 0)
  vector('Size', X, Y, Z)
  list('BlockStatePalette', palette)
  tag(12, 'BlockStates')
  int(words.length)
  for (const w of words) {
    const b = Buffer.alloc(8)
    b.writeBigUInt64BE(w)
    bytes.push(...b)
  }
  list(
    'TileEntities',
    blocks
      .filter((b) => b.nbt || b.id === 'minecraft:dropper')
      .map(({ pos: [x, y, z], id, nbt }) => ({ id, x, y, z, ...(nbt ?? { Items: [] }) })),
  )
  list(
    'Entities',
    entities.map(({ id, pos, nbt }) => ({ id, Pos: pos, ...nbt })),
  )
  list('PendingBlockTicks', [])
  list('PendingFluidTicks', [])
  bytes.push(0, 0, 0)
  return {
    name: name + '.litematic',
    mimeType: 'application/octet-stream',
    buffer: gzipSync(Buffer.from(bytes)),
  }
}
