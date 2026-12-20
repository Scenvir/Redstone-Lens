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
import { defaultTransparency, glassTransparency } from './surfaces'
import type { Filters } from './mesh'
import { xyzText } from './models'
import { chunk, worldPos } from './placement'
import { dustCenters } from './ticks'
type Change = (patch: Partial<Filters>) => void
type Describe = { label: (id: string) => string; glyph: (id: string) => ReactNode }
const axes = ['X', 'Y', 'Z']
const faces = ['东', '西', '南', '北', '上', '下', '自身']

export function Coordinates({ p, origin }: { p: Part; origin: Vec }) {
  const pos = worldPos(p.pos, origin)
  return (
    <dl>
      <dt>投影 XYZ</dt>
      <dd>{xyzText(p.pos)}</dd>
      <dt>世界 XYZ</dt>
      <dd data-world>{xyzText(pos)}</dd>
      <dt>区块 XZ</dt>
      <dd data-chunk>
        {chunk(pos[0])}, {chunk(pos[2])}
      </dd>
      <dt>区域</dt>
      <dd>{p.region}</dd>
      {p.id === 'minecraft:redstone_wire' && (
        <>
          <dt title="信号强度变化时，依次以这些位置为中心通知六面">更新中心</dt>
          <dd data-centers>
            {dustCenters(p.pos, origin)
              .map((i) => faces[i])
              .join(' → ')}
          </dd>
        </>
      )}
    </dl>
  )
}
export function WorldOrigin({
  origin,
  active,
  apply,
}: {
  origin: Vec
  active: boolean
  apply: (origin: Vec) => void
}) {
  const [draft, setDraft] = useState(origin.map(String))
  useEffect(() => setDraft(origin.map(String)), [origin])
  const next = draft.map(Number) as Vec
  const valid = draft.every(
    (v, i) =>
      v !== '' && Number.isInteger(next[i]) && next[i] >= -2147483648 && next[i] <= 2147483647,
  )
  const changed = next.some((v, i) => origin[i] !== v)
  const fields = (
    <div className="originFields">
      <div className="originAxes">
        {axes.map((axis, i) => (
          <label key={axis}>
            {axis}
            <input
              type="number"
              step="1"
              aria-label={'世界原点 ' + axis}
              value={draft[i]}
              onChange={(e) => {
                const values = draft.slice()
                values[i] = e.target.value
                setDraft(values)
              }}
              onBlur={() => {
                if (active) return
                if (valid && changed) apply(next)
                else setDraft(origin.map(String))
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  setDraft(origin.map(String))
                } else if (e.key === 'Enter' && !active) e.currentTarget.blur()
              }}
            />
          </label>
        ))}
      </div>
      {!valid && <p className="simWarning">请填写三个有效的 32 位整数。</p>}
      <div className="originActions">
        <button onClick={() => (active ? setDraft(['0', '0', '0']) : apply([0, 0, 0]))}>
          原点归零
        </button>
        {active && (
          <button className="primary" disabled={!valid || !changed} onClick={() => apply(next)}>
            应用并重置模拟
          </button>
        )}
      </div>
      <p>填写投影原点在世界中的坐标。区块线和红石粉更新顺序会随之改变，探针仍使用投影坐标。</p>
    </div>
  )
  return active ? (
    <details className="placement">
      <summary>世界原点 · {xyzText(origin)}</summary>
      {fields}
    </details>
  ) : (
    <>
      <h3>
        世界原点 <small>XYZ</small>
      </h3>
      {fields}
    </>
  )
}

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
export function Slices({
  f,
  patch,
  data,
  sel,
}: {
  f: Filters
  patch: Change
  data: Scene
  sel?: Part
}) {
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
        (f.single ? f.lo[a] : e.key === 'ArrowUp' ? f.hi[a] : f.lo[a]) +
        (e.key === 'ArrowUp' ? 1 : -1)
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
export function GlassControl({ change }: { change: (value: number) => void }) {
  const [percent, setPercent] = useState(() => glassTransparency())
  const set = (value: number) => {
    setPercent(value)
    change(value)
  }
  return (
    <>
      <h3>玻璃显示</h3>
      <label className="strength glassStrength">
        玻璃透明度
        <input
          type="range"
          aria-label="玻璃透明度"
          min={0}
          max={100}
          value={percent}
          aria-valuetext={percent + '%'}
          onChange={(e) => set(+e.target.value)}
        />
        <output>{percent}%</output>
      </label>
      <div className="glassInfo">
        <span>
          {percent === 100
            ? '玻璃已隐藏，可点选后方部件。'
            : percent === 0
              ? '保留材质原有的透明区域。'
              : '数值越高，越容易看清后方部件。'}
        </span>
        <button
          type="button"
          aria-label="恢复默认玻璃透明度"
          disabled={percent === defaultTransparency}
          onClick={() => set(defaultTransparency)}
        >
          默认
        </button>
      </div>
    </>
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
            patch({
              opacity: +e.target.value / 100,
              ...(!f.xray && !f.path ? { inventory: true } : {}),
            })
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
  const { items, size, double, linked, disabled, signal, fill, complete } = measure(
    p,
    net.pairs.get(p),
  )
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
        <p>
          {double && !linked ? '大箱子缺少另一半。' : '投影未记录完整库存。'}无法确认空槽或信号。
        </p>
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
    const isOut = ['repeater', 'comparator', 'observer', 'hopper', 'dropper', 'dispenser'].includes(
      k,
    )
    return (
      <dl>
        <dt>{isOut ? '输出方向' : '朝向'}</dt>
        <dd>{faceName[output(p)] ?? '未知'}</dd>
      </dl>
    )
  }
  const yes = (v: unknown) => (v ? '是' : '否')
  const props: Record<string, string> = {
    '偏航 / 俯仰':
      Array.isArray(n.Rotation) && n.Rotation.length === 2 && n.Rotation.every(Number.isFinite)
        ? n.Rotation.map((v: number) => v.toFixed(1) + '°').join(' / ')
        : '未记录',
    [p.velocity ? '原始速度 XYZ' : '速度 XYZ']:
      Array.isArray(n.Motion) && n.Motion.length === 3 && n.Motion.every(Number.isFinite)
        ? xyzText(n.Motion)
        : '未记录',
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
