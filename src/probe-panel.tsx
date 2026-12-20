import { useEffect, useMemo, useRef, useState } from 'react'
import { probeName } from './circuit'
import { type MicroEvent, type MicroQuery, type MicroResult, kinds, type Supply } from './micro'
import { TriggerPath, phaseTag, xyz } from './micro-panel'
import { simulationWorker, type Access } from './playback'
import { analyzeProbe, type ProbeHistory } from './probe'
import { download, type Stage } from './stage'
import type { Vec } from './litematic'

type Props = Pick<Access, 'run' | 'label'> & { selected: number; stage: Stage | null }
const coords = (p: Vec) => '(' + xyz(p) + ')'
function channel(s: Supply, at: Vec) {
  const p = s.via ?? s.pos
  const face = [
    p[0] > at[0] ? '东' : p[0] < at[0] ? '西' : '',
    p[1] > at[1] ? '上' : p[1] < at[1] ? '下' : '',
    p[2] > at[2] ? '南' : p[2] < at[2] ? '北' : '',
  ].join('')
  const role = s.qc
    ? 'QC '
    : s.role === 'rear'
      ? '后端 '
      : s.role === 'side'
        ? '侧面 '
        : s.role === 'support'
          ? '附着面 '
          : ''
  return role + face + ' ' + coords(s.pos) + (s.via ? ' 经 ' + coords(s.via) : '')
}

export function ProbePanel(props: Props) {
  const { run, label } = props
  const [choice, choose] = useState(run.probes[0]?.index)
  const probe = run.probes.find((p) => p.index === choice) ?? run.probes[0]
  const [attempt, retry] = useState(0)
  const [history, finish] = useState<ProbeHistory>()
  const [problem, fail] = useState('')
  const [stopped, stop] = useState(false)
  const index = probe?.index
  useEffect(() => {
    finish(undefined)
    fail('')
    if (stopped || index === undefined) return
    const controller = new AbortController()
    let worker: Worker | undefined
    void run
      .settled(controller.signal)
      .then(() => {
        if (controller.signal.aborted) return
        const base = run.replay(0, 1)
        const request: MicroQuery = {
          type: 'micro',
          probeIndex: index,
          deep: true,
          cells: base.cells,
          bodies: base.bodies ?? [],
          options: base.options ?? {},
          actions: base.actions,
          tick: base.tick,
        }
        const w = (worker = simulationWorker())
        w.onmessage = ({ data }: MessageEvent<MicroResult>) => {
          w.terminate()
          if (controller.signal.aborted) return
          if (data.probe) finish(data.probe)
          else fail(data.error ?? '没有探针记录')
        }
        w.onerror = (e) => {
          w.terminate()
          if (!controller.signal.aborted) fail(e.message || '探针重放失败')
        }
        w.postMessage(request)
      })
      .catch((e) => {
        worker?.terminate()
        if (!controller.signal.aborted) fail(String(e))
      })
    return () => {
      controller.abort()
      worker?.terminate()
    }
  }, [run, index, attempt, stopped])
  if (!probe) return <p>请先添加探针。</p>
  return (
    <section className="micro probeHistory" aria-label="探针历史">
      <div className="microOptions">
        <select
          aria-label="分析探针"
          value={index}
          onChange={(e) => {
            choose(+e.target.value)
            stop(false)
          }}
        >
          {run.probes.map((p) => (
            <option key={p.index} value={p.index}>
              {probeName(p)} · {label(run.blocks[p.index].id)} {coords(run.blocks[p.index].pos)}
            </option>
          ))}
        </select>
        {!history && !problem && !stopped && <button onClick={() => stop(true)}>取消采集</button>}
        {(problem || stopped) && (
          <button
            onClick={() => {
              stop(false)
              retry(attempt + 1)
            }}
          >
            重新采集
          </button>
        )}
      </div>
      {problem ? (
        <p role="alert">{problem}</p>
      ) : stopped ? (
        <p>采集已取消。</p>
      ) : !history ? (
        <p role="status">正在重放探针历史…</p>
      ) : (
        <ProbeTimeline {...props} key={index} index={probe.index} history={history} />
      )}
    </section>
  )
}

function ProbeTimeline({
  run,
  stage,
  label,
  selected,
  history,
  index,
}: Props & { history: ProbeHistory; index: number }) {
  const { rows, pulses, rhythm } = useMemo(() => analyzeProbe(history), [history])
  const time = run.snapshot().tick
  const byTick = useMemo(() => {
    const ticks = new Map<number, typeof rows>()
    for (const row of rows) {
      const t = row.event.tick
      const group = ticks.get(t)
      if (group) group.push(row)
      else ticks.set(t, [row])
    }
    return ticks
  }, [rows])
  const ticks = [...byTick.keys()]
  const previous = ticks.filter((t) => t < selected).at(-1)
  const next = ticks.find((t) => t > selected)
  const group = byTick.get(selected) ?? []
  const save = () => {
    const report = {
      format: 'lens-probe-1',
      index,
      id: run.spec.cells[index].id,
      origin: run.origin,
      end: time,
      ...history,
      pulses,
      rhythm,
    }
    download(
      new Blob([JSON.stringify(report)], { type: 'application/json' }),
      'Lens-probe-' + index + '-' + time + 'gt.json',
    )
  }
  const [choice, choose] = useState<number>()
  const [branch, setBranch] = useState<number>()
  const cursor = group.findIndex((r) => r.event.order === choice)
  const active = cursor < 0 ? 0 : cursor
  const row = group[active]
  const event = row?.event
  const undo = useRef<(() => void) | undefined>(undefined)
  const mark = (e: MicroEvent, points?: Vec[]) => {
    undo.current?.()
    const part = e.entity
      ? e.index < 0
        ? run.drops[~e.index]
        : run.entities[e.index]
      : run.blocks[e.index]
    if (stage && part)
      undo.current = stage.markTrace(
        { ...part, pos: e.pos, id: 'minecraft:' + e.id, offset: undefined, hidden: false },
        points ?? (e.inputs ?? []).flatMap((s) => (s.via ? [s.pos, s.via] : [s.pos])),
      )
  }
  useEffect(() => {
    choose(undefined)
    setBranch(undefined)
    return () => {
      undo.current?.()
      undo.current = undefined
    }
  }, [selected, history, stage])
  const pick = (i: number) => {
    const e = group[i].event
    choose(e.order)
    setBranch(undefined)
    mark(e)
  }
  const supply = branch === undefined ? undefined : event?.inputs?.[branch]
  const source = supply?.source
  const target = useMemo(
    () =>
      source && supply
        ? {
            ...event,
            index: source.index,
            id: source.id,
            pos: supply.pos,
            order: source.order,
            kind: 'write' as const,
            inputs: undefined,
          }
        : event,
    [event, source, supply],
  )
  const offset = Math.max(0, Math.min(active - 3, group.length - 8))
  const start = group[0]?.event.before ?? group[0]?.output ?? history.initial
  const wave =
    group.reduce(
      (line, r, i) => line + 'H' + (i + 1) + 'V' + (17 - r.output),
      'M0 ' + (17 - start),
    ) +
    'H' +
    (group.length + 1)
  return (
    <>
      <div className="probeStats">
        <div>
          <b>
            {history.start}–{time} gt · {rows.length} 条事件
          </b>
          <button aria-label="导出探针历史 JSON" onClick={save}>
            JSON ↓
          </button>
        </div>
        <span>
          {pulses.length} 个完整高脉冲
          {pulses.length > 0 && ' · 最近宽度 ' + pulses.at(-1)!.width + ' gt'}
        </span>
        {rhythm ? (
          <strong>
            观测周期 {rhythm.period} gt · 高 {rhythm.width} gt · 占空比{' '}
            {+(100 * rhythm.duty).toFixed(1)}%（{rhythm.cycles} 轮）
          </strong>
        ) : (
          <span>未观察到连续 3 轮等间隔、等宽脉冲</span>
        )}
      </div>
      {history.dropped > 0 && (
        <p className="simWarning">已截去较早的 {history.dropped} 条事件，统计仅含保留记录。</p>
      )}
      <div className="microNav">
        <button
          aria-label="上个有记录的游戏刻"
          disabled={previous === undefined}
          onClick={() => run.inspect(previous)}
        >
          ← 前一刻
        </button>
        <select
          aria-label="探针事件所在刻"
          value={selected}
          onChange={(e) => run.inspect(+e.target.value)}
        >
          {!group.length && <option value={selected}>{selected} gt · 无记录</option>}
          {ticks.map((t) => (
            <option key={t} value={t}>
              {t} gt · {byTick.get(t)!.length} 条
            </option>
          ))}
        </select>
        <button
          aria-label="下个有记录的游戏刻"
          disabled={next === undefined}
          onClick={() => run.inspect(next)}
        >
          后一刻 →
        </button>
      </div>
      {!row ? (
        <p>该刻无保留事件。可点波形或切换到相邻有事件的游戏刻。</p>
      ) : (
        <>
          <small>
            元件读数 · 按事件等距排列 · {active + 1} / {group.length}
          </small>
          <svg
            className="probeWave"
            viewBox={'0 0 ' + (group.length + 1) + ' 19'}
            preserveAspectRatio="none"
            role="img"
            aria-label="刻内信号波形"
            onClick={(e) => {
              const b = e.currentTarget.getBoundingClientRect()
              pick(
                Math.max(
                  0,
                  Math.min(
                    group.length - 1,
                    Math.floor(((e.clientX - b.left) * (group.length + 1)) / b.width) - 1,
                  ),
                ),
              )
            }}
          >
            <rect x={active + 1} width={1} height={19} fill="currentColor" opacity=".13" />
            <path
              d={wave}
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <div className="microNav">
            <button disabled={!active} onClick={() => pick(active - 1)}>
              前一条
            </button>
            <input
              type="range"
              aria-label="探针刻内事件"
              min={1}
              max={group.length}
              value={active + 1}
              onChange={(e) => pick(+e.target.value - 1)}
            />
            <button disabled={active + 1 >= group.length} onClick={() => pick(active + 1)}>
              后一条
            </button>
          </div>
          <div className="probeEvents">
            {group.slice(offset, offset + 8).map(({ event: e, changed }, i) => (
              <button
                key={e.order}
                aria-pressed={i + offset === active}
                data-kind={e.kind}
                onClick={() => pick(i + offset)}
              >
                <b>
                  #{e.order} {phaseTag(e.phase)}
                </b>
                <span>
                  {kinds[e.kind]} · {e.detail}
                </span>
                {e.inputs && (
                  <small>
                    {changed ? '输入变化 · ' : ''}
                    {e.inputs.length ? e.inputs.length + ' 路' : '无电'}
                  </small>
                )}
              </button>
            ))}
          </div>
          <div className="microDetail" data-phase={event.phase}>
            <button className="probeFocus" onClick={() => pick(active)}>
              定位 #{event.order} · {coords(event.pos)} · 读数 {row.output}
            </button>
            {event.from && (
              <div>
                来自 {coords(event.from)}
                {event.via && ' 经 ' + coords(event.via)}
              </div>
            )}
            {event.due !== undefined && (
              <div>
                到期 {event.due} gt · 优先级 {event.priority} · 入队 #{event.sequence}
              </div>
            )}
            {event.inputs && (
              <div>检查时供电 · {event.inputs.length ? event.inputs.length + ' 路' : '无'}</div>
            )}
            {event.id === 'repeater' && event.inputs?.some((s) => s.role === 'side') && (
              <div>侧面锁定，后端信号不改变输出。</div>
            )}
            {event.inputs?.map((s, i) => (
              <button
                className="probeSupply"
                key={i}
                aria-pressed={branch === i}
                onClick={() => {
                  if (branch === i) {
                    pick(active)
                    return
                  }
                  setBranch(i)
                  mark({ ...event, pos: s.pos }, [event.pos, ...(s.via ? [s.via] : [])])
                }}
              >
                <b>
                  {channel(s, event.pos)} · 强度 {s.level}
                </b>
                <small>
                  {s.source
                    ? '上次信号变化 ' + s.source.tick + ' gt · #' + s.source.order
                    : '仅定位 · 未记录来源信号变化'}
                </small>
              </button>
            ))}
            {row.removed.map((s, i) => (
              <div key={i}>已断开 · {channel(s, event.pos)}</div>
            ))}
            {supply && <button onClick={() => pick(active)}>返回本次检查</button>}
            {(!supply || source) && (
              <>
                {source && <strong>追溯该路上次信号变化</strong>}
                <TriggerPath
                  key={(source?.tick ?? selected) + '-' + target.order}
                  run={run}
                  label={label}
                  selected={source?.tick ?? selected}
                  target={target}
                  mark={mark}
                />
              </>
            )}
          </div>
          <small>
            橙框标记所选位置，绿框标记输入或路径。信号在元件检查时采集，模型保持当前刻末状态。
          </small>
        </>
      )}
    </>
  )
}
