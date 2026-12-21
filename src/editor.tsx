import { RegionView } from './region-view'
import { useEffect, useMemo, useState, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  history,
  editBlocks,
  editBytes,
  palette,
  rotate,
  sample,
  validPosition,
  type Brush,
  type Draft,
  type Command,
  type Edit,
} from './editing'
import type { Scene, Vec } from './litematic'
import type { EditHit, Stage } from './stage'
import { discItems } from './vanilla'
import { BlockList, StateControls, StockEditor } from './inventory'
import { useSelection } from './selection-panel'
import { used } from './creative'
import { catalog, values } from './catalog'
import { isStorage } from './models'
import type { Pack } from './assets'
import type { Filters } from './mesh'
import { EntityPanel } from './entity-panel'
import { entityKinds } from './entity-edit'
import { assisted, orient } from './assist'
import { extendStroke, planBuild, useBlock, type Plan } from './building'
import { editReach, typing } from './flight'
import { preference, rememberPreference } from './preferences'

const modes = ['自动', '放置', '替换', '移除', '吸取', '调整']
export function Editor({
  stage,
  pack,
  draft,
  scene,
  filters,
  change,
  finish,
  save,
  exportFile,
  label,
  glyph,
  disabled,
  flying,
}: {
  stage: Stage
  pack?: Pack
  draft: Draft
  scene: Scene
  filters: Filters
  change: (next: Draft) => void
  finish: () => void
  save: () => void
  exportFile: () => void
  label: (id: string) => string
  glyph: (id: string) => ReactNode
  disabled: boolean
  flying: boolean
}) {
  const aim = useRef<HTMLDivElement>(null)
  const [slots, setSlots] = useState(() => palette.slice(0, 9))
  const [slot, choose] = useState(0)
  const [mode, setMode] = useState('自动')
  const [line, setLine] = useState(false)
  const [preview, setPreview] = useState(() => preference('buildPreview') !== false)
  const togglePreview = (visible: boolean) => {
    setPreview(visible)
    rememberPreference('buildPreview', visible)
  }
  const [start, setStart] = useState<Vec>()
  const stroke = useRef<Draft['past'][number] | undefined>(undefined)
  const lineMode = (enabled: boolean) => {
    setStart(undefined)
    setLine(enabled)
    if (enabled) {
      area.show(false)
      prefer(undefined)
      setEntity(undefined)
      setMode('自动')
    }
    report(enabled ? '直线铺设 · 请选择起点' : '已退出直线铺设')
  }
  // Each hotbar slot can keep a manually chosen orientation independently.
  const [fixed, setFixed] = useState(() => slots.map(() => false))
  const fix = (manual: boolean) => setFixed((prev) => prev.map((v, i) => (i === slot ? manual : v)))
  const manual = fixed[slot]
  const nextSlot = (i: number) => {
    setEntity(undefined)
    prefer(undefined)
    choose(i)
  }
  const [expand, setExpand] = useState(false)
  const [open, toggle] = useState(false)
  const [pos, setPos] = useState(filters.lo.map(String))
  const [message, report] = useState('')
  const [preferred, prefer] = useState<string>()
  const [entity, setEntity] = useState<string>()
  const [grid, showGrid] = useState(!draft.base.parts.length)
  const [assist, auto] = useState(!draft.base.parts.length)
  const empty = !scene.parts.length
  const gridKey = grid ? [filters.axis, filters.lo, filters.hi].join('|') : ''
  useEffect(() => {
    if (!gridKey) return
    stage.showEditGrid(filters)
    return () => stage.showEditGrid()
  }, [gridKey, stage])
  const held = slots[slot]
  const facingBrush = (pos: Vec, support?: Vec) =>
    flying && !manual ? orient(held, pos, support, stage.look) : held
  const lastFacing = useRef<Brush | undefined>(undefined)
  useEffect(() => {
    if (open || disabled) stage.stopBuilding()
    stage.flight.inventoryOpen = open
    if (open) stage.flight.release()
    stage.flight.invalidate()
    return () => {
      stage.flight.inventoryOpen = false
    }
  }, [open, stage, disabled])
  useEffect(() => () => stage.stopBuilding(), [stage, flying])
  const quickIcon = (id: string) =>
    pack?.icon(id) ? glyph(id) : <span className="quickLabel">{label(id).slice(0, 3)}</span>
  const blocks = editBlocks(scene.parts)
  const needsCatalog = open || !!preferred || !!entity || mode === '调整'
  const library = useMemo(
    () => (needsCatalog ? catalog(scene.parts, pack, scene.version) : undefined),
    [scene, pack, needsCatalog],
  )
  const bytes = useMemo(() => editBytes(draft.past), [draft.past])
  const stockItem = preferred && library?.items.includes(preferred) ? preferred : undefined
  const interaction = (hit: EditHit, shift: boolean) =>
    !line && !shift && hit.part?.kind === 'block' ? useBlock(hit.part, blocks) : undefined
  let cached: { key: string; plan: Plan } | undefined
  const plan = ({ adjacent, pos, part }: EditHit): Plan => {
    const a = filters.axis
    if (filters.single && (adjacent[a] !== pos[a] || (start && start[a] !== filters.lo[a])))
      return { error: '已超出单层' }
    const brush = orient(
      held,
      adjacent,
      (flying ? !manual : assist) ? part?.pos : undefined,
      flying && !manual ? stage.look : undefined,
    )
    const key = adjacent.join() + JSON.stringify(brush)
    if (cached?.key === key) return cached.plan
    const result = planBuild(blocks, brush, adjacent, {
      assist,
      manual: flying && manual,
      start: line ? start : undefined,
      gridY: grid && a === 1 ? filters.lo[1] : !part && grid ? adjacent[1] : undefined,
    })
    cached = { key, plan: result }
    return result
  }
  const assign = (p: Brush, keepOrientation = false) => {
    fix(keepOrientation)
    setEntity(undefined)
    used(p.id)
    prefer(undefined)
    setSlots((old) => old.map((b, i) => (i === slot ? sample(p) : b)))
    toggle(false)
    setExpand(false)
    report('已选择 ' + label(p.id))
  }
  const rotateHand = () =>
    assign(rotate(flying && !manual ? (lastFacing.current ?? facingBrush(filters.lo)) : held), true)
  const commit = (cmd: Command) => change(history(draft, cmd))
  const area = useSelection(stage, scene.parts, draft.past, held, label, commit, report, open)
  const enterEntity = (id: string) => {
    setLine(false)
    setStart(undefined)
    area.show(false)
    prefer(undefined)
    toggle(false)
    setExpand(false)
    setMode('自动')
    setEntity(id)
    report('点网格放置，或点已有实体进行编辑。')
  }
  const apply = (cmd: Edit | 'undo' | 'redo', placement = false, support?: Vec) => {
    try {
      commit(
        placement && assist && typeof cmd !== 'string'
          ? assisted(blocks, cmd.pos, cmd.block, flying ? undefined : support, flying && manual)
          : cmd,
      )
      if (typeof cmd !== 'string') {
        if (cmd.block) used(cmd.block.id)
        if (cmd.stock?.id) {
          used(cmd.stock.id)
          prefer(undefined)
        }
      }
      report(
        typeof cmd === 'string'
          ? cmd === 'undo'
            ? '已撤销'
            : '已重做'
          : (cmd.stock ? '已更新容器' : cmd.block ? '已放置 ' + label(cmd.block.id) : '已移除') +
              ' · ' +
              cmd.pos.join(', '),
      )
    } catch (err) {
      report(err instanceof Error ? err.message : String(err))
    }
  }
  const operate = (action: string, at: Vec, support?: Vec, aimed = false) => {
    if (!validPosition(at)) {
      report('请输入有效的整数坐标')
      return
    }
    setPos(at.map(String))
    const old = blocks.get(at.join())
    if (action === '放置' && old) {
      report('目标格已占用，可用替换工具')
      return
    }
    if (action !== '放置' && !old) {
      report('目标格没有方块')
      return
    }
    if (action === '调整') {
      setMode('调整')
      toggle(false)
      report('已选中 ' + label(old!.id) + ' · ' + at.join(', '))
      return
    }
    if (action === '吸取') {
      assign(old!, true)
      return
    }
    const block = aimed ? facingBrush(at, support) : held
    apply(action === '移除' ? { pos: at } : { pos: at, block }, true, support)
  }
  useEffect(() => {
    if (disabled) return
    stage.flight.onSlot = (direction) => {
      if (open) return
      setEntity(undefined)
      prefer(undefined)
      choose((i) => (i + direction + slots.length) % slots.length)
    }
    stage.editor = (hit, button, shift, touch, repeat = false) => {
      const { part, pos, adjacent } = hit
      if (open) return
      if (area.active && button !== 1) {
        area.point(button === 2 ? adjacent : pos)
        return
      }
      if (stockItem && button !== 1) {
        if (!part || !isStorage(part)) {
          report('请点选容器，或取消待写入的物品。')
          return
        }
        operate('调整', pos)
        if (flying) stage.flight.release()
        return
      }
      if (repeat && (!stroke.current || draft.past.at(-1) !== stroke.current)) return
      const use = button === 2 ? interaction(hit, shift) : undefined
      if (use) {
        if (repeat) return true
        if (!use.edit) {
          operate('调整', pos)
          if (flying) stage.flight.release()
          if (part?.id.endsWith('_button')) report('按钮脉冲请在模拟中触发。这里可编辑初始状态。')
          requestAnimationFrame(() =>
            document.querySelector('.targetEditor')?.scrollIntoView({ block: 'nearest' }),
          )
          return
        }
        try {
          commit(use.edit)
          setPos(pos.map(String))
          report(label(part!.id) + ' · ' + use.label + ' · ' + pos.join(', '))
        } catch (err) {
          report(err instanceof Error ? err.message : String(err))
        }
        return
      }
      const action =
        button === 1
          ? '吸取'
          : button === 2 || line
            ? '放置'
            : mode !== '自动'
              ? mode
              : touch || empty || (grid && !part)
                ? '放置'
                : '移除'
      if (action !== '放置') {
        operate(action, pos, undefined, true)
        return
      }
      const result = plan(hit)
      if ('error' in result) {
        if (!repeat) report(result.error)
        return repeat
      }
      if (line && !start) {
        setStart(adjacent)
        report('起点 ' + adjacent.join(', ') + ' · 请选择终点')
        return
      }
      try {
        const { edit, parts } = result
        const next = repeat ? extendStroke(draft, edit) : history(draft, edit)
        change(next)
        stroke.current = next.past.at(-1)
        const last = parts.at(-1)!
        setPos(last.pos.map(String))
        used(last.id)
        report(
          '已放置 ' +
            label(last.id) +
            (line ? ' × ' + parts.length : '') +
            ' · ' +
            last.pos.join(', '),
        )
        if (line) setStart(undefined)
        return !line && button === 2
      } catch (err) {
        report(err instanceof Error ? err.message : String(err))
      }
    }
    const key = (e: KeyboardEvent) => {
      if (e.altKey || e.isComposing || (e.key !== 'Escape' && typing(e.target))) return
      const k = e.key.toLowerCase()
      if (e.repeat && ['e', 'r', 'l', 'p', 'escape'].includes(k)) return
      if (flying && open && k !== 'escape' && k !== 'e') return
      if (e.ctrlKey || e.metaKey) {
        if (!open && area.shortcut(k)) {
          e.preventDefault()
          return
        }
        if (k !== 'z' && k !== 'y') return
        apply(k === 'y' || e.shiftKey ? 'redo' : 'undo')
      } else if (/^[1-9]$/.test(k)) {
        nextSlot(Number(k) - 1)
      } else if (k === 'e') toggle((v) => !v)
      else if (k === 'p' && !open) togglePreview(!preview)
      else if (k === 'l' && !open) lineMode(!line)
      else if (k === 'r' && !entity) rotateHand()
      else if (k === 'escape') {
        if (open) toggle(false)
        else if (line) lineMode(false)
        else if (flying) return
        else if (entity) setEntity(undefined)
        else if (area.active) {
          area.show(false)
          report('已退出选区')
        }
      } else return
      e.preventDefault()
    }
    // Handle editor Escape before the window's deselect handler can redraw
    // the stage and replace this listener during the same key event.
    document.addEventListener('keydown', key)
    return () => {
      stage.flight.onSlot = undefined
      stage.editor = undefined
      document.removeEventListener('keydown', key)
    }
  })
  useEffect(() => {
    if (disabled || open) return
    stage.showPlacement = preview
    stage.editAim = (hit, shift) => {
      if (!aim.current) return
      lastFacing.current = undefined
      let text = ''
      let parts
      if (!hit) {
        if (stage.flight.aiming)
          text =
            '准星范围 ' +
            editReach +
            ' 格 · ' +
            (grid ? '靠近目标或对准编辑网格' : '靠近目标或开启编辑网格')
      } else {
        const { part, pos, adjacent } = hit
        const target = part
          ? label(part.id) + ' · ' + part.pos.map((n) => Number(n.toFixed(3))).join(', ')
          : ''
        if (part?.kind === 'entity' || entity || stockItem || area.active) {
          text = target || '网格 · ' + pos.join(', ')
        } else {
          const use = interaction(hit, shift)
          if (use) text = target + ' · 右键' + use.label + ' · Shift 放置'
          else {
            const result = plan(hit)
            if ('error' in result) text = (target ? target + ' · ' : '') + result.error
            else {
              parts = result.parts
              const brush = parts[0]
              lastFacing.current = brush
              const state = brush.state
              const direction = state.facing ?? state.axis ?? state.shape
              const suffix = direction ? ' · ' + (values[direction] ?? direction) : ''
              const end = parts.at(-1)!.pos
              text = line
                ? (start
                    ? 'XYZ'[result.axis!] +
                      ' 轴 × ' +
                      parts.length +
                      ' · ' +
                      start.join(', ') +
                      ' → '
                    : '起点 · ') +
                  end.join(', ') +
                  ' · ' +
                  label(brush.id) +
                  suffix
                : (target ? target + ' → ' : '') +
                  (flying ? label(brush.id) + ' ' : '') +
                  adjacent.join(', ') +
                  (flying ? '' : ' · ' + label(brush.id)) +
                  suffix
            }
          }
        }
      }
      if (aim.current.textContent !== text) aim.current.textContent = text
      return parts
    }
    stage.requestAim()
    return () => {
      stage.editAim = undefined
      lastFacing.current = undefined
    }
  })
  useEffect(() => {
    if (aim.current) aim.current.textContent = ''
    if (disabled || open) stage.clearEditAim()
    return () => stage.clearEditAim()
  }, [stage, disabled, open, flying])
  const at = pos.map((v) => (v.trim() === '' ? NaN : Number(v))) as Vec
  const current = blocks.get(at.join())
  const adjust = mode === '调整' && current
  const target = adjust && {
    id: adjust.id,
    state: { ...library!.blocks.find((b) => b.id === adjust.id)?.state, ...adjust.state },
  }
  return (
    <article className="editor">
      {createPortal(
        <>
          <div className="hint">
            {flying && open
              ? 'E / Esc 收起物品栏 · 单击画布继续'
              : line
                ? start
                  ? '选择终点 · 沿最长轴铺设 · L 取消'
                  : '点选起点 · L 退出直线铺设'
                : flying && entity
                  ? '点实体选择 · 点方块或网格定位 · Esc 释放鼠标'
                  : entity && !open
                    ? '点实体选择 · 点方块或网格定位 · Esc 返回方块'
                    : area.active
                      ? '点选角点或落点 · 右键取相邻格 · Ctrl+C 复制 · Ctrl+V 粘贴'
                      : stockItem
                        ? '点选容器 · 选择槽位后点「写入」 · 中键吸取方块'
                        : flying
                          ? '左键' +
                            (mode === '自动' ? (grid ? '移除方块或点网格放置' : '移除') : mode) +
                            ' · 右键操作 / 长按放置 · Shift 跳过操作 · L 直线 · E 物品栏'
                          : mode === '自动'
                            ? empty
                              ? '点击网格放下第一块 · E 选块 · 滚轮缩放'
                              : grid
                                ? '左键点空格放置、点方块移除 · 右键操作或放置 · L 直线 · E 选块'
                                : '左键移除 · 右键操作 / 长按放置 · Shift 跳过操作 · L 直线 · E 选块'
                            : '左键' + mode + ' · 右键操作或放置 · 中键吸取 · E 选块'}
          </div>
          <div className="hotbar" role="group" aria-label="编辑快捷栏">
            <div className="editAim" ref={aim} />
            {slots.map((p, i) => (
              <button
                key={i}
                aria-label={'快捷栏 ' + (i + 1) + ' ' + label(p.id)}
                aria-pressed={!entity && i === slot}
                title={label(p.id)}
                onClick={() => nextSlot(i)}
              >
                <small>{i + 1}</small>
                {quickIcon(p.id)}
              </button>
            ))}
          </div>
        </>,
        stage.renderer.domElement.parentElement!.parentElement!,
      )}
      <h3>
        编辑投影 <small>{draft.past.length} 步</small>
      </h3>
      <div
        className="editUsage"
        data-history-bytes={bytes}
        title="部件包含方块和实体。历史大小按编辑步骤的 UTF-8 字节数计算，.lens 的全部操作记录共用 16 MiB。"
      >
        <span>部件 {scene.parts.length.toLocaleString('zh-CN')} / 200,000</span>
        <span>
          {draft.past.length} 步 · 编辑记录{' '}
          {bytes < 1024
            ? bytes + ' B'
            : bytes < 1048576
              ? (bytes / 1024).toFixed(1) + ' KiB'
              : (bytes / 1048576).toFixed(2) + ' MiB'}
        </span>
      </div>
      {bytes >= 15 * 1048576 && (
        <p className="simWarning">编辑记录接近 16 MiB 上限。请导出 .litematic，重开后继续编辑。</p>
      )}
      <div className="editActions">
        <button disabled={!draft.past.length} onClick={() => apply('undo')} title="Ctrl+Z">
          撤销
        </button>
        <button disabled={!draft.future.length} onClick={() => apply('redo')} title="Ctrl+Y">
          重做
        </button>
        <button className="primary" onClick={finish}>
          完成并模拟
        </button>
      </div>
      <RegionView
        scene={scene}
        stage={stage}
        commit={commit}
        report={report}
        label={label}
        choose={(min, max) => {
          setLine(false)
          setStart(undefined)
          setEntity(undefined)
          prefer(undefined)
          area.useBounds(min, max)
        }}
      />
      <div className="editorOptions">
        <label title="按 P 显示或隐藏半透明方块。落点框和坐标始终保留。">
          <input
            type="checkbox"
            aria-keyshortcuts="P"
            checked={preview}
            onChange={(e) => togglePreview(e.target.checked)}
          />
          放置预览 · P
        </label>
        <label title="点两个端点，沿最长的坐标轴连续铺设。按 L 或 Esc 退出。">
          <input type="checkbox" checked={line} onChange={(e) => lineMode(e.target.checked)} />
          直线铺设 · L
        </label>
        <label>
          <input type="checkbox" checked={grid} onChange={(e) => showGrid(e.target.checked)} />
          编辑网格 · {'XYZ'[filters.axis]} {filters.lo[filters.axis]}
        </label>
        <label
          title={
            flying
              ? '连接邻近红石线和铁轨。朝向由自动朝向单独控制。'
              : '按点击面放置拉杆、火把等，连接邻近红石线和铁轨。关闭后保留手持状态。'
          }
        >
          <input type="checkbox" checked={assist} onChange={(e) => auto(e.target.checked)} />
          放置辅助
        </label>
        {flying && !entity && (
          <label title="按视线和点击面决定方向。旋转、吸取或手动改朝向后，同一快捷栏格会保留指定方向。">
            <input type="checkbox" checked={!manual} onChange={(e) => fix(!e.target.checked)} />
            自动朝向
          </label>
        )}
      </div>
      {flying && (
        <div className="flightEditNote">
          <strong>漫游编辑 · {editReach} 格</strong>
          <span>WASD 移动，空格上升，Shift 下降。Esc 释放鼠标，F 返回工程视角。</span>
          {!entity && (
            <span>
              橙框为目标，绿框为落点。空格与 Shift 同按可悬停。
              {manual ? '本格已固定手持方向。' : '旋转或吸取后保留手持方向。'}
            </span>
          )}
        </div>
      )}
      {!entity && (
        <div className="held">
          {glyph(held.id)}
          <span>
            <strong>{label(held.id)}</strong>
            <small>{held.id}</small>
          </span>
          <button onClick={rotateHand}>旋转 R</button>
        </div>
      )}
      {!entity && !open && Object.keys(held.state).length > 0 && (
        <>
          <button className="stateToggle" aria-expanded={expand} onClick={() => setExpand(!expand)}>
            {expand ? '收起' : '设置'}手持方块状态
          </button>
          {expand && (
            <StateControls
              title="手持"
              brush={held}
              pack={pack}
              update={(b) => {
                if (['facing', 'axis', 'face', 'shape'].some((k) => held.state[k] !== b.state[k]))
                  fix(true)
                setSlots((old) => old.map((v, i) => (i === slot ? b : v)))
              }}
            />
          )}
        </>
      )}
      <div className="editModes editorTabs">
        <button className="wide" aria-expanded={open} onClick={() => toggle(!open)}>
          {open ? '收起物品栏' : '创造物品栏'} · E
        </button>
        <button
          className="wide"
          aria-pressed={!!entity && !open}
          onClick={() => {
            if (entity && !open) {
              setEntity(undefined)
              report('已返回方块编辑')
            } else enterEntity('minecraft:minecart')
          }}
        >
          {entity && !open ? '返回方块' : '实体编辑'}
        </button>
        <button
          className="wide"
          aria-pressed={area.active && !open}
          onClick={() => {
            report(!area.active ? '请点选' + area.pick : open ? '已返回选区' : '已退出选区')
            prefer(undefined)
            setLine(false)
            setStart(undefined)
            setEntity(undefined)
            area.show(!area.active || open)
            toggle(false)
          }}
        >
          {area.active && !open ? '退出选区' : '选区编辑'}
        </button>
      </div>
      <div role="status">
        {message ||
          (empty
            ? '点击网格放置第一块，也可以输入精确坐标。'
            : '按 1–9 切换快捷栏，R 旋转手持方块。')}
      </div>
      {open ? (
        <BlockList
          library={library!}
          selectItem={(id) => {
            setLine(false)
            setStart(undefined)
            used(id)
            prefer(id)
            setEntity(undefined)
            area.show(false)
            setMode('调整')
            toggle(false)
            setExpand(false)
            report('已选择库存物品，请点击容器并选择槽位。')
          }}
          {...{ label, glyph, assign, pack }}
        />
      ) : (
        <>
          {stockItem && (
            <div className="stockChoice">
              {glyph(stockItem)}
              <span>
                待写入 · {label(stockItem)}
                <small>选择容器和槽位，点「写入」确认</small>
              </span>
              <button onClick={() => prefer(undefined)}>取消</button>
            </div>
          )}
          {stockItem && entityKinds.includes(stockItem) && (
            <button className="wide" onClick={() => enterEntity(stockItem)}>
              作为实体放置
            </button>
          )}
          {entity ? (
            <EntityPanel
              {...{ stage, scene, draft, commit, report, disabled, label, glyph }}
              items={library!.items}
              initial={entity}
              start={filters.lo}
            />
          ) : area.active ? (
            area.panel
          ) : (
            <>
              <h3>点击工具</h3>
              <div className="editModes">
                {modes.map((m) => (
                  <button
                    key={m}
                    aria-pressed={!line && mode === m}
                    onClick={() => {
                      setLine(false)
                      setStart(undefined)
                      prefer(undefined)
                      setMode(m)
                    }}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <p>
                右键优先操作元件，Shift + 右键贴面放置。长按右键连放，一次撤销。按 L
                选两个端点沿轴铺设。
              </p>
              {flying ? (
                <p>
                  用「替换」左键覆盖目标。用「调整」选中方块，按 Esc
                  释放鼠标可编辑状态和库存。空白处只能在可见网格上放置。滚轮切换快捷栏，右上角可调速度。
                </p>
              ) : (
                <p>
                  左键移除，中键吸取。选「替换」左键覆盖，选「调整」修改状态或库存。拖动旋转，触屏轻点放置。
                </p>
              )}
              {assist && !flying && (
                <p>
                  辅助会调整贴附方向、红石线和铁轨的连接。需要精确指定状态时可关闭，或用「调整」修改。
                </p>
              )}
              {adjust && target && (
                <section className="targetEditor">
                  <h3>
                    {label(adjust.id)} <small>{adjust.pos.join(', ')}</small>
                  </h3>
                  <StateControls
                    title="目标"
                    brush={target}
                    pack={pack}
                    update={(block) => apply({ pos: at, block })}
                  />
                  {isStorage(adjust) && (
                    <StockEditor
                      key={adjust.pos.join() + adjust.id}
                      part={adjust}
                      preferred={adjust.id === 'minecraft:jukebox' ? undefined : stockItem}
                      items={
                        adjust.id === 'minecraft:jukebox'
                          ? discItems(scene.version)
                          : library!.items
                      }
                      label={label}
                      glyph={glyph}
                      apply={(stock) => apply({ pos: at, stock })}
                    />
                  )}
                  {!isStorage(adjust) && !Object.keys(target.state).length && (
                    <p>此方块没有可调整的状态。</p>
                  )}
                </section>
              )}
              <h3>
                精确坐标 <small>投影 XYZ</small>
              </h3>
              <div className="editCoords">
                {pos.map((v, i) => (
                  <label key={i}>
                    {'XYZ'[i]}
                    <input
                      aria-label={'编辑坐标 ' + 'XYZ'[i]}
                      type="number"
                      value={v}
                      onChange={(e) => setPos(pos.map((x, k) => (k === i ? e.target.value : x)))}
                    />
                  </label>
                ))}
              </div>
              <p data-edit-cell>
                {!validPosition(at) ? '坐标无效' : current ? label(current.id) : '空气'}
              </p>
              <div className="editModes">
                {modes.slice(1).map((m) => (
                  <button
                    key={m}
                    aria-label={'坐标' + m}
                    disabled={!validPosition(at) || (m === '放置' ? !!current : !current)}
                    onClick={() => {
                      if (m !== '调整') prefer(undefined)
                      operate(m, at)
                    }}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </>
          )}
          <button className="wide" onClick={exportFile}>
            导出投影 .litematic
          </button>
          <button className="wide" onClick={save}>
            保存编辑副本 .lens
          </button>
          <p>
            副本包含原始投影、NBT
            和修改步骤，重新打开可继续编辑。吸取只复制方块状态，新容器为空。完成编辑后可在模拟页选择载入时更新元件。
          </p>
        </>
      )}
    </article>
  )
}
