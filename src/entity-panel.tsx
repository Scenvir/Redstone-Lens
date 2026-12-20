import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { simple, type Part, type Scene, type Vec } from './litematic'
import { dropPoint, entityKinds, standFlags, type EntityStep, type EntityData } from './entity-edit'
import type { Draft } from './editing'
import { StockEditor } from './inventory'
import { isStorage } from './models'
import type { Stage } from './stage'
import { used } from './creative'

const flagNames = {
  NoGravity: '无重力',
  Small: '小型',
  ShowArms: '显示手臂',
  NoBasePlate: '隐藏底座',
  Invisible: '隐形',
  Marker: '标记',
}
const parse = (v: string) => (v.trim() ? Number(v) : NaN)
const coords = (p: Part) => p.pos.map((n) => Number(n.toFixed(4))).join(', ')

export function EntityPanel({
  draft,
  scene,
  stage,
  commit,
  report,
  disabled,
  items,
  label,
  glyph,
  initial,
  start,
}: {
  draft: Draft
  scene: Scene
  stage: Stage
  commit: (e: EntityStep) => void
  report: (s: string) => void
  disabled: boolean
  items: string[]
  label: (id: string) => string
  glyph: (id: string) => ReactNode
  initial: string
  start: Vec
}) {
  const [kind, setKind] = useState(initial)
  const [selected, pick] = useState<number>()
  const [query, search] = useState('')
  const original = useMemo(
    () =>
      new Map(draft.base.parts.flatMap((p, i) => (p.kind === 'entity' ? [[p, i] as const] : []))),
    [draft.base],
  )
  const keyOf = (p: Part) => p.editKey ?? original.get(p)!
  const list = useMemo(() => scene.parts.filter((p) => p.kind === 'entity'), [scene])
  const indexed = useMemo(() => new Map(list.map((p, i) => [p, i + 1])), [list])
  const current = selected === undefined ? undefined : list.find((p) => keyOf(p) === selected)
  const id = current?.id ?? kind
  const [pos, setPos] = useState(() => dropPoint(initial, start).map(String))
  const [velocity, move] = useState(['0', '0', '0'])
  const [angles, rotate] = useState(['0', '0'])
  const [flags, setFlags] = useState<EntityData['flags']>({})
  const [item, setItem] = useState('minecraft:stone')
  const [count, amount] = useState('1')
  const reset = (p?: Part) => {
    const n = p?.nbt
    if (p) setPos(p.pos.map(String))
    move([0, 1, 2].map((i) => String(n?.Motion?.[i] ?? 0)))
    rotate([0, 1].map((i) => String(n?.Rotation?.[i] ?? 0)))
    const allowed = p?.id === 'minecraft:armor_stand' ? ['NoGravity', ...standFlags] : ['NoGravity']
    setFlags(Object.fromEntries(allowed.filter((k) => n?.[k] != null).map((k) => [k, !!n[k]])))
    setItem(n?.Item?.id ?? 'minecraft:stone')
    amount(String(n?.Item?.count ?? n?.Item?.Count ?? 1))
  }
  useEffect(() => {
    if (selected !== undefined && !current) pick(undefined)
    reset(current)
  }, [current, selected])
  function select(p: Part) {
    pick(keyOf(p))
    reset(p)
    report('已选中 ' + label(p.id) + ' · ' + coords(p))
  }
  function apply(e: EntityStep) {
    try {
      commit(e)
      if (e.entity === 'add') {
        used(e.id)
        pick(-draft.past.length - 1)
        report('已放置 ' + label(e.id) + ' · ' + e.pos.join(', '))
      } else {
        if (e.entity === 'remove') pick(undefined)
        report(
          e.entity === 'remove'
            ? '已移除实体'
            : e.entity === 'stock'
              ? '已更新实体库存'
              : '已更新实体',
        )
      }
    } catch (err) {
      report(err instanceof Error ? err.message : String(err))
    }
  }
  function save(at?: Vec) {
    const value: EntityData = {
      pos: at ?? (pos.map(parse) as Vec),
      motion: velocity.map(parse) as Vec,
      rotation: angles.map(parse) as [number, number],
      flags,
    }
    if (id === 'minecraft:item')
      value.item = { id: item.includes(':') ? item : 'minecraft:' + item, count: parse(count) }
    if (current) apply({ entity: 'update', key: keyOf(current), ...value })
    else apply({ entity: 'add', id, ...value })
  }
  useEffect(() => {
    if (disabled) return
    stage.entityPick = ({ part, adjacent }) => {
      if (part?.kind === 'entity') {
        select(part)
        return
      }
      const at = dropPoint(id, adjacent, part)
      setPos(at.map(String))
      if (current) report('已选落点，点「应用修改」移动实体。')
      else save(at)
    }
    return () => {
      stage.entityPick = undefined
    }
  })
  function inputs(title: string, keys: string[], values: string[], set: (v: string[]) => void) {
    return (
      <>
        <h3>{title}</h3>
        <div className="editCoords">
          {values.map((v, i) => (
            <label key={i}>
              {keys[i]}
              <input
                type="number"
                step="any"
                value={v}
                aria-label={title + ' ' + keys[i]}
                onChange={(e) => set(values.map((x, j) => (i === j ? e.target.value : x)))}
              />
            </label>
          ))}
        </div>
      </>
    )
  }
  const q = query.trim().toLowerCase()
  const matches = !q
    ? list
    : list.filter((p) =>
        [p.id, label(p.id), coords(p), '#' + indexed.get(p)].join(' ').toLowerCase().includes(q),
      )
  const options = entityKinds.filter(
    (v) => !v.includes('pale_oak') || !scene.version || scene.version >= 4189,
  )
  return (
    <section className="entityPanel">
      <h3>
        {current ? '编辑 · ' + label(id) : '放置新实体'}
        {current && (
          <button
            onClick={() => {
              pick(undefined)
              report('点击网格或方块放置新实体。')
            }}
          >
            新增实体
          </button>
        )}
      </h3>
      {!current && (
        <select
          aria-label="实体类型"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value)
            reset()
          }}
        >
          {options.map((v) => (
            <option key={v} value={v}>
              {label(v)} · {simple(v)}
            </option>
          ))}
        </select>
      )}
      <p>
        {current
          ? '点击其他实体切换选择。点方块或网格预填新位置，应用后生效。'
          : '点网格或方块面直接放置，或输入坐标放置。点铁轨可让矿车贴合轨面。'}
      </p>
      {/(boat|raft)$/.test(id) && (
        <p>手动放置的船筏保持静止。模拟时由发射器放出的船筏有简化浮力。</p>
      )}
      {inputs('实体坐标', ['X', 'Y', 'Z'], pos, setPos)}
      {inputs('初速度', ['X', 'Y', 'Z'], velocity, move)}
      <small>每轴 −4 至 4 格/gt</small>
      {inputs('旋转角度', ['偏航', '俯仰'], angles, rotate)}
      <div className="entityFlags">
        {(['NoGravity', ...(id === 'minecraft:armor_stand' ? standFlags : [])] as const).map(
          (k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={!!flags?.[k]}
                onChange={(e) => setFlags({ ...flags, [k]: e.target.checked })}
              />
              {flagNames[k]}
            </label>
          ),
        )}
      </div>
      {id === 'minecraft:item' && (
        <div className="editCoords">
          <label style={{ flex: 3 }}>
            掉落物 ID
            <input list="entityItems" value={item} onChange={(e) => setItem(e.target.value)} />
          </label>
          <datalist id="entityItems">
            {items.map((v) => (
              <option key={v} value={v}>
                {label(v)}
              </option>
            ))}
          </datalist>
          <label>
            数量
            <input
              type="number"
              min="1"
              max="99"
              value={count}
              onChange={(e) => amount(e.target.value)}
            />
          </label>
        </div>
      )}
      <div className="editActions">
        <button className="primary" onClick={() => save()}>
          {current ? '应用修改' : '坐标放置实体'}
        </button>
        {current && (
          <>
            <button onClick={() => stage.mark(current, true)}>定位</button>
            <button onClick={() => apply({ entity: 'remove', key: keyOf(current) })}>
              移除实体
            </button>
          </>
        )}
      </div>
      {current && isStorage(current) && (
        <StockEditor
          key={keyOf(current)}
          part={current}
          {...{ label, glyph, items }}
          apply={(stock) => apply({ entity: 'stock', key: keyOf(current), stock })}
        />
      )}
      <h3>
        已有实体 <small>{list.length} 个</small>
      </h3>
      {!!list.length && (
        <>
          <input
            className="simQuery"
            placeholder="筛选名称、ID、坐标或 #编号"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <div className="entityList">
            {matches.slice(0, 200).map((p) => (
              <button
                className="row"
                key={keyOf(p)}
                aria-pressed={current === p}
                onClick={() => {
                  select(p)
                  stage.mark(p, true)
                }}
              >
                {glyph(p.id)}
                <span>
                  {label(p.id)}
                  <small>{coords(p)}</small>
                </span>
                <small>#{indexed.get(p)}</small>
              </button>
            ))}
          </div>
          {matches.length > 200 && <p>只显示前 200 项，请缩小筛选范围。</p>}
        </>
      )}
    </section>
  )
}
