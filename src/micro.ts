import type { Cell, ActionAt, SimulationOptions } from './circuit.ts'
import type { Vec } from './litematic.ts'
import type { BodySpec } from './motion.ts'
import type { Scheduled } from './ticks.ts'

export const stages = {
  load: '载入',
  NTE: '方块计划刻',
  fluid: '流体计划刻',
  BE: '方块事件',
  E: '实体运算',
  TE: '方块实体',
  input: '刻间操作',
  check: '状态检查',
}
export type Phase = keyof typeof stages
export const kinds = {
  write: '变化',
  queue: '排队',
  fire: '执行',
  cancel: '取消',
  skip: '跳过',
  nc: 'NC',
  pp: 'PP',
  entity: '实体',
  ticker: '运算',
  input: '操作',
  move: '移动',
}
export type Kind = keyof typeof kinds
export type Supply = {
  pos: Vec
  level: number
  qc?: boolean
  role?: 'rear' | 'side' | 'support'
  via?: Vec
  source?: { index: number; id: string; tick: number; order: number }
}
export type ProbeEvent = MicroEvent & { tick: number; before?: number; after?: number }
export type MicroEvent = {
  order: number
  phase: Phase
  kind: Kind
  index: number
  id: string
  pos: Vec
  detail: string
  entity?: true
  from?: Vec
  via?: Vec
  due?: number
  priority?: number
  sequence?: number
  inputs?: Supply[]
}
export type MicroQuery = {
  type: 'micro'
  cells: Cell[]
  options: SimulationOptions
  bodies: BodySpec[]
  actions: ActionAt[]
  tick: number
  deep: boolean
  focus?: Vec
  probes?: number[]
  phase?: Phase
  causeOrder?: number
  lookback?: number
  probeIndex?: number
}
export const traceLimit = 4096
export const probeLimit = 8192
export const causeWindow = 16
export const causeDepth = 64
const causeCapacity = 32768
export type CausePath = {
  steps: (MicroEvent & { tick: number })[]
  feedback?: number
  stop: 'input' | 'load' | 'window' | 'depth' | 'capacity' | 'unknown'
}
export type MicroResult = {
  tick: number
  total: number
  matched: number
  events: MicroEvent[]
  counts: Partial<Record<Phase, number>>
  path?: CausePath
  probe?: { start: number; events: ProbeEvent[]; dropped: number; initial: number }
  error?: string
}
const labels: Record<Scheduled['action'], string> = {
  rise: '上升沿',
  fall: '下降沿',
  sample: '重新采样',
  release: '释放',
  wake: '恢复检查',
  dispense: '投掷或发射',
  craft: '合成',
  compost: '堆肥成熟',
  sensor: '复查接触',
  refill: '水源补水检查',
  flow: '流体更新',
  gravity: '重力方块下落检查',
  scaffold: '脚手架支撑检查',
  leaves: '树叶距离检查',
}
function contains(p: Vec | undefined, target: Vec) {
  return (
    p &&
    Math.floor(p[0]) === target[0] &&
    Math.floor(p[1]) === target[1] &&
    Math.floor(p[2]) === target[2]
  )
}

// Only an explicit backtrace records unfiltered predecessor events. IDs are
// monotonic across ticks, independent of the per-tick order used in the UI.
type Link = { id: number; parent?: number; event: CausePath['steps'][number] }
export class MicroLog {
  result: MicroResult
  phase: Phase = 'load'
  cells: Cell[] = []
  deep: boolean
  current?: number
  private history: Link[] = []
  private sequence = 0
  private tick: number
  private scheduled = new WeakMap<Scheduled, number>()
  private latest?: Map<number, { tick: number; order: number; pos: Vec }>
  private lastProbe?: ProbeEvent
  private query: Pick<
    MicroQuery,
    'focus' | 'probes' | 'phase' | 'causeOrder' | 'lookback' | 'probeIndex'
  >
  private countOnly = false
  static counter() {
    const log = new MicroLog({ tick: 0, deep: false })
    log.countOnly = true
    return log
  }
  constructor(query: MicroLog['query'] & Pick<MicroQuery, 'tick' | 'deep'>) {
    this.query = query
    this.tick = query.tick
    this.deep = query.deep
    this.result = { tick: query.tick, total: 0, matched: 0, events: [], counts: {} }
    if (query.probeIndex !== undefined) this.latest = new Map()
  }
  startProbe(start: number) {
    this.result.probe = { start, events: [], dropped: 0, initial: 0 }
  }
  // Return the newest events in chronological order even after wraparound.
  finish() {
    const probe = this.result.probe
    if (probe?.dropped) {
      const offset = probe.dropped % probeLimit
      probe.events = probe.events.slice(offset).concat(probe.events.slice(0, offset))
    }
    return this.result
  }
  get probeIndex() {
    return this.query.probeIndex
  }
  tracing(i: number) {
    return this.query.probeIndex === i || (this.query.causeOrder !== undefined && !this.result.path)
  }
  begin(tick: number) {
    this.tick = tick
    this.current = undefined
    this.result.total = 0
  }
  private ancestors(start: Link): CausePath {
    const path: CausePath = { steps: [], stop: 'unknown' }
    const seen = new Map<string, number>()
    let link = start
    for (;;) {
      const { event, parent } = link
      const tick = event.tick
      path.steps.push(event)
      // Only fold recurring transitions across ticks. Multiple writes in a
      // single gt are important, including two zero-tick pulses at one cell.
      if (event.kind === 'write' && !event.entity && path.feedback === undefined) {
        const key = [event.index, event.pos, event.id, event.phase, event.detail].join('|')
        if (seen.has(key) && seen.get(key) !== tick) path.feedback = path.steps.length - 1
        seen.set(key, tick)
      }
      if (parent === undefined) {
        if (event.kind === 'input') path.stop = 'input'
        else if (event.phase === 'load') path.stop = 'load'
        else if (this.result.tick > (this.query.lookback ?? causeWindow) && event.kind === 'fire')
          path.stop = 'window'
        break
      }
      if (path.steps.length === causeDepth) {
        path.stop = 'depth'
        break
      }
      link = this.history[parent % causeCapacity]
      if (!link || link.id !== parent) {
        path.stop = 'capacity'
        break
      }
    }
    return path
  }
  private record(
    index: number,
    id: string,
    pos: Vec,
    kind: Kind,
    detail: string,
    from?: Vec,
    via?: Vec,
    s?: Scheduled,
    entity = false,
    inputs?: Supply[],
  ) {
    const r = this.result
    const order = ++r.total
    if (this.countOnly) return
    const { focus, probes, phase, causeOrder } = this.query
    const p = this.phase
    if (r.probe) {
      if (entity || index !== this.query.probeIndex) return
    } else if (causeOrder === undefined) {
      if (focus && !contains(pos, focus) && !contains(from, focus) && !contains(via, focus)) return
      if (
        probes &&
        !probes.some((i) => (!entity && i === index) || contains(from, this.cells[i].pos))
      )
        return
      r.counts[p] = (r.counts[p] ?? 0) + 1
      if (phase && phase !== p) return
      if (++r.matched > traceLimit) return
    } else if (r.path) return
    const event: MicroEvent = {
      order,
      phase: p,
      index,
      id,
      pos: [...pos],
      kind,
      detail,
      ...(inputs ? { inputs } : {}),
      ...(from ? { from: [...from] as Vec } : {}),
      ...(via ? { via: [...via] as Vec } : {}),
      ...(entity ? { entity: true } : {}),
      ...(s ? { due: s.due, priority: s.priority, sequence: s.order } : {}),
    }
    if (r.probe) {
      const e = (this.lastProbe = { ...event, tick: this.tick })
      const rows = r.probe.events
      if (rows.length < probeLimit) rows.push(e)
      else {
        const slot = r.probe.dropped++ % probeLimit
        r.probe.initial = rows[slot].after ?? r.probe.initial
        rows[slot] = e
      }
      return order
    }
    if (causeOrder === undefined) {
      r.events.push(event)
      return
    }
    const serial = ++this.sequence
    const link = { id: serial, event: { ...event, tick: this.tick }, parent: this.current }
    this.history[serial % causeCapacity] = link
    if (this.tick === r.tick && order === causeOrder) r.path = this.ancestors(link)
    return serial
  }
  // A check can leave the output unchanged. Keep its input snapshot on the
  // notification itself, including when that is the selected event.
  sample(index: number) {
    if (!this.current) return
    if (this.result.probe) {
      const e = this.lastProbe
      if (
        !e ||
        e.tick !== this.tick ||
        e.order !== this.current ||
        e.index !== index ||
        e.inputs ||
        !['nc', 'fire', 'input'].includes(e.kind)
      )
        return
      e.inputs = []
      return e.inputs
    }
    const link = this.history[this.current % causeCapacity]
    if (link?.id !== this.current) return
    const e = link.event
    if (e.index !== index || (e.kind !== 'nc' && e.kind !== 'fire') || e.inputs) return
    e.inputs = []
    return e.inputs
  }
  // Only a real power transition at the sampled position can provide a
  // link. A notification or a later state-only write must not steal it.
  supply(inputs: Supply[], index: number, level: number, extra?: Partial<Supply>) {
    const cell = this.cells[index]
    const last = this.latest?.get(index)
    const entry: Supply = { pos: [...cell.pos], level, ...extra }
    if (last && contains(last.pos, cell.pos))
      entry.source = { index, id: cell.id, tick: last.tick, order: last.order }
    inputs.push(entry)
  }
  checked(index: number, kind: Kind, detail: string, inputs?: Supply[]) {
    return this.block(index, kind, detail, undefined, undefined, undefined, inputs)
  }
  write(index: number, before: number, after: number, detail: string, inputs?: Supply[]) {
    const id = this.checked(index, 'write', detail, inputs)
    if (this.latest && before !== after) {
      this.latest.set(index, {
        tick: this.tick,
        order: this.result.total,
        pos: [...this.cells[index].pos],
      })
      if (id && this.lastProbe) {
        this.lastProbe.before = before
        this.lastProbe.after = after
      }
    }
    return id
  }
  block(
    index: number,
    kind: Kind,
    detail: string,
    from?: Vec,
    via?: Vec,
    s?: Scheduled,
    inputs?: Supply[],
  ) {
    const c = this.cells[index]
    if (c) return this.record(index, c.id, c.pos, kind, detail, from, via, s, false, inputs)
  }
  schedule(s: Scheduled | undefined, kind: 'queue' | 'fire' | 'cancel' | 'skip', reason = '') {
    if (!s) return
    const dispatch = kind === 'fire' || kind === 'skip'
    if (dispatch) this.current = this.scheduled.get(s)
    const id = this.block(s.i, kind, labels[s.action] + reason, undefined, undefined, s)
    if (kind === 'queue' && id) this.scheduled.set(s, id)
    if (dispatch) this.current = id
  }
  entity(b: { index: number; id: string; pos: Vec }, detail: string, from?: Vec) {
    this.record(b.index, b.id, b.pos, 'entity', detail, from, undefined, undefined, true)
  }
}
