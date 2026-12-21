import {
  component,
  conducts,
  isInput,
  readLevel,
  type Cell,
  type Frame,
  type Review,
  type ReviewKind,
  type Control,
  type PistonStatus,
  type Change,
  type BudState,
  type SimulationOptions,
  type Action as SimulationAction,
} from './circuit.ts'
import type { MicroLog, Phase, Supply } from './micro.ts'
import type { Props, Vec } from './litematic.ts'
import {
  delta,
  directions as names,
  pistonLayout,
  planPiston,
  shift,
  wetPayload,
} from './pistons.ts'
import { isPane, connectionMask, noteInstrument } from './panes.ts'
import {
  containsWater,
  gravityBlock,
  liquidWater,
  powder,
  powderContact,
  replaces,
} from './gravity.ts'
import { BlockDrops } from './drops.ts'
import { attached, canShed, floorCoral, isCarpet } from './fragile.ts'
import { Explosion } from './explosion.ts'
import { defaultSeed, validSeed, BlastRandom } from './random.ts'
import { pearlShot, type PearlThrow } from './player-throw.ts'
import { MotionWorld, type BodySpec } from './motion.ts'
import { BlockIndex } from './spatial.ts'
import { mechanics } from './vanilla.ts'
import { waterLayout, fluidDelay, WaterFlow, type Fluid, type Product } from './flow.ts'
import { NoonLight } from './skylight.ts'
import { Transport } from './transport.ts'
import { connected, switchRail, track } from './rails.ts'
import { ChunkSchedule, type ChunkPlan } from './placement.ts'
import {
  neighborOrder,
  shapeOrder,
  dustCenters,
  torchCenters,
  NeighborUpdates,
  TickQueue,
  type Scheduled,
  type Action,
  type Priority,
} from './ticks.ts'

// Paired axis indices: d ^ 1 is the opposite face. Diodes face their input.
const UP = 4,
  DOWN = 5
const level = (n: number) => Math.max(0, Math.min(15, Math.trunc(n) || 0))
const isDiode = (k: string) => k === 'repeater' || k === 'comparator'
type Motion = {
  cause?: number
  base: number
  status: PistonStatus
  payload: number[]
  head: number
  move: number
  wetFront?: number
}
export class Circuit {
  cells: Cell[]
  kind: string[]
  facing: Int8Array
  support: Int8Array
  adjacent: Int32Array
  conductor: Uint8Array
  power: Uint8Array
  tick = 0
  onWrite?: (
    index: number,
    before: number,
    after: number,
    props: Props,
    detail?: string,
    inputs?: Supply[],
  ) => void
  private index: BlockIndex
  private pistonChecks = new Map<number, boolean | { extend: boolean; cause: number }>()
  private watchPower = new Set<number>()
  private hasBuds = false
  bud = new Map<number, BudState>()
  private motions = new Map<number, Motion>()
  // New moving pistons register after the original block entities. A row
  // released by a short pulse keeps its place relative to other pistons.
  private motionOrder = new Set<Motion>()
  private blocked = new Map<number, string>()
  // Bound the summary independently of run length. Capture transitions in
  // the worker so a 20-gt batch and a replay see the same time and location.
  private reviews = new Map<ReviewKind, Review>()
  private review(
    kind: ReviewKind,
    index: number,
    pos = this.cells[index].pos,
    id = this.cells[index].id,
  ) {
    const count = (this.reviews.get(kind)?.count ?? 0) + 1
    this.reviews.set(kind, {
      kind,
      count,
      tick: this.tick,
      index,
      pos: [...pos],
      id,
    })
  }
  private moving = new Set<number>()
  private placingPayload = false
  private offsets = new Map<number, Vec>()
  private displaced = new Set<number>()
  private dirty = new NeighborUpdates<
    number | { i: number; from?: Vec; via?: Vec; cause?: number }
  >()
  private micro?: MicroLog
  phase: Phase = 'load'
  private stage(p: Phase) {
    this.phase = p
    if (this.micro) {
      this.micro.phase = p
      this.micro.current = undefined
    }
  }
  setEventLog(log: MicroLog) {
    this.micro = log
    if (this.world) this.world.micro = log
    if (this.transport) this.transport.micro = log
    log.cells = this.cells
    log.phase = this.phase
  }
  trace(log: MicroLog) {
    this.setEventLog(log)
    if (log.result.probe) log.result.probe.initial = this.power[log.probeIndex!]
    this.onWrite = (index, before, after, props, detail, inputs) => {
      const state =
        before === after
          ? Object.entries(props)
              .map(([k, v]) => k + '=' + v)
              .join(', ')
          : before + ' → ' + after
      const id = log.write(
        index,
        before,
        after,
        detail ? detail + (before !== after ? ' · ' + state : '') : state,
        inputs,
      )
      if (id && Object.keys(props).length) log.current = id
    }
  }
  private queued: Uint8Array
  private changed = new Set<number>()
  private events = new TickQueue()
  private flow?: WaterFlow
  private waterTicks = new TickQueue()
  private burns = new Map<number, number[]>()
  private initializing = true
  private failedPrime?: { count: number; tick: number; pos: Vec }
  private slopes = new Map<number, { wire: number; above: boolean }[]>()
  private dustOrder = new Map<number, number[]>()
  private readonly origin: Vec
  private readonly chunks: ChunkSchedule
  private rewired = 0
  blasts?: Frame['blasts']
  private world?: MotionWorld
  private readonly options: SimulationOptions
  private throws = 0
  private drops?: BlockDrops
  private readonly noDrops: boolean
  // Only batch experiments collect coordinates. Normal playback keeps counters.
  onBlastRemoval?: (pos: Vec) => void
  private resolvingBlast = false
  private removedBlocks = 0
  private hardened = new Set<number>()
  private transport?: Transport
  private ticking = false
  private contacts?: Map<number, number>
  private sky?: NoonLight
  private readonly table: ReturnType<typeof mechanics>
  private readonly hasPanes: boolean
  private readonly hasWalls: boolean
  private detectors: number[] = []
  private cartSignals = new Map<number, number>()
  constructor(
    source: Cell[],
    bodies: BodySpec[] = [],
    options: SimulationOptions = {},
    log?: MicroLog,
  ) {
    this.options = options
    this.table = mechanics(options.dataVersion)
    this.noDrops = !!options.noDrops && options.physics !== false
    const seed = options.seed ?? defaultSeed
    if (!validSeed(seed)) throw RangeError('模拟种子必须是 0 到 4294967295 的整数')
    this.origin = options.origin ? [...options.origin] : [0, 0, 0]
    this.chunks = new ChunkSchedule(this.origin, options.chunks)
    source = waterLayout(pistonLayout(source), options.waterFlow)
    const n = source.length
    this.cells = source.map((p) => ({ ...p, state: { ...p.state } }))
    this.index = new BlockIndex(source)
    this.hasPanes = source.some((c) => isPane(c.id))
    this.hasWalls = source.some((c) => c.id.endsWith('_wall'))
    this.kind = source.map((p) => component(p.id))
    this.power = Uint8Array.from(source, (p) => level(p.saved ?? readLevel(p.id, p.state)))
    this.conductor = Uint8Array.from(source, (p) => Number(conducts(p)))
    this.adjacent = new Int32Array(n * 6).fill(-1)
    this.facing = Int8Array.from(source, (p) =>
      Math.max(
        0,
        names.indexOf(
          p.id === 'crafter' ? (p.state.orientation?.split('_')[0] ?? 'north') : p.state.facing,
        ),
      ),
    )
    this.support = Int8Array.from(source, (p, i) =>
      p.id.endsWith('wall_torch') ||
      p.id === 'ladder' ||
      p.id === 'tripwire_hook' ||
      p.state.face === 'wall'
        ? this.facing[i] ^ 1
        : p.state.face === 'ceiling'
          ? UP
          : DOWN,
    )
    if (log) {
      this.micro = log
      log.cells = this.cells
    }
    if (options.waterFlow)
      this.flow = new WaterFlow(
        {
          cells: this.cells,
          at: this.at,
          moving: this.moving,
          closed: (i, d) => this.blocksWater(i, d),
          change: (i, pos, level, fluid, slow) => this.changeFluid(i, pos, level, fluid, slow),
          form: (i, product, target) => this.formBlock(i, product, target),
          wash: (i, fluid) =>
            fluid === 'lava' ? this.removeBlock(i, '熔岩冲毁') : this.breakBlock(i, '水流冲刷'),
          overflow: (i, pos, fluid) => this.review('flowLimit', i, pos, fluid),
        },
        options.waterFlow,
        seed,
        this.table.version,
      )
    this.queued = new Uint8Array(n)
    for (let i = 0; i < n; i++) {
      if (source[i].hidden) continue
      const [x, y, z] = source[i].pos
      for (let d = 0; d < 6; d++) {
        const delta = d & 1 ? -1 : 1
        const a = x + (d < 2 ? delta : 0),
          c = z + (d >= 2 && d < 4 ? delta : 0)
        this.adjacent[i * 6 + d] = this.index.get(a, y + (d >= 4 ? delta : 0), c)
      }
      if (this.kind[i] === 'wire') this.connectDust(i, true)
      // Direct Circuit clients may supply a bare, explicitly empty jukebox.
      if (
        this.kind[i] === 'jukebox' &&
        !this.cells[i].storage &&
        !this.cells[i].stock &&
        this.cells[i].state.has_record === 'false'
      ) {
        this.cells[i].storage = true
        this.cells[i].stock = {
          size: 1,
          readyAt: 0,
          items: [],
          player: { remaining: 0, position: -1, startAfter: 0 },
        }
      }
      if (this.kind[i] === 'composter') {
        this.cells[i].analog = this.power[i]
        // A projection stores the level, but not the elapsed fermentation time.
        if (this.power[i] === 7) this.schedule(i, 20, 'compost')
      }
      // Restoring a saved shape calls LiquidBlock.onPlace. Waterlogged
      // stairs/slabs instead schedule water from a subsequent shape update.
      if (this.flow && (options.refreshOnLoad || source[i].state.waterlogged !== 'true'))
        this.scheduleFlow(i)
      if (options.daylight && source[i].id === 'daylight_detector') this.detectors.push(i)
      if (this.kind[i] === 'observer' && this.power[i]) this.schedule(i, 2, 'fall')
      if (this.kind[i] === 'button' && this.power[i])
        this.schedule(i, this.buttonTime(i), 'release')
      if (options.refreshOnLoad) this.checkDistance(i)
      this.enqueue(i, !!options.refreshOnLoad)
    }
    this.hasBuds = this.kind.includes('piston') || this.kind.includes('dispenser')
    const breakable = this.kind.includes('piston') && source.some((c) => c.deployed)
    const gravity =
      options.physics !== false &&
      source.some((c) => gravityBlock(c.id) || c.id === 'scaffolding')
    const debris =
      options.physics !== false &&
      (gravity ||
        (options.explosions && this.kind.includes('tnt')) ||
        ((this.flow || this.kind.includes('piston') || this.kind.includes('tnt')) &&
          source.some((c) => canShed(c.id))))
    const logistics =
      options.transport !== false &&
      (debris ||
        breakable ||
        (options.physics !== false && bodies.some((b) => b.cargo || b.item)) ||
        this.cells.some(
          (c) =>
            c.stock &&
            (c.id === 'hopper' ||
              c.id === 'dropper' ||
              c.id === 'dispenser' ||
              c.stock.player ||
              c.stock.furnace ||
              c.id === 'crafter'),
        ))
    if (
      options.physics !== false &&
      (debris ||
        bodies.length ||
        this.kind.includes('tnt') ||
        (logistics &&
          (breakable || this.kind.includes('dispenser') || this.kind.includes('crafter'))))
    )
      this.world = this.makeWorld(bodies)
    else if (
      !this.flow &&
      !this.hasBuds &&
      !this.kind.some((k) =>
        ['rail', 'track', 'repeater', 'comparator', 'observer', 'wire', 'torch'].includes(k),
      )
    )
      this.index = new BlockIndex([])
    if (
      this.world &&
      (options.explosions || options.seed !== undefined) &&
      this.kind.includes('tnt')
    ) {
      const blast = options.explosions ? new Explosion(seed, options.dataVersion) : undefined
      this.world.tnt = {
        random: blast?.random ?? new BlastRandom(seed),
        drag: options.dataVersion && options.dataVersion <= 4189 ? 0.98 : Math.fround(0.98),
        explode: blast ? (center) => this.explode(blast, center) : undefined,
      }
    }
    if (this.world && gravity) {
      this.world.gravity = {
        drag: options.dataVersion && options.dataVersion <= 4189 ? 0.98 : Math.fround(0.98),
        moving: (j) =>
          this.moving.has(j) || this.offsets.has(j) || this.cells[j]?.id === 'moving_piston',
        land: (index, pos, wet) => this.land(index, pos, wet),
      }
      if (options.refreshOnLoad) this.cells.forEach((_, i) => this.checkGravity(i))
    }
    if (this.world && debris && !this.noDrops)
      this.drops = new BlockDrops(this.world, seed, options.dataVersion ?? 0, (kind, i) =>
        this.review(kind, i),
      )
    if (logistics)
      this.transport = new Transport(
        {
          cells: this.cells,
          noDrops: this.noDrops,
          table: this.table,
          music: (i, playing, occupied, detail) => {
            const level = playing ? 15 : 0
            if (this.power[i] === level && this.cells[i].state.has_record === String(occupied))
              this.onWrite?.(i, level, level, {}, detail)
            else this.write(i, level, { has_record: String(occupied) }, detail)
            this.updateComparators(i)
            this.settle()
          },
          moving: this.moving,
          compost: (i, level) => this.compost(i, level),
          facing: this.facing,
          near: (i, d) => this.near(i, d),
          at: this.at,
          world: this.world,
          chunks: this.chunks,
          review: (kind, index) => this.review(kind, index),
          pourWater: (j) => this.write(j, 0, { level: '0' }, '发射器补成水源'),
          waterlog: (j, wet) =>
            this.write(
              j,
              this.power[j],
              { waterlogged: String(wet) },
              wet ? '方块含水' : '方块排水',
            ),
          setOccupied: (j, occupied) => {
            this.facing[j] = Math.max(0, names.indexOf(this.cells[j].state.facing))
            this.relocate([j], () => {
              this.cells[j].hidden = !occupied
            })
          },
          light: (i, lit) =>
            this.write(i, lit ? 15 : 0, { lit: String(lit) }, lit ? '熔炉点亮' : '熔炉熄灭'),
          crafting: (i, active) =>
            this.write(
              i,
              this.power[i],
              { crafting: String(active) },
              active ? '开始合成' : '合成结束',
            ),
          flush: () => this.settle(),
          daylight: options.daylight ? (i) => this.daylight(i) : undefined,
          update: (i, detail) => {
            if (detail) this.onWrite?.(i, this.power[i], this.power[i], {}, detail)
            this.updateComparators(i)
          },
        },
        seed,
      )
    if (log) this.trace(log)
    if (this.flow) this.flow.initialize()
    // In full-update mode, process the initial notifications in file order,
    // including nested dust updates before the next unrelated block. Treat
    // loaded QC devices normally instead of preserving a saved latch.
    if (options.refreshOnLoad) this.initializing = false
    this.settle()
    for (let i = 0; i < n; i++) {
      if (this.kind[i] === 'comparator' || this.kind[i] === 'jukebox') this.changed.add(i)
    }
    this.initializing = false
    this.checkBuds()
    this.stage('input')
  }
  // Inventory changes notify comparators, not adjacent observers.
  private updateComparators(i: number) {
    // Level.updateNeighbourForOutputSignal iterates Direction.Plane.HORIZONTAL.
    // For container comparator notifications both sampled versions use N E S W.
    for (const d of [3, 0, 2, 1]) {
      const j = this.near(i, d)
      if (j < 0) continue
      const n = this.conductor[j] ? this.near(j, d) : j
      if (n >= 0 && this.kind[n] === 'comparator' && this.facing[n] === (d ^ 1))
        this.enqueue(n, false, i, n === j ? undefined : j)
    }
  }
  private near(i: number, d: number) {
    return this.adjacent[i * 6 + d]
  }
  private compost(i: number, level: number) {
    this.cells[i].analog = level
    this.write(
      i,
      level,
      { level: String(level) },
      level === 8 ? '堆肥成熟' : level === 0 ? '取出骨粉' : '堆肥升至 ' + level + ' 级',
    )
    this.updateComparators(i)
    this.settle()
    if (level === 7) this.schedule(i, 20, 'compost')
  }
  private solidAt(i: number) {
    return !!this.conductor[i] && !this.moving.has(i)
  }
  private dustShape(i: number, loading = false) {
    const { state, pos } = this.cells[i]
    // Some conversions save every wire as a dot. Reconstruct only forced
    // connections, leaving isolated dots and explicit line shapes intact.
    const dot = names.slice(0, 4).every((key) => state[key] === 'none')
    const links: number[] = []
    const sides: Props = {}
    const roof = this.solidAt(this.near(i, UP))
    for (let d = 0; d < 4; d++) {
      const j = this.near(i, d),
        k = this.moving.has(j) ? undefined : this.kind[j],
        p = shift(pos, d)
      const upper = this.at(shift(p, UP))
      // Wires stay put. Cache potential pairs, never the state of the two
      // intervening blocks, which can change several times in the same gt.
      if (loading && this.kind[upper] === 'wire') {
        for (const [to, wire] of [
          [i, upper],
          [upper, i],
        ]) {
          const inputs = this.slopes.get(to) ?? []
          inputs.push({ wire, above: to === i })
          this.slopes.set(to, inputs)
        }
      }
      if (loading && !dot) continue
      const climb = !roof && k !== undefined && this.kind[upper] === 'wire'
      const descend = !this.solidAt(j) && this.kind[this.at(shift(p, DOWN))] === 'wire'
      sides[names[d]] = 'none'
      if (
        climb ||
        descend ||
        [
          'wire',
          'torch',
          'lever',
          'button',
          'source',
          'plate',
          'detector',
          'analog',
          'jukebox',
          'comparator',
        ].includes(k ?? '') ||
        (k === 'repeater' && this.facing[j] >> 1 === d >> 1) ||
        (k === 'observer' && this.facing[j] === d)
      ) {
        sides[names[d]] = climb && this.connections(j) & (32 << (d ^ 1)) ? 'up' : 'side'
        links.push(d)
      }
    }
    if (links.length === 1) sides[names[links[0] ^ 1]] = 'side'
    if (loading && !links.length) return
    if (!links.length && !dot) for (const key in sides) sides[key] = 'side'
    return sides
  }
  private connectDust(i: number, loading = false) {
    const sides = this.dustShape(i, loading)
    if (!sides) return
    if (loading) {
      Object.assign(this.cells[i].state, sides)
      this.changed.add(i)
      this.rewired++
    } else this.write(i, this.power[i], sides, '红石粉连接更新')
  }
  private dustNeighbors(i: number, wires: Set<number>) {
    for (const d of [0, 1, 2, 3, DOWN]) {
      const j = this.near(i, d)
      if (this.kind[j] === 'wire') wires.add(j)
    }
  }
  private receiver(i: number) {
    // A stationary piston head relays neighborChanged to its attached base.
    // During extension the moving placeholder cannot relay that update.
    if (
      i >= 0 &&
      !this.initializing &&
      this.cells[i].id === 'piston_head' &&
      !this.cells[i].hidden
    ) {
      const base = this.near(i, this.facing[i] ^ 1)
      if (
        base >= 0 &&
        this.cells[base].head === i &&
        this.power[base] &&
        !this.motions.has(base)
      )
        return base
    }
    return i
  }
  private enqueue(i: number, signalUpdate = false, from?: number, via?: number | Vec) {
    if (i < 0) return
    switch (this.kind[i]) {
      case 'passive': {
        // A powered component can issue neighborChanged around its output
        // block. Even an otherwise inert fluid at that second ring ticks.
        if (
          signalUpdate &&
          this.flow &&
          !this.initializing &&
          (this.cells[i].id === 'water' || this.cells[i].id === 'lava')
        )
          this.scheduleFlow(i)
        const base = this.receiver(i)
        if (base === i) return
        i = base
        break
      }
      case 'observer':
      case 'composter':
      case 'jukebox':
      case 'leaves':
      case 'scaffold':
        return
      case 'track':
        if (!signalUpdate) return
    }
    if (this.initializing) {
      if (this.queued[i]) return
      this.queued[i] = 1
    }
    if (this.micro?.deep && from !== undefined) {
      this.dirty.add({
        i,
        cause: this.micro.current,
        from: this.cells[from].pos,
        via: typeof via === 'number' ? this.cells[via]?.pos : via,
      })
    } else if (this.micro?.current) this.dirty.add({ i, cause: this.micro.current })
    else this.dirty.add(i)
  }
  private schedule(i: number, delay: number, action: Action, priority: Priority = 0) {
    // Java torches and diodes ignore neighbor rescheduling while still due
    // this tick. Observers can queue their next pulse during that window.
    const kind = this.kind[i]
    if (
      (isDiode(kind) || (kind === 'torch' && action === 'sample')) &&
      this.events.willTick(i)
    ) {
      this.micro?.block(i, 'skip', '本刻已安排执行')
      return
    }
    const e = this.events.add(this.tick + delay, i, action, priority)
    if (e) this.micro?.schedule(e, 'queue')
    else if (this.micro?.deep) this.micro.block(i, 'skip', '已有预约，忽略重复请求')
  }
  private prioritized(i: number) {
    const output = this.facing[i] ^ 1,
      j = this.near(i, output)
    return j >= 0 && !this.moving.has(j) && isDiode(this.kind[j]) && this.facing[j] !== output
  }
  // Electrical availability and actual neighbor notifications are distinct.
  // A remote change above a QC device only refreshes its diagnostic reading.
  private watchAbove(i: number) {
    const [x, y, z] = this.cells[i].pos
    for (let d = 0; d < DOWN; d++) {
      const v = delta[d ^ 1]
      const j = this.index.get(x + v[0], y - 1 + v[1], z + v[2])
      if (j >= 0 && (this.kind[j] === 'piston' || this.kind[j] === 'dispenser'))
        this.watchPower.add(j)
    }
  }
  private checkBuds() {
    for (const i of this.watchPower) {
      if (this.cells[i].hidden) continue
      const inputs: Supply[] | undefined = this.micro?.tracing(i) ? [] : undefined
      const signal = this.moving.has(i) ? 0 : this.pistonSignal(i, inputs)
      const waiting =
        !!signal !== !!this.power[i] &&
        !this.moving.has(i) &&
        !this.motions.has(i) &&
        !this.pistonChecks.has(i) &&
        !this.blocked.has(i)
      const prev = this.bud.get(i)
      if (prev?.signal === signal && prev.waiting === waiting) continue
      this.bud.set(i, { signal, waiting })
      this.changed.add(i)
      if (waiting)
        this.onWrite?.(
          i,
          this.power[i],
          this.power[i],
          {},
          signal ? 'BUD 有电待更新' : 'BUD 失电待更新',
          inputs,
        )
    }
    this.watchPower.clear()
  }
  private instrument(i: number, removed = -1) {
    const block = (j: number) =>
      j < 0 || j === removed || this.moving.has(j) || (this.motions.has(j) && !this.power[j])
        ? undefined
        : this.cells[j].id
    return noteInstrument(
      block(this.near(i, DOWN)),
      block(this.near(i, UP)),
      this.options.dataVersion,
    )
  }
  private notify(
    i: number,
    change: 'neighbors' | 'block' | 'output' | 'shape' = 'neighbors',
    removing = false,
  ) {
    if (this.hasBuds && !this.initializing) this.watchAbove(i)
    const k = this.kind[i]
    const stateChange = change === 'block'
    const directional = change !== 'neighbors' && (isDiode(k) || k === 'observer')
    const orderedDust = k === 'wire' && !this.initializing
    const orderedTorch = k === 'torch' && stateChange && !this.initializing
    const signal =
      isDiode(k) ||
      k === 'wire' ||
      k === 'torch' ||
      k === 'observer' ||
      k === 'lever' ||
      k === 'button' ||
      k === 'plate' ||
      k === 'analog' ||
      k === 'jukebox' ||
      k === 'detector' ||
      k === 'source'
    // Direct neighbor notifications can propagate through a rail chain
    // before its observers are queued. A diode or observer notifies only
    // its output face. Observer-to-observer updates are scheduled below
    // immediately, before the queued notifications are processed.
    for (const d of change === 'shape' ? [] : neighborOrder) {
      const j = this.near(i, d)
      if (j < 0) continue
      if (!orderedDust && !orderedTorch && (!directional || d === (this.facing[i] ^ 1)))
        this.enqueue(j, signal, i)
    }
    // A powered rail can notify a connected slope one level down through
    // its support. Finish that rail's updates before this rail's observers.
    if (k === 'rail' && stateChange) {
      const cell = this.cells[i]
      for (const d of track(cell) ?? []) {
        const next = connected(cell, d, this.cellAt)
        if (next && next.id === cell.id && next.pos[1] < cell.pos[1])
          this.enqueue(this.at(next.pos), false, i)
      }
    }
    for (const d of change === 'output' ? [] : shapeOrder) {
      const j = this.near(i, d)
      if (j < 0) continue
      if (this.flow && (stateChange || change === 'shape')) {
        const next = this.cells[j]
        if ((next.id === 'water' || next.id === 'lava') && !Number(next.state.level))
          this.scheduleFlow(j)
      }
      if (!this.initializing) this.checkDistance(j, removing ? -1 : i)
      if (!this.initializing && d >= UP && this.kind[j] === 'note' && !this.moving.has(j)) {
        const instrument = this.instrument(j, removing ? i : -1)
        if ((this.cells[j].state.instrument ?? 'harp') !== instrument)
          this.write(j, this.power[j], { instrument }, '音色变化')
      }
      if (!this.initializing && this.world?.gravity && (stateChange || change === 'shape'))
        this.checkGravity(j)
      if (
        !this.initializing &&
        this.kind[j] === 'observer' &&
        !this.moving.has(j) &&
        this.facing[j] === (d ^ 1) &&
        !this.power[j]
      ) {
        // Observer shape updates (PP) run inside setBlock. Schedule the watcher
        // immediately, before the sender schedules its own fall. Output neighbors
        // (NC) are processed by settle() after that fall has been scheduled.
        if (k === 'observer' && stateChange) {
          const parent = this.micro?.current
          if (this.micro?.deep)
            this.micro.current = this.micro.block(j, 'pp', '观察面变化', this.cells[i].pos)
          this.schedule(j, 2, 'rise')
          if (this.micro) this.micro.current = parent
        } else
          this.dirty.add(
            this.micro?.deep
              ? { i: ~j, from: this.cells[i].pos, cause: this.micro.current }
              : ~j,
          )
      }
    }
    // A moved redstone block can power a diagonal QC device without notifying it.
    // watchAbove refreshes diagnostics only. The actual update stops at its six faces.
    // Changing a wire arm alone is visible to observers. Only a power change
    // dispatches the dust evaluator's seven groups of neighbor updates.
    if (k === 'source' || change === 'shape') return
    let centers: readonly number[] = orderedTorch ? torchCenters : neighborOrder
    if (orderedDust) {
      const order = this.dustOrder.get(i) ?? dustCenters(this.cells[i].pos, this.origin)
      this.dustOrder.set(i, order)
      centers = order
    }
    for (const d of centers) {
      if (d === 6) {
        for (const face of neighborOrder) this.enqueue(this.near(i, face), signal, i)
        continue
      }
      const j = this.near(i, d)
      const outputFace = directional && d === (this.facing[i] ^ 1)
      if (directional && !outputFace) continue
      // Vanilla notifies positions, including air. This second ring can
      // wake a QC device even though the center cannot conduct a signal.
      // PoweredRailBlock also notifies around its support, and around
      // the cell above an ascending rail. This can wake a QC dispenser.
      const railCenter =
        k === 'rail' &&
        stateChange &&
        (d === DOWN || (d === UP && this.cells[i].state.shape?.startsWith('ascending_')))
      const around = k === 'wire' || orderedTorch || outputFace || railCenter
      if (j < 0 && (!around || this.initializing)) continue
      // Levers and buttons explicitly notify around their mounting block,
      // including transparent supports which cannot conduct power.
      const mounted =
        stateChange &&
        d === this.support[i] &&
        (k === 'lever' ||
          k === 'button' ||
          k === 'plate' ||
          k === 'detector' ||
          this.cells[i].id.endsWith('_pressure_plate'))
      if (
        around ||
        mounted ||
        // A lever/button explicitly notifies around its support only.
        // A weakly powered side conductor is not an NC relay.
        // A moving observer landing beside a conductor does not send an
        // extra output pulse. Its actual output edges use outputFace above.
        (!stateChange &&
          k !== 'observer' &&
          (this.conductor[j] || this.kind[j] === 'lamp' || this.cells[j]?.analog !== undefined))
      ) {
        if (j >= 0 && this.hasBuds && !this.initializing) this.watchAbove(j)
        const center = j < 0 ? shift(this.cells[i].pos, d) : undefined
        for (const face of neighborOrder) {
          if (face === (d ^ 1)) continue
          const n = this.receiver(center ? this.at(shift(center, face)) : this.near(j, face))
          if (n < 0) continue
          if (this.kind[n] === 'tnt' && !around && !mounted) continue
          if (this.kind[n] === 'piston' || this.kind[n] === 'dispenser') {
            this.watchPower.add(n)
            // A component changing beside a solid does not itself update the far side.
            const transmits =
              mounted ||
              around ||
              (k === 'analog' && !this.cells[i].id.endsWith('_pressure_plate'))
            if (!transmits) continue
          }
          this.enqueue(n, signal && (mounted || around), i, center ?? j)
        }
      }
    }
    for (const { wire } of this.slopes.get(i) ?? []) this.enqueue(wire, false, i)
  }
  private write(i: number, p: number, props: Props, detail?: string) {
    const cell = this.cells[i]
    if (
      this.power[i] === p &&
      Object.keys(props).every((key) => cell.state[key] === props[key])
    )
      return
    // ComparatorBlock.refreshOutputState updates OutputSignal in the block entity.
    // A strength-only change still notifies the output face but sends no shape update.
    const outputOnly =
      this.kind[i] === 'comparator' &&
      props.powered !== undefined &&
      props.powered === cell.state.powered
    const songOnly = this.kind[i] === 'jukebox' && cell.state.has_record === props.has_record
    const parent = this.micro?.current
    this.onWrite?.(i, this.power[i], p, props, detail)
    Object.assign(cell.state, props)
    this.power[i] = p
    this.changed.add(i)
    if (this.kind[i] === 'bulb') cell.analog = cell.state.lit === 'true' ? 15 : 0
    const shapeOnly = this.kind[i] === 'wire' && props.power === undefined
    this.notify(i, outputOnly || songOnly ? 'output' : shapeOnly ? 'shape' : 'block')
    if (
      this.flow &&
      (props.waterlogged !== undefined ||
        props.open !== undefined ||
        ((cell.id === 'water' || cell.id === 'lava') && props.level !== undefined))
    )
      this.touchWater(i)
    if (this.kind[i] === 'hatch' && props.open !== undefined) this.trapdoorConnection(i)
    if (this.kind[i] === 'gate' && props.open !== undefined)
      this.updateWall(this.near(i, DOWN), i)
    if (this.kind[i] === 'rail') {
      for (const d of track(cell) ?? []) {
        const next = connected(cell, d, this.cellAt)
        if (next && next.id === cell.id && next.pos[1] > cell.pos[1])
          this.enqueue(this.at(next.pos), false, i)
      }
    }
    if (this.micro) this.micro.current = parent
  }
  // Output towards the receiver. Conductors can relay strong power to dust,
  // while dust itself weakly powers blocks and cannot feed itself through them.
  private output(i: number, dir: number, strong = false) {
    if (i < 0 || !this.power[i] || this.moving.has(i)) return 0
    const k = this.kind[i],
      v = this.power[i]
    if (isDiode(k) || k === 'observer') return dir === (this.facing[i] ^ 1) ? v : 0
    if (k === 'wire') {
      if (strong || dir === UP) return 0
      if (dir === DOWN) return v
      // getSignal samples the live connections before a piston finishes
      // writing the payload. The saved sides are updated only by shape updates.
      const sides = this.placingPayload ? this.dustShape(i)! : this.cells[i].state
      return sides[names[dir]] === 'none' ? 0 : v
    }
    if (k === 'torch') return (strong ? dir === UP : dir !== this.support[i]) ? v : 0
    if (k === 'jukebox') return strong ? 0 : v
    if (k === 'detector') return !strong || dir === DOWN ? v : 0
    if (k === 'lever' || k === 'button' || k === 'plate')
      return !strong || dir === this.support[i] ? v : 0
    if (k === 'source' || k === 'analog')
      return !strong || (this.cells[i].id.endsWith('_pressure_plate') && dir === DOWN) ? v : 0
    return 0
  }
  private conducted(i: number, forWire: boolean, inputs?: Supply[], extra?: Partial<Supply>) {
    if (this.moving.has(i)) return 0
    let max = 0
    for (let d = 0; d < 6; d++) {
      const j = this.near(i, d)
      if (j < 0) continue
      const power = this.output(j, d ^ 1, forWire || this.kind[j] !== 'wire')
      if (inputs && power)
        this.micro!.supply(inputs, j, power, {
          ...extra,
          via: [...this.cells[i].pos],
        })
      max = Math.max(max, power)
    }
    return max
  }
  private read(i: number, d: number, dust = false, inputs?: Supply[], extra?: Partial<Supply>) {
    const j = this.near(i, d)
    if (j < 0 || this.moving.has(j)) return 0
    const direct =
      dust && this.kind[j] === 'wire'
        ? d < 4
          ? Math.max(0, this.power[j] - 1)
          : 0
        : this.output(j, d ^ 1)
    if (inputs && direct) this.micro!.supply(inputs, j, direct, extra)
    return Math.max(direct, this.conductor[j] ? this.conducted(j, dust, inputs, extra) : 0)
  }
  private inputPower(i: number, dust = false) {
    let p = 0
    const inputs = this.micro?.sample(i)
    for (let d = 0; d < 6 && (p < 15 || inputs); d++) {
      const signal = this.read(i, d, dust, inputs)
      p = Math.max(p, signal)
    }
    if (dust) {
      for (const { wire, above } of this.slopes.get(i) ?? []) {
        if (this.solidAt(this.near(above ? i : wire, UP))) continue
        // A transparent support (glass, top slab) only transmits uphill.
        if (above && !this.solidAt(this.near(wire, DOWN))) continue
        const signal = this.power[wire] - 1
        if (inputs && signal > 0) this.micro!.supply(inputs, wire, signal)
        p = Math.max(p, signal)
      }
    }
    return p
  }
  private rear(i: number, inputs?: Supply[]) {
    const d = this.facing[i],
      j = this.near(i, d)
    if (j < 0 || this.moving.has(j)) return 0
    const value = this.kind[j] === 'wire' ? this.power[j] : this.read(i, d)
    if (this.kind[i] === 'comparator') {
      const source =
        this.kind[j] === 'detector' || this.cells[j].analog !== undefined
          ? j
          : value < 15 && this.conductor[j]
            ? this.near(j, d)
            : -1
      if (source >= 0 && !this.moving.has(source)) {
        const analog =
          this.kind[source] === 'detector'
            ? (this.cartSignals.get(source) ?? 0)
            : this.cells[source].analog
        if (analog !== undefined) {
          const v = level(analog)
          if (inputs && v)
            inputs.push({
              pos: [...this.cells[source].pos],
              level: v,
              role: 'rear',
              ...(source === j ? {} : { via: [...this.cells[j].pos] as Vec }),
            })
          return v
        }
      }
    }
    if (inputs && value) {
      if (this.kind[j] === 'wire') this.micro!.supply(inputs, j, value, { role: 'rear' })
      else this.read(i, d, false, inputs, { role: 'rear' })
    }
    return value
  }
  private side(i: number, inputs?: Supply[]) {
    const side = this.facing[i] < 2 ? 2 : 0
    let p = 0
    for (let d = side; d < side + 2; d++) {
      const j = this.near(i, d)
      if (j < 0 || this.moving.has(j)) continue
      const k = this.kind[j]
      const v = isDiode(k)
        ? this.output(j, d ^ 1)
        : this.kind[i] === 'comparator' && (k === 'source' || k === 'wire')
          ? this.power[j]
          : 0
      if (inputs && v) this.micro!.supply(inputs, j, v, { role: 'side' })
      p = Math.max(p, v)
    }
    return p
  }
  private compare(i: number) {
    const inputs = this.micro?.sample(i)
    const rear = this.rear(i, inputs),
      side = this.side(i, inputs)
    return this.cells[i].state.mode === 'subtract'
      ? Math.max(0, rear - side)
      : rear >= side
        ? rear
        : 0
  }
  private delay(i: number) {
    return 2 * Math.min(4, Math.max(1, Math.trunc(Number(this.cells[i].state.delay)) || 1))
  }
  private buttonTime(i: number) {
    return /^(stone|polished_blackstone)_button$/.test(this.cells[i].id) ? 20 : 30
  }
  private torchOn(i: number) {
    // Read only the signal emitted toward the torch by its support. Checking
    // every input of the support also picks up power through a second solid.
    const inputs = this.micro?.sample(i)
    return !this.read(
      i,
      this.support[i],
      false,
      inputs,
      inputs ? { role: 'support' } : undefined,
    )
  }
  private cellAt = (pos: Vec) => this.cells[this.at(pos)]
  private alignTrack(i: number, placed = false) {
    switchRail(
      this.cells[i],
      !!this.inputPower(i),
      (pos) => {
        const j = this.at(pos)
        return this.moving.has(j) ? undefined : this.cells[j]
      },
      (cell, shape) => {
        if (cell.state.shape === shape) return
        const j = this.at(cell.pos)
        this.write(j, this.power[j], { shape }, '变轨 · ' + cell.state.shape + ' → ' + shape)
      },
      placed,
    )
  }
  // Powered and activator rails form separate eight-block relay chains.
  private railPower(i: number) {
    const start = this.cells[i]
    for (const dir of track(start) ?? []) {
      let current = start
      for (let d = 0; d < 8; d++) {
        const next = connected(current, dir, this.cellAt)
        if (!next || next.id !== start.id) break
        const j = this.at(next.pos)
        if (!this.power[j]) break
        if (this.inputPower(j)) return true
        current = next
      }
    }
    return false
  }
  private at = (pos: Vec) => this.index.get(pos[0], pos[1], pos[2])
  // Quasi-connectivity is checked when the piston is notified. The space
  // above it can be air, so this check cannot rely on the six direct links.
  private pistonSignal(i: number, inputs?: Supply[]) {
    let signal = 0
    for (let d = 0; d < 6; d++) {
      if (this.kind[i] === 'piston' && d === this.facing[i]) continue
      const power = this.read(i, d, false, inputs)
      if (!power) continue
      if (!inputs) return 2
      signal = 2
    }
    const [x, y, z] = this.cells[i].pos
    for (let d = 0; d < DOWN; d++) {
      const v = delta[d]
      const j = this.index.get(x + v[0], y + 1 + v[1], z + v[2])
      if (j < 0) continue
      const direct = this.output(j, d ^ 1)
      if (inputs && direct) this.micro!.supply(inputs, j, direct, { qc: true })
      const power = Math.max(
        direct,
        this.conductor[j]
          ? this.conducted(j, false, inputs, inputs ? { qc: true } : undefined)
          : 0,
      )
      if (!power) continue
      if (!inputs) return 1
      if (!signal) signal = 1
    }
    return signal
  }
  // Reconnect changed faces in both directions, keeping block and probe indices.
  private relocate(ids: number[], edit: () => void, silent = -1) {
    this.sky = undefined
    const wires = new Set<number>()
    const walls = this.hasWalls ? new Map<number, number>() : undefined
    const above: number[] = []
    for (const j of ids) {
      const cell = this.cells[j]
      if (cell.hidden) continue
      if (this.world?.gravity) above.push(this.near(j, UP))
      walls?.set(this.near(j, DOWN), j)
      this.dustNeighbors(j, wires)
      if (this.flow) this.touchWater(j, true)
      else if (this.waterTicks.has(j)) {
        const task = this.waterTicks.cancel(j)
        this.micro?.schedule(task, 'cancel', ' · 水源移走')
      }
      if (this.hasPanes && cell.id !== 'piston_head') this.paneConnections(j, ids)
      if (j !== silent) this.notify(j, 'neighbors', true)
      this.index.remove(cell.pos)
      for (let d = 0; d < 6; d++) {
        const other = this.near(j, d)
        if (other >= 0) this.adjacent[other * 6 + (d ^ 1)] = -1
        this.adjacent[j * 6 + d] = -1
      }
    }
    edit()
    for (const j of ids) {
      const cell = this.cells[j]
      this.changed.add(j)
      this.displaced.add(j)
      if (cell.hidden) continue
      if (!this.index.insert(cell.pos, j)) throw Error('活塞移动目标已被占用，请重置模拟。')
      for (let d = 0; d < 6; d++) {
        const other = this.at(shift(cell.pos, d))
        this.adjacent[j * 6 + d] = other
        if (other >= 0) this.adjacent[other * 6 + (d ^ 1)] = j
      }
    }
    for (const j of above) this.checkGravity(j)
    for (const j of ids)
      if (!this.cells[j].hidden) {
        this.dustNeighbors(j, wires)
        walls?.set(this.near(j, DOWN), j)
      }
    if (walls) for (const [wall, source] of walls) this.updateWall(wall, source)
    for (const wire of wires) if (!this.cells[wire].hidden) this.connectDust(wire)
    for (const j of ids)
      if (!this.cells[j].hidden) {
        if (this.hasPanes && !this.moving.has(j) && this.cells[j].id !== 'piston_head')
          this.paneConnections(j)
        this.notify(j)
        if (this.flow) this.touchWater(j)
        if (this.world?.gravity && containsWater(this.cells[j])) this.hardenNeighbors(j)
      }
  }
  private resolvePiston(i: number, extend: boolean) {
    return planPiston(
      this.cells,
      i,
      this.facing[i],
      extend,
      this.at,
      (j) => this.moving.has(j) || this.motions.has(j),
    )
  }
  private obstruction(i: number, blocker?: number, box = false) {
    const c = blocker === undefined ? undefined : this.cells[blocker]
    const reason = box
      ? '不能安全生成潜影盒掉落物'
      : !c
        ? '超过 12 格推动上限'
        : (c.id.endsWith('shulker_box')
            ? '潜影盒数据不完整或含附加数据'
            : c.storage || c.stock
              ? '容器不能被活塞推动'
              : c.id === 'moving_piston' || this.moving.has(blocker!)
                ? '目标仍在移动'
                : '目标无法推动') +
          ' · ' +
          c.id +
          ' (' +
          c.pos.join(', ') +
          ')'
    if (this.blocked.get(i) !== reason) {
      if (box || c?.id.endsWith('shulker_box')) this.review('box', i)
      this.blocked.set(i, reason)
      this.changed.add(i)
      this.onWrite?.(i, 0, 0, {}, '伸出受阻 · ' + reason)
    }
  }
  private checkGravity(i: number) {
    if (i < 0 || !this.world?.gravity || this.cells[i].hidden || this.moving.has(i)) return
    const c = this.cells[i]
    if (!gravityBlock(c.id)) return
    if (powder(c.id) && this.harden(i)) return
    if (replaces(this.cells[this.near(i, DOWN)]))
      this.schedule(i, c.id === 'dragon_egg' ? 5 : 2, 'gravity')
  }
  private hardenNeighbors(i: number) {
    for (let d = 0; d < 6; d++) {
      if (d === UP) continue
      const j = this.near(i, d)
      if (j >= 0 && !this.moving.has(j) && powder(this.cells[j].id)) this.harden(j)
    }
  }
  private harden(i: number, wet = false) {
    const c = this.cells[i]
    if (!powder(c.id)) return false
    for (let d = 0; d <= UP && !wet; d++) {
      const j = this.near(i, d)
      if (j >= 0 && !this.moving.has(j))
        wet = powderContact(this.cells[j], d, this.options.dataVersion)
    }
    if (!wet) return false
    c.id = c.id.slice(0, -7)
    this.hardened.add(i)
    this.changed.add(i)
    this.micro?.schedule(this.events.cancel(i), 'cancel', ' · 混凝土粉末凝固')
    if (!c.hidden) {
      this.onWrite?.(i, 0, 0, {}, '混凝土粉末遇水凝固')
      this.notify(i, 'block')
    }
    return true
  }
  private land(i: number, pos: Vec, wet: boolean) {
    const c = this.cells[i],
      target = this.at(pos)
    const ground = this.cells[this.at(shift(pos, DOWN))]
    if (!replaces(this.cells[target]) || (!wet && replaces(ground))) {
      if (this.noDrops) {
        this.onWrite?.(i, 0, 0, {}, '下落方块无法放置 · 已关闭破坏掉落')
        return
      }
      const id = 'minecraft:' + c.id
      this.world!.spawn([pos[0] + 0.5, pos[1] + 0.125, pos[2] + 0.5], [0, 0.2, 0], {
        id,
        count: 1,
        slot: 0,
        data: { id, count: 1, Slot: 0 },
      })
      this.onWrite?.(i, 0, 0, {}, '下落方块无法放置 · 转为物品')
      return
    }
    if (c.id === 'scaffolding') c.state.waterlogged = String(liquidWater(this.cells[target]))
    if (target >= 0) this.removeBlock(target, '下落方块替换')
    if (wet) this.harden(i, true)
    this.relocate([i], () => {
      c.pos = pos
      c.hidden = false
      this.power[i] = readLevel(c.id, c.state)
      this.onWrite?.(i, 0, this.power[i], {}, wet ? '混凝土粉末落水凝固' : '下落方块落地')
    })
    this.checkGravity(i)
    if (c.id === 'scaffolding') this.schedule(i, 1, 'scaffold')
  }
  private breakBlock(i: number, detail: string, blast = false) {
    this.drops?.break(this.cells[i], i, blast)
    this.removeBlock(i, detail)
  }
  // Inspect only faces that actually lost a supporting block. Process tall
  // columns iteratively so a projection cannot overflow the call stack.
  private detachUnsupported(positions: Vec[]) {
    for (const pos of positions) {
      for (let d = 0; d < 6; d++) {
        const j = this.at(shift(pos, d))
        if (
          j < 0 ||
          this.moving.has(j) ||
          this.support[j] !== (d ^ 1) ||
          !attached(this.cells[j].id)
        )
          continue
        this.drops?.break(this.cells[j], j)
        positions.push(this.cells[j].pos)
        this.removeBlock(j, '失去支撑', false)
        if (this.cells[j].state.waterlogged === 'true') this.flow?.releaseSource(j)
      }
    }
  }
  // Keep original indices for probes and replay. Disconnect both sides of
  // every edge before queued power checks can read the removed source.
  private removeBlock(i: number, detail: string, checkSupport = true) {
    this.removedBlocks++
    if (this.resolvingBlast) this.onBlastRemoval?.(this.cells[i].pos)
    const c = this.cells[i]
    const task = this.events.cancel(i)
    this.micro?.schedule(task, 'cancel', ' · 方块移除')
    if (this.pistonChecks.delete(i)) this.micro?.block(i, 'cancel', '活塞被移除')
    this.watchPower.delete(i)
    this.blocked.delete(i)
    this.burns.delete(i)
    this.cartSignals.delete(i)
    if (this.bud.has(i)) this.bud.set(i, { signal: 0, waiting: false })
    if (this.kind[i] === 'hatch') this.trapdoorConnection(i, true)
    if (c.analog !== undefined) this.updateComparators(i)
    this.onWrite?.(i, this.power[i], 0, {}, detail)
    this.relocate([i], () => {
      c.hidden = true
      this.power[i] = 0
    })
    if (c.waterSlot && this.hardened.has(i)) this.flow?.recycle(i)
    if (c.stock && !this.transport) c.stock = { ...c.stock, items: [] }
    if (c.stock || c.id === 'daylight_detector') this.transport?.detach(i)
    if (checkSupport) this.detachUnsupported([c.pos])
  }
  private prime(i: number, inMotion: boolean, chain = false) {
    if (!this.world || (!chain && !this.inputPower(i))) return false
    if (!this.world.prime(this.cells[i].pos, chain)) {
      this.failedPrime = {
        count: (this.failedPrime?.count ?? 0) + 1,
        tick: this.tick,
        pos: [...this.cells[i].pos],
      }
      this.onWrite?.(i, 0, 0, {}, '已点燃 TNT 达到上限 · 未点燃')
      return false
    }
    if (inMotion) {
      this.onWrite?.(i, 0, 0, {}, '移动中点燃 · 保留移动副本')
      // Priming removes the original immediately. Its neighbor updates can
      // ignite the next powered TNT before the piston replaces that cell.
      // Keep the captured payload for the moving copy.
      this.moving.add(i)
      this.notify(i, 'neighbors', true)
    } else this.removeBlock(i, chain ? '爆炸连锁点燃 TNT' : 'TNT 点燃')
    return true
  }
  private explode(blast: Explosion, center: Vec) {
    const targets = blast.targets(center, this.origin, this.cells, this.at, (i) =>
      this.review('blastUnknown', i),
    )
    const impact = this.world!.impact(center)
    this.resolvingBlast = true
    this.drops?.beginBlast()
    const before = this.removedBlocks
    let chains = 0
    for (const i of targets) {
      const c = this.cells[i]
      if (c.hidden) continue
      const base = c.id === 'piston_head' ? this.near(i, this.facing[i] ^ 1) : -1
      const pair = base >= 0 && this.cells[base].head === i ? base : c.head
      if (
        this.moving.has(i) ||
        this.motions.has(i) ||
        (pair !== undefined && this.motions.has(pair)) ||
        c.id === 'moving_piston'
      ) {
        this.review('blastMoving', i)
        continue
      }
      if (this.kind[i] === 'tnt') {
        if (!this.prime(i, false, true)) continue
        chains++
      } else {
        this.breakBlock(i, 'TNT 爆炸破坏', true)
        if (pair !== undefined && !this.cells[pair].hidden) {
          this.breakBlock(pair, '活塞结构被炸毁', true)
        }
      }
      this.settle()
    }
    this.resolvingBlast = false
    this.drops?.finishBlast()
    const destroyed = this.removedBlocks - before
    const prev = this.blasts
    this.blasts = {
      count: (prev?.count ?? 0) + 1,
      destroyed: (prev?.destroyed ?? 0) + destroyed,
      chains: (prev?.chains ?? 0) + chains,
      pushed: (prev?.pushed ?? 0) + impact.pushed,
      lost: (prev?.lost ?? 0) + impact.lost,
      last: { tick: this.tick, center, destroyed },
    }
  }
  // A temporary moving piston has no sturdy top. Replacing the support
  // breaks floor coral, exposing air under the original carpet stack. Its
  // drops coexist with the copies captured by the resolver before placement.
  private movingCarpets(support: number, payload: number[]) {
    let j = this.near(support, UP)
    if (j < 0 || this.moving.has(j) || !floorCoral(this.cells[j].id)) return
    while ((j = this.near(j, UP)) >= 0 && !this.moving.has(j) && isCarpet(this.cells[j].id)) {
      if (!payload.includes(j)) break
      this.drops!.break(this.cells[j], j)
      this.onWrite?.(j, 0, 0, {}, '移动中失去支撑 · 保留地毯副本')
    }
  }
  private movingUpdates(payload: number[], move: number, front: number) {
    // Piston placements snapshot the payload before replacing the original
    // blocks. During placement, an update can still reach the old TNT.
    const hasTnt = this.world && payload.some((j) => this.kind[j] === 'tnt')
    const carpets = this.drops && payload.some((j) => isCarpet(this.cells[j].id))
    if (
      !hasTnt &&
      !carpets &&
      !payload.some((j) => this.kind[j] === 'observer' && this.power[j])
    )
      return
    // Replace from the far end. A removed observer can update a note block
    // and an entire dust line before the piston reaches the original TNT.
    // Mask replaced cells from signal reads until relocate commits the move.
    this.placingPayload = true
    for (const j of payload) {
      const old = this.near(j, move)
      if (old < 0 || !payload.includes(old)) continue
      this.moving.add(old)
      if (carpets) this.movingCarpets(old, payload)
      // Removing a lit observer with a pending tick notifies its output
      // position and that position's neighbors, even when it is air.
      if (this.kind[old] === 'observer' && this.power[old] && this.events.has(old)) {
        this.notify(old, 'output')
        this.settle(payload)
      }
      if (!hasTnt) continue
      for (const face of neighborOrder) {
        const fan = this.near(old, face)
        if (
          fan < 0 ||
          this.moving.has(fan) ||
          this.facing[fan] !== face ||
          !this.cells[fan].id.endsWith('_coral_wall_fan')
        )
          continue
        for (const d of neighborOrder) {
          const n = this.near(fan, d)
          if (this.kind[n] === 'tnt' && payload.includes(n)) this.enqueue(n, false, fan)
        }
        this.settle(payload)
      }
    }
    // The extending head replaces the first block after the payload writes.
    if (carpets && front >= 0) this.movingCarpets(front, payload)
    // A slime branch can leave a powered observer's old position empty.
    // Vacated positions are cleared after the moving copies are placed.
    // Queue the old output notifications now, but resolve them only after
    // relocate, when the original TNT in an adjacent branch is already gone.
    for (const j of payload) {
      if (
        !this.moving.has(j) &&
        this.kind[j] === 'observer' &&
        this.power[j] &&
        this.events.has(j)
      )
        this.notify(j, 'output')
    }
    for (const j of payload) this.moving.delete(j)
    this.placingPayload = false
  }
  private connections(i: number) {
    if (i < 0 || this.moving.has(i)) return 0
    const c = this.cells[i]
    if (c.id === 'piston_head' && this.motions.has(this.near(i, this.facing[i] ^ 1))) return 0
    if (this.motions.has(i) && !this.power[i]) return 0
    return connectionMask(c, this.options.dataVersion)
  }
  // Placeholders have no sturdy sides, even when a push replaces glass
  // with more glass. Only update faces touched by a real change. Rebuild a
  // carried pane's own shape before its first notification at the new site.
  private paneConnections(i: number, leaving?: number[]) {
    const cell = this.cells[i]
    const rebuild = !leaving && isPane(cell.id)
    for (let d = 0; d < 4; d++) {
      const j = this.near(i, d)
      if (rebuild) cell.state[names[d]] = String(!!(this.connections(j) & (1 << (d ^ 1))))
      if (j < 0 || !isPane(this.cells[j].id) || leaving?.includes(j)) continue
      this.sideConnection(i, d, !leaving && !!(this.connections(i) & (1 << d)))
    }
  }
  private trapdoorConnection(i: number, removing = false) {
    // An open trapdoor presents a full vertical face opposite its facing.
    // Both the power edge and a piston moving the door can change that face.
    this.sideConnection(i, this.facing[i] ^ 1, !removing && this.cells[i].state.open === 'true')
  }
  // A moving placeholder has no sturdy face. A horizontal head has a
  // full front plate, and a retracted base regains its full side faces.
  // Updating these connections can clock an observer on the pane or wall.
  private sideConnection(i: number, dir: number, attached: boolean) {
    if (dir >= 4 || this.cells[i].hidden) return
    const j = this.near(i, dir)
    if (j < 0 || this.moving.has(j)) return
    const c = this.cells[j],
      face = names[dir ^ 1]
    if (isPane(c.id)) {
      if (this.micro?.deep) this.micro.block(j, 'pp', '侧面连接检查', this.cells[i].pos)
      if ((c.state[face] === 'true') !== attached)
        this.write(
          j,
          this.power[j],
          { [face]: String(attached) },
          attached ? '侧面连接' : '侧面断开',
        )
    } else if (c.id.endsWith('_wall') && c.state[face] !== undefined) {
      this.updateWall(j, i, face, attached)
    }
  }
  private updateWall(start: number, source: number, face?: string, attached = false) {
    // The shape of each course depends on the bottom of the one above it.
    // Stop at the first unchanged wall, including on the falling edge.
    for (let j = start; j >= 0 && !this.moving.has(j); j = this.near(j, DOWN)) {
      const c = this.cells[j]
      if (c.hidden || !c.id.endsWith('_wall')) break
      const top = this.near(j, UP)
      if (this.micro?.deep)
        this.micro.block(j, 'pp', '墙体连接检查', this.cells[j === start ? source : top].pos)
      const wall = this.cells[top]?.id.endsWith('_wall') && !this.moving.has(top)
      // A closed gate covers the wall's center, but not its side arms.
      const gate =
        this.kind[top] === 'gate' &&
        !this.moving.has(top) &&
        this.cells[top].state.open !== 'true'
      const covered =
        top >= 0 &&
        !this.moving.has(top) &&
        (this.conductor[top] ||
          this.kind[top] === 'piston' ||
          this.kind[top] === 'tnt' ||
          this.kind[top] === 'observer' ||
          this.cells[top].id.endsWith('glass'))
      const exposed = this.kind[top] === 'piston' && this.power[top] ? this.facing[top] : -1
      const sides: Props = {}
      for (const key of names.slice(0, 4)) {
        const connected = j === start && key === face ? attached : c.state[key] !== 'none'
        const high =
          (covered && exposed !== DOWN && key !== names[exposed]) ||
          (wall && this.cells[top].state[key] !== 'none')
        sides[key] = connected ? (high ? 'tall' : 'low') : 'none'
      }
      const { north, south, west, east } = sides
      const asymmetric =
        (north === 'none') !== (south === 'none') || (west === 'none') !== (east === 'none')
      const tall =
        (north === 'tall' && south === 'tall') || (east === 'tall' && west === 'tall')
      const post =
        (wall && this.cells[top].state.up === 'true') ||
        asymmetric ||
        [north, south, east, west].every((v) => v === 'none') ||
        (!tall && (covered || gate))
      sides.up = String(post)
      if (Object.keys(sides).every((key) => sides[key] === c.state[key])) break
      this.write(j, this.power[j], sides, '墙体连接更新')
    }
  }
  private baseConnections(i: number, retracted: boolean) {
    if (this.hasWalls) this.updateWall(this.near(i, DOWN), i)
    for (let d = 0; d < 4; d++) {
      if (d !== (this.facing[i] ^ 1)) this.sideConnection(i, d, retracted)
    }
  }
  private startMotion(i: number, extend: boolean, dropped: number, zero = false) {
    this.watchPower.add(i)
    const cell = this.cells[i],
      dir = this.facing[i],
      head = cell.head!,
      move = extend ? dir : dir ^ 1
    const plan = this.resolvePiston(i, extend)
    if (plan.blocked) return this.obstruction(i, plan.blocker)
    if (!dropped && plan.breakBoxes) {
      const ids = plan.breakBoxes
      if (this.noDrops) {
        for (const j of ids) {
          delete this.cells[j].deployed
          if (this.transport) this.transport.detach(j)
          else if (this.cells[j].stock)
            this.cells[j].stock = { ...this.cells[j].stock!, items: [] }
          this.onWrite?.(j, 0, 0, {}, '活塞破盒 · 已关闭破坏掉落')
        }
      } else if (!this.transport?.breakBoxes(ids)) return this.obstruction(i, undefined, true)
      this.relocate(ids, () => {
        for (const j of ids) this.cells[j].hidden = true
      })
    }
    if (!dropped && plan.fragile) for (const j of plan.fragile) this.breakBlock(j, '活塞挤压')
    if (!dropped && plan.displaceFluids) {
      const ids = plan.displaceFluids
      this.relocate(ids, () => {
        for (const j of ids) {
          this.cells[j].hidden = true
          this.onWrite?.(j, 0, 0, {}, '活塞挤出液体')
        }
      })
    }
    this.blocked.delete(i)
    const payload = dropped ? [] : plan.payload
    this.movingUpdates(payload, move, extend ? this.near(i, dir) : -1)
    this.events.relocate(
      payload,
      (j) => {
        if (this.kind[j] !== 'observer' && this.kind[j] !== 'composter') return -1
        const next = this.near(j, move ^ 1)
        return this.kind[next] === this.kind[j] && payload.includes(next) ? next : -1
      },
      this.micro ? (e) => this.micro!.schedule(e, 'cancel', ' · 方块移走') : undefined,
    )
    const status: PistonStatus = {
      action: extend ? 'extend' : dropped ? 'drop' : 'retract',
      until: this.tick + 2,
      count: dropped || payload.length,
    }
    const front = extend && cell.id === 'sticky_piston' ? this.near(i, dir) : -1
    const wetFront = this.cells[front]?.state.waterlogged === 'true' ? front : undefined
    const motion = {
      base: i,
      status,
      payload,
      head,
      move,
      wetFront,
      cause: this.micro?.current,
    }
    this.motions.set(i, motion)
    this.motionOrder.add(motion)
    const detail =
      (zero ? '零刻' : '') +
      (extend
        ? '伸出'
        : dropped
          ? zero
            ? '吐块'
            : '短脉冲吐块'
          : plan.silentHead
            ? '回拉失败，头部静默移除'
            : '收回') +
      ' · ' +
      status.count +
      ' 块'
    if (!extend) {
      this.write(i, 0, { extended: 'false' }, detail)
      this.sideConnection(head, dir, false)
    }
    for (const j of payload) {
      if (this.kind[j] === 'hatch') this.trapdoorConnection(j, true)
      this.queueWater(j)
    }
    // The moved row notifies its old positions before the head notifies its
    // neighbors. This order determines which QC requests enter the BE queue first.
    const vacated = payload.map((j) => this.cells[j].pos)
    this.relocate(
      [...payload, head],
      () => {
        const h = this.cells[head]
        h.pos = shift(cell.pos, dir)
        h.hidden = !extend
        if (extend) this.offsets.set(head, shift([0, 0, 0], dir, -1))
        for (const j of payload) {
          this.moving.add(j)
          if (this.kind[j] === 'piston') this.watchPower.add(j)
          this.blocked.delete(j)
          if (this.pistonChecks.delete(j)) this.micro?.block(j, 'cancel', '活塞被移走')
          this.cells[j].pos = shift(this.cells[j].pos, move)
          if (this.cells[j].state.waterlogged === 'true') {
            this.cells[j].state.waterlogged = 'false'
          }
          this.offsets.set(j, shift([0, 0, 0], move, -1))
        }
      },
      plan.silentHead && !dropped ? head : -1,
    )
    this.detachUnsupported(vacated)
    for (const j of payload) this.queueWater(j)
    if (extend) {
      // Java moves the payload before marking the base extended. Moving its
      // own QC source must not immediately retract the just-created head.
      this.settle()
      this.write(i, 15, { extended: 'true' }, detail)
      this.baseConnections(i, false)
    }
    if (!extend) this.world?.retract(i, head, 0)
    if (!this.ticking) this.moveFaces(motion, true)
  }
  private motionTicker(index: number, label: string) {
    if (this.micro?.deep) this.micro.block(index, 'ticker', '活塞临时方块实体 · ' + label)
  }
  private moveFaces(m: Motion, first: boolean) {
    // On extension the resolver installs payloads farthest-first and the
    // head last. On retraction it registers the base before the pulled row.
    // Geometry advances only when this particular moving piston is ticked.
    const extending = m.status.action === 'extend'
    const faces = m.head < 0 || !extending ? m.payload : [...m.payload, m.head]
    const ignore = this.world ? new Set(faces) : undefined
    const step = first ? ' · 前半程' : ' · 后半程'
    if (m.base >= 0 && !extending) {
      this.motionTicker(m.base, '收回底座' + step)
      if (ignore) this.world!.push(m.base, m.move, first, ignore, this.plateContact)
      this.world?.retract(m.base, m.head, first ? 0.5 : 1)
    }
    for (const j of faces) {
      this.motionTicker(j, (j === m.head ? '活塞头' : '被推方块') + step)
      if (ignore) this.world!.push(j, m.move, first, ignore, this.plateContact)
      if (first) this.offsets.set(j, shift([0, 0, 0], m.move, -0.5))
      else {
        this.offsets.delete(j)
        this.changed.add(j)
      }
    }
  }
  private interruptExtension(i: number, m: Motion) {
    // Only the head is forced to finish on a normal retraction. A sticky
    // piston can also finish its first pushed block. The rest keep ticking
    // independently, even if the piston has already started retracting.
    const first =
      this.cells[i].id === 'sticky_piston'
        ? this.at(shift(this.cells[i].pos, this.facing[i], 2))
        : -1
    const payload = m.payload.filter((j) => j !== first)
    const forced = { ...m, payload: m.payload.filter((j) => j === first) }
    if (payload.length) {
      m.base = -1
      m.head = -1
      m.payload = payload
    } else this.motionOrder.delete(m)
    // PistonMovingBlockEntity.finalTick restores the carried state verbatim.
    // Only the first block forced to finish by a sticky piston takes that path.
    // Later blocks and ordinary pistons complete normally and lose their water.
    if (m.wetFront === first && forced.payload.length) {
      this.cells[first].state.waterlogged = 'true'
      this.micro?.block(first, 'move', '提前结束 · 保留含水', this.cells[i].pos)
    }
    // finalTick restores the state immediately. It never performs the
    // remaining physical half-step on a forced finish.
    this.finishMotion(i, forced, true)
  }
  private finishMotion(i: number, motion: Motion, forced = false) {
    const { payload, head, status } = motion
    if (!forced) this.motionOrder.delete(motion)
    if (i >= 0) {
      this.motions.delete(i)
      this.changed.add(i)
      this.offsets.delete(head)
      this.changed.add(head)
      if (status.action !== 'extend') {
        this.world?.retract(i, head)
        this.motionTicker(i, '收回底座 · 到位')
        this.baseConnections(i, true)
        this.enqueue(i)
        this.notify(i)
        this.settle()
      }
    }
    for (const j of payload) {
      if (!forced) this.motionTicker(j, '被推方块 · 到位')
      this.moving.delete(j)
      if (this.hasWalls) this.updateWall(this.near(j, DOWN), j)
      if (this.hasPanes) this.paneConnections(j)
      if (this.kind[j] === 'note') this.cells[j].state.instrument = this.instrument(j)
      this.sky = undefined
      // ObserverBlock.onPlace clears a carried active pulse with
      // UPDATE_KNOWN_SHAPE. The neighboring wire keeps its saved outline.
      if (!(this.kind[j] === 'observer' && this.power[j] && !this.events.has(j))) {
        const wires = new Set<number>()
        this.dustNeighbors(j, wires)
        for (const wire of wires) this.connectDust(wire)
      }
      this.micro?.block(
        j,
        'move',
        '移动到位' + (this.cells[j].state.waterlogged === 'false' ? ' · 未含水' : ''),
        this.cells[i]?.pos,
      )
      this.offsets.delete(j)
      this.changed.add(j)
      if (this.kind[j] === 'observer' && !this.events.has(j)) {
        // The moving placeholder cannot observe a change. At landing, shape
        // recomputation schedules the moved observer after any ticks that ran
        // earlier this gt, including an opposite observer's scheduled fall.
        if (this.power[j]) this.write(j, 0, { powered: 'false' })
        else this.schedule(j, 2, 'rise')
      }
      if (this.kind[j] === 'composter' && this.power[j] === 7) this.schedule(j, 20, 'compost')
      if (this.kind[j] === 'detector' && this.power[j] && this.world)
        this.schedule(j, 20, 'sensor')
      this.checkGravity(j)
      if (this.kind[j] === 'track') this.alignTrack(j, true)
      if (this.flow) this.touchWater(j)
      else if (this.cells[j].state.waterlogged === 'false') this.queueWater(j)
      this.enqueue(j)
      this.notify(j)
      this.settle()
      if (this.kind[j] === 'hatch') this.trapdoorConnection(j)
    }
    if (i < 0) return
    if (status.action === 'extend') {
      if (!forced) this.motionTicker(head, '活塞头 · 到位')
      this.sideConnection(head, this.facing[i], true)
      this.notify(head)
      this.settle()
    }
    const p = this.power[i]
    this.onWrite?.(i, p, p, {}, (status.action === 'extend' ? '伸出' : '收回') + '到位')
  }
  // Block events run after scheduled redstone ticks and before moving-block
  // completion. Recheck power here to discard stale requests from the same gt.
  private pistonEvents() {
    const prior = this.phase
    const parent = this.micro?.current
    this.stage('BE')
    let budget = 0
    // Map iteration follows insertion order and visits events added by earlier moves.
    for (const [i, check] of this.pistonChecks) {
      if (!this.canTick(i)) continue
      const requested = typeof check === 'boolean' ? check : check.extend
      if (this.micro) this.micro.current = typeof check === 'boolean' ? undefined : check.cause
      this.pistonChecks.delete(i)
      this.changed.add(i)
      if (++budget > 100000) throw Error('活塞事件过多，请缩小投影。')
      if (this.moving.has(i)) {
        this.micro?.block(i, 'cancel', 'BE · 移动中')
        continue
      }
      this.watchPower.add(i)
      const inputs: Supply[] | undefined = this.micro?.tracing(i) ? [] : undefined
      const extend = !!this.pistonSignal(i, inputs)
      if (extend !== requested) {
        this.micro?.checked(i, 'cancel', 'BE · 供电复查不符', inputs)
        continue
      }
      if (extend === !!this.power[i]) {
        this.micro?.checked(i, 'skip', 'BE · 已处于目标状态', inputs)
        if (this.blocked.delete(i)) this.changed.add(i)
        continue
      }
      if (this.micro)
        this.micro.current = this.micro.checked(
          i,
          'fire',
          extend ? 'BE · 伸出' : 'BE · 收回',
          inputs,
        )
      const prev = this.motions.get(i)
      if (prev) {
        if (prev.status.action !== 'extend' || extend) continue
        this.interruptExtension(i, prev)
      }
      this.startMotion(
        i,
        extend,
        prev && this.cells[i].id === 'sticky_piston' ? prev.payload.length : 0,
        prev?.status.until === this.tick + 2,
      )
      this.settle()
    }
    this.stage(prior)
    if (this.micro) this.micro.current = parent
  }
  private canMove(m: Motion) {
    return (
      (m.base < 0 || this.canTick(m.base)) &&
      (m.head < 0 || m.status.action !== 'extend' || this.canTick(m.head)) &&
      m.payload.every(this.canTick)
    )
  }
  private advanceMotion(i: number, m: Motion) {
    // Keep a moving assembly together when a participating chunk pauses.
    if (!this.canMove(m)) {
      m.status.until++
      if (i >= 0) this.changed.add(i)
      return
    }
    if (this.micro) this.micro.current = m.cause
    if (m.status.until <= this.tick) this.finishMotion(i, m)
    else this.moveFaces(m, m.status.until === this.tick + 2)
    if (this.micro) this.micro.current = undefined
  }
  private advanceMotions() {
    if (!this.motionOrder.size) return
    for (const m of this.motionOrder) this.advanceMotion(m.base, m)
    this.settle()
  }
  private settle(payload?: number[]) {
    let count = 0
    const parent = this.micro?.current
    for (let e = this.dirty.next(); e !== undefined; e = this.dirty.next()) {
      const i = typeof e === 'number' ? e : e.i
      if (this.micro) this.micro.current = typeof e === 'number' ? undefined : e.cause
      if (typeof e !== 'number' && e.from && this.micro) {
        if (i < 0) this.micro.current = this.micro.block(~i, 'pp', '观察面变化', e.from)
        else {
          const origin = e.via ?? e.from
          const direction = this.cells[i].pos.map((x, k) => x - origin[k])
          const face = direction.findIndex((x) => x !== 0)
          const side =
            face < 0
              ? ''
              : ['东', '西', '上', '下', '南', '北'][2 * face + Number(direction[face] < 0)]
          this.micro.current = this.micro.block(
            i,
            'nc',
            '邻居更新' + (side ? ' · 向' + side : ''),
            e.from,
            e.via,
          )
        }
      }
      if (++count > 2000000) throw Error('单刻更新过多，请重置或缩小投影。')
      if (i < 0) {
        if (!this.cells[~i].hidden && !this.moving.has(~i) && !this.power[~i])
          this.schedule(~i, 2, 'rise')
        continue
      }
      this.queued[i] = 0
      if (this.moving.has(i) || this.cells[i].hidden) continue
      const k = this.kind[i],
        s = this.cells[i].state,
        on = !!this.power[i]
      if (k === 'piston' || k === 'dispenser') {
        const signal = this.pistonSignal(i, this.micro?.sample(i))
        this.watchPower.add(i)
        // A saved latch can disagree with direct power as well as QC power.
        // Only a real update (or an explicit placement refresh) should wake it.
        const latch = k === 'piston' ? s.extended : s.triggered
        if (this.initializing && (signal !== 2 || latch === 'true' || latch === 'false'))
          continue
        if (k === 'dispenser') {
          if (!!signal !== on) {
            this.write(
              i,
              signal ? 15 : 0,
              { triggered: String(!!signal) },
              signal ? '触发 · 4 gt 后执行' : '解除触发',
            )
            if (signal) this.schedule(i, 4, 'dispense')
          }
          continue
        }
        if (!signal && this.blocked.delete(i)) this.changed.add(i)
        if (!!signal === on || this.pistonChecks.has(i)) continue
        // A retracting base is a moving block until it is placed again.
        // An extension must be possible both here and at event execution.
        if (signal && this.motions.has(i)) continue
        if (signal) {
          const plan = this.resolvePiston(i, true)
          if (plan.blocked) {
            this.obstruction(i, plan.blocker)
            continue
          }
        }
        const cause = this.micro?.block(i, 'queue', signal ? 'BE · 请求伸出' : 'BE · 请求收回')
        this.pistonChecks.set(i, cause ? { extend: !!signal, cause } : !!signal)
        this.changed.add(i)
      } else if (k === 'tnt') {
        if (!this.initializing) this.prime(i, !!payload?.includes(i))
      } else if (k === 'crafter') {
        // No quasi-connectivity. Falling power resets the visible state but
        // cannot cancel an already scheduled craft.
        if (this.initializing && s.triggered !== undefined) continue
        const powered = !!this.inputPower(i)
        if (powered !== on) {
          this.write(
            i,
            powered ? 15 : 0,
            powered ? { triggered: 'true' } : { triggered: 'false', crafting: 'false' },
            powered ? '触发 · 4 gt 后合成' : '解除触发',
          )
          if (powered) this.schedule(i, 4, 'craft')
        }
      } else if (k === 'hopper') {
        // Restoring a saved enabled flag is not a neighbour update. Re-evaluate
        // on a real notification, or immediately for a full refresh.
        if (this.initializing && (s.enabled === 'true' || s.enabled === 'false')) continue
        const locked = !!this.inputPower(i)
        if (locked !== on)
          this.write(
            i,
            locked ? 15 : 0,
            { enabled: String(!locked) },
            locked ? '漏斗锁定' : '漏斗解锁',
          )
      } else if (k === 'track') {
        this.alignTrack(i)
      } else if (k === 'rail') {
        if (this.initializing && (s.powered === 'true' || s.powered === 'false')) continue
        const next = !!this.inputPower(i) || this.railPower(i)
        if (next !== on) this.write(i, next ? 15 : 0, { powered: String(next) })
      } else if (k === 'wire') {
        const p = this.inputPower(i, true)
        this.write(i, p, { power: String(p) })
      } else if (k === 'repeater') {
        const inputs = this.micro?.sample(i)
        const locked = !!this.side(i, inputs)
        if (inputs && locked) this.rear(i, inputs)
        if (locked !== (s.locked === 'true'))
          this.write(i, this.power[i], { locked: String(locked) })
        if (!locked && on !== !!this.rear(i, inputs))
          this.schedule(
            i,
            this.delay(i),
            on ? 'fall' : 'rise',
            this.prioritized(i) ? -3 : on ? -2 : -1,
          )
      } else if (k === 'comparator') {
        if (this.compare(i) !== this.power[i] || on !== (s.powered === 'true'))
          this.schedule(i, 2, 'sample', this.prioritized(i) ? -1 : 0)
      } else if (k === 'torch') {
        if (on !== this.torchOn(i)) this.schedule(i, 2, 'sample')
      } else if (k === 'lamp') {
        if (this.inputPower(i)) this.write(i, 15, { lit: 'true' })
        else if (on) this.schedule(i, 4, 'fall')
      } else if (
        k === 'bulb' ||
        k === 'note' ||
        k === 'hatch' ||
        k === 'gate' ||
        k === 'bell'
      ) {
        if (
          this.initializing &&
          (k === 'hatch' || k === 'note' || k === 'bell') &&
          (s.powered === 'true' || s.powered === 'false')
        )
          continue
        const active = !!this.inputPower(i)
        if (active !== (s.powered === 'true')) {
          const props: Props = { powered: String(active) }
          if (k === 'hatch' || k === 'gate') props.open = String(active)
          if (k === 'bulb' && active) props.lit = String(s.lit !== 'true')
          this.write(
            i,
            k === 'bulb' ? ((props.lit ?? s.lit) === 'true' ? 15 : 0) : active ? 15 : 0,
            props,
          )
        }
      }
    }
    if (this.micro) this.micro.current = parent
  }
  private scheduleFlow(i: number, react = false) {
    if (i < 0 || this.moving.has(i)) return
    const delay = fluidDelay(this.cells[i])
    if (!delay || (react && this.flow!.react(i))) return
    const task = this.waterTicks.add(this.tick + delay, i, 'flow')
    this.micro?.schedule(task, 'queue')
  }
  private touchWater(i: number, leaving = false) {
    if (leaving || !fluidDelay(this.cells[i])) {
      const task = this.waterTicks.cancel(i)
      this.micro?.schedule(task, 'cancel', ' · 流体已移走')
    } else this.scheduleFlow(i, true)
    const c = this.cells[i]
    const reacts = !leaving && (!!fluidDelay(c) || c.id === 'blue_ice' || c.id === 'soul_soil')
    for (const d of shapeOrder) this.scheduleFlow(this.near(i, d), reacts)
  }
  private formBlock(source: number, product: Product, i: number) {
    const cell = this.cells[i]
    this.relocate(
      source === i ? [i] : [source, i],
      () => {
        if (source !== i) {
          this.cells[source].hidden = true
          cell.pos = this.cells[source].pos
          cell.hidden = false
        }
        cell.id = product
        cell.state =
          product === 'basalt' ? { axis: 'y' } : product === 'brittle_ice' ? { age: '0' } : {}
        this.hardened.add(i)
        this.conductor[i] = Number(conducts(cell))
        this.onWrite?.(i, 0, 0, cell.state, '流体凝固 · ' + product)
      },
      source,
    )
  }
  private changeFluid(i: number, pos: Vec, level: number, fluid: Fluid, slow = false) {
    const c = this.cells[i]
    const lava = fluid === 'lava'
    if (!c.hidden && level >= 0) {
      if (slow) {
        const task = this.waterTicks.add(this.tick + 120, i, 'flow')
        this.micro?.schedule(task, 'queue')
      }
      if (c.id === fluid)
        this.write(
          i,
          0,
          { level: String(level) },
          lava ? '熔岩液位变化' : level ? '水位变化' : '形成水源',
        )
      else this.write(i, this.power[i], { waterlogged: 'true' }, '方块重新含水')
      return
    }
    this.relocate([i], () => {
      c.pos = pos
      c.hidden = level < 0
      if (level >= 0) {
        c.id = fluid
        c.state = { level: String(level) }
        this.hardened.delete(i)
        this.conductor[i] = 0
      }
      this.onWrite?.(
        i,
        0,
        0,
        level < 0 ? {} : { level: String(level) },
        lava
          ? level < 0
            ? '熔岩消退'
            : '熔岩扩散'
          : level < 0
            ? '水流消退'
            : level === 8
              ? '落水'
              : level
                ? '水流扩散'
                : '形成水源',
      )
    })
  }
  private blocksWater(i: number, d: number) {
    const c = this.cells[i]
    // Waterlogged leaves have a full collision cube on all six sides.
    if (this.kind[i] === 'leaves') return true
    if (this.flow && d >= 4) {
      if (c.id.endsWith('_trapdoor') && c.state.open !== 'true')
        return d === (c.state.half === 'top' ? UP : DOWN)
      if (c.id.endsWith('_slab') && c.state.type !== 'double')
        return d === (c.state.type === 'top' ? UP : DOWN)
      if (c.id.endsWith('_stairs')) return d === (c.state.half === 'top' ? UP : DOWN)
    }
    if (c.id.endsWith('_trapdoor')) return c.state.open === 'true' && d === (this.facing[i] ^ 1)
    if (c.id.endsWith('_stairs'))
      return d === this.facing[i] && !c.state.shape?.startsWith('outer')
    return c.id.endsWith('_slab') && c.state.type === 'double'
  }
  private refillSources(i: number) {
    const sources: number[] = []
    const below = this.near(i, DOWN)
    if (below < 0 || this.moving.has(below)) return sources
    for (let d = 0; d < 4; d++) {
      const j = this.near(i, d)
      if (j < 0 || this.moving.has(j) || this.blocksWater(i, d) || this.blocksWater(j, d ^ 1))
        continue
      const n = this.cells[j]
      if (
        n.state.waterlogged === 'true' ||
        n.id === 'bubble_column' ||
        (n.id === 'water' && !Number(n.state.level))
      )
        sources.push(j)
    }
    return sources
  }
  private queueWater(i: number) {
    if (this.flow) return
    if (this.cells[i].state.waterlogged === undefined || !wetPayload(this.cells[i].id)) return
    const sources = this.refillSources(i)
    if (sources.length >= 2)
      for (const j of sources) {
        const task = this.waterTicks.add(this.tick + 5, j, 'refill')
        this.micro?.schedule(task, 'queue')
      }
  }
  private refillFrom(source: number) {
    for (let d = 0; d < 4; d++) {
      const j = this.near(source, d)
      if (j < 0 || !this.displaced.has(j) || this.moving.has(j) || !this.canTick(j)) continue
      const c = this.cells[j]
      if (c.state.waterlogged !== 'false' || !wetPayload(c.id)) continue
      const sources = this.refillSources(j)
      if (sources.length >= 2 && sources.includes(source))
        this.write(j, this.power[j], { waterlogged: 'true' }, '方块重新含水')
    }
  }
  private leafDistance(i: number) {
    if (i < 0 || this.moving.has(i)) return 7
    if (this.table.leafSupport.has(this.cells[i].id)) return 0
    return this.table.leaves.has(this.cells[i].id) ? this.power[i] : 7
  }
  private checkDistance(i: number, neighbor?: number) {
    if (this.kind[i] === 'scaffold') this.schedule(i, 1, 'scaffold')
    if (this.kind[i] !== 'leaves' || !this.table.leaves.has(this.cells[i].id)) return
    if (neighbor !== undefined) {
      const next = this.leafDistance(neighbor) + 1
      // Before 26.4 only an unchanged direct log edge skipped the tick.
      if (this.power[i] === next && (next === 1 || this.table.version >= 5136)) return
    }
    this.schedule(i, 1, 'leaves')
  }
  private updateLeaves(i: number) {
    let distance = 7
    for (let d = 0; d < 6 && distance > 1; d++)
      distance = Math.min(distance, this.leafDistance(this.near(i, d)) + 1)
    if (this.power[i] !== distance)
      this.write(i, distance, { distance: String(distance) }, '树叶距离变化')
  }
  private scaffold(i: number) {
    const c = this.cells[i]
    const below = this.near(i, DOWN)
    const lower = this.cells[below]
    const stacked = lower?.id === 'scaffolding'
    let distance = stacked
      ? Number(lower.state.distance ?? 7)
      : this.connections(below) & (1 << UP)
        ? 0
        : 7
    for (let d = 0; d < 4 && distance > 1; d++) {
      const neighbor = this.cells[this.near(i, d)]
      if (neighbor?.id === 'scaffolding')
        distance = Math.min(distance, Number(neighbor.state.distance ?? 7) + 1)
    }
    if (distance === 7) {
      if (c.state.distance !== '7') this.breakBlock(i, '脚手架失去支撑')
      else if (this.world?.gravity) {
        if (!this.world.fall(i)) return this.review('gravityLimit', i)
        this.removeBlock(i, '脚手架开始下落')
      }
      if (c.hidden && c.state.waterlogged === 'true') this.flow?.releaseSource(i)
      return
    }
    const bottom = String(distance > 0 && !stacked)
    if (c.state.distance === String(distance) && c.state.bottom === bottom) return
    // onPlace schedules another check even when only the distance changed.
    this.schedule(i, 1, 'scaffold')
    this.write(i, distance, { distance: String(distance), bottom }, '脚手架支撑变化')
  }
  private fire({ i, action }: Scheduled) {
    // A scheduled observer tick cannot toggle a moving placeholder.
    if (this.moving.has(i) || this.cells[i].hidden) return
    const k = this.kind[i]
    if (action === 'leaves') this.updateLeaves(i)
    else if (action === 'scaffold') this.scaffold(i)
    else if (action === 'gravity') {
      const c = this.cells[i]
      if (!gravityBlock(c.id) || !replaces(this.cells[this.near(i, DOWN)])) return
      if (!this.world?.fall(i)) return this.review('gravityLimit', i)
      this.removeBlock(i, '失去支撑 · 开始下落')
    } else if (action === 'compost') {
      if (k === 'composter' && this.power[i] === 7) this.compost(i, 8)
    } else if (action === 'sensor') {
      this.contacts ??= this.world?.contacts()
      this.sensor(i, this.contacts?.get(i) ?? 0)
    } else if (action === 'dispense') {
      if (!this.transport) this.review(this.cells[i].stock ? 'transport' : 'stock', i)
      const detail = this.transport?.dispense(i, this.tick) ?? '计划刻到达 · 未转移物品'
      this.onWrite?.(i, this.power[i], this.power[i], {}, detail)
    } else if (action === 'craft') {
      if (!this.transport) this.review(this.cells[i].stock ? 'transport' : 'stock', i)
      const detail = this.transport?.craft(i, this.tick) ?? '计划刻到达 · 未执行合成'
      this.onWrite?.(i, this.power[i], this.power[i], {}, detail)
    } else if (action === 'release') {
      this.setSource(i, 0)
    } else if (k === 'repeater') {
      const inputs = this.micro?.sample(i)
      if (inputs) this.rear(i, inputs)
      if (this.side(i, inputs)) return
      if (action === 'rise') {
        this.write(i, 15, { powered: 'true' })
        if (!this.rear(i)) this.schedule(i, this.delay(i), 'fall', -2)
      } else if (!this.rear(i)) this.write(i, 0, { powered: 'false' })
    } else if (k === 'comparator') {
      const p = this.compare(i)
      this.write(i, p, { powered: String(p > 0) })
    } else if (k === 'torch') {
      const on = this.torchOn(i)
      if (!on && this.power[i]) {
        const history = (this.burns.get(i) ?? []).filter((t) => this.tick - t <= 60)
        history.push(this.tick)
        this.burns.set(i, history)
        if (history.length >= 8) this.schedule(i, 160, 'wake')
      }
      this.write(i, on ? 15 : 0, { lit: String(on) })
    } else if (k === 'lamp') {
      if (!this.inputPower(i)) this.write(i, 0, { lit: 'false' })
    } else if (k === 'observer') {
      // A neighbor can schedule the next tick while this tick is already in
      // the execution list. The block toggles its actual state at fire time.
      const on = !this.power[i]
      this.write(i, on ? 15 : 0, { powered: String(on) })
      if (on) this.schedule(i, 2, 'fall')
    }
  }
  private makeWorld(bodies: BodySpec[]) {
    const o = this.options
    return new MotionWorld(
      bodies,
      this.cells,
      this.at,
      this.offsets,
      this.chunks,
      o.legacyThrow,
      o.fixedHitMargin,
      o.legacyItemDrag ? 0.98 : Math.fround(0.98),
      o.projectileVersion ?? o.dataVersion,
      o.dataVersion,
      o.seed,
    )
  }
  throwPearl(player: PearlThrow) {
    if (this.options.physics === false) throw Error('投珠需要开启实体运动')
    const shot = pearlShot(
      player,
      this.options.projectileVersion ?? this.options.dataVersion ?? 0,
      ((this.options.seed ?? defaultSeed) + this.throws) >>> 0,
    )
    // A static projection may have released its spatial index. Build these
    // only at first use, without charging every small circuit for entities.
    if (!this.world) {
      if (!this.index.size) this.index = new BlockIndex(this.cells)
      this.world = this.makeWorld([])
      this.world.micro = this.micro
      for (const [base, m] of this.motions)
        if (m.status.action !== 'extend')
          this.world.retract(base, m.head, m.status.until > this.tick + 1 ? 0.5 : 1)
    }
    this.stage('input')
    const index = this.world.throwPearl(shot)
    this.throws++
    return index
  }
  applyAction(action: SimulationAction) {
    switch (action.type) {
      case 'throwPearl':
        return this.throwPearl(action.player)
      case 'input':
        return this.input(action.index, action.control, action.value)
      case 'launch':
        return this.launch(action.index, action.velocity)
      case 'chunks':
        return this.setChunks(action.chunks)
    }
  }
  launch(index: number, velocity: Vec) {
    this.stage('input')
    this.world?.launch(index, velocity)
  }
  setChunks(plan: ChunkPlan) {
    this.stage('input')
    this.chunks.plan = plan
  }
  private canTick = (i: number) => this.chunks.blocks(this.cells[i].pos)
  private sensor(i: number, count: number) {
    const weighted = this.kind[i] === 'analog'
    const divisor = this.cells[i].id === 'heavy_weighted_pressure_plate' ? 10 : 1
    this.setSource(i, weighted ? level(Math.ceil(count / divisor)) : count ? 15 : 0)
    // DetectorRailBlock.checkPressed notifies comparators on contact and
    // scheduled checks. A departing cart does not send an extra notification.
    if (this.kind[i] === 'detector') this.updateComparators(i)
    if (count) this.schedule(i, weighted ? 10 : 20, 'sensor')
  }
  private plateContact = (i: number) => {
    if (this.events.has(i) || this.power[i] || !this.world) return
    // BasePressurePlateBlock samples the whole touch box at first contact.
    // A later entity in this tick may still be at its previous position.
    const count = this.world.plateCount(i)
    if (!count) return
    if (this.micro?.deep) this.micro.block(i, 'entity', '压力板首次采样 · ' + count + ' 个实体')
    this.sensor(i, count)
    this.settle()
  }
  private advanceEntities() {
    if (!this.world?.active) return
    this.world.step(
      (i, signal) => {
        if (this.events.has(i)) return
        this.cartSignals.set(i, signal)
        this.sensor(i, 1)
        this.settle()
      },
      this.transport ? (cart) => this.transport!.collect(cart) : undefined,
      this.plateContact,
      (kind, body) => this.review(kind, body.index, body.pos, body.item?.id ?? body.id),
      this.tick,
    )
    this.transport?.finishEntities()
    this.cartSignals = this.world.detectorSignals()
    this.settle()
  }
  private daylight(i: number) {
    this.sky ??= new NoonLight(this.cells, this.conductor, this.moving)
    if (this.cells[i].hidden) return
    const shade = this.sky.shade(i, this.cells[i].pos)
    this.setSource(i, this.cells[i].state.inverted === 'true' ? shade : 15 - shade)
    this.settle()
  }
  step(count = 1) {
    for (let step = 0; step < count; step++) {
      this.ticking = true
      this.contacts = undefined
      this.tick++
      this.transport?.beginTick(this.tick)
      this.stage('NTE')
      for (const event of this.events.take(this.tick, this.canTick)) {
        if (this.micro)
          this.micro.schedule(
            event,
            this.moving.has(event.i) ? 'skip' : 'fire',
            this.moving.has(event.i) ? ' · 移动中' : '',
          )
        this.fire(event)
        this.settle()
      }
      this.stage('fluid')
      if (this.waterTicks.size)
        for (const event of this.waterTicks.take(this.tick, this.canTick)) {
          this.micro?.schedule(event, 'fire')
          if (this.flow) this.flow.tick(event.i)
          else this.refillFrom(event.i)
          this.settle()
        }
      this.pistonEvents()
      this.stage('E')
      this.advanceEntities()
      this.stage('TE')
      if (this.transport) {
        this.transport.step(this.tick)
        this.settle()
      } else if (this.tick % 20 === 0) {
        for (const i of this.detectors) if (this.canTick(i)) this.daylight(i)
      }
      // Moving block entities were registered during block events, after the
      // static tickers of the schematic. Never run these before a hopper tick.
      this.advanceMotions()
      if (this.world && this.transport) this.cartSignals = this.world.detectorSignals()
      this.stage('check')
      this.checkBuds()
      this.ticking = false
      this.stage('input')
    }
  }
  private setSource(i: number, p: number) {
    if (this.kind[i] === 'analog') this.write(i, p, { power: String(p) })
    else this.write(i, p ? 15 : 0, { powered: String(p > 0) })
  }
  input(i: number, control: Control, value = 0) {
    if (!this.cells[i] || this.cells[i].hidden || this.moving.has(i)) return
    this.stage('input')
    if (this.micro)
      this.micro.current = this.micro.block(
        i,
        'input',
        {
          toggle: '手动操作',
          cycle: '切换档位',
          update: '更新自身',
          neighbors: '更新相邻方块',
          level: '信号 ' + value,
          pulse: '测试脉冲 ' + value + ' gt',
        }[control],
      )
    const k = this.kind[i],
      s = this.cells[i].state
    // Player actions occur between world ticks. Only the test pulse tool
    // injects an edge directly into a block-event phase at the current gt.
    const pending = control === 'pulse' ? this.pistonChecks : undefined
    if (pending) this.pistonChecks = new Map()
    if (control === 'update' || control === 'neighbors') {
      if (control === 'update') {
        this.checkDistance(i)
        this.checkGravity(i)
        this.enqueue(i, true)
      } else
        for (const d of neighborOrder) {
          this.checkGravity(this.near(i, d))
          this.enqueue(this.near(i, d), true, i)
        }
    } else if (k === 'hatch' && control === 'toggle' && isInput(k, this.cells[i].id)) {
      this.write(i, this.power[i], { open: String(s.open !== 'true') })
    } else if (k === 'gate') {
      const open = s.open !== 'true'
      this.write(i, open ? 15 : 0, { open: String(open) })
    } else if (k === 'note') {
      this.write(i, this.power[i], {
        note: String(((Number(s.note) || 0) + 1) % 25),
      })
    } else if (k === 'observer') {
      if (!this.power[i]) this.schedule(i, 2, 'rise')
    } else if (k === 'button' || k === 'lever' || k === 'plate' || k === 'analog') {
      if (control === 'pulse' && value === 0) {
        // Two block-event phases at one clock value. Do not fire scheduled
        // ticks or move entities between these edges. Preserve an existing release.
        const before = this.power[i]
        this.setSource(i, before ? 0 : 15)
        this.settle()
        this.pistonEvents()
        this.checkBuds()
        this.setSource(i, before)
      } else {
        const canceled = this.events.cancel(i)
        this.micro?.schedule(canceled, 'cancel', ' · 输入覆盖')
        this.setSource(
          i,
          control === 'level'
            ? level(value)
            : control === 'pulse' || k === 'button' || !this.power[i]
              ? 15
              : 0,
        )
        if (control === 'pulse' || k === 'button')
          this.schedule(
            i,
            control === 'pulse'
              ? Math.min(1200, Math.max(1, Math.trunc(value) || 1))
              : this.buttonTime(i),
            'release',
          )
      }
    } else if (k === 'repeater' && control === 'cycle') {
      this.write(i, this.power[i], {
        delay: String(((this.delay(i) / 2) % 4) + 1),
      })
      this.enqueue(i)
    } else if (k === 'comparator' && control === 'cycle') {
      this.write(i, this.power[i], {
        mode: s.mode === 'subtract' ? 'compare' : 'subtract',
      })
      this.enqueue(i)
    }
    this.settle()
    if (pending) {
      this.pistonEvents()
      for (const [j, value] of this.pistonChecks) pending.set(j, value)
      this.pistonChecks = pending
    }
    this.checkBuds()
  }
  scheduledTicks() {
    return { block: this.events.entries(), fluid: this.waterTicks.entries() }
  }
  // Only advance the live worker when an event is guaranteed. An entity,
  // hopper or daylight detector can act without any pending scheduled ticks.
  get musicLookahead() {
    return this.transport?.musicLookahead() ?? 0
  }
  eventSearch(through: number) {
    if (
      this.events.runnable(through, this.canTick) ||
      this.waterTicks.runnable(through, this.canTick)
    )
      return 'live'
    for (const i of this.pistonChecks.keys()) if (this.canTick(i)) return 'live'
    for (const m of this.motionOrder)
      if (m.status.until <= through && this.canMove(m)) return 'live'
    return this.world?.active || this.transport?.active || this.detectors.length || this.pending
      ? 'preview'
      : 'idle'
  }
  get movingPistons() {
    return this.motionOrder.size
  }
  get pending() {
    return this.events.size + this.waterTicks.size + this.pistonChecks.size + this.movingPistons
  }
  entityReadings() {
    return this.world?.entityReadings() ?? []
  }
  blockIndex(pos: Vec) {
    // Small static circuits release their position index after wiring.
    if (this.index.size) return this.at(pos)
    return this.cells.findIndex((c) => !c.hidden && c.pos.every((v, k) => v === pos[k]))
  }
  canOperate(i: number) {
    return !!this.cells[i] && !this.cells[i].hidden && !this.moving.has(i)
  }
  initialChecks() {
    return {
      rewired: this.rewired,
      unpowered: this.cells.flatMap((c, i) =>
        this.kind[i] === 'repeater' &&
        this.power[i] &&
        c.state.locked !== 'true' &&
        !this.rear(i)
          ? [i]
          : [],
      ),
    }
  }
  frame(reset = false, checks?: Frame['initialChecks']): Frame {
    const changes = Array.from(
      this.changed,
      (index): Change => ({
        index,
        state: { ...this.cells[index].state },
        ...(this.hardened.has(index) ? { hardened: this.cells[index].id } : {}),
        ...(this.cells[index].deployed ? { boxId: this.cells[index].id } : {}),
        ...(this.cells[index].id === 'water' || this.cells[index].id === 'lava'
          ? { fluidId: this.cells[index].id }
          : {}),
        level: this.power[index],
        ...(this.bud.has(index) ? { bud: this.bud.get(index) } : {}),
        ...(this.displaced.has(index) || this.kind[index] === 'piston'
          ? {
              pos: this.cells[index].pos,
              hidden: this.cells[index].hidden,
              offset: this.offsets.get(index),
              piston:
                this.motions.get(index)?.status ??
                (this.pistonChecks.has(index)
                  ? { action: 'queued', count: 0, until: this.tick + 1 }
                  : this.blocked.has(index)
                    ? {
                        action: 'blocked',
                        count: 0,
                        until: 0,
                        reason: this.blocked.get(index),
                      }
                    : undefined),
            }
          : {}),
      }),
    )
    this.changed.clear()
    return {
      tick: this.tick,
      ...(reset ? { initialChecks: checks ?? this.initialChecks() } : {}),
      pending: this.pending,
      ...(this.blasts ? { blasts: this.blasts } : {}),
      entities: this.world?.changes(),
      inventories: this.transport?.changes(),
      totals: this.transport ? { ...this.transport.totals } : undefined,
      capacity: this.world
        ? { ...this.world.usage(), failedPrime: this.failedPrime }
        : undefined,
      ...(this.reviews.size ? { reviews: [...this.reviews.values()] } : {}),
      changes,
      reset,
    }
  }
}
