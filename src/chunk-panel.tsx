import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
} from 'react'
import type { Session } from './playback'
import { chunkMode, type ChunkMode } from './placement'
import {
  boxKeys,
  editPlan,
  fit,
  fixedArea,
  inRect,
  inset,
  inner,
  locate,
  mapSize,
  modeNames,
  modes,
  rectangle,
  screen,
  stroke,
  zoom,
  type Camera2D,
  type XZ,
} from './chunk-map'
import { drawMap, mapKey } from './chunk-paint'

type Tool = 'select' | 'paint' | 'pan'
type Drag = {
  id: number
  start: XZ
  point: XZ
  last: XZ
  view: Camera2D
  keys: Set<string>
  tool: Tool
}
export function ChunkButtons({
  run,
  x,
  z,
  keys,
}: {
  run: Session
  x: number
  z: number
  keys?: Set<string>
}) {
  const { ready } = useSyncExternalStore(run.subscribe, run.snapshot)
  const targets = keys?.size ? keys : new Set([x + ',' + z])
  const active = new Set(
    [...targets].map((k) => {
      const [a, b] = k.split(',').map(Number)
      return chunkMode(run.chunks, a, b)
    }),
  )
  return (
    <div className="chunkModes" role="group" aria-label={'区块 ' + x + ',' + z + ' 运算状态'}>
      {modes.map((k) => (
        <button
          key={k}
          disabled={!ready}
          aria-pressed={active.size === 1 && active.has(k)}
          data-mode={k}
          onClick={() => run.setChunks(editPlan(run.chunks, targets, k))}
        >
          {modeNames[k]}
        </button>
      ))}
    </div>
  )
}

function MapEditor({ run }: { run: Session }) {
  const map = run.map
  const { ready, tick } = useSyncExternalStore(run.subscribe, run.snapshot)
  const version = useSyncExternalStore(map.subscribe, map.snapshot)
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<Drag | undefined>(undefined)
  const [tool, setTool] = useState<Tool>('select')
  const [paint, setPaint] = useState<ChunkMode>('block')
  const [warning, warn] = useState('')
  const [draft, edit] = useState(map.cursor.map(String))
  const [x, z] = map.cursor
  const valid = draft.every(
    (s) => s.trim() && Number.isSafeInteger(+s) && Math.abs(+s) <= 134217728,
  )
  useEffect(() => edit([String(x), String(z)]), [x, z, run.generation])
  const { view, plan, tiles, selected, hover } = map
  const [l, t, r, b] = mapKey(map)
  const area = map.area()
  const empty = (area[2] - area[0] + 1) * (area[3] - area[1] + 1) - tiles.size
  const show = hover ?? map.cursor,
    key = show.join(),
    tile = tiles.get(key)
  const count = map.counts()
  const hasManual = !!plan.overrides
  const buttons = []
  if (view.scale >= 20)
    for (let a = l; a <= r; a++)
      for (let row = t; row <= b; row++) {
        const id = a + ',' + row
        if (!inRect(area, a, row) && !plan.overrides?.[id] && !selected.has(id)) continue
        const [u, v] = screen(view, a, row)
        const left = Math.max(inset, u),
          top = Math.max(inset, v)
        const width = Math.min(inset + inner, u + view.scale) - left,
          height = Math.min(inset + inner, v + view.scale) - top
        const mode = chunkMode(plan, a, row)
        const q = tiles.get(id)
        const name =
          id +
          ' · ' +
          modeNames[mode] +
          ' · ' +
          (q ? q.blocks + ' 方块，' + q.entities.size + ' 实体' : '空区块')
        buttons.push(
          <button
            key={id}
            data-mode={mode}
            data-chunk-cell={id}
            aria-label={name}
            aria-pressed={selected.has(id)}
            style={{
              left: (left / mapSize) * 100 + '%',
              top: (top / mapSize) * 100 + '%',
              width: (width / mapSize) * 100 + '%',
              height: (height / mapSize) * 100 + '%',
            }}
            onFocus={() => map.setHover([a, row])}
            onBlur={() => map.setHover()}
            onClick={(e) => {
              if (e.detail === 0) map.select([a, row])
            }}
          />,
        )
      }
  let outside = 0
  for (const q of tiles.values()) if (!inRect([l, t, r, b], q.x, q.z)) outside++
  const draw = () => {
    if (canvas.current)
      drawMap(canvas.current, map, drag.current?.tool === 'pan' ? undefined : drag.current?.keys)
  }
  useLayoutEffect(draw, [version, tick, run.generation])
  const point = (e: { clientX: number; clientY: number }): XZ => {
    const rect = canvas.current!.getBoundingClientRect()
    return [
      ((e.clientX - rect.left) * mapSize) / rect.width,
      ((e.clientY - rect.top) * mapSize) / rect.height,
    ]
  }
  const magnify = (ratio: number, px = 128, py = 128) => {
    map.view = zoom(map.view, ratio, fit(map.extent, 4).scale / 2, px, py)
    map.setHover()
    map.emit(false)
  }
  useEffect(() => {
    const node = canvas.current!.parentElement!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      if (!drag.current) magnify(e.deltaY < 0 ? 1.25 : 0.8, ...point(e))
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  }, [map])
  const start = (e: PointerEvent<HTMLDivElement>) => {
    if (!ready || drag.current || e.button > 1) return
    e.preventDefault()
    const p = point(e),
      a = locate(view, ...p)
    if (p.some((v) => v < inset || v > inset + inner)) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const action = e.button === 1 ? 'pan' : tool
    if (action === 'paint') run.pause()
    drag.current = {
      id: e.pointerId,
      start: a,
      last: a,
      view,
      point: p,
      keys: new Set([a.join()]),
      tool: action,
    }
    warn('')
    map.setHover(a)
    draw()
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current,
      p = point(e)
    if (!d) {
      map.setHover(
        p.some((v) => v < inset || v >= inset + inner) ? undefined : locate(map.view, ...p),
      )
      return
    }
    if (d.id !== e.pointerId) return
    if (d.tool === 'pan') {
      map.view = {
        ...d.view,
        x: d.view.x - (p[0] - d.point[0]) / d.view.scale,
        z: d.view.z - (p[1] - d.point[1]) / d.view.scale,
      }
      map.setHover()
      map.emit(false)
      return
    }
    const clamp = (value: number) => Math.min(inset + inner - 0.01, Math.max(inset + 0.01, value))
    const a = locate(map.view, clamp(p[0]), clamp(p[1]))
    if (d.last.join() === a.join()) return
    const keys =
      d.tool === 'select'
        ? boxKeys(rectangle(d.start, a))
        : stroke(d.keys, d.last, a)
          ? d.keys
          : undefined
    if (!keys) {
      drag.current = undefined
      warn('单次最多选择 4096 格，请放大地图后分批设置。')
      draw()
      return
    }
    d.last = a
    d.keys = keys
    map.setHover(a)
    draw()
  }
  const finish = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== e.pointerId) return
    move(e)
    const d = drag.current
    drag.current = undefined
    if (!d) return
    if (d.tool !== 'pan') {
      map.select(d.last, d.keys)
      edit(d.last.map(String))
      if (d.tool === 'paint') run.setChunks(editPlan(plan, d.keys, paint))
    }
    map.setHover()
    draw()
  }
  const cancel = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== e.pointerId) return
    drag.current = undefined
    map.setHover()
    draw()
  }
  const target = selected.size ? selected : new Set([map.cursor.join()])
  const custom = [...target].some((k) => !!plan.overrides?.[k])
  const change = (s: string, i: number) => {
    const next = draft.map((v, j) => (i === j ? s : v))
    edit(next)
    if (next.every((v) => v.trim() && Number.isSafeInteger(+v) && Math.abs(+v) <= 134217728))
      map.select(next.map(Number) as XZ, undefined, true)
  }
  return (
    <div className="originFields chunkEditor">
      <div
        className="chunkStats"
        title={'初始 ' + map.initial.toLocaleString() + ' 部件，颜色统计只计当前占用的区块'}
      >
        <strong>占用 {tiles.size.toLocaleString()} 区块</strong>
        <span title="含投影内部空格和外围留白">范围内空区块 {empty.toLocaleString()}</span>
      </div>
      <div className="chunkLegend">
        {modes.map((k) => (
          <span key={k} data-kind={k}>
            {modeNames[k]} {count[k]}
          </span>
        ))}
      </div>
      <div className="chartBar">
        <label>
          外围{' '}
          <select
            aria-label="外围圈数"
            value={map.margin}
            onChange={(e) => map.fitAll(+e.target.value)}
          >
            {[0, 1, 2, 4].map((n) => (
              <option key={n} value={n}>
                {n} 圈
              </option>
            ))}
          </select>
        </label>
        <button aria-label="缩小区块地图" onClick={() => magnify(0.72)}>
          −
        </button>
        <button aria-label="放大区块地图" onClick={() => magnify(1.4)}>
          ＋
        </button>
        <button onClick={() => map.fitAll()}>适应全部</button>
      </div>
      <div
        className="chunkMap"
        data-tool={tool}
        data-occupied={tiles.size}
        data-area={area.join()}
        data-scale={view.scale}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={finish}
        onLostPointerCapture={cancel}
        onPointerCancel={cancel}
        onPointerLeave={() => {
          if (!drag.current) map.setHover()
        }}
      >
        <canvas ref={canvas} aria-label="区块俯视图，深色为方块，红点为实体" />
        {buttons}
      </div>
      <div className="mapCaption">
        <span>
          ■ 方块　<b>●</b> 实体
        </span>
        <span title="箭头表示镜头朝向">
          镜头{' '}
          <span className="mapArrow" style={{ transform: 'rotate(' + map.angle + 'deg)' }}>
            ↑
          </span>
        </span>
      </div>
      <p>外围圈数只影响显示。单击三维方块可定位区块，双击查看方块。</p>
      {outside > 0 && (
        <button className="mapOutside" onClick={() => map.fitAll()}>
          视野外有 {outside} 个占用区块 · 适应全部
        </button>
      )}
      <div className="mapReadout" data-map-pos={key}>
        <strong>{key}</strong>
        <span>{modeNames[chunkMode(plan, ...show)]}</span>
        <span>{tile ? tile.blocks + ' 方块 · ' + tile.entities.size + ' 实体' : '空区块'}</span>
      </div>
      <div className="mapTools">
        {(['select', 'paint', 'pan'] as const).map((k, i) => (
          <button
            key={k}
            aria-pressed={tool === k}
            onClick={() => {
              setTool(k)
              warn('')
            }}
          >
            {['点选 / 框选', '涂抹', '平移'][i]}
          </button>
        ))}
      </div>
      {warning && <p className="simWarning">{warning}</p>}
      {tool === 'paint' ? (
        <>
          <p>选定运算状态，拖动涂抹，松开后应用。</p>
          <div className="chunkModes">
            {modes.map((k) => (
              <button data-mode={k} key={k} aria-pressed={paint === k} onClick={() => setPaint(k)}>
                {modeNames[k]}
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="chunkCoords">
            {['X', 'Z'].map((axis, i) => (
              <label key={axis}>
                {axis}
                <input
                  type="number"
                  step="1"
                  aria-label={'区块 ' + axis}
                  value={draft[i]}
                  onChange={(e) => change(e.target.value, i)}
                />
              </label>
            ))}
            <span>{selected.size ? '已选 ' + selected.size + ' 格' : '当前格'}</span>
          </div>
          {valid ? (
            <ChunkButtons run={run} x={x} z={z} keys={selected} />
          ) : (
            <p>请输入有效的世界区块整数坐标。</p>
          )}
        </>
      )}
      {custom && (
        <button className="unpin" onClick={() => run.setChunks(editPlan(plan, target))}>
          取消所选格的手动设置
        </button>
      )}
      <div className="mapPresets">
        <strong>运算预设</strong>
        <button
          aria-pressed={!plan.fixed && !plan.center}
          disabled={!ready}
          onClick={() => run.setChunks({ overrides: plan.overrides })}
        >
          自由运行
        </button>
        <button
          aria-pressed={!!plan.fixed}
          disabled={!ready || !tiles.size}
          onClick={() =>
            run.setChunks({ fixed: fixedArea(tiles.values()), overrides: plan.overrides })
          }
        >
          固定范围
        </button>
      </div>
      <p>
        {plan.fixed
          ? '以设置时占用的区块为准，外围一圈仅运算方块，更远处边界加载。再次点击可重新划定。'
          : plan.center
            ? '仅中心区块运行实体，外围一圈仅运算方块，更远处边界加载。'
            : '进入新区块的实体和方块继续运行。'}
      </p>
      <p>紫角标记手动设置，优先于预设。切换会暂停播放，重置保留运算设置。</p>
      <div className="originActions">
        <button
          disabled={!ready || !valid || target.size > 1}
          title="以所选单个区块为中心"
          onClick={() => run.setChunks({ center: [x, z], overrides: plan.overrides })}
        >
          设为运算中心
        </button>
        <button
          disabled={!ready || (!plan.center && !plan.fixed && !hasManual)}
          title="清空所有手动设置并自由运行"
          onClick={() => run.setChunks({})}
        >
          全部运行
        </button>
      </div>
    </div>
  )
}

export function ChunkPanel({ run }: { run: Session }) {
  const map = run.map
  useSyncExternalStore(map.subscribe, map.snapshot)
  const [open, setOpen] = useState(map.open)
  useLayoutEffect(() => {
    map.visible = open
    map.emit()
    return () => {
      map.visible = false
      map.hover = undefined
      map.emit()
    }
  }, [open, map])
  const count = Object.keys(map.plan.overrides ?? {}).length
  return (
    <details
      className="placement chunkPanel"
      open={open}
      onToggle={(e) => {
        map.open = e.currentTarget.open
        setOpen(map.open)
      }}
    >
      <summary>
        区块运算 ·{' '}
        {map.plan.center
          ? '中心 ' + map.plan.center.join(',')
          : map.plan.fixed
            ? '固定范围'
            : '自由运行'}
        {count ? ' · 自定义 ' + count + ' 格' : ''}
      </summary>
      {open && <MapEditor run={run} />}
    </details>
  )
}
