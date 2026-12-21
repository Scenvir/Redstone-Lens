import { validateThrow } from './player-throw.ts'
import { validSeed } from './random.ts'
import manifest from '../package.json' with { type: 'json' }
import { requireSimulationSize } from './limits.ts'
import { historyLimit, maxProbes, type ActionAt, type Probe, type Cell } from './circuit.ts'
import { decode, type Vec } from './litematic.ts'
import { edited, validateEdits, type Step } from './editing.ts'
import { demo } from './demo.ts'
import type { ChunkPlan } from './placement.ts'
import type { ThrowChoice } from './compatibility.ts'

export const lensVersion = manifest.version
export type Recording = {
  editing?: true
  edits?: Step[]
  tick: number
  end: number
  speed: number
  origin: Vec
  physics: boolean
  transport: boolean
  daylight: boolean
  explosions?: boolean
  noDrops?: boolean
  seed?: number
  waterFlow?: boolean
  refreshOnLoad: boolean
  throwChoice: ThrowChoice
  initialChunks: ChunkPlan
  actions: ActionAt[]
  probes: Probe[]
  scopeOpen: boolean
  cursor?: number
  hitOrder?: number
}

// A sampled timeline may have different events. Never point its cursor or
// breakpoint at an old event number. Keep later inputs available for replay.
export function seededRecording(base: Recording, seed: number, tick: number): Recording {
  const { editing, hitOrder, cursor, ...record } = base
  return { ...record, seed, tick, end: Math.max(tick, record.end) }
}

// LENS, format revision and UTF-8 manifest length (big endian), then the
// manifest and unmodified projection. The final digest detects damaged files.
const magic = 0x4c454e53,
  revision = 1,
  header = 12,
  trailer = 32
const maxManifest = 16 * 1024 * 1024,
  maxSource = 64 * 1024 * 1024
export const recordLimit = header + maxManifest + maxSource + trailer
function check(ok: unknown, message = '模拟记录数据无效。'): asserts ok {
  if (!ok) throw Error(message)
}
function integer(n: number, min = 0, max = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(n) && n >= min && n <= max
}
function coordinate(n: number) {
  return integer(n, -2147483648, 2147483647)
}
function fields(obj: object, allowed: string[]) {
  check(
    obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      Object.keys(obj).every((k) => allowed.includes(k)),
  )
}
function validatePlan(plan: ChunkPlan) {
  fields(plan, ['center', 'fixed', 'overrides'])
  if (plan.center !== undefined)
    check(
      !plan.fixed &&
        Array.isArray(plan.center) &&
        plan.center.length === 2 &&
        plan.center.every(coordinate),
    )
  for (const key of ['fixed', 'overrides'] as const) {
    const entries = plan[key]
    if (entries === undefined) continue
    check(entries && typeof entries === 'object' && !Array.isArray(entries))
    for (const [address, mode] of Object.entries(entries)) {
      const pair = address.split(',').map(Number)
      check(
        pair.length === 2 &&
          pair.every(coordinate) &&
          pair.join() === address &&
          (mode === 'entity' || mode === 'block' || (key === 'overrides' && mode === 'full')),
        '区块设置无效。',
      )
    }
  }
}
function validate(r: Recording) {
  if (r.edits !== undefined) validateEdits(r.edits)
  fields(r, [
    'editing',
    'edits',
    'tick',
    'end',
    'speed',
    'origin',
    'physics',
    'transport',
    'daylight',
    'explosions',
    'noDrops',
    'seed',
    'waterFlow',
    'refreshOnLoad',
    'throwChoice',
    'initialChunks',
    'actions',
    'probes',
    'scopeOpen',
    'cursor',
    'hitOrder',
  ])
  check(
    integer(r.tick) && integer(r.end, r.tick) && [1, 2, 5, 10, 20, 40].includes(r.speed),
    '时间轴无效。',
  )
  check(r.cursor === undefined || integer(r.cursor, Math.max(0, r.tick - historyLimit + 1), r.tick))
  check(r.hitOrder === undefined || integer(r.hitOrder, 1))
  check(
    Array.isArray(r.origin) && r.origin.length === 3 && r.origin.every(coordinate),
    '世界原点无效。',
  )
  check(
    [r.physics, r.transport, r.daylight, r.refreshOnLoad, r.scopeOpen].every(
      (v) => typeof v === 'boolean',
    ),
  )
  check(
    r.explosions === undefined ||
      (typeof r.explosions === 'boolean' && (!r.explosions || r.physics)),
  )
  check(r.noDrops === undefined || typeof r.noDrops === 'boolean')
  check(r.seed === undefined || validSeed(r.seed), '模拟种子无效。')
  check(r.waterFlow === undefined || typeof r.waterFlow === 'boolean')
  check(['auto', 'modern', '1.21.4', '1.21.1', '1.20.1'].includes(r.throwChoice))
  validatePlan(r.initialChunks)
  check(Array.isArray(r.probes) && r.probes.length <= maxProbes)
  const slots = new Set<number>(),
    indices = new Set<number>()
  for (const p of r.probes) {
    fields(p, ['slot', 'index', 'target', 'trigger'])
    check(
      integer(p.index) &&
        integer(p.slot, 0, maxProbes - 1) &&
        integer(p.target, 0, 15) &&
        ['off', 'change', 'rise', 'fall', 'equal'].includes(p.trigger) &&
        !slots.has(p.slot) &&
        !indices.has(p.index),
      '探针或断点无效。',
    )
    slots.add(p.slot)
    indices.add(p.index)
  }
  check(Array.isArray(r.actions))
  if (r.editing !== undefined)
    check(
      r.editing === true && r.tick === 0 && r.end === 0 && !r.actions.length && !r.probes.length,
      '编辑副本不能包含模拟操作。',
    )
  let tick = 0
  for (const a of r.actions) {
    check(a && integer(a.tick, tick, r.end), '操作顺序或时间无效。')
    tick = a.tick
    if (a.type === 'chunks') {
      fields(a, ['type', 'tick', 'chunks'])
      validatePlan(a.chunks)
    } else if (a.type === 'throwPearl') {
      fields(a, ['type', 'tick', 'player'])
      check(r.physics, '投珠需要开启实体运动。')
      validateThrow(a.player)
    } else if (a.type === 'input') {
      fields(a, ['type', 'tick', 'index', 'control', 'value'])
      check(
        integer(a.index) &&
          ['toggle', 'cycle', 'update', 'neighbors', 'level', 'pulse'].includes(a.control) &&
          integer(a.value, 0, a.control === 'pulse' ? 1200 : a.control === 'level' ? 15 : 0),
        '元件操作无效。',
      )
    } else {
      fields(a, ['type', 'tick', 'index', 'velocity'])
      check(
        a.type === 'launch' &&
          r.physics &&
          Number.isSafeInteger(a.index) &&
          Array.isArray(a.velocity) &&
          a.velocity.length === 3 &&
          a.velocity.every((n) => Number.isFinite(n) && Math.abs(n) <= 4),
        '实体速度无效。',
      )
    }
  }
}

// Validate indices only after layout has allocated synthetic piston heads.
export function validateTargets(r: Recording, cells: Cell[], entities: number, drops: number) {
  for (const probe of r.probes) check(probe.index < cells.length, '探针超出投影范围。')
  for (const a of r.actions) {
    if (a.type === 'input') check(a.index < cells.length, '操作超出投影范围。')
    if (a.type === 'launch') check(integer(a.index, -drops, entities - 1), '实体超出投影范围。')
  }
}
async function digest(bytes: Uint8Array<ArrayBuffer>) {
  check(globalThis.crypto?.subtle, '浏览器无法校验记录，请用新版 Chrome 或 Edge 在本地打开。')
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
}
export async function encodeRecording(
  name: string,
  source: Uint8Array | undefined,
  record: Recording,
) {
  validate(record)
  check(
    !source || integer(source.length, 1, maxSource),
    '保存 .lens 需要 64 MiB 以内的非空原投影。可改用导出投影 .litematic。',
  )
  const manifest = new TextEncoder().encode(
    JSON.stringify({ version: lensVersion, name, example: !source, record }),
  )
  check(manifest.length <= maxManifest, '编辑、模拟操作和区块记录超过 16 MiB，无法导出。')
  const bytes = new Uint8Array(header + manifest.length + (source?.length ?? 0) + trailer)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, magic)
  view.setUint32(4, revision)
  view.setUint32(8, manifest.length)
  bytes.set(manifest, header)
  if (source) bytes.set(source, header + manifest.length)
  bytes.set(await digest(bytes.subarray(0, -trailer)), bytes.length - trailer)
  return bytes
}

// Preserve the feature set of the writer, especially the placement order
// used by RC5. List stable writers explicitly so a version bump cannot
// silently drop the previous release. Only the current RC is implicit.
function checkCompatibility(version: string, record: Recording | undefined) {
  const supportsRegions =
    ['1.2.0', '1.1.0', '1.0.0', '1.0.0-rc.7', '1.0.0-rc.6'].includes(version) ||
    (version === lensVersion && version.includes('-rc.'))
  if (!supportsRegions && Array.isArray(record?.edits)) {
    check(
      !record.edits.some(
        (e: Step) =>
          e &&
          typeof e === 'object' &&
          'op' in e &&
          (e.op === 'deduplicate' || e.op === 'resolve' || 'entities' in e || 'order' in e),
      ),
      '该版本不支持分区处理或新版选区变换。',
    )
    if (version !== '1.0.0-rc.5')
      check(
        !record.edits.some((e: Step) => e && typeof e === 'object' && 'op' in e),
        '该版本不支持整体选区记录。',
      )
  }
  const supportsEntities =
    supportsRegions ||
    [
      '1.0.0-rc.5',
      '1.0.0-rc.4',
      '1.0.0-rc.3',
      '1.0.0-rc.2',
      '1.0.0-rc.1',
      '0.28.0',
      '0.27.0',
      '0.26.0',
      '0.25.0',
      '0.24.0',
      '0.23.0',
      '0.22.0',
      '0.21.0',
      '0.20.0',
    ].includes(version)
  if (!supportsEntities && Array.isArray(record?.edits))
    check(
      !record.edits.some((e: Step) => e && typeof e === 'object' && 'entity' in e),
      '该记录版本不支持实体编辑',
    )
  check(
    supportsEntities ||
      version === '0.19.0' ||
      version === '0.18.0' ||
      version === '0.17.0' ||
      version === '0.16.0' ||
      ((version === '0.15.0' || version === '0.14.0') &&
        (!Array.isArray(record?.edits) ||
          !record.edits.some(
            (e: Step) =>
              e &&
              typeof e === 'object' &&
              ('op' in e ||
                'batch' in e ||
                'entity' in e ||
                (version === '0.14.0' && e.stock !== undefined)),
          ))) ||
      (version === '0.13.0' && record?.edits === undefined && record?.editing === undefined),
    '此记录保存于 Lens v' + version + '，请用该版本复现模拟。',
  )
}

export async function decodeRecording(bytes: Uint8Array<ArrayBuffer>) {
  check(bytes.length > header + trailer && bytes.length <= recordLimit, '记录大小异常。')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  check(view.getUint32(0) === magic, '请选择 Redstone Lens 模拟记录。')
  check(view.getUint32(4) === revision, '不支持此记录格式，请检查 Lens 版本。')
  const size = view.getUint32(8)
  check(size <= maxManifest && header + size + trailer <= bytes.length, '模拟记录不完整。')
  const hash = await digest(bytes.subarray(0, -trailer))
  check(
    hash.every((b, i) => b === bytes[bytes.length - trailer + i]),
    '模拟记录校验失败，文件可能已损坏。',
  )
  const meta = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(header, header + size)),
  )
  fields(meta, ['version', 'name', 'example', 'record'])
  check(
    typeof meta.name === 'string' && meta.name.length <= 1024 && typeof meta.example === 'boolean',
  )
  check(
    typeof meta.version === 'string' &&
      /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-rc\.[1-9]\d{0,3})?$/.test(meta.version),
    '模拟记录版本无效。',
  )
  checkCompatibility(meta.version, meta.record)
  const record: Recording = meta.record
  validate(record)
  const raw = bytes.subarray(header + size, -trailer)
  check(
    meta.example ? raw.length === 0 : integer(raw.length, 1, maxSource),
    '原始投影数据缺失或无效。',
  )
  const source = meta.example ? undefined : raw.slice()
  const base = source ? decode(source, meta.name) : demo()
  requireSimulationSize(base.parts.length)
  const scene = record.editing || record.edits?.length ? edited(base, record.edits ?? []) : base
  return { record, base, scene, source, version: meta.version as string }
}
