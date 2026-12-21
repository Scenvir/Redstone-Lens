import {
  categories,
  creativeEntries,
  filterEntries,
  savedIds,
  toggleFavorite,
  type Category,
} from './creative'
import { useMemo, useState, type ReactNode } from 'react'
import { simple, type Part } from './litematic'
import { choices, propertyNames, values, type catalog } from './catalog'
import { editableStock, stackLimit, type Brush, type StockEdit } from './editing'
import { slotCount } from './inspection'
import { crafterState } from './crafter'
import type { Pack } from './assets'

type Labels = { label: (id: string) => string; glyph: (id: string) => ReactNode }
export function StateControls({
  brush,
  pack,
  update,
  title,
}: {
  brush: Brush
  pack?: Pack
  update: (b: Brush) => void
  title: string
}) {
  const props = choices(brush, pack)
  if (!props.length) return null
  return (
    <div className="stateFields">
      {props.map(({ key, v, options }) => {
        const change = (value: string) =>
          update({ id: brush.id, state: { ...brush.state, [key]: value } })
        const description = title + ' ' + key
        return (
          <label key={key} title={key}>
            <span>{propertyNames[key] ?? key}</span>
            {options.length > 1 ? (
              <select aria-label={description} value={v} onChange={(e) => change(e.target.value)}>
                {options.map((s) => (
                  <option key={s} value={s}>
                    {values[s] ?? s}
                  </option>
                ))}
              </select>
            ) : (
              <input
                key={v}
                aria-label={description}
                defaultValue={v}
                maxLength={100}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                }}
                onBlur={(e) => {
                  const s = e.target.value.trim()
                  if (s && s !== v) change(s)
                  else e.target.value = v
                }}
              />
            )}
          </label>
        )
      })}
    </div>
  )
}

export function BlockList({
  library,
  label,
  glyph,
  assign,
  selectItem,
  pack,
}: {
  library: ReturnType<typeof catalog>
  assign: (b: Brush) => void
  selectItem: (id: string) => void
  pack?: Pack
} & Labels) {
  const [q, search] = useState('')
  const [tab, select] = useState<Category>('全部')
  const [limit, more] = useState(60)
  const [favorites, setFavorites] = useState(() => savedIds('favorites'))
  const entries = useMemo(() => creativeEntries(library), [library])
  const list = filterEntries(entries, tab, q, label, favorites, savedIds('recent'))
  const starred = new Set(favorites)
  return (
    <>
      <input
        className="simQuery"
        placeholder="搜索方块、物品或 ID"
        aria-label="搜索方块或物品"
        value={q}
        onChange={(e) => {
          search(e.target.value)
          more(60)
        }}
      />
      <div className="editModes categories">
        {categories.map((t) => (
          <button
            key={t}
            aria-pressed={tab === t}
            onClick={() => {
              select(t)
              more(60)
            }}
          >
            {t}
          </button>
        ))}
      </div>
      <h3>
        创造物品栏 <small>{list.length} 项</small>
      </h3>
      <p className="catalogHint">
        {library.blocks.length} 种方块 · {entries.length - library.blocks.length}{' '}
        种库存物品。点星标收藏。
      </p>
      <div className="brushGrid">
        {list.slice(0, limit).map(({ id, brush, note }) => {
          const name = label(id)
          const favorite = starred.has(id)
          return (
            <div key={id} className="brushCell">
              <button
                title={name + ' · ' + id + (note ? ' · ' + note : '')}
                data-block={brush?.id}
                data-item={!brush ? id : undefined}
                onClick={() => (brush ? assign(brush) : selectItem(id))}
              >
                {glyph(id)}
                <span>
                  {name}
                  {note && <small>{note}</small>}
                </span>
              </button>
              <button
                className="star"
                aria-label={(favorite ? '取消收藏 ' : '收藏 ') + name}
                aria-pressed={favorite}
                onClick={() => setFavorites(toggleFavorite(id))}
              >
                {favorite ? '★' : '☆'}
              </button>
            </div>
          )
        })}
      </div>
      {list.length > limit && (
        <button className="wide" onClick={() => more(limit + 60)}>
          显示更多
        </button>
      )}
      {!list.length && (
        <p>
          {q
            ? '没有匹配的方块或物品'
            : tab === '收藏'
              ? '点物品旁的星标即可加入收藏。'
              : tab === '最近使用'
                ? '选择过的方块和物品会出现在这里。'
                : '此分类没有可用条目。'}
        </p>
      )}
      {!pack?.itemIds.length && <p>导入本机客户端 JAR 可补充物品目录和图标。</p>}
    </>
  )
}

export function StockEditor({
  preferred,
  part,
  items,
  label,
  glyph,
  apply,
}: { preferred?: string; part: Part; items: string[]; apply: (e: StockEdit) => void } & Labels) {
  const [slot, select] = useState(0)
  if (!editableStock(part)) return <p>容器库存缺失、不完整或含战利品表，已保留原数据。</p>
  const size = slotCount(simple(part.id))
  const crafter = part.id === 'minecraft:crafter' ? crafterState(part) : undefined
  const disabled = crafter?.disabled.includes(slot)
  return (
    <section className="stockEditor">
      <h3>
        容器物品{' '}
        <small>
          {part.kind === 'block' ? '当前方块' : '当前实体'} · {part.items.length} / {size} 格
        </small>
      </h3>
      {part.id === 'minecraft:jukebox' && (
        <p>预装的唱片提供比较器信号。用投掷器或漏斗插入唱片可在模拟中开始播放。</p>
      )}
      <div
        className="stockGrid"
        style={{ gridTemplateColumns: 'repeat(' + Math.min(size, size === 9 ? 3 : 9) + ',1fr)' }}
      >
        {Array.from({ length: size }, (_, i) => {
          const it = part.items.find((t) => t.slot === i)
          const blocked = crafter?.disabled.includes(i)
          return (
            <button
              key={i}
              onClick={() => select(i)}
              aria-label={'编辑槽位 ' + i}
              title={i + ' · ' + (blocked ? '已禁用' : it ? label(it.id) + ' × ' + it.count : '空')}
              aria-pressed={slot === i}
            >
              {it ? (
                <>
                  {glyph(it.id)}
                  <b>{it.count}</b>
                </>
              ) : blocked ? (
                '×'
              ) : (
                i
              )}
            </button>
          )
        })}
      </div>
      {crafter && !part.items.some((it) => it.slot === slot) && (
        <button className="wide" onClick={() => apply({ slot, disabled: !disabled })}>
          {disabled ? '启用' : '禁用'}槽位 {slot}
        </button>
      )}
      {!disabled && (
        <SlotEditor
          key={JSON.stringify([
            preferred,
            slot,
            part.items.find((t) => t.slot === slot)?.id,
            part.items.find((t) => t.slot === slot)?.count,
          ])}
          {...{ preferred, slot, part, items, label, glyph, apply }}
        />
      )}
    </section>
  )
}
function SlotEditor({
  preferred,
  slot,
  part,
  items,
  label,
  glyph,
  apply,
}: {
  preferred?: string
  slot: number
  part: Part
  items: string[]
  apply: (e: StockEdit) => void
} & Labels) {
  const old = part.items.find((t) => t.slot === slot)
  const [id, set] = useState(preferred ?? old?.id ?? '')
  const [qty, count] = useState(String(preferred && preferred !== old?.id ? 1 : (old?.count ?? 1)))
  const [query, search] = useState('')
  const limit = stackLimit(id, part, slot)
  const term = query.toLowerCase().trim()
  const [show, more] = useState(36)
  const options = items.filter((s) => s.includes(term) || label(s).toLowerCase().includes(term))
  if (term) {
    const exact = options.findIndex(
      (s) => s === term || simple(s) === term || label(s).toLowerCase() === term,
    )
    if (exact > 0) options.unshift(...options.splice(exact, 1))
  }
  const amount = Number(qty)
  return (
    <>
      <div className="stockRow">
        <span>
          #{slot} {id ? label(id) : '空'}
          {old && id !== old.id ? ' · 将替换 ' + label(old.id) + ' × ' + old.count : ''}
        </span>
        <input
          type="number"
          min={1}
          max={limit}
          value={qty}
          aria-label="物品数量"
          onChange={(e) => count(e.target.value)}
        />
        <button onClick={() => count(String(limit))}>满组</button>
        <button
          className="primary"
          disabled={!id || !Number.isInteger(amount) || amount < 1 || amount > limit}
          onClick={() => apply({ slot, id, count: amount })}
        >
          写入
        </button>
        <button disabled={!old} onClick={() => apply({ slot })}>
          清空
        </button>
      </div>
      <input
        className="simQuery"
        placeholder="搜索容器物品名称或 ID"
        value={query}
        onChange={(e) => {
          search(e.target.value)
          more(36)
        }}
      />
      <div className="stockResults">
        {options.slice(0, show).map((s) => (
          <button
            key={s}
            title={s}
            aria-pressed={s === id}
            onClick={() => {
              set(s)
              count(String(Math.min(stackLimit(s, part, slot), Number(qty) || 1)))
            }}
          >
            {glyph(s)}
            {label(s)}
          </button>
        ))}
        {show < options.length && <button onClick={() => more(show + 36)}>显示更多</button>}
      </div>
      {!options.length && <p>没有匹配的物品</p>}
      <p>
        选择物品后点「写入」，上限 {limit}。同种物品只修改数量，换用其他物品会移除旧物品的附加数据。
      </p>
    </>
  )
}
