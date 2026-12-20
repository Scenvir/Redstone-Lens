export type Position = [number, number, number]
export type ThrowChoice = 'auto' | 'modern' | '1.21.4' | '1.21.1' | '1.20.1'
export interface OpenOptions {
  tick?: number
  origin?: Position
  physics?: boolean
  transport?: boolean
  daylight?: boolean
  refreshOnLoad?: boolean
  throwChoice?: ThrowChoice
}
export interface Stack {
  slot: number
  id: string
  count: number
}
export interface Entity {
  index: number
  id: string
  state: 'still' | 'air' | 'ground' | 'water' | 'bubble' | 'rail' | 'hit' | 'outside' | 'portal'
  pos: Position
  velocity: Position
  item?: Stack
  cargo?: Stack[]
  enabled?: boolean
  fuse?: number
}
export type Phase = 'load' | 'NTE' | 'fluid' | 'BE' | 'E' | 'TE' | 'input' | 'check'
export interface Supply {
  pos: Position
  level: number
  qc?: boolean
  role?: 'rear' | 'side' | 'support'
  via?: Position
  source?: { index: number; id: string; tick: number; order: number }
}
export interface MicroEvent {
  index: number
  id: string
  pos: Position
  order: number
  phase: Phase
  kind:
    | 'write'
    | 'queue'
    | 'fire'
    | 'cancel'
    | 'skip'
    | 'nc'
    | 'pp'
    | 'entity'
    | 'ticker'
    | 'input'
    | 'move'
  detail: string
  inputs?: Supply[]
  from?: Position
  via?: Position
  entity?: true
  due?: number
  priority?: number
  sequence?: number
}
export interface ProbeEvent extends MicroEvent {
  tick: number
  before?: number
  after?: number
}
export interface Path {
  stop: 'input' | 'load' | 'window' | 'depth' | 'capacity' | 'unknown'
  feedback?: number
  steps: ProbeEvent[]
}
export interface History {
  index: number
  start: number
  end: number
  dropped: number
  initial: number
  events: ProbeEvent[]
  rows: { event: ProbeEvent; output: number; removed: Supply[]; changed: boolean }[]
  pulses: { rise: number; width: number }[]
  rhythm?: { period: number; width: number; cycles: number; duty: number }
}
export interface BlockData {
  readonly index: number
  readonly id: string
  readonly pos: Position
  readonly power: number
  readonly hidden: boolean
  readonly state: Record<string, string>
  readonly inventory?: Stack[]
}
export interface Reading extends BlockData {
  bud?: { signal: number; waiting: boolean }
}
export interface Block extends BlockData {
  readonly extended: boolean
  read(): Reading
  input(
    control: 'toggle' | 'cycle' | 'update' | 'neighbors' | 'pulse' | 'level',
    value?: number,
  ): void
  pulse(width: number): void
  toggle(): void
  history(tick?: number): History
  inputs(tick?: number): (ProbeEvent & { inputs: Supply[] })[]
  traceCause(tick?: number, order?: number, lookback?: number): Path | undefined
}
export interface ScheduledTick {
  i: number
  due: number
  action: string
  priority: number
  order: number
}
export interface Info {
  version: string
  sourceVersion?: string
  dataVersion: number
  physics: boolean
  transport: boolean
  daylight: boolean
  refreshOnLoad: boolean
  throwChoice: ThrowChoice
  tick: number
  origin: Position
  blocks: number
  entities: number
  simulatedEntities: number
  unknownInventories: number
  excludedInventories: number
  unsupported: [string, number][]
  probes: (Reading & { slot: number })[]
}
declare const snapshotBrand: unique symbol
export interface Snapshot {
  readonly tick: number
  readonly [snapshotBrand]: true
}
export interface Session {
  readonly tick: number
  readonly probes: Block[]
  info(): Info
  at(x: number, y: number, z: number): Block | undefined
  find(id: string): Block[]
  entities(): Entity[]
  launch(index: number, velocity: Position): void
  byIndex(index: number): Block
  probe(block: Block): Block
  unprobe(block: Block): void
  step(count?: number): number
  runUntil(predicate: (session: Session) => boolean, limit: number): boolean
  snapshot(): Snapshot
  restore(token: Snapshot): number
  scheduledTicks(): { block: ScheduledTick[]; fluid: ScheduledTick[] }
  micro(tick?: number): {
    tick: number
    events: MicroEvent[]
    total: number
    matched: number
    counts: Partial<Record<Phase, number>>
  }
  trace(tick: number, order: number, lookback?: number): Path
  scan(
    axis: 0 | 1 | 2,
    stride?: number,
  ): { origin: Position; difference?: { tick: number; index: number; pos: Position } }[]
  serialize(): Promise<Uint8Array>
}
export const Lens: {
  readonly version: string
  open(path: string | URL, options?: OpenOptions): Promise<Session>
  from(bytes: Uint8Array, options?: OpenOptions & { name?: string }): Promise<Session>
}
