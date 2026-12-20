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

export const versions = new Map([
  [3465, '1.20.1'],
  [3955, '1.21.1'],
  [4189, '1.21.4'],
  [4438, '1.21.7'],
  [4671, '1.21.11'],
  [4903, '26.2'],
  [5136, '26.4'],
])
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
export function rules(version: number, choice: ThrowChoice) {
  const label = versions.get(version)
  const chosen = choice === 'auto' ? label : choice
  const legacyThrow: LegacyThrow | undefined =
    chosen === '1.20.1' || chosen === '1.21.1' ? chosen : undefined
  // The throw selector controls projectiles only. ItemEntity has a separate
  // precision change, observed in vertical motion with the two local JARs.
  return {
    label,
    legacyThrow,
    fixedHitMargin: chosen === '1.21.4' || !!legacyThrow,
    legacyItemDrag: version === 4189,
  }
}

// Session keeps original indices intact when appending drops and piston heads.
export function assess(parts: Part[], physics: boolean, transport: boolean) {
  const groups = new Map<string, { count: number; index: number }>()
  const add = (message: string, index: number) => {
    const group = groups.get(message)
    if (group) group.count++
    else groups.set(message, { count: 1, index })
  }
  const entities: Part[] = [],
    stores: Part[] = []
  const entityIndices: number[] = [],
    storeIndices: number[] = []
  let hasThrows = false
  for (const [index, p] of parts.entries()) {
    const id = simple(p.id)
    if (p.items?.some((it) => newerItems.has(it.id)))
      add('库存含 1.21.4 没有的物品，旧版可能丢失筛选样本或改变比较器信号', index)
    if (p.kind === 'entity') {
      entities.push(p)
      entityIndices.push(index)
      hasThrows ||= throwable.test(id)
      continue
    }
    if (id === 'piston' || id === 'sticky_piston')
      add('活塞的更新顺序和移动碰撞为近似模拟，建议复核短脉冲和同时动作', index)
    if (id === 'nether_portal')
      add('不模拟跨维度运输，发射的船筏接触下界传送门后停在边界，保留船和货物', index)
    else if (id === 'moving_piston')
      add('投影含运动中的活塞占位方块，暂不恢复原存档中的移动进度', index)
    else if (staticBlock(id)) add('缺少行为规则，按静态方块处理', index)
    if (id.endsWith('_shelf') && p.id.startsWith('minecraft:'))
      add('1.21.4 没有这种置物架，无法按原样还原。Lens 未模拟置物架交互', index)
    if (transport && (id === 'jukebox' || id === 'composter'))
      add('暂不模拟唱片机和堆肥桶的物品交换，朝向它们的投掷器保留物品', index)
    if (id === 'water' || id === 'bubble_column' || p.state.waterlogged === 'true')
      add('水流按局部水位估算，可收放水桶，部分方块移动后能由相邻水源补水，未模拟水流扩散', index)
    if (id === 'tnt')
      add(
        physics
          ? 'TNT 复制近似模拟，最多同时点燃 ' +
              primedLimit +
              ' 个，80 gt 引信结束后移除，不破坏地形'
          : '实体运动已关闭，TNT 不会点燃',
        index,
      )
    if (id === 'dispenser' && physics && transport)
      add('发射器可放置矿车、船筏和潜影盒，可收放水源和熔岩源，未模拟液体扩散和射箭', index)
    if (id === 'crafter' && transport)
      add('合成器支持原木制板、木板合成箱子和空潜影盒，其他配方与自定义物品保留原料', index)
    if (!physics && transport && (id === 'dispenser' || id === 'dropper' || id === 'crafter'))
      add('实体运动已关闭，需抛出或放置的物品留在原槽', index)
    if (isStorage(p)) {
      stores.push(p)
      storeIndices.push(index)
    }
  }
  const active = new Map((physics ? bodySpecs(entities) : []).map((b) => [b.index, b]))
  for (const [i, p] of entities.entries()) {
    const index = entityIndices[i],
      body = active.get(i)
    if (!physics) add('实体运动已关闭，位置保持不变', index)
    else if (!body)
      add(
        motionEligible(p) && active.size === entityLimit
          ? '超出运动上限 ' + entityLimit + '，该实体保持静态'
          : '静态实体，未模拟生物 AI 或其他行为',
        index,
      )
    else {
      if (throwable.test(body.id))
        add('投掷物可检测盔甲架、矿车和发射的船筏。保留命中点，不模拟伤害、乘客或投掷者豁免', index)
      if (body.id === 'ender_pearl') add('末影珍珠仅模拟轨迹，不传送或加载区块', index)
      if (body.id.endsWith('minecart'))
        add('矿车间碰撞及普通矿车与盔甲架的推挤按默认规则近似模拟，未模拟载客和实验性改进', index)
      if (p.nbt?.Passengers?.length) add('未模拟乘客和骑乘关系', index)
      if (
        Array.isArray(p.nbt?.Motion) &&
        p.nbt.Motion.some((v: number) => !Number.isFinite(v) || Math.abs(v) > 4)
      )
        add('异常速度已归零或限制在每轴 ±4 格/gt', index)
      if (body.id === 'hopper_minecart' || body.id === 'chest_minecart') {
        if (!transport) add('物品运输已关闭，库存保持不变', index)
        else if (!body.cargo) add('矿车库存缺失或无效，不参与运输', index)
      }
    }
  }
  if (stores.length) {
    const { cells } = describeCircuit(stores, network(stores))
    for (const [i, c] of cells.entries()) {
      const index = storeIndices[i]
      if (c.analog === undefined) add('库存未知，比较器按 0 处理', index)
      if (!transport) add('物品运输已关闭，库存保持不变', index)
      else if (!c.stock) add('库存不完整或容器类型未支持，不参与运输', index)
      else if (c.id.endsWith('shulker_box') && !c.deployed)
        add('潜影盒有额外数据，暂不模拟活塞破盒', index)
      else if (
        c.id === 'furnace' &&
        c.stock.items.some(
          (it) =>
            (it.slot === 0 && !resultOf(it)) ||
            (it.slot === 1 &&
              !fuelTicks(it) &&
              !['minecraft:bucket', 'minecraft:water_bucket'].includes(it.id)),
        )
      )
        add('熔炉内有未识别的配方或燃料', index)
    }
  }
  return { groups: [...groups], hasThrows }
}
