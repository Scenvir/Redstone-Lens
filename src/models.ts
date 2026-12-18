import { simple, type Part, type Vec } from './litematic.ts'
export const containers =
  /^(?:dropper|dispenser|hopper|chest|trapped_chest|barrel|furnace|smoker|blast_furnace|brewing_stand|crafter|chiseled_bookshelf|decorated_pot|.*shulker_box|chest_minecart|hopper_minecart|.*chest_boat|.*chest_raft)$/
export const isStorage = (p: Part) =>
  !!p.items.length ||
  containers.test(simple(p.id)) ||
  Array.isArray(p.nbt?.Items) ||
  Array.isArray(p.nbt?.items)
export const names: Record<string, string> = {
  air: '空气',
  stone: '石头',
  glass: '玻璃',
  hopper: '漏斗',
  dropper: '投掷器',
  dispenser: '发射器',
  chest: '箱子',
  barrel: '木桶',
  repeater: '中继器',
  comparator: '比较器',
  redstone: '红石粉',
  redstone_wire: '红石线',
  redstone_torch: '红石火把',
  redstone_wall_torch: '墙上红石火把',
  redstone_block: '红石块',
  piston: '活塞',
  sticky_piston: '粘性活塞',
  observer: '侦测器',
  target: '标靶',
  daylight_detector: '阳光探测器',
  lever: '拉杆',
  note_block: '音符盒',
  oak_wall_sign: '橡木墙上告示牌',
  oak_sign: '橡木告示牌',
  oak_trapdoor: '橡木活板门',
  oak_fence: '橡木栅栏',
  white_stained_glass: '白色染色玻璃',
  white_concrete: '白色混凝土',
  quartz_block: '石英块',
  smooth_quartz: '平滑石英块',
  armor_stand: '盔甲架',
  item: '掉落物',
  item_frame: '物品展示框',
  ender_pearl: '末影珍珠',
  snowball: '雪球',
  minecart: '矿车',
  hopper_minecart: '漏斗矿车',
  oak_boat: '橡木船',
  iron_ingot: '铁锭',
  gold_ingot: '金锭',
  copper_block: '铜块',
  diamond: '钻石',
  bubble_column: '气泡柱',
  honey_block: '蜂蜜块',
  composter: '堆肥桶',
  iron_block: '铁块',
  sea_lantern: '海晶灯',
  water: '水',
  soul_sand: '灵魂沙',
  obsidian: '黑曜石',
  nether_portal: '下界传送门',
  oak_pressure_plate: '橡木压力板',
  stone_bricks: '石砖',
  redstone_lamp: '红石灯',
}
const colors: Record<string, number> = {
  chest: 0xda9038,
  barrel: 0xc5833a,
  redstone: 0xe93543,
  redstone_block: 0xe43f41,
  redstone_wire: 0xcd263b,
  redstone_torch: 0xe93237,
  diamond: 0x33dbd3,
  white_concrete: 0xe3e9f4,
  iron_block: 0xc6d1dc,
  observer: 0x646879,
  piston: 0xaa9068,
  sticky_piston: 0x87b861,
  target: 0xeee4cc,
  nether_portal: 0x8946d6,
  obsidian: 0x343249,
  honey_block: 0xffac24,
  water: 0x4aaafa,
  bubble_column: 0x399bed,
  sea_lantern: 0xa7f2f2,
  ender_pearl: 0x11ab97,
  copper_block: 0xdc865b,
  iron_ingot: 0xb7c6d8,
  gold_ingot: 0xf9c32f,
  slime_block: 0x86d467,
  quartz_block: 0xf5f2eb,
  smooth_quartz: 0xf5f2eb,
  redstone_lamp: 0xea9240,
}
export function color(id: string) {
  const k = simple(id)
  if (Object.hasOwn(colors, k)) return colors[k]
  if (k.includes('glass')) return 0x9ed3ed
  if (/(wood|planks|fence|sign|trapdoor|boat|composter|oak|stripped|log)/.test(k)) return 0xb88951
  if (/(hopper|minecart|anvil|deepslate|black)/.test(k)) return 0x47526a
  if (/torch|redstone/.test(k)) return 0xe43e4e
  if (k.includes('stone')) return 0x99a2af
  if (k.includes('gold')) return 0xffce42
  return [0x898fa4, 0x95a9ad, 0xb49e97, 0x82979a, 0x988a73][
    [...k].reduce((a, c) => a + c.charCodeAt(0), 0) % 5
  ]
}
export type Box = [number, number, number, number, number, number, number]
export function boxes(p: Part): Box[] {
  const k = simple(p.id),
    s = p.state,
    n = p.nbt
  const list: Box[] = []
  const put = (...b: Box) => list.push(b)
  const metal = 0x505a70,
    wood = 0xb2844e,
    stone = 0xbec6d4,
    red = 0xe92e40
  if (p.kind === 'entity') {
    // Entity origin is at the feet, unlike the lower block corner.
    if (k === 'armor_stand') {
      if (!n.NoBasePlate) put(2, 0, 2, 12, 1, 12, stone)
      for (const x of [5, 9]) {
        put(x, 1, 7, 2, 11, 2, wood)
        put(x, 14, 7, 2, 7, 2, wood)
      }
      put(4, 12, 7, 8, 2, 2, wood)
      put(2, 21, 6.5, 12, 3, 3, wood)
      put(7, 24, 7, 2, 6, 2, wood)
      if (n.ShowArms) for (const x of [1, 13]) put(x, 11, 7, 2, 12, 2, wood)
    } else if (/minecart|boat|raft/.test(k)) {
      const c = k.includes('minecart') ? metal : wood
      if (k.includes('boat') || k.includes('raft')) {
        put(-4, 0, 0, 24, 2, 16, c)
        for (const v of [0, 14]) put(-3, 2, v, 22, 5, 2, c)
        for (const v of [-4, 18]) put(v, 2, 0, 2, 5, 16, c)
      } else put(0, 0, 0, 16, 2, 16, c)
      if (k.includes('minecart'))
        for (const v of [0, 14]) {
          put(v, 2, 0, 2, 6, 16, c)
          put(2, 2, v, 12, 6, 2, c)
        }
      if (k.includes('hopper')) put(2, 4, 2, 12, 7, 12, metal)
      if (k.includes('chest')) put(2, 4, 2, 12, 9, 12, wood)
    } else if (k.includes('frame')) {
      put(1, -7, 7, 14, 14, 2, wood)
      put(2, -6, 6.5, 12, 12, 3, 0x79472c)
      if (n.Item) put(4, -4, 6, 8, 8, 4, color(n.Item.id))
    } else {
      const c =
        k === 'snowball'
          ? 0xf6fbff
          : k === 'item'
            ? color(n.Item?.id ?? k)
            : k === 'ender_pearl'
              ? 0x008c81
              : 0xce68e9
      put(5, -1, 5, 6, 6, 6, c)
      put(6, 0, 4.8, 2, 2, 6.4, 0xc2ffff)
    }
    return list
  }
  if (k === 'repeater' || k === 'comparator') {
    put(0, 0, 0, 16, 2, 16, 0xd1d4dc)
    put(7, 2, 1, 2, 0.2, 14, s.powered === 'true' ? red : 0x8b3445)
    if (s.locked === 'true') put(2, 2, 10, 12, 2, 2, metal)
    if (k === 'comparator' && s.mode === 'subtract') put(5, 2, 1, 6, 1, 4, red)
    for (const [x, z] of k === 'repeater'
      ? [
          [7, 2],
          [7, 5 + 2 * Number(s.delay ?? 1)],
        ]
      : [
          [7, 2],
          [3, 11],
          [11, 11],
        ]) {
      put(x, 2, z, 2, 2.5, 2, wood)
      put(x - 0.3, 4.5, z - 0.3, 2.6, 1.8, 2.6, s.powered === 'true' ? 0xff4c32 : 0xb41533)
    }
  } else if (k === 'redstone_wire') {
    const c = Number(s.power) ? 0xff2030 : 0xa21d33
    put(6, 0.12, 6, 4, 0.3, 4, c)
    for (const [dir, x, z, w, d] of [
      ['north', 7, 0, 2, 7],
      ['south', 7, 9, 2, 7],
      ['east', 9, 7, 7, 2],
      ['west', 0, 7, 7, 2],
    ] as const)
      if (s[dir] && s[dir] !== 'none') {
        put(x, 0.12, z, w, 0.3, d, c)
        if (s[dir] === 'up')
          put(
            dir === 'west' ? 0 : dir === 'east' ? 15.8 : 7,
            0,
            dir === 'north' ? 0 : dir === 'south' ? 15.8 : 7,
            w === 2 ? 2 : 0.2,
            16,
            d === 2 ? 2 : 0.2,
            c,
          )
      }
  } else if (k === 'hopper') {
    put(0, 10, 0, 16, 1, 16, metal)
    put(4, 4, 4, 8, 6, 8, metal)
    if (!s.facing || s.facing === 'down') put(6, 0, 6, 4, 4, 4, metal)
    else put(6, 4, 0, 4, 4, 5, metal)
    for (const v of [0, 14]) {
      put(v, 11, 0, 2, 5, 16, metal)
      put(2, 11, v, 12, 5, 2, metal)
    }
  } else if (k === 'chest' || k === 'trapped_chest') {
    put(1, 0, 1, 14, 14, 14, 0xcd812e)
    put(0.9, 9, 0.9, 14.2, 1, 14.2, 0x684027)
    put(7, 7, 0, 2, 5, 2, stone)
  } else if (k.endsWith('sign')) {
    put(0, k.includes('wall') ? 4.3 : 7, k.includes('wall') ? 14.35 : 7, 16, 8, 1.3, wood)
    if (!k.includes('wall')) put(7, 0, 7, 2, 10, 2, wood)
  } else if (k.includes('torch')) {
    put(7, 0, 7, 2, 9, 2, wood)
    put(6, 7, 6, 4, 4, 4, s.lit === 'false' ? 0x983323 : 0xff4b24)
  } else if (k.includes('fence')) {
    put(6, 0, 6, 4, 16, 4, wood)
    for (const h of [6, 12]) {
      if (s.east === 'true') put(10, h, 7, 6, 3, 2, wood)
      if (s.west === 'true') put(0, h, 7, 6, 3, 2, wood)
      if (s.north === 'true') put(7, h, 0, 2, 3, 6, wood)
      if (s.south === 'true') put(7, h, 10, 2, 3, 6, wood)
    }
  } else if (k === 'composter') {
    put(0, 0, 0, 16, 2, 16, wood)
    for (const a of [0, 14]) {
      put(a, 2, 0, 2, 14, 16, wood)
      put(2, 2, a, 12, 14, 2, wood)
    }
    if (+s.level > 0) put(2, 2, 2, 12, Math.min(13, +s.level * 1.8), 12, 0x766130)
  } else if (['piston', 'sticky_piston', 'piston_head'].includes(k)) {
    const head = k === 'piston_head'
    if (!head) put(0, 0, 4, 16, 16, 12, metal)
    if (head || s.extended !== 'true') {
      put(0, 0, 0, 16, 16, 4, wood)
      if (k === 'sticky_piston' || s.type === 'sticky') put(0.5, 0.5, -0.05, 15, 15, 0.2, 0x8db767)
    }
    if (head || s.extended === 'true') put(6, 6, head ? 4 : 0, 4, 4, head ? 12 : 4, wood)
  } else if (k.endsWith('_stairs')) {
    put(0, s.half === 'top' ? 8 : 0, 0, 16, 8, 16, color(k))
    put(0, s.half === 'top' ? 0 : 8, 0, 16, 8, 8, color(k))
  } else if (k.includes('trapdoor'))
    s.open === 'true'
      ? put(0, 0, 13, 16, 16, 3, wood)
      : put(0, s.half === 'top' ? 13 : 0, 0, 16, 3, 16, wood)
  else if (k.includes('pressure_plate') || k.includes('carpet')) put(1, 0, 1, 14, 1, 14, color(k))
  else if (k === 'nether_portal')
    s.axis === 'z' ? put(7, 0, 0, 2, 16, 16, color(k)) : put(0, 0, 7, 16, 16, 2, color(k))
  else if (k === 'dropper' || k === 'dispenser' || k === 'observer') {
    put(0.1, 0.1, 0.1, 15.8, 15.8, 15.8, 0x788297)
    put(1, 1, 0, 14, 14, 1, 0x99a4b6)
    put(5, 5, -0.1, 6, 5, 1, 0x32394d)
    put(3, 11, -0.1, 10, 1.5, 1, metal)
    if (k === 'observer') put(6, 6, 15.85, 4, 4, 0.3, s.powered === 'true' ? red : 0x71212b)
  } else if (k === 'lever') {
    put(4, 0, 3, 8, 3, 10, stone)
    put(7, 3, 7, 2, 9, 2, wood)
  } else if (k === 'daylight_detector') put(0, 0, 0, 16, 6, 16, stone)
  else if (k.endsWith('slab') && s.type !== 'double')
    put(0, s.type === 'top' ? 8 : 0, 0, 16, 8, 16, color(k))
  else put(0.08, 0, 0.08, 15.84, 15.94, 15.84, color(k))
  return list
}
export function xyzText(pos: Vec) {
  return pos.map((v) => +v.toFixed(3)).join(', ')
}
