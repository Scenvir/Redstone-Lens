import { RegionView } from './region-view'
import { regionLayers, type RegionFocus } from './region-model'
import { useEffect, useRef, useState, useMemo, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { assess, rules, type ThrowChoice } from './compatibility'
import {
  encodeRecording,
  decodeRecording,
  lensVersion,
  recordLimit,
  type Recording,
} from './recording'
import { SeedPanel } from './seed-panel'
import { Editor } from './editor'
import { NewProject } from './new-project'
import { useDraftSafety, WorkspaceHelp } from './draft-safety'
import { createSchematic, exportSchematic, fileStem, type Blank } from './schematic'
import { applyDraft, editDelta, type Draft } from './editing'
import { demo } from './demo'
import { gravityBlock } from './gravity'
import { canShed } from './fragile'
import {
  Session,
  LiveInspector,
  LiveRows,
  SimulationPanel,
  Transport,
  ResetDialog,
} from './playback'
import { Scope, DebugPanel, Pins } from './scope'
import { requireSimulationSize } from './limits'
import { sensitivities, speeds, typing, type Flight } from './flight'
import { Metrics } from './metrics'
import { Stage, download } from './stage'
import { worldChunk } from './placement'
import { iconRegion, Pack } from './assets'
import { defaultSeed, validSeed } from './random'
import { csvId, decode, simple, diff, signLines, type Scene, type Part } from './litematic'
import { names, isStorage, color, xyzText } from './models'
import { mechanics } from './vanilla'
import { network, known } from './inspection'
import { GlassControl, Slices, Tools, Store, Details, WorldOrigin, Coordinates } from './panels'
import {
  emptyLibrary,
  readLibrary,
  saveLibrary,
  remember,
  forget,
  restore,
  type RecordInfo,
} from './library'
import { changes, included, FaceLimitError, type Filters } from './mesh'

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
  origin: [0, 0, 0],
})
const example = demo()
const tabs = ['检查', '材料', '实体', '对比', '图层', '模拟']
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
    for (const [id, n] of items) rows.push([category, csvId(id), n].join(','))
  download(new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv' }), s.name + '.csv')
}
function App() {
  const node = useRef<HTMLDivElement>(null),
    stage = useRef<Stage | null>(null)
  const fileInput = useRef<HTMLInputElement>(null),
    jarInput = useRef<HTMLInputElement>(null),
    overlayInput = useRef<HTMLInputElement>(null),
    cmpInput = useRef<HTMLInputElement>(null)
  const [source, setData] = useState(example),
    [f, setF] = useState(defaults(example)),
    [pack, setPack] = useState<Pack>()
  const [editing, setEditing] = useState(false)
  const [regionFocus, setRegionFocus] = useState<RegionFocus>()
  const [creating, setCreating] = useState(false)
  const [help, showHelp] = useState(false)
  const [editFile, setEditFile] = useState(0)
  const [draft, setDraft] = useState<Draft>({ base: example, past: [], future: [] })
  const [run, setRun] = useState<Session>()
  const originalFile = useRef<Uint8Array | undefined>(undefined)
  const [opening, setOpening] = useState<AbortController>()
  const [throwChoice, setThrowChoice] = useState<ThrowChoice>('auto')
  const { label: versionName, legacyThrow, fixedHitMargin } = rules(source.version, throwChoice)
  const [physics, setPhysics] = useState(true)
  const [transport, setTransport] = useState(true)
  const [noDrops, setNoDrops] = useState(false)
  const [explosions, setExplosions] = useState(false)
  const [seedInput, setSeedInput] = useState('')
  const [waterFlow, setWaterFlow] = useState(false)
  const [daylight, setDaylight] = useState(false)
  const [refreshOnLoad, setRefreshOnLoad] = useState(false)
  const [scopeOpen, setScopeOpen] = useState(false)
  function openScope() {
    setScopeOpen(true)
    setTab(3)
    document.querySelector('article')?.scrollTo(0, 0)
  }
  function openLog() {
    openScope()
    requestAnimationFrame(() => {
      const article = document.querySelector('article')
      const target =
        article?.querySelector('.updateRow[data-stop=true]') ??
        article?.querySelector('.updateHeading')
      if (!article || !target) return
      const y = target.getBoundingClientRect().top - article.getBoundingClientRect().top
      article.scrollTop += Math.max(0, y - Math.max(0, article.clientHeight - 185))
    })
  }
  const data = run?.scene ?? source
  const large = source.parts.length > 80_000
  const savedFilters = useRef<Filters | undefined>(undefined)
  useEffect(() => () => run?.close(), [run])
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
  const [flight, setFlight] = useState<Flight['status']>()
  const [metrics, setMetrics] = useState(false)
  const flying = !!flight?.active
  const [reset, setReset] = useState<{ origin?: Filters['origin'] }>()
  function requestReset(origin?: Filters['origin']) {
    run?.pause()
    setReset({ origin })
  }
  const blocked = !!reset || creating || help || !!busy || manager || exportOpen || drag
  const [cacheOK, cacheAvailable] = useState(true)
  const [rememberNext, setRememberNext] = useState(false)
  const [basePack, setBasePack] = useState<Pack>()
  const [notice, note] = useState('')
  const [recordVersion, setRecordVersion] = useState<string>()
  const safety = useDraftSafety(draft, () =>
    encodeRecording(source.name, originalFile.current, editRecord()),
  )
  function openHelp() {
    menu(false)
    run?.pause()
    showHelp(true)
  }
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (blocked || e.defaultPrevented || e.isComposing || e.altKey) return
      if (e.code === 'F1') {
        e.preventDefault()
        if (!e.repeat) openHelp()
      } else if (e.code === 'KeyS' && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
        e.preventDefault()
        if (!e.repeat && !stage.current?.flight.aiming) saveRecording()
      }
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  })
  const net = useMemo(
    () => run?.net ?? network(editing && !f.signal ? [] : data.parts),
    [data, run, editing, f.signal],
  )

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (stage.current?.flight.active) {
          manage(false)
          menu(false)
          return
        }
        manage(false)
        menu(false)
        pickPart.current()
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
      await next.prepare(
        data.parts.concat(other?.parts ?? []),
        !!run,
        run?.noDrops ? undefined : run?.scene.version,
      )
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
  const statsNeeded = !editing || exportOpen
  const blocks = useMemo(
    () => (statsNeeded ? data.parts.filter((p) => p.kind === 'block' && !p.synthetic) : []),
    [data, statsNeeded],
  )
  const entities = useMemo(
    () => (statsNeeded ? data.parts.filter((p) => p.kind === 'entity' && !p.synthetic) : []),
    [data, statsNeeded],
  )
  const stores = useMemo(
    () => (statsNeeded ? data.parts.filter(isStorage) : []),
    [data, statsNeeded],
  )
  const hasOutput = stores.some(
    (p) => ['dropper', 'dispenser'].includes(simple(p.id)) || p.id.endsWith('shulker_box'),
  )
  const hasTransport =
    hasOutput ||
    stores.some((p) =>
      [
        'hopper',
        'furnace',
        'blast_furnace',
        'smoker',
        'jukebox',
        'hopper_minecart',
        'chest_minecart',
      ].includes(simple(p.id)),
    )
  const initialParts = run?.sourceParts ?? source.parts
  const hasTnt = useMemo(
    () => source.parts.some((p) => p.kind === 'block' && p.id === 'minecraft:tnt'),
    [source],
  )
  const hasGravity = useMemo(
    () => source.parts.some((p) => p.kind === 'block' && gravityBlock(simple(p.id))),
    [source],
  )
  const canDrop = useMemo(
    () =>
      (waterFlow ||
        source.parts.some(
          (p) => p.id === 'minecraft:piston' || p.id === 'minecraft:sticky_piston',
        )) &&
      source.parts.some((p) => canShed(simple(p.id)) || p.id.endsWith('shulker_box')),
    [waterFlow, source],
  )
  const useBlasts = physics && hasTnt && explosions
  const showSeed = useMemo(
    () =>
      hasTnt ||
      canDrop ||
      hasTransport ||
      source.parts.some(
        (p) =>
          p.id === 'minecraft:composter' ||
          p.id === 'minecraft:crafter' ||
          p.id.endsWith('_minecart') ||
          p.id === 'minecraft:dispenser' ||
          p.id === 'minecraft:dropper' ||
          p.id.endsWith('shulker_box'),
      ),
    [source, hasTransport, hasTnt, canDrop],
  )
  const seed =
    showSeed && seedInput !== '' ? Number(seedInput) : useBlasts ? defaultSeed : undefined
  const invalidSeed =
    seed !== undefined && (!validSeed(seed) || (seedInput !== '' && !/^\d+$/.test(seedInput)))
  const assessment = useMemo(
    () =>
      editing
        ? undefined
        : assess(initialParts, physics, transport, source.version, {
            waterFlow,
            explosions: useBlasts,
            daylight,
            noDrops,
            playerThrows: run?.playerThrows,
          }),
    [
      initialParts,
      physics,
      transport,
      editing,
      source.version,
      waterFlow,
      useBlasts,
      daylight,
      noDrops,
      run,
    ],
  )
  const hasWater = useMemo(
    () =>
      source.parts.some(
        (p) =>
          [
            'minecraft:water',
            'minecraft:lava',
            'minecraft:bubble_column',
            'minecraft:dispenser',
          ].includes(p.id) || p.state.waterlogged === 'true',
      ),
    [source],
  )
  const hasDetector = useMemo(
    () => source.parts.some((p) => p.id === 'minecraft:daylight_detector'),
    [source],
  )
  function goods() {
    return totals(
      stores.flatMap((p) => p.items.map((i) => [i.id, i.count] as [string, number])),
    )
  }
  const live = (render: () => React.ReactNode) =>
    run ? <LiveRows run={run}>{render}</LiveRows> : render()
  function materials() {
    if (run) return run.materials()
    const pairs = blocks.map((p) => [p.id, 1] as [string, number])
    if (data.lights) pairs.push(['minecraft:light', data.lights])
    return totals(pairs)
  }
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
  // Region isolation is a temporary viewer filter. Editing, comparison,
  // simulation, statistics and both save paths always use the full source.
  const showRegion = !run && !editing && tab === 4 && !f.changes
  useEffect(() => {
    if (!showRegion) setRegionFocus(undefined)
  }, [showRegion])
  useEffect(() => setRegionFocus(undefined), [editFile])
  const canvasScene = f.changes ? extent : data
  const layers = useMemo(
    () => (showRegion && regionFocus ? regionLayers(data, regionFocus) : undefined),
    [data, showRegion, regionFocus],
  )
  const display = layers?.display ?? canvasScene
  const comparison = useMemo(
    () => (other && !run && !editing ? diff(data, other) : null),
    [data, other, run, editing],
  )
  const label = (id: string) =>
    pack?.lang['block.' + id.replace(':', '.')] ??
    pack?.lang['item.' + id.replace(':', '.')] ??
    pack?.lang['entity.' + id.replace(':', '.')] ??
    (Object.hasOwn(names, simple(id)) ? names[simple(id)] : simple(id))
  const glyph = (id: string) => {
    const url = pack?.icon(id)
    const path = pack?.iconPath(id)
    const rect = iconRegion(path)
    if (url && rect) {
      const [x, y, w, h] = rect
      return (
        <span
          className="item"
          style={{
            backgroundImage: 'url(' + url + ')',
            backgroundSize: 100 / w + '% ' + 100 / h + '%',
            backgroundPosition: (100 * x) / (1 - w) + '% ' + (100 * y) / (1 - h) + '%',
          }}
        />
      )
    }
    return url ? (
      <img className="item" data-texture={path} data-icon={simple(id)} src={url} alt="" />
    ) : (
      <span
        className="chip"
        style={{ backgroundColor: '#' + color(id).toString(16).padStart(6, '0') }}
      />
    )
  }
  const patch = (d: Partial<Filters>) => setF((prev) => ({ ...prev, ...d }))
  const placement = (
    <WorldOrigin
      origin={f.origin}
      active={!!run}
      apply={(origin) => {
        if (run) requestReset(origin)
        else patch({ origin })
      }}
    />
  )
  const select = (p?: Part, focus = false) => {
    if (run && p) run.map.select(worldChunk(p.pos, run.origin), undefined, true)
    if (!p) run?.map.clearSelection()
    setF((prev) => (prev.path ? { ...prev, path: undefined } : prev))
    document.querySelector('article')?.scrollTo(0, 0)
    setSel(p)

    setTab(0)
    search('')
    if (p && focus) {
      setF((prev) => {
        // Focusing an already visible block must not rebuild the whole projection.
        if (
          p.kind === 'block' &&
          included(p, prev) &&
          !prev.single &&
          !prev.fillId &&
          !prev.changes &&
          !p.nbt?.Invisible
        )
          return prev
        return {
          ...prev,
          lo: prev.lo.map((n, i) => Math.min(n, Math.floor(p.pos[i]))) as Filters['lo'],
          hi: prev.hi.map((n, i) => Math.max(n, Math.floor(p.pos[i]))) as Filters['hi'],
          single: false,
          invisible: p.nbt?.Invisible ? true : prev.invisible,
          fillId: p.items.some((t) => t.id === prev.fillId) ? prev.fillId : '',
          entities: prev.entities || p.kind === 'entity',
          changes: prev.changes?.has(p) ? prev.changes : undefined,
        }
      })
      stage.current?.mark(p, true)
    }
  }
  // Stage lives across sessions. Keep picking bound to the active projection.
  const pickPart = useRef(select)
  pickPart.current = (p, focus) => {
    // The dimmed surroundings are only a visual reference. Clicking empty
    // space there must not unexpectedly switch tabs and end the inspection.
    if (!p && showRegion && regionFocus) return
    if (run?.map.visible && !focus) {
      if (p) run.map.select(worldChunk(p.pos, run.origin), undefined, true)
      else run.map.clearSelection()
      setSel(p)
      return
    }
    select(p, focus)
  }
  useEffect(() => {
    try {
      stage.current = new Stage(
        node.current!,
        (p, focus) => pickPart.current(p, focus),
        setFlight,
      )
    } catch {
      setError('无法启动 WebGL 2，请在 Chrome 或 Edge 中启用图形加速后重新打开。')
    }
    return () => stage.current?.dispose()
  }, [])
  useEffect(() => {
    const s = stage.current
    if (!s) return
    s.flight.blocked = blocked
    if (blocked) s.flight.release()
    s.flight.editing = editing
    if (s.flight.active) s.flight.invalidate()
    const shortcut = (e: KeyboardEvent) => {
      if (
        blocked ||
        typing(e.target) ||
        e.repeat ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        e.shiftKey ||
        e.isComposing
      )
        return
      if (e.code === 'KeyF') {
        e.preventDefault()
        s.toggleFlight()
      }
      if (e.code === 'F3') {
        e.preventDefault()
        setMetrics((value) => !value)
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [blocked, editing])
  useEffect(() => {
    stage.current?.bindMap(run?.map)
  }, [run])
  useEffect(() => {
    const s = stage.current
    if (!s) return
    s.interact = run ? (p) => run.use(p) : undefined
    try {
      setFallback(
        s.update(
          display,
          f,
          net,
          pack,
          last.current !== canvasScene && (!editing || !last.current),
          !!run,
          layers?.background,
          canvasScene,
        ),
      )
      last.current = canvasScene
      s.mark(sel && included(sel, f) ? sel : undefined)
    } catch (e) {
      s.resetScene()
      setFallback(0)
      if (layers?.background && e instanceof FaceLimitError) {
        setRegionFocus((current) => current && { ...current, mode: 'only' })
        setError('含其他分区的画面超过 160 万个面，已切换为单独查看。可缩小剖切范围后重试。')
      } else setError(String(e))
    }
  }, [display, canvasScene, layers, f, pack, editing])
  useEffect(() => {
    stage.current?.mark(sel && included(sel, f) ? sel : undefined)
  }, [sel])
  useEffect(() => () => pack?.dispose(), [pack])
  // A second drop or shortcut can arrive before React paints the busy overlay.
  const actionPending = useRef(false)
  async function action(message: string, fn: () => Promise<void>) {
    if (actionPending.current) return
    actionPending.current = true
    run?.pause()
    setBusy(message)
    setError('')
    menu(false)
    try {
      await new Promise((r) => setTimeout(r, 20))
      await fn()
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError'))
        setError(e instanceof Error ? e.message : String(e))
    } finally {
      actionPending.current = false
      setBusy('')
    }
  }
  const confidence = assessment && tab === 5 && (
    <div className="confidence">
      <div>
        投影保存版本 · {versionName ?? '未确认'}{' '}
        {source.version ? '(DataVersion ' + source.version + ')' : '（无版本号）'}
        <div>基础规则 · Java 版 26.4</div>
        <div>
          机制数据表 · Java {mechanics(source.version).name}
          {!versionName && (source.version ? '（未精确匹配）' : '（默认）')}
        </div>
        {physics && versionName === '1.21.4' && (
          <div>掉落物竖直阻力采用 1.21.4 的计算精度。</div>
        )}
        <div>唱片、配方、燃料、堆肥和树叶等按表选取。保存版本不能保证整机兼容。</div>
        {run && recordVersion && recordVersion !== lensVersion && (
          <p data-record-version={recordVersion}>
            这份记录由 Lens v{recordVersion} 保存。当前按 v{lensVersion}{' '}
            重新模拟，时序和结果可能变化。精确复现请用保存时的版本。
          </p>
        )}
      </div>
      {assessment.hasThrows && physics && (
        <>
          {!run && (
            <label>
              投掷物规则
              <select
                value={throwChoice}
                onChange={(e) => setThrowChoice(e.target.value as ThrowChoice)}
              >
                <option value="auto">自动</option>
                <option value="modern">现代 · 26.4</option>
                <option value="1.21.4">1.21.4</option>
                <option value="1.21.1">1.21.1</option>
                <option value="1.20.1">1.20.1</option>
              </select>
            </label>
          )}
          <p>
            {!versionName && throwChoice === 'auto' && '未匹配已测版本，默认采用现代规则。'}
            雪球、鸡蛋和末影珍珠按
            {legacyThrow
              ? legacyThrow + ' 先移动，再计算阻力和重力'
              : '现代规则先计算重力和阻力，再移动'}
            。实体命中判定{fixedHitMargin ? '外扩 0.3 格' : '随飞行时间外扩 0 至 0.3 格'}
            。投掷物选项不改变其他机制的版本。
          </p>
        </>
      )}
      <details>
        <summary>
          模拟可信度 · {assessment.limits ? assessment.limits + ' 类需复核' : '查看模拟范围'}
          {assessment.settings > 0 && ' · ' + assessment.settings + ' 类受设置影响'}
        </summary>
        <p>只检查投影初态和模拟选项。运行中的异常见「运行摘要」。样例通过不保证整机一致。</p>
        {assessment.notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
        {live(() =>
          assessment.sections.map(({ kind, label: heading, entries }) => (
            <div key={kind} data-assessment={kind}>
              <strong>
                {heading} · {entries.length} 类
              </strong>
              {entries.map(([message, { count, index }]) => {
                const p = data.parts[index]
                return (
                  <button key={message} disabled={!!p.hidden} onClick={() => select(p, true)}>
                    <span>
                      {message} × {count}
                    </span>
                    <small>
                      {p.hidden ? '示例已移除' : '定位示例'} · {label(p.id)} · 初始{' '}
                      {xyzText(initialParts[index].pos)}
                    </small>
                  </button>
                )
              })}
            </div>
          )),
        )}
      </details>
    </div>
  )
  function toggleEdit() {
    menu(false)
    setSel(undefined)
    setTab(5)
    if (!editing) {
      patch({
        changes: undefined,
        path: undefined,
        inventory: false,
        xray: false,
        fillId: '',
        entities: true,
        invisible: true,
      })
      document.querySelector('article')?.scrollTo(0, 0)
    }
    setEditing(!editing)
  }
  function edit(next: Draft) {
    if (next === draft) return
    const scene = applyDraft(source, draft, next)
    const lo: Scene['min'] = [...f.lo],
      hi: Scene['max'] = [...f.hi]
    for (let i = 0; i < 3; i++) {
      const clamp = (n: number) => Math.max(scene.min[i], Math.min(scene.max[i], n))
      if (f.single && i === f.axis) lo[i] = hi[i] = clamp(lo[i])
      else {
        lo[i] = lo[i] === source.min[i] ? scene.min[i] : clamp(lo[i])
        hi[i] = hi[i] === source.max[i] ? scene.max[i] : clamp(hi[i])
      }
    }
    setDraft(next)
    setData(scene)
    setSel(undefined)
    patch({ lo, hi })
  }
  const prepared = useRef<{ pack: Pack; parts: Part[] } | undefined>(undefined)
  useEffect(() => {
    if (!editing || !pack) {
      prepared.current = undefined
      return
    }
    let live = true
    const before = pack.images.size
    const delta =
      prepared.current?.pack === pack
        ? editDelta(source.parts, prepared.current.parts)
        : undefined
    prepared.current = { pack, parts: source.parts }
    void pack
      .prepare(delta?.added ?? source.parts)
      .then(() => {
        if (prepared.current?.pack === pack && before !== pack.images.size)
          setF((prev) => ({ ...prev }))
      })
      .catch((e) => {
        if (live) setError(String(e))
      })
    return () => {
      live = false
    }
  }, [editing, source, pack])
  function simulate() {
    void action('正在初始化电路…', () => startSession(source, f))
  }
  function restoreSource(
    target: Scene,
    saved: Recording,
    raw: Uint8Array | undefined,
    base: Scene,
    recovered = false,
  ) {
    run?.close()
    setRegionFocus(undefined)
    originalFile.current = raw
    setOther(undefined)
    setData(target)
    const next = { base, past: saved.edits ?? [], future: [] }
    setDraft(next)
    safety.reset(next, recovered)
    setPhysics(saved.physics)
    setTransport(saved.transport)
    setRefreshOnLoad(saved.refreshOnLoad)
    setDaylight(saved.daylight)
    setWaterFlow(!!saved.waterFlow)
    setExplosions(!!saved.explosions)
    setNoDrops(!!saved.noDrops)
    setSeedInput(saved.seed?.toString() ?? '')
    setThrowChoice(saved.throwChoice)
  }
  async function startSession(
    target: Scene,
    filters: Filters,
    saved?: Recording,
    raw?: Uint8Array,
    base?: Scene,
    savedVersion?: string,
  ) {
    requireSimulationSize(target.parts.length)
    if (!saved && invalidSeed) throw Error('模拟种子应为 0 到 4294967295 的整数。')
    const suppressDrops = saved ? !!saved.noDrops : physics && noDrops
    if (pack) await pack.prepare(target.parts, true, suppressDrops ? undefined : target.version)
    const session = new Session(
      target,
      saved?.physics ?? physics,
      (active, changed) => {
        try {
          stage.current?.refresh(active.scene, changed, active.net)
        } catch (e) {
          stage.current?.resetScene()
          throw e
        }
      },
      saved?.transport ?? transport,
      saved?.daylight ?? (hasDetector && daylight),
      filters.origin,
      saved?.refreshOnLoad ?? refreshOnLoad,
      saved?.throwChoice ?? throwChoice,
      saved,
      saved ? !!saved.waterFlow : hasWater && waterFlow,
      saved ? !!saved.explosions : useBlasts,
      saved ? saved.seed : seed,
      suppressDrops,
    )
    if (saved) {
      const controller = new AbortController()
      setOpening(controller)
      setBusy('正在恢复模拟 · ' + saved.tick + ' gt')
      try {
        await session.settled(controller.signal)
      } catch (error) {
        session.close()
        throw error
      } finally {
        setOpening(undefined)
      }
      restoreSource(target, saved, raw, base ?? target)
    }
    setEditing(false)
    savedFilters.current = filters
    setScopeOpen(saved?.scopeOpen ?? false)
    setRecordVersion(savedVersion)
    setRun(session)
    setF({
      ...filters,
      changes: undefined,
      path: undefined,
      liveBounds:
        session.pistons.length || session.bodies.length || session.drops.length
          ? { min: target.min, max: target.max }
          : undefined,
    })
    setSel(undefined)
    changeView('iso')
    search('')
    setTab(saved?.scopeOpen ? 3 : 5)
    document.querySelector('article')?.scrollTo(0, 0)
  }
  function saveSchematic() {
    void action('正在写入投影…', async () => {
      const bytes = exportSchematic(draft, originalFile.current)
      const name = fileStem(source.name)
      const suffix =
        originalFile.current && draft.base.parts.length && draft.past.length ? '-edited' : ''
      download(
        new Blob([bytes], { type: 'application/octet-stream' }),
        name + suffix + '.litematic',
      )
      safety.markSaved(draft)
    })
  }
  function editRecord(): Recording {
    return {
      editing: true,
      tick: 0,
      end: 0,
      origin: f.origin,
      speed: 20,
      physics,
      transport,
      daylight: hasDetector && daylight,
      ...(physics && noDrops ? { noDrops: true } : {}),
      ...(useBlasts ? { explosions: true } : {}),
      ...(seed !== undefined && !invalidSeed ? { seed } : {}),
      ...(hasWater && waterFlow ? { waterFlow: true } : {}),
      refreshOnLoad,
      throwChoice,
      initialChunks: {},
      actions: [],
      probes: [],
      scopeOpen: false,
      ...(draft.past.length ? { edits: draft.past } : {}),
    }
  }
  function saveRecording() {
    writeRecording()
  }
  function writeRecording(sample?: Recording) {
    void action('正在保存模拟记录…', async () => {
      const record: Recording =
        sample ?? (run ? await run.recording(throwChoice, scopeOpen) : editRecord())
      if (draft.past.length) record.edits = draft.past
      const bytes = await encodeRecording(source.name, originalFile.current, record)
      const name = fileStem(source.name)
      download(
        new Blob([bytes], { type: 'application/octet-stream' }),
        name +
          (sample ? '-seed-' + sample.seed : '') +
          (run ? '-' + record.tick + 'gt' : '-edited') +
          '.lens',
      )
      safety.markSaved(draft)
    })
  }
  function exitSimulation() {
    run?.close()
    setRun(undefined)
    setF({ ...(savedFilters.current ?? defaults(source)), origin: f.origin })
    setSel(undefined)
    changeView('iso')
    setTab(5)
  }
  async function restoreBase() {
    if (!basePack || pack === basePack) return
    // The previous atlas and icon bitmaps have already been disposed.
    const next = new Pack(basePack.title, basePack.files)
    await next.prepare(
      data.parts.concat(other?.parts ?? []),
      !!run,
      run?.noDrops ? undefined : run?.scene.version,
    )
    setBasePack(next)
    setPack(next)
    manage(false)
    if (cacheOK && lib.selected === pack?.version + '-' + pack?.title) {
      const selected = lib.list.find(
        (e) => e.version === next.version && e.title === next.title,
      )
      setLib(await saveLibrary({ ...lib, selected: selected?.key ?? '' }))
    }
  }
  async function load(
    input?: File | Blank,
    compare = false,
    overlay = false,
    recovered = false,
  ) {
    if (!input || busy) return
    const fresh = !(input instanceof File)
    if (
      !compare &&
      !overlay &&
      safety.dirty &&
      (fresh || /\.(lens|litematic)$/i.test(input.name)) &&
      !window.confirm(
        '当前投影有未保存的编辑。确定放弃修改并' +
          (recovered ? '恢复本机草稿' : fresh ? '新建投影' : '打开另一个文件') +
          '吗？取消后可用 Ctrl + S 下载副本。',
      )
    )
      return
    await action(fresh ? '正在创建空白投影…' : '正在读取 ' + input.name, async () => {
      const file =
        input instanceof File
          ? input
          : new File([createSchematic(input)], fileStem(input.name) + '.litematic')
      const isRecord = !compare && /\.lens$/i.test(file.name)
      if (overlay && (!basePack || !/\.zip$/i.test(file.name)))
        throw Error('请先加载基础材质，再选择要叠加的资源包 ZIP。')
      if (file.size > (isRecord ? recordLimit : 160 * 1024 * 1024)) throw Error('文件过大')
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (/\.(jar|zip)$/i.test(file.name) && !compare) {
        const next = new Pack(
          overlay ? basePack!.title + ' + ' + file.name : file.name,
          bytes,
          overlay ? basePack : undefined,
        )
        await next.prepare(
          data.parts.concat(other?.parts ?? []),
          !!run,
          run?.noDrops ? undefined : run?.scene.version,
        )
        if (!overlay) setBasePack(next)
        setPack(next)
        manage(false)
        if (cacheOK && rememberNext) setLib(await remember(lib, next))
        return
      }
      if (isRecord) {
        const { record, scene, source: raw, base, version } = await decodeRecording(bytes)
        const filters = { ...defaults(scene), origin: record.origin }
        if (record.editing) {
          if (pack) await pack.prepare(scene.parts)
          restoreSource(scene, record, raw, base, recovered)
          setRun(undefined)
          setSel(undefined)
          setF(filters)
          setScopeOpen(false)
          setTab(5)
          changeView('iso')
          last.current = null
          setEditFile((v) => v + 1)
          setEditing(true)
        } else await startSession(scene, filters, record, raw, base, version)
        return
      }
      if (!/\.litematic$/i.test(file.name))
        throw Error(
          compare ? '请选择 .litematic 投影' : '请选择 .litematic 投影或 .lens 模拟记录',
        )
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
      run?.close()
      setRun(undefined)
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
      setRegionFocus(undefined)
      originalFile.current = bytes
      last.current = null
      setScopeOpen(false)
      setEditFile((v) => v + 1)
      setEditing(fresh || !next.parts.length)
      if (fresh || !next.parts.length) setTab(5)
      const clean = { base: next, past: [], future: [] }
      setDraft(clean)
      safety.reset(clean)
      setThrowChoice('auto')
      setData(next)
      setRefreshOnLoad(false)
      changeView('iso')
    })
  }
  const pick = (type: 'file' | 'jar' | 'diff' | 'overlay') => ({
    type: 'file',
    hidden: true,
    accept:
      type === 'overlay'
        ? '.zip'
        : type === 'jar'
          ? '.jar,.zip'
          : type === 'file'
            ? '.litematic,.lens'
            : '.litematic',
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      void load(e.target.files?.[0], type === 'diff', type === 'overlay')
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
        (
          label(p.id) +
          p.id +
          xyzText(p.pos) +
          (p.nbt?.Item?.id ?? '') +
          (typeof p.nbt?.BlockState?.Name === 'string'
            ? p.nbt.BlockState.Name + label(p.nbt.BlockState.Name)
            : '') +
          p.items.map((i) => i.id + label(i.id)).join()
        )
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
              {p.id === 'minecraft:falling_block' &&
                typeof p.nbt?.BlockState?.Name === 'string' && (
                  <small>{label(p.nbt.BlockState.Name)}</small>
                )}
              {p.nbt?.Item?.id && (
                <small>
                  {label(p.nbt.Item.id)} × {p.nbt.Item.count ?? p.nbt.Item.Count ?? 1}
                </small>
              )}
              <small>{xyzText(p.pos)}</small>
            </span>
            {isStorage(p) && <b>{known(p) ? count(p) : '?'}</b>}
            <Icon name="arrow" />
          </button>
        ))}
        {filtered.length > 300 && (
          <p>显示前 300 项，共 {filtered.length} 项。可按名称或坐标筛选。</p>
        )}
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
      <input
        placeholder="搜索名称、ID 或坐标"
        value={q}
        onChange={(e) => search(e.target.value)}
      />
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
        <Coordinates p={p} origin={f.origin} />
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
        {other && !run && p.kind === 'block' && (
          <details open>
            <summary>版本对照 · 当前坐标</summary>
            {[data, other].map((src, i) => {
              const obj = src.parts.find(
                (v) => v.kind === 'block' && v.pos.join() === p.pos.join(),
              )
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
            <summary>{p.synthetic ? '模拟' : '原始'} NBT 数据</summary>
            <pre>
              {JSON.stringify(run?.originalNBT.get(p) ?? p.nbt, null, 2).slice(0, 32000)}
            </pre>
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
      {run && reset && (
        <ResetDialog
          run={run}
          origin={reset.origin}
          close={() => setReset(undefined)}
          confirm={() => {
            run.reset(reset.origin)
            if (reset.origin) patch({ origin: reset.origin })
            setReset(undefined)
          }}
        />
      )}
      <input ref={fileInput} {...pick('file')} />
      <input ref={jarInput} {...pick('jar')} />
      <input ref={cmpInput} {...pick('diff')} />
      <input ref={overlayInput} {...pick('overlay')} />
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
          {safety.dirty && (
            <small className="unsaved" data-unsaved>
              未保存
            </small>
          )}
        </div>
        <div className="actions">
          {!run && (
            <button aria-pressed={editing} onClick={toggleEdit}>
              {editing ? '完成编辑' : '编辑'}
            </button>
          )}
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
              {!run && (editing || draft.past.length > 0 || safety.dirty) && (
                <button onClick={saveRecording}>保存编辑副本 .lens</button>
              )}
              {run && (
                <button
                  className="recordDownload"
                  aria-label="保存模拟记录"
                  onClick={saveRecording}
                >
                  <strong>保存模拟记录 .lens</strong>
                  <small>包含完整投影、NBT 和操作记录</small>
                </button>
              )}
              <button onClick={saveSchematic}>
                {run ? '导出模拟初态 .litematic' : '导出投影 .litematic'}
              </button>
              <button onClick={() => void save(false)}>透明 PNG</button>
              <button onClick={() => void save(true)}>旋转视频 WebM</button>
              <button
                onClick={() => {
                  exportList(data, materials(), goods())
                  menu(false)
                }}
              >
                方块与库存 CSV
              </button>
            </div>
          )}
          <button
            title="新建空白 .litematic 投影"
            onClick={() => {
              menu(false)
              setCreating(true)
            }}
          >
            <Icon name="more" />
            新建
          </button>
          <button
            className="primary"
            title="打开 .litematic 投影或 .lens 模拟记录"
            onClick={() => fileInput.current?.click()}
          >
            <Icon name="folder" />
            打开投影
          </button>
        </div>
      </header>
      <div className="body">
        <div className="workspace">
          <section
            className={editing ? 'viewer editing' : 'viewer'}
            onClick={() => menu(false)}
          >
            <div id="stage" ref={node}>
              {flying && <div aria-hidden="true" className="reticle" />}
              {run && scopeOpen && <Pins run={run} stage={stage.current} f={f} />}
            </div>
            <div className="views">
              {[
                ['iso', '立体'],
                ['top', '俯视'],
                ['front', '正视'],
                ['side', '侧视'],
              ].map(([k, t]) => (
                <button
                  key={k}
                  aria-pressed={!flying && k === view}
                  onClick={() => focusView(k)}
                >
                  {t}
                </button>
              ))}
              <button
                title="无碰撞自由飞行 (F)"
                aria-pressed={flying}
                onClick={() => stage.current?.toggleFlight()}
              >
                {flying ? '返回' : '漫游'}
                <kbd aria-hidden="true">F</kbd>
              </button>
              <button
                title="性能面板 (F3)"
                aria-pressed={metrics}
                onClick={(e) => {
                  setMetrics(!metrics)
                  e.currentTarget.blur()
                }}
              >
                性能<kbd aria-hidden="true">F3</kbd>
              </button>
            </div>
            <div className="telemetry">
              {flight?.active && (
                <div className="flightBar">
                  {editing ? (
                    <label>
                      速度{' '}
                      <select
                        aria-label="漫游速度"
                        value={flight.speed}
                        onChange={(e) => {
                          stage.current?.flight.setSpeed(+e.target.value)
                          e.target.blur()
                        }}
                      >
                        {speeds.map((n) => (
                          <option key={n} value={n}>
                            {n} 格/秒
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <span>{flight.speed} 格/秒</span>
                  )}
                  <label title="只影响漫游显示，区块运算保持不变">
                    视距{' '}
                    <select
                      aria-label="漫游视距"
                      value={flight.range}
                      onChange={(e) => {
                        stage.current?.flight.setRange(Number(e.target.value))
                        e.target.blur()
                      }}
                    >
                      {[32, 64, 128, 256, 1000000].map((n) => (
                        <option key={n} value={n}>
                          {n === 1000000 ? '全景' : n + ' 格'}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    灵敏度{' '}
                    <select
                      aria-label="鼠标灵敏度"
                      value={flight.sensitivity}
                      onChange={(e) => {
                        stage.current?.flight.setSensitivity(+e.target.value)
                        e.target.blur()
                      }}
                    >
                      {sensitivities.map((n) => (
                        <option key={n} value={n}>
                          {n}%
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              {metrics && stage.current && <Metrics stage={stage.current} run={run} />}
              {flight?.active && (
                <div className="flightHelp">
                  {flight.locked ? (
                    'Esc 释放鼠标'
                  ) : flight.fallback ? (
                    <>
                      {editing ? '拖动环视 · 单击编辑' : '拖动环视 · 单击检查'}{' '}
                      <button onClick={() => stage.current?.flight.lock()}>重试锁定</button>
                    </>
                  ) : (
                    '单击画布继续环视'
                  )}
                </div>
              )}
            </div>
            <div className="tools">
              {!editing && (
                <Button
                  icon="pack"
                  tip="工程图层"
                  on={tab === 4}
                  run={() => {
                    setTab(4)
                    document.querySelector('article')?.scrollTo(0, 0)
                  }}
                />
              )}
              <Button icon="reset" tip="重置视角" run={() => focusView('iso')} />
              <Button
                icon="grid"
                tip={
                  f.origin.some(Boolean)
                    ? '区块网格（世界原点 ' + xyzText(f.origin) + '）'
                    : '区块网格（投影原点对齐）'
                }
                on={f.grid}
                run={() => patch({ grid: !f.grid })}
              />
              {!editing && (
                <Button
                  icon="box"
                  tip="容器透视"
                  on={f.inventory}
                  run={() => {
                    patch({ inventory: !f.inventory })
                    select()
                  }}
                />
              )}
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
            {!editing && (
              <div className="hint">
                {flying
                  ? 'WASD 移动 · 空格 / Shift 升降 · R 加速 · 滚轮调速 · 左键检查' +
                    (run ? ' · 右键操作' : '')
                  : run
                    ? '右键操作元件　·　左键检查　·　中键平移　·　滚轮缩放'
                    : '左键旋转　·　中键平移　·　滚轮缩放　·　双击聚焦　·　↑ ↓ 换层'}
              </div>
            )}
          </section>
          {run && scopeOpen && (
            <Scope
              run={run}
              select={select}
              label={label}
              openScope={openScope}
              openLog={openLog}
              close={() => {
                run.inspect()
                setScopeOpen(false)
              }}
            />
          )}
        </div>
        {editing && stage.current ? (
          <aside>
            <Editor
              key={editFile}
              stage={stage.current}
              draft={draft}
              pack={pack}
              scene={source}
              filters={f}
              change={edit}
              finish={simulate}
              save={saveRecording}
              exportFile={saveSchematic}
              label={label}
              glyph={glyph}
              disabled={blocked}
              flying={flying}
            />
          </aside>
        ) : (
          <aside>
            {run ? (
              <Transport run={run} exit={exitSimulation} openLog={openLog} />
            ) : (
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
            )}
            {large && !run && (
              <div className="viewOnly" role="status">
                <strong>大型投影 · 可编辑和模拟</strong>共{' '}
                {source.parts.length.toLocaleString('zh-CN')} 个部件。查看、编辑与模拟共用 20
                万上限。
              </div>
            )}
            <nav>
              {tabs.map((t, i) => (
                <button
                  key={t}
                  aria-pressed={tab === i}
                  onClick={() => {
                    setTab(i)
                    if (run && i === 3) setScopeOpen(true)
                    search('')
                    document.querySelector('article')?.scrollTo(0, 0)
                  }}
                >
                  {run && i === 3 ? '波形' : t}
                </button>
              ))}
            </nav>
            <article>
              {run && (
                <div hidden={tab !== 5}>
                  <SeedPanel
                    key={run.origin.join()}
                    run={run}
                    throwChoice={throwChoice}
                    scopeOpen={scopeOpen}
                    save={writeRecording}
                  />
                </div>
              )}
              {tab === 5 &&
                (run ? (
                  <>
                    {placement}
                    {confidence}
                    <button className="wide" onClick={saveRecording}>
                      保存模拟记录 .lens
                    </button>
                    <p>
                      记录包含投影及完整时间轴，拖入即可继续模拟。分享前请检查告示牌、容器和实体数据。
                    </p>
                    <button className="resetSession" onClick={() => requestReset()}>
                      重置模拟…
                    </button>
                    <p>重置会清空回放。只想重看时，请用播放栏的「回到开头」。</p>
                    <SimulationPanel
                      run={run}
                      label={label}
                      select={select}
                      openScope={openScope}
                    />
                  </>
                ) : (
                  <>
                    <h3>
                      红石模拟 <small>实验性</small>
                    </h3>
                    <p>在投影副本上运行，初始暂停，可逐刻推进。退出时恢复原始投影。</p>
                    {large && (
                      <p>
                        启动和回放会复制整份投影，内存占用较高。剖切只影响显示。只查电路时可关闭实体运动和物品运输。
                      </p>
                    )}
                    <p>导入 JAR 只更换材质和模型，不切换模拟版本。</p>
                    {confidence}
                    {placement}
                    <label className="physicsOption">
                      <input
                        type="checkbox"
                        checked={refreshOnLoad}
                        onChange={(e) => setRefreshOnLoad(e.target.checked)}
                      />
                      载入时更新全部元件
                    </label>
                    {refreshOnLoad ? (
                      <p>按投影顺序检查元件并处理邻居更新。可能唤醒 BUD 或点燃已受电的 TNT。</p>
                    ) : (
                      <p>
                        默认保留活塞、发射器等元件的保存状态，收到更新后再响应供电。红石粉等仍会重算。
                      </p>
                    )}
                    {hasTransport && (
                      <label className="physicsOption">
                        <input
                          type="checkbox"
                          checked={transport}
                          onChange={(e) => setTransport(e.target.checked)}
                        />
                        模拟物品运输
                      </label>
                    )}
                    {(!!entities.length ||
                      hasGravity ||
                      hasTnt ||
                      canDrop ||
                      (hasOutput && transport)) && (
                      <label className="physicsOption">
                        <input
                          type="checkbox"
                          checked={physics}
                          onChange={(e) => setPhysics(e.target.checked)}
                        />
                        模拟实体运动
                      </label>
                    )}
                    {hasGravity && (
                      <p>
                        实体运动开启时，沙子等方块失去支撑后会下落。要检查初始悬空方块，请勾选「载入时更新全部元件」。
                      </p>
                    )}
                    {physics && (hasTnt || canDrop || hasGravity || !!entities.length) && (
                      <>
                        <label className="physicsOption">
                          <input
                            type="checkbox"
                            checked={noDrops}
                            onChange={(e) => setNoDrops(e.target.checked)}
                          />
                          破坏不生成掉落物
                        </label>
                        <p>
                          {noDrops
                            ? '方块和矿车被破坏时，连同库存一起消失。下落方块无法放置时也会消失。已有物品和正常投掷不受此开关影响。'
                            : '爆炸、活塞挤压、水流冲刷和失去支撑可产生掉落物。'}
                        </p>
                      </>
                    )}
                    {hasTnt && physics && (
                      <>
                        <label className="physicsOption">
                          <input
                            type="checkbox"
                            checked={explosions}
                            onChange={(e) => setExplosions(e.target.checked)}
                          />
                          模拟爆炸破坏
                        </label>
                        {explosions && (
                          <p>爆炸会推动附近的实体、破坏地形和已有的掉落物，并连锁点燃 TNT。</p>
                        )}
                      </>
                    )}
                    {hasTnt && !physics && (
                      <p className="simWarning">关闭实体运动后，TNT 不会点燃。</p>
                    )}
                    {hasWater && (
                      <>
                        <label className="physicsOption">
                          <input
                            type="checkbox"
                            checked={waterFlow}
                            onChange={(e) => setWaterFlow(e.target.checked)}
                          />
                          动态水流与熔岩
                        </label>
                        <p>
                          水流延迟 5 gt，主世界熔岩通常延迟 30
                          gt。投影边界封闭，截取水道可能改变流向。
                        </p>
                      </>
                    )}
                    {hasDetector && (
                      <>
                        <label className="physicsOption">
                          <input
                            type="checkbox"
                            checked={daylight}
                            onChange={(e) => setDaylight(e.target.checked)}
                          />
                          正午遮光测试
                        </label>
                        <p>
                          每 20 gt
                          计算正午遮光和屋檐侧向采光，投影外视为露天。关闭时可手动调节信号。
                        </p>
                      </>
                    )}
                    {showSeed && (
                      <>
                        <div className="seedChoice">
                          <label>
                            模拟种子
                            <input
                              type="text"
                              inputMode="numeric"
                              value={seedInput}
                              placeholder={String(defaultSeed)}
                              onChange={(e) => setSeedInput(e.target.value)}
                              aria-invalid={invalidSeed}
                            />
                          </label>
                          <button
                            onClick={() =>
                              setSeedInput(
                                String(crypto.getRandomValues(new Uint32Array(1))[0]),
                              )
                            }
                          >
                            换种子
                          </button>
                        </div>
                        {invalidSeed ? (
                          <p className="simWarning">请输入 0 到 4294967295 的整数。</p>
                        ) : (
                          <p>
                            影响
                            TNT、选槽、抛射和堆肥等随机结果。留空使用默认设置，回放保留本次设置。
                          </p>
                        )}
                      </>
                    )}
                    <button
                      className="primary simStart"
                      onClick={simulate}
                      disabled={invalidSeed}
                    >
                      模拟当前投影
                    </button>
                    <button className="wide" onClick={() => fileInput.current?.click()}>
                      打开模拟记录 .lens
                    </button>
                    <h3>模拟范围</h3>
                    <p>
                      在输入源设置 0 gt
                      脉冲，观察同刻变化。选中活塞、投掷器或发射器，可检查准连接与等待更新的
                      BUD。
                    </p>
                    <p>
                      活塞最多推拉 12
                      块。实体运动可触发压力板和探测铁轨。碰撞、更新顺序和导电性为近似值。
                    </p>
                    <p>
                      普通铁轨可在三岔口随信号变轨。进入模拟后可在「区块运算」分别控制方块和实体的推进。
                    </p>
                    {hasTransport && (
                      <p>
                        漏斗先输出再吸入，投掷器优先投进容器。发射器可放置矿车、船筏和潜影盒，其他物品按掉落物抛出。放置、抛出和地面回收需要开启实体运动。
                      </p>
                    )}
                  </>
                ))}
              {tab === 4 && (
                <>
                  {showRegion && stage.current && (
                    <RegionView
                      key={editFile}
                      scene={source}
                      stage={stage.current}
                      focus={regionFocus}
                      setFocus={(focus) => {
                        setSel(undefined)
                        setRegionFocus(focus)
                      }}
                      label={label}
                    />
                  )}
                  <GlassControl change={(n) => stage.current?.setGlassTransparency(n)} />
                  {placement}
                  {live(() => (
                    <Tools f={f} patch={patch} goods={goods()} label={label} />
                  ))}
                </>
              )}

              {tab === 0 &&
                (sel ? (
                  run ? (
                    <LiveInspector
                      run={run}
                      p={sel}
                      fitTrail={() => {
                        if (!included(sel, f)) select(sel, true)
                        stage.current?.fitTrail(sel)
                      }}
                      openScope={openScope}
                      reveal={() => setScopeOpen(true)}
                    >
                      {() => inspector(sel)}
                    </LiveInspector>
                  ) : (
                    inspector(sel)
                  )
                ) : (
                  <>
                    <h3>投影信息</h3>
                    {!run && (
                      <button
                        className="wide"
                        onClick={() => {
                          patch({ changes: undefined })
                          setTab(4)
                          document.querySelector('article')?.scrollTo(0, 0)
                        }}
                      >
                        查看投影分区
                      </button>
                    )}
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
                      <p>
                        已隐藏 {data.lights} 个隐形光源。材料清单保留数量，差异视图忽略光源。
                      </p>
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
                    {live(() => rows(stores))}
                    {!stores.length && <p>未识别出容器。点击视图中的任意方块检查状态。</p>}
                  </>
                ))}
              {tab === 1 && (
                <>
                  {filterBox}
                  {live(() =>
                    [materials(), goods()].map((list, i) => (
                      <section key={i}>
                        <h3>
                          {i ? '容器填充物' : run ? '当前方块' : '投影方块'}
                          <b>{list.reduce((s, it) => s + it[1], 0)}</b>
                        </h3>
                        {list
                          .filter(([id]) =>
                            (id + label(id)).toLowerCase().includes(q.toLowerCase()),
                          )
                          .map(([id, n]) => (
                            <button
                              className="row"
                              key={id}
                              title={id}
                              onClick={() =>
                                select(
                                  i
                                    ? stores.find((p) => p.items.some((it) => it.id === id))
                                    : (run?.blocks ?? blocks).find(
                                        (p) => !p.hidden && p.id === id,
                                      ),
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
                    )),
                  )}
                  <p>
                    方块按{run ? '当前模拟状态' : '投影 ID'}
                    统计，含流体和多方块结构的各部分。库存统计
                    {run ? '当前模拟中' : '文件中记录的'}容器的直接内容，不含在途掉落物。
                  </p>
                </>
              )}
              {tab === 2 && (
                <>
                  {live(() => {
                    const visible = run?.visibleEntities() ?? entities
                    return (
                      <>
                        <h3>
                          实体列表 <b>{visible.length}</b>
                        </h3>
                        {filterBox}
                        {rows(visible)}
                        <p>
                          {visible.length
                            ? run?.physics
                              ? '位置随模拟更新，点选可查看实时运动和物品数量。'
                              : '实体位置取自投影，形状与范围为示意。点选查看原始数据。'
                            : run
                              ? '当前没有在场实体。'
                              : '投影未记录实体。'}
                        </p>
                      </>
                    )
                  })}
                </>
              )}
              {tab === 3 && run && (
                <DebugPanel
                  run={run}
                  stage={stage.current}
                  label={label}
                  select={select}
                  show={scopeOpen}
                  openScope={openScope}
                />
              )}
              {tab === 3 && !run && (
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
                <button onClick={() => manage(true)}>
                  加载本机 JAR 可显示原版方块与掉落物材质
                </button>
              )}
            </div>
          </aside>
        )}
      </div>
      <footer>
        <span>
          <Icon name="shield" />
          仅在本机处理
        </span>
        <button className="helpKey" onClick={openHelp} aria-label="快捷键与本机草稿">
          快捷键与草稿 · F1
        </button>
        <span className="draftHint">
          {safety.message ||
            (safety.backup ? '可恢复本机草稿' : '拖入 .litematic 投影或 .lens 模拟记录')}
        </span>
        <span>v{lensVersion}</span>
      </footer>
      {help && (
        <WorkspaceHelp
          safety={safety}
          close={() => showHelp(false)}
          restore={(file) => {
            showHelp(false)
            void load(file, false, false, true)
          }}
        />
      )}
      {creating && (
        <NewProject
          initial={pack?.version}
          replace={!!run || !!draft.past.length || !!draft.future.length}
          close={() => setCreating(false)}
          create={(config, downloadOnly) => {
            setCreating(false)
            if (!downloadOnly) {
              void load(config)
              return
            }
            try {
              const bytes = createSchematic(config)
              download(
                new Blob([bytes], { type: 'application/octet-stream' }),
                fileStem(config.name) + '.litematic',
              )
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err))
            }
          }}
        />
      )}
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
              <button className="primary" onClick={() => jarInput.current?.click()}>
                导入 JAR 或完整包
              </button>
              <button disabled={!basePack} onClick={() => overlayInput.current?.click()}>
                叠加资源包 ZIP
              </button>
            </div>
            <p>
              先导入 Java 版客户端
              JAR，再叠加材质包。支持原版方块、物品和部分实体贴图。再次叠加会替换本次的覆盖包。光影和模组动画不生效。
            </p>
            {!!pack?.overlayFiles && (
              <div className="cacheRow">
                <span>
                  已读取 {pack.overlayFiles} 个资源文件，实际显示取决于投影用到的材质。
                </span>
                <button onClick={() => void action('正在恢复基础材质…', restoreBase)}>
                  恢复基础材质
                </button>
              </div>
            )}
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
                      void action('保存偏好…', async () =>
                        setLib(await saveLibrary({ ...lib, auto })),
                      )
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
        <div className="overlay" style={busy ? { pointerEvents: 'auto' } : undefined}>
          <Icon name="cube" />
          {busy || '松开以打开本地文件'}
          {opening && <button onClick={() => opening.abort()}>取消恢复</button>}
        </div>
      )}
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
