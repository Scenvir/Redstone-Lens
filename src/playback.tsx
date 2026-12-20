import { requireSimulationSize, simulationPartsLimit } from './limits'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { ActionAt, Result, Scan } from './scan'
import {
  component,
  describeCircuit,
  isInput,
  isPulseInput,
  maxProbes,
  probeName,
  readLevel,
  simulationParts,
  type Control,
  type Frame,
  type ReviewKind,
  type Hit,
  type Probe,
  type PistonStatus,
  type BudState,
  type Request,
} from './circuit'
import { validateTargets, type Recording } from './recording'
import { rules, type ThrowChoice } from './compatibility'
import type { LegacyThrow } from './motion'
import { History } from './tracing'
import { pistonLayout } from './pistons'
import { network } from './inspection'
import { simple, type Scene, type Part, type Vec } from './litematic'
import {
  bodySpecs,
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
  reviews: NonNullable<Frame['reviews']> = []
  skippedEntities = 0
  initialChecks?: Frame['initialChecks']
  recent = new Map<number, number>()
  cooldowns = new Map<number, number>()
  originalNBT = new Map<Part, Part['nbt']>()
  visibleEntities() {
    return this.entities.concat(this.drops).filter((p) => !p.hidden)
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
  private applied = 0
  private rebuilding?: Worker
  private queuedSeek?: number
  chunks: ChunkPlan = {}
  map = new ChunkMap()
  private initialChunks: ChunkPlan = this.chunks
  get actionCount() {
    return this.applied
  }
  private stopped = false
  private next = 0
  private status = {
    tick: 0,
    end: 0,
    seeking: undefined as number | undefined,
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
    public legacyThrow?: LegacyThrow,
    record?: Recording,
    public fixedHitMargin = false,
  ) {
    requireSimulationSize(source.parts.length)
    this.sourceParts = simulationParts(source)
    this.merged = source.parts.length - this.sourceParts.length
    this.scene = {
      ...source,
      parts: this.sourceParts.map((p) => ({ ...p, state: { ...p.state } })),
    }
    this.blocks = this.scene.parts.filter((p) => p.kind === 'block')
    this.entities = this.scene.parts.filter((p) => p.kind === 'entity')
    this.bodies = physics ? bodySpecs(this.entities) : []
    if (this.bodies.length === entityLimit)
      for (let i = this.bodies.at(-1)!.index + 1; i < this.entities.length; i++)
        if (motionEligible(this.entities[i])) this.skippedEntities++
    for (const b of this.bodies) this.entities[b.index].velocity = b.velocity
    this.net = network(this.scene.parts)
    this.spec = describeCircuit(this.blocks, this.net)
    this.spec.cells = pistonLayout(this.spec.cells)
    for (const p of this.entities) if (p.nbt?.Item) this.originalNBT.set(p, p.nbt)
    // Keep dynamic item identities stable for selection and the live mesh.
    if (
      physics &&
      (this.spec.cells.some(
        (c) =>
          c.id === 'tnt' ||
          (transport &&
            c.stock &&
            (c.deployed || component(c.id) === 'dispenser' || c.id === 'crafter')),
      ) ||
        (transport && this.bodies.some((b) => b.cargo)))
    ) {
      const capacity = entityLimit + (this.spec.cells.some((c) => c.id === 'tnt') ? primedLimit : 0)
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
      const seeking = this.status.seeking !== undefined
      if (seeking) {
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
      if (data.reset) {
        this.initialChecks = data.initialChecks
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
          if (this.blocks[i].synthetic && c.stock) {
            this.blocks[i].id = 'minecraft:' + c.id
            this.blocks[i].nbt = { id: 'minecraft:shulker_box', Items: [] }
          }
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
        this.spec.cells.forEach((c, i) => (this.levels[i] = readLevel(c.id, c.state)))
      }
      this.totals = data.totals
      this.capacity = data.capacity
      this.reviews = data.reviews ?? []
      for (const { index, items, readyAt, cooldownOnly } of data.inventories ?? []) {
        this.cooldowns.set(index, readyAt)
        if (cooldownOnly) continue
        const p = this.blocks[index]
        p.items = items
        if (p.synthetic) p.nbt = { id: 'minecraft:shulker_box', Items: items.map((it) => it.data) }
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
          const id = 'minecraft:' + (delta.vehicle ?? (delta.fuse === undefined ? 'item' : 'tnt'))
          if (p.id !== id) {
            p.id = id
            p.nbt = {}
            p.items = []
          }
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
          p.nbt = { ...p.nbt, Item: { ...it.data, id: it.id, count: it.count } }
        }
        p.pos = delta.pos
        p.velocity = delta.velocity
        p.railAngles = delta.railAngles
        if (delta.cargo) p.items = delta.cargo
        this.bodyStates.set(p, delta)
      }
      for (const delta of data.changes) {
        const p = this.blocks[delta.index]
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
        this.levels[delta.index] = delta.level
        this.touched.add(delta.index)
        changed.add(p)
      }
      try {
        if (data.reset) this.map.reset(this.scene.parts, this.origin)
        else if (changed.size) this.map.refresh(changed)
        this.history.append(data)
        if (data.hit) this.stopClock()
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
          hit: seeking ? undefined : (data.hit ?? this.status.hit),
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
    const { physics, transport, daylight, origin, refreshOnLoad, legacyThrow } = this
    return {
      cells: this.spec.cells,
      bodies: this.bodies,
      options: {
        physics,
        transport,
        daylight,
        origin,
        refreshOnLoad,
        legacyThrow,
        fixedHitMargin: this.fixedHitMargin,
        legacyItemDrag: rules(this.scene.version, 'auto').legacyItemDrag,
        chunks: this.initialChunks,
      },
    }
  }
  // Keep the paused worker intact until the replacement has reached its target.
  seek(tick: number) {
    if (
      this.stopped ||
      !this.status.ready ||
      !Number.isSafeInteger(tick) ||
      tick < 0 ||
      tick > this.status.end
    )
      return
    this.pause()
    if (this.busy || this.waiting.length) {
      this.queuedSeek = tick
      return
    }
    this.publish({ ready: false, seeking: tick, error: '' })
    try {
      const worker = (this.rebuilding = simulationWorker())
      worker.onerror = (e) => {
        if (worker === this.rebuilding) this.cancelSeek(e.message || '无法重放')
      }
      worker.onmessageerror = () => {
        if (worker === this.rebuilding) this.cancelSeek('无法读取重放结果，已保留原进度。')
      }
      worker.onmessage = (event: MessageEvent<Frame>) => {
        if (worker !== this.rebuilding) return
        if (event.data.error) return this.cancelSeek(event.data.error)
        const previous = this.worker
        worker.onerror = previous.onerror
        worker.onmessageerror = previous.onmessageerror
        worker.onmessage = previous.onmessage
        previous.terminate()
        this.worker = worker
        this.rebuilding = undefined
        worker.onmessage!(event)
      }
      const request: Request = {
        type: 'load',
        ...this.baseline(),
        probes: this.probes,
        replay: { tick, actions: this.actions.filter((a) => a.tick <= tick) },
      }
      worker.postMessage(request)
    } catch (e) {
      this.cancelSeek(String(e))
    }
  }
  cancelSeek(error = '') {
    this.rebuilding?.terminate()
    this.rebuilding = undefined
    this.queuedSeek = undefined
    this.publish({ ready: true, seeking: undefined, error })
  }
  private fail(error: string) {
    this.queuedSeek = undefined
    this.waiting.length = 0
    this.busy = false
    this.stopClock()
    this.publish({ ready: false, running: false, error, seeking: undefined })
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
    if (request.type === 'input' || request.type === 'launch' || request.type === 'chunks') {
      this.actions.length = this.applied
      this.applied = this.actions.push({ ...request, tick })
      if (tick < end) this.publish({ end: tick })
    } else if (request.type === 'step' && this.applied < this.actions.length) {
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
    this.publish({ speed, running: true, cursor: undefined, hit: undefined })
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
    this.publish({ running: false })
  }
  step(count: number) {
    if (!this.status.ready) return
    window.clearTimeout(this.timer)
    this.publish({ running: false, cursor: undefined, hit: undefined })
    this.send({ type: 'step', count })
  }
  reset(origin = this.origin) {
    this.stopClock()
    this.origin = origin
    this.rebuilding?.terminate()
    this.rebuilding = undefined
    this.queuedSeek = undefined
    this.actions = []
    this.applied = 0
    this.skip = this.busy
    this.waiting.length = 0
    this.publish({
      ready: false,
      running: false,
      cursor: undefined,
      hit: undefined,
      end: 0,
      seeking: undefined,
    })
    this.initialChunks = this.chunks
    this.send({ type: 'reset', probes: this.probes, origin, chunks: this.chunks })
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
    this.publish({ cursor: tick, running: tick === undefined && this.status.running })
  }
  private watch(probes: Probe[]) {
    if (this.rebuilding) return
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
    if (this.status.hit || this.status.cursor !== undefined)
      this.publish({ cursor: undefined, hit: undefined })
    const index = this.ids.get(p)
    if (index !== undefined) this.send({ type: 'input', index, control, value })
  }
  launch(index: number, velocity: Vec) {
    if (!this.status.ready || this.status.running) return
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
    this.rebuilding?.terminate()
    this.worker.terminate()
    this.listeners.forEach((fn) => fn())
    this.listeners.clear()
  }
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
  const { tick, running, ready, pending, speed, error, hit, end, seeking } = useSyncExternalStore(
    run.subscribe,
    run.snapshot,
  )
  const [draft, setDraft] = useState<string>()
  const target = draft === undefined ? tick : Number(draft)
  const valid = draft !== '' && Number.isSafeInteger(target) && target >= 0 && target <= end
  useEffect(() => setDraft(undefined), [tick, ready, running])
  const stoppedAt = hit && run.probes.find((p) => p.index === hit.index)
  return (
    <div className="transport">
      <div className="timeRow">
        <strong data-clock>{tick} gt</strong>
        <span>
          {seeking !== undefined
            ? '重放中'
            : !ready
              ? error
                ? '已停止'
                : '准备中'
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
          onClick={() => (running ? run.pause() : run.play())}
        >
          {running ? '暂停' : '运行'}
        </button>
        <button disabled={!ready} title="暂停并前进一个游戏刻" onClick={() => run.step(1)}>
          +1 gt
        </button>
        <button disabled={!ready} title="暂停并前进一个红石刻" onClick={() => run.step(2)}>
          +2 gt
        </button>
        <button onClick={() => run.reset()}>重置</button>
        <select aria-label="模拟速度" value={speed} onChange={(e) => run.speed(+e.target.value)}>
          {[1, 2, 5, 10, 20, 40].map((n) => (
            <option key={n} value={n}>
              {n} TPS
            </option>
          ))}
        </select>
      </div>
      {seeking !== undefined ? (
        <div className="timeRow">
          <span>从 0 gt 重放至 {seeking} gt…</span>
          <button onClick={() => run.cancelSeek()}>取消重放</button>
        </div>
      ) : (
        <>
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
const reviewText: Record<ReviewKind, string> = {
  outside: '越界后停止运动，物品仍计入核算',
  portal: '船筏停在传送门，未跨维度运输',
  stock: '库存或禁用槽未确认，操作已跳过',
  special: '特殊容器暂不参与运输，保留物品',
  physics: '实体运动已关闭，物品未抛出',
  transport: '物品运输未运行，跳过本次操作',
  box: '无法安全生成潜影盒掉落物，保留原状',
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
        {run.reviews.map((r) => {
          const entity = r.kind === 'outside' || r.kind === 'portal'
          const part = entity
            ? r.index < 0
              ? run.drops[~r.index]
              : run.entities[r.index]
            : run.blocks[r.index]
          return (
            <div key={r.kind} className="reviewNote" data-review={r.kind}>
              <strong>
                {reviewText[r.kind]} · {r.count} 次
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
          TNT 点燃因容量不足失败 {fail.count} 次。最近一次在 {fail.tick} gt，{xyzText(fail.pos)}。
          {locate(fail.pos)}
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
  const inputs = run.blocks.filter((p) => isInput(component(simple(p.id)), simple(p.id)))
  inputs.sort((a, b) => Number(a.id.endsWith(':observer')) - Number(b.id.endsWith(':observer')))
  const results = inputs.filter((p) =>
    (p.id + label(p.id) + xyzText(p.pos))
      .replaceAll(' ', '')
      .toLowerCase()
      .includes(query.toLowerCase().replaceAll(' ', '')),
  )
  const { unsupported } = run.spec
  return (
    <>
      <h3>
        电路模拟
        <small>实验性</small>
      </h3>
      <p>点选输入源可发送 0–1200 gt 脉冲。剖切只影响显示。</p>
      <CapacityPanel run={run} label={label} select={select} openScope={openScope} />
      {!!run.merged && <p>模拟副本已合并 {run.merged} 个跨区域重复方块，原投影保持不变。</p>}
      <p>活塞与更新顺序采用近似规则。待执行数仅统计电路和活塞事件。</p>
      <InitialChecks run={run} select={select} />
      {run.refreshOnLoad && <p>已启用「载入时更新全部元件」。</p>}
      <ChunkPanel run={run} key={run.origin.join()} />
      <PositionScan run={run} label={label} select={select} />
      {run.spec.cells.some((c) => c.id === 'tnt') && (
        <p className="simWarning">
          {run.physics
            ? `TNT 复制为近似模拟，同时最多保留 ${primedLimit} 个已点燃的 TNT。80 gt 引信结束后移除实体，不破坏地形。`
            : '实体运动已关闭，TNT 不会点燃。'}
        </p>
      )}
      {run.daylight && <p>正午遮光测试已启用，每 20 gt 按探测器上方一格重新设置信号。</p>}
      <button className="wide" onClick={openScope}>
        查看波形与断点 <span aria-hidden="true">→</span>
      </button>
      <FlowPanel run={run} select={select} label={label} />
      {!!run.entities.length && (
        <p>
          {run.physics ? (
            <>
              载入时参与运动 {run.bodies.length} 个，静态 {run.entities.length - run.bodies.length}{' '}
              个。可从「实体」中选择对象并设置速度。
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
          {!!flow.placed && <p data-placed>发射器已放置 {flow.placed} 次（潜影盒、矿车或船）。</p>}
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
      {!!run.spec.excluded && <p>库存不全或类型暂不支持，{run.spec.excluded} 个容器保持静态。</p>}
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
    !run.snapshot().ready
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
function BodyInspector({ run, body }: { run: Session; body: BodyUpdate }) {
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
          <p>每轴 ±4 格/gt，留空沿用当前速度。{running ? '先暂停再修改。' : ''}</p>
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
  openScope,
  reveal,
  children,
}: {
  run: Session
  p: Part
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
          <BodyInspector run={run} key={run.generation + '-' + body.index} body={body} />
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
                  : k === 'lamp' || k === 'bulb' || k === 'furnace'
                    ? '亮度状态'
                    : '当前信号'}
            </strong>
            <b data-level={level}>{level}</b>
            {isInput(k, simple(p.id)) && <QuickControl run={run} p={p} />}
            {k === 'repeater' && <button onClick={() => run.input(p, 'cycle')}>切换档位</button>}
            {k === 'comparator' && <button onClick={() => run.input(p, 'cycle')}>切换模式</button>}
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
          {k === 'furnace' && (
            <p>
              {run.transport && run.spec.cells[i].stock
                ? '上方进料，侧面供燃料，下方取成品。仅支持部分原版配方。波形用 15 表示点亮。'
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
                (run.cooldowns.get(i) ?? run.spec.cells[i].stock!.readyAt) - run.snapshot().tick,
              )}{' '}
              gt · 波形用 15 表示锁定
            </p>
          )}
          {k === 'crafter' && (
            <p data-crafter>
              {p.state.crafting === 'true' ? '正在合成。' : '波形记录触发状态，通电 4 gt 后执行。'}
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
                  !ready || width === '' || !Number.isInteger(+width) || +width < 0 || +width > 1200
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
