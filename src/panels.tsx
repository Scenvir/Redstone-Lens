import { useState, useEffect, type ReactNode } from 'react'
import { simple, type Part, type Scene, type Item, type Vec } from './litematic'
import {
  type Network,
  measure,
  nested,
  faceName,
  output,
  equipment,
  routes,
  capacity,
} from './inspection'
import type { Filters } from './mesh'
import { xyzText } from './models'
type Change = (patch: Partial<Filters>) => void
type Describe = { label: (id: string) => string; glyph: (id: string) => ReactNode }
const axes = ['X', 'Y', 'Z']
export function atLayer(f: Filters, k: 'lo' | 'hi', value: number, single = f.single) {
  const a = f.axis,
    lo = [...f.lo] as Vec,
    hi = [...f.hi] as Vec
  if (single) {
    lo[a] = hi[a] = value
  } else if (k === 'lo') {
    lo[a] = Math.min(hi[a], value)
  } else hi[a] = Math.max(lo[a], value)
  return { lo, hi, single }
}
function Num({
  value,
  onValue,
  min,
  max,
  name,
}: {
  value: number
  onValue: (n: number) => void
  min: number
  max: number
  name: string
}) {
  const [draft, set] = useState(String(value))
  useEffect(() => set(String(value)), [value])
  return (
    <input
      type="number"
      min={min}
      max={max}
      value={draft}
      aria-label={name}
      step={1}
      onChange={(e) => set(e.target.value)}
      onBlur={() => {
        const n = draft === '' ? value : Math.min(max, Math.max(min, Math.trunc(+draft)))
        set(String(n))
        onValue(n)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          set(String(value))
          e.stopPropagation()
        }
      }}
    />
  )
}
export function Slices({ f, patch, data, sel }: { f: Filters; patch: Change; data: Scene; sel?: Part }) {
  const a = f.axis,
    min = data.min[a],
    max = data.max[a]
  const set = (key: 'lo' | 'hi', n: number) => patch(atLayer(f, key, n))
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        (e.target as HTMLElement)?.closest('input,select,textarea,button') ||
        !['ArrowUp', 'ArrowDown'].includes(e.key)
      )
        return
      e.preventDefault()
      const n =
        (f.single ? f.lo[a] : e.key === 'ArrowUp' ? f.hi[a] : f.lo[a]) + (e.key === 'ArrowUp' ? 1 : -1)
      patch(atLayer(f, 'lo', Math.min(max, Math.max(min, n)), true))
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [f, min, max])
  return (
    <div className="layers">
      <div className="axis">
        {axes.map((v, i) => (
          <button
            key={v}
            title={v + ' 轴剖切'}
            aria-pressed={a === i}
            onClick={() => patch({ axis: i as 0 | 1 | 2, single: f.lo[i] === f.hi[i] })}
          >
            {v}
          </button>
        ))}
      </div>
      {(['lo', 'hi'] as const).map((k, i) => {
        const name = i ? '上限' : '下限'
        return (
          <div key={k} className="limit">
            <span>{name}</span>
            <input
              type="range"
              aria-label={name}
              min={min}
              max={max}
              value={f[k][a]}
              onChange={(e) => set(k, +e.target.value)}
            />
            <Num
              key={a + name}
              min={!f.single && i ? f.lo[a] : min}
              max={!f.single && !i ? f.hi[a] : max}
              value={f[k][a]}
              name={name + '数值'}
              onValue={(n) => set(k, n)}
            />
          </div>
        )
      })}
      <button
        aria-pressed={f.single}
        title="单层查看，方向键上下换层"
        onClick={() => {
          if (f.single) {
            const hi = [...f.hi] as Vec,
              lo = [...f.lo] as Vec
            hi[a] = max
            lo[a] = min
            patch({ hi, lo, single: false })
          } else patch(atLayer(f, 'lo', sel ? Math.floor(sel.pos[a]) : f.lo[a], true))
        }}
      >
        单层
      </button>
      <button
        title="重置三个轴的范围"
        onClick={() => patch({ lo: data.min, hi: data.max, single: false })}
      >
        全部
      </button>
    </div>
  )
}
export function Tools({
  f,
  patch,
  goods,
  label,
}: {
  f: Filters
  patch: Change
  goods: [string, number][]
  label: Describe['label']
}) {
  const toggle = (key: keyof Filters, text: string) => (
    <button
      className="toggle"
      key={key}
      aria-pressed={!!f[key]}
      onClick={() =>
        patch({
          [key]: !f[key],
          ...(['motion', 'arrows', 'xray', 'boxes', 'invisible'].includes(key)
            ? { entities: true }
            : {}),
        })
      }
    >
      {text}
      <span className="switch" />
    </button>
  )
  return (
    <>
      <h3>填充物</h3>
      {toggle('inventory', '容器物品图标')}
      {toggle('quantities', '图标数量')}
      {toggle('signal', '容器信号强度')}
      <select
        aria-label="按物品筛选"
        value={f.fillId}
        onChange={(e) => patch({ fillId: e.target.value, inventory: true })}
      >
        <option value="">全部物品</option>
        {goods.map(([id, n]) => (
          <option key={id} value={id}>
            {label(id)} × {n}
          </option>
        ))}
      </select>
      <label className="strength">
        背景方块不透明度{' '}
        <input
          type="range"
          aria-label="背景方块不透明度"
          min={0}
          max={65}
          value={Math.round(f.opacity * 100)}
          onChange={(e) =>
            patch({ opacity: +e.target.value / 100, ...(!f.xray && !f.path ? { inventory: true } : {}) })
          }
        />
        {Math.round(f.opacity * 100)}%
      </label>
      <p>□ 为空槽，? 表示库存未记录。多种物品分格显示，超过四种时右下角标记其余种类数。</p>
      <h3>工程图层</h3>
      {toggle('logic', '中继器档位、锁定与比较器模式')}
      {toggle('power', '红石粉强度与堆肥桶等级')}
      {toggle('flow', '漏斗、投掷器与发射器方向')}
      {toggle('machinery', '侦测器输出与活塞推动方向')}
      <p>箭头标示输出方向，L 表示锁定。比较器显示 − 或 ≥。信号取自保存时的状态或库存估算。</p>
      <h3>实体</h3>
      {toggle('entities', '显示实体')}
      {toggle('xray', '实体透视')}
      {toggle('invisible', '显示隐形实体')}
      {toggle('boxes', '碰撞范围示意')}
      {toggle('arrows', '水平朝向')}
      {toggle('motion', '运动向量')}
    </>
  )
}
function Contents({ item, label, glyph, depth = 0 }: Describe & { item: Item; depth?: number }) {
  const children = nested(item)
  if (!children.length || depth >= 6) return null
  return (
    <details open>
      <summary>
        槽 {item.slot} · {label(item.id)} 内部物品
      </summary>
      {children.map((ch, i) => (
        <div key={i}>
          <div className="summary">
            {glyph(ch.id)}
            {ch.slot} · {label(ch.id)}
            <b>{ch.count}</b>
          </div>
          <Contents item={ch} label={label} glyph={glyph} depth={depth + 1} />
        </div>
      ))}
    </details>
  )
}
export function Store({
  p,
  net,
  glyph,
  label,
  patch,
  f,
  select,
}: Describe & {
  p: Part
  net: Network
  patch: Change
  f: Filters
  select: (p: Part, focus: boolean) => void
}) {
  const [slot, setSlot] = useState<number>()
  const { items, size, double, linked, disabled, signal, fill, complete } = measure(p, net.pairs.get(p))
  const item = items.find((i) => i.slot === slot),
    k = simple(p.id)
  const columns = size === 9 ? 3 : Math.min(9, size)
  const total = new Map<string, number>()
  for (const it of items) total.set(it.id, (total.get(it.id) ?? 0) + it.count)
  const link = (name: string, group?: Set<Part>) =>
    group?.size ? (
      <>
        <h3>{name}</h3>
        {[...group].map((b, i) => (
          <button className="row" key={i} onClick={() => select(b, true)}>
            {glyph(b.id)}
            {label(b.id)}
            <b>{xyzText(b.pos)}</b>
          </button>
        ))}
      </>
    ) : null
  const isFurnace = ['furnace', 'smoker', 'blast_furnace'].includes(k)
  return (
    <>
      <h3>
        {linked ? '大箱子 · 54 槽' : '容器库存'}
        <b>{complete ? items.reduce((n, i) => n + i.count, 0) + ' 件' : '未完整记录'}</b>
      </h3>
      {!complete && (
        <p>{double && !linked ? '大箱子缺少另一半。' : '投影未记录完整库存。'}无法确认空槽或信号。</p>
      )}
      <div
        className={'slots ' + (isFurnace ? 'furnace' : '')}
        style={{ gridTemplateColumns: 'repeat(' + columns + ',1fr)', maxWidth: columns * 47 }}
      >
        {Array.from({ length: size }, (_, i) => {
          const it = items.find((t) => t.slot === i)
          const hint = disabled.has(i)
            ? '禁用'
            : it
              ? label(it.id) + ' × ' + it.count
              : complete
                ? '空'
                : '未知'
          return (
            <button
              key={i}
              title={'槽 ' + i + ' · ' + hint}
              aria-pressed={slot === i}
              className={disabled.has(i) ? 'disabledSlot' : ''}
              onClick={() => setSlot(i)}
            >
              {it ? (
                <>
                  {glyph(it.id)}
                  <b>{it.count}</b>
                </>
              ) : disabled.has(i) ? (
                '×'
              ) : !complete ? (
                '?'
              ) : isFurnace ? (
                ['输入', '燃料', '输出'][i]
              ) : (
                ''
              )}
            </button>
          )
        })}
      </div>
      {slot !== undefined && (
        <p>
          槽 {slot} ·{' '}
          {item
            ? label(item.id) + ' × ' + item.count + ' / ' + capacity(item)
            : disabled.has(slot)
              ? '禁用'
              : complete
                ? '空'
                : '未知'}
        </p>
      )}
      {item && <Contents item={item} label={label} glyph={glyph} />}
      {[...total].map(([id, n]) => (
        <button
          key={id}
          className="row"
          title="在模型中筛选此物品"
          onClick={() => patch({ fillId: f.fillId === id ? '' : id, inventory: true })}
        >
          {glyph(id)}
          {label(id)}
          <b>{n}</b>
        </button>
      ))}
      <dl>
        <dt>填充率</dt>
        <dd>{complete ? (100 * fill).toFixed(2) + '%' : '—'}</dd>
        <dt>比较器输出（估算）</dt>
        <dd>{signal ?? '未知'}</dd>
      </dl>
      <p>按常用堆叠上限和组件估算，模组物品可能不同。合成器按禁用与非空槽计数。</p>
      {link('可能的上游', net.inputs.get(p))}
      {link('可能的下游', net.outputs.get(p))}
      <button
        className="wide"
        aria-pressed={!!f.path?.has(p)}
        onClick={() => patch({ path: f.path ? undefined : routes(net, p) })}
      >
        {f.path ? '关闭路径高亮' : '高亮上下游路径'}
      </button>
      <p>静态连接只考虑相邻容器、漏斗和投掷器，不判定锁定、物品落点或实际吞吐。</p>
    </>
  )
}
export function Details({ p, label, glyph }: Describe & { p: Part }) {
  const k = simple(p.id),
    n = p.nbt
  if (p.kind === 'block') {
    if (!p.state.facing) return null
    const isOut = ['repeater', 'comparator', 'observer', 'hopper', 'dropper', 'dispenser'].includes(k)
    return (
      <dl>
        <dt>{isOut ? '输出方向' : '朝向'}</dt>
        <dd>{faceName[output(p)] ?? '未知'}</dd>
      </dl>
    )
  }
  const yes = (v: unknown) => (v ? '是' : '否')
  const props: Record<string, string> = {
    '偏航 / 俯仰': (n.Rotation ?? []).map((v: number) => v.toFixed(1) + '°').join(' / ') || '未记录',
    '速度 XYZ': n.Motion ? xyzText(n.Motion) : '未记录',
    受重力影响: yes(!n.NoGravity),
    隐形: yes(n.Invisible),
  }
  if (k === 'armor_stand')
    Object.assign(props, {
      小型: yes(n.Small),
      手臂: yes(n.ShowArms),
      底座: yes(!n.NoBasePlate),
      标记: yes(n.Marker),
    })
  const slots: Record<string, string> = {
    head: '头',
    chest: '胸',
    legs: '腿',
    feet: '脚',
    mainhand: '主手',
    offhand: '副手',
  }
  return (
    <>
      <h3>实体属性</h3>
      <dl>
        {Object.entries(props).map(([a, b]) => (
          <div className="pair" key={a}>
            <dt>{a}</dt>
            <dd>{b}</dd>
          </div>
        ))}
      </dl>
      {Object.entries(equipment(n)).map(
        ([key, i]) =>
          i?.id && (
            <div key={key} className="summary">
              {slots[key] ?? key}
              {glyph(i.id)}
              {label(i.id)}
            </div>
          ),
      )}
      {!!Object.keys(n.Pose ?? {}).length && (
        <details>
          <summary>姿态角度</summary>
          <pre>{JSON.stringify(n.Pose, null, 2)}</pre>
        </details>
      )}
    </>
  )
}
