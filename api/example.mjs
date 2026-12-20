import { Lens } from './lens.mjs'

// Run from the extracted ZIP. Both lamps are lit, but only B lost its inputs.
const session = await Lens.open(new URL('./ProbeHandoff.lens', import.meta.url))
for (const lamp of session.probes) {
  const checks = lamp.inputs(1)
  console.log(lamp.pos.join(','), 'gt 1', checks.map((e) => e.inputs.length).join(' → '))
  const gap = checks.find((e) => !e.inputs.length)
  if (gap) {
    const path = lamp.traceCause(gap.tick, gap.order)
    if (!path) throw Error('缺少断电事件')
    console.log('断电检查的触发路径', path.steps.map((e) => e.id + ' #' + e.order).join(' ← '))
  }
}

const lamp = session.at(1, 1, 3)
const lever = session.at(2, 1, 3)
if (!lamp || !lever) throw Error('没有找到示例中的灯和拉杆')
const baseline = session.snapshot()
for (const delay of [0, 1, 2, 3, 4, 5]) {
  session.restore(baseline)
  lever.toggle()
  const off = session.runUntil(() => lamp.power === 0, delay)
  console.log('等待', delay, 'gt', off ? '灯已熄灭' : '灯仍然亮着')
}
session.restore(baseline)
