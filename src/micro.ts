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
}
export const traceLimit = 4096
export type MicroResult = {
  tick: number
  total: number
  matched: number
  events: MicroEvent[]
  counts: Partial<Record<Phase, number>>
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
  sensor: '复查接触',
  refill: '水源补水检查',
}
function contains(p: Vec | undefined, target: Vec) {
  return (
    p &&
    Math.floor(p[0]) === target[0] &&
    Math.floor(p[1]) === target[1] &&
    Math.floor(p[2]) === target[2]
  )
}

// Attached only to the requested tick of a private replay. Apply position,
// probe and phase filters before bounding the retained rows, not afterwards.
export class MicroLog {
  result: MicroResult
  phase: Phase = 'load'
  cells: Cell[] = []
  deep: boolean
  private query: Pick<MicroQuery, 'focus' | 'probes' | 'phase'>
  constructor(query: Pick<MicroQuery, 'tick' | 'deep' | 'focus' | 'probes' | 'phase'>) {
    this.query = query
    this.deep = query.deep
    this.result = { tick: query.tick, total: 0, matched: 0, events: [], counts: {} }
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
  ) {
    const r = this.result
    const order = ++r.total
    const { focus, probes, phase } = this.query
    if (focus && !contains(pos, focus) && !contains(from, focus) && !contains(via, focus)) return
    if (
      probes &&
      !probes.some((i) => (!entity && i === index) || contains(from, this.cells[i].pos))
    )
      return
    const p = this.phase
    r.counts[p] = (r.counts[p] ?? 0) + 1
    if (phase && phase !== p) return
    if (++r.matched > traceLimit) return
    r.events.push({
      order,
      phase: p,
      index,
      id,
      pos: [...pos],
      kind,
      detail,
      ...(from ? { from: [...from] as Vec } : {}),
      ...(via ? { via: [...via] as Vec } : {}),
      ...(entity ? { entity: true } : {}),
      ...(s ? { due: s.due, priority: s.priority, sequence: s.order } : {}),
    })
  }
  block(index: number, kind: Kind, detail: string, from?: Vec, via?: Vec, s?: Scheduled) {
    const c = this.cells[index]
    if (c) this.record(index, c.id, c.pos, kind, detail, from, via, s)
  }
  schedule(s: Scheduled | undefined, kind: 'queue' | 'fire' | 'cancel' | 'skip', reason = '') {
    if (s) this.block(s.i, kind, labels[s.action] + reason, undefined, undefined, s)
  }
  entity(b: { index: number; id: string; pos: Vec }, detail: string, from?: Vec) {
    this.record(b.index, b.id, b.pos, 'entity', detail, from, undefined, undefined, true)
  }
}
