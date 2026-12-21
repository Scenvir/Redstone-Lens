import { Circuit } from './simulator.ts'
import { MicroLog } from './micro.ts'
import type { BodySpec } from './motion.ts'
import type { SimulationOptions } from './circuit.ts'
import {
  historyLimit,
  stepBatch,
  eventLookahead,
  maxProbes,
  probeName,
  updateLimit,
  type Action,
  type ActionAt,
  type Cell,
  type Frame,
  type Hit,
  type Probe,
  type Request,
  type Sample,
} from './circuit.ts'

// Trigger on transitions, including changes that are undone before the end of a tick.
export function matches(probe: Probe, before: number, after: number) {
  if (before === after) return false
  switch (probe.trigger) {
    case 'rise':
      return before === 0 && after > 0
    case 'fall':
      return before > 0 && after === 0
    case 'change':
      return true
    case 'equal':
      return after === probe.target
    default:
      return false
  }
}

export class DebuggerCore {
  private source: Cell[] = []
  private bodies: BodySpec[] = []
  private options?: SimulationOptions
  private probes = new Map<number, Probe>()
  private sim!: Circuit
  private current!: Sample
  private events = MicroLog.counter()
  private acted = false
  private hit?: Hit
  private replayHit?: number
  private watch(probes: Probe[]) {
    this.probes.clear()
    for (const p of probes.slice(0, maxProbes)) {
      if (this.source[p.index]) this.probes.set(p.index, p)
    }
  }
  private sample(): Sample {
    const values: Record<number, number> = {}
    for (const index of this.probes.keys()) values[index] = this.sim.power[index]
    return {
      ...this.current,
      values,
      transitions: { ...this.current.transitions },
      updates: this.current.updates.slice(),
    }
  }
  // Use the same boundary for both directions, including actions that did
  // not write a block and scheduled callbacks that left power unchanged.
  private hasEvent() {
    return this.acted || this.current.total > 0 || this.events.result.total > 0
  }
  private start(tick: number) {
    const previousEvent = !tick
      ? 0
      : this.hasEvent()
        ? this.current.tick
        : this.current.previousEvent
    this.events.begin(tick)
    this.acted = false
    this.current = {
      tick,
      previousEvent,
      values: {},
      transitions: {},
      updates: [],
      total: 0,
    }
  }
  private apply(action: Action) {
    this.acted = true
    if (action.type === 'chunks') this.options = { ...this.options, chunks: action.chunks }
    this.sim.applyAction(action)
  }
  private *nextEvent(
    actions: ActionAt[],
    samples: Sample[],
    checks?: Frame['initialChecks'],
  ): Generator<void, Frame> {
    const start = this.sim.tick
    const end = Math.min(
      Number.MAX_SAFE_INTEGER,
      Math.max(start + eventLookahead, start + this.sim.musicLookahead, actions[0]?.tick ?? 0),
    )
    const unchanged = {
      tick: start,
      reset: false,
      changes: [],
      pending: this.sim.pending,
    }
    if (!checks && (!actions.length || actions[0].tick > start + stepBatch)) {
      const mode = this.sim.eventSearch(start + stepBatch)
      if (mode !== 'live')
        return { ...unchanged, eventSearch: actions.length ? 'preview' : mode }
    }
    for (let tick = start + 1; tick <= end; tick++) {
      this.start(tick)
      this.sim.step()
      for (const action of actions) {
        if (action.tick !== tick) break
        this.apply(action)
      }
      if (samples.length === historyLimit) samples.shift()
      samples.push(this.sample())
      if (this.hasEvent())
        return { ...this.sim.frame(!!checks, checks), samples, hit: this.hit }
      if (checks && tick % stepBatch === 0) yield
    }
    // Only a disposable preview can reach the limit without a match.
    if (!checks) throw Error('模拟未执行预期的事件。')
    return { ...unchanged, eventSearch: 'miss' }
  }
  request(data: Request): Frame {
    const steps = this.run(data)
    let result = steps.next()
    while (!result.done) result = steps.next()
    return result.value
  }
  // The worker may suspend a replay between whole ticks to handle cancellation.
  // Synchronous callers drain exactly the same sequence without a timer.
  *run(data: Request): Generator<void, Frame> {
    const reset = data.type === 'load' || data.type === 'reset'
    if (data.type === 'load') {
      this.source = data.cells
      this.bodies = data.bodies ?? []
      this.options = data.options
    } else if (data.type === 'reset') {
      if (data.origin) this.options = { ...this.options, origin: data.origin }
      if (data.chunks) this.options = { ...this.options, chunks: data.chunks }
    }
    if (reset) {
      if (data.probes) this.watch(data.probes)
      this.sim = new Circuit(this.source, this.bodies, this.options)
      this.sim.setEventLog(this.events)
      this.start(0)
      this.sim.onWrite = (index, before, after, props, description) => {
        const sample = this.current
        const order = ++sample.total
        const probe = this.probes.get(index)
        if (probe && before !== after)
          sample.transitions[index] = (sample.transitions[index] ?? 0) + 1
        const stop =
          !this.hit &&
          probe &&
          (this.replayHit === undefined || order === this.replayHit) &&
          matches(probe, before, after)
        if (order > updateLimit && !stop) return
        const detail =
          before === after
            ? Object.entries(props)
                .map(([k, v]) => k + '=' + v)
                .join(', ')
            : ''
        const event = {
          index,
          before,
          after,
          detail: description ?? detail,
          ...(this.sim.cells[index].pos !== this.source[index]?.pos ||
          this.sim.kind[index] === 'piston'
            ? { pos: this.sim.cells[index].pos }
            : {}),
        }
        if (order <= updateLimit) sample.updates.push({ ...event, phase: this.sim.phase })
        if (stop) this.hit = { ...event, tick: sample.tick, order }
      }
    }
    this.hit = undefined
    const samples: Sample[] = []
    if (data.type === 'next') return yield* this.nextEvent(data.actions, samples)
    if (data.type === 'watch') this.watch(data.probes)
    const replay = data.type === 'load' ? data.replay : undefined
    if (replay || data.type === 'step') {
      const actions = data.type === 'step' ? data.actions : replay?.actions
      const target =
        data.type === 'step'
          ? this.sim.tick + Math.min(stepBatch, Math.max(1, data.count))
          : replay!.tick
      const checks = replay ? this.sim.initialChecks() : undefined
      const first = Math.max(0, target - historyLimit + 1)
      const trace = this.sim.onWrite
      let cursor = 0
      // An action belongs to the end of its tick, including tick zero. Accumulate
      // dirty state until the final frame, even outside the trace window.
      for (let tick = this.sim.tick + (replay ? 0 : 1); tick <= target; tick++) {
        if (tick === first) this.sim.onWrite = trace
        if (tick === 0 && first > 0) this.sim.onWrite = () => this.current.total++
        this.start(tick)
        this.replayHit = tick === target ? replay?.hitOrder : undefined
        if (tick) this.sim.step()
        while (actions?.[cursor]?.tick === tick) this.apply(actions[cursor++])
        if (tick >= first) samples.push(this.sample())
        if (replay && this.replayHit === undefined) this.hit = undefined
        else if (this.hit) break
        if (replay && tick < target && tick % stepBatch === 0) yield
      }
      this.replayHit = undefined
      if (replay?.nextEvent)
        return yield* this.nextEvent(replay.actions.slice(cursor), samples, checks)
      return { ...this.sim.frame(reset, checks), samples, hit: this.hit }
    }
    if (
      data.type === 'throwPearl' ||
      data.type === 'launch' ||
      data.type === 'input' ||
      data.type === 'chunks'
    )
      this.apply(data)
    samples.push(this.sample())
    return { ...this.sim.frame(reset), samples, hit: this.hit }
  }
}

// One end-of-tick sample per gt. Manual actions update the open tick in place.
export class History {
  rows: Sample[] = []
  append(frame: Frame) {
    if (frame.reset) this.rows.length = 0
    for (const s of frame.samples ?? []) {
      if (this.rows.at(-1)?.tick === s.tick) this.rows.pop()
      this.rows.push(s)
    }
    if (this.rows.length > historyLimit) this.rows.splice(0, this.rows.length - historyLimit)
  }
  get first() {
    return this.rows[0]?.tick ?? 0
  }
  at(tick: number) {
    return this.rows[tick - this.first]
  }
  csv(probes: Probe[], cells: Cell[]) {
    const columns = probes.map((p) => probeName(p) + ' [' + cells[p.index].pos.join(' ') + ']')
    return [
      ['gt', ...columns],
      ...this.rows.map((s) => [s.tick, ...probes.map((p) => s.values[p.index] ?? '')]),
    ]
      .map((row) => row.join(','))
      .join('\r\n')
  }
}
