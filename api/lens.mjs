import { defaultSeed } from '../src/random.ts'
import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isInput, isPulseInput, maxProbes, historyLimit } from '../src/circuit.ts'
import { rules } from '../src/compatibility.ts'
import { decode, simple } from '../src/litematic.ts'
import {
  decodeRecording,
  encodeRecording,
  seededRecording,
  lensVersion,
  recordLimit,
  validateTargets,
} from '../src/recording.ts'
import { traceTick } from '../src/micro-replay.ts'
import { analyzeProbe } from '../src/probe.ts'
import { scanSeeds } from '../src/seed-scan.ts'
import { scanPositions } from '../src/scan.ts'
import { prepareSession } from '../src/session-setup.ts'
import { Circuit } from '../src/simulator.ts'
import { scanDoor } from './door.mjs'

function integer(n, name, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(n) || n < min || n > max)
    throw RangeError(name + ' 必须是 ' + min + ' 至 ' + max + ' 的整数')
  return n
}
function coordinate(pos) {
  if (!Array.isArray(pos) || pos.length !== 3) throw TypeError('需要三个整数坐标')
  return Array.from(pos, (n) => integer(n, '坐标', -2147483648, 2147483647))
}
async function open(path, options) {
  const file = path instanceof URL ? fileURLToPath(path) : path
  const meta = await stat(file)
  if (!meta.isFile() || meta.size > recordLimit) throw Error('文件过大或不是普通文件')
  return from(await readFile(file), { name: basename(file), ...options })
}
async function from(bytes, options = {}) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > recordLimit)
    throw TypeError('需要有效的投影或回放字节')
  const raw = new Uint8Array(bytes)
  const name = options.name ?? 'projection.litematic'
  if (typeof name !== 'string' || name.length > 1024)
    throw TypeError('投影名称必须是 1024 字符以内的字符串')
  const saved =
    raw.length >= 4 && new DataView(raw.buffer).getUint32(0) === 0x4c454e53
      ? await decodeRecording(raw)
      : undefined
  const scene = saved?.scene ?? decode(raw, name)
  const record = saved?.record ?? {
    tick: 0,
    end: 0,
    speed: 1,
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
  }
  for (const key of [
    'physics',
    'transport',
    'daylight',
    'waterFlow',
    'explosions',
    'noDrops',
    'refreshOnLoad',
  ]) {
    if (options[key] !== undefined) {
      if (typeof options[key] !== 'boolean') throw TypeError(key + ' 必须是布尔值')
      record[key] = options[key]
    }
  }
  if (options.seed !== undefined) record.seed = integer(options.seed, 'seed', 0, 0xffffffff)
  if (record.explosions && !record.physics) throw Error('模拟爆炸破坏需要开启实体运动')
  if (record.explosions) record.seed ??= defaultSeed
  if (options.throwChoice !== undefined) {
    if (!['auto', 'modern', '1.21.4', '1.21.1', '1.20.1'].includes(options.throwChoice))
      throw TypeError('未知投掷物规则')
    record.throwChoice = options.throwChoice
  }
  if (!record.physics && record.actions.some((a) => a.type === 'launch' || a.type === 'throwPearl'))
    throw Error('回放含实体发射操作，不能关闭实体模拟')
  record.origin = coordinate(options.origin ?? record.origin)
  const { spec, bodies, entities, capacity, blocks } = prepareSession(
    scene,
    record.physics,
    record.transport,
    record.waterFlow,
    record.actions.some((a) => a.type === 'throwPearl'),
  )
  const cells = spec.cells
  validateTargets(record, cells, entities.length, capacity)
  const { physics, transport, daylight, origin, refreshOnLoad, initialChunks: chunks } = record
  const config = {
    physics,
    transport,
    daylight,
    seed: record.seed,
    explosions: record.explosions,
    noDrops: record.noDrops,
    waterFlow: record.waterFlow ? { min: scene.min, max: scene.max } : undefined,
    origin,
    refreshOnLoad,
    chunks,
    ...rules(scene.version, record.throwChoice),
  }
  const original = saved ? saved.source : raw
  const originalName = saved ? saved.base.name : name
  const handles = new Map()
  const snapshots = new WeakMap()
  let probes = record.probes.slice()
  let actions = record.actions
  let cursor = 0
  let sim
  let testing = false
  function writable() {
    if (testing) throw Error('runUntil 条件内只能读取模拟状态')
  }
  function play(run, timeline, next, target) {
    for (;;) {
      while (timeline[next]?.tick === run.tick) {
        run.applyAction(timeline[next++])
      }
      if (run.tick === target) return next
      run.step(Math.min(target, timeline[next]?.tick ?? target) - run.tick)
    }
  }
  function advance(target) {
    cursor = play(sim, actions, cursor, target)
  }
  function reset(tick) {
    cursor = 0
    sim = new Circuit(cells, bodies, config)
    advance(tick)
  }
  // Do not automatically run an unbounded timeline from an imported file.
  // A caller may explicitly supply a start tick or step from tick zero.
  if (options.tick === undefined && record.tick > 1_000_000)
    throw RangeError('超长回放，请显式设置起始 tick')
  reset(integer(options.tick ?? record.tick, 'tick'))
  function replay(tick) {
    integer(tick, '历史刻', 0, sim.tick)
    return {
      type: 'micro',
      deep: true,
      cells,
      bodies,
      options: config,
      actions: actions.slice(0, cursor),
      tick,
    }
  }
  function history(index, tick = sim.tick) {
    const { probe } = traceTick({ ...replay(tick), probeIndex: index })
    const { rows, pulses, rhythm } = analyzeProbe(probe)
    return { index, end: tick, ...probe, rows, pulses, rhythm }
  }
  function append(action) {
    // A new action branches at the current tick, after already applied inputs.
    if (cursor < actions.length) actions = actions.slice(0, cursor)
    actions.push(action)
    cursor++
  }
  function operate(index, control, value = 0) {
    writable()
    if (!sim.canOperate(index)) throw Error('方块已移走或正在移动')
    const k = sim.kind[index]
    const valid =
      control === 'toggle'
        ? isInput(k, sim.cells[index].id)
        : control === 'cycle'
          ? k === 'comparator' || k === 'repeater'
          : control === 'pulse'
            ? isPulseInput(k)
            : control === 'level'
              ? k === 'analog'
              : control === 'update' || control === 'neighbors'
    if (!valid) throw TypeError('该元件不支持操作 ' + control)
    integer(value, '输入值', 0, control === 'pulse' ? 1200 : control === 'level' ? 15 : 0)
    sim.input(index, control, value)
    append({ tick: sim.tick, type: 'input', index, control, value })
  }
  function byIndex(index) {
    integer(index, '元件编号', 0, cells.length - 1)
    if (!handles.has(index)) {
      const handle = Object.freeze({
        index,
        get id() {
          return sim.cells[index].id
        },
        get pos() {
          return [...sim.cells[index].pos]
        },
        get state() {
          return { ...sim.cells[index].state }
        },
        get power() {
          return sim.power[index]
        },
        get hidden() {
          return !!sim.cells[index].hidden
        },
        get extended() {
          return sim.cells[index].state.extended === 'true'
        },
        get inventory() {
          const stock = sim.cells[index].stock
          return stock?.items.map(({ slot, id, count }) => ({
            slot,
            id,
            count,
          }))
        },
        read() {
          return {
            index,
            id: this.id,
            pos: this.pos,
            state: this.state,
            power: this.power,
            hidden: this.hidden,
            inventory: this.inventory,
            bud: structuredClone(sim.bud.get(index)),
          }
        },
        input(control, value = 0) {
          operate(index, control, value)
        },
        toggle() {
          operate(index, 'toggle')
        },
        pulse(width) {
          integer(width, '脉宽', 0, 1200)
          operate(index, 'pulse', width)
        },
        history(tick) {
          return history(index, tick)
        },
        inputs(tick) {
          const h = history(index, tick)
          return h.events.filter((e) => e.inputs !== undefined)
        },
        traceCause(tick = sim.tick, order, lookback) {
          if (order === undefined) {
            const e = history(index, tick).events.at(-1)
            if (!e) return undefined
            tick = e.tick
            order = e.order
          }
          const path = api.trace(tick, order, lookback)
          if (path.steps[0].entity || path.steps[0].index !== index)
            throw Error('事件不属于所选元件')
          return path
        },
      })
      handles.set(index, handle)
    }
    return handles.get(index)
  }
  function owned(block) {
    if (!block || !handles.has(block.index) || handles.get(block.index) !== block)
      throw TypeError('请使用本次模拟的方块')
    return block.index
  }
  function serialize(tick, timeline, watch, end, focus) {
    const { editing, hitOrder, cursor: oldCursor, ...base } = record
    return encodeRecording(originalName, original, {
      ...base,
      tick,
      end,
      actions: timeline,
      probes: watch,
      scopeOpen: watch.length > 0,
      cursor: focus,
    })
  }
  const api = Object.freeze({
    get tick() {
      return sim.tick
    },
    get pending() {
      return sim.pending
    },
    get movingPistons() {
      return sim.movingPistons
    },
    get probes() {
      return probes.map((p) => byIndex(p.index))
    },
    info() {
      return {
        version: lensVersion,
        sourceVersion: saved?.version,
        dataVersion: scene.version,
        tick: sim.tick,
        origin: [...origin],
        physics,
        transport,
        daylight,
        waterFlow: !!record.waterFlow,
        seed: record.seed ?? defaultSeed,
        explosions: !!record.explosions,
        noDrops: !!record.noDrops,
        blasts: structuredClone(sim.blasts),
        refreshOnLoad,
        throwChoice: record.throwChoice,
        blocks: blocks.length,
        entities: entities.length,
        simulatedEntities: sim.entityReadings().length,
        unsupported: structuredClone(spec.unsupported),
        unknownInventories: spec.unknown,
        excludedInventories: spec.excluded,
        probes: probes.map((p) => ({
          slot: p.slot,
          ...byIndex(p.index).read(),
        })),
      }
    },
    byIndex,
    at(x, y, z) {
      const index = sim.blockIndex(coordinate([x, y, z]))
      return index < 0 ? undefined : byIndex(index)
    },
    find(id) {
      if (typeof id !== 'string' || !id.length) throw TypeError('需要方块 ID')
      const key = simple(id)
      return sim.cells.flatMap((c, i) => (!c.hidden && c.id === key ? [byIndex(i)] : []))
    },
    entities() {
      return sim.entityReadings()
    },
    throwPearl(player) {
      writable()
      const input = structuredClone(player)
      const index = sim.throwPearl(input)
      append({ tick: sim.tick, type: 'throwPearl', player: input })
      return index
    },
    launch(index, velocity) {
      writable()
      if (!sim.entityReadings().some((b) => b.index === index && b.state !== 'portal'))
        throw RangeError('没有可设置速度的对应实体')
      if (
        !Array.isArray(velocity) ||
        velocity.length !== 3 ||
        !Array.from(velocity).every((v) => Number.isFinite(v) && Math.abs(v) <= 4)
      )
        throw RangeError('速度需要三个 -4 至 4 之间的数值')
      sim.launch(index, velocity)
      append({
        tick: sim.tick,
        type: 'launch',
        index,
        velocity: [...velocity],
      })
    },
    probe(block) {
      writable()
      const index = owned(block)
      if (probes.some((p) => p.index === index)) return block
      if (probes.length >= maxProbes || sim.kind[index] === 'passive')
        throw Error('探针已满或方块不支持探针')
      let slot = 0
      while (probes.some((p) => p.slot === slot)) slot++
      probes = [...probes, { index, slot, trigger: 'off', target: 15 }].sort(
        (a, b) => a.slot - b.slot,
      )
      return block
    },
    unprobe(block) {
      writable()
      const index = owned(block)
      probes = probes.filter((p) => p.index !== index)
    },
    step(count = 1) {
      writable()
      integer(count, '步数', 0, Number.MAX_SAFE_INTEGER - sim.tick)
      advance(sim.tick + count)
      return sim.tick
    },
    runUntil(predicate, limit) {
      writable()
      integer(limit, '最大步数', 0, Number.MAX_SAFE_INTEGER - sim.tick)
      for (let i = 0; i <= limit; i++) {
        if (i) advance(sim.tick + 1)
        testing = true
        try {
          const result = predicate(api)
          if (typeof result !== 'boolean') throw TypeError('runUntil 条件必须同步返回布尔值')
          if (result) return true
        } finally {
          testing = false
        }
      }
      return false
    },
    snapshot() {
      const token = Object.freeze({ tick: sim.tick })
      snapshots.set(token, {
        actions: actions.slice(),
        probes: probes.slice(),
      })
      return token
    },
    restore(token) {
      writable()
      const state = snapshots.get(token)
      if (!state) throw TypeError('快照不属于当前模拟')
      actions = state.actions.slice()
      probes = state.probes.slice()
      reset(token.tick)
      return sim.tick
    },
    scheduledTicks() {
      return sim.scheduledTicks()
    },
    micro(tick = sim.tick) {
      return traceTick(replay(tick))
    },
    trace(tick, order, lookback) {
      integer(order, '事件编号', 1)
      if (lookback !== undefined) integer(lookback, '回看范围', 1, historyLimit)
      const path = traceTick({
        ...replay(tick),
        causeOrder: order,
        lookback,
      }).path
      if (!path) throw RangeError('找不到该游戏刻的事件')
      return path
    },
    scan(axis, stride = 1) {
      integer(axis, '坐标轴', 0, 2)
      integer(stride, '间距', -2147483648, 2147483647)
      if (!stride) throw RangeError('间距不能为零')
      const last = [...origin]
      last[axis] += 15 * stride
      coordinate(last)
      return [
        ...scanPositions({
          ...replay(sim.tick),
          type: 'scan',
          axis,
          stride,
          origin,
        }),
      ]
    },
    scanSeeds(options) {
      const settings = structuredClone(options)
      const base = {
        ...record,
        actions: actions.slice(),
        probes: probes.slice(),
        end: Math.max(record.end, sim.tick, actions.at(-1)?.tick ?? 0),
      }
      const result = scanSeeds({
        type: 'seeds',
        cells,
        bodies,
        options: config,
        actions: base.actions,
        config: settings,
      })
      const tested = new Set(result.trials.map((t) => t.seed))
      const tick = settings.tick
      return {
        ...result,
        async replay(seed) {
          if (!tested.has(seed)) throw Error('该种子不在本次实验中')
          return encodeRecording(originalName, original, seededRecording(base, seed, tick))
        },
      }
    },
    scanDoor(options) {
      const start = sim.tick
      const prefix = actions.slice(0, cursor)
      const watch = probes.slice()
      const fork = () => {
        const branch = new Circuit(cells, bodies, config)
        play(branch, prefix, 0, start)
        return branch
      }
      const save = (tick, extra, focus) => serialize(tick, prefix.concat(extra), watch, tick, focus)
      return scanDoor(sim, options, fork, save, watch, api.info())
    },
    serialize() {
      return serialize(
        sim.tick,
        actions,
        probes,
        Math.max(record.end, sim.tick, actions.at(-1)?.tick ?? 0),
      )
    },
  })
  return api
}
export const Lens = Object.freeze({ version: lensVersion, open, from })
