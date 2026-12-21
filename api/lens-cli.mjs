#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { writeFile } from 'node:fs/promises'
import { Lens } from './lens.mjs'
import { writeDoorReport } from './door-report.mjs'

const help = `Redstone Lens ${Lens.version} · Node.js 24
node lens-cli.mjs 文件.lens [选项]
node lens-cli.mjs 文件.litematic --at 1,1,0 --pulse 2 --step 10 --history

--tick N       打开到第 N gt，默认按回放保存刻
--origin X,Y,Z  设置世界原点
--seed N        指定模拟种子，0 到 4294967295
--explosions    开启 TNT 爆炸破坏
--no-drops      破坏不生成掉落物，含容器库存
--water-flow    开启动态水流
--at X,Y,Z      按投影坐标选中元件，移动后仍跟随该元件
--toggle | --pulse N | --level N | --cycle   在起始刻末操作所选元件
--step N        操作后再推进 N gt
--probe         给所选元件加探针
--history       所选元件的刻内记录、供电与周期
--csv           所选元件的历史事件表
--find ID       查找该种方块
--entities      输出当前参与模拟的实体、位置、速度与物品
--micro N       输出第 N gt 微时序
--trace N,K     从第 N gt 的第 K 个深度微时序事件追溯
--pending       查看方块与流体计划刻
--save 文件.lens    另存回放，已有文件不会被覆盖
--door X,Y,Z:X,Y,Z  扫描门洞两角，--at 指定输入
--axis x|y|z    门洞贯穿方向，单层可省略
--drive lever|pulse|note  两次拨杆、测试脉冲或一次调音，默认按输入推断
--widths 0,40   扫描脉宽，含两端，音符盒无需设置
--cycles 10     连续验证轮数（至少 3）
--limit 120     每轮最多等待的 gt
--hold 1        至少连续多少 gt 完成目标
--out 新目录     导出交互报告、JSON、CSV 和代表性 .lens
--version       显示版本

默认输出 JSON。查询选项一次选一种。负坐标请写成 --at=-1,2,3。`
const flag = { type: 'boolean' }
const field = { type: 'string' }
function number(text) {
  if (!/^-?\d+$/.test(text) || !Number.isSafeInteger(Number(text)))
    throw Error('需要整数，收到 ' + text)
  return Number(text)
}
function tuple(text, size = 3) {
  const values = text.split(',').map(number)
  if (values.length !== size) throw Error('需要 ' + size + ' 个逗号分隔的整数')
  return values
}
function csv(result) {
  const rows = result.rows.map(({ event: e, output }) => [
    e.tick,
    e.order,
    e.phase,
    e.kind,
    output,
    e.inputs?.length ?? '',
    e.detail,
  ])
  const quote = (v) => '"' + String(v).replaceAll('"', '""') + '"'
  return [
    'gt,order,phase,kind,output,inputs,detail',
    ...rows.map((row) => row.map(quote).join(',')),
  ].join('\r\n')
}
async function main() {
  const { values: v, positionals: files } = parseArgs({
    allowPositionals: true,
    options: {
      help: { ...flag, short: 'h' },
      version: flag,
      tick: field,
      origin: field,
      seed: field,
      explosions: flag,
      'no-drops': flag,
      'water-flow': flag,
      at: field,
      toggle: flag,
      cycle: flag,
      pulse: field,
      level: field,
      step: field,
      probe: flag,
      find: field,
      entities: flag,
      history: flag,
      csv: flag,
      micro: field,
      trace: field,
      pending: flag,
      save: field,
      door: field,
      axis: field,
      drive: field,
      widths: field,
      cycles: field,
      limit: field,
      hold: field,
      out: field,
    },
  })
  if (v.help) return console.log(help)
  if (v.version) return console.log(Lens.version)
  if (files.length !== 1) throw Error('请指定一个 .litematic 或 .lens 文件，使用 --help 查看用法')
  const supplied = (key) => v[key] !== undefined
  const controls = ['toggle', 'cycle', 'pulse', 'level'].filter(supplied)
  const queries = ['find', 'entities', 'history', 'csv', 'micro', 'trace', 'pending'].filter(
    supplied,
  )
  if (controls.length > 1 || queries.length > 1) throw Error('最多指定一个操作和一个查询')
  if ((controls.length || v.history || v.csv || v.probe) && !supplied('at'))
    throw Error('请用 --at X,Y,Z 指定元件')
  const session = await Lens.open(files[0], {
    tick: supplied('tick') ? number(v.tick) : undefined,
    origin: supplied('origin') ? tuple(v.origin) : undefined,
    seed: supplied('seed') ? number(v.seed) : undefined,
    explosions: v.explosions,
    noDrops: v['no-drops'],
    waterFlow: v['water-flow'],
  })
  const block = supplied('at') ? session.at(...tuple(v.at)) : undefined
  if (supplied('at') && !block) throw Error('指定位置没有方块')
  if (supplied('door')) {
    if (!block) throw Error('请用 --at 指定活塞门输入')
    if (controls.length || queries.length || v.probe || supplied('step') || supplied('save'))
      throw Error('扫描门洞时不能同时操作、查询或保存主模拟')
    const corners = v.door.split(':')
    if (corners.length !== 2) throw Error('门洞格式为 X,Y,Z:X,Y,Z')
    const report = session.scanDoor({
      input: block.pos,
      from: tuple(corners[0]),
      to: tuple(corners[1]),
      axis: supplied('axis') ? ['x', 'y', 'z'].indexOf(v.axis) : undefined,
      drive: v.drive,
      widths: supplied('widths') ? tuple(v.widths, 2) : undefined,
      cycles: supplied('cycles') ? number(v.cycles) : undefined,
      maxPeriod: supplied('limit') ? number(v.limit) : undefined,
      minHold: supplied('hold') ? number(v.hold) : undefined,
    })
    if (supplied('out')) await writeDoorReport(report, v.out)
    console.log(JSON.stringify(report, null, 2))
    return
  }
  if (['axis', 'drive', 'widths', 'cycles', 'limit', 'hold', 'out'].some(supplied))
    throw Error('请同时指定 --door')
  if (v.probe) session.probe(block)
  const action = controls[0]
  if (action) block.input(action, v[action] === true ? 0 : number(v[action]))
  if (supplied('step')) session.step(number(v.step))
  let result
  switch (queries[0]) {
    case 'find':
      result = session.find(v.find).map((b) => b.read())
      break
    case 'entities':
      result = session.entities()
      break
    case 'micro':
      result = session.micro(number(v.micro))
      break
    case 'trace':
      result = session.trace(...tuple(v.trace, 2))
      break
    case 'pending':
      result = session.scheduledTicks()
      break
    case 'history':
      result = block.history()
      break
    case 'csv':
      result = csv(block.history())
      break
    default:
      result = block ? { tick: session.tick, ...block.read() } : session.info()
  }
  if (supplied('save')) {
    if (!/\.lens$/i.test(v.save)) throw Error('保存路径须以 .lens 结尾')
    await writeFile(v.save, await session.serialize(), { flag: 'wx' })
  }
  console.log(v.csv ? result : JSON.stringify(result, null, 2))
}
main().catch((error) => {
  console.error('Lens · ' + error.message)
  process.exitCode = 1
})
