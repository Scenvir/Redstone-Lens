import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const names = { fastest: '最快复位', tolerant: '容差验证', failure: '失败现场' }
export async function writeDoorReport(report, folder) {
  const files = []
  for (const name of Object.keys(names))
    if (report[name]) files.push([name + '.lens', await report.replay(name)])
  const cols = [
    'width',
    'status',
    'reached',
    'hold',
    'period',
    'cycle',
    'failedAt',
    'blocked',
    'pending',
  ]
  files.push([
    'trials.csv',
    [cols.join(','), ...report.trials.map((t) => cols.map((k) => t[k] ?? '').join(','))].join(
      '\r\n',
    ),
  ])
  files.push(['report.json', JSON.stringify(report, null, 2)])
  files.push(['index.html', page(report)])
  await mkdir(folder)
  for (const [name, bytes] of files) await writeFile(join(folder, name), bytes, { flag: 'wx' })
}

function page(report) {
  const { config: c, fastest, tolerant, initialBlocked, total, trials } = report
  const target = initialBlocked ? '全开' : '全闭'
  const width = (r) => (r.width === null ? '调音一次' : '脉宽 ' + r.width + ' gt')
  const links = Object.keys(names)
    .filter((k) => report[k])
    .map(
      (k) => '<a download href="' + k + '.lens">' + names[k] + ' · ' + width(report[k]) + ' ↓</a>',
    )
    .join('')
  const data = JSON.stringify(trials).replaceAll('<', '\\u003c')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>活塞门实验 · Redstone Lens</title>
<style>
*{box-sizing:border-box}
body{max-width:1000px;margin:auto;background:#10171f;color:#eaf2fe;font:16px/1.6 system-ui,sans-serif;padding:32px 5% 48px}
header{display:flex;justify-content:space-between;border-bottom:1px solid #394651;padding-bottom:14px;color:#c5d3e0}
strong{color:#8bdec9} h1{font-size:clamp(26px,4vw,36px);margin:22px 0 0}h2{font-size:19px;margin:26px 0 8px}
p{color:#bacbd9;margin:6px 0} section{margin:18px 0;display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr))}
article,aside{background:#1b2733;padding:14px 18px;border-radius:10px}
b{display:block;font-size:26px;font-variant-numeric:tabular-nums;color:white}
#grid{display:flex;flex-wrap:wrap;gap:7px;margin:14px 0 20px}
button{cursor:pointer;border:0;border-radius:5px;min-width:42px;padding:10px 7px;font:bold 15px monospace;background:#8bdec9;color:#102620}
.bad{background:#f0a28d;color:#471906}
button[aria-pressed=true],button:hover{outline:2px solid white;outline-offset:2px}
nav{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}
a{color:#b5d9ff;padding:6px 10px;border:1px solid #435a6f;border-radius:6px;text-decoration:none} a:hover{background:#263b50}
small{color:#bacbd9}#descr{overflow-wrap:anywhere}#title{font-size:19px}
</style></head><body>
<header><strong>REDSTONE LENS</strong><span>活塞门实验 · v${report.version}</span></header>
<h1>${initialBlocked ? '开门后关回' : '关门后重开'} · ${total} 格门洞</h1>
<p>输入 (${c.input}) · 世界原点 (${report.origin}) · 第 ${report.start} gt 开始</p>
<p>${{ lever: '拨动拉杆两次', note: '音符盒调音', pulse: '测试脉冲' }[c.drive]}，连续 ${c.cycles} 轮，每轮须${target}至少 ${c.minHold} gt，并在 ${c.maxPeriod} gt 内停稳复位。</p>
<section><article>通过设置<b>${trials.filter((t) => t.ok).length} / ${trials.length}</b>${c.widths ? '脉宽 ' + c.widths.join('–') + ' gt' : '单次触发'}</article>
<article>最快完整周期<b>${fastest ? fastest.period + ' gt' : '未找到'}</b>${fastest ? width(fastest) + ' · ' + fastest.reached + ' gt ' + target : '请检查初态与输入'}</article>
${c.widths ? '<article>脉宽容差 ±1 gt<b>' + (tolerant ? tolerant.period + ' gt' : '未找到') + '</b>' + (tolerant ? width(tolerant) + ' ± 1 gt' : '需相邻三档均通过') + '</article>' : ''}</section>
<h2>${c.widths ? '逐档结果 · 点击脉宽查看详情' : '触发结果'}</h2>
<p><strong>绿色通过</strong>　<span style="color:#f0a28d">橙色失败</span>　数字单位为 gt</p>
<div id="grid"></div>
<aside aria-live="polite"><b id="title"></b><p id="descr"></p></aside>
<h2>复现实验</h2>
<nav>${links}<a download href="trials.csv">逐档 CSV ↓</a><a download href="report.json">完整 JSON ↓</a></nav>
<small>把 .lens 拖入 Lens，在「波形 → 探针历史」查看输入和活塞动作。回放内含原投影，请注意分享范围。</small>
<p>门洞 (${c.from}) 至 (${c.to})，沿 ${'XYZ'[c.axis]} 轴逐列检查。活塞移动中不计入保持时间。复位时比较方块、读数和可模拟库存，并要求待执行数为零。未知库存 ${report.unknownInventories}，排除库存 ${report.excludedInventories}。</p>
<script>
const rows=${data}
const grid=document.getElementById('grid')
const reasons={pass:'通过',missed:'未达到${target}',brief:'保持时间不足',timeout:'超过周期上限',changed:'未恢复初态'}
const fields={block:'方块或位置',signal:'信号',state:'方块属性',inventory:'库存'}
function show(i){
  const t=rows[i]
  Array.from(grid.children).forEach((button,k)=>button.setAttribute('aria-pressed',i===k))
  document.getElementById('title').textContent=(t.width===null?'调音':t.width+' gt')+' · '+reasons[t.status]
  const d=t.difference
  const lines=[t.reached?'第 '+t.reached+' gt 首次${target}，连续保持 '+t.hold+' gt':'未观测到停稳的目标状态']
  if(t.ok)lines.push('完整周期 '+t.period+' gt，连续 ${c.cycles} 轮通过')
  else{
    lines.push('第 '+t.cycle+' 轮结束于 '+t.failedAt+' gt，门洞仍占用 '+t.blocked+'/${total} 格，待执行 '+t.pending+' 项')
    if(d)lines.push('首个复位差异为'+fields[d.field]+' · '+d.id+' ('+d.from+') → ('+d.to+')')
  }
  document.getElementById('descr').textContent=lines.join('。')+'。'
}
rows.forEach((row,i)=>{
  const b=document.createElement('button')
  b.textContent=row.width??'调音'
  b.title=reasons[row.status]
  b.setAttribute('aria-label',b.textContent+' '+b.title)
  if(!row.ok)b.className='bad'
  b.onclick=()=>show(i)
  grid.append(b)
})
show(${Math.max(0, trials.indexOf(report.failure ?? fastest))})
</script></body></html>`
}
