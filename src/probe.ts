import type { ProbeEvent, Supply, MicroResult } from './micro.ts'

export type ProbeHistory = NonNullable<MicroResult['probe']>
type Pulse = { rise: number; width: number }
type Rhythm = { period: number; width: number; cycles: number; duty: number }

function channel(s: Supply) {
  return [s.pos, s.via, s.role, s.qc].join('|')
}

// Separate the inspected input set from the output. A lamp can keep its
// signal through a brief loss of power, and a locked repeater ignores its rear.
export function analyzeProbe(history: ProbeHistory) {
  const pulses: Pulse[] = []
  const rows: { event: ProbeEvent; output: number; removed: Supply[]; changed: boolean }[] = []
  let previous: Supply[] | undefined
  let rise: number | undefined
  let output = history.initial
  for (const event of history.events) {
    const { before, after, inputs, tick } = event
    let removed: Supply[] = []
    let changed = false
    if (inputs) {
      const was = previous
      if (was) {
        removed = was.filter((p) => !inputs.some((s) => channel(s) === channel(p)))
        changed =
          !!removed.length ||
          inputs.some((s) => !was.some((p) => channel(p) === channel(s) && p.level === s.level))
      }
      previous = inputs
    }
    if (before !== undefined && after !== undefined) {
      if (!before && after) rise = tick
      if (before && !after && rise !== undefined) {
        pulses.push({ rise, width: tick - rise })
        rise = undefined
      }
      output = after
    }
    rows.push({ event, output, removed, changed })
  }
  // Require at least three complete, consecutive high/low cycles. Never
  // infer the period from a partial pulse at either edge of the window.
  let rhythm: Rhythm | undefined
  let next = rise
  for (let i = pulses.length - 1; i >= 0; i--) {
    const pulse = pulses[i]
    if (next !== undefined) {
      const period = next - pulse.rise
      if (period <= pulse.width || pulse.width <= 0) break
      if (!rhythm) rhythm = { period, width: pulse.width, cycles: 1, duty: pulse.width / period }
      else if (rhythm.period === period && rhythm.width === pulse.width) rhythm.cycles++
      else break
    }
    next = pulse.rise
  }
  return { rows, pulses, rhythm: rhythm && rhythm.cycles >= 3 ? rhythm : undefined }
}
