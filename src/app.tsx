import { useEffect, useRef, useState, useMemo, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { demo } from './demo'
import { Stage, download } from './stage'
import { Pack } from './assets'
import { decode, simple, diff, signLines, type Scene, type Part } from './litematic'
import { names, isStorage, color, xyzText } from './models'
import { network, known } from './inspection'
import { Slices, Tools, Store, Details } from './panels'
import {
  emptyLibrary,
  readLibrary,
  saveLibrary,
  remember,
  forget,
  restore,
  type RecordInfo,
} from './library'
import { changes, included, type Filters } from './mesh'

const icons = {
  cube: 'M12 2 2 7.5v9L12 22l10-5.5v-9L12 2Zm0 20V12L2 7.5M12 12l10-4.5',
  folder:
    'M2 6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Zm10 4v7m-3-3 3 3 3-3',
  pack: 'm12 3 10 5-10 5L2 8l10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5',
  save: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  reset: 'M9 3H3v6m12-6h6v6M3 15v6h6m6 0h6v-6M8 12h8m-4-4v8',
  grid: 'M3 3h18v18H3zm6 0v18m6-18v18M3 9h18M3 15h18',
  box: 'M3 4h18v16H3zM3 10h18m-11-2h4v4h-4z',
  entity: 'M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0ZM4 21v-2a8 6 0 0 1 16 0v2H4Z',
  border: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5m5-6h6v6H9z',
  diff: 'M4 4h7v16H4zm10 0h6v16h-6M7 12h1m8 0h2m-1-1v2',
  search: 'M4 10a6 6 0 1 0 12 0 6 6 0 1 0-12 0Zm11 5 6 6',
  close: 'm6 6 12 12M6 18 18 6',
  arrow: 'm9 6 6 6-6 6',
  shield: 'M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5Zm-4 9 3 3 5-5',
  down: 'm6 9 6 6 6-6',
  file: 'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h5',
  more: 'M5 12h14m-7-7v14',
}
function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={icons[name]} />
    </svg>
  )
}
function Button({
  icon,
  tip,
  on,
  run,
  children,
}: {
  icon: keyof typeof icons
  tip: string
  on?: boolean
  run: () => void
  children?: ReactNode
}) {
  return (
    <button type="button" title={tip} aria-label={tip} aria-pressed={on} onClick={run}>
      <Icon name={icon} />
      {children}
    </button>
  )
}
const defaults = (s: Scene): Filters => ({
  lo: s.min,
  hi: s.max,
  axis: 1,
  single: false,
  quantities: true,
  fillId: '',
  opacity: 0.055,
  signal: false,
  logic: false,
  flow: false,
  power: false,
  machinery: false,
  xray: false,
  motion: false,
  invisible: true,
  arrows: false,
  inventory: false,
  entities: true,
  boxes: false,
  grid: false,
})
const example = demo()
const tabs = ['检查', '材料', '实体', '对比', '图层']
const count = (p: Part) => p.items.reduce((a, b) => a + b.count, 0)
function totals(ids: [string, number][]) {
  const m = new Map<string, number>()
  for (const [id, n] of ids) m.set(id, (m.get(id) ?? 0) + n)
  return [...m].sort((a, b) => b[1] - a[1])
}
function exportList(s: Scene, list: [string, number][], storage: [string, number][]) {
  const rows = ['类型,ID,数量']
  for (const [category, items] of [
    ['方块', list],
    ['库存', storage],
  ] as const)
    for (const [id, n] of items)
      rows.push(
        [category, '"' + id.replaceAll('"', '""').replace(/^([=+@-])/, "'$1") + '"', n].join(','),
      )
  download(new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv' }), s.name + '.csv')
}
function App() {
  const node = useRef<HTMLDivElement>(null),
    stage = useRef<Stage | null>(null)
  const fileInput = useRef<HTMLInputElement>(null),
    jarInput = useRef<HTMLInputElement>(null),
    cmpInput = useRef<HTMLInputElement>(null)
  const [data, setData] = useState(example),
    [f, setF] = useState(defaults(example)),
    [pack, setPack] = useState<Pack>()
  const [sel, setSel] = useState<Part>(),
    [tab, setTab] = useState(0)
  const [other, setOther] = useState<Scene>(),
    [q, search] = useState(''),
    [exportOpen, menu] = useState(false)
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(''),
    [drag, dragging] = useState(false)
  const [fallback, setFallback] = useState(0),
    [view, changeView] = useState('iso')
  const [lib, setLib] = useState(emptyLibrary),
    [manager, manage] = useState(false)
  const [cacheOK, cacheAvailable] = useState(true)
  const [rememberNext, setRememberNext] = useState(false)
  const [overlay, setOverlay] = useState(false)
  const [basePack, setBasePack] = useState<Pack>()
  const [notice, note] = useState('')
  const net = useMemo(() => network(data.parts), [data])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        manage(false)
        menu(false)
        select()
        setError('')
        patch({ path: undefined })
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  useEffect(() => {
    void action('正在检查本机材质…', async () => {
      let saved
      try {
        saved = await readLibrary()
      } catch {
        cacheAvailable(false)
        return
      }
      setLib(saved)
      const entry = saved.list.find((e) => e.key === saved.selected)
      if (entry) {
        const next = await restore(entry)
        await next.prepare(example.parts)
        setPack(next)
        setBasePack(next)
      }
    })
  }, [])
  async function chooseSaved(entry: RecordInfo) {
    await action('正在加载本机材质…', async () => {
      const next = await restore(entry)
      await next.prepare(data.parts.concat(other?.parts ?? []))
      setLib(await saveLibrary({ ...lib, selected: entry.key }))
      setPack(next)
      setBasePack(next)
      manage(false)
    })
  }
  async function unload() {
    setPack(undefined)
    setBasePack(undefined)
    if (cacheOK)
      try {
        setLib(await saveLibrary({ ...lib, selected: '' }))
      } catch {
        cacheAvailable(false)
      }
  }
  const last = useRef<Scene | null>(null)
  const blocks = useMemo(() => data.parts.filter((p) => p.kind === 'block'), [data])
  const entities = useMemo(() => data.parts.filter((p) => p.kind === 'entity'), [data])
  const stores = useMemo(() => data.parts.filter(isStorage), [data])
  const goods = useMemo(
    () => totals(stores.flatMap((p) => p.items.map((i) => [i.id, i.count] as [string, number]))),
    [stores],
  )
  const materials = useMemo(() => {
    const pairs = blocks.map((p) => [p.id, 1] as [string, number])
    if (data.lights) pairs.push(['minecraft:light', data.lights])
    return totals(pairs)
  }, [blocks, data])
  const extent = useMemo(
    () =>
      !other
        ? data
        : {
            ...data,
            min: data.min.map((n, i) => Math.min(n, other.min[i])) as Scene['min'],
            max: data.max.map((n, i) => Math.max(n, other.max[i])) as Scene['max'],
          },
    [data, other],
  )
  const display = f.changes ? extent : data
  const comparison = useMemo(() => (other ? diff(data, other) : null), [data, other])
  const label = (id: string) =>
    pack?.lang['block.' + id.replace(':', '.')] ??
    pack?.lang['item.' + id.replace(':', '.')] ??
    pack?.lang['entity.' + id.replace(':', '.')] ??
    (Object.hasOwn(names, simple(id)) ? names[simple(id)] : simple(id))
  const glyph = (id: string) => {
    const url = pack?.icon(id)
    return url ? (
      <img className="item" src={url} alt="" />
    ) : (
      <span
        className="chip"
        style={{ backgroundColor: '#' + color(id).toString(16).padStart(6, '0') }}
      />
    )
  }
  const patch = (d: Partial<Filters>) => setF((prev) => ({ ...prev, ...d }))
  const select = (p?: Part, focus = false) => {
    setF((prev) => (prev.path ? { ...prev, path: undefined } : prev))
    document.querySelector('article')?.scrollTo(0, 0)
    setSel(p)

    setTab(0)
    search('')
    if (p && focus) {
      setF((prev) => ({
        ...prev,
        lo: prev.lo.map((n, i) => Math.min(n, Math.floor(p.pos[i]))) as Filters['lo'],
        hi: prev.hi.map((n, i) => Math.max(n, Math.floor(p.pos[i]))) as Filters['hi'],
        single: false,
        invisible: p.nbt?.Invisible ? true : prev.invisible,
        fillId: p.items.some((t) => t.id === prev.fillId) ? prev.fillId : '',
        entities: prev.entities || p.kind === 'entity',
        changes: prev.changes?.has(p) ? prev.changes : undefined,
      }))
      stage.current?.mark(p, true)
    }
  }
  useEffect(() => {
    try {
      stage.current = new Stage(node.current!, select)
    } catch {
      setError('无法启动 WebGL 2，请在 Chrome 或 Edge 中启用图形加速后重新打开。')
    }
    return () => stage.current?.dispose()
  }, [])
  useEffect(() => {
    const s = stage.current
    if (!s) return
    try {
      setFallback(s.update(display, f, net, pack, last.current !== display))
      last.current = display
      s.mark(sel && included(sel, f) ? sel : undefined)
    } catch (e) {
      setError(String(e))
    }
  }, [display, f, pack])
  useEffect(() => {
    stage.current?.mark(sel && included(sel, f) ? sel : undefined)
  }, [sel])
  useEffect(() => () => pack?.dispose(), [pack])
  async function action(message: string, fn: () => Promise<void>) {
    if (busy) return
    setBusy(message)
    setError('')
    menu(false)
    try {
      await new Promise((r) => setTimeout(r, 20))
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy('')
    }
  }
  async function load(file?: File, compare = false) {
    if (!file) return
    await action('正在读取 ' + file.name, async () => {
      if (file.size > 160 * 1024 * 1024) throw Error('文件过大')
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (/\.(jar|zip)$/i.test(file.name) && !compare) {
        const isOverlay = overlay && basePack && file.name.toLowerCase().endsWith('.zip')
        const next = new Pack(
          isOverlay ? basePack!.title + ' + ' + file.name : file.name,
          bytes,
          isOverlay ? basePack : undefined,
        )
        await next.prepare(data.parts.concat(other?.parts ?? []))
        if (!isOverlay) setBasePack(next)
        setPack(next)
        manage(false)
        setOverlay(false)
        if (cacheOK && rememberNext) setLib(await remember(lib, next))
        return
      }
      if (!/\.litematic$/i.test(file.name)) throw Error('请选择 .litematic 投影')
      const next = decode(bytes, file.name)
      const entry =
        lib.auto &&
        next.version &&
        !compare &&
        next.version !== pack?.version &&
        lib.list.find((e) => e.version === next.version)
      if (entry) {
        const restored = await restore(entry)
        await restored.prepare(next.parts)
        setBasePack(restored)
        setPack(restored)
        setLib(await saveLibrary({ ...lib, selected: entry.key }))
      } else if (pack) await pack.prepare(next.parts)
      select()
      if (compare) {
        setOther(next)
        patch({ changes: undefined, lo: data.min, hi: data.max, single: false })
        setTab(3)
        return
      }
      setOther(undefined)
      setF((prev) => ({
        ...defaults(next),
        opacity: prev.opacity,
        quantities: prev.quantities,
        signal: prev.signal,
        logic: prev.logic,
        power: prev.power,
        flow: prev.flow,
        machinery: prev.machinery,
      }))
      setData(next)
      changeView('iso')
    })
  }
  const pick = (type: 'file' | 'jar' | 'diff') => ({
    type: 'file',
    hidden: true,
    accept: type === 'jar' ? '.jar,.zip' : '.litematic',
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      void load(e.target.files?.[0], type === 'diff')
      e.target.value = ''
    },
  })
  const save = (video: boolean) =>
    action(video ? '录制旋转视图…' : '生成高清图…', async () =>
      stage.current?.export(video, data.name.replace(/\.litematic$/i, '')),
    )
  const toggleDiff = () => {
    if (!comparison) return
    const map = new Map<Part, number>()
    for (const key of ['added', 'removed', 'changed'] as const)
      for (const p of comparison[key]) map.set(p, changes[key])
    const scene = f.changes ? data : extent
    patch({
      changes: f.changes ? undefined : map,
      lo: scene.min,
      hi: scene.max,
      single: false,
      path: undefined,
    })
    setSel(undefined)
  }
  const rows = (items: Part[]) => {
    const filtered = items.filter(
      (p) =>
        !q ||
        (label(p.id) + p.id + xyzText(p.pos) + p.items.map((i) => i.id + label(i.id)).join())
          .toLowerCase()
          .replaceAll(' ', '')
          .includes(q.toLowerCase().replaceAll(' ', '')),
    )
    return (
      <>
        {filtered.slice(0, 300).map((p, i) => (
          <button className="row" key={i} onClick={() => select(p, true)}>
            {glyph(p.id)}
            <span>
              {label(p.id)}
              <small>{xyzText(p.pos)}</small>
            </span>
            {isStorage(p) && <b>{known(p) ? count(p) : '?'}</b>}
            <Icon name="arrow" />
          </button>
        ))}
        {filtered.length > 300 && <p>显示前 300 项，共 {filtered.length} 项。可按名称或坐标筛选。</p>}
      </>
    )
  }
  const focusView = (v: string) => {
    changeView(v)
    stage.current?.view(v)
  }
  const filterBox = (
    <label className="search">
      <Icon name="search" />
      <input placeholder="搜索名称、ID 或坐标" value={q} onChange={(e) => search(e.target.value)} />
    </label>
  )
  function inspector(p: Part) {
    const k = simple(p.id)
    return (
      <>
        <div className="head">
          {glyph(p.id)}
          <strong>{label(p.id)}</strong>
          <Button icon="close" tip="取消选择" run={() => select()} />
        </div>
        <code>{p.id}</code>
        <dl>
          <dt>坐标 XYZ</dt>
          <dd>{xyzText(p.pos)}</dd>
          <dt>区域</dt>
          <dd>{p.region}</dd>
        </dl>
        <button
          className="wide"
          onClick={() => {
            const layer = Math.floor(p.pos[f.axis])
            const lo = [...f.lo] as Filters['lo'],
              hi = [...f.hi] as Filters['hi']
            lo[f.axis] = hi[f.axis] = layer
            patch({ lo, hi, single: true })
          }}
        >
          只看所在 {'XYZ'[f.axis]} 层
        </button>
        {other && p.kind === 'block' && (
          <details open>
            <summary>版本对照 · 当前坐标</summary>
            {[data, other].map((src, i) => {
              const obj = src.parts.find((v) => v.kind === 'block' && v.pos.join() === p.pos.join())
              return (
                <section key={i}>
                  <h3>
                    {i ? '新版' : '旧版'} · {obj ? label(obj.id) : '空气'}
                  </h3>
                  {obj && (
                    <>
                      <code>{obj.id}</code>
                      <pre>{JSON.stringify(obj.state, null, 2)}</pre>
                      {isStorage(obj) && (
                        <p>
                          {known(obj)
                            ? obj.items
                                .map((t) => t.slot + ' ' + label(t.id) + ' ×' + t.count)
                                .join(' / ') || '空'
                            : '未记录'}
                        </p>
                      )}
                    </>
                  )}
                </section>
              )
            })}
          </details>
        )}
        <Details p={p} label={label} glyph={glyph} />
        {isStorage(p) && (
          <Store
            key={p.pos.join() + p.id}
            p={p}
            net={net}
            label={label}
            glyph={glyph}
            patch={patch}
            f={f}
            select={select}
          />
        )}
        {p.nbt?.Item?.id && (
          <div className="summary">
            {glyph(p.nbt.Item.id)}
            {label(p.nbt.Item.id)} × {p.nbt.Item.count ?? p.nbt.Item.Count ?? 1}
          </div>
        )}
        {k.endsWith('sign') &&
          [false, true].map((back) => (
            <section key={String(back)}>
              <h3>{back ? '背面' : '正面'}</h3>
              <pre>{signLines(p.nbt, back).join('\n')}</pre>
            </section>
          ))}
        {!!Object.keys(p.state).length && (
          <>
            <h3>方块状态</h3>
            <dl>
              {Object.entries(p.state).map(([name, val]) => (
                <div className="pair" key={name}>
                  <dt>{name}</dt>
                  <dd>{String(val)}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
        {p.nbt && (
          <details>
            <summary>原始 NBT 数据</summary>
            <pre>{JSON.stringify(p.nbt, null, 2).slice(0, 32000)}</pre>
          </details>
        )}
      </>
    )
  }
  return (
    <main
      onDragOver={(e) => {
        e.preventDefault()
        dragging(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) dragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        dragging(false)
        void load(e.dataTransfer.files[0])
      }}
    >
      <input ref={fileInput} {...pick('file')} />
      <input ref={jarInput} {...pick('jar')} />
      <input ref={cmpInput} {...pick('diff')} />
      <header>
        <div className="brand">
          <span>
            <Icon name="cube" />
          </span>
          Redstone Lens
        </div>
        <div className="filename" title={data.name}>
          <Icon name="file" />
          <strong>{data.name}</strong>
        </div>
        <div className="actions">
          <Button
            icon="pack"
            tip="材质管理"
            run={() => {
              manage(true)
              note('')
            }}
          >
            {pack ? '管理材质' : '加载材质'}
          </Button>
          <Button icon="save" tip="导出" run={() => menu(!exportOpen)}>
            导出
            <Icon name="down" />
          </Button>
          {exportOpen && (
            <div className="menu">
              <button onClick={() => void save(false)}>透明 PNG</button>
              <button onClick={() => void save(true)}>旋转视频 WebM</button>
              <button
                onClick={() => {
                  exportList(data, materials, goods)
                  menu(false)
                }}
              >
                方块与库存 CSV
              </button>
            </div>
          )}
          <button className="primary" onClick={() => fileInput.current?.click()}>
            <Icon name="folder" />
            打开投影
          </button>
        </div>
      </header>
      <div className="body">
        <section className="viewer" onClick={() => menu(false)}>
          <div id="stage" ref={node} />
          <div className="views">
            {[
              ['iso', '立体'],
              ['top', '俯视'],
              ['front', '正视'],
              ['side', '侧视'],
            ].map(([k, t]) => (
              <button key={k} aria-pressed={k === view} onClick={() => focusView(k)}>
                {t}
              </button>
            ))}
          </div>
          <div className="tools">
            <Button
              icon="pack"
              tip="工程图层"
              on={tab === 4}
              run={() => {
                setTab(4)
                document.querySelector('article')?.scrollTo(0, 0)
              }}
            />
            <Button icon="reset" tip="重置视角" run={() => focusView('iso')} />
            <Button
              icon="grid"
              tip="区块网格（投影原点对齐）"
              on={f.grid}
              run={() => patch({ grid: !f.grid })}
            />
            <Button
              icon="box"
              tip="容器透视"
              on={f.inventory}
              run={() => {
                patch({ inventory: !f.inventory })
                select()
              }}
            />
            <Button
              icon="entity"
              tip="显示实体"
              on={f.entities}
              run={() => patch({ entities: !f.entities })}
            />
            <Button
              icon="border"
              tip="实体范围示意"
              on={f.boxes}
              run={() => patch({ boxes: !f.boxes, entities: true })}
            />
          </div>
          <div className="renderMode">
            <i />
            {pack ? '本地材质' : '简化模型'}
          </div>
          {f.changes && (
            <button className="badge" onClick={toggleDiff}>
              差异视图 ×
            </button>
          )}
          <Slices f={f} patch={patch} data={display} sel={sel} />
          <div className="hint">左键旋转　·　中键平移　·　滚轮缩放　·　双击聚焦　·　↑ ↓ 换层</div>
        </section>
        <aside>
          <div className="stats">
            {[
              ['方块', blocks.length + (data.lights ?? 0)],
              ['容器', stores.length],
              ['实体', entities.length],
            ].map(([t, v]) => (
              <div key={t}>
                <strong>{v}</strong>
                <span>{t}</span>
              </div>
            ))}
          </div>
          <nav>
            {tabs.map((t, i) => (
              <button
                key={t}
                aria-pressed={tab === i}
                onClick={() => {
                  setTab(i)
                  search('')
                  document.querySelector('article')?.scrollTo(0, 0)
                }}
              >
                {t}
              </button>
            ))}
          </nav>
          <article>
            {tab === 4 && <Tools f={f} patch={patch} goods={goods} label={label} />}

            {tab === 0 &&
              (sel ? (
                inspector(sel)
              ) : (
                <>
                  <h3>投影信息</h3>
                  {!!net.warnings.length && (
                    <details>
                      <summary>检查提示 · {net.warnings.length}</summary>
                      {net.warnings.slice(0, 100).map(({ p, text }, i) => (
                        <button key={i} className="row" onClick={() => select(p, true)}>
                          {text} · {xyzText(p.pos)}
                        </button>
                      ))}
                    </details>
                  )}
                  {!!data.lights && (
                    <p>已隐藏 {data.lights} 个隐形光源。材料清单保留数量，差异视图忽略光源。</p>
                  )}
                  <dl>
                    <dt>尺寸 XYZ</dt>
                    <dd>{data.max.map((v, i) => v - data.min[i] + 1).join(' × ')}</dd>
                    <dt>作者</dt>
                    <dd>{data.author || '未记录'}</dd>
                    <dt>区域数</dt>
                    <dd>{data.regions}</dd>
                    <dt>数据版本</dt>
                    <dd>{data.version || '示例'}</dd>
                  </dl>
                  <button
                    className="wide"
                    aria-pressed={f.inventory}
                    onClick={() => patch({ inventory: !f.inventory })}
                  >
                    <Icon name="box" />
                    容器透视
                    <span className="switch" />
                  </button>
                  <h3>
                    容器定位 <b>{stores.length}</b>
                  </h3>
                  {filterBox}
                  {rows(stores)}
                  {!stores.length && <p>未识别出容器。点击视图中的任意方块检查状态。</p>}
                </>
              ))}
            {tab === 1 && (
              <>
                {filterBox}
                {[materials, goods].map((list, i) => (
                  <section key={i}>
                    <h3>
                      {i ? '容器填充物' : '投影方块'}
                      <b>{list.reduce((s, it) => s + it[1], 0)}</b>
                    </h3>
                    {list
                      .filter(([id]) => (id + label(id)).toLowerCase().includes(q.toLowerCase()))
                      .map(([id, n]) => (
                        <button
                          className="row"
                          key={id}
                          title={id}
                          onClick={() =>
                            select(
                              i
                                ? stores.find((p) => p.items.some((it) => it.id === id))
                                : blocks.find((p) => p.id === id),
                              true,
                            )
                          }
                        >
                          {glyph(id)}
                          <span>{label(id)}</span>
                          <b>{n}</b>
                        </button>
                      ))}
                  </section>
                ))}
                <p>方块按投影 ID 统计，含流体和多方块结构的各部分。库存仅统计文件中记录的直接内容。</p>
              </>
            )}
            {tab === 2 && (
              <>
                <h3>
                  实体列表 <b>{entities.length}</b>
                </h3>
                {filterBox}
                {rows(entities)}
                <p>
                  {entities.length
                    ? '实体位置取自投影，形状与范围为示意。点选查看原始数据。'
                    : '投影未记录实体。'}
                </p>
              </>
            )}
            {tab === 3 && (
              <>
                <h3>对比另一份投影</h3>
                <p>以投影原点对齐，比较方块、状态与方块实体数据。当前文件作为旧版。</p>
                <button className="wide" onClick={() => cmpInput.current?.click()}>
                  <Icon name="diff" />
                  选择新版投影
                </button>
                {other && comparison && (
                  <>
                    <p>{other.name}</p>
                    <button className="wide" onClick={toggleDiff} aria-pressed={!!f.changes}>
                      仅显示差异
                      <span className="switch" />
                    </button>
                    {filterBox}
                    {(['added', 'removed', 'changed'] as const).map((k, i) => (
                      <section key={k}>
                        <h3>
                          <i style={{ background: '#' + changes[k].toString(16) }} />
                          {['新增', '移除', '变更'][i]}
                          <b>{comparison[k].length}</b>
                        </h3>
                        {rows(comparison[k])}
                      </section>
                    ))}
                  </>
                )}
              </>
            )}
          </article>
          <div className="resource">
            {pack ? (
              <>
                <span>
                  {pack.title} · {fallback} 个简化方块
                  {pack.version && data.version && pack.version !== data.version
                    ? ' · 数据版本不匹配'
                    : ''}
                </span>
                <Button icon="close" tip="卸载材质" run={() => void unload()} />
              </>
            ) : (
              <button onClick={() => manage(true)}>加载本机游戏 JAR 可显示原版方块材质</button>
            )}
          </div>
        </aside>
      </div>
      <footer>
        <span>
          <Icon name="shield" />
          仅在本机处理
        </span>
        <span>拖入 .litematic 打开投影</span>
        <span>v0.2.0</span>
      </footer>
      {manager && (
        <div className="shade" onClick={() => manage(false)}>
          <section
            role="dialog"
            aria-label="材质管理"
            className="manager"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="head">
              <Icon name="pack" />
              <strong>材质管理</strong>
              <Button icon="close" tip="关闭材质管理" run={() => manage(false)} />
            </div>
            <p>
              客户端 JAR
              只用于读取模型与贴图。记忆功能会将筛选后的资源保存在当前浏览器，不会保存投影或游戏代码。
            </p>
            <div className="cacheRow">
              <button
                className="primary"
                onClick={() => {
                  setOverlay(false)
                  jarInput.current?.click()
                }}
              >
                导入 JAR 或完整包
              </button>
              <button
                disabled={!basePack}
                onClick={() => {
                  setOverlay(true)
                  jarInput.current?.click()
                }}
              >
                叠加资源包 ZIP
              </button>
            </div>
            {cacheOK ? (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={rememberNext}
                    onChange={(e) => setRememberNext(e.target.checked)}
                  />
                  记住接下来导入的材质
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={lib.auto}
                    onChange={(e) => {
                      const auto = e.target.checked
                      void action('保存偏好…', async () => setLib(await saveLibrary({ ...lib, auto })))
                    }}
                  />
                  按投影数据版本自动匹配
                </label>
              </>
            ) : (
              <p>浏览器无法使用本地数据库，本次仍可加载材质。</p>
            )}
            {pack && (
              <div className="cacheRow">
                <span>
                  {pack.title} · {pack.version || '版本未知'}
                </span>
                {cacheOK && (
                  <button
                    onClick={() =>
                      void action('保存中…', async () => {
                        setLib(await remember(lib, pack))
                        note('已记住当前材质')
                      })
                    }
                  >
                    记住当前材质
                  </button>
                )}
              </div>
            )}
            <h3>
              本机已保存 <b>{lib.list.length}</b>
            </h3>
            {lib.list.map((entry) => (
              <div className="cacheRow" key={entry.key}>
                <button
                  aria-pressed={pack?.title === entry.title}
                  onClick={() => void chooseSaved(entry)}
                >
                  {entry.title} · {entry.version || '未知'}
                </button>
                <button
                  onClick={() =>
                    void action('移除缓存…', async () => setLib(await forget(lib, entry.key)))
                  }
                >
                  移除
                </button>
              </div>
            ))}
            {notice && <p>{notice}</p>}
            <button
              className="wide"
              onClick={() => {
                void unload()
                manage(false)
              }}
            >
              切换到简化模型
            </button>
          </section>
        </div>
      )}
      {error && (
        <div role="alert">
          {error}
          <Button icon="close" tip="关闭提示" run={() => setError('')} />
        </div>
      )}
      {(drag || busy) && (
        <div className="overlay">
          <Icon name="cube" />
          {busy || '松开以打开本地文件'}
        </div>
      )}
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
