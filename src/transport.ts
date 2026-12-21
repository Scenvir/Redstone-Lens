import type { MicroLog } from './micro.ts'
import type { Cell } from './circuit.ts'
import type { ChunkSchedule } from './placement.ts'
import { capacity, known, nested, slotCount, type Network } from './inspection.ts'
import { sameData, simple, type Item, type Part, type Vec } from './litematic.ts'
import { delta, directions, shift } from './pistons.ts'
import type { MotionWorld, Cart } from './motion.ts'
import { mechanics, songOf, type Mechanics, type Song } from './vanilla.ts'
import { cookTime, furnaceState, fuelTicks, resultOf, type Furnace } from './furnace.ts'
import { crafterState, craftResult, type Crafter } from './crafter.ts'
import { compostLayers } from './composter.ts'
import { positionKey } from './spatial.ts'

export type Stock = {
  items: Item[]
  size: number
  pair?: number
  second?: boolean
  readyAt: number
  player?: { remaining: number; position: number; startAfter: number }
  furnace?: Furnace
  crafter?: Crafter
}
export type InventoryDelta = {
  index: number
  items: Item[]
  readyAt: number
  signal: number
  cooldownOnly?: boolean
}
export type FlowTotals = {
  moved: number
  ejected: number
  collected: number
  limited: number
  placed?: number
  crafted?: number
  lastLimited?: { tick: number; pos: Vec; operation: string }
  craftFailure?: {
    count: number
    tick: number
    index: number
    item: string
    amount: number
    overflow?: number
    reason: string
  }
}
const supported =
  /^(?:crafter|furnace|blast_furnace|smoker|hopper|dropper|dispenser|chest|trapped_chest|(?:[a-z_]+_)?copper_chest|barrel|(?:[a-z_]+_)?shulker_box)$/

// The source NBT remains untouched. Only confirmed slots and vanilla's
// typed empty shulker box can be interpreted as free capacity.
export function prepareStock(parts: Part[], cells: Cell[], net: Network, version = 0) {
  const ids = new Map<Part, number>()
  let count = 0
  for (const p of parts) if (p.kind === 'block') ids.set(p, count++)
  let excluded = 0
  for (const [p, i] of ids) {
    const c = cells[i]
    if (!c.storage) continue
    const k = simple(p.id)
    if (p.id === 'minecraft:jukebox') {
      const item = p.items[0]
      const table = mechanics(version || p.dataVersion)
      const song = item && songOf(item, table)
      if (
        p.items.length > 1 ||
        (item
          ? !song || item.count !== 1 || p.state.has_record === 'false'
          : p.state.has_record !== 'false')
      ) {
        excluded++
        continue
      }
      const n = p.nbt ?? {}
      const elapsed = Number(
        n.ticks_since_song_started ??
          (n.IsPlaying ? Number(n.TickCount) - Number(n.RecordStartTick) : NaN),
      )
      const remaining =
        song && Number.isInteger(elapsed) && elapsed >= 0 && elapsed < song.ticks + 20
          ? song.ticks + 20 - elapsed + 1
          : 0
      const position = Number.isInteger(n.playlist_position) ? n.playlist_position : -1
      c.stock = {
        size: 1,
        items: item ? [withCount(item, 1, 0)] : [],
        readyAt: 0,
        player: { remaining, position, startAfter: 0 },
      }
      c.saved = remaining ? 15 : 0
      c.analog = song?.signal ?? 0
      continue
    }
    const size = slotCount(k)
    const pair = net.pairs.get(p)
    const crafter = k === 'crafter' ? crafterState(p) : undefined
    if (
      (k === 'crafter' && !crafter) ||
      !p.id.startsWith('minecraft:') ||
      !supported.test(k) ||
      !known(p) ||
      c.analog === undefined ||
      p.nbt.LootTable ||
      p.nbt.loot_table ||
      p.items.length !== (p.nbt.Items ?? p.nbt.items ?? []).length ||
      (pair && !ids.has(pair)) ||
      new Set(p.items.map((it) => it.slot)).size !== p.items.length ||
      p.items.some(
        (it) => !validItem(it) || !Number.isInteger(it.slot) || it.slot < 0 || it.slot >= size,
      )
    ) {
      excluded++
      continue
    }
    const cooldown = Number(p.nbt.TransferCooldown ?? 0)
    // A pre-placed plain box can also be broken. Never discard block entity
    // metadata that cannot be converted to an item reliably across versions.
    if (
      k.endsWith('shulker_box') &&
      p.nbt.id === 'minecraft:shulker_box' &&
      !(p.nbt.Items && p.nbt.items) &&
      Object.keys(p.nbt).every((key) => ['x', 'y', 'z', 'id', 'Items', 'items'].includes(key))
    ) {
      const legacy = p.items.some((it) => 'Count' in it.data)
      c.deployed = {
        id: p.id,
        count: 1,
        slot: 0,
        data: { id: p.id, ...(legacy ? { Count: 1 } : { count: 1 }) },
      }
    }
    c.stock = {
      size,
      ...(['furnace', 'blast_furnace', 'smoker'].includes(k)
        ? { furnace: furnaceState(p.nbt, k) }
        : {}),
      ...(crafter ? { crafter } : {}),
      items: p.items.slice().sort((a, b) => a.slot - b.slot),
      readyAt: k === 'hopper' && Number.isSafeInteger(cooldown) ? Math.max(0, cooldown) : 0,
      ...(pair ? { pair: ids.get(pair), second: p.state.type === 'left' } : {}),
    }
  }
  for (const c of cells)
    if (c.stock?.pair !== undefined && !cells[c.stock.pair].stock) {
      delete c.stock
      excluded++
    }
  return excluded
}
export function validItem(it: Item) {
  return (
    typeof it.id === 'string' &&
    it.id.length > 0 &&
    it.id.length <= 1024 &&
    it.id !== 'minecraft:air' &&
    Number.isInteger(it.count) &&
    it.count > 0 &&
    it.count <= capacity(it)
  )
}
function matches(a: Item, b: Item) {
  return (
    a.id === b.id &&
    sameData(a.data.components, b.data.components) &&
    sameData(a.data.tag, b.data.tag) &&
    a.data.Damage === b.data.Damage
  )
}
export function withCount(item: Item, count: number, slot = item.slot): Item {
  const data = { ...item.data, Slot: slot }
  if ('slot' in data) data.slot = slot
  if ('Count' in data) data.Count = count
  if (!('Count' in data) || 'count' in data) data.count = count
  return { id: item.id, count, slot, data }
}
// One launch point per slot. Reserve capacity for each remaining stack
// before splitting a large stack into groups of 10..30 items.
export function scatterInventory(
  world: MotionWorld,
  pos: Vec,
  items: Item[],
  random: () => number,
) {
  let spare = world.freeSlots() - items.length
  for (const it of items) {
    const point = pos.map((x, k) => Math.floor(x) + (k === 1 ? 0 : 0.125) + random() * 0.75) as Vec
    let left = it.count
    while (left > 0) {
      const amount = spare > 0 ? Math.min(left, 10 + Math.floor(random() * 21)) : left
      const velocity = point.map(
        (_, k) => (k === 1 ? 0.2 : 0) + (random() - random()) * 0.11485,
      ) as Vec
      if (!world.spawn([...point], velocity, withCount(it, amount, 0))) return false
      left -= amount
      if (left) spare--
    }
  }
  return true
}

function storeStack(items: Item[], size: number, item: Item, count: number, only = -1) {
  let left = count
  const cap = capacity(item)
  for (let slot = 0, cursor = 0; slot < size && left > 0; slot++) {
    const existing = items[cursor]
    if (only >= 0 && slot !== only) {
      if (existing?.slot === slot) cursor++
      continue
    }
    if (existing?.slot === slot) {
      if (existing.count < cap && matches(existing, item)) {
        const n = Math.min(cap - existing.count, left)
        items[cursor] = withCount(existing, existing.count + n)
        left -= n
      }
    } else {
      const n = Math.min(left, cap)
      items.splice(cursor, 0, withCount(item, n, slot))
      left -= n
    }
    cursor++
  }

  return count - left
}
// A multi-item recipe feeding another crafter deposits one item at a time.
// Empty slots win, then the smallest compatible stack in slot order.
function feedCrafter(items: Item[], disabled: number[], item: Item, count: number) {
  const cap = capacity(item)
  for (let n = 0; n < count; n++) {
    let best = -1,
      smallest = cap
    for (let slot = 0; slot < 9; slot++) {
      if (disabled.includes(slot)) continue
      const stack = items.find((it) => it.slot === slot)
      if (!stack) {
        best = slot
        break
      }
      if (stack.count < smallest && matches(stack, item)) {
        smallest = stack.count
        best = slot
      }
    }
    if (best < 0) return n
    storeStack(items, 9, item, 1, best)
  }
  return count
}
// A shulker item with no contents component is an empty box. Reject malformed
// lists and ambiguous data before consuming anything from the dispenser.
function contents(it: Item, size: number) {
  const comp = it.data.components
  const be = it.data.tag?.BlockEntityTag ?? comp?.['minecraft:block_entity_data']
  const modern = comp?.['minecraft:container']
  const list = modern ?? be?.Items ?? be?.items ?? []
  if (
    (modern !== undefined && (be?.Items !== undefined || be?.items !== undefined)) ||
    (be?.Items !== undefined && be?.items !== undefined)
  )
    return
  if (
    be?.LootTable ||
    be?.loot_table ||
    comp?.['minecraft:container_loot'] ||
    it.data.tag?.EntityTag ||
    comp?.['minecraft:entity_data'] ||
    !Array.isArray(list) ||
    list.length > size ||
    list.some((v) => !v || typeof v !== 'object')
  )
    return
  const items = nested(it)
  if (
    items.length !== list.length ||
    new Set(items.map((i) => i.slot)).size !== list.length ||
    items.some((i) => !validItem(i) || !Number.isInteger(i.slot) || i.slot < 0 || i.slot >= size)
  )
    return
  return items.sort((a, b) => a.slot - b.slot)
}
export function packedBox(box: Item, items: Item[]) {
  const data = { ...box.data }
  const raw = items.map((it) => withCount(it, it.count).data)
  if (data.tag?.BlockEntityTag || (!data.components && 'Count' in data)) {
    const { items: old, ...tag } = data.tag?.BlockEntityTag ?? {}
    data.tag = { ...data.tag, BlockEntityTag: { ...tag, Items: raw } }
  } else {
    const components = { ...data.components }
    const be = components['minecraft:block_entity_data']
    if (be && ('Items' in be || 'items' in be)) {
      const { Items, items, ...rest } = be
      components['minecraft:block_entity_data'] = rest
    }
    if (items.length)
      components['minecraft:container'] = raw.map(({ Slot, slot, ...item }) => ({
        slot: Slot,
        item,
      }))
    else delete components['minecraft:container']
    data.components = components
  }
  return { ...box, data }
}
type Port = {
  noDrops?: boolean
  table: Mechanics
  music: (i: number, playing: boolean, occupied: boolean, detail: string) => void
  chunks: ChunkSchedule
  moving: ReadonlySet<number>
  compost: (i: number, level: number) => void
  cells: Cell[]
  facing: Int8Array
  near: (i: number, d: number) => number
  at: (pos: Vec) => number
  world?: MotionWorld
  review?: (kind: 'stock' | 'special' | 'physics', i: number) => void
  waterlog: (i: number, wet: boolean) => void
  pourWater: (i: number) => void
  setOccupied: (index: number, occupied: boolean) => void
  flush: () => void
  update: (i: number, detail?: string) => void
  light: (i: number, lit: boolean) => void
  crafting: (i: number, active: boolean) => void
  daylight?: (i: number) => void
}

export class Transport {
  micro?: MicroLog
  private port: Port
  private players: number[] = []
  private hoppers: number[] = []
  private full: Uint8Array
  // The test world registers block entities in placement order. A projection
  // cannot recover the original world's ticker list, so use its block order.
  private tickers = new Set<number>()
  private dirty = new Set<number>()
  private paused = new Set<number>()
  private seed: number
  private now = 0
  totals: FlowTotals = { moved: 0, ejected: 0, collected: 0, limited: 0 }
  constructor(port: Port, seed: number) {
    this.seed = seed
    this.port = port
    if (port.world) port.world.merge = (index, pos, stack) => this.mergeDrop(index, pos, stack)
    this.full = new Uint8Array(port.cells.length)
    for (const [i, c] of port.cells.entries()) {
      if (c.id === 'daylight_detector' && port.daylight) this.tickers.add(i)
      if (!c.stock) continue
      if (c.stock.furnace || c.stock.crafter || c.id === 'hopper') this.tickers.add(i)
      // Each half has its own slots. Both halves share one fullness signal.
      c.stock = { ...c.stock, items: c.stock.items.slice() }
      this.refreshFull(i)
      if (c.stock.player) {
        this.players.push(i)
        c.stock.player = { ...c.stock.player }
        const above = port.cells[port.near(i, 4)]
        if (port.table.playlist.size || c.state.playlist_mode !== undefined)
          c.state.playlist_mode = String(
            !!above &&
              port.table.playlist.has(above.id) &&
              (!above.state.type || above.state.type === 'single'),
          )
        if (c.stock.items.length || c.state.playlist_mode === 'true') this.tickers.add(i)
      }
      if (c.stock.furnace) {
        c.stock.furnace = { ...c.stock.furnace }
      }
      if (c.id === 'hopper') this.hoppers.push(i)
      if (c.stock.crafter) {
        c.stock.crafter = { ...c.stock.crafter }
      }
    }
  }
  get active() {
    return this.tickers.size > 0
  }
  detach(i: number) {
    this.tickers.delete(i)
    this.full[i] = 0
    const cell = this.port.cells[i]
    if (cell.stock) {
      cell.stock.items = []
      cell.analog = 0
      this.dirty.add(i)
    }
    this.paused.delete(i)
    const other = this.port.cells[i].stock?.pair
    if (other !== undefined && !this.port.cells[other].hidden) {
      const cell = this.port.cells[other]
      delete cell.stock!.pair
      delete cell.stock!.second
      cell.state.type = 'single'
      this.changed(other)
    }
  }
  musicLookahead() {
    let next = Infinity
    for (const i of this.players) {
      const c = this.port.cells[i]
      if (c.hidden) continue
      const remaining = c.stock!.player!.remaining
      if (remaining && this.port.chunks.blocks(c.pos)) next = Math.min(next, remaining)
    }
    return Number.isFinite(next) ? next : 0
  }
  private play(i: number, item: Item, song: Song, skipThisTick = false) {
    const c = this.port.cells[i],
      s = c.stock!,
      player = s.player!
    s.items = [withCount(item, 1, 0)]
    player.remaining = song.ticks + 21
    // A previously empty standalone jukebox registered during TE starts
    // ticking next gt. Scheduled dropper insertion still precedes TE.
    player.startAfter = skipThisTick && !this.tickers.has(i) ? this.now : 0
    this.tickers.add(i)
    c.analog = song.signal
    this.dirty.add(i)
    this.port.music(i, true, true, '开始播放 · ' + simple(item.id))
  }
  private tickPlayer(i: number) {
    const { cells, table, near } = this.port
    const c = cells[i],
      s = c.stock!,
      player = s.player!
    if (player.startAfter >= this.now) return
    const wasPlaying = player.remaining > 0
    if (wasPlaying && --player.remaining > 0) return
    const current = s.items[0]
    if (c.state.playlist_mode === 'true') {
      const above = near(i, 4),
        box = cells[above]?.stock
      if (box && !box.player && box.pair === undefined) {
        const pos = Math.max(-1, Math.min(player.position, box.size))
        const discs = box.items.filter((it) => songOf(it, table) !== undefined)
        const next = discs.find((it) => it.slot > pos) ?? discs[0]
        if (next) {
          const song = songOf(next, table)
          if (song && next.count === 1) {
            player.position = next.slot
            const index = box.items.indexOf(next)
            if (current) box.items[index] = withCount(current, 1, next.slot)
            else box.items.splice(index, 1)
            this.changed(above, '唱片机换碟 · 槽位 ' + (next.slot + 1))
            this.totals.moved += current ? 2 : 1
            this.play(i, next, song)
            return
          }
          this.port.review?.('special', i)
        } else {
          player.position = -1
          if (current) {
            const song = songOf(current, table)
            if (song) {
              this.play(i, current, song)
              return
            }
          }
        }
      }
    }
    if (wasPlaying) this.port.music(i, false, true, '唱片播放结束')
  }
  private random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0
    return this.seed / 4294967296
  }
  // Composters expose a temporary sided container, not a block entity.
  // Giving them a permanent Stock would prevent pistons from moving them.
  private composter(i: number) {
    return this.port.cells[i]?.id === 'composter' && !this.port.moving.has(i)
  }
  private container(i: number) {
    const cell = this.port.cells[i]
    return cell?.storage || cell?.id === 'jukebox' || this.composter(i)
  }
  private feedComposter(i: number, item: Item, direction: number) {
    const level = Number(this.port.cells[i].state.level ?? 0)
    if (direction !== 5 || !Number.isInteger(level) || level < 0 || level >= 7) return false
    const layers = compostLayers(item, level, () => this.random(), this.port.table)
    if (layers === null) {
      this.port.review?.('special', i)
      return null
    }
    if (layers === undefined) return false
    if (layers) this.port.compost(i, Math.min(7, level + layers))
    else this.micro?.block(i, 'move', '堆肥消耗 1 × ' + simple(item.id) + ' · 未升层')
    return true
  }
  private extractCompost(i: number, to: number | Cart) {
    if (this.port.cells[i].state.level !== '8') return false
    const id = 'minecraft:bone_meal'
    const meal = { id, slot: 0, count: 1, data: { id, count: 1 } }
    if (!(typeof to === 'number' ? this.insert(to, meal, 1, 5) : this.load(to, meal, 1)))
      return false
    this.port.compost(i, 0)
    this.totals.moved++
    if (typeof to === 'number')
      this.micro?.block(to, 'move', '收到 1 × bone_meal', this.port.cells[i].pos)
    else this.micro?.entity(to, '吸入 1 × bone_meal', this.port.cells[i].pos)
    return true
  }
  private halves(i: number) {
    const stock = this.port.cells[i].stock!
    return stock.pair === undefined ? [i] : stock.second ? [stock.pair, i] : [i, stock.pair]
  }
  // Bit 0 blocks insertion from above, bit 1 from the side. Recompute on
  // mutation so a hopper later in the same tick sees newly freed slots.
  private refreshFull(i: number) {
    const s = this.port.cells[i].stock!
    let mask = 0
    if (s.furnace) {
      for (const it of s.items) if (it.slot < 2 && it.count >= capacity(it)) mask |= 1 << it.slot
    } else if (s.pair === undefined && s.items.length === s.size && !s.player) {
      if (s.items.every((it) => it.count >= capacity(it))) mask = 3
    }
    this.full[i] = mask
  }
  private changed(i: number, detail?: string) {
    this.refreshFull(i)
    const { cells, update } = this.port
    let slots = 0,
      fill = 0
    const halves = this.halves(i)
    for (const j of halves) {
      const s = cells[j].stock!
      slots += s.size
      for (const it of s.items) fill += it.count / capacity(it)
    }
    const stock = cells[i].stock!
    if (stock.player) {
      stock.player.remaining = 0
      if (cells[i].state.playlist_mode !== 'true') this.tickers.delete(i)
      cells[i].analog = 0
      this.dirty.add(i)
      this.port.music(i, false, false, detail ?? '取出唱片')
      return
    }
    const signal = stock.crafter
      ? stock.crafter.disabled.length + stock.items.length
      : fill
        ? Math.min(15, 1 + Math.floor((14 * fill) / slots + 1e-10))
        : 0
    for (const j of halves) {
      cells[j].analog = signal
      this.dirty.add(j)
      update(j, j === i ? detail : undefined)
    }
  }
  // Return how many items actually fit. Search slots in order, including
  // earlier empty slots before later compatible stacks.
  private insert(i: number, item: Item, count: number, direction?: number, preview = false) {
    const { cells } = this.port
    if (
      !cells[i]?.stock ||
      (cells[i].id.endsWith('shulker_box') && item.id.endsWith('shulker_box'))
    )
      return 0
    if (cells[i].stock.player) {
      if (cells[i].stock.items.length) return 0
      const song = songOf(item, this.port.table)
      if (song === null && !preview) this.port.review?.('special', i)
      if (!song) return 0
      if (!preview) this.play(i, item, song, true)
      return 1
    }
    let only = -1
    if (cells[i].stock.furnace) {
      // Direction of travel: down into the top, horizontal into fuel.
      if (direction === 5) only = 0
      else if (
        direction !== undefined &&
        direction < 4 &&
        (fuelTicks(item, cells[i].id, this.port.table) || item.id === 'minecraft:bucket')
      )
        only = 1
      else return 0
    }
    let left = count
    for (const j of this.halves(i)) {
      const s = cells[j].stock!,
        items = preview ? s.items.slice() : s.items
      const start = left,
        empty = !items.length
      left -= s.crafter
        ? feedCrafter(items, s.crafter.disabled, item, left)
        : storeStack(items, s.size, item, left, only)
      if (!preview && left !== start) {
        // An empty receiving hopper already consumes one tick of its cooldown
        // this phase, irrespective of the iteration order of the two hoppers.
        if (empty && cells[j].id === 'hopper') {
          const delay = this.port.chunks.blocks(cells[j].pos) ? 7 : 8
          s.readyAt = Math.max(s.readyAt, this.now + delay)
        }
        this.changed(j)
      }
      if (!left) break
    }
    return count - left
  }
  private remove(i: number | Cart, slot: number) {
    const items = typeof i === 'number' ? this.port.cells[i].stock!.items : i.cargo
    const at = items.findIndex((it) => it.slot === slot),
      it = items[at]
    if (it.count === 1) items.splice(at, 1)
    else items[at] = withCount(it, it.count - 1)
  }
  private transfer(from: number | Cart, to: number | Cart, direction: number) {
    const { cells, world } = this.port
    if (typeof to === 'number' && this.full[to] & (direction === 5 ? 1 : 2)) return false
    if (typeof from === 'number' && this.composter(from))
      return direction === 5 && this.extractCompost(from, to)
    if (typeof from === 'number' && cells[from]?.stock?.player) {
      // Vanilla canTakeItem requires at least one empty slot, even when
      // a custom playable stack could merge into another occupied slot.
      if (
        typeof to === 'number'
          ? cells[to]?.stock?.items.length === cells[to]?.stock?.size
          : to.cargo.length >= 5
      )
        return false
    }
    if (typeof to === 'number' && cells[to]?.id === 'jukebox' && !cells[to].stock) {
      const items = typeof from === 'number' ? cells[from]?.stock?.items : from.cargo
      if (
        cells[to].state.has_record !== 'true' &&
        items?.some((it) => songOf(it, this.port.table) !== undefined)
      )
        this.port.review?.('special', to)
      return false
    }
    const compost = typeof to === 'number' && this.composter(to)
    if (
      from === to ||
      (typeof from === 'number' && !cells[from]?.stock) ||
      (typeof to === 'number' && !cells[to]?.stock && !compost)
    )
      return false
    const sources = typeof from === 'number' ? this.halves(from) : [from]
    for (const i of sources) {
      const stock = typeof i === 'number' ? cells[i].stock! : undefined
      const source = typeof i === 'number' ? cells[i].stock!.items : i.cargo
      const items = stock?.furnace
        ? source
            .filter(
              (it) =>
                it.slot === 2 ||
                (it.slot === 1 && ['minecraft:bucket', 'minecraft:water_bucket'].includes(it.id)),
            )
            .reverse()
        : source
      for (const it of items) {
        if (
          typeof to === 'number' &&
          cells[to].stock?.player &&
          !cells[to].stock.items.length &&
          songOf(it, this.port.table) === null
        ) {
          this.port.review?.('special', to)
          return false
        }
        const n =
          typeof to !== 'number'
            ? this.load(to, it, 1)
            : compost
              ? this.feedComposter(to, it, direction)
              : this.insert(to, it, 1, direction)
        // An unknown rule could have accepted this slot. Don't skip ahead.
        if (n === null) return false
        if (!n) continue
        this.remove(i, it.slot)
        if (typeof to === 'number')
          this.micro?.block(
            to,
            'move',
            '收到 1 × ' + simple(it.id),
            typeof i === 'number' ? cells[i].pos : i.pos,
          )
        else
          this.micro?.entity(
            to,
            '收到 1 × ' + simple(it.id),
            typeof i === 'number' ? cells[i].pos : i.pos,
          )
        if (typeof i === 'number')
          this.changed(
            i,
            '输送 1 × ' +
              simple(it.id) +
              ' → ' +
              (typeof to === 'number' ? cells[to].pos.join(',') : '矿车'),
          )
        else world!.cargoChanged(i)
        this.totals.moved++
        this.port.flush()
        return true
      }
    }
    return false
  }
  private load(cart: Cart, it: Item, count: number) {
    const n = storeStack(cart.cargo, cart.id === 'hopper_minecart' ? 5 : 27, it, count)
    if (n) this.port.world!.cargoChanged(cart)
    return n
  }
  collect(cart: Cart) {
    const { world, at } = this.port
    if (!world || cart.id !== 'hopper_minecart' || cart.enabled === false) return
    const [x, y, z] = cart.pos
    const above = at([Math.floor(x), Math.floor(y + 1.5), Math.floor(z)])
    const container = this.container(above)
    if (container && this.transfer(above, cart, 5)) return
    for (const drop of world.drops()) {
      const [a, h, c] = drop.pos
      const dist = Math.max(Math.abs(x - a), Math.abs(z - c))
      const close = dist < 0.865 && h + 0.25 > y && h < y + 0.7
      // Hopper.getSuckAabb spans 11..32 sixteenths. The cart reports its
      // level Y at the base + 0.5, cancelled by the shape translation.
      const overhead = !container && dist < 0.625 && h + 0.25 > y + 11 / 16 && h < y + 2
      if (!close && !overhead) continue
      const it = drop.item!
      const n = this.load(cart, it, it.count)
      if (n) {
        world.replace(drop.index, n === it.count ? undefined : withCount(it, it.count - n))
        this.totals.collected += n
        this.micro?.entity(cart, '吸入 ' + n + ' × ' + simple(it.id), drop.pos)
        return
      }
    }
  }
  private smelt(i: number) {
    const c = this.port.cells[i],
      s = c.stock!,
      f = s.furnace!
    const wasLit = c.state.lit === 'true'
    let notify = false
    if (f.burn > 0) f.burn--
    if (!s.items.length && !f.progress && !wasLit && !f.burn) return
    const input = s.items.find((it) => it.slot === 0)
    const fuel = s.items.find((it) => it.slot === 1)
    const out = s.items.find((it) => it.slot === 2)
    const id = input && resultOf(input, c.id, this.port.table)
    const stack = (name: string, slot: number) => ({
      id: name,
      slot,
      count: 1,
      data: { id: name, Slot: slot, count: 1 },
    })
    if (!f.burn && (!fuel || !input)) f.progress = Math.max(0, f.progress - 2)
    else if (id && (!out || (out.count < capacity(out) && matches(out, stack(id, 2))))) {
      if (!f.burn && fuel && (f.burn = fuelTicks(fuel, c.id, this.port.table))) {
        this.remove(i, 1)
        if (fuel.id === 'minecraft:lava_bucket') s.items.splice(1, 0, stack('minecraft:bucket', 1))
        this.changed(i, '燃烧 · ' + simple(fuel.id))
        notify = true
      }
      if (!f.burn) f.progress = 0
      else if (++f.progress >= f.duration) {
        f.progress = 0
        f.duration = cookTime(c.id)
        this.remove(i, 0)
        if (out) s.items[s.items.indexOf(out)] = withCount(out, out.count + 1)
        else s.items.push(stack(id, 2))
        if (id === 'minecraft:sponge' && fuel?.id === 'minecraft:bucket')
          s.items[s.items.indexOf(fuel)] = stack('minecraft:water_bucket', 1)
        this.changed(i, '烧炼完成 · ' + simple(id))
        notify = true
      }
    } else f.progress = 0
    if (wasLit !== f.burn > 0) {
      this.port.light(i, f.burn > 0)
      notify = true
    }
    if (notify) this.port.flush()
  }
  private limited(pos: Vec, operation: string) {
    this.totals.limited++
    this.totals.lastLimited = { tick: this.now, pos: [...pos], operation }
  }
  // Reserve the entire batch before changing any inventory or spawning a
  // drop. If one lane cannot be represented, leave the whole piston blocked.
  breakBoxes(ids: number[]) {
    const { cells, world } = this.port
    if (!world || ids.some((i) => !cells[i].deployed || !cells[i].stock)) return false
    if (world.freeSlots() < ids.length) {
      this.limited(cells[ids[0]].pos, '活塞破盒')
      return false
    }
    return ids.every((i) => this.breakBox(i))
  }
  private breakBox(i: number) {
    const cell = this.port.cells[i],
      box = cell.deployed
    if (!box || !cell.stock || !this.port.world) return false
    const item = packedBox(box, cell.stock.items)
    const pos = cell.pos.map(
      (v, k) => v + (k === 1 ? 0.375 : 0.5) + (this.random() - 0.5) * 0.5,
    ) as Vec
    if (
      !this.port.world.spawn(
        pos,
        [(this.random() - 0.5) * 0.2, 0.2, (this.random() - 0.5) * 0.2],
        item,
      )
    ) {
      this.limited(cell.pos, '活塞破盒')
      return false
    }
    cell.stock.items = []
    delete cell.deployed
    this.changed(i, '活塞破盒 · 保留剩余物品')
    this.totals.ejected++
    return true
  }
  private eject(world: MotionWorld, cell: Cell, d: number, item: Item, count = 1) {
    const pos = cell.pos.map((v, k) => v + 0.5 + 0.7 * delta[d][k]) as Vec
    pos[1] -= d >= 4 ? 0.125 : 0.15625
    const speed = 0.2 + this.random() * 0.1
    const v = delta[d].map(
      (n, k) => (k === 1 ? 0.2 : n * speed) + (this.random() - this.random()) * (6 * 0.0172275),
    ) as Vec
    if (!world.spawn(pos, v, withCount(item, count, 0))) {
      this.limited(cell.pos, cell.id === 'crafter' ? '合成器抛出' : '物品抛出')
      return false
    }
    this.totals.ejected += count
    return true
  }
  private bucket(world: MotionWorld, i: number, item: Item, d: number, to: number) {
    const { cells } = this.port,
      cell = cells[i],
      target = cells[to]
    const pouring = item.id !== 'minecraft:bucket'
    const fluid =
      item.id === 'minecraft:lava_bucket' || (!pouring && target?.id === 'lava') ? 'lava' : 'water'
    const waterlog =
      fluid === 'water' &&
      target?.state.waterlogged === (pouring ? 'false' : 'true') &&
      target.state.type !== 'double'
    const slot = cell.boxSlot
    const refill = pouring && fluid === 'water' && target?.id === 'water'
    if (!waterlog && !refill) {
      if (pouring) {
        if (to >= 0 || slot === undefined || !cells[slot].hidden) return
      } else if (target?.id !== fluid || target.state.level !== '0') return
    }
    const id = pouring ? 'minecraft:bucket' : 'minecraft:' + fluid + '_bucket'
    const result = {
      id,
      count: 1,
      slot: item.slot,
      data: { id, Slot: item.slot, ...('Count' in item.data ? { Count: 1 } : { count: 1 }) },
    }
    const s = cell.stock!
    if (item.count === 1) s.items[s.items.indexOf(item)] = result
    else {
      // Only remove a source when there is room for the filled bucket.
      if (!storeStack(s.items, s.size, result, 1) && !this.eject(world, cell, d, result))
        return '实体已达上限 · 保留液体和空桶'
      this.remove(i, item.slot)
    }
    if (refill) this.port.pourWater(to)
    else if (waterlog) this.port.waterlog(to, pouring)
    else if (pouring) {
      // Reuse the placement reserved for this fixed dispenser. Clear the
      // former box identity even if a piston broke it earlier in this frame.
      const j = slot!,
        source = cells[j]
      this.dirty.delete(j)
      source.id = fluid
      source.state = { level: '0' }
      delete source.storage
      delete source.stock
      delete source.analog
      this.port.setOccupied(j, true)
    } else this.port.setOccupied(to, false)
    this.changed(i)
    return '发射器' + (pouring ? '放出' : '收回') + (fluid === 'water' ? '水' : '熔岩')
  }
  craft(i: number, tick: number) {
    this.now = tick
    const { cells, world, facing, near } = this.port
    const cell = cells[i],
      s = cell.stock
    if (!s?.crafter) {
      this.port.review?.('stock', i)
      return '未合成 · 库存或禁用槽未确认'
    }
    const result = craftResult(s.items)
    if (!result) return '未合成 · 配方不匹配或尚未支持'
    const d = facing[i],
      to = near(i, d)
    const skip = (reason: string, overflow?: number) => {
      this.totals.craftFailure = {
        count: (this.totals.craftFailure?.count ?? 0) + 1,
        tick,
        index: i,
        item: result.id,
        amount: result.count,
        overflow,
        reason,
      }
      return '未合成 · ' + reason + '，保留材料'
    }
    if (cells[to]?.storage && !cells[to].stock) return skip('目标库存未确认')
    // Check both destinations before committing any inventory mutation. An
    // unavailable entity slot must not duplicate the part that would fit.
    const accepted = this.insert(to, result, result.count, d, true)
    const rest = result.count - accepted
    if (rest) {
      if (!world) return skip('实体运动已关闭', rest)
      if (!this.eject(world, cell, d, result, rest)) return skip('运动实体已达上限', rest)
    }
    if (accepted) this.totals.moved += this.insert(to, result, accepted, d)
    s.items = s.items.filter((it) => it.count > 1).map((it) => withCount(it, it.count - 1))
    s.crafter.remaining = 6
    this.totals.crafted = (this.totals.crafted ?? 0) + 1
    this.port.crafting(i, true)
    this.changed(i)
    return (
      '合成 ' + simple(result.id) + ' × ' + result.count + (rest ? ' · 抛出 ' + rest + ' 件' : '')
    )
  }
  dispense(i: number, tick: number) {
    this.now = tick
    const { cells, world, near, facing } = this.port
    const cell = cells[i],
      s = cell.stock
    if (!s) {
      this.port.review?.('stock', i)
      return '计划刻到达 · 库存未确认'
    }
    if (!s.items.length) return '计划刻到达 · 空槽'
    const item = s.items[Math.floor(this.random() * s.items.length)]
    const d = facing[i],
      to = near(i, d)
    const name = simple(item.id)
    let detail: string
    if (cell.id === 'dropper' && cells[to]?.id === 'jukebox') {
      if (cells[to].state.has_record === 'true') return '唱片机已有唱片，物品保留'
      const song = songOf(item, this.port.table)
      if (song === undefined) return '唱片机不接受此物品，物品保留'
      if (!song || !cells[to].stock?.player) {
        this.port.review?.('special', to)
        return '曲目或唱片机数据不完整，物品保留'
      }
      this.play(to, item, song)
      this.totals.moved++
      detail = '插入唱片 · ' + name
    } else if (cell.id === 'dropper' && this.composter(to)) {
      const before = cells[to].state.level
      const accepted = this.feedComposter(to, item, d)
      if (accepted === null) return '无法识别自定义堆肥规则，物品保留'
      if (!accepted) return '堆肥桶不接受此次投放，物品保留'
      this.totals.moved++
      detail = '投入堆肥桶 · ' + name + (before === cells[to].state.level ? ' · 未升层' : '')
    } else if (cell.id === 'dropper' && cells[to]?.storage) {
      if (!cells[to].stock) this.port.review?.('stock', i)
      if (!this.insert(to, item, 1, d)) return '投掷未执行 · 目标已满或不接受'
      this.totals.moved++
      detail = '投进容器 · ' + name + ' → ' + cells[to].pos.join(',')
    } else if (!world) {
      this.port.review?.('physics', i)
      return '未抛出 · 实体运动关闭'
    } else if (cell.id === 'dispenser' && /^minecraft:(?:[a-z_]+_)?shulker_box$/.test(item.id)) {
      const j = cell.boxSlot
      if (to >= 0 || j === undefined || !cells[j].hidden) return '未放置潜影盒 · 目标被占用'
      const items = contents(item, 27)
      if (!items) {
        this.port.review?.('stock', i)
        return '未放置潜影盒 · 库存未确认'
      }
      const box = cells[j]
      box.id = name
      box.state = { facing: directions[this.port.at(shift(box.pos, 5)) < 0 ? d : 4] }
      box.storage = true
      box.stock = { size: 27, items, readyAt: 0 }
      box.deployed = withCount(item, 1, 0)
      this.port.setOccupied(j, true)
      this.changed(j, '放置潜影盒')
      this.totals.placed = (this.totals.placed ?? 0) + 1
      detail = '放置潜影盒 · ' + box.pos.join(',')
    } else {
      if (cell.id === 'dispenser' && /^minecraft:(?:water_|lava_)?bucket$/.test(item.id)) {
        const exchange = this.bucket(world, i, item, d, to)
        if (exchange) return exchange
      }
      const vehicle =
        cell.id === 'dispenser' && item.id.startsWith('minecraft:')
          ? world.vehicleTarget(cell.pos, d, name)
          : undefined
      if (vehicle) {
        const cargo = contents(item, vehicle.size)
        if (!cargo) {
          this.port.review?.('stock', i)
          return '未放置载具 · 库存未确认'
        }
        if (!world.deploy(vehicle, cargo, withCount(item, 1, 0))) {
          this.limited(cell.pos, '放置载具')
          return '实体已达上限 · 载具保留'
        }
        this.totals.placed = (this.totals.placed ?? 0) + 1
        detail = '放置载具 · ' + name
      } else {
        if (!this.eject(world, cell, d, item)) return '实体已达上限 · 物品保留'
        detail = '抛出 1 × ' + name
      }
    }
    this.remove(i, item.slot)
    this.changed(i)
    return detail
  }
  // Freeze existing cooldowns before any cross-boundary insert this tick.
  // A suspended receiver must not depend on file order relative to its sender.
  beginTick(tick: number) {
    this.now = tick
    const { chunks, cells } = this.port
    if (!chunks.plan.center && !chunks.plan.fixed && !chunks.plan.overrides) return
    for (const index of this.hoppers) {
      const c = cells[index]
      if (!c.hidden && c.stock!.readyAt >= tick && !chunks.blocks(c.pos)) {
        c.stock!.readyAt++
        this.paused.add(index)
      }
    }
  }
  private breakCart(cart: Cart) {
    const world = this.port.world!
    if (this.port.noDrops) {
      world.replace(cart.index)
      return
    }
    // Reuse the cart's slot for its item. Leave everything on the cart
    // when the whole batch cannot be represented safely this tick.
    if (world.freeSlots() < cart.cargo.length) {
      this.limited(cart.pos, '矿车破坏与散落')
      return
    }
    const id = 'minecraft:' + cart.id
    const shell = cart.carrier
      ? packedBox(cart.carrier, [])
      : { id, count: 1, slot: 0, data: { id, count: 1 } }
    world.replace(cart.index)
    world.spawn(
      [...cart.pos],
      [(this.random() - 0.5) * 0.2, 0.2, (this.random() - 0.5) * 0.2],
      shell,
    )
    this.totals.ejected++
    scatterInventory(world, cart.pos, cart.cargo, () => this.random())
    for (const it of cart.cargo) this.totals.ejected += it.count
  }
  // ItemEntity merges during its own tick. Keep live positions, including
  // those of later entities that have not yet advanced this tick.
  private groups = new Map<string, Array<{ index: number; pos: Vec }>>()
  private mergeDrop(index: number, pos: Vec, stack: Item) {
    const limit = capacity(stack)
    if (stack.count >= limit) return
    const world = this.port.world!
    if (!this.groups.size) {
      for (const b of world.drops()) {
        const it = b.item!
        if (b.noMerge || !b.ticked || it.count >= capacity(it)) continue
        const group = this.groups.get(it.id)
        if (group) group.push(b)
        else this.groups.set(it.id, [b])
      }
    }
    const [x, y, z] = pos
    for (const b of this.groups.get(stack.id) ?? []) {
      if (
        index === b.index ||
        Math.abs(x - b.pos[0]) >= 0.75 ||
        Math.abs(y - b.pos[1]) >= 0.25 ||
        Math.abs(z - b.pos[2]) >= 0.75
      )
        continue
      const other = world.item(b.index)
      if (!other || stack.count + other.count > limit || !matches(stack, other)) continue
      this.micro?.entity(
        { id: 'item', index, pos },
        '合并掉落物 · ' + simple(stack.id) + ' × ' + (stack.count + other.count),
        b.pos,
      )
      if (other.count >= stack.count) {
        world.replace(b.index, withCount(other, stack.count + other.count))
        world.replace(index)
        break
      }
      stack = withCount(stack, stack.count + other.count)
      world.replace(index, stack)
      world.replace(b.index)
      if (stack.count === limit) break
    }
  }
  finishEntities() {
    const { world } = this.port
    if (!world) return
    this.groups.clear()
    for (const cart of world.carts()) if (world.damaged(cart)) this.breakCart(cart)
  }
  step(tick: number) {
    this.now = tick
    const { cells, world, at } = this.port
    const carts = new Map<string | number, Cart>()
    if (world && this.hoppers.length)
      for (const cart of world.carts()) {
        const [x, y, z] = cart.pos
        for (let a = Math.floor(x - cart.radius); a < x + cart.radius; a++)
          for (let h = Math.floor(y); h < y + cart.height; h++)
            for (let c = Math.floor(z - cart.radius); c < z + cart.radius; c++) {
              const key = positionKey(a, h, c)
              if (!carts.has(key)) carts.set(key, cart)
            }
      }
    const loose = new Map<number, number[]>()
    if (world && this.hoppers.length)
      for (const b of world.drops()) {
        const [x, y, z] = b.pos
        for (let a = Math.floor(x - 0.125); a <= Math.floor(x + 0.125); a++)
          for (let c = Math.floor(z - 0.125); c <= Math.floor(z + 0.125); c++) {
            for (let h = Math.floor(y) - 1; h <= Math.floor(y); h++) {
              const i = at([a, h, c])
              if (
                cells[i]?.id !== 'hopper' ||
                y + 0.25 <= h + 11 / 16 ||
                y >= h + 2 ||
                x + 0.125 <= a ||
                x - 0.125 >= a + 1 ||
                z + 0.125 <= c ||
                z - 0.125 >= c + 1
              )
                continue
              const ids = loose.get(i) ?? []
              ids.push(b.index)
              loose.set(i, ids)
            }
          }
      }
    for (const i of this.tickers) {
      const c = cells[i]
      if (!this.port.chunks.blocks(c.pos)) continue
      if (this.micro?.deep) {
        let message = '方块实体运算'
        if (c.id === 'hopper')
          message =
            c.state.enabled === 'false'
              ? '已锁定'
              : c.stock!.readyAt > tick
                ? '冷却 ' + (c.stock!.readyAt - tick) + ' gt'
                : '漏斗检查'
        const f = c.stock?.furnace
        if (f) message = '烧炼 ' + f.progress + ' / ' + f.duration + ' · 燃料剩余 ' + f.burn + ' gt'
        else if (c.stock?.crafter) message = '合成动画剩余 ' + c.stock.crafter.remaining + ' gt'
        this.micro.block(i, 'ticker', message)
      }
      if (c.id === 'daylight_detector') {
        if (tick % 20 === 0) this.port.daylight?.(i)
        continue
      }
      const s = c.stock!
      if (s.player) {
        this.tickPlayer(i)
        continue
      }
      if (s.furnace) {
        this.smelt(i)
        continue
      }
      if (s.crafter) {
        if (s.crafter.remaining && !--s.crafter.remaining && c.state.crafting === 'true') {
          this.port.crafting(i, false)
          this.port.flush()
        }
        continue
      }
      if (c.state.enabled === 'false' || s.readyAt > tick) continue
      let moved = false
      if (s.items.length) {
        const d = this.port.facing[i]
        const sink = this.port.near(i, d)
        const target =
          carts.size && !this.container(sink)
            ? carts.get(positionKey(...shift(c.pos, d)))
            : undefined
        moved = this.transfer(i, target ?? sink, d)
      }
      if (this.full[i] && !moved) continue
      const source = this.port.near(i, 4)
      const container = this.container(source)
      const cart =
        carts.size && !container
          ? carts.get(positionKey(c.pos[0], c.pos[1] + 1, c.pos[2]))
          : undefined
      if (container) {
        if (
          this.composter(source) ||
          cells[source].stock?.items.length ||
          cells[source].stock?.pair !== undefined
        )
          moved = this.transfer(source, i, 5) || moved
      } else if (cart) {
        moved = this.transfer(cart, i, 5) || moved
      } else if (world && loose.has(i) && !world.blocksHopper(this.port.near(i, 4))) {
        for (const id of loose.get(i)!) {
          const item = world.item(id)
          if (!item) continue
          const n = this.insert(i, item, item.count)
          if (!n) continue
          world.replace(id, n === item.count ? undefined : withCount(item, item.count - n))
          this.totals.collected += n
          this.changed(i, '吸入 ' + n + ' × ' + simple(item.id))
          this.port.flush()
          if (n === item.count) {
            moved = true
            break
          }
        }
      }
      if (moved) {
        s.readyAt = tick + 8
        this.dirty.add(i)
      }
    }
  }
  changes() {
    const updates: InventoryDelta[] = []
    for (const index of this.paused) {
      if (this.dirty.has(index)) continue
      const c = this.port.cells[index]
      updates.push({
        index,
        items: c.stock!.items.slice(),
        readyAt: c.stock!.readyAt,
        signal: c.analog!,
        cooldownOnly: true,
      })
    }
    this.paused.clear()
    for (const index of this.dirty) {
      const c = this.port.cells[index],
        s = c.stock!
      updates.push({ index, items: s.items.slice(), signal: c.analog!, readyAt: s.readyAt })
    }
    this.dirty.clear()
    return updates
  }
}
