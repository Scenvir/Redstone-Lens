import { isDeepStrictEqual } from 'node:util'
import { historyLimit, isPulseInput, maxProbes } from '../src/circuit.ts'

function integer(n, name, min, max) {
  if (!Number.isSafeInteger(n) || n < min || n > max)
    throw RangeError(name + ' 需要 ' + min + ' 至 ' + max + ' 之间的整数')
  return n
}
function point(p) {
  if (!Array.isArray(p) || p.length !== 3) throw TypeError('需要三个整数坐标')
  return Array.from(p, (x) => integer(x, '坐标', -2147483648, 2147483647))
}

// Each ray through the doorway is blocked at most once, even on a thick door.
function aperture(from, to, axis) {
  const low = from.map((n, i) => Math.min(n, to[i]))
  const size = from.map((n, i) => Math.abs(n - to[i]) + 1)
  if (size.every((n) => n > 1) && axis === undefined) throw Error('有厚度的门洞需指定贯穿轴 axis')
  const depth = integer(axis ?? size.indexOf(1), '贯穿轴', 0, 2)
  if (size[0] * size[1] * size[2] > 200000) throw RangeError('门洞选区最多 20 万格')
  const u = (depth + 1) % 3,
    v = (depth + 2) % 3
  const total = size[u] * size[v]
  function measure(sim) {
    let blocked = 0
    const pos = low.slice()
    for (let i = 0; i < size[u]; i++)
      for (let j = 0; j < size[v]; j++) {
        pos[u] = low[u] + i
        pos[v] = low[v] + j
        for (let k = 0; k < size[depth]; k++) {
          pos[depth] = low[depth] + k
          if (sim.blockIndex(pos) >= 0) {
            blocked++
            break
          }
        }
      }
    return blocked
  }
  return { measure, total, depth }
}

// Check the complete machine, including inventories outside the doorway.
// Tuning the input note is the single permitted persistent state change.
function difference(base, run, note) {
  for (let i = 0; i < base.cells.length; i++) {
    const a = base.cells[i],
      b = run.cells[i]
    if (a.hidden && b.hidden) continue
    const issue = (field) => ({ field, index: i, id: a.id, from: [...a.pos], to: [...b.pos] })
    if (!!a.hidden !== !!b.hidden || a.id !== b.id || a.pos.some((n, k) => n !== b.pos[k]))
      return issue('block')
    if (
      base.power[i] !== run.power[i] ||
      a.analog !== b.analog ||
      !!base.bud.get(i)?.waiting !== !!run.bud.get(i)?.waiting
    )
      return issue('signal')
    const props = (state) => (i === note ? { ...state, note: 'input' } : state)
    if (!isDeepStrictEqual(props(a.state), props(b.state))) return issue('state')
    if (a.stock || b.stock) {
      const stock = (c, tick) =>
        c.stock && { ...c.stock, readyAt: Math.max(0, c.stock.readyAt - tick) }
      if (!isDeepStrictEqual(stock(a, base.tick), stock(b, run.tick))) return issue('inventory')
    }
  }
}

function driveMode(sim, index, mode) {
  const kind = sim.kind[index]
  if (!sim.canOperate(index)) throw Error('输入位置没有可操作的方块')
  const drive = mode ?? (kind === 'note' ? 'note' : kind === 'lever' ? 'lever' : 'pulse')
  if (drive === 'note' && kind === 'note') return drive
  if (drive === 'lever' && kind === 'lever') return drive
  if (drive === 'pulse' && isPulseInput(kind) && !sim.power[index]) return drive
  throw Error('需要拉杆、音符盒或初始未通电的脉冲输入')
}

export function scanDoor(base, options, fork, save, watch, info) {
  const input = point(options.input),
    from = point(options.from),
    to = point(options.to)
  const index = base.blockIndex(input)
  const drive = driveMode(base, index, options.drive)
  const note = drive === 'note'
  const widths = options.widths ?? [0, 40]
  if (note && options.widths !== undefined) throw Error('音符盒只需触发一次，无需脉宽')
  if (!Array.isArray(widths) || widths.length !== 2) throw Error('脉宽范围需要两个端点')
  const lo = integer(widths[0], '最小脉宽', 0, 1200)
  const hi = integer(widths[1], '最大脉宽', lo, 1200)
  const cycles = integer(options.cycles ?? 10, '轮数', 3, 1000)
  const limit = integer(options.maxPeriod ?? 120, '周期上限', 1, 1000000)
  const minHold = integer(options.minHold ?? 1, '最短保持时间', 1, limit)
  if (!Number.isSafeInteger(base.tick + cycles * limit)) throw RangeError('时间轴超出范围')
  const { measure, total, depth } = aperture(from, to, options.axis)
  if (base.pending) throw Error('起点仍有计划刻或活塞动作，请先步进至静止')
  const initial = measure(base)
  if (initial !== 0 && initial !== total) throw Error('起点门洞需全开或全闭，请检查选区')
  const target = total - initial
  const config = {
    input,
    from,
    to,
    axis: depth,
    drive,
    cycles,
    maxPeriod: limit,
    minHold,
    widths: note ? null : [lo, hi],
  }
  const start = base.tick
  // Pure redstone has no more writers once both queues and all piston
  // actions drain. Entity/transport and daylight tickers can still run.
  const passive =
    !info.daylight && !info.entities && !base.cells.some((c) => c.stock || c.id === 'tnt')

  // Select input and piston probes on exported branches only.
  function addProbe(i) {
    if (watch.length >= maxProbes || watch.some((p) => p.index === i)) return
    let slot = 0
    while (watch.some((p) => p.slot === slot)) slot++
    watch.push({ slot, index: i, target: 15, trigger: 'off' })
  }
  addProbe(index)
  for (let i = 0; i < base.cells.length && watch.length < maxProbes; i++)
    if (base.kind[i] === 'piston') addProbe(i)
  watch.sort((a, b) => a.slot - b.slot)

  // Require a real visit to the opposite state before testing the reset.
  // A pass at period P is checked by actually running continuous cycles.
  function run(sequence, fixed) {
    const sim = fork()
    const actions = []
    function operate(value) {
      const control = drive === 'pulse' ? 'pulse' : 'toggle'
      sim.input(index, control, value)
      actions.push({ type: 'input', tick: sim.tick, index, control, value })
    }
    let period = fixed,
      firstTarget,
      shortest = Infinity
    for (let cycle = 0; cycle < cycles; cycle++) {
      const width = sequence[cycle % sequence.length]
      const bound = period ?? limit
      let streak = 0,
        hold = 0,
        reached,
        best = initial,
        blocked = initial
      operate(drive === 'pulse' ? width : 0)
      if (drive === 'lever' && width === 0) operate(0)
      let reset
      for (let dt = 1; dt <= bound; dt++) {
        sim.step()
        if (sim.movingPistons) streak = 0
        else {
          blocked = measure(sim)
          best = initial === 0 ? Math.max(best, blocked) : Math.min(best, blocked)
          streak = blocked === target ? streak + 1 : 0
          if (streak) reached ??= dt
          hold = Math.max(hold, streak)
        }
        // A lever is released between ticks. A test pulse releases during NTE.
        if (drive === 'lever' && dt === width) {
          if (!sim.canOperate(index)) throw Error('复位输入时拉杆不可用')
          operate(0)
        }
        if (sim.pending || dt < (width ?? 0)) continue
        if (hold >= minHold && blocked === initial && (period === undefined || dt === period)) {
          if (!difference(base, sim, note ? index : -1)) {
            reset = dt
            break
          }
        }
        if (passive && period === undefined && blocked !== target) break
      }
      if (!reset) {
        const status =
          hold === 0
            ? 'missed'
            : hold < minHold
              ? 'brief'
              : sim.pending || bound < (width ?? 0)
                ? 'timeout'
                : 'changed'
        return {
          summary: {
            width,
            ok: false,
            status,
            cycle: cycle + 1,
            reached,
            hold,
            best,
            blocked: measure(sim),
            pending: sim.pending,
            failedAt: sim.tick,
            difference: difference(base, sim, note ? index : -1),
          },
          actions,
          tick: sim.tick,
          focus: sim.tick,
        }
      }
      period ??= reset
      firstTarget ??= reached
      shortest = Math.min(shortest, hold)
    }
    return {
      summary: {
        width: sequence[0],
        ok: true,
        status: 'pass',
        period,
        reached: firstTarget,
        hold: shortest,
      },
      actions,
      tick: sim.tick,
      focus: sim.tick - period + firstTarget,
    }
  }

  const trials = []
  let fastest, failure, tolerant, firstGap
  const range = note ? [null] : Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)
  for (const width of range) {
    const trial = run([width])
    const row = trial.summary
    trials.push(row)
    if (row.ok) {
      if (!fastest || row.period < fastest.summary.period) fastest = trial
    } else {
      if (fastest) firstGap ??= trial
      if (!failure || (!failure.summary.reached && row.reached)) failure = trial
    }
  }
  failure = firstGap ?? failure
  // Non-monotone response is common. Check both neighbors at one shared
  // period, then drive the same machine with a mixed sequence of widths.
  const candidates = []
  for (let i = 1; i < trials.length - 1; i++) {
    const group = trials.slice(i - 1, i + 2)
    if (group.every((row) => row.ok))
      candidates.push({
        width: trials[i].width,
        period: Math.max(...group.map((row) => row.period)),
      })
  }
  for (const { width, period } of candidates.sort((a, b) => a.period - b.period)) {
    const sequence = [
      width,
      width - 1,
      width + 1,
      width + 1,
      width - 1,
      width,
      width + 1,
      width,
      width - 1,
      width,
    ]
    if (![width - 1, width, width + 1].every((w) => run([w], period).summary.ok)) continue
    const mixed = run(sequence, period)
    if (!mixed.summary.ok) continue
    tolerant = mixed
    tolerant.summary.sequence = Array.from(
      { length: cycles },
      (_, i) => sequence[i % sequence.length],
    )
    break
  }
  const examples = new Map([
    ['fastest', fastest],
    ['tolerant', tolerant],
    ['failure', failure],
  ])
  return {
    config,
    origin: info.origin,
    start,
    total,
    initialBlocked: initial,
    version: info.version,
    dataVersion: info.dataVersion,
    unknownInventories: info.unknownInventories,
    excludedInventories: info.excludedInventories,
    trials,
    fastest: fastest?.summary,
    tolerant: tolerant?.summary,
    failure: failure?.summary,
    async replay(name) {
      const example = examples.get(name)
      if (!example) throw Error('没有对应的实验回放')
      const { tick, actions, focus } = example
      return save(tick, actions, Math.max(tick - historyLimit + 1, focus))
    },
  }
}
