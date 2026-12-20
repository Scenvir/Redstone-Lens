import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  stages,
  kinds,
  causeDepth,
  causeWindow,
  type CausePath,
  traceLimit,
  type MicroEvent,
  type MicroQuery,
  type MicroResult,
  type Phase,
} from './micro'
import { simulationWorker, type Access } from './playback'
import type { Stage } from './stage'
import type { Vec } from './litematic'
import { historyLimit } from './circuit'

const order = Object.keys(stages) as Phase[]
const tags = { load: '载入', fluid: '流体', input: '操作', check: '检查' }
export const phaseTag = (p: Phase) => (p in tags ? tags[p as keyof typeof tags] : p)
export const xyz = (p: Vec) => p.map((x) => +x.toFixed(3)).join(', ')
const phaseTitle = (e: MicroEvent) => phaseTag(e.phase) + ' · ' + stages[e.phase]
type Params = Pick<Access, 'run' | 'label'> & { selected: number; stage: Stage | null }

const stops = {
  input: '追溯到手动输入',
  load: '追溯到载入',
  window: '已到回看范围，较早的请求未记录',
  depth: '达到 ' + causeDepth + ' 步上限',
  capacity: '事件过多，较早的记录已被覆盖',
  unknown: '没有更早的触发记录',
}

type TraceProps = Pick<Params, 'run' | 'label' | 'selected'> & {
  target: MicroEvent
  mark: (event: MicroEvent, points?: Vec[]) => void
}
export function TriggerPath(props: TraceProps) {
  const [visited, visit] = useState(false)
  const [segments, setSegments] = useState<
    { target: MicroEvent; selected: number; lookback: number }[]
  >([])
  const current = segments.at(-1) ?? {
    target: props.target,
    selected: props.selected,
    lookback: causeWindow,
  }
  return (
    <>
      {!!segments.length && (
        <button
          onClick={() => {
            props.mark(segments.at(-2)?.target ?? props.target)
            setSegments(segments.slice(0, -1))
          }}
        >
          返回上一段
        </button>
      )}
      <TraceSegment
        key={segments.length}
        {...props}
        {...current}
        continued={visited}
        more={(target, selected, lookback) => {
          visit(true)
          props.mark(target)
          setSegments([...segments, { target, selected, lookback }])
        }}
      />
    </>
  )
}
function TraceSegment({
  run,
  label,
  selected,
  target,
  mark,
  lookback,
  continued,
  more,
}: TraceProps & {
  lookback: number
  continued: boolean
  more: (target: MicroEvent, tick: number, lookback: number) => void
}) {
  const [open, setOpen] = useState(continued)
  const [expanded, expand] = useState(false)
  const [path, setPath] = useState<CausePath>()
  const [error, fail] = useState('')
  const [active, setActive] = useState(0)
  useEffect(() => {
    if (!open || path) return
    let worker: Worker | undefined
    try {
      const base = run.replay(0, 1)
      const request: MicroQuery = {
        type: 'micro',
        cells: base.cells,
        bodies: base.bodies ?? [],
        options: base.options ?? {},
        tick: selected,
        actions: base.actions.filter((a) => a.tick <= selected),
        deep: true,
        causeOrder: target.order,
        lookback,
      }
      const w = (worker = simulationWorker())
      w.onmessage = ({ data }: MessageEvent<MicroResult>) => {
        w.terminate()
        if (data.path) setPath(data.path)
        else fail(data.error ?? '找不到目标事件，请重新追踪。')
      }
      w.onerror = (e) => {
        w.terminate()
        fail(e.message || '溯源线程出错')
      }
      w.postMessage(request)
    } catch (e) {
      worker?.terminate()
      fail(String(e))
    }
    return () => worker?.terminate()
  }, [run, selected, target, open, path, lookback])
  const folded = !expanded && path?.feedback !== undefined
  const steps = path?.steps.slice(0, folded ? path.feedback! + 1 : undefined)
  return (
    <div className="triggerPath">
      <button
        aria-expanded={open}
        onClick={() => {
          if (open) {
            mark(target)
            setActive(0)
          }
          fail('')
          setOpen(!open)
        }}
      >
        {open ? (path || error ? '收起溯源' : '取消溯源') : '追溯触发'}
      </button>
      {open &&
        (error ? (
          <p role="alert">{error}</p>
        ) : !path ? (
          <small role="status">正在回看至 {Math.max(0, selected - lookback)} gt…</small>
        ) : (
          <>
            <small>从所选事件向前追踪，点选可定位。记录触发检查的更新，供电可能另有来源。</small>
            <div className="triggerSteps" aria-label="触发路径">
              {steps?.map((e, i) => (
                <button
                  key={i}
                  aria-pressed={active === i}
                  onClick={() => {
                    setActive(i)
                    mark(
                      e,
                      steps?.filter((s) => !s.entity).map((s) => s.pos),
                    )
                  }}
                >
                  <b>
                    {e.tick} gt · #{e.order} · {phaseTag(e.phase)}
                  </b>
                  <span>
                    {label('minecraft:' + e.id)} · {kinds[e.kind]} · {e.detail}
                  </span>
                  <small>
                    {e.from && '(' + xyz(e.from) + ') → '}
                    {e.via && '(' + xyz(e.via) + ') → '}({xyz(e.pos)})
                  </small>
                  {e.inputs && (
                    <small>
                      检查时邻位供电 ·{' '}
                      {e.inputs
                        .map(
                          (x) =>
                            (x.qc
                              ? 'QC '
                              : x.role === 'rear'
                                ? '后端 '
                                : x.role === 'side'
                                  ? '侧面 '
                                  : x.role === 'support'
                                    ? '附着面 '
                                    : '') +
                            '(' +
                            xyz(x.pos) +
                            ') ' +
                            x.level +
                            (x.via ? ' 经 (' + xyz(x.via) + ')' : ''),
                        )
                        .join(' / ') || '无'}
                    </small>
                  )}
                </button>
              ))}
            </div>
            {path.feedback !== undefined && (
              <button
                onClick={() => {
                  if (expanded && active > path.feedback!) {
                    setActive(0)
                    mark(target)
                  }
                  expand(!expanded)
                }}
              >
                {expanded ? '折叠可能的反馈' : '可能的反馈 · 展开更早记录'}
              </button>
            )}
            {!folded && (
              <small role="status">
                {stops[path.stop]} · {steps?.length} 步
              </small>
            )}
            {!folded &&
              (path.stop === 'depth' || path.stop === 'window' || path.stop === 'capacity') &&
              (path.steps.length > 1 || (path.stop === 'window' && lookback < historyLimit)) && (
                <button
                  onClick={() => {
                    const last = path.steps.at(-1)!
                    more(last, last.tick, path.stop === 'window' ? historyLimit : causeWindow)
                  }}
                >
                  从末步继续向前
                </button>
              )}
          </>
        ))}
    </div>
  )
}

export function MicroPanel({ run, selected, stage, label }: Params) {
  const { ready, running, tick } = useSyncExternalStore(run.subscribe, run.snapshot)
  const [deep, setDeep] = useState(run.blocks.length < 20000)
  const [onlyProbes, setOnlyProbes] = useState(false)
  const [coord, setCoord] = useState('')
  const [focus, setFocus] = useState<Vec>()
  const [phase, setPhase] = useState<Phase>()
  const [capture, setCapture] = useState<Phase>()
  const [search, setSearch] = useState('')
  const [version, retry] = useState(0)
  const [result, finish] = useState<MicroResult>()
  const [problem, fail] = useState('')
  const [step, pick] = useState<number>()
  const [pending, setPending] = useState(false)
  const stop = useRef<() => void>(() => {})
  const undo = useRef<(() => void) | undefined>(undefined)
  const list = useRef<HTMLDivElement>(null)
  const probes = onlyProbes ? run.probes : undefined
  const active = ready && !running
  useEffect(() => {
    finish(undefined)
    fail('')
    pick(undefined)
    if (!active) {
      setPending(false)
      return
    }
    if (probes && !probes.length) {
      fail('请先添加探针，或取消「仅探针」。')
      setPending(false)
      return
    }
    const abort = new AbortController()
    let worker: Worker | undefined
    const dispose = () => {
      abort.abort()
      worker?.terminate()
      undo.current?.()
      undo.current = undefined
    }
    stop.current = () => {
      dispose()
      setPending(false)
      fail('追踪已取消。')
    }
    setPending(true)
    void run
      .settled(abort.signal)
      .then(() => {
        if (abort.signal.aborted) return
        const base = run.replay(0, 1)
        const query: MicroQuery = {
          type: 'micro',
          tick: selected,
          actions: base.actions.filter((a) => a.tick <= selected),
          cells: base.cells,
          bodies: base.bodies ?? [],
          options: base.options ?? {},
          deep,
          focus,
          probes: probes?.map((p) => p.index),
          phase: capture,
        }
        const w = (worker = simulationWorker())
        w.onerror = (e) => {
          w.terminate()
          if (!abort.signal.aborted) {
            fail(e.message || '追踪线程出错')
            setPending(false)
          }
        }
        w.onmessage = ({ data }: MessageEvent<MicroResult>) => {
          w.terminate()
          if (abort.signal.aborted) return
          if (data.error) fail(data.error)
          else finish(data)
          setPending(false)
        }
        w.postMessage(query)
      })
      .catch((e) => {
        worker?.terminate()
        if (!abort.signal.aborted) {
          fail(String(e))
          setPending(false)
        }
      })
    return dispose
  }, [
    run,
    run.generation,
    run.actionCount,
    active,
    selected,
    version,
    deep,
    focus,
    probes,
    capture,
  ])
  const query = search.trim().toLowerCase()
  const rows = (result?.events ?? []).filter(
    (e) =>
      (!phase || e.phase === phase) &&
      (!query ||
        [label('minecraft:' + e.id), e.id, e.detail, phaseTitle(e), kinds[e.kind], e.pos.join(',')]
          .join(' ')
          .toLowerCase()
          .includes(query)),
  )
  const current = rows.findIndex((e) => e.order === step)
  const event = rows[current]
  // The slider uses event order, including multiple runs of the same phase
  // during a synthetic zero pulse. Bound painting work even for large traces.
  const slices = Math.min(rows.length, 128)
  const gradient = Array.from({ length: slices }, (_, i) => {
    const p = rows[Math.floor((i * rows.length) / slices)].phase
    return (
      'var(--tick-' +
      p +
      ',var(--soft)) ' +
      (100 * i) / slices +
      '% ' +
      (100 * (i + 1)) / slices +
      '%'
    )
  }).join(',')
  useEffect(() => {
    const node = list.current
    const active = node?.querySelector<HTMLElement>('[aria-pressed=true]')
    if (!node || !active) return
    const delta = active.getBoundingClientRect().top - node.getBoundingClientRect().top
    if (delta < 0) node.scrollTop += delta
    else if (delta + active.offsetHeight > node.clientHeight)
      node.scrollTop += delta + active.offsetHeight - node.clientHeight
  }, [step])
  const mark = (e: MicroEvent, points?: Vec[]) => {
    const part = e.entity
      ? e.index < 0
        ? run.drops[~e.index]
        : run.entities[e.index]
      : run.blocks[e.index]
    undo.current?.()
    if (part && stage)
      undo.current = stage.markTrace(
        {
          ...part,
          pos: e.pos,
          id: 'minecraft:' + e.id,
          offset: undefined,
          hidden: false,
        },
        points ?? e.inputs?.map((s) => s.pos),
      )
  }
  const show = (e: MicroEvent) => {
    pick(e.order)
    mark(e)
  }
  const clear = () => {
    pick(undefined)
    undo.current?.()
    undo.current = undefined
  }
  const [invalid, setInvalid] = useState(false)
  const nextPhase = rows.findIndex((r, i) => i > current && r.phase !== event?.phase)
  const start = Math.max(0, Math.min(current - 5, rows.length - 14))
  const narrow = (p?: Phase) => {
    clear()
    setPhase(p)
    if (capture || (result && result.matched > traceLimit)) setCapture(p)
  }
  return (
    <section className="micro" aria-label="游戏刻内微时序">
      <div className="microOptions">
        <label>
          <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} />
          深度追踪
        </label>
        <label>
          <input
            type="checkbox"
            checked={onlyProbes}
            onChange={(e) => setOnlyProbes(e.target.checked)}
          />
          仅探针
        </label>
        <button onClick={() => retry((v) => v + 1)} disabled={!active || pending}>
          重新追踪
        </button>
      </div>
      <form
        className="microFilter"
        onSubmit={(e) => {
          e.preventDefault()
          const nums = coord
            .trim()
            .split(/[,，\s]+/)
            .map(Number)
          const bad = !!coord.trim() && (nums.length !== 3 || !nums.every(Number.isSafeInteger))
          setInvalid(bad)
          if (!bad) setFocus(coord.trim() ? (nums as Vec) : undefined)
        }}
      >
        <input
          type="text"
          className="simQuery"
          aria-label="追踪坐标"
          value={coord}
          onChange={(e) => setCoord(e.target.value)}
          placeholder="限定坐标 X, Y, Z"
        />
        <button type="submit">应用</button>
        {(focus || invalid) && (
          <button
            type="button"
            onClick={() => {
              setCoord('')
              setFocus(undefined)
              setInvalid(false)
            }}
          >
            清除
          </button>
        )}
      </form>
      {invalid && <p className="simWarning">请输入三个整数坐标。</p>}
      {focus && <small>已限定来源、经过位置或目标在 ({xyz(focus)}) 的事件。</small>}
      {!active && <p>暂停后可查看选定游戏刻。</p>}
      {pending && (
        <div className="microOptions" role="status">
          正在重放至 {selected} gt… <button onClick={() => stop.current()}>取消追踪</button>
        </div>
      )}
      {problem && <p className="simWarning">{problem}</p>}
      {result && (
        <>
          <div className="microBar" aria-label="按阶段筛选">
            <button aria-pressed={!phase} onClick={() => narrow()}>
              全部<strong>{Object.values(result.counts).reduce((a, b) => a + b, 0)}</strong>
            </button>
            {order
              .filter(
                (p) =>
                  (p !== 'load' && p !== 'check' && p !== 'input') ||
                  result.counts[p] ||
                  p === phase,
              )
              .map((p) => (
                <button
                  key={p}
                  data-phase={p}
                  title={stages[p]}
                  aria-label={stages[p]}
                  aria-pressed={phase === p}
                  onClick={() => narrow(phase === p ? undefined : p)}
                >
                  {phaseTag(p)}
                  <strong>{result.counts[p] ?? 0}</strong>
                </button>
              ))}
          </div>
          <div className="microCaption">
            {phase ? stages[phase] : '按发生顺序排列'} · {result.tick} gt · {rows.length} 条
          </div>
          {!!rows.length && (
            <input
              className="microSlider"
              aria-label="刻内事件序号"
              type="range"
              min={1}
              max={rows.length}
              step={1}
              value={Math.max(1, current + 1)}
              aria-valuetext={
                event ? '第 ' + (current + 1) + ' 条 · ' + phaseTitle(event) : '尚未选择'
              }
              onChange={(e) => show(rows[Number(e.target.value) - 1])}
              onClick={(e) => {
                if (!event) show(rows[Number(e.currentTarget.value) - 1])
              }}
              style={{ backgroundImage: 'linear-gradient(to right,' + gradient + ')' }}
            />
          )}
          {result.matched > traceLimit && (
            <p className="simWarning">
              已截取前 {traceLimit} / {result.matched}{' '}
              条。选择阶段、探针或坐标可重新采集后面的事件。
            </p>
          )}
          <input
            className="simQuery"
            value={search}
            aria-label="筛选微时序事件"
            placeholder="搜索元件、动作、NC 或 PP"
            onChange={(e) => {
              clear()
              setSearch(e.target.value)
            }}
          />
          <div className="microNav">
            <button disabled={current <= 0} onClick={() => show(rows[current - 1])}>
              上一事件
            </button>
            <button disabled={current + 1 >= rows.length} onClick={() => show(rows[current + 1])}>
              下一事件
            </button>
            <button disabled={nextPhase < 0} onClick={() => show(rows[nextPhase])}>
              下一阶段
            </button>
          </div>
          {event && (
            <div className="microDetail" data-phase={event.phase}>
              <strong>
                #{event.order} · {phaseTitle(event)}
              </strong>
              <div>
                {label('minecraft:' + event.id)} · {kinds[event.kind]} · {event.detail}
              </div>
              <div>
                {event.from && '(' + xyz(event.from) + ') → '}
                {event.via && '(' + xyz(event.via) + ') → '}({xyz(event.pos)})
              </div>
              {event.kind === 'ticker' && event.detail.startsWith('活塞临时方块实体') && (
                <small>
                  moving_piston 临时记录这里的方块和移动进度。箱子、漏斗和熔炉不能被活塞搬走。
                </small>
              )}
              {event.due !== undefined && (
                <div>
                  到期 {event.due} gt · 优先级 {event.priority} · 入队序号 {event.sequence}
                </div>
              )}
              {deep && (
                <TriggerPath
                  key={selected + '-' + event.order}
                  run={run}
                  label={label}
                  selected={selected}
                  target={event}
                  mark={mark}
                />
              )}
            </div>
          )}
          {!rows.length && (
            <p>
              {query || phase || focus || probes ? '没有符合条件的记录。' : '本刻未记录到事件。'}
            </p>
          )}
          {!!rows.length && (
            <div className="microList" ref={list}>
              {start > 0 && (
                <button onClick={() => show(rows[Math.max(0, start - 8)])}>
                  向前查看 · 前面还有 {start} 条
                </button>
              )}
              {rows.slice(start, start + 14).map((e) => (
                <button
                  type="button"
                  className="microRow"
                  key={e.order}
                  data-phase={e.phase}
                  data-kind={e.kind}
                  title={phaseTitle(e) + ' · ' + e.detail}
                  aria-pressed={step === e.order}
                  onClick={() => show(e)}
                >
                  <span>
                    #{e.order}
                    <b>{phaseTag(e.phase)}</b>
                  </span>
                  <span>
                    <strong>
                      {kinds[e.kind]} · {label('minecraft:' + e.id)}
                    </strong>{' '}
                    {e.detail}
                    <small>
                      {e.from && xyz(e.from) + ' → '}
                      {e.via && xyz(e.via) + ' → '}
                      {xyz(e.pos)}
                      {e.due !== undefined &&
                        ' · ' + e.due + ' gt · P' + e.priority + ' · #' + e.sequence}
                    </small>
                  </span>
                </button>
              ))}
              {start + 14 < rows.length && (
                <button onClick={() => show(rows[start + 14])}>
                  向后查看 · 还有 {rows.length - start - 14} 条
                </button>
              )}
            </div>
          )}
        </>
      )}
      <p>
        高亮事件坐标，模型保持 {tick} gt 刻末状态。色带按事件数排列，长度与耗时无关。
        {deep
          ? 'NC 为邻居更新，PP 为形状更新。只显示 Lens 已模拟的通知。'
          : '勾选深度追踪可查看 NC、PP 和方块实体运算。'}
      </p>
    </section>
  )
}
