import { gravityBlock } from './gravity.ts'
import { describeCircuit, staticBlock } from './circuit.ts'
import { simple, type Part } from './litematic.ts'
import { isStorage } from './models.ts'
import { network } from './inspection.ts'
import {
  bodySpecs,
  entityLimit,
  motionEligible,
  primedLimit,
  throwable,
  type LegacyThrow,
} from './motion.ts'
import { resultOf, fuelTicks } from './furnace.ts'

import { mechanics, versions } from './vanilla.ts'
export { versions }
export type ThrowChoice = 'auto' | 'modern' | '1.21.4' | LegacyThrow
// Known additions encountered in 1.21.5 sorter filters. A format version
// alone cannot tell whether any of these items is actually required.
const newerItems = new Set(
  [
    'brown_egg',
    'blue_egg',
    'leaf_litter',
    'firefly_bush',
    'short_dry_grass',
    'tall_dry_grass',
    'bush',
    'wildflowers',
    'cactus_flower',
  ].map((id) => 'minecraft:' + id),
)
const projectileVersions = {
  '1.20.1': 3465,
  '1.21.1': 3955,
  '1.21.4': 4189,
  modern: 0,
}
export function rules(version: number, choice: ThrowChoice) {
  const label = versions.get(version)
  const chosen = choice === 'auto' ? label : choice
  const legacyThrow: LegacyThrow | undefined =
    chosen === '1.20.1' || chosen === '1.21.1' ? chosen : undefined
  // The throw selector controls projectiles only. ItemEntity has a separate
  // precision change, observed in vertical motion with the two local JARs.
  return {
    label,
    dataVersion: version,
    projectileVersion: choice === 'auto' ? version : projectileVersions[choice],
    legacyThrow,
    fixedHitMargin: chosen === '1.21.4' || !!legacyThrow,
    legacyItemDrag: version === 4189,
  }
}

export const assessmentKinds = {
  limit: '需复核',
  setting: '当前设置',
  version: '跨版本提醒',
  scope: '模拟范围',
}
type Kind = keyof typeof assessmentKinds

// Session keeps original indices intact when appending drops and piston heads.
export function assess(
  parts: Part[],
  physics: boolean,
  transport: boolean,
  version = 0,
  {
    waterFlow = false,
    explosions = false,
    daylight = false,
    noDrops = false,
    playerThrows = false,
  } = {},
) {
  const groups = new Map<string, { count: number; index: number; kind: Kind }>()
  const add = (message: string, index: number, kind: Kind = 'limit') => {
    const group = groups.get(message)
    if (group) group.count++
    else groups.set(message, { count: 1, index, kind })
  }
  const table = mechanics(version)
  const entities: Part[] = [],
    stores: Part[] = []
  const entityIndices: number[] = [],
    storeIndices: number[] = []
  let hasThrows = playerThrows
  for (const [index, p] of parts.entries()) {
    const id = simple(p.id)
    if (p.items?.some((it) => newerItems.has(it.id)))
      add('库存含 1.21.4 没有的物品，旧版可能丢失筛选样本或改变比较器信号', index, 'version')
    if (p.kind === 'entity') {
      entities.push(p)
      entityIndices.push(index)
      hasThrows ||= throwable.test(id)
      continue
    }
    if (gravityBlock(id))
      add(
        physics
          ? '支撑变化会触发下落，混凝土粉末可遇水凝固。未计算砸伤或铁砧损坏'
          : '实体运动已关闭，重力方块不会下落',
        index,
        physics ? 'scope' : 'setting',
      )
    if (id === 'piston' || id === 'sticky_piston')
      add(
        '已按两版原版样例核对活塞推拉与碰撞。多活塞同刻争用、短脉冲仍需按实际布局复核',
        index,
        'scope',
      )
    if (id === 'scaffolding')
      add(
        physics
          ? '脚手架逐刻更新支撑距离和底面，可失稳下落'
          : '脚手架会更新支撑，实体运动关闭时无法模拟下落',
        index,
        physics ? 'scope' : 'setting',
      )
    if (table.leaves.has(id))
      add('树叶与原木的距离变化会逐格传播，未模拟随机刻腐烂', index, 'scope')
    if (id === 'daylight_detector')
      add(
        daylight
          ? '正午遮光每 20 gt 采样一次，不含天气、昼夜和光照传播延迟'
          : '正午遮光测试已关闭，阳光探测器不会随遮挡变化',
        index,
        daylight ? 'scope' : 'setting',
      )
    if (id === 'nether_portal')
      add(
        physics
          ? '不模拟跨维度运输。船筏触门后保留船和货物，掉落物在下一实体刻离开模拟'
          : '不模拟跨维度运输，实体运动已关闭',
        index,
      )
    else if (id === 'moving_piston')
      add('投影含运动中的活塞占位方块，暂不恢复原存档中的移动进度', index)
    else if (staticBlock(id)) add('缺少行为规则，按静态方块处理', index)
    if (id.endsWith('_shelf') && p.id.startsWith('minecraft:'))
      add('1.21.4 没有这种置物架，无法按原样还原。Lens 未模拟置物架交互', index)
    if (
      id === 'water' ||
      id === 'lava' ||
      id === 'bubble_column' ||
      p.state.waterlogged === 'true'
    )
      add(
        waterFlow
          ? '按主世界规则模拟水流、熔岩和接触成石。投影边界封闭，截断水道可能改变流向'
          : '动态水流与熔岩已关闭。已有水位仍可影响运动，不模拟持续扩散和接触成石',
        index,
        waterFlow ? 'scope' : 'setting',
      )
    if (id === 'tnt')
      add(
        physics
          ? explosions
            ? 'TNT 同时点燃上限 ' +
              primedLimit +
              ' 个。支持冲击、破坏和连锁点燃，复制结构与复杂遮挡需复核'
            : '模拟爆炸破坏已关闭，TNT 引信结束后移除，无爆炸冲击或地形破坏'
          : '实体运动已关闭，TNT 不会点燃',
        index,
        physics && explosions ? 'scope' : 'setting',
      )
    if (id === 'dispenser' && physics && transport)
      add('发射器可放置矿车、船筏和潜影盒，可收放水源和熔岩源，未模拟射箭', index, 'scope')
    if (id === 'crafter' && transport)
      add(
        '合成器支持原木制板、木板合成箱子和空潜影盒，其他配方与自定义物品保留原料',
        index,
        'scope',
      )
    if (!physics && transport && (id === 'dispenser' || id === 'dropper' || id === 'crafter'))
      add('实体运动已关闭，需抛出或放置的物品留在原槽', index, 'setting')
    if (isStorage(p)) {
      stores.push(p)
      storeIndices.push(index)
    }
  }
  const active = new Map((physics ? bodySpecs(entities) : []).map((b) => [b.index, b]))
  for (const [i, p] of entities.entries()) {
    const index = entityIndices[i],
      body = active.get(i)
    if (!physics) add('实体运动已关闭，位置保持不变', index, 'setting')
    else if (!body)
      add(
        motionEligible(p) && active.size === entityLimit
          ? '超出运动上限 ' + entityLimit + '，该实体保持静态'
          : '静态实体，未模拟生物 AI 或其他行为',
        index,
      )
    else {
      if (throwable.test(body.id))
        add(
          '投掷物可检测盔甲架、矿车和发射的船筏。保留命中点，不模拟伤害、乘客或投掷者豁免',
          index,
          'scope',
        )
      if (body.id === 'ender_pearl') add('末影珍珠仅模拟轨迹，不传送或加载区块', index)
      if (body.id.endsWith('minecart'))
        add(
          '矿车间碰撞及普通矿车与盔甲架的推挤按默认规则近似模拟，未模拟载客和实验性改进',
          index,
          'scope',
        )
      if (p.nbt?.Passengers?.length) add('未模拟乘客和骑乘关系', index)
      if (
        Array.isArray(p.nbt?.Motion) &&
        p.nbt.Motion.some((v: number) => !Number.isFinite(v) || Math.abs(v) > 4)
      )
        add('异常速度已归零或限制在每轴 ±4 格/gt', index)
      if (body.id === 'hopper_minecart' || body.id === 'chest_minecart') {
        if (!transport) add('物品运输已关闭，库存保持不变', index, 'setting')
        else if (!body.cargo) add('矿车库存缺失或无效，不参与运输', index)
      }
    }
  }
  if (stores.length) {
    const { cells } = describeCircuit(stores, network(stores), version)
    for (const [i, c] of cells.entries()) {
      const index = storeIndices[i]
      if (c.id === 'jukebox' && !c.stock) {
        add('唱片机的唱片或曲目数据不完整，保留原状', index)
        continue
      }
      if (c.analog === undefined) add('库存未知，比较器按 0 处理', index)
      if (!transport) add('物品运输已关闭，库存保持不变', index, 'setting')
      else if (!c.stock) add('库存不完整或容器类型未支持，不参与运输', index)
      else if (c.id.endsWith('shulker_box') && !c.deployed)
        add('潜影盒有额外数据，暂不模拟活塞破盒', index)
      else if (
        c.stock.furnace &&
        c.stock.items.some(
          (it) =>
            (it.slot === 0 && !resultOf(it, c.id, table)) ||
            (it.slot === 1 &&
              !fuelTicks(it, c.id, table) &&
              !['minecraft:bucket', 'minecraft:water_bucket'].includes(it.id)),
        )
      )
        add('熔炉内有未识别的配方或燃料', index)
    }
  }
  const notes = []
  if (physics && noDrops) notes.push('破坏不生成掉落物，含容器内的物品。请勿据此估算回收量。')
  if (physics && playerThrows)
    notes.push('载入的回放含玩家投珠。仅模拟出手和弹道，不传送玩家或加载区块。')
  const sections = (Object.keys(assessmentKinds) as Kind[])
    .map((kind) => ({
      kind,
      label: assessmentKinds[kind],
      entries: [...groups].filter(([, group]) => group.kind === kind),
    }))
    .filter(({ entries }) => entries.length)
  const limits = sections.find((s) => s.kind === 'limit')?.entries.length ?? 0
  const settings = sections.find((s) => s.kind === 'setting')?.entries.length ?? 0
  return { groups: [...groups], hasThrows, notes, sections, limits, settings }
}
