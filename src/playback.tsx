import { simulationPartsLimit } from './limits'
import { gravityBlock } from './gravity'
import { prepareSession } from './session-setup'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { ActionAt, Result, Scan } from './scan'
import {
  component,
  eventLookahead,
  stepBatch,
  describeCircuit,
  isInput,
  isPulseInput,
  maxProbes,
  probeName,
  readLevel,
  type Control,
  type Frame,
  type ReviewKind,
  type Hit,
  type Probe,
  type PistonStatus,
  type BudState,
  type Request,
  type SeekRequest,
  type SeekResult,
} from './circuit'
import { validateTargets, type Recording } from './recording'
import { mechanics, songOf } from './vanilla'
import { rules, type ThrowChoice } from './compatibility'
import { History } from './tracing'
import { network } from './inspection'
import { sameData, simple, type Scene, type Part, type Vec } from './litematic'
import {
  entityLimit,
  primedLimit,
  motionEligible,
  type BodyUpdate,
  type BodySpec,
} from './motion'
import { xyzText } from './models'
import { chunkMode, worldChunk, type ChunkPlan } from './placement'
import { ChunkMap, modeNames } from './chunk-map'
import { ChunkButtons, ChunkPanel } from './chunk-panel'

declare const __SIM_WORKER__: string
export function simulationWorker() {
  const url = URL.createObjectURL(new Blob([__SIM_WORKER__], { type: 'text/javascript' }))
  try {
    return new Worker(url)
  } finally {
    URL.revokeObjectURL(url)
  }
}
export class Session {
  scene: Scene
  sourceParts: Part[]
  merged: number
  blocks: Part[]
  entities: Part[]
  drops: Part[] = []
  totals?: Frame['totals']
  capacity?: Frame['capacity']
  blasts?: Frame['blasts']
  reviews: NonNullable<Frame['reviews']> = []
  skippedEntities = 0
  initialChecks?: Frame['initialChecks']
  recent = new Map<number, number>()
  cooldowns = new Map<number, number>()
  originalNBT = new Map<Part, Part['nbt']>()
  visibleEntities() {
    return this.entities.concat(this.drops).filter((p) => !p.hidden)
  }
  // Build only when the materials panel or CSV is requested. Subsequent
  // frames update the changed ids without scanning the whole projection.
  private blockCounts?: Map<string, number>
  materials() {
    if (!this.blockCounts) {
      this.blockCounts = new Map()
      for (const p of this.blocks) if (!p.hidden) this.countBlock(p.id, 1)
      if (this.scene.lights) this.countBlock('minecraft:light', this.scene.lights)
    }
    return [...this.blockCounts].sort((a, b) => b[1] - a[1])
  }
  private countBlock(id: string, amount: number) {
    const counts = this.blockCounts!
    const n = (counts.get(id) ?? 0) + amount
    if (n) counts.set(id, n)
    else counts.delete(id)
  }
  bodies: BodySpec[]
  bodyStates = new Map<Part, BodyUpdate>()
  generation = 0
  buds = new Map<number, BudState>()
  waitingBuds = new Set<number>()
  ids = new Map<Part, number>()
  levels: Uint8Array
  probes: Probe[] = []
  pistons: number[] = []
  motion = new Map<number, PistonStatus>()
  history = new History()
  spec: ReturnType<typeof describeCircuit>
  net: ReturnType<typeof network>
  private worker: Worker
  private listeners = new Set<() => void>()
  private touched = new Set<number>()
  private timer?: number
  private busy = false
  private skip = false
  private waiting: Request[] = []
  private actions: ActionAt[] = []
  readonly playerThrows: boolean
  private applied = 0
  private rebuilding?: number
  private seekNumber = 0
  private queuedSeek?: number | 'event'
  chunks: ChunkPlan = {}
  map = new ChunkMap()
  private initialChunks: ChunkPlan = this.chunks
  get recordedCount() {
    return this.actions.length
  }
  get actionCount() {
    return this.applied
  }
  private stopped = false
  private next = 0
  private status = {
    tick: 0,
    end: 0,
    seeking: undefined as number | 'event' | 'preview' | undefined,
    stepping: false,
    notice: '',
    pending: 0,
    running: false,
    speed: 20,
    ready: false,
    error: '',
    cursor: undefined as number | undefined,
    hit: undefined as Hit | undefined,
  }
  snapshot = () => this.status
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  private publish(patch: Partial<typeof this.status>) {
    this.status = { ...this.status, ...patch }
    this.listeners.forEach((fn) => fn())
  }
  constructor(
    source: Scene,
    public physics: boolean,
    draw: (session: Session, parts: Part[]) => void,
    public transport = true,
    public daylight = false,
    public origin: Vec = [0, 0, 0],
    public refreshOnLoad = false,
    private throwChoice: ThrowChoice = 'auto',
    record?: Recording,
    public waterFlow = false,
    public explosions = false,
    public seed?: number,
    public noDrops = false,
  ) {
    this.playerThrows = !!record?.actions.some((a) => a.type === 'throwPearl')
    const { sourceParts, parts, blocks, entities, bodies, net, spec, capacity } =
      prepareSession(source, physics, transport, waterFlow, this.playerThrows)
    this.sourceParts = sourceParts
    this.merged = source.parts.length - this.sourceParts.length
    this.scene = {
      ...source,
      parts,
    }
    this.blocks = blocks
    this.entities = entities
    this.bodies = bodies
    if (this.bodies.length === entityLimit)
      for (let i = this.bodies.at(-1)!.index + 1; i < this.entities.length; i++)
        if (motionEligible(this.entities[i])) this.skippedEntities++
    for (const b of this.bodies) this.entities[b.index].velocity = b.velocity
    this.net = net
    this.spec = spec
    for (const p of this.entities) if (p.nbt?.Item) this.originalNBT.set(p, p.nbt)
    // Keep dynamic item identities stable for selection and the live mesh.
    if (capacity) {
      for (let i = 0; i < capacity; i++)
        this.drops.push({
          kind: 'entity',
          id: 'minecraft:item',
          pos: [0, 0, 0],
          velocity: [0, 0, 0],
          state: {},
          nbt: {},
          items: [],
          region: '模拟生成',
          hidden: true,
          synthetic: true,
        })
      this.scene.parts.push(...this.drops)
    }
    this.spec.cells.forEach((c, i) => {
      if (c.head !== undefined) this.pistons.push(i)
      if (i < this.blocks.length) return
      const head: Part = {
        kind: 'block',
        id: 'minecraft:' + c.id,
        pos: c.pos,
        state: { ...c.state },
        items: [],
        nbt: c.stock ? { id: 'minecraft:shulker_box', Items: [] } : undefined,
        region: '',
        synthetic: true,
        hidden: c.hidden,
      }
      this.blocks.push(head)
      this.scene.parts.push(head)
    })
    this.blocks.forEach((p, i) => this.ids.set(p, i))
    this.levels = new Uint8Array(this.blocks.length)
    if (record) {
      validateTargets(record, this.spec.cells, this.entities.length, this.drops.length)
      this.actions = record.actions
      this.probes = record.probes
      this.initialChunks = this.chunks = record.initialChunks
      this.status.end = record.end
      this.status.speed = record.speed
      this.status.cursor = record.cursor
    }
    this.worker = simulationWorker()
    this.worker.onerror = (e) => this.fail(e.message || '无法启动模拟线程')
    this.worker.onmessageerror = () => this.fail('无法读取模拟线程的消息，请重新启动模拟。')
    this.worker.onmessage = ({ data }: MessageEvent<Frame>) => {
      if (this.stopped) return
      if (data.seekId !== undefined) {
        if (data.seekId !== this.rebuilding) return
        if (data.error) return this.cancelSeek(data.error)
        if (data.eventSearch === 'miss')
          return this.cancelSeek('', `未来 ${eventLookahead} gt 内无事件，已保留当前刻。`)
        this.finishSeek(true)
      }
      this.busy = false
      if (this.skip) {
        this.skip = false
        this.schedule()
        return
      }
      if (data.error) {
        this.fail(data.error)
        return
      }
      if (data.eventSearch === 'preview') {
        this.rebuild('event')
        return
      }
      if (data.eventSearch === 'idle') {
        this.cancelSeek('', '没有可执行的事件。')
        return
      }
      const seeking = this.status.seeking !== undefined
      if (seeking && data.reset) {
        this.applied = 0
        this.chunks = this.initialChunks
      }
      while (this.actions[this.applied]?.tick <= data.tick) {
        const a = this.actions[this.applied++]
        if (a.type === 'chunks') this.chunks = a.chunks
      }
      if (this.map.plan !== this.chunks) {
        this.map.plan = this.chunks
        this.map.layoutVersion++
        if (!data.reset) this.map.emit()
      }
      const changed = new Set<Part>()
      // A replay reports every change since tick zero. Keep the previous
      // visual state of touched blocks just until the new frame is applied.
      const prior: { index: number; level: number; part: Part }[] | undefined =
        seeking && data.reset ? [] : undefined
      if (data.reset) {
        this.initialChecks = data.initialChecks
        this.blockCounts = undefined
        this.generation++
        this.motion.clear()
        this.buds.clear()
        this.waitingBuds.clear()
        this.bodyStates.clear()
        this.recent.clear()
        this.cooldowns.clear()
        for (const p of this.drops)
          if (!p.hidden) {
            p.hidden = true
            changed.add(p)
          }
        for (const i of this.touched) {
          const c = this.spec.cells[i]
          if (prior && !c.stock)
            prior.push({ index: i, level: this.levels[i], part: { ...this.blocks[i] } })
          if (this.blocks[i].synthetic && c.stock) {
            this.blocks[i].id = 'minecraft:' + c.id
            this.blocks[i].nbt = { id: 'minecraft:shulker_box', Items: [] }
          }
          if (c.id === 'water' || c.id === 'lava' || c.id.endsWith('_concrete_powder'))
            this.blocks[i].id = 'minecraft:' + c.id
          if (c.stock) this.blocks[i].items = c.stock.items
          Object.assign(this.blocks[i], {
            state: { ...c.state },
            pos: c.pos,
            hidden: c.hidden,
            offset: undefined,
          })
          changed.add(this.blocks[i])
        }
        this.touched.clear()
        this.spec.cells.forEach(
          (c, i) => (this.levels[i] = c.saved ?? readLevel(c.id, c.state)),
        )
      }
      this.totals = data.totals
      this.capacity = data.capacity
      this.blasts = data.blasts
      this.reviews = data.reviews ?? []
      for (const { index, items, readyAt, cooldownOnly } of data.inventories ?? []) {
        this.cooldowns.set(index, readyAt)
        if (cooldownOnly) continue
        const p = this.blocks[index]
        p.items = items
        if (p.synthetic)
          p.nbt = {
            id: 'minecraft:shulker_box',
            Items: items.map((it) => it.data),
          }
        if (!seeking && !data.reset) {
          this.recent.delete(index)
          this.recent.set(index, data.tick)
        }
        if (this.recent.size > 8) this.recent.delete(this.recent.keys().next().value!)
        this.touched.add(index)
        changed.add(p)
      }
      for (const delta of data.entities ?? []) {
        const p = delta.index < 0 ? this.drops[~delta.index] : this.entities[delta.index]
        p.hidden = !!delta.removed
        changed.add(p)
        if (delta.removed) {
          this.bodyStates.delete(p)
          continue
        }
        if (delta.index < 0) {
          const id =
            'minecraft:' +
            (delta.pearl
              ? 'ender_pearl'
              : (delta.vehicle ??
                (delta.block ? 'falling_block' : delta.fuse === undefined ? 'item' : 'tnt')))
          if (p.id !== id) {
            p.id = id
            p.nbt = {}
            p.items = []
          }
          if (delta.block) p.nbt = { BlockState: { Name: 'minecraft:' + delta.block } }
          if (delta.vehicle)
            p.nbt = {
              id,
              Rotation: [delta.yaw ?? 0, 0],
              ...(delta.cargo ? { Items: delta.cargo.map((it) => it.data) } : {}),
            }
        }
        if (delta.item) {
          const it = delta.item
          // Reused slots can hold a different box with the same id and count.
          p.nbt = {
            ...p.nbt,
            Item: { ...it.data, id: it.id, count: it.count },
          }
        }
        p.pos = delta.pos
        p.velocity = delta.velocity
        p.pearlTrail = delta.pearl?.trail
        p.railAngles = delta.railAngles
        if (delta.cargo) p.items = delta.cargo
        this.bodyStates.set(p, delta)
      }
      for (const delta of data.changes) {
        const p = this.blocks[delta.index]
        const oldId = p.hidden ? undefined : p.id
        if (delta.hardened) p.id = 'minecraft:' + delta.hardened
        if (delta.boxId) p.id = 'minecraft:' + delta.boxId
        if (delta.fluidId) {
          p.id = 'minecraft:' + delta.fluidId
          p.nbt = undefined
          p.items = []
        }
        if (delta.bud) {
          this.buds.set(delta.index, delta.bud)
          if (delta.bud.waiting) this.waitingBuds.add(delta.index)
          else this.waitingBuds.delete(delta.index)
        }
        p.state = delta.state
        if (delta.pos) {
          p.pos = delta.pos
          p.hidden = delta.hidden && !delta.offset
          p.offset = delta.offset
          if (delta.piston) this.motion.set(delta.index, delta.piston)
          else this.motion.delete(delta.index)
        }
        const newId = p.hidden ? undefined : p.id
        if (this.blockCounts && oldId !== newId) {
          if (oldId) this.countBlock(oldId, -1)
          if (newId) this.countBlock(newId, 1)
        }
        this.levels[delta.index] = delta.level
        this.touched.add(delta.index)
        changed.add(p)
      }
      try {
        if (data.reset) this.map.reset(this.scene.parts, this.origin)
        else if (changed.size) this.map.refresh(changed)
        this.history.append(data)
        if (data.hit) this.stopClock()
        if (prior)
          for (const { index, level, part } of prior) {
            const p = this.blocks[index]
            if (
              p.id === part.id &&
              !!p.hidden === !!part.hidden &&
              this.levels[index] === level &&
              p.items === part.items &&
              p.nbt === part.nbt &&
              sameData(p.pos, part.pos) &&
              sameData(p.offset, part.offset) &&
              sameData(p.state, part.state)
            )
              changed.delete(p)
          }
        if (changed.size) draw(this, [...changed])
        const cursor = this.status.cursor
        this.publish({
          tick: data.tick,
          end: Math.max(this.status.end, data.tick),
          seeking: undefined,
          pending: data.pending,
          ready: true,
          error: '',
          running: this.status.running && !data.hit,
          hit: seeking ? data.hit : (data.hit ?? this.status.hit),
          stepping: this.status.stepping && this.waiting.some((r) => r.type === 'step'),
          notice: '',
          cursor:
            seeking || (data.hit && !data.reset) || cursor === undefined
              ? undefined
              : Math.max(this.history.first, cursor),
        })
        this.schedule()
      } catch (e) {
        this.fail(String(e))
      }
    }
    this.send({
      type: 'load',
      ...this.baseline(),
      probes: this.probes,
      replay: record
        ? {
            tick: record.tick,
            actions: record.actions.filter((a) => a.tick <= record.tick),
            hitOrder: record.hitOrder,
          }
        : undefined,
    })
  }
  // Wait for queued user edits, including changes dispatched during a running tick.
  settled(signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      const finish = () => {
        if (
          !signal?.aborted &&
          !this.stopped &&
          (this.busy || this.waiting.length || this.queuedSeek !== undefined || this.rebuilding)
        )
          return
        off()
        signal?.removeEventListener('abort', finish)
        if (signal?.aborted || this.stopped) reject(new DOMException('已取消', 'AbortError'))
        else if (!this.status.ready) reject(Error(this.status.error || '模拟尚未就绪。'))
        else resolve()
      }
      const off = this.subscribe(finish)
      signal?.addEventListener('abort', finish)
      finish()
    })
  }
  async recording(throwChoice: ThrowChoice, scopeOpen: boolean): Promise<Recording> {
    this.pause()
    await this.settled()
    const { tick, end, speed, cursor, hit } = this.status
    return {
      tick,
      end,
      speed,
      origin: this.origin,
      physics: this.physics,
      transport: this.transport,
      daylight: this.daylight,
      ...(this.noDrops ? { noDrops: true } : {}),
      ...(this.explosions ? { explosions: true } : {}),
      ...(this.seed !== undefined ? { seed: this.seed } : {}),
      ...(this.waterFlow ? { waterFlow: true } : {}),
      refreshOnLoad: this.refreshOnLoad,
      throwChoice,
      initialChunks: this.initialChunks,
      actions: this.actions.slice(),
      probes: this.probes,
      scopeOpen,
      cursor,
      hitOrder: hit?.order,
    }
  }
  private baseline() {
    const { physics, transport, daylight, origin, refreshOnLoad } = this
    return {
      cells: this.spec.cells,
      bodies: this.bodies,
      options: {
        physics,
        transport,
        daylight,
        seed: this.seed,
        explosions: this.explosions,
        noDrops: this.noDrops,
        waterFlow: this.waterFlow ? { min: this.scene.min, max: this.scene.max } : undefined,
        origin,
        refreshOnLoad,
        ...rules(this.scene.version, this.throwChoice),
        chunks: this.initialChunks,
      },
    }
  }
  // Preserve the paused simulation until the trial reaches its target.
  seek(tick: number | 'event') {
    if (
      this.stopped ||
      !this.status.ready ||
      (tick !== 'event' && (!Number.isSafeInteger(tick) || tick < 0 || tick > this.status.end))
    )
      return
    this.pause()
    if (this.busy || this.waiting.length) {
      this.queuedSeek = tick
      return
    }
    if (tick === 'event') {
      this.publish({ ready: false, seeking: tick, error: '', notice: '' })
      // Stop at the first recorded tick, including every input at that tick.
      let end = this.applied
      while (
        end < this.actions.length &&
        this.actions[end].tick === this.actions[this.applied].tick
      )
        end++
      this.send({
        type: 'next',
        actions: this.actions.slice(this.applied, end),
      })
      return
    }
    this.rebuild(tick)
  }
  private rebuild(tick: number | 'event') {
    try {
      const seekId = (this.rebuilding = ++this.seekNumber)
      this.publish({
        ready: false,
        seeking: tick === 'event' ? 'preview' : tick,
        error: '',
        notice: '',
      })
      const request: SeekRequest = {
        type: 'seek',
        seekId,
        options: this.baseline().options,
        probes: this.probes,
        replay:
          tick === 'event'
            ? { tick: this.status.tick, actions: this.actions, nextEvent: true }
            : { tick, actions: this.actions.filter((a) => a.tick <= tick) },
      }
      this.worker.postMessage(request)
    } catch (e) {
      this.cancelSeek(String(e))
    }
  }
  private finishSeek(accept: boolean) {
    if (this.rebuilding === undefined) return
    this.worker.postMessage({
      type: 'finishSeek',
      seekId: this.rebuilding,
      accept,
    } satisfies SeekResult)
    this.rebuilding = undefined
  }
  cancelSeek(error = '', notice = '') {
    this.finishSeek(false)
    this.queuedSeek = undefined
    this.publish({ ready: true, seeking: undefined, error, notice })
  }
  private fail(error: string) {
    this.finishSeek(false)
    this.queuedSeek = undefined
    this.waiting.length = 0
    this.busy = false
    this.stopClock()
    this.publish({
      ready: false,
      running: false,
      stepping: false,
      error,
      seeking: undefined,
    })
  }
  private send(request: Request) {
    if (this.stopped) return
    if (this.busy) {
      this.waiting.push(request)
      return
    }
    this.busy = true
    // Capture only dispatched actions, at the actual tick following any
    // queued advances. Pauses, playback speed and probe settings do not matter.
    const { tick, end } = this.status
    if (
      request.type === 'throwPearl' ||
      request.type === 'input' ||
      request.type === 'launch' ||
      request.type === 'chunks'
    ) {
      this.actions.length = this.applied
      this.applied = this.actions.push({ ...request, tick })
      if (tick < end) this.publish({ end: tick })
    } else if (request.type === 'step') {
      if (request.count > stepBatch) {
        this.waiting.unshift({
          type: 'step',
          count: request.count - stepBatch,
        })
        request.count = stepBatch
      }
      let until = this.applied
      while (this.actions[until]?.tick <= tick + request.count) until++
      if (until > this.applied) request.actions = this.actions.slice(this.applied, until)
    }
    try {
      this.worker.postMessage(request)
    } catch (error) {
      this.fail('模拟线程未能接收数据。' + String(error))
      if (request.type === 'load') {
        this.close()
        throw error
      }
    }
  }
  seedSnapshot() {
    if (
      this.busy ||
      this.waiting.length ||
      this.status.running ||
      this.status.stepping ||
      !this.status.ready
    )
      throw Error('请等当前操作完成后暂停模拟，再开始分析。')
    return { ...this.baseline(), actions: this.actions.slice() }
  }
  replay(axis: number, stride: number): Scan {
    if (this.busy || this.waiting.length || this.status.running || !this.status.ready)
      throw Error('请等当前操作完成后暂停模拟，再开始分析。')
    return {
      type: 'scan',
      axis,
      stride,
      origin: this.origin,
      ...this.baseline(),
      actions: this.actions.slice(0, this.applied),
      tick: this.status.tick,
    }
  }
  private schedule() {
    if (this.busy || this.stopped) return
    // Keep user commands in order and only one advance in flight. A breakpoint
    // cancels queued advances before the worker can cross the selected tick.
    if (this.waiting.length) {
      this.send(this.waiting.shift()!)
      return
    }
    if (this.queuedSeek !== undefined) {
      const target = this.queuedSeek
      this.queuedSeek = undefined
      this.seek(target)
      return
    }
    if (!this.status.ready || !this.status.running) return
    window.clearTimeout(this.timer)
    this.timer = window.setTimeout(
      () => {
        if (this.busy || !this.status.running) return
        // Keep the clock independent of render time. Run every missed tick in order,
        // but coalesce the resulting screen changes. Bound backlog after tab suspension.
        const now = performance.now()
        const period = 1000 / this.status.speed
        const count = Math.min(10, Math.max(1, 1 + Math.floor((now - this.next) / period)))
        this.next = Math.max(now, this.next + count * period)
        this.send({ type: 'step', count })
      },
      Math.max(0, this.next - performance.now()),
    )
  }
  play(speed = this.status.speed) {
    if (!this.status.ready) return
    this.publish({
      speed,
      running: true,
      cursor: undefined,
      hit: undefined,
      notice: '',
    })
    this.next = performance.now() + 1000 / speed
    this.schedule()
  }
  speed(speed: number) {
    if (this.status.running) this.play(speed)
    else this.publish({ speed })
  }
  private stopClock() {
    window.clearTimeout(this.timer)
    this.waiting = this.waiting.filter((r) => r.type !== 'step')
  }
  pause() {
    this.stopClock()
    this.publish({ running: false, stepping: false })
  }
  step(count: number) {
    if (!this.status.ready || !validStep(count, this.status.tick)) return
    window.clearTimeout(this.timer)
    this.publish({
      running: false,
      stepping: count > stepBatch,
      cursor: undefined,
      hit: undefined,
      notice: '',
    })
    this.send({ type: 'step', count })
  }
  reset(origin = this.origin) {
    this.stopClock()
    this.origin = origin
    this.finishSeek(false)
    this.queuedSeek = undefined
    this.actions = []
    this.applied = 0
    this.skip = this.busy
    this.waiting.length = 0
    this.publish({
      ready: false,
      running: false,
      stepping: false,
      notice: '',
      cursor: undefined,
      hit: undefined,
      end: 0,
      seeking: undefined,
    })
    this.initialChunks = this.chunks
    this.send({
      type: 'reset',
      probes: this.probes,
      origin,
      chunks: this.chunks,
    })
  }
  setChunks(chunks: ChunkPlan) {
    if (!this.status.ready) return
    this.stopClock()
    this.chunks = chunks
    this.map.plan = chunks
    this.map.layoutVersion++
    this.map.emit()
    this.publish({ running: false, cursor: undefined, hit: undefined })
    this.send({ type: 'chunks', chunks })
  }
  inspect(tick?: number) {
    if (tick !== undefined) this.stopClock()
    this.publish({
      cursor: tick,
      running: tick === undefined && this.status.running,
    })
  }
  private watch(probes: Probe[]) {
    if (this.rebuilding || this.status.seeking !== undefined) return
    this.probes = probes
    this.publish({ hit: undefined })
    this.send({ type: 'watch', probes })
  }
  toggleProbe(index: number) {
    if (this.probes.some((p) => p.index === index)) {
      this.watch(this.probes.filter((p) => p.index !== index))
      return
    }
    if (this.probes.length >= maxProbes || component(this.spec.cells[index].id) === 'passive')
      return
    let slot = 0
    while (this.probes.some((p) => p.slot === slot)) slot++
    this.watch(
      [...this.probes, { index, slot, trigger: 'off' as const, target: 15 }].sort(
        (a, b) => a.slot - b.slot,
      ),
    )
  }
  configure(index: number, patch: Partial<Pick<Probe, 'trigger' | 'target'>>) {
    this.watch(this.probes.map((p) => (p.index === index ? { ...p, ...patch } : p)))
  }
  input(p: Part, control: Control, value = 0) {
    if (!this.status.ready) return
    if (this.status.stepping) this.pause()
    if (this.status.hit || this.status.cursor !== undefined)
      this.publish({ cursor: undefined, hit: undefined })
    const index = this.ids.get(p)
    if (index !== undefined) this.send({ type: 'input', index, control, value })
  }
  launch(index: number, velocity: Vec) {
    if (!this.status.ready || this.status.running) return
    if (this.status.stepping) this.pause()
    this.publish({ cursor: undefined, hit: undefined })
    this.send({ type: 'launch', index, velocity })
  }
  use(p: Part) {
    const k = component(simple(p.id))
    if (isInput(k, simple(p.id))) this.input(p, 'toggle')
    else if (k === 'repeater' || k === 'comparator') this.input(p, 'cycle')
  }
  close() {
    this.stopped = true
    window.clearTimeout(this.timer)
    this.worker.terminate()
    this.listeners.forEach((fn) => fn())
    this.listeners.clear()
  }
}

const maxStep = 1_000_000
function validStep(count: number, tick: number) {
  return (
    Number.isSafeInteger(count) &&
    count > 0 &&
    count <= maxStep &&
    Number.isSafeInteger(tick + count)
  )
}

export function ResetDialog({
  run,
  origin,
  close,
  confirm,
}: {
  run: Session
  origin?: Vec
  close: () => void
  confirm: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { end } = useSyncExternalStore(run.subscribe, run.snapshot)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="resetDialog"
      aria-labelledby="resetTitle"
      aria-describedby="resetDetail"
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={close}
    >
      <h3 id="resetTitle">{origin ? '更改世界原点并清空回放？' : '清空当前回放？'}</h3>
      {origin && <p>新原点为 {origin.join(', ')}。</p>}
      <p id="resetDetail">
        重置将清空整条时间轴（0 至 {end} gt）和全部 {run.recordedCount}{' '}
        次操作，未保存的进度无法恢复。已保存的 .lens 文件不受影响。
      </p>
      <div>
        <button onClick={close}>取消</button>
        <button className="erase" onClick={confirm}>
          清空记录并重置
        </button>
      </div>
    </dialog>
  )
}

export function Transport({
  run,
  exit,
  openLog,
}: {
  run: Session
  exit: () => void
  openLog: () => void
}) {
  const { tick, running, ready, pending, speed, error, hit, end, seeking, stepping, notice } =
    useSyncExternalStore(run.subscribe, run.snapshot)
  const [draft, setDraft] = useState<string>()
  const [amount, setAmount] = useState('10')
  const canStep = validStep(Number(amount), tick)
  const previous = run.history.rows.at(-1)?.previousEvent ?? 0
  const searching = seeking === 'event' || seeking === 'preview'
  const target = draft === undefined ? tick : Number(draft)
  const valid = draft !== '' && Number.isSafeInteger(target) && target >= 0 && target <= end
  useEffect(() => setDraft(undefined), [tick, ready, running])
  const stoppedAt = hit && run.probes.find((p) => p.index === hit.index)
  return (
    <div className="transport">
      <div className="timeRow">
        <strong data-clock>{tick} gt</strong>
        <span>
          {searching
            ? '查找中'
            : seeking !== undefined
              ? '重放中'
              : !ready
                ? error
                  ? '已停止'
                  : '准备中'
                : stepping
                  ? '步进中'
                  : running
                    ? '运行中'
                    : '已暂停'}{' '}
          · 待执行 {pending}
        </span>
        <button className="exitSim" onClick={exit}>
          退出模拟
        </button>
      </div>
      <div className="timeRow">
        <button
          className="primary"
          disabled={!ready}
          onClick={() => (running || stepping ? run.pause() : run.play())}
        >
          {running || stepping ? '暂停' : '运行'}
        </button>
        <button
          disabled={!ready || stepping}
          title="暂停并前进一个游戏刻"
          onClick={() => run.step(1)}
        >
          +1 gt
        </button>
        <button
          disabled={!ready || stepping}
          title="暂停并前进一个红石刻"
          onClick={() => run.step(2)}
        >
          +2 gt
        </button>
        <button
          disabled={!ready || !tick}
          title="暂停并回到 0 gt，保留完整回放"
          onClick={() => run.seek(0)}
        >
          回到开头
        </button>
        <select
          aria-label="模拟速度"
          value={speed}
          onChange={(e) => run.speed(+e.target.value)}
        >
          {[1, 2, 5, 10, 20, 40].map((n) => (
            <option key={n} value={n}>
              {n} TPS
            </option>
          ))}
        </select>
      </div>
      {seeking !== undefined ? (
        <div className="timeRow">
          <span>{searching ? '正在查找下一个事件…' : `从 0 gt 重放至 ${seeking} gt…`}</span>
          {seeking !== 'event' && (
            <button onClick={() => run.cancelSeek()}>
              {searching ? '取消查找' : '取消重放'}
            </button>
          )}
        </div>
      ) : (
        <>
          <form
            className="timeRow timeline advance"
            onSubmit={(e) => {
              e.preventDefault()
              if (ready && !stepping && canStep) run.step(Number(amount))
            }}
          >
            <input
              aria-label="步进刻数"
              title="输入 1 至 1,000,000 的整数，按 Enter 步进"
              type="number"
              min={1}
              max={maxStep}
              required
              value={amount}
              onFocus={(e) => e.currentTarget.select()}
              disabled={!ready || stepping}
              onChange={(e) => setAmount(e.target.value)}
            />
            <span>gt</span>
            <button type="submit" disabled={!ready || stepping || !canStep}>
              步进
            </button>
            <button
              type="button"
              className="previousEvent"
              disabled={!ready || stepping || !tick}
              title={`回到上一个事件所在刻，最早回到 0 gt（目标 ${previous} gt）`}
              onClick={() => run.seek(previous)}
            >
              上一个事件
            </button>
            <button
              type="button"
              disabled={!ready || stepping}
              title="跳过空刻，停在下一个有计划刻、方块事件、状态变化或回放操作的游戏刻末"
              onClick={() => run.seek('event')}
            >
              下一个事件
            </button>
          </form>
          {notice && (
            <div role="status" className="timeRow">
              <span>{notice}</span>
            </div>
          )}
          <form
            className="timeRow timeline"
            onSubmit={(e) => {
              e.preventDefault()
              if (ready && valid && target !== tick) run.seek(target)
            }}
          >
            <button
              type="button"
              disabled={!ready || tick === 0}
              onClick={() => run.seek(tick - 1)}
            >
              −1 gt
            </button>
            <input
              type="range"
              aria-label="模拟时间轴"
              min={0}
              max={end}
              value={valid ? target : tick}
              disabled={!ready || !end || running}
              onChange={(e) => setDraft(e.target.value)}
            />
            <input
              title="输入已运行的游戏刻，按 Enter 跳转"
              aria-label="目标游戏刻"
              type="number"
              min={0}
              max={end}
              value={draft ?? tick}
              disabled={!ready || running}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button type="submit" disabled={!ready || running || !valid || target === tick}>
              跳转
            </button>
          </form>
          {tick < end && ready && (
            <div className="timeRow branch">
              <span>新操作会替换后续记录</span>
              <button onClick={() => run.seek(end)}>末尾 {end} gt</button>
            </div>
          )}
        </>
      )}
      {hit && (
        <button
          className="breakHit"
          onClick={() => {
            run.inspect()
            openLog()
          }}
        >
          <span>
            <strong>
              命中断点 · {hit.tick} gt · #{hit.order}
            </strong>
            <small>
              {stoppedAt && probeName(stoppedAt) + ' · '}
              {xyzText(hit.pos ?? run.blocks[hit.index].pos)}　{hit.before} → {hit.after}
            </small>
          </span>
          查看波形 →
        </button>
      )}
      {error && <p className="simWarning">{error}</p>}
      {(run.totals?.craftFailure ||
        run.totals?.limited ||
        run.capacity?.failedPrime ||
        run.skippedEntities > 0) && (
        <p className="simWarning" data-simulation-error role="alert">
          模拟异常 · 部分操作或实体未参与模拟。请查看「电路模拟」中的详情。
        </p>
      )}
    </div>
  )
}

export type Access = {
  run: Session
  label: (id: string) => string
  select: (p: Part, focus: boolean) => void
}
export const reviewText: Record<ReviewKind, string> = {
  outside: '越界后停止运动，物品仍计入核算',
  portal: '船筏停在传送门，未跨维度运输',
  itemPortal: '掉落物已进入下界传送门，未模拟另一维度的去向',
  stock: '库存或禁用槽未确认，操作已跳过',
  special: '物品交互未执行，保留物品',
  physics: '实体运动已关闭，物品未抛出',
  transport: '物品运输未运行，跳过本次操作',
  box: '无法安全生成潜影盒掉落物，保留原状',
  blastUnknown: '缺少抗爆数据，该方块按不可破坏处理',
  blastMoving: '爆炸命中运动中的活塞结构，保留移动状态',
  blastInventory: '容器已炸毁，库存或潜影盒数据不完整，未生成对应物品',
  dropUnknown: '方块已破坏，未模拟该战利品表',
  dropLimit: '运动实体已满，部分掉落物未生成',
  gravityLimit: '运动实体已满，重力方块留在原处',
  flowLimit: '新增水格已达上限，跳过该处扩散',
}

function CapacityPanel({ run, select, label, openScope }: Access & { openScope: () => void }) {
  const { tick, ready, error } = useSyncExternalStore(run.subscribe, run.snapshot)
  const usage = run.capacity,
    fail = usage?.failedPrime,
    craft = run.totals?.craftFailure
  const latest = run.totals?.lastLimited
  const full = usage && (usage.moving === entityLimit || usage.primed === primedLimit)
  const parts = run.sourceParts.length + run.merged
  const failed = !!(error || fail || craft || latest || run.skippedEntities)
  const review = (at: number) => {
    if (run.history.at(at)) run.inspect(at)
    else {
      run.inspect(undefined)
      run.seek(at)
    }
    openScope()
  }
  function jump(at: number) {
    return (
      <button disabled={!ready} onClick={() => review(at)}>
        {run.history.at(at) ? '查看波形' : '重放至'} · {at} gt
      </button>
    )
  }
  function locate(pos: Vec) {
    const block = run.net.index.get(pos.join())
    if (!block || block.hidden || !block.pos.every((v, k) => v === pos[k])) return null
    return (
      <button
        onClick={() => {
          run.pause()
          select(block, true)
        }}
      >
        定位 · {xyzText(pos)}
      </button>
    )
  }
  return (
    <>
      <section
        className="runSummary"
        data-health={failed ? 'error' : run.reviews.length ? 'warning' : 'normal'}
      >
        <div>
          <strong>运行摘要 · {tick} gt</strong>
          <b>{failed ? '存在异常' : run.reviews.length ? '需复核' : '未记录异常'}</b>
        </div>
        <small>从初态累计，回退后同步重算。支持范围见「模拟可信度」。</small>
        {run.noDrops && <small>破坏不生成掉落物 · 含容器内的物品</small>}
        {run.seed !== undefined && <small>模拟种子 {run.seed}</small>}
        {run.explosions && (
          <div className="blastReport" data-blasts={run.blasts?.count ?? 0}>
            <strong>
              爆炸 {run.blasts?.count ?? 0} 次 · 破坏 {run.blasts?.destroyed ?? 0} 格 · 连锁点燃{' '}
              {run.blasts?.chains ?? 0}
            </strong>
            {run.blasts && (
              <>
                <span>
                  最近爆心 {run.blasts.last.center.map((n) => n.toFixed(2)).join(', ')} · 破坏{' '}
                  {run.blasts.last.destroyed} 格
                </span>
                <span>
                  实体受冲击 {run.blasts.pushed} 次 · 炸毁 {run.blasts.lost} 堆掉落物
                </span>
                {jump(run.blasts.last.tick)}
              </>
            )}
          </div>
        )}
        {run.reviews.map((r) => {
          const entity = r.kind === 'outside' || r.kind === 'portal'
          const part =
            r.kind === 'itemPortal'
              ? undefined
              : entity
                ? r.index < 0
                  ? run.drops[~r.index]
                  : run.entities[r.index]
                : run.blocks[r.index]
          return (
            <div key={r.kind} className="reviewNote" data-review={r.kind}>
              <strong>
                {r.kind === 'special' && r.id === 'composter'
                  ? '无法识别自定义堆肥规则，保留物品'
                  : r.kind === 'special' && r.id === 'jukebox'
                    ? '曲目或唱片机数据不完整，保留物品'
                    : reviewText[r.kind]}{' '}
                · {r.count} 次
              </strong>
              <span>
                最近一次 · {label(r.id.includes(':') ? r.id : 'minecraft:' + r.id)} ·{' '}
                {xyzText(r.pos)}
              </span>
              <div>
                {jump(r.tick)}
                {part && !part.hidden && (
                  <button
                    onClick={() => {
                      run.pause()
                      select(part, true)
                    }}
                  >
                    定位{entity ? '实体' : '元件'}
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </section>
      <p
        data-capacity
        className={full || parts === simulationPartsLimit ? 'simWarning' : undefined}
      >
        部件 {parts} / {simulationPartsLimit}
        {run.physics && (
          <>
            {' '}
            · 运动实体 {usage?.moving ?? run.bodies.length} / {entityLimit} · 已点燃 TNT{' '}
            {usage?.primed ?? 0} / {primedLimit}
          </>
        )}
        {parts === simulationPartsLimit && ' · 部件已满'}
        {usage?.moving === entityLimit && ' · 运动实体已满'}
        {usage?.primed === primedLimit && ' · TNT 已满'}
      </p>
      {run.skippedEntities > 0 && (
        <p className="simWarning" data-static-overflow>
          载入时超过运动实体上限，另有 {run.skippedEntities} 个可运动实体保持静态。
        </p>
      )}
      {fail && (
        <p className="simWarning" data-tnt-limit>
          TNT 点燃因容量不足失败 {fail.count} 次。最近一次在 {fail.tick} gt，
          {xyzText(fail.pos)}。{locate(fail.pos)}
          {jump(fail.tick)}
        </p>
      )}
      {latest && (
        <p className="simWarning" data-entity-limit>
          运动实体容量不足，运输受阻 {run.totals?.limited} 次。最近一次在 {latest.tick} gt，
          {xyzText(latest.pos)}，{latest.operation}未执行。
          {locate(latest.pos)}
          {jump(latest.tick)}
        </p>
      )}
      {craft && (
        <div className="simWarning" data-craft-failure>
          <strong>模拟异常 · 合成已跳过 {craft.count} 次</strong>
          <p>
            最近一次在 {craft.tick} gt，{craft.reason}。
            {craft.overflow !== undefined && <>原版应抛出 {craft.overflow} 件。</>}
            Lens 已保留全部原料，本次未产出 {label(craft.item)} × {craft.amount}
            。后续结果可能受影响。
          </p>
          <button
            onClick={() => {
              run.pause()
              select(run.blocks[craft.index], true)
            }}
          >
            定位合成器 · {xyzText(run.blocks[craft.index].pos)}
          </button>
          {jump(craft.tick)}
        </div>
      )}
    </>
  )
}
export function SimulationPanel({
  run,
  label,
  select,
  openScope,
}: Access & { openScope: () => void }) {
  const [query, setQuery] = useState('')
  // Update control membership only on a blast or rewind, not every gt.
  useSyncExternalStore(run.subscribe, () => run.blasts?.count ?? 0)
  const inputs = run.blocks.filter(
    (p) => !p.hidden && isInput(component(simple(p.id)), simple(p.id)),
  )
  inputs.sort((a, b) => Number(a.id.endsWith(':observer')) - Number(b.id.endsWith(':observer')))
  const results = inputs.filter((p) =>
    (p.id + label(p.id) + xyzText(p.pos))
      .replaceAll(' ', '')
      .toLowerCase()
      .includes(query.toLowerCase().replaceAll(' ', '')),
  )
  const pearl = useSyncExternalStore(run.subscribe, () => {
    for (const [part, body] of run.bodyStates) if (body.pearl && !part.hidden) return part
  })
  const { unsupported } = run.spec
  return (
    <>
      <h3>
        电路模拟
        <small>实验性</small>
      </h3>
      <p>点选输入源可发送 0–1200 gt 脉冲。剖切只影响显示。</p>
      {pearl && (
        <button
          className="wide"
          onClick={() => {
            run.pause()
            select(pearl, false)
          }}
        >
          查看珍珠弹道 <span aria-hidden="true">→</span>
        </button>
      )}
      <CapacityPanel run={run} label={label} select={select} openScope={openScope} />
      {!!run.merged && <p>模拟副本已合并 {run.merged} 个跨区域重复方块，原投影保持不变。</p>}
      <p>活塞与更新顺序采用近似规则。待执行数统计电路、流体和活塞事件。</p>
      <InitialChecks run={run} select={select} />
      {run.refreshOnLoad && <p>已启用「载入时更新全部元件」。</p>}
      <ChunkPanel run={run} key={run.origin.join()} />
      <PositionScan run={run} label={label} select={select} />
      {run.spec.cells.some((c) => c.id === 'tnt') && (
        <p className="simWarning">
          {run.explosions
            ? '爆炸破坏已启用，连锁引信为 10–29 gt。先按爆炸前的遮挡计算冲击，再破坏方块。'
            : run.physics
              ? `TNT 复制为近似模拟，同时最多保留 ${primedLimit} 个已点燃的 TNT。80 gt 引信结束后移除实体，不破坏地形。`
              : '实体运动已关闭，TNT 不会点燃。'}
        </p>
      )}
      {run.waterFlow && (
        <p>动态水流与熔岩已启用。投影边界封闭，水流延迟 5 gt，主世界熔岩通常延迟 30 gt。</p>
      )}
      {run.daylight && (
        <p>正午遮光测试已启用，每 20 gt 按投影内的遮挡和侧向采光重新设置信号。</p>
      )}
      <button className="wide" onClick={openScope}>
        查看波形与断点 <span aria-hidden="true">→</span>
      </button>
      <FlowPanel run={run} select={select} label={label} />
      {!!run.entities.length && (
        <p>
          {run.physics ? (
            <>
              载入时参与运动 {run.bodies.length} 个，静态{' '}
              {run.entities.length - run.bodies.length} 个。可从「实体」中选择对象并设置速度。
            </>
          ) : (
            '本次模拟已关闭实体运动。'
          )}
        </p>
      )}
      <BudList run={run} select={select} label={label} />
      {!!unsupported.length && (
        <details className="simWarning">
          <summary>静态方块明细 · {unsupported.length} 种</summary>
          {unsupported.map(([id, n]) => (
            <div key={id}>
              {label(id.includes(':') ? id : 'minecraft:' + id)} × {n}
            </div>
          ))}
        </details>
      )}
      <h3>
        输入源 <b>{inputs.length}</b>
      </h3>
      <input
        className="simQuery"
        placeholder="搜索拉杆、按钮或坐标"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {results.slice(0, 100).map((p, i) => (
        <div className="inputRow" key={i}>
          <button className="row" onClick={() => select(p, true)}>
            <span>
              {label(p.id)}
              <small>{xyzText(p.pos)}</small>
            </span>
          </button>
          <QuickControl run={run} p={p} />
        </div>
      ))}
      {!results.length && <p>没有匹配的输入源。可以在视图中点选中继器或比较器切换设置。</p>}
      {results.length > 100 && <p>已显示前 100 项，可按坐标筛选。</p>}
      {!!run.pistons.length && <PistonList run={run} label={label} select={select} />}
    </>
  )
}
function PositionScan({ run, select, label }: Access) {
  const { tick, ready, running } = useSyncExternalStore(run.subscribe, run.snapshot)
  const [axis, choose] = useState(1)
  const [stride, setStride] = useState('1')
  const [results, setResults] = useState<Result[]>([])
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const task = useRef<Worker | null>(null)
  const stop = () => {
    task.current?.terminate()
    task.current = null
    setBusy(false)
  }
  // A scan always refers to the paused state at which it was requested.
  useEffect(() => {
    stop()
    setResults((prev) => (prev.length ? [] : prev))
    fail('')
    return () => {
      task.current?.terminate()
      task.current = null
    }
  }, [run, run.generation, run.actionCount, ready, running, running ? 0 : tick, axis, stride])
  const start = () => {
    setResults([])
    fail('')
    try {
      const data = run.replay(axis, +stride)
      const worker = simulationWorker()
      task.current = worker
      setBusy(true)
      let count = 0
      worker.onmessage = ({ data }: MessageEvent<Result & { error?: string }>) => {
        if (task.current !== worker) return
        if (data.error) {
          fail(data.error)
          stop()
          return
        }
        setResults((prev) => [...prev, data])
        if (++count === 15) stop()
      }
      worker.onerror = () => {
        if (task.current !== worker) return
        fail('位置性扫描中断。')
        stop()
      }
      worker.postMessage(data)
    } catch (e) {
      fail(String(e))
      stop()
    }
  }
  const end = run.origin[axis] + 15 * +stride
  const valid =
    Number.isInteger(+stride) && +stride !== 0 && end >= -2147483648 && end <= 2147483647
  const changed = results.filter((r) => r.difference)
  return (
    <details className="placement">
      <summary>位置性扫描</summary>
      <div className="originFields">
        <p>
          以当前原点为基准，在另外 15 个落点重放本轮操作至 {tick}{' '}
          gt，比较每刻的方块位置、状态和信号。区块设置固定在世界坐标，扫描不比较实体轨迹和库存。
        </p>
        <div className="originActions">
          <select
            aria-label="扫描轴"
            value={axis}
            onChange={(e) => choose(+e.target.value)}
            disabled={busy}
          >
            {['X', 'Y', 'Z'].map((name, i) => (
              <option key={name} value={i}>
                {name}
              </option>
            ))}
          </select>
          <label>
            间隔{' '}
            <input
              aria-label="扫描间隔"
              type="number"
              step="1"
              value={stride}
              disabled={busy}
              onChange={(e) => setStride(e.target.value)}
            />
          </label>
          {busy ? (
            <button onClick={stop}>停止扫描</button>
          ) : (
            <button className="primary" disabled={!ready || running || !valid} onClick={start}>
              开始扫描
            </button>
          )}
        </div>
        {running && <p>暂停后可扫描。</p>}
        {!valid && <p className="simWarning">请输入非零整数，确保落点在 32 位整数范围内。</p>}
        {error && <p className="simWarning">{error}</p>}
        {(busy || !!results.length) && (
          <p role="status">
            已比较 {results.length}/15 · {changed.length} 处出现差异
          </p>
        )}
        {changed.map(
          ({ origin, difference }) =>
            difference && (
              <button
                className="row"
                key={origin.join()}
                onClick={() => select(run.blocks[difference.index], true)}
              >
                <span>
                  {'XYZ'[axis]} = {origin[axis]} · 首次差异 {difference.tick} gt
                  <small>
                    {label(run.blocks[difference.index].id)} · 初始 {xyzText(difference.pos)}
                  </small>
                </span>
              </button>
            ),
        )}
      </div>
    </details>
  )
}
function InitialChecks({ run, select }: Pick<Access, 'run' | 'select'>) {
  useSyncExternalStore(run.subscribe, run.snapshot)
  const checks = run.initialChecks
  if (!checks || (!checks.rewired && !checks.unpowered.length)) return null
  return (
    <details className="simWarning">
      <summary>投影初始状态检查</summary>
      {!!checks.rewired && (
        <p>根据相邻元件为 {checks.rewired} 处点状红石粉补全了连接，只影响模拟副本。</p>
      )}
      {!!checks.unpowered.length && (
        <p>
          有 {checks.unpowered.length}{' '}
          个中继器保存为开启，载入时后方没有信号。请检查投影范围和保存时机。
        </p>
      )}
      {checks.unpowered.slice(0, 8).map((i) => (
        <button className="row" key={i} onClick={() => select(run.blocks[i], true)}>
          中继器 · {xyzText(run.blocks[i].pos)}
        </button>
      ))}
    </details>
  )
}
function FlowPanel({ run, select, label }: Access) {
  useSyncExternalStore(run.subscribe, run.snapshot)
  const flow = run.totals
  if (!flow && !run.spec.excluded) return null
  const atPortal = [...run.bodyStates].filter(([, b]) => b.state === 'portal')
  return (
    <>
      <h3>
        物品运输 <small>{!run.transport ? '已关闭' : flow ? '累计件次' : '无可用设备'}</small>
      </h3>
      {flow && (
        <>
          <div className="stats" data-flow>
            <div>
              <strong>{flow.moved}</strong>
              <span>容器间</span>
            </div>
            <div>
              <strong>{flow.ejected}</strong>
              <span>抛出</span>
            </div>
            <div>
              <strong>{flow.collected}</strong>
              <span>吸入</span>
            </div>
          </div>
          {!!flow.placed && (
            <p data-placed>发射器已放置 {flow.placed} 次（潜影盒、矿车或船）。</p>
          )}
          {!!flow.crafted && <p data-crafted>合成器已完成 {flow.crafted} 次合成。</p>}
          {!!atPortal.length && (
            <details data-portal-boats={atPortal.length}>
              <summary>触及下界传送门 · {atPortal.length} 艘船筏停止模拟</summary>
              <p>未推演另一维度。船和货物保留在接触点，停止参与运输。</p>
              {atPortal.map(([p, b]) => (
                <button className="row" key={b.index} onClick={() => select(p, true)}>
                  <span>
                    {label(p.id)}
                    <small>{xyzText(p.pos)}</small>
                  </span>
                  <b>{b.cargo?.reduce((n, it) => n + it.count, 0) ?? 0} 件</b>
                </button>
              ))}
            </details>
          )}
          {!run.physics && <p>实体运动已关闭，保留容器间运输，需抛出或放置的物品留在原槽。</p>}
          {!!run.recent.size && (
            <details>
              <summary>最近变化的容器 · {run.recent.size}</summary>
              {[...run.recent.keys()].reverse().map((i) => {
                const p = run.blocks[i]
                return (
                  <button className="row" key={i} onClick={() => select(p, true)}>
                    <span>
                      {label(p.id)}
                      <small>{xyzText(p.pos)}</small>
                    </span>
                    <b>{p.items.reduce((n, t) => n + t.count, 0)} 件</b>
                  </button>
                )
              })}
            </details>
          )}
        </>
      )}
      {!!run.spec.excluded && (
        <p>库存不全或类型暂不支持，{run.spec.excluded} 个容器保持静态。</p>
      )}
    </>
  )
}
function BudList({ run, select, label }: Access) {
  const { ready } = useSyncExternalStore(run.subscribe, run.snapshot)
  if (!run.waitingBuds.size) return null
  return (
    <>
      <h3>
        BUD 待更新 <b>{run.waitingBuds.size}</b>
      </h3>
      <p>供电与当前状态不一致。可等待邻居更新，或手动触发检查。</p>
      {Array.from(run.waitingBuds)
        .slice(0, 30)
        .map((i) => {
          const p = run.blocks[i]
          return (
            <div key={i} className="inputRow budRow" data-bud={p.pos.join()}>
              <button className="row" onClick={() => select(p, true)}>
                <span>
                  {label(p.id)} · {xyzText(p.pos)}
                  <small>{run.buds.get(i)?.signal ? '有电待更新' : '失电待更新'}</small>
                </span>
              </button>
              <button
                className="switchInput"
                disabled={!ready}
                onClick={() => run.input(p, 'update')}
              >
                更新
              </button>
            </div>
          )
        })}
      {run.waitingBuds.size > 30 && <p>仅显示前 30 项。</p>}
    </>
  )
}
function pistonText(run: Session, i: number) {
  if (run.blocks[i].hidden) return '已移除'
  const m = run.motion.get(i)
  if (!m) return run.levels[i] ? '已伸出' : '已收回'
  if (m.action === 'blocked') return '伸出受阻'
  if (m.action === 'queued') return '已排队 · ' + m.until + ' gt 复查供电'
  return (
    { extend: '伸出', retract: '收回', drop: '吐块' }[m.action] +
    '中 · ' +
    m.count +
    ' 块 · ' +
    m.until +
    ' gt 到位'
  )
}
function PistonList({ run, label, select }: Access) {
  const { ready } = useSyncExternalStore(run.subscribe, run.snapshot)
  const [q, search] = useState('')
  const filtered = q
    ? run.pistons.filter((i) =>
        xyzText(run.blocks[i].pos).replaceAll(' ', '').includes(q.replaceAll(' ', '')),
      )
    : run.pistons
  return (
    <>
      <h3>
        活塞动作 <b>{run.pistons.length}</b>
      </h3>
      <p>拉杆立即改变供电。点「+1 gt」执行排队的活塞事件，动作开始后 2 gt 到位。</p>
      {run.pistons.length > 10 && (
        <input
          className="simQuery"
          placeholder="按活塞坐标筛选"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
      )}
      {filtered.slice(0, 30).map((i) => {
        const p = run.blocks[i],
          probe = run.probes.find((pr) => pr.index === i)
        return (
          <div
            className="inputRow pistonRow"
            key={i}
            data-piston={i}
            data-pos={p.pos.join()}
            data-extended={p.state.extended}
          >
            <button className="row" onClick={() => select(p, true)}>
              <span>
                {label(p.id)} · {xyzText(p.pos)}
                <small>{pistonText(run, i)}</small>
              </span>
            </button>
            <button
              className="switchInput"
              disabled={!ready || (!probe && run.probes.length === maxProbes)}
              aria-pressed={!!probe}
              onClick={() => run.toggleProbe(i)}
            >
              {probe ? '移除 ' + probeName(probe) : '加入波形'}
            </button>
          </div>
        )
      })}
      {filtered.length > 30 && <p>已显示前 30 个活塞，输入坐标可缩小范围。</p>}
    </>
  )
}
function QuickControl({ run, p }: { run: Session; p: Part }) {
  const k = component(simple(p.id))
  const active = useSyncExternalStore(run.subscribe, () =>
    !run.snapshot().ready || p.hidden
      ? undefined
      : k === 'hatch'
        ? p.state.open === 'true'
        : run.levels[run.ids.get(p)!],
  )
  return (
    <button
      className="switchInput"
      disabled={active === undefined}
      aria-pressed={!!active}
      onClick={() => run.input(p, 'toggle')}
    >
      {k === 'note'
        ? '调音'
        : k === 'observer'
          ? '触发'
          : k === 'button'
            ? '按下'
            : active
              ? '关闭'
              : '开启'}
    </button>
  )
}
const states = {
  still: '初始',
  air: '空中',
  ground: '着地',
  water: '水中',
  bubble: '气泡柱',
  rail: '轨道',
  hit: '命中停止',
  outside: '越界停止',
  portal: '触及下界传送门',
}
const vectorText = (v: Vec) => v.map((n) => +n.toFixed(3)).join(' · ')
const pearlSpeed = (v: Vec) =>
  v
    .map((n) => (n !== 0 && Math.abs(n) < 0.001 ? n.toExponential(2) : +n.toFixed(6)))
    .join(' · ')
type BodyInspectorProps = { run: Session; body: BodyUpdate; fitTrail: () => void }
function PearlInspector({ run, body, fitTrail }: BodyInspectorProps) {
  const { running, ready, tick } = run.snapshot()
  const flight = body.pearl!
  const { origin, boosts, lastBoost, hitTick, hitBlock, hitEntity, incoming } = flight
  const range = Math.hypot(body.pos[0] - origin[0], body.pos[2] - origin[2])
  return (
    <div data-pearl={boosts}>
      <div className="timeRow">
        <strong>珍珠弹道</strong>
        <span>受冲击 {boosts} 次</span>
      </div>
      <p data-range>
        {boosts ? '首次受冲击后' : '起点至今'}水平射程 {range.toFixed(3)} 格
      </p>
      {flight.beforeBoost && flight.afterBoost && (
        <p data-pearl-boost={lastBoost}>
          {lastBoost} gt 冲击前后速度（格/gt）
          <br />
          冲击前　{pearlSpeed(flight.beforeBoost)}
          <br />
          冲击后　{pearlSpeed(flight.afterBoost)}
        </p>
      )}
      {hitTick !== undefined && incoming && (
        <p data-pearl-hit={hitTick}>
          {hitTick} gt 命中
          {hitBlock ? '方块 (' + hitBlock.join(', ') + ')' : '实体 #' + hitEntity}
          <br />
          命中前速度　{vectorText(incoming)} 格/gt
        </p>
      )}
      {flight.exitVelocity && <p>越界前速度　{vectorText(flight.exitVelocity)} 格/gt</p>}
      {flight.trail && flight.trail.length > 1 && (
        <button className="wide" disabled={!ready} onClick={fitTrail}>
          缩放到轨迹
        </button>
      )}
      {lastBoost !== undefined && tick > lastBoost && (
        <button
          className="wide"
          disabled={!ready || running}
          onClick={() => run.seek(lastBoost)}
        >
          回到最近冲击 · {lastBoost} gt
        </button>
      )}
      <p>{boosts ? '轨迹上的点标记每刻位置。' : ''}命中后保留标记，不模拟传送。</p>
    </div>
  )
}
function BodyInspector({ run, body, fitTrail }: BodyInspectorProps) {
  const { running, ready } = run.snapshot()
  const [values, edit] = useState(['', '', ''])
  const v = values.map((n, i) => (n === '' ? body.velocity[i] : Number(n))) as Vec
  const valid = values.some(Boolean) && v.every((x) => Number.isFinite(x) && Math.abs(x) <= 4)
  return (
    <div className="probe">
      <div className="timeRow">
        <strong>实体运动</strong>
        <span data-body-state={body.state}>{states[body.state]}</span>
      </div>
      <p data-body-pos>位置　{vectorText(body.pos)}</p>
      {body.pearl && <PearlInspector run={run} body={body} fitTrail={fitTrail} />}
      {body.enabled !== undefined && (
        <p data-cart-enabled>
          漏斗矿车　
          {!run.transport
            ? '运输已关闭'
            : !body.cargo
              ? '库存未确认，保持静态'
              : body.enabled
                ? '允许吸取'
                : '激活铁轨已禁用吸取'}
        </p>
      )}
      {body.cargo && (
        <p data-cart-stock>
          {body.vehicle && !body.vehicle.endsWith('minecart') ? '船内物品' : '车内物品'}　
          {body.cargo.reduce((n, it) => n + it.count, 0)} 件
        </p>
      )}
      {body.block && <p data-falling={body.block}>下落方块　{body.block}</p>}
      {body.fuse !== undefined && <p>剩余引信　{body.fuse} gt</p>}
      {body.state === 'portal' ? (
        <p>已停止模拟。船和货物保留在此处，不参与跨维度运输。</p>
      ) : (
        <>
          <p data-body-velocity>速度　{vectorText(body.velocity)}</p>
          <div className="timeRow velocity">
            {['X', 'Y', 'Z'].map((axis, i) => (
              <label key={axis}>
                {axis}
                <input
                  type="number"
                  step="any"
                  min={-4}
                  max={4}
                  aria-label={axis + ' 速度'}
                  placeholder={String(+body.velocity[i].toFixed(2))}
                  value={values[i]}
                  disabled={running || !ready}
                  onChange={(e) => edit(values.map((x, k) => (i === k ? e.target.value : x)))}
                />
              </label>
            ))}
          </div>
          <p>
            手动设置每轴 ±4 格/gt，留空沿用当前速度。
            {body.pearl && '爆炸可使速度超过此范围。'}
            {running ? '先暂停再修改。' : ''}
          </p>
          <div className="timeRow">
            <button
              disabled={!ready || running || !valid}
              onClick={() => {
                run.launch(body.index, v)
                edit(['', '', ''])
              }}
            >
              设置速度
            </button>
            <button
              disabled={!ready || running}
              onClick={() => {
                run.launch(body.index, [0, 0, 0])
                edit(['', '', ''])
              }}
            >
              速度清零
            </button>
          </div>
        </>
      )}
    </div>
  )
}
export function LiveRows({ run, children }: { run: Session; children: () => ReactNode }) {
  useSyncExternalStore(run.subscribe, run.snapshot)
  return children()
}
export function LiveInspector({
  run,
  p,
  fitTrail,
  openScope,
  reveal,
  children,
}: {
  run: Session
  p: Part
  fitTrail: () => void
  openScope: () => void
  reveal: () => void
  children: () => ReactNode
}) {
  const { ready } = useSyncExternalStore(run.subscribe, run.snapshot)
  const [width, setWidth] = useState('10')
  const k = component(simple(p.id)),
    i = run.ids.get(p)
  const level = i === undefined ? 0 : run.levels[i]
  const bud = i === undefined ? undefined : run.buds.get(i)
  const body = run.bodyStates.get(p)
  const probe = run.probes.find((pr) => pr.index === i)
  const full = !probe && run.probes.length >= maxProbes
  const [cx, cz] = worldChunk(p.pos, run.origin)
  return (
    <>
      {!p.hidden && (
        <details className="placement chunkPanel">
          <summary>
            区块 {cx}, {cz} · {modeNames[chunkMode(run.chunks, cx, cz)]}
          </summary>
          <ChunkButtons run={run} x={cx} z={cz} />
          <p>仅方块运算时，漏斗继续工作，矿车和掉落物暂停。边界加载还会暂停方块计时。</p>
        </details>
      )}
      {k === 'track' && i !== undefined && (
        <div className="probe">
          <div className="timeRow">
            <strong>普通铁轨</strong>
            <b data-rail-shape>{p.state.shape}</b>
          </div>
          <p>三岔口会随红石信号切换方向。可手动按当前供电重新检查接轨。</p>
          <button onClick={() => run.input(p, 'update')} disabled={!ready}>
            重新检查道岔
          </button>
        </div>
      )}
      {p.kind === 'entity' &&
        (p.hidden ? (
          <p>该实体已被移除或重置。</p>
        ) : body ? (
          <BodyInspector
            run={run}
            key={run.generation + '-' + body.index}
            body={body}
            fitTrail={fitTrail}
          />
        ) : (
          <p>该实体保持静止。</p>
        ))}
      {i !== undefined && k !== 'passive' && k !== 'track' && (
        <div className="probe">
          <div className="timeRow">
            <strong>
              {k === 'hopper'
                ? level
                  ? '漏斗已锁定'
                  : '漏斗已解锁'
                : k === 'piston'
                  ? '伸出状态'
                  : k === 'jukebox'
                    ? '播放信号'
                    : k === 'composter'
                      ? '堆肥等级'
                      : k === 'lamp' || k === 'bulb' || k === 'furnace'
                        ? '亮度状态'
                        : k === 'leaves' || k === 'scaffold'
                          ? '支撑距离'
                          : k === 'bell'
                            ? '受电状态'
                            : '当前信号'}
            </strong>
            <b data-level={level}>{level}</b>
            {isInput(k, simple(p.id)) && <QuickControl run={run} p={p} />}
            {k === 'repeater' && (
              <button onClick={() => run.input(p, 'cycle')}>切换档位</button>
            )}
            {k === 'comparator' && (
              <button onClick={() => run.input(p, 'cycle')}>切换模式</button>
            )}
          </div>
          {k === 'analog' && (
            <label>
              设置信号
              <input
                aria-label="设置信号"
                type="range"
                min={0}
                max={15}
                value={level}
                onChange={(e) => run.input(p, 'level', +e.target.value)}
              />
            </label>
          )}
          {k === 'piston' && (
            <p>
              {pistonText(run, i)}
              {run.motion.get(i)?.reason
                ? ' · ' + run.motion.get(i)!.reason
                : ' · 波形记录动作开始时的状态'}
            </p>
          )}
          {k === 'composter' && (
            <p>
              {level === 7
                ? '发酵中，升至 7 级后等待 20 gt。'
                : level === 8
                  ? '已成熟，下方可取出 1 份骨粉。'
                  : '从上方投入可堆肥物品，比较器读取当前等级。'}
              {!run.transport && '已关闭物品运输。'}
            </p>
          )}
          {k === 'jukebox' && (
            <p data-jukebox>
              {!run.spec.cells[i].stock
                ? '曲目或库存未知。'
                : p.items[0]
                  ? (level ? '播放中' : '已停播') +
                    ' · ' +
                    simple(p.items[0].id) +
                    ' · 比较器 ' +
                    (songOf(p.items[0], mechanics(run.scene.version))?.signal ?? '?')
                  : '唱片机为空。'}
              {p.state.playlist_mode === 'true' && ' 上方单箱按槽位循环换碟。'}
              {!run.transport && ' 已关闭物品运输。'}
            </p>
          )}
          {k === 'furnace' && (
            <p>
              {run.transport && run.spec.cells[i].stock
                ? '上方进料，侧面供燃料，下方取成品。波形用 15 表示点亮。'
                : '本次熔炉库存保持静态。'}
            </p>
          )}
          {bud && (
            <p className={bud.waiting ? 'simWarning' : ''}>
              {['无电', '准连接供电', '直接供电'][bud.signal]}
              {bud.waiting ? ' · BUD 待更新' : ''}
            </p>
          )}
          {k === 'hopper' && run.transport && run.spec.cells[i].stock && (
            <p data-cooldown>
              剩余冷却{' '}
              {Math.max(
                0,
                (run.cooldowns.get(i) ?? run.spec.cells[i].stock!.readyAt) -
                  run.snapshot().tick,
              )}{' '}
              gt · 波形用 15 表示锁定
            </p>
          )}
          {k === 'crafter' && (
            <p data-crafter>
              {p.state.crafting === 'true'
                ? '正在合成。'
                : '波形记录触发状态，通电 4 gt 后执行。'}
              {run.transport && run.spec.cells[i].stock?.crafter
                ? '支持原木制板、木板合成箱子和空潜影盒。比较器按禁用槽与有物品的槽位总数输出。'
                : '本次仅记录触发。'}
            </p>
          )}
          {k === 'dispenser' && (
            <p>
              波形跟踪触发状态，4 gt 后执行。
              {!run.transport || !run.spec.cells[i].stock
                ? '本次仅记录触发。'
                : simple(p.id) === 'dropper'
                  ? '优先投进正对的容器。'
                  : '支持向空位放潜影盒、向铁轨放矿车和向水面放船。其他物品按掉落物抛出。'}
            </p>
          )}
          {isPulseInput(k) && (
            <div className="timeRow">
              脉宽
              <input
                aria-label="脉宽"
                type="number"
                min={0}
                max={1200}
                value={width}
                onChange={(e) => setWidth(e.target.value)}
              />{' '}
              gt
              <button
                disabled={
                  !ready ||
                  width === '' ||
                  !Number.isInteger(+width) ||
                  +width < 0 ||
                  +width > 1200
                }
                onClick={() => run.input(p, 'pulse', +width)}
              >
                {width !== '' && +width === 0 ? '发送零刻脉冲' : '发送脉冲'}
              </button>
            </div>
          )}
          {isPulseInput(k) && <p>脉宽填 0 可在同一 gt 内反相并恢复，波形会标出两次变化。</p>}
          <div className="timeRow">
            <button
              disabled={!ready || full}
              onClick={() => {
                run.toggleProbe(i)
                if (!probe) reveal()
              }}
            >
              {probe ? '移除探针 ' + probeName(probe) : full ? '探针已满' : '加入波形'}
            </button>
            <button onClick={openScope}>查看波形 →</button>
          </div>
        </div>
      )}
      {i !== undefined && (
        <div className="timeRow updates">
          {run.physics && gravityBlock(simple(p.id)) && (
            <button disabled={!ready || p.hidden} onClick={() => run.input(p, 'update')}>
              检查下落
            </button>
          )}
          {bud && (
            <button disabled={!ready} onClick={() => run.input(p, 'update')}>
              更新此方块
            </button>
          )}
          <button disabled={!ready} onClick={() => run.input(p, 'neighbors')}>
            通知相邻方块
          </button>
        </div>
      )}
      {children()}
    </>
  )
}
