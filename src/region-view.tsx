import { useEffect, useMemo, useState } from 'react'
import { markers } from './region-overlay'
import { regionEntries, type RegionFocus } from './region-model'
import { tagTypes, type Part, type Scene, type Vec } from './litematic'
import { clear } from './mesh'
import { identical, type Resolution } from './overlap'
import { overlappingBlocks } from './editing'
import { size } from './selection'
import type { Stage } from './stage'

const emptyOverlaps = new Map<string, Part[]>()
const typeNames = [
  'End',
  'Byte',
  'Short',
  'Int',
  'Long',
  'Float',
  'Double',
  'Byte[]',
  'String',
  'List',
  'Compound',
  'Int[]',
  'Long[]',
]
// Only format detailed NBT on demand. Keep integer widths visible even if
// a byte and an int would otherwise have the same JSON representation.
function SourceData({ part }: { part: Part }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <details onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary>状态与方块实体数据</summary>
      {expanded && (
        <pre>
          {JSON.stringify(
            { state: part.state, nbt: part.nbt },
            function (key, value) {
              if (value instanceof DataView)
                return Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
              if (ArrayBuffer.isView(value)) return Array.from(value as unknown as number[])
              const t = typeof this[tagTypes] === 'number' ? this[tagTypes] : this[tagTypes]?.[key]
              if (t >= 1 && t <= 6) return String(value) + ' (' + typeNames[t] + ')'
              const elementType = value?.[tagTypes]
              if (Array.isArray(value) && !value.length && elementType !== undefined)
                return '[] (' + typeNames[elementType] + ')'
              return value
            },
            2,
          )}
        </pre>
      )}
    </details>
  )
}
function BackdropControl({ stage }: { stage: Stage }) {
  const [strength, setStrength] = useState(Math.round(stage.regionOpacity * 100))
  return (
    <label className="regionOpacity">
      其他分区
      <input
        type="range"
        min={5}
        max={65}
        step={1}
        aria-label="其他分区不透明度"
        aria-valuetext={strength + '%'}
        value={strength}
        onChange={(e) => {
          const next = e.currentTarget.valueAsNumber
          setStrength(next)
          stage.regionOpacity = next / 100
          stage.render()
        }}
      />
      <output>{strength}%</output>
    </label>
  )
}
type Props = {
  scene: Scene
  stage: Stage
  label: (id: string) => string
  focus?: RegionFocus
  setFocus?: (value?: RegionFocus) => void
  commit?: (step: Resolution) => void
  report?: (message: string) => void
  choose?: (min: Vec, max: Vec) => void
}
export function RegionView({
  scene,
  stage,
  focus,
  setFocus,
  commit,
  report,
  choose,
  label,
}: Props) {
  const selected = focus?.name
  const [open, expand] = useState(!commit)
  const [outlines, show] = useState(true)
  const [dots, highlight] = useState(true)
  const [cursor, jump] = useState(0)
  const [pin, locate] = useState(false)
  const [query, search] = useState('')
  const [page, go] = useState(0)
  const listSize = 60
  const [chosen, pick] = useState<{ group: Part[]; region: string }>()
  const rows = useMemo(() => (open ? regionEntries(scene) : []), [open, scene])
  const overlaps = scene.regions < 2 ? emptyOverlaps : overlappingBlocks(scene.parts)
  const marks = useMemo(
    () =>
      open
        ? [...overlaps.values()]
            .filter((group) => selected === undefined || group.some((p) => p.region === selected))
            .map((group) => ({ group, match: identical(group) }))
            .sort((a, b) => Number(a.match) - Number(b.match))
        : [],
    [open, overlaps, selected],
  )
  const matching = marks.filter((m) => m.match).length
  const at = Math.min(cursor, marks.length - 1)
  const current = marks[at]
  const group = current?.group
  const keep = group && chosen?.group === group ? chosen.region : undefined
  function view(name: string, mode: RegionFocus['mode']) {
    jump(0)
    locate(false)
    setFocus?.(selected === name && mode === focus?.mode ? undefined : { name, mode })
  }
  const visible = selected === undefined ? rows : rows.filter((r) => r.name === selected)
  useEffect(() => {
    if (!open) return
    const overlay = markers(outlines ? visible : [], dots ? marks : [], pin ? current : undefined)
    stage.scene.add(overlay)
    stage.render()
    return () => {
      stage.scene.remove(overlay)
      clear(overlay)
      stage.render()
    }
  }, [open, rows, marks, selected, outlines, dots, current, pin, stage])
  const apply = (cmd: Resolution) => {
    try {
      commit!(cmd)
      pick(undefined)
      jump(0)
      locate(false)
      report?.(
        cmd.op === 'deduplicate'
          ? '已合并 ' + matching + ' 个相同重叠格 · 1 步'
          : '已在 ' + cmd.pos.join(', ') + ' 保留「' + cmd.keep + '」· 1 步',
      )
    } catch (e) {
      report?.(e instanceof Error ? e.message : String(e))
    }
  }
  const focusCell = (index: number) => {
    jump(index)
    pick(undefined)
    locate(true)
    const p = marks[index].group[0].pos
    stage.focusRegion({ min: p, max: p })
  }
  const filtered = query
    ? rows.filter((r) => r.name.toLowerCase().includes(query.toLowerCase()))
    : rows
  const lastPage = Math.max(0, Math.ceil(filtered.length / listSize) - 1)
  const start = Math.min(page, lastPage) * listSize
  return (
    <details
      className="regions"
      open={open}
      onToggle={(e) => {
        const active = e.currentTarget.open
        expand(active)
        if (!active && selected !== undefined) setFocus?.()
      }}
    >
      <summary>
        投影分区 · {open ? rows.length : scene.regions}
        {!!overlaps.size && ' · 重叠 ' + overlaps.size + ' 格'}
      </summary>
      {open && (
        <>
          <p>
            分区是投影作者保存的长方体，可包含空气。坐标和尺寸按 X、Y、Z 排列。游戏区块按世界 X、Z
            每 16 格划分。
          </p>
          <label>
            <input type="checkbox" checked={outlines} onChange={(e) => show(e.target.checked)} />
            显示分区边框
          </label>
          {setFocus && rows.length > 1 && (
            <p>
              突出显示会淡化其他分区，单独查看会隐藏它们。切换分区保留镜头。离开图层后恢复全部，模拟和投影导出始终使用完整数据。
            </p>
          )}
          {selected !== undefined && (
            <div className="regionSource">
              <strong>
                {focus?.mode === 'highlight' ? '正在突出显示' : '正在单独查看'}「
                {selected || '未命名分区'}」
              </strong>
              {focus?.mode === 'highlight' && <BackdropControl stage={stage} />}
              <button className="wide" onClick={() => setFocus?.()}>
                显示全部分区
              </button>
            </div>
          )}
          {rows.length > 12 && (
            <input
              type="search"
              placeholder="搜索分区名"
              aria-label="搜索分区名"
              value={query}
              onChange={(e) => {
                search(e.target.value)
                go(0)
              }}
            />
          )}
          <div className="regionList" key={start}>
            {filtered.slice(start, start + listSize).map((r) => (
              <div
                className="regionRow"
                key={r.name}
                data-region={r.name}
                style={{ borderLeftColor: r.color }}
              >
                <strong>{r.name || '（未命名分区）'}</strong>
                <div>
                  {size(r).join(' × ')} · 方块 {r.blocks} · 实体 {r.entities}
                </div>
                <div>
                  ({r.min.join(', ')}) 至 ({r.max.join(', ')})
                </div>
                {setFocus && rows.length > 1 && (
                  <button
                    aria-pressed={r.name === selected && focus?.mode === 'highlight'}
                    onClick={() => view(r.name, 'highlight')}
                  >
                    突出显示
                  </button>
                )}
                {setFocus && (
                  <button
                    aria-pressed={r.name === selected && focus?.mode === 'only'}
                    onClick={() => view(r.name, 'only')}
                  >
                    单独查看
                  </button>
                )}
                <button
                  onClick={() => {
                    if (focus && focus.name !== r.name) view(r.name, focus.mode)
                    stage.focusRegion(r)
                  }}
                >
                  定位分区
                </button>
                {choose && (
                  <button
                    onClick={() => {
                      choose(r.min, r.max)
                      expand(false)
                    }}
                  >
                    按边界选区
                  </button>
                )}
              </div>
            ))}
          </div>
          {!filtered.length && <p>没有匹配的分区。</p>}
          {lastPage > 0 && (
            <div className="regionNav">
              <button disabled={!start} onClick={() => go(start / listSize - 1)}>
                上一页
              </button>
              <span>
                {start / listSize + 1} / {lastPage + 1}
              </span>
              <button
                disabled={start / listSize === lastPage}
                onClick={() => go(start / listSize + 1)}
              >
                下一页
              </button>
            </div>
          )}
          {choose && <p>按边界选区会选中范围内所有分区的内容。</p>}
          {!!group && (
            <div className="overlapList">
              <strong>
                内容相同 {matching} 格 · 冲突 {marks.length - matching} 格
              </strong>
              <p>
                分区边框相交不影响编辑。同一格有多份方块记录时才会锁定该格。橙点表示相同，红点表示冲突。
              </p>
              <label>
                <input
                  type="checkbox"
                  checked={dots}
                  onChange={(e) => highlight(e.target.checked)}
                />
                标出重叠位置
              </label>
              {commit && matching > 0 && (
                <>
                  <button className="wide" onClick={() => apply({ op: 'deduplicate' })}>
                    合并全部相同重叠格
                  </button>
                  <p>
                    保留每格首个分区的记录，其他分区在该格变为空气。分区边界和冲突格不变，可一步撤销。
                  </p>
                </>
              )}
              <div className="regionNav">
                <button disabled={at <= 0} onClick={() => focusCell(at - 1)}>
                  上一个
                </button>
                <button onClick={() => focusCell(at)}>定位重叠格</button>
                <button disabled={at + 1 >= marks.length} onClick={() => focusCell(at + 1)}>
                  下一个
                </button>
              </div>
              <p>
                {at + 1} / {marks.length} · ({group[0].pos.join(', ')}) ·{' '}
                {current.match ? '相同' : '数据冲突'}
              </p>
              {group.map((p, i) => (
                <div key={i} className="regionSource">
                  <label>
                    {commit && !current.match && (
                      <input
                        type="radio"
                        name="keepRegion"
                        checked={keep === p.region}
                        onChange={() => pick({ group, region: p.region })}
                      />
                    )}{' '}
                    {p.region || '（未命名分区）'} · {label(p.id)}
                  </label>
                  <div>
                    {p.id}
                    {p.items.length ? ' · 库存 ' + p.items.length + ' 堆' : ''}
                  </div>
                  {!current.match && <SourceData part={p} />}
                </div>
              ))}
              {!commit && <p>进入「编辑 → 投影分区」可合并或选择保留的内容。</p>}
              {commit && !current.match && (
                <>
                  <p>仅处理当前格。其他来源在此格的方块和库存将一并移除，可撤销。</p>
                  <button
                    className="wide"
                    disabled={keep === undefined}
                    onClick={() => apply({ op: 'resolve', pos: group[0].pos, keep: keep! })}
                  >
                    仅保留所选分区的方块
                  </button>
                </>
              )}
            </div>
          )}
        </>
      )}
    </details>
  )
}
