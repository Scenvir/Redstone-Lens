import { isPane } from './panes.ts'
import { simple, type Part, type Vec } from './litematic.ts'
export const containers =
  /^(?:dropper|dispenser|hopper|chest|trapped_chest|(?:[a-z_]+_)?copper_chest|barrel|furnace|smoker|blast_furnace|brewing_stand|crafter|chiseled_bookshelf|decorated_pot|.*shulker_box|chest_minecart|hopper_minecart|.*chest_boat|.*chest_raft)$/
export const isStorage = (p: Part) =>
  p.id === 'minecraft:jukebox' ||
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
  crafter: '合成器',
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
  piston_head: '活塞头',
  powered_rail: '动力铁轨',
  activator_rail: '激活铁轨',
  detector_rail: '探测铁轨',
  rail: '铁轨',
  light_weighted_pressure_plate: '轻质测重压力板',
  heavy_weighted_pressure_plate: '重质测重压力板',
  gold_block: '金块',
  slime_block: '史莱姆块',
  white_glazed_terracotta: '白色带釉陶瓦',
  observer: '侦测器',
  target: '标靶',
  daylight_detector: '阳光探测器',
  lever: '拉杆',
  stone_button: '石头按钮',
  oak_button: '橡木按钮',
  copper_bulb: '铜灯',
  stone_pressure_plate: '石质压力板',
  note_block: '音符盒',
  bell: '钟',
  oak_wall_sign: '橡木墙上告示牌',
  oak_sign: '橡木告示牌',
  oak_trapdoor: '橡木活板门',
  oak_fence: '橡木栅栏',
  white_stained_glass: '白色染色玻璃',
  quartz_block: '石英块',
  smooth_quartz: '平滑石英块',
  armor_stand: '盔甲架',
  item: '掉落物',
  item_frame: '物品展示框',
  ender_pearl: '末影珍珠',
  snowball: '雪球',
  egg: '鸡蛋',
  arrow: '箭',
  spectral_arrow: '光灵箭',
  trident: '三叉戟',
  minecart: '矿车',
  furnace: '熔炉',
  jukebox: '唱片机',
  smoker: '烟熏炉',
  blast_furnace: '高炉',
  birch_fence_gate: '白桦木栅栏门',
  falling_block: '下落方块',
  tnt: 'TNT',
  hopper_minecart: '漏斗矿车',
  oak_boat: '橡木船',
  oak_chest_boat: '橡木运输船',
  chest_minecart: '运输矿车',
  furnace_minecart: '动力矿车',
  tnt_minecart: 'TNT 矿车',
  shears: '剪刀',
  flint_and_steel: '打火石',
  diamond_pickaxe: '钻石镐',
  diamond_axe: '钻石斧',
  diamond_shovel: '钻石锹',
  bow: '弓',
  fishing_rod: '钓鱼竿',
  clock: '时钟',
  compass: '指南针',
  iron_nugget: '铁粒',
  gold_nugget: '金粒',
  stick: '木棍',
  paper: '纸',
  string: '线',
  slime_ball: '黏液球',
  honey_bottle: '蜂蜜瓶',
  quartz: '下界石英',
  gunpowder: '火药',
  blaze_rod: '烈焰棒',
  bread: '面包',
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
  trapped_chest: '陷阱箱',
  shulker_box: '潜影盒',
  tripwire_hook: '绊线钩',
  oak_fence_gate: '橡木栅栏门',
  dirt: '泥土',
  cobblestone: '圆石',
  oak_planks: '橡木木板',
  ice: '冰',
  packed_ice: '浮冰',
  blue_ice: '蓝冰',
  sand: '沙子',
  red_sand: '红沙',
  gravel: '沙砾',
  basalt: '玄武岩',
  brittle_ice: '脆冰',
  clay: '黏土',
  magma_block: '岩浆块',
  soul_soil: '灵魂土',
  end_stone: '末地石',
  deepslate: '深板岩',
  netherrack: '下界岩',
  bricks: '红砖块',
  polished_andesite: '磨制安山岩',
  emerald_block: '绿宝石块',
  diamond_block: '钻石块',
  netherite_block: '下界合金块',
  tinted_glass: '遮光玻璃',
  crafting_table: '工作台',
  glowstone: '荧石',
  sponge: '海绵',
  oak_log: '橡木原木',
  oak_leaves: '橡树树叶',
  birch_leaves: '白桦树叶',
  scaffolding: '脚手架',
  lava: '熔岩',
  lava_bucket: '熔岩桶',
  coal: '煤炭',
  iron_ore: '铁矿石',
  bucket: '桶',
  water_bucket: '水桶',
}
const colors: Record<string, number> = {
  chest: 0xda9038,
  barrel: 0xc5833a,
  redstone: 0xe93543,
  redstone_block: 0xe43f41,
  redstone_wire: 0xcd263b,
  redstone_torch: 0xe93237,
  diamond: 0x33dbd3,
  white_wool: 0xf0f1ef,
  red_wool: 0xb13935,
  blue_wool: 0x4145a2,
  yellow_wool: 0xffcb29,
  diamond_block: 0x51dfd8,
  emerald_block: 0x32c878,
  netherite_block: 0x4c4246,
  lava: 0xf47716,
  glowstone: 0xe9be69,
  bricks: 0xaa5e50,
  clay: 0xa6aab9,
  sand: 0xe7d6a0,
  red_sand: 0xbf6935,
  gravel: 0x938e8b,
  cobblestone: 0x767a80,
  basalt: 0x55545b,
  brittle_ice: 0x90b7e6,
  netherrack: 0x803e40,
  end_stone: 0xe1e4a6,
  magma_block: 0x9e462c,
  sponge: 0xcec34f,
  crafting_table: 0xb7804e,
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
// Fallback only. Keep dry powder visibly lighter than its solid product.
for (const [id, name, solid, powder] of [
  ['white', '白色', 0xe3e9f4, 0xf6f6f2],
  ['orange', '橙色', 0xe06c19, 0xf29346],
  ['magenta', '品红色', 0xb133a9, 0xcf68be],
  ['light_blue', '淡蓝色', 0x258acb, 0x69c5ea],
  ['yellow', '黄色', 0xf2ba20, 0xffde69],
  ['lime', '黄绿色', 0x69ad20, 0xa5d554],
  ['pink', '粉红色', 0xd96191, 0xf4a4bd],
  ['gray', '灰色', 0x424650, 0x65696d],
  ['light_gray', '淡灰色', 0x8d8f89, 0xb8b9b3],
  ['cyan', '青色', 0x16858a, 0x44b3b4],
  ['purple', '紫色', 0x712ba8, 0x9c5bc5],
  ['blue', '蓝色', 0x394095, 0x586bc5],
  ['brown', '棕色', 0x69452c, 0x966743],
  ['green', '绿色', 0x51672a, 0x809348],
  ['red', '红色', 0xb43332, 0xdc6655],
  ['black', '黑色', 0x222535, 0x3a3e48],
] as const) {
  names[id + '_concrete'] = name + '混凝土'
  names[id + '_concrete_powder'] = name + '混凝土粉末'
  names[id + '_carpet'] = name + '地毯'
  names[id + '_wool'] = name + '羊毛'
  colors[id + '_concrete'] = colors[id + '_carpet'] = solid
  colors[id + '_wool'] ??= solid
  colors[id + '_concrete_powder'] = powder
}
export const unpoweredDust = 0x420b13
export function color(id: string) {
  const k = simple(id)
  if (Object.hasOwn(colors, k)) return colors[k]
  if (k.endsWith('_leaves')) return k === 'cherry_leaves' ? 0xeb9eb7 : 0x67964c
  if (k.includes('glass')) return 0x9ed3ed
  if (/(wood|planks|fence|sign|trapdoor|boat|composter|oak|stripped|log)/.test(k))
    return 0xb88951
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
    if (k === 'falling_block')
      put(0, 0, 0, 16, 16, 16, color(n.BlockState?.Name ?? 'minecraft:sand'))
    else if (k === 'tnt') {
      put(0, 0, 0, 16, 5, 16, red)
      put(0, 5, 0, 16, 6, 16, 0xf9efd9)
      put(0, 11, 0, 16, 5, 16, red)
    } else if (k.includes('minecart')) {
      const c = metal
      // Unfolded panels, rotated around their centers when drawing.
      put(-2, -6, 7, 20, 16, 2, c)
      for (const z of [14, 0]) put(0, 3, z, 16, 8, 2, c)
      for (const x of [9, -9]) put(x, 3, 7, 16, 8, 2, c)
      if (k.includes('hopper')) {
        put(5, 4, 5, 6, 5, 6, metal)
        put(2, 9, 2, 12, 2, 12, metal)
        for (const v of [2, 12]) {
          put(v, 11, 2, 2, 3, 12, metal)
          put(4, 11, v, 8, 3, 2, metal)
        }
      }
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
  } else if (['powered_rail', 'rail', 'detector_rail', 'activator_rail'].includes(k)) {
    const alongX = ['east_west', 'ascending_east', 'ascending_west'].includes(s.shape)
    for (const x of [2, 12]) {
      const c = s.powered === 'true' ? 0xff5636 : k === 'powered_rail' ? 0xd9ad56 : 0x878b99
      if (alongX) put(0, 0.4, x, 16, 0.75, 2, c)
      else put(x, 0.4, 0, 2, 0.75, 16, c)
    }
    for (const z of [2, 7, 12]) {
      if (alongX) put(z, 0.08, 1, 2, 0.32, 14, wood)
      else put(1, 0.08, z, 14, 0.32, 2, wood)
    }
    if (k === 'detector_rail')
      put(4, 0.45, 4, 8, 0.75, 8, s.powered === 'true' ? 0xff5240 : 0x893335)
  } else if (k === 'redstone_wire') {
    const c = Number(s.power) ? 0xff2030 : unpoweredDust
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
  } else if (k.endsWith('_fence_gate')) {
    for (const x of [0, 14]) {
      put(x, 0, 7, 2, 16, 2, wood)
      if (s.open === 'true') {
        put(x, 5, 0, 2, 3, 7, wood)
        put(x, 11, 0, 2, 3, 7, wood)
      }
    }
    if (s.open !== 'true') for (const y of [5, 11]) put(2, y, 7, 12, 3, 2, wood)
  } else if (['furnace', 'smoker', 'blast_furnace'].includes(k)) {
    put(0, 0, 0, 16, 16, 16, stone)
    put(3, 2, -0.1, 10, 5, 0.2, s.lit === 'true' ? 0xff812b : 0x342d2c)
    put(3, 10, -0.1, 10, 3, 0.2, 0x342d2c)
  } else if (k === 'tnt') {
    put(0, 0, 0, 16, 5, 16, red)
    put(0, 5, 0, 16, 6, 16, 0xf9efd9)
    put(0, 11, 0, 16, 5, 16, red)
  } else if (k === 'scaffolding') {
    const bamboo = 0xd9ab52
    for (const x of [0, 14]) for (const z of [0, 14]) put(x, 0, z, 2, 14, 2, bamboo)
    for (const y of s.bottom === 'true' ? [0, 14] : [14]) {
      for (const edge of [0, 14]) {
        put(edge, y, 0, 2, 2, 16, bamboo)
        put(2, y, edge, 12, 2, 2, bamboo)
      }
    }
    for (const z of [3, 7, 11]) put(2, 14.5, z, 12, 1, 2, wood)
  } else if (isPane(k)) {
    const tint = k.endsWith('_bars') ? metal : 0xa6cae4
    put(7, 0, 7, 2, 16, 2, tint)
    if (s.east === 'true') put(9, 0, 7, 7, 16, 2, tint)
    if (s.west === 'true') put(0, 0, 7, 7, 16, 2, tint)
    if (s.north === 'true') put(7, 0, 0, 2, 16, 7, tint)
    if (s.south === 'true') put(7, 0, 9, 2, 16, 7, tint)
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
    if (+s.level > 0)
      put(2, 2, 2, 12, Math.min(13, +s.level * 1.8), 12, s.level === '8' ? 0xc7bb91 : 0x766130)
  } else if (['piston', 'sticky_piston', 'piston_head'].includes(k)) {
    const head = k === 'piston_head'
    if (!head) put(0, 0, 4, 16, 16, 12, metal)
    if (head || s.extended !== 'true') {
      put(0, 0, 0, 16, 16, 4, wood)
      if (k === 'sticky_piston' || s.type === 'sticky')
        put(0.5, 0.5, -0.05, 15, 15, 0.2, 0x8db767)
    }
    if (head || s.extended === 'true') put(6, 6, head ? 4 : 0, 4, 4, head ? 12 : 4, wood)
  } else if (k.endsWith('_stairs')) {
    put(0, s.half === 'top' ? 8 : 0, 0, 16, 8, 16, color(k))
    put(0, s.half === 'top' ? 0 : 8, 0, 16, 8, 8, color(k))
  } else if (k.includes('trapdoor'))
    s.open === 'true'
      ? put(0, 0, 13, 16, 16, 3, wood)
      : put(0, s.half === 'top' ? 13 : 0, 0, 16, 3, 16, wood)
  else if (k.includes('pressure_plate') || k.includes('carpet'))
    put(1, 0, 1, 14, s.powered === 'true' || +s.power > 0 ? 0.5 : 1, 14, color(k))
  else if (k === 'nether_portal')
    s.axis === 'z' ? put(7, 0, 0, 2, 16, 16, color(k)) : put(0, 0, 7, 16, 16, 2, color(k))
  else if (k === 'dropper' || k === 'dispenser' || k === 'observer') {
    put(0.1, 0.1, 0.1, 15.8, 15.8, 15.8, 0x788297)
    put(1, 1, 0, 14, 14, 1, 0x99a4b6)
    put(5, 5, -0.1, 6, 5, 1, 0x32394d)
    put(3, 11, -0.1, 10, 1.5, 1, metal)
    if (k === 'observer') put(6, 6, 15.85, 4, 4, 0.3, s.powered === 'true' ? red : 0x71212b)
  } else if (k === 'redstone_lamp' || k.endsWith('copper_bulb')) {
    put(0, 0, 0, 16, 16, 16, s.lit === 'true' ? 0xffcb67 : 0x573c30)
  } else if (k === 'lever' || k.endsWith('_button')) {
    const on = s.powered === 'true'
    const mount = (
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      c: number,
    ) => {
      if (s.face === 'wall') put(x, z, 16 - y - h, w, d, h, c)
      else put(x, s.face === 'ceiling' ? 16 - y - h : y, z, w, h, d, c)
    }
    if (k === 'lever') {
      mount(4, 0, 3, 8, 3, 10, stone)
      for (let j = 0; j < 4; j++)
        mount(7, 3 + 2 * j, 7 + (on ? j : -j), 2, 3, 2, j === 3 && on ? red : wood)
    } else mount(5, 0, 6, 6, on ? 1 : 2, 4, on ? red : stone)
  } else if (k.endsWith('_leaves') || k.endsWith('glass')) put(0, 0, 0, 16, 16, 16, color(k))
  else if (k === 'daylight_detector') put(0, 0, 0, 16, 6, 16, stone)
  else if (k.endsWith('slab') && s.type !== 'double')
    put(0, s.type === 'top' ? 8 : 0, 0, 16, 8, 16, color(k))
  else put(0.08, 0, 0.08, 15.84, 15.94, 15.84, color(k))
  return list
}
export function xyzText(pos: Vec) {
  return pos.map((v) => +v.toFixed(3)).join(', ')
}
