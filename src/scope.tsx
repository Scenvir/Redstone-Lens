import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  maxProbes,
  component,
  updateLimit,
  probeName as letter,
  type Probe,
  type Trigger,
  type Sample,
} from './circuit'
import { download, type Stage } from './stage'
import { included, type Filters } from './mesh'
import { xyzText } from './models'
import type { Access, Session } from './playback'
import { MicroPanel, phaseTag } from './micro-panel'
import { ProbePanel } from './probe-panel'
import { stages } from './micro'

const colors = [
  '#6753d9',
  '#007f76',
  '#b75b10',
  '#2064c8',
  '#b33269',
  '#507321',
  '#8142a1',
  '#975141',
]
const conditions: Record<Trigger, string> = {
  off: '无断点',
  rise: '上升沿',
  fall: '下降沿',
  change: '信号变化',
  equal: '变为指定值',
}

function Badge({ probe }: { probe: Probe }) {
  return (
    <span className="probeId" style={{ backgroundColor: colors[probe.slot] }}>
      {letter(probe)}
    </span>
  )
}

export function Pins({ run, stage, f }: { run: Session; stage: Stage | null; f: Filters }) {
  const probes = useSyncExternalStore(run.subscribe, () => run.probes)
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!stage) return
    stage.pins = probes
      .map((p, i) => ({
        node: root.current!.children[i] as HTMLElement,
        part: run.blocks[p.index],
      }))
      .filter(({ part, node }) => {
        node.hidden = !included(part, f)
        return !node.hidden
      })
    stage.positionPins()
    return () => {
      stage.pins = []
    }
  }, [run, stage, f, probes])
  return (
    <div ref={root} className="scopePins" aria-hidden="true">
      {probes.map((p) => (
        <div key={p.index} style={{ color: colors[p.slot] }}>
          <Badge probe={p} />
        </div>
      ))}
    </div>
  )
}

// A missing value is a gap (a probe that wasn't attached yet). Never draw it as a low signal.
function trace(samples: Sample[], index: number) {
  let line = '',
    extra = '',
    area = ''
  // Draw a single horizontal segment per run of equal values.
  let previous: number | undefined
  for (let x = 0; x < samples.length; x++) {
    const v = samples[x].values[index]
    if (samples[x].transitions[index] > 1) extra += 'M' + (x + 0.5) + ' 2V19'
    if (v === previous) continue
    if (previous !== undefined) {
      line += 'H' + x
      area += 'H' + x
      if (v === undefined) area += 'V20Z'
    }
    if (v !== undefined) {
      const y = 18 - v
      line += previous === undefined ? 'M' + x + ' ' + y : 'V' + y
      area += (previous === undefined ? 'M' + x + ' 20' : '') + 'V' + y
    }
    previous = v
  }
  if (previous !== undefined) {
    line += 'H' + samples.length
    area += 'H' + samples.length + 'V20Z'
  }
  return { line, extra, area }
}

type OpenScope = { openScope: () => void }
export function Scope({
  run,
  label,
  select,
  openScope,
  openLog,
  close,
}: Access & OpenScope & { close: () => void; openLog: () => void }) {
  const { tick, cursor, hit, ready } = useSyncExternalStore(run.subscribe, run.snapshot)
  const [span, setSpan] = useState(32)
  const selected = cursor ?? tick
  const { probes, history } = run
  const first = history.first
  const lastPage = Math.max(first, tick - span + 1)
  const start =
    selected >= lastPage ? lastPage : first + Math.floor((selected - first) / span) * span
  const samples = history.rows.slice(start - first, start - first + span)
  const sample = history.at(selected)
  const pick = (t: number) => {
    if (!ready || !history.at(t)) return
    run.inspect(t)
    openLog()
  }
  const exportWave = () =>
    download(
      new Blob([history.csv(probes, run.spec.cells)], { type: 'text/csv;charset=utf-8' }),
      'Redstone-Lens-' + tick + 'gt.csv',
    )
  return (
    <section className="scope" aria-label="信号波形">
      <div className="scopeBar">
        <button onClick={openScope} title="管理探针与断点">
          <svg
            width="18"
            height="16"
            viewBox="0 0 18 16"
            stroke="currentColor"
            strokeWidth="2"
            fill="none"
          >
            <path d="M0 13h4V3h6v10h5V3h3" />
          </svg>
          波形 <strong data-cursor>{selected} gt</strong>
        </button>
        {cursor !== undefined && (
          <button className="liveButton" onClick={() => run.inspect()}>
            回到实时
          </button>
        )}
        <select value={span} aria-label="波形窗口" onChange={(e) => setSpan(+e.target.value)}>
          {[32, 64, 128, 256].map((n) => (
            <option value={n} key={n}>
              {n} gt
            </option>
          ))}
        </select>
        <button
          onClick={exportWave}
          disabled={!ready || !probes.length}
          aria-label="导出波形 CSV"
          title="导出保留的全部采样"
        >
          CSV ↓
        </button>
        <button onClick={close} aria-label="收起波形" title="收起波形">
          ×
        </button>
      </div>
      {!probes.length && <p>在视图中点击红石元件，再点「加入波形」。</p>}
      {!!probes.length && (
        <div className="traces">
          <div className="traceAxis">
            {Array.from({ length: 8 }, (_, i) => (
              <span key={i} style={{ left: i * 12.5 + '%' }}>
                {start + (i * span) / 8}
              </span>
            ))}
          </div>
          {probes.map((probe) => {
            const p = run.blocks[probe.index],
              name = label(p.id)
            const value = sample?.values[probe.index]
            const paths = trace(samples, probe.index)
            const multi = sample?.transitions[probe.index] ?? 0
            return (
              <div key={probe.index} className="traceRow" style={{ color: colors[probe.slot] }}>
                <button
                  title={
                    name +
                    ' · ' +
                    xyzText(p.pos) +
                    (multi > 1 ? ' · 同刻变化 ' + multi + ' 次' : '')
                  }
                  aria-label={'定位探针 ' + letter(probe)}
                  onClick={() => select(p, true)}
                >
                  <Badge probe={probe} />
                  <span>{name}</span>
                  {multi > 1 && <span className="multiCount">×{multi}</span>}
                  <strong data-reading={letter(probe)}>{value ?? '—'}</strong>
                </button>
                <div
                  className="plot"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect()
                    pick(start + Math.floor(((e.clientX - rect.left) * span) / rect.width))
                  }}
                >
                  <svg
                    viewBox={'0 0 ' + span + ' 21'}
                    preserveAspectRatio="none"
                    width="100%"
                    height="100%"
                    aria-label={letter(probe) + ' ' + name + ' ' + (value ?? '未采样')}
                  >
                    <path d={paths.area} fill="currentColor" fillOpacity=".09" />
                    <path
                      d={paths.line}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      vectorEffect="non-scaling-stroke"
                    />
                    {paths.extra && (
                      <path
                        d={paths.extra}
                        stroke="#dc3b5b"
                        strokeDasharray="3 2"
                        strokeWidth="2"
                        vectorEffect="non-scaling-stroke"
                      >
                        <title>同刻多次变化，点击查看更新顺序</title>
                      </path>
                    )}
                  </svg>
                  <span
                    className="timeMarker"
                    style={{
                      left: ((selected - start) * 100) / span + '%',
                      width: 100 / span + '%',
                    }}
                  />
                  {hit &&
                    hit.index === probe.index &&
                    hit.tick >= start &&
                    hit.tick < start + span && (
                      <span
                        className="hitDot"
                        style={{
                          left: ((hit.tick - start + 0.5) * 100) / span + '%',
                          top: ((18 - hit.after) / 21) * 100 + '%',
                        }}
                      />
                    )}
                </div>
              </div>
            )
          })}
        </div>
      )}
      <div className="scopeFoot">
        <span>{first} gt</span>
        <input
          type="range"
          min={first}
          max={tick}
          value={selected}
          aria-label="查看历史刻"
          disabled={!ready || first === tick}
          onChange={(e) => pick(+e.target.value)}
        />
        <span>{tick} gt</span>
        {cursor !== undefined && selected !== tick && (
          <button className="liveButton" disabled={!ready} onClick={() => run.seek(selected)}>
            回到此刻
          </button>
        )}
        <span>
          {cursor !== undefined && selected !== tick
            ? '正在查看历史，模型保持实时状态'
            : '点击波形查看该刻更新'}
        </span>
      </div>
    </section>
  )
}

export function DebugPanel({
  run,
  label,
  select,
  show,
  stage,
  openScope,
}: Access & OpenScope & { show: boolean; stage: Stage | null }) {
  const [micro, setMicro] = useState(false)
  const [analyze, setAnalyze] = useState(false)
  const { tick, cursor, hit, ready, running } = useSyncExternalStore(run.subscribe, run.snapshot)
  const selected = cursor ?? tick
  const sample = run.history.at(selected)
  const [coord, setCoord] = useState('')
  const [problem, report] = useState('')
  const addProbe = () => {
    const xyz = coord
      .trim()
      .split(/[,，\s]+/)
      .map(Number)
    if (xyz.length !== 3 || !xyz.every(Number.isInteger)) return report('请填写 X、Y、Z 三个整数。')
    const i = run.blocks.findIndex((p) => !p.hidden && p.pos.every((v, k) => v === xyz[k]))
    if (i < 0 || component(run.spec.cells[i].id) === 'passive')
      return report('该坐标没有可监测的元件。')
    if (run.probes.some((p) => p.index === i)) return report('此元件已有探针。')
    run.toggleProbe(i)
    report('')
    setCoord('')
  }
  return (
    <>
      <h3>
        探针与断点{' '}
        <b>
          {run.probes.length} / {maxProbes}
        </b>
      </h3>
      {!show && (
        <button className="wide" onClick={openScope}>
          展开波形
        </button>
      )}
      {run.probes.length < maxProbes && (
        <form
          className="timeRow"
          onSubmit={(e) => {
            e.preventDefault()
            addProbe()
          }}
        >
          <input
            className="simQuery"
            style={{ minWidth: 0 }}
            aria-label="探针坐标"
            placeholder="X, Y, Z"
            value={coord}
            onChange={(e) => {
              setCoord(e.target.value)
              report('')
            }}
          />
          <button type="submit" disabled={!ready || !coord.trim()}>
            按坐标添加
          </button>
        </form>
      )}
      {problem && <p className="simWarning">{problem}</p>}
      {run.probes.map((probe) => {
        const p = run.blocks[probe.index]
        const tag = letter(probe)
        const value = sample?.values[probe.index]
        return (
          <div key={probe.index} className="probeRow">
            <button onClick={() => select(p, true)} aria-label={'检查探针 ' + tag}>
              <Badge probe={probe} />
              <span>
                {label(p.id)} <b>{value ?? '—'}</b>
                <small>{xyzText(p.pos)}</small>
              </span>
            </button>
            <select
              aria-label={tag + ' 断点'}
              value={probe.trigger}
              disabled={!ready}
              onChange={(e) => run.configure(probe.index, { trigger: e.target.value as Trigger })}
            >
              {Object.entries(conditions).map(([k, v]) => (
                <option value={k} key={k}>
                  {v}
                </option>
              ))}
            </select>
            {probe.trigger === 'equal' && (
              <select
                aria-label={tag + ' 目标信号'}
                value={probe.target}
                disabled={!ready}
                onChange={(e) => run.configure(probe.index, { target: +e.target.value })}
              >
                {Array.from({ length: 16 }, (_, i) => (
                  <option value={i} key={i}>
                    {i}
                  </option>
                ))}
              </select>
            )}
            <button
              disabled={!ready}
              aria-label={'移除探针 ' + tag}
              title="移除探针"
              onClick={() => run.toggleProbe(probe.index)}
            >
              ×
            </button>
          </div>
        )
      })}
      <p>点击元件可加入波形。断点命中后会在该刻结束时暂停。</p>
      <h3 className="updateHeading">
        {micro ? '刻内追踪' : analyze ? '探针分析' : '更新顺序'} <small>{selected} gt</small>
        {!micro && (
          <button
            type="button"
            disabled={!analyze && (!ready || !run.probes.length)}
            aria-pressed={analyze}
            onClick={() => {
              if (!analyze) run.inspect(selected)
              setAnalyze(!analyze)
            }}
          >
            {analyze ? '返回更新列表' : '探针历史'}
          </button>
        )}
        <button
          type="button"
          aria-pressed={micro}
          onClick={() => {
            if (!micro) run.inspect(selected)
            setAnalyze(false)
            setMicro(!micro)
          }}
        >
          {micro ? '返回更新列表' : '微时序'}
        </button>
        {!micro && !analyze && <b>{sample?.total ?? 0} 次</b>}
      </h3>
      {micro ? (
        <MicroPanel run={run} label={label} stage={stage} selected={selected} />
      ) : analyze ? (
        ready && !running ? (
          <ProbePanel
            key={[run.generation, run.actionCount, tick].join('-')}
            run={run}
            label={label}
            selected={selected}
            stage={stage}
          />
        ) : (
          <p>暂停模拟后可查看探针历史。</p>
        )
      ) : (
        <>
          {cursor !== undefined && selected !== tick && (
            <p>
              模型仍在 {tick} gt。点击波形下方的「回到此刻」可恢复到 {selected} gt。
            </p>
          )}
          {sample && sample.total > updateLimit && (
            <p className="simWarning">仅显示前 {updateLimit} 次。后续变化仍会触发断点。</p>
          )}
          {!sample?.total && <p>这一刻没有状态变化。</p>}
          {sample?.updates.map(({ index, before, after, detail, pos, phase }, i) => {
            const p = run.blocks[index],
              pr = run.probes.find((probe) => probe.index === index)
            return (
              <button
                key={i}
                className="row updateRow"
                data-stop={hit?.tick === selected && hit.order === i + 1}
                onClick={() => select(p, true)}
              >
                <small title={phase && stages[phase]}>
                  #{i + 1}
                  {phase && (
                    <span className="tickTag" data-phase={phase}>
                      {phaseTag(phase)}
                    </span>
                  )}
                </small>
                {pr && <Badge probe={pr} />}
                <span>
                  {label(p.id)}
                  <small>{xyzText(pos ?? run.spec.cells[index].pos)}</small>
                </span>
                <b>{detail || before + ' → ' + after}</b>
              </button>
            )
          })}
          <p>
            波形显示每刻最终值，红色虚线表示同刻多次变化。这里按模拟器写入顺序列出全电路的状态变化，原版邻居更新顺序可能不同。
          </p>
        </>
      )}
    </>
  )
}
