import { useEffect, useMemo, useRef, useState } from 'react'
import { validPosition, type Brush, type Step } from './editing'
import type { Part, Vec } from './litematic'
import type { Stage } from './stage'
import {
  copyStep,
  insideEntity,
  type AreaStep,
  region,
  select,
  size,
  transformedBounds,
  type Clipboard,
  type Mirror,
} from './selection'

type Field = '角点 A' | '角点 B' | '落点'
const fields: Field[] = ['角点 A', '角点 B', '落点']
const parse = (coords: string[]) => coords.map((s) => (s.trim() === '' ? NaN : Number(s))) as Vec
export function useSelection(
  stage: Stage,
  parts: Part[],
  past: Step[],
  held: Brush,
  label: (id: string) => string,
  commit: (step: AreaStep) => void,
  report: (s: string) => void,
  hidden: boolean,
) {
  const [active, show] = useState(false)
  const [pick, choose] = useState<Field>('角点 A')
  const [coords, set] = useState([
    ['', '', ''],
    ['', '', ''],
    ['', '', ''],
  ])
  const [follow, include] = useState(true)
  const [clip, copy] = useState<
    Pick<Clipboard, 'history' | 'region' | 'entities'> & { count: number; actors: number }
  >()
  const [turns, turn] = useState(0)
  const [mirror, flip] = useState<Mirror>('none')
  const [overwrite, allow] = useState(false)
  const [filter, match] = useState('')
  const [a, b, to] = useMemo(() => coords.map(parse), [coords])
  const selection = useMemo(
    () =>
      active && validPosition(a) && validPosition(b) ? select(parts, region(a, b)) : undefined,
    [active, parts, a, b],
  )
  const actors = useMemo(
    () =>
      selection
        ? parts.reduce(
            (n, p) => n + Number(p.kind === 'entity' && insideEntity(selection.region, p.pos)),
            0,
          )
        : 0,
    [selection, parts],
  )
  const includedActors = follow ? actors : 0
  const hasSelection = !!(selection?.parts.length || includedActors)
  const describe = (blocks: number, actors: number) =>
    blocks + ' 个方块' + (actors ? '、' + actors + ' 个实体' : '')
  const source =
    selection?.region ??
    (validPosition(a) ? region(a, a) : validPosition(b) ? region(b, b) : undefined)
  const t = { turns, mirror }
  const preview =
    selection && validPosition(to) ? transformedBounds(selection.region, to, t) : undefined
  const copied = clip && validPosition(to) ? transformedBounds(clip.region, to, t) : undefined
  const separate =
    copied && preview && copied.max.join() !== preview.max.join() ? copied : undefined
  const target = preview ?? copied
  const boxKey =
    active && !hidden
      ? [source?.min, source?.max, target?.min, target?.max, separate?.max].join('|')
      : ''
  useEffect(() => {
    if (!boxKey) return
    stage.showSelection(source, target, separate)
    return () => stage.showSelection()
  }, [stage, boxKey])
  const point = (at: Vec, field = pick) => {
    set((old) => old.map((v, i) => (fields[i] === field ? at.map(String) : v)))
    if (field === '角点 A') choose('角点 B')
    else if (field === '角点 B') choose('落点')
    report(field + ' · ' + at.join(', '))
  }
  const kinds = useMemo(() => [...new Set(selection?.parts.map((p) => p.id))].sort(), [selection])
  const sourceId = filter
  // Follow a non-square rotation when that edit is undone or redone.
  // Keep custom corners if the user has picked another selection since then.
  const moves = useRef(new WeakMap<Step, { before: string[][]; after: string[][] }>())
  const previous = useRef(past)
  useEffect(() => {
    const old = previous.current
    previous.current = past
    const undo = old.length > past.length
    const step = (undo ? old : past).at(-1)
    const change = step && moves.current.get(step)
    if (!change) return
    const { before, after } = change
    set((current) => {
      const expected = undo ? after : before
      if ([0, 1].some((i) => current[i].join() !== expected[i].join())) return current
      const target = undo ? before : after
      return [target[0], target[1], current[2]]
    })
  }, [past])
  const count = selection?.parts.filter((p) => !sourceId || p.id === sourceId).length ?? 0
  function run(action: 'copy' | 'paste' | 'transform' | 'replace' | 'move') {
    try {
      if (action === 'paste') {
        if (!clip) throw Error('请先复制选区')
        const result = copyStep(clip, past, to, t, overwrite)
        commit(result)
        allow(false)
        report('已粘贴 ' + describe(clip.count, clip.actors) + ' · 1 步')
        return
      }
      if (!selection || !hasSelection) throw Error('请指定两个角点并选中方块或实体')
      if (action === 'copy') {
        copy({
          region: selection.region,
          history: past,
          count: selection.parts.length,
          actors: includedActors,
          entities: !!includedActors,
        })
        choose('落点')
        turn(0)
        flip('none')
        allow(false)
        report('已复制 ' + describe(selection.parts.length, includedActors) + '，指定落点后粘贴')
      } else if (action === 'replace') {
        commit({ op: 'replace', ...selection.region, filter: sourceId, block: held })
        match('')
        report('已替换 ' + count + ' 个方块')
      } else {
        const dest = action === 'move' ? to : selection.region.min
        if (!validPosition(dest)) throw Error('请先指定落点')
        if (!turns && mirror === 'none' && dest.join() === selection.region.min.join())
          throw Error('落点与选区起点相同')
        const next = transformedBounds(selection.region, dest, t)
        const command: AreaStep = {
          op: 'move',
          order: 'source',
          ...selection.region,
          to: dest,
          ...t,
          overwrite,
          ...(includedActors ? { entities: true } : {}),
        }
        moves.current.set(command, {
          before: coords,
          after: [next.min.map(String), next.max.map(String)],
        })
        commit(command)
        turn(0)
        flip('none')
        allow(false)
        report(
          (action === 'move' ? '已移动 ' : '已原位变换 ') +
            describe(selection.parts.length, includedActors) +
            ' · 1 步',
        )
      }
    } catch (e) {
      report(e instanceof Error ? e.message : String(e))
    }
  }
  const shortcut = (k: string) => {
    if (!active || !['c', 'v'].includes(k) || document.getSelection()?.toString()) return false
    run(k === 'c' ? 'copy' : 'paste')
    return true
  }
  const panel = (
    <section className="selectionPanel">
      <p>依次点两个角点确定蓝框，再点目标格指定绿框起点。右键取相邻格。可直接输入投影坐标。</p>
      {fields.map((field, i) => (
        <div key={field} className="regionCoords" data-point={i}>
          <button aria-pressed={pick === field} onClick={() => choose(field)}>
            {field}
          </button>
          {coords[i].map((s, j) => (
            <input
              type="number"
              key={j}
              aria-label={field + ' ' + 'XYZ'[j]}
              placeholder={'XYZ'[j]}
              value={s}
              onChange={(e) =>
                set(
                  coords.map((row, n) =>
                    n === i ? row.map((v, m) => (m === j ? e.target.value : v)) : row,
                  ),
                )
              }
            />
          ))}
        </div>
      ))}
      <div className="selectionInfo">
        {selection
          ? size(selection.region).join(' × ') + ' · ' + describe(selection.parts.length, actors)
          : '请选择角点'}
        {clip && <span>剪贴板 · {describe(clip.count, clip.actors)}</span>}
      </div>
      <label className="allowOverwrite">
        <input type="checkbox" checked={follow} onChange={(e) => include(e.target.checked)} />
        实体随选区变换
      </label>
      {!!actors && (
        <p>
          {follow
            ? '按实体位置选取。移动和旋转保留库存，粘贴会创建独立实体。'
            : '移动时实体留在原位，复制时不选实体。'}
          剪贴板以复制时的选项为准。
        </p>
      )}
      {separate && <p>选区与剪贴板尺寸不同。绿框表示移动范围，橙框表示粘贴范围。</p>}
      <div className="editModes">
        <button disabled={!hasSelection} onClick={() => run('copy')} title="Ctrl+C">
          复制选区
        </button>
        <button
          onClick={() => {
            set([
              ['', '', ''],
              ['', '', ''],
              ['', '', ''],
            ])
            choose('角点 A')
            allow(false)
            match('')
            report('已清除选区')
          }}
        >
          清除选区
        </button>
      </div>
      <div className="stateFields">
        <label>
          顺时针
          <select
            aria-label="选区旋转"
            value={turns}
            onChange={(e) => turn(Number(e.target.value))}
          >
            {[0, 1, 2, 3].map((n) => (
              <option key={n} value={n}>
                {n * 90}°
              </option>
            ))}
          </select>
        </label>
        <label>
          镜像
          <select
            aria-label="选区镜像"
            value={mirror}
            onChange={(e) => flip(e.target.value as Mirror)}
          >
            <option value="none">无</option>
            <option value="x">东西 X</option>
            <option value="z">南北 Z</option>
          </select>
        </label>
      </div>
      <label className="allowOverwrite">
        <input type="checkbox" checked={overwrite} onChange={(e) => allow(e.target.checked)} />
        允许覆盖目标已有方块
      </label>
      <div className="editModes">
        <button
          disabled={!hasSelection || (!turns && mirror === 'none')}
          onClick={() => run('transform')}
        >
          原位变换
        </button>
        <button
          className="primary"
          disabled={!clip || !copied}
          title="Ctrl+V"
          onClick={() => run('paste')}
        >
          粘贴副本
        </button>
      </div>
      <button
        className="wide"
        disabled={!hasSelection || !validPosition(to)}
        onClick={() => run('move')}
      >
        移动选区到落点
      </button>
      <p>
        先镜像再旋转，落点是变换后最小 XYZ
        角。移动会清空移走的原格，粘贴保留原件。每次操作可一步撤销。
        处理框内所有层的方块和容器，跳过空气。批量替换只改方块。
      </p>
      <h3>
        批量替换 <small>用手持方块 · {label(held.id)}</small>
      </h3>
      <div className="replaceRow">
        <select aria-label="替换来源" value={sourceId} onChange={(e) => match(e.target.value)}>
          <option value="">全部非空气方块</option>
          {filter && !kinds.includes(filter) && (
            <option value={filter}>{label(filter)}（无匹配）</option>
          )}
          {kinds.map((id) => (
            <option key={id} value={id}>
              {label(id)}
            </option>
          ))}
        </select>
        <button disabled={!count} onClick={() => run('replace')}>
          替换 {count} 格
        </button>
      </div>
    </section>
  )
  function useBounds(min: Vec, max: Vec) {
    set([min.map(String), max.map(String), ['', '', '']])
    show(true)
    choose('落点')
    allow(false)
    match('')
    turn(0)
    flip('none')
    report('已按分区边界选框。范围内其他分区的方块也会入选。')
  }
  return { active, pick, show, point, panel, shortcut, useBounds }
}
