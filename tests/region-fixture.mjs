import { createHash } from 'node:crypto'
import { createSchematic, packIndex } from '../src/schematic.ts'
import { inflate, parseNBT, tagTypes } from '../src/litematic.ts'
import { writeNBT } from '../src/nbt-writer.ts'

export const record = (edits) => ({
  editing: true,
  tick: 0,
  end: 0,
  speed: 20,
  origin: [0, 0, 0],
  physics: true,
  transport: true,
  daylight: false,
  refreshOnLoad: false,
  throwChoice: 'auto',
  initialChunks: {},
  actions: [],
  probes: [],
  scopeOpen: false,
  edits,
})

// The left half has a diamond floor. Three separated redstone roofs obscure
// it from above and continue over empty space on the right.
export function stackedRegions() {
  const size = [12, 6, 5]
  const tree = parseNBT(
    inflate(createSchematic({ name: '遮挡检查', author: 'Lens', version: 4189, size })),
    true,
  )
  const layer = (y, width, height, id) => {
    const volume = width * height * size[2]
    const bits = new DataView(new ArrayBuffer(Math.ceil(volume / 32) * 8))
    for (let i = 0; i < volume; i++)
      if (Math.floor(i / (width * size[2])) % 2 === 0) packIndex(bits, 2, i, 1)
    return {
      ...tree.Regions.Region,
      Position: { x: 0, y, z: 0 },
      Size: { x: width, y: height, z: size[2] },
      BlockStates: bits,
      BlockStatePalette: [{ Name: 'minecraft:air' }, { Name: 'minecraft:' + id }],
    }
  }
  tree.Regions = {
    地板: layer(0, 6, 1, 'diamond_block'),
    顶盖: layer(1, 12, 5, 'redstone_block'),
  }
  Object.assign(tree.Metadata, { RegionCount: 2, TotalBlocks: 210, TotalVolume: 330 })
  return {
    name: '遮挡检查.litematic',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(writeNBT(tree)),
  }
}

export function regions(extra = false) {
  const tree = parseNBT(
    inflate(createSchematic({ name: '分区检查', author: 'Lens', version: 4189, size: [7, 2, 2] })),
    true,
  )
  function area(x, width) {
    return {
      ...tree.Regions.Region,
      Position: { x, y: 0, z: 0 },
      Size: { x: width, y: 2, z: 2 },
      BlockStates: new DataView(new ArrayBuffer(16)),
      BlockStatePalette: [
        { Name: 'minecraft:air' },
        { Name: 'minecraft:glass' },
        {
          Name: 'minecraft:chest',
          Properties: { facing: 'north', type: 'single', waterlogged: 'false' },
        },
        { Name: 'minecraft:stone' },
      ],
      TileEntities: [],
      Entities: [],
    }
  }
  const a = area(0, 7),
    b = area(7, -7),
    empty = area(10, -2)
  const tile = (x, count = 4) => ({
    id: 'minecraft:chest',
    x,
    y: 0,
    z: 0,
    Items: [{ id: 'minecraft:diamond', Slot: 0, count }],
  })
  function put(r, x, id, data) {
    const local = x - (r.Position.x + Math.min(0, r.Size.x + 1))
    packIndex(r.BlockStates, 2, local, id)
    if (data) r.TileEntities.push({ ...data, x: local })
  }
  put(a, 0, 3)
  put(b, 7, 3)
  for (const r of [a, b]) {
    put(r, 1, 1)
    put(r, 2, 2, tile(0))
    put(r, 3, 2, tile(0, r === a ? 4 : 9))
    if (extra) {
      const tag = tile(0)
      tag.Items[0][tagTypes] = { count: r === a ? 1 : 3 }
      put(r, 4, 2, tag)
      put(r, 5, r === a ? 1 : 3)
      put(r, 6, 1)
    }
  }
  a.Entities = [
    {
      id: 'minecraft:chest_minecart',
      Pos: [0.25, 1, 0.75],
      Motion: [0.25, 0, -0.5],
      Rotation: [-90, 4],
      UUID: new Int32Array([1, 2, 3, 4]),
      Items: tile(0).Items,
    },
    {
      id: 'minecraft:armor_stand',
      Pos: [0.25, 1, 0.75],
      Motion: [0, 0, 0],
      Rotation: [30, 0],
      Marker: 1,
    },
  ]
  b.Entities = [
    {
      id: 'minecraft:item_frame',
      Pos: [-1.5, 1.5, 0.03125],
      Facing: 3,
      ItemRotation: 1,
      TileX: -2,
      TileY: 1,
      TileZ: 0,
      Rotation: [0, 0],
      [tagTypes]: { Facing: 1, ItemRotation: 1 },
    },
    {
      id: 'minecraft:glow_item_frame',
      Pos: [-2.5, 1.03125, 0.5],
      facing: 'up',
      item_rotation: 1,
      block_pos: new Int32Array([-3, 1, 0]),
      Rotation: [0, -90],
    },
  ]
  const all = { 甲: a, 乙: b, 空分区: empty }
  if (extra) {
    const c = area(5, 2)
    put(c, 5, 1)
    put(c, 6, 1)
    all.丙 = c
  }
  tree.Regions = all
  Object.assign(tree.Metadata, {
    RegionCount: Object.keys(all).length,
    TotalBlocks: extra ? 16 : 8,
    TotalVolume: extra ? 72 : 64,
    EnclosingSize: { x: 11, y: 2, z: 2 },
  })
  return {
    name: '分区检查.litematic',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(writeNBT(tree)),
  }
}

// Rebuild the header and checksum even when the historical version string
// has a different length from the current one.
export function asVersion(data, version) {
  const bytes = Buffer.from(data)
  const end = 12 + bytes.readUInt32BE(8)
  const header = bytes.subarray(0, 12)
  const meta = JSON.parse(bytes.toString('utf8', 12, end))
  const manifest = Buffer.from(JSON.stringify({ ...meta, version }))
  header.writeUInt32BE(manifest.length, 8)
  const body = Buffer.concat([header, manifest, bytes.subarray(end, -32)])
  return Buffer.concat([body, createHash('sha256').update(body).digest()])
}
